import {randomUUID} from "node:crypto";
import type {Page, Response} from "playwright";
import {
  ADVERSARIAL_CONTAINS_QUERY,
  ADVERSARIAL_SEARCH_LIMIT,
  ADVERSARIAL_STARTS_WITH_QUERY,
  assessAdversarialVehicleSearchResponse,
  assessConcurrencyStressRun,
  CONCURRENCY_STRESS_MIN_DURATION_MS,
  resolveConcurrencySearchBudgetMs,
  type ConcurrencyWorkerMetrics,
} from "../hardening-oracles.js";
import {OPERATOR_ASSESSMENT_ENDPOINTS} from "../operator-assessment.js";
import {describeError, poll, sleep} from "../util.js";
import {isV420Release, V420_ENDPOINTS} from "../v420-analytics-and-admin.js";
import type {ScenarioRunnerHost} from "./index.js";

const UNHANDLED_REJECTION_INIT_SCRIPT =
  "window.__oscarConcurrencyRejections = 0;" +
  "window.addEventListener('unhandledrejection', function() {" +
  "  window.__oscarConcurrencyRejections = (window.__oscarConcurrencyRejections || 0) + 1;" +
  "});";

interface WorkerTracker {
  metrics: ConcurrencyWorkerMetrics;
  latenciesMs: number[];
  workerErrors: string[];
  detach: () => void;
}

async function attachWorkerListeners(
  page: Page,
  workerId: ConcurrencyWorkerMetrics["workerId"],
): Promise<WorkerTracker> {
  await page.addInitScript({content: UNHANDLED_REJECTION_INIT_SCRIPT});
  const latenciesMs: number[] = [];
  const workerErrors: string[] = [];
  const metrics: ConcurrencyWorkerMetrics = {
    workerId,
    iterations: 0,
    latenciesMs,
    http5xxCount: 0,
    duckDb503Count: 0,
    pageErrorCount: 0,
    unhandledRejectionCount: 0,
    workerErrors,
  };

  const onPageError = (err: Error) => {
    metrics.pageErrorCount++;
    if (workerErrors.length < 5) {
      workerErrors.push(`pageerror: ${describeError(err)}`);
    }
  };
  const onResponse = (response: Response) => {
    const status = response.status();
    if (status >= 500) {
      metrics.http5xxCount++;
      if (status === 503 && response.url().includes("/sensorhub/")) {
        metrics.duckDb503Count++;
      }
      if (workerErrors.length < 5) {
        workerErrors.push(`HTTP ${status} ${response.url()}`);
      }
    }
  };
  page.on("pageerror", onPageError);
  page.on("response", onResponse);

  return {
    metrics,
    latenciesMs,
    workerErrors,
    detach: () => {
      page.off("pageerror", onPageError);
      page.off("response", onResponse);
    },
  };
}

async function readUnhandledRejections(page: Page): Promise<number> {
  try {
    return await page.evaluate(() => {
      const val = (window as unknown as Record<string, unknown>).__oscarConcurrencyRejections;
      return typeof val === "number" && Number.isFinite(val) ? val : 0;
    });
  } catch {
    return 0;
  }
}

export async function concurrencyStress(this: ScenarioRunnerHost): Promise<void> {
  const [page1, page2, page3, page4] = await Promise.all([
    this.browser.oscarPage(),
    this.browser.oscarPage(),
    this.browser.oscarPage(),
    this.browser.oscarPage(),
  ]);
  const v420Enabled = isV420Release(this.config.storageExpectedRelease);
  const searchBudgetMs = resolveConcurrencySearchBudgetMs({
    expectedOnlineLanes: this.config.expectedOnlineLanes,
    ...(this.config.concurrencySearchMaxMs !== undefined
      ? {concurrencySearchMaxMs: this.config.concurrencySearchMaxMs}
      : {}),
  });
  const viewerId = `reg-conc-hls-${randomUUID().slice(0, 12)}`;
  let observedM3u8Url = "";

  try {
    await this.check({
      scenario: "concurrency-stress",
      category: "concurrency",
      action: "run 4-operator concurrent contention gate",
      target: `${this.config.oscarBaseUrl} (${this.config.testLaneLabel})`,
      expected:
        "4 parallel operator workers (Dashboard/Health, Event Log + vehicle-search, Diagnostics APIs, National View + live HLS lease) sustain ~25s contention with 0 HTTP 5xx, 0 DuckDB 503 timeouts, 0 pageerrors/unhandled rejections, p95 within budget, and clean HLS lease close",
    }, async () => {
      // Discover a live .m3u8 manifest URL on testLaneLabel before launching the 4-way storm.
      const captureM3u8 = (response: Response) => {
        if (response.status() === 200 && /\.m3u8(?:\?|$)/i.test(response.url())) {
          observedM3u8Url = response.url();
        }
      };
      page4.on("response", captureM3u8);
      try {
        await this.goto(page4, "/");
        await this.ensureDashboardLaneStatusExpanded(page4);
        const laneCard = page4.getByTestId(`lane-health-card-${this.config.testLaneLabel}`);
        if (await laneCard.count() > 0) {
          await laneCard.getByRole("link").first().click();
        } else {
          await page4
            .getByTestId("dashboard-widget-laneStatus")
            .getByText(this.config.testLaneLabel, {exact: true})
            .first()
            .click();
        }
        await page4.waitForURL(/\/lane-view/);
        await poll(
          async () => observedM3u8Url,
          (url) => url.length > 0,
          {
            timeoutMs: 25_000,
            intervalMs: 250,
            description: `${this.config.testLaneLabel} live .m3u8 manifest discovery`,
          },
        );
        // Navigate page4 off /lane-view so its <video> element closes cleanly before Worker 4 opens its explicit lease.
        await page4.goto("about:blank");
        await sleep(300);
      } finally {
        page4.off("response", captureM3u8);
      }

      const [t1, t2, t3, t4] = await Promise.all([
        attachWorkerListeners(page1, "worker1-dashboard-health"),
        attachWorkerListeners(page2, "worker2-eventlog-search"),
        attachWorkerListeners(page3, "worker3-diagnostics-api"),
        attachWorkerListeners(page4, "worker4-national-hls"),
      ]);

      const stormStartedAt = Date.now();
      const deadline = stormStartedAt + CONCURRENCY_STRESS_MIN_DURATION_MS;
      let hlsLeaseVerified = false;
      let hlsLeaseClosedCleanly = false;

      try {
        const runWorker1 = async () => {
          while (t1.metrics.iterations === 0 || Date.now() < deadline) {
            try {
              const s1 = Date.now();
              await this.goto(page1, "/");
              await page1
                .locator('[data-testid="dashboard-widget-laneStatus"], main')
                .first()
                .waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
              t1.latenciesMs.push(Date.now() - s1);

              if (t1.metrics.iterations === 0 || Date.now() < deadline) {
                const s2 = Date.now();
                await this.goto(page1, "/health");
                await page1
                  .locator("main, h1, h2, h4, h5")
                  .first()
                  .waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
                t1.latenciesMs.push(Date.now() - s2);
              }
            } catch (err) {
              t1.workerErrors.push(describeError(err));
            } finally {
              t1.metrics.iterations++;
            }
            if (Date.now() < deadline) await sleep(400);
          }
          t1.metrics.unhandledRejectionCount = await readUnhandledRejections(page1);
        };

        const runWorker2 = async () => {
          const req = page2.context().request;
          const startsWithUrl = this.viewerUrl(
            `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(ADVERSARIAL_STARTS_WITH_QUERY)}&matchMode=startsWith&limit=${ADVERSARIAL_SEARCH_LIMIT}`,
          );
          const containsUrl = this.viewerUrl(
            `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(ADVERSARIAL_CONTAINS_QUERY)}&matchMode=contains&limit=${ADVERSARIAL_SEARCH_LIMIT}`,
          );
          while (t2.metrics.iterations === 0 || Date.now() < deadline) {
            try {
              const sUi = Date.now();
              await this.goto(page2, "/event-log");
              await page2
                .locator(".MuiDataGrid-root")
                .first()
                .waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
              t2.latenciesMs.push(Date.now() - sUi);

              const probes: Array<{url: string; query: string; mode: "startsWith" | "contains"}> = [
                {url: startsWithUrl, query: ADVERSARIAL_STARTS_WITH_QUERY, mode: "startsWith"},
                {url: containsUrl, query: ADVERSARIAL_CONTAINS_QUERY, mode: "contains"},
              ];
              for (const probe of probes) {
                const sApi = Date.now();
                const res = await req.get(probe.url);
                const status = res.status();
                const body = await res.json().catch(() => null);
                await res.dispose();
                const dur = Date.now() - sApi;
                t2.latenciesMs.push(dur);
                if (status >= 500) {
                  t2.metrics.http5xxCount++;
                  if (status === 503) t2.metrics.duckDb503Count++;
                }
                const assessment = assessAdversarialVehicleSearchResponse(status, body, {
                  label: `conc:${probe.mode}:${probe.query}`,
                  query: probe.query,
                  matchMode: probe.mode,
                  expectedLimit: ADVERSARIAL_SEARCH_LIMIT,
                  durationMs: dur,
                  maxMs: searchBudgetMs,
                  requireNonEmpty: false,
                });
                if (!assessment.passed && t2.workerErrors.length < 5) {
                  t2.workerErrors.push(assessment.failures.join("; "));
                }
              }
            } catch (err) {
              t2.workerErrors.push(describeError(err));
            } finally {
              t2.metrics.iterations++;
            }
            if (Date.now() < deadline) await sleep(300);
          }
          t2.metrics.unhandledRejectionCount = await readUnhandledRejections(page2);
        };

        const runWorker3 = async () => {
          const req = page3.context().request;
          const urls = v420Enabled
            ? [
                {
                  name: "operational-analytics",
                  url: this.viewerUrl(
                    `${V420_ENDPOINTS.operationalAnalytics}?windowDays=3650&granularity=monthly`,
                  ),
                },
                {
                  name: "operator-assessment",
                  url: this.viewerUrl(
                    `${OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment}?windowDays=30`,
                  ),
                },
                {
                  name: "subsystems",
                  url: this.viewerUrl(V420_ENDPOINTS.subsystems),
                },
              ]
            : [
                {name: "subsystems", url: this.viewerUrl(V420_ENDPOINTS.subsystems)},
                {name: "national-summary", url: this.viewerUrl(V420_ENDPOINTS.nationalSummary)},
              ];
          while (t3.metrics.iterations === 0 || Date.now() < deadline) {
            try {
              const outcomes = await Promise.all(
                urls.map(async (item) => {
                  const s = Date.now();
                  const res = await req.get(item.url);
                  const status = res.status();
                  await res.dispose();
                  return {name: item.name, status, durationMs: Date.now() - s};
                }),
              );
              for (const outcome of outcomes) {
                t3.latenciesMs.push(outcome.durationMs);
                if (outcome.status >= 500) {
                  t3.metrics.http5xxCount++;
                  if (outcome.status === 503) t3.metrics.duckDb503Count++;
                }
                if (outcome.status !== 200 && t3.workerErrors.length < 5) {
                  t3.workerErrors.push(`${outcome.name} returned HTTP ${outcome.status}`);
                }
              }
            } catch (err) {
              t3.workerErrors.push(describeError(err));
            } finally {
              t3.metrics.iterations++;
            }
            if (Date.now() < deadline) await sleep(500);
          }
          t3.metrics.unhandledRejectionCount = await readUnhandledRejections(page3);
        };

        const runWorker4 = async () => {
          const req = page4.context().request;
          let leaseOpened = false;
          let heartbeatOk = false;
          try {
            const sLease = Date.now();
            const startRes = await req.get(observedM3u8Url, {
              headers: {"X-OSCAR-HLS-Viewer": viewerId},
            });
            const startStatus = startRes.status();
            const startBody = await startRes.text().catch(() => "");
            await startRes.dispose();
            t4.latenciesMs.push(Date.now() - sLease);
            if (startStatus >= 500) t4.metrics.http5xxCount++;
            if (startStatus === 200 && startBody.includes("#EXTM3U")) {
              leaseOpened = true;
            } else {
              t4.workerErrors.push(`HLS lease start failed (HTTP ${startStatus})`);
            }

            while (t4.metrics.iterations === 0 || Date.now() < deadline) {
              try {
                const sNav = Date.now();
                await this.goto(page4, "/national-view");
                await page4
                  .locator(".MuiDataGrid-root, main")
                  .first()
                  .waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
                t4.latenciesMs.push(Date.now() - sNav);

                const sHb = Date.now();
                const hbRes = await req.get(observedM3u8Url, {
                  headers: {
                    "X-OSCAR-HLS-Viewer": viewerId,
                    "X-OSCAR-HLS-Viewer-State": "heartbeat",
                  },
                });
                const hbStatus = hbRes.status();
                await hbRes.dispose();
                t4.latenciesMs.push(Date.now() - sHb);
                if (hbStatus >= 500) t4.metrics.http5xxCount++;
                if (hbStatus === 204) {
                  heartbeatOk = true;
                } else if (t4.workerErrors.length < 5) {
                  t4.workerErrors.push(`HLS heartbeat returned HTTP ${hbStatus} (expected 204)`);
                }
              } catch (err) {
                t4.workerErrors.push(describeError(err));
              } finally {
                t4.metrics.iterations++;
              }
              if (Date.now() < deadline) await sleep(400);
            }
            hlsLeaseVerified = leaseOpened && heartbeatOk;
          } finally {
            try {
              const closeRes = await req.get(observedM3u8Url, {
                headers: {
                  "X-OSCAR-HLS-Viewer": viewerId,
                  "X-OSCAR-HLS-Viewer-State": "closing",
                },
              });
              const closeStatus = closeRes.status();
              await closeRes.dispose();
              hlsLeaseClosedCleanly = closeStatus === 204;
            } catch (err) {
              t4.workerErrors.push(`HLS close failed: ${describeError(err)}`);
            }
            t4.metrics.unhandledRejectionCount = await readUnhandledRejections(page4);
          }
        };

        await Promise.all([runWorker1(), runWorker2(), runWorker3(), runWorker4()]);
      } finally {
        t1.detach();
        t2.detach();
        t3.detach();
        t4.detach();
      }

      const elapsedMs = Date.now() - stormStartedAt;
      const assessment = assessConcurrencyStressRun({
        elapsedMs,
        workers: [t1.metrics, t2.metrics, t3.metrics, t4.metrics],
        hlsLeaseVerified,
        hlsLeaseClosedCleanly,
        p95Budgets: {eventLogAndVehicleSearchMs: searchBudgetMs},
      });
      return {
        passed: assessment.passed,
        observed: `${assessment.summary}${assessment.failures.length ? ` | failures: ${assessment.failures.join("; ")}` : ""}`,
      };
    });
  } finally {
    await Promise.allSettled([
      page1.close(),
      page2.close(),
      page3.close(),
      page4.close(),
    ]);
  }
}
