import type {APIRequestContext, Browser, BrowserContext, Frame, Page} from "playwright";
import {
  ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT,
  ACADEMY_ENDED_NOTICE_PATTERNS,
  assessAcademyCapacityGauge,
  assessAcademyCapacityRejection,
  assessAcademyColdStartTiming,
  assessAcademyLiveSeatCounter,
  assessAcademyResetRecovery,
  assessAcademySplashTransition,
  assessAcademyTenantIsolation,
  assessAcademyWaitingRoom,
  assessAcademyZeroResidue,
  isV464Release,
  parseAcademyDockerResidueInventory,
  verifyAcademyNoGhostSessionRespawn,
  type AcademyDockerResidueInventory,
  type AcademyPublicStatusPayload,
  type SandboxActiveStatusPayload,
} from "../academy-oracles.js";
import {sshMuxOptions} from "../ssh-mux.js";
import {execFileAsync, type CheckMetadata} from "./helpers.js";
import type {ScenarioRunnerHost} from "./index.js";

const ACADEMY_BOOT_TIMEOUT_MS = 240_000;
const ACADEMY_TRACK_STAGE_TIMEOUT_MS = 45_000;
const ACADEMY_INJECT_TIMEOUT_MS = 30_000;
const ACADEMY_ZERO_RESIDUE_TIMEOUT_MS = 35_000;

interface AcademyTenantSession {
  traineeId: string;
  ctx: BrowserContext;
  page: Page;
  observedPhases: string[];
  ended: boolean;
}

interface TenantObservationFingerprint {
  id: string;
  phenomenonTime: string;
}

async function fetchSandboxActive(
  reqCtx: APIRequestContext,
  academyBaseUrl: string,
): Promise<{status: number; payload: SandboxActiveStatusPayload | null}> {
  const res = await reqCtx.get(`${academyBaseUrl}/sensorhub/oscar/sandbox/active`, {
    headers: {Accept: "application/json"},
  });
  try {
    const status = res.status();
    if (!res.ok()) {
      return {status, payload: null};
    }
    return {status, payload: (await res.json()) as SandboxActiveStatusPayload};
  } finally {
    await res.dispose();
  }
}

async function fetchAcademyPublicStatus(
  reqCtx: APIRequestContext,
  academyBaseUrl: string,
  ensure = false,
): Promise<{status: number; retryAfter: string | null; payload: AcademyPublicStatusPayload | null}> {
  const suffix = ensure ? "?ensure=1" : "";
  const res = await reqCtx.get(`${academyBaseUrl}/_academy/api/status${suffix}`, {
    headers: {Accept: "application/json"},
  });
  try {
    const status = res.status();
    const retryAfter = res.headers()["retry-after"] ?? null;
    const payload = (await res.json().catch(() => null)) as AcademyPublicStatusPayload | null;
    return {status, retryAfter, payload};
  } finally {
    await res.dispose();
  }
}

async function fetchTenantOccupancyFingerprints(
  reqCtx: APIRequestContext,
  academyBaseUrl: string,
): Promise<TenantObservationFingerprint[]> {
  const fingerprints: TenantObservationFingerprint[] = [];
  const dsRes = await reqCtx.get(`${academyBaseUrl}/sensorhub/api/datastreams?validTime=latest&limit=200`, {
    headers: {Accept: "application/json"},
  });
  let occDsIds: string[] = [];
  try {
    if (dsRes.ok()) {
      const dsJson = (await dsRes.json()) as {items?: Array<{id?: string; outputName?: string}>};
      occDsIds = (dsJson.items ?? [])
        .filter((ds) => ds.outputName === "occupancy" && typeof ds.id === "string" && ds.id.trim().length > 0)
        .map((ds) => ds.id!.trim());
    }
  } finally {
    await dsRes.dispose();
  }

  for (const dsId of occDsIds) {
    const obsRes = await reqCtx.get(
      `${academyBaseUrl}/sensorhub/api/datastreams/${encodeURIComponent(dsId)}/observations?limit=200`,
      {headers: {Accept: "application/json"}},
    );
    try {
      if (obsRes.ok()) {
        const obsJson = (await obsRes.json()) as {
          items?: Array<{id?: string; phenomenonTime?: string; resultTime?: string}>;
        };
        for (const item of obsJson.items ?? []) {
          const id = typeof item.id === "string" ? item.id.trim() : "";
          const phenomenonTime = String(item.phenomenonTime ?? item.resultTime ?? "").trim();
          if (id || phenomenonTime) {
            fingerprints.push({id, phenomenonTime});
          }
        }
      }
    } finally {
      await obsRes.dispose();
    }
  }
  return fingerprints;
}

function fingerprintKey(fp: TenantObservationFingerprint): string {
  return `${fp.id}|${fp.phenomenonTime}`;
}

async function gotoWithNetworkRetry(
  page: Page,
  url: string,
  timeoutMs: number,
  maxAttempts = 4,
): Promise<Awaited<ReturnType<Page["goto"]>>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: timeoutMs,
      });
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      const isTransientNetlink = /ERR_NETWORK_CHANGED|ERR_ABORTED|ERR_CONNECTION_RESET/i.test(msg);
      if (!isTransientNetlink || attempt === maxAttempts) {
        throw error;
      }
      await page.waitForTimeout(450 * attempt);
    }
  }
  throw lastError;
}

async function createAndAuthenticateAcademySession(options: {
  browser: Browser;
  academyBaseUrl: string;
  traineeId: string;
  accessCode?: string;
  uiTimeoutMs: number;
}): Promise<{session: AcademyTenantSession; postLoginHttpStatus: number; postLoginRetryAfter: string | null}> {
  const ctx = await options.browser.newContext({
    viewport: {width: 1920, height: 1080},
    ignoreHTTPSErrors: true,
    locale: "en-US",
  });
  const page = await ctx.newPage();
  const observedPhases: string[] = [];

  page.on("response", (response) => {
    if (!response.url().includes("/_academy/api/status")) return;
    void response.json()
      .then((data: unknown) => {
        const phase = typeof (data as {phase?: unknown})?.phase === "string"
          ? (data as {phase: string}).phase.trim()
          : "";
        if (phase && observedPhases.at(-1) !== phase) {
          observedPhases.push(phase);
        }
      })
      .catch(() => {});
  });

  const initialRes = await gotoWithNetworkRetry(page, `${options.academyBaseUrl}/`, options.uiTimeoutMs);
  let postLoginHttpStatus = initialRes?.status() ?? 0;
  let postLoginRetryAfter = initialRes?.headers()["retry-after"] ?? null;

  const landedUrl = new URL(page.url());
  if (landedUrl.pathname.startsWith("/_academy/login")) {
    if (!options.accessCode) {
      await ctx.close().catch(() => {});
      throw new Error(
        `Academy redirected ${options.traineeId} to /_academy/login (standalone mode) but ACADEMY_ACCESS_CODE is unset`,
      );
    }
    await page.locator("#trainee_id").fill(options.traineeId);
    await page.locator("#access_code").fill(options.accessCode);
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const [submitResponse] = await Promise.all([
          page.waitForNavigation({waitUntil: "domcontentloaded", timeout: options.uiTimeoutMs}),
          page.locator('button[type="submit"]').click(),
        ]);
        postLoginHttpStatus = submitResponse?.status() ?? postLoginHttpStatus;
        postLoginRetryAfter = submitResponse?.headers()["retry-after"] ?? postLoginRetryAfter;
        break;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (!/ERR_NETWORK_CHANGED|ERR_ABORTED/i.test(msg) || attempt === 3) {
          throw error;
        }
        await page.waitForTimeout(500 * attempt);
        if (new URL(page.url()).pathname.startsWith("/_academy/login")) {
          await page.locator("#trainee_id").fill(options.traineeId);
          await page.locator("#access_code").fill(options.accessCode);
        } else {
          break;
        }
      }
    }
  }

  return {
    session: {traineeId: options.traineeId, ctx, page, observedPhases, ended: false},
    postLoginHttpStatus,
    postLoginRetryAfter,
  };
}

async function waitForAcademySessionReady(
  session: AcademyTenantSession,
  academyBaseUrl: string,
  timeoutMs = ACADEMY_BOOT_TIMEOUT_MS,
): Promise<{
  landedPathname: string;
  activeStatus: SandboxActiveStatusPayload | null;
  academyBadgeVisible: boolean;
  sharedPresenceBadgeVisible: boolean;
}> {
  const deadline = Date.now() + timeoutMs;
  let activeStatus: SandboxActiveStatusPayload | null = null;

  while (Date.now() < deadline) {
    const currentPath = new URL(session.page.url()).pathname;
    if (!currentPath.startsWith("/_academy/") && !currentPath.startsWith("/login")) {
      const active = await fetchSandboxActive(session.ctx.request, academyBaseUrl);
      if (active.status === 200 && active.payload?.sandboxMode === true) {
        activeStatus = active.payload;
        if (
          activeStatus.academyMode === true &&
          activeStatus.sessionMode === "dedicated" &&
          !activeStatus.stagingInProgress &&
          (activeStatus.verification?.onlineLaneCount ?? 0) >= 1
        ) {
          break;
        }
      }
    } else if (currentPath.startsWith("/_academy/starting")) {
      const st = await fetchAcademyPublicStatus(session.ctx.request, academyBaseUrl, false);
      const phase = st.payload?.phase?.trim() ?? "";
      if (phase && session.observedPhases.at(-1) !== phase) {
        session.observedPhases.push(phase);
      }
      if (st.payload?.status === "error" || st.payload?.status === "capacity_full") {
        break;
      }
    }
    await session.page.waitForTimeout(1_500);
  }

  const academyBadgeVisible = await session.page
    .getByTestId("navbar-academy-session-badge")
    .waitFor({state: "visible", timeout: 20_000})
    .then(() => true)
    .catch(() => false);
  const sharedPresenceBadgeVisible = await session.page
    .getByTestId("navbar-sandbox-presence-badge")
    .isVisible()
    .catch(() => false);

  if (!activeStatus) {
    const fallback = await fetchSandboxActive(session.ctx.request, academyBaseUrl);
    activeStatus = fallback.payload;
  }

  return {
    landedPathname: new URL(session.page.url()).pathname,
    activeStatus,
    academyBadgeVisible,
    sharedPresenceBadgeVisible,
  };
}

async function waitForSandboxIdle(
  reqCtx: APIRequestContext,
  academyBaseUrl: string,
  options?: {timeoutMs?: number; requireInitialOccupancy?: boolean},
): Promise<SandboxActiveStatusPayload | null> {
  const timeoutMs = options?.timeoutMs ?? 25_000;
  const requireInitialOccupancy = options?.requireInitialOccupancy ?? false;
  const deadline = Date.now() + timeoutMs;
  let latest: SandboxActiveStatusPayload | null = null;
  let stableCount = 0;
  let lastTotal = -1;
  while (Date.now() < deadline) {
    const res = await fetchSandboxActive(reqCtx, academyBaseUrl);
    if (res.status === 200 && res.payload?.sandboxMode === true) {
      latest = res.payload;
      const total = latest.verification?.totalOccupancies ?? 0;
      const idle = !latest.stagingInProgress && !latest.busyOccupancy;
      const occupancyReady = !requireInitialOccupancy || total >= 1;
      if (idle && occupancyReady) {
        stableCount = total === lastTotal ? stableCount + 1 : 1;
        lastTotal = total;
        if (stableCount >= 2) {
          return latest;
        }
      } else {
        stableCount = 0;
        lastTotal = total;
      }
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  return latest;
}

async function bestEffortEndAcademySessionApi(
  session: AcademyTenantSession,
  academyBaseUrl: string,
): Promise<void> {
  if (session.ended) return;
  try {
    const res = await session.ctx.request.post(`${academyBaseUrl}/_academy/api/session/end`, {
      headers: {
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Origin: new URL(academyBaseUrl).origin,
      },
    });
    if (res.ok()) {
      session.ended = true;
    }
    await res.dispose();
  } catch {
    // Best-effort cleanup in finally
  }
}

async function collectAcademyDockerInventory(options: {
  sshTarget?: string;
  sshIdentityFile?: string;
}): Promise<AcademyDockerResidueInventory> {
  if (options.sshTarget) {
    const sshArgs = [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=yes",
      "-o", "ConnectTimeout=15",
      ...(options.sshIdentityFile ? ["-i", options.sshIdentityFile] : []),
      ...sshMuxOptions(options.sshTarget, options.sshIdentityFile),
      options.sshTarget,
      ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT,
    ];
    const {stdout} = await execFileAsync("ssh", sshArgs, {timeout: 20_000});
    return parseAcademyDockerResidueInventory(stdout);
  }

  const [psOut, volOut, netOut] = await Promise.all([
    execFileAsync("docker", ["ps", "-a", "--format", "{{.Names}}"], {timeout: 15_000}),
    execFileAsync("docker", ["volume", "ls", "--format", "{{.Name}}"], {timeout: 15_000}),
    execFileAsync("docker", ["network", "ls", "--format", "{{.Name}}"], {timeout: 15_000}),
  ]);
  const splitLines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return {
    containers: splitLines(psOut.stdout),
    volumes: splitLines(volOut.stdout),
    networks: splitLines(netOut.stdout),
  };
}

/**
 * Opt-in E2E scenario for ORNL/oscar#187 (v4.3.0 Multi-Tenant OSCAR Academy).
 * Gated strictly behind `ACADEMY_WORKFLOW=enabled` (default `disabled`) so it never
 * runs accidentally against live operational portals.
 */
export async function academyMultiTenant(this: ScenarioRunnerHost): Promise<void> {
  const capabilityMeta: CheckMetadata = {
    scenario: "academy-multi-tenant",
    category: "academy-capability",
    action: "verify opt-in Multi-Tenant OSCAR Academy workflow gate and health endpoint",
    target: this.config.academyBaseUrl ?? "ACADEMY_BASE_URL",
    expected: "ACADEMY_WORKFLOW=enabled and GET /_academy/healthz returns HTTP 200 ok",
  };

  if (this.config.academyWorkflow === "disabled") {
    this.skip(capabilityMeta, "ACADEMY_WORKFLOW=disabled (opt-in multi-tenant Academy suite disabled by default)");
    return;
  }

  const academyBaseUrl = this.config.academyBaseUrl;
  if (!academyBaseUrl) {
    this.reporter.outcome(
      capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
      capabilityMeta.expected, "ACADEMY_BASE_URL is not configured", "incorrect", 0,
    );
    return;
  }

  if (this.config.academyMaxSessions < 2) {
    this.reporter.outcome(
      capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
      "ACADEMY_MAX_SESSIONS >= 2 for simultaneous 2-tenant isolation",
      `ACADEMY_MAX_SESSIONS=${this.config.academyMaxSessions}`,
      "incorrect", 0,
    );
    return;
  }

  const browser = this.browser.playwrightBrowser();
  const healthOk = await this.check(capabilityMeta, async () => {
    const probeCtx = await browser.newContext({ignoreHTTPSErrors: true});
    try {
      const res = await probeCtx.request.get(`${academyBaseUrl}/_academy/healthz`);
      const status = res.status();
      const body = (await res.text()).trim();
      await res.dispose();
      const passed = status === 200 && /\bok\b/i.test(body);
      return {
        passed,
        observed: `healthzStatus=${status}; body=${body.slice(0, 64)}; maxSessions=${this.config.academyMaxSessions}`,
        value: passed,
      };
    } finally {
      await probeCtx.close().catch(() => {});
    }
  });
  if (!healthOk) return;

  const activeSessions: AcademyTenantSession[] = [];
  let sessionA: AcademyTenantSession | undefined;
  let sessionB: AcademyTenantSession | undefined;
  let observedEffectiveMaxSessions = this.config.academyMaxSessions;
  const requireV464 = isV464Release(this.config.storageExpectedRelease);

  try {
    // Step 1: Authenticate User A (trainee-a) and User B (trainee-b) in isolated contexts.
    const step1Ready = await this.check({
      scenario: "academy-multi-tenant",
      category: "multi-tenant-boot",
      action: "authenticate User A (trainee-a) and User B (trainee-b) in isolated contexts through /_academy/starting to dedicated Academy workspaces",
      target: academyBaseUrl,
      expected: "both trainees auto-land on '/' with academyMode=true, sessionMode='dedicated', navbar-academy-session-badge visible, and shared presence badge hidden",
    }, async () => {
      const bootStartA = Date.now();
      const authA = await createAndAuthenticateAcademySession({
        browser,
        academyBaseUrl,
        traineeId: "trainee-a",
        ...(this.config.academyAccessCode ? {accessCode: this.config.academyAccessCode} : {}),
        uiTimeoutMs: this.config.uiTimeoutMs,
      });
      sessionA = authA.session;
      activeSessions.push(sessionA);

      const bootStartB = Date.now();
      const authB = await createAndAuthenticateAcademySession({
        browser,
        academyBaseUrl,
        traineeId: "trainee-b",
        ...(this.config.academyAccessCode ? {accessCode: this.config.academyAccessCode} : {}),
        uiTimeoutMs: this.config.uiTimeoutMs,
      });
      sessionB = authB.session;
      activeSessions.push(sessionB);

      const [readyA, readyB] = await Promise.all([
        waitForAcademySessionReady(sessionA, academyBaseUrl).then((r) => ({...r, bootSec: (Date.now() - bootStartA) / 1000})),
        waitForAcademySessionReady(sessionB, academyBaseUrl).then((r) => ({...r, bootSec: (Date.now() - bootStartB) / 1000})),
      ]);

      const assessA = assessAcademySplashTransition({
        observedPhases: sessionA.observedPhases,
        landedPathname: readyA.landedPathname,
        activeStatus: readyA.activeStatus,
        academyBadgeVisible: readyA.academyBadgeVisible,
        sharedPresenceBadgeVisible: readyA.sharedPresenceBadgeVisible,
        expectedOwner: "trainee-a",
      });
      const assessB = assessAcademySplashTransition({
        observedPhases: sessionB.observedPhases,
        landedPathname: readyB.landedPathname,
        activeStatus: readyB.activeStatus,
        academyBadgeVisible: readyB.academyBadgeVisible,
        sharedPresenceBadgeVisible: readyB.sharedPresenceBadgeVisible,
        expectedOwner: "trainee-b",
      });
      const timing = assessAcademyColdStartTiming({
        userABootSec: readyA.bootSec,
        userBBootSec: readyB.bootSec,
      });

      const statusA = await fetchAcademyPublicStatus(sessionA.ctx.request, academyBaseUrl, false);
      const hasGaugePayload =
        requireV464 || statusA.payload?.effectiveMaxSessions !== undefined;
      let gaugeSummary = "";
      let gaugePassed = true;
      if (hasGaugePayload) {
        const gauge = assessAcademyCapacityGauge(statusA.payload);
        gaugePassed = gauge.passed;
        gaugeSummary = ` | gauge=[${gauge.summary}]`;
        if (typeof statusA.payload?.effectiveMaxSessions === "number" && statusA.payload.effectiveMaxSessions >= 1) {
          observedEffectiveMaxSessions = statusA.payload.effectiveMaxSessions;
        }
      }

      let seatSummary = "";
      let seatPassed = true;
      if (hasGaugePayload) {
        if (!(await sessionA.page.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
          await sessionA.page.getByTestId("navbar-training-coach-toggle").click().catch(() => {});
        }
        const seatEl = sessionA.page.getByTestId("academy-seats-in-use-line");
        const seatVisible = await seatEl.waitFor({state: "visible", timeout: 10_000}).then(() => true).catch(() => false);
        const seatText = seatVisible ? (await seatEl.innerText().catch(() => "")) : "";
        const seatCheck = assessAcademyLiveSeatCounter({
          visible: seatVisible,
          text: seatText,
          expectedMinActive: 2,
          expectedEffectiveMax: observedEffectiveMaxSessions,
        });
        seatPassed = seatCheck.passed;
        seatSummary = ` | seats=[${seatCheck.summary}]`;
      }

      const passed = assessA.passed && assessB.passed && timing.passed && gaugePassed && seatPassed;
      const evidence = passed
        ? ""
        : await this.screenshotOnFailure(
          assessA.passed && gaugePassed && seatPassed ? sessionB.page : sessionA.page,
          "academy-multi-tenant-boot-failed",
        );
      return {
        passed,
        observed: `userA=[${assessA.summary}] | userB=[${assessB.summary}] | ${timing.summary}${gaugeSummary}${seatSummary}`,
        evidence,
        value: passed,
      };
    });
    if (!step1Ready || !sessionA || !sessionB) return;

    // Step 2: Strict per-user isolation — User A switches to supervisor & injects gamma_alarm;
    // User B stays on operator with 0 alarms leaked from User A.
    let preResetUserAFingerprints: TenantObservationFingerprint[] = [];
    await this.check({
      scenario: "academy-multi-tenant",
      category: "per-user-isolation",
      action: "verify User A supervisor track switch and DemoLane01 gamma_alarm injection stay strictly isolated from User B",
      target: `${academyBaseUrl}/sensorhub/oscar/sandbox/inject`,
      expected: "User A shows supervisor track + injected Gamma alarm on /event-log; User B stays on operator track with 0 alarms from User A",
    }, async () => {
      const settledA0 = await waitForSandboxIdle(sessionA!.ctx.request, academyBaseUrl, {
        requireInitialOccupancy: true,
      });
      const settledB0 = await waitForSandboxIdle(sessionB!.ctx.request, academyBaseUrl, {
        requireInitialOccupancy: true,
      });
      const baselineBGamma = settledB0?.verification?.gammaAlarmCount ?? 0;
      const baselineBOcc = settledB0?.verification?.totalOccupancies ?? 0;
      const baselineBKeys = new Set(
        (await fetchTenantOccupancyFingerprints(sessionB!.ctx.request, academyBaseUrl)).map(fingerprintKey),
      );

      // Switch User A to supervisor track via Training Coach UI.
      if (!(await sessionA!.page.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
        await sessionA!.page.getByTestId("navbar-training-coach-toggle").click();
      }
      await sessionA!.page.getByTestId("training-coach-dock").waitFor({state: "visible", timeout: 10_000});
      await sessionA!.page.getByTestId("training-track-btn-supervisor").click();
      const confirmTrackSwitchBtn = sessionA!.page.getByTestId("training-track-switch-confirm-btn");
      if (await confirmTrackSwitchBtn.waitFor({state: "visible", timeout: 1_500}).then(() => true).catch(() => false)) {
        await confirmTrackSwitchBtn.click();
        await sessionA!.page.getByTestId("training-track-switch-confirm").waitFor({state: "hidden", timeout: 15_000}).catch(() => {});
      }

      const stageDeadline = Date.now() + ACADEMY_TRACK_STAGE_TIMEOUT_MS;
      let afterStageA: SandboxActiveStatusPayload | null = settledA0;
      while (Date.now() < stageDeadline) {
        const res = await fetchSandboxActive(sessionA!.ctx.request, academyBaseUrl);
        if (res.status === 200 && res.payload) {
          afterStageA = res.payload;
          if (
            afterStageA.activeTrack === "supervisor" &&
            !afterStageA.stagingInProgress &&
            !afterStageA.busyOccupancy
          ) {
            break;
          }
        }
        await sessionA!.page.waitForTimeout(750);
      }
      afterStageA = (await waitForSandboxIdle(sessionA!.ctx.request, academyBaseUrl)) ?? afterStageA;
      const beforeInjectAGamma = afterStageA?.verification?.gammaAlarmCount ?? 0;
      const beforeInjectAOcc = afterStageA?.verification?.totalOccupancies ?? 0;
      const beforeInjectAKeys = new Set(
        (await fetchTenantOccupancyFingerprints(sessionA!.ctx.request, academyBaseUrl)).map(fingerprintKey),
      );

      // Inject gamma_alarm on DemoLane01 (laneSlot=1) strictly inside User A's session.
      // Retry transiently if a freshly-staged sample occupancy starts right at the boundary (HTTP 409).
      let injectStatus = 0;
      for (let attempt = 1; attempt <= 4; attempt++) {
        const injectRes = await sessionA!.ctx.request.post(`${academyBaseUrl}/sensorhub/oscar/sandbox/inject`, {
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Origin: new URL(academyBaseUrl).origin,
          },
          data: {scenario: "gamma_alarm", laneSlot: 1},
        });
        injectStatus = injectRes.status();
        await injectRes.dispose();
        if (injectStatus === 200 || injectStatus !== 409) {
          break;
        }
        await waitForSandboxIdle(sessionA!.ctx.request, academyBaseUrl, {timeoutMs: 15_000});
      }
      if (injectStatus !== 200) {
        return {
          passed: false,
          observed: `User A POST /sensorhub/oscar/sandbox/inject returned HTTP ${injectStatus}`,
        };
      }

      const injectDeadline = Date.now() + ACADEMY_INJECT_TIMEOUT_MS;
      let afterInjectA: SandboxActiveStatusPayload | null = afterStageA;
      while (Date.now() < injectDeadline) {
        const res = await fetchSandboxActive(sessionA!.ctx.request, academyBaseUrl);
        if (res.status === 200 && res.payload) {
          afterInjectA = res.payload;
          const gammaNow = afterInjectA.verification?.gammaAlarmCount ?? 0;
          const occNow = afterInjectA.verification?.totalOccupancies ?? 0;
          if (gammaNow > beforeInjectAGamma && occNow > beforeInjectAOcc && !afterInjectA.busyOccupancy) {
            break;
          }
        }
        await sessionA!.page.waitForTimeout(750);
      }

      // Open /event-log for both User A and User B and compare.
      await gotoWithNetworkRetry(sessionA!.page, `${academyBaseUrl}/event-log/`, this.config.uiTimeoutMs);
      await sessionA!.page.waitForFunction(
        () => {
          const text = document.body?.innerText || "";
          return /DemoLane01/i.test(text) && /Gamma/i.test(text);
        },
        {timeout: 15_000},
      ).catch(() => {});
      const userAEventLogText = await sessionA!.page.evaluate(() => document.body?.innerText || "");
      const userAEventLogHasAlarm = /DemoLane01/i.test(userAEventLogText) && /Gamma/i.test(userAEventLogText);

      await gotoWithNetworkRetry(sessionB!.page, `${academyBaseUrl}/event-log/`, this.config.uiTimeoutMs);
      await sessionB!.page.waitForTimeout(2_000);

      const afterInjectB = (await fetchSandboxActive(sessionB!.ctx.request, academyBaseUrl)).payload;
      const userAFingerprints = await fetchTenantOccupancyFingerprints(sessionA!.ctx.request, academyBaseUrl);
      preResetUserAFingerprints = userAFingerprints;
      const userAInjectedKeys = new Set(
        userAFingerprints
          .map(fingerprintKey)
          .filter((key) => !beforeInjectAKeys.has(key)),
      );
      const userBFingerprints = await fetchTenantOccupancyFingerprints(sessionB!.ctx.request, academyBaseUrl);
      const userBLeakedObservationIds = userBFingerprints
        .map(fingerprintKey)
        .filter((key) => !baselineBKeys.has(key) && userAInjectedKeys.has(key));

      const isolation = assessAcademyTenantIsolation({
        userAGammaDelta: (afterInjectA?.verification?.gammaAlarmCount ?? 0) - beforeInjectAGamma,
        userAOccupancyDelta: (afterInjectA?.verification?.totalOccupancies ?? 0) - beforeInjectAOcc,
        userATrack: String(afterInjectA?.activeTrack ?? ""),
        userAEventLogHasAlarm,
        userBGammaDelta: (afterInjectB?.verification?.gammaAlarmCount ?? 0) - baselineBGamma,
        userBOccupancyDelta: (afterInjectB?.verification?.totalOccupancies ?? 0) - baselineBOcc,
        userBTrack: String(afterInjectB?.activeTrack ?? ""),
        userBLeakedObservationIds,
      });
      const evidence = isolation.passed
        ? ""
        : await this.screenshotOnFailure(sessionA!.page, "academy-isolation-failed");
      return {
        passed: isolation.passed,
        observed: isolation.summary,
        evidence,
      };
    });

    // Step 3: Capacity cap rejection for User C (trainee-c) while Users A and B stay healthy.
    await this.check({
      scenario: "academy-multi-tenant",
      category: "capacity-cap-enforcement",
      action: `authenticate User C (trainee-c) at ACADEMY_MAX_SESSIONS=${this.config.academyMaxSessions} and verify HTTP 503 capacity rejection without affecting Users A and B`,
      target: `${academyBaseUrl}/_academy/starting`,
      expected: "User C receives HTTP 503 / capacity_full notice while Users A and B stay healthy on their respective tracks",
    }, async () => {
      const fillerSessions: AcademyTenantSession[] = [];
      let sessionC: AcademyTenantSession | undefined;
      try {
        // Default ACADEMY_MAX_SESSIONS=2 is already full with Users A and B.
        // If effective cap is 3..4, fill remaining slots transiently so User C reliably hits capacity.
        const effectiveCapForTest = Math.max(2, Math.min(this.config.academyMaxSessions, observedEffectiveMaxSessions));
        const extraSlotsNeeded = Math.max(0, Math.min(2, effectiveCapForTest - 2));
        for (let i = 0; i < extraSlotsNeeded; i++) {
          const filler = await createAndAuthenticateAcademySession({
            browser,
            academyBaseUrl,
            traineeId: `trainee-fill-${i + 1}`,
            ...(this.config.academyAccessCode ? {accessCode: this.config.academyAccessCode} : {}),
            uiTimeoutMs: this.config.uiTimeoutMs,
          });
          fillerSessions.push(filler.session);
          activeSessions.push(filler.session);
          await waitForAcademySessionReady(filler.session, academyBaseUrl);
        }

        const authC = await createAndAuthenticateAcademySession({
          browser,
          academyBaseUrl,
          traineeId: "trainee-c",
          ...(this.config.academyAccessCode ? {accessCode: this.config.academyAccessCode} : {}),
          uiTimeoutMs: this.config.uiTimeoutMs,
        });
        sessionC = authC.session;

        let capHttpStatus = authC.postLoginHttpStatus;
        let capRetryAfter = authC.postLoginRetryAfter;
        let capPageText = await sessionC.page.evaluate(() => document.body?.innerText || "");

        // Explicitly verify /_academy/starting capacity status + /_academy/api/status?ensure=1 JSON.
        const startingRes = await gotoWithNetworkRetry(sessionC.page, `${academyBaseUrl}/_academy/starting`, this.config.uiTimeoutMs);
        if (startingRes && startingRes.status() === 503) {
          capHttpStatus = 503;
          capRetryAfter = startingRes.headers()["retry-after"] ?? capRetryAfter;
        }
        await sessionC.page.waitForTimeout(2_000);
        const startingText = await sessionC.page.evaluate(() => document.body?.innerText || "");
        capPageText = `${capPageText}\n${startingText}`;

        const apiStatus = await fetchAcademyPublicStatus(sessionC.ctx.request, academyBaseUrl, true);
        if (apiStatus.retryAfter && !capRetryAfter) {
          capRetryAfter = apiStatus.retryAfter;
        }

        const [healthA, healthB] = await Promise.all([
          fetchSandboxActive(sessionA!.ctx.request, academyBaseUrl),
          fetchSandboxActive(sessionB!.ctx.request, academyBaseUrl),
        ]);
        const existingUsersHealthy =
          healthA.status === 200 &&
          healthA.payload?.sandboxMode === true &&
          healthA.payload?.academyMode === true &&
          healthA.payload?.activeTrack === "supervisor" &&
          healthB.status === 200 &&
          healthB.payload?.sandboxMode === true &&
          healthB.payload?.academyMode === true &&
          healthB.payload?.activeTrack === "operator";

        const assessment = assessAcademyCapacityRejection({
          httpStatus: capHttpStatus,
          retryAfterHeader: capRetryAfter,
          statusPayload: apiStatus.payload,
          pageText: capPageText,
          expectedMaxSessions: effectiveCapForTest,
          existingUsersHealthy,
        });
        const checkWaitingRoom =
          requireV464 || apiStatus.payload?.queuePosition !== undefined;
        const waitingRoom = checkWaitingRoom
          ? assessAcademyWaitingRoom({
            statusPayload: apiStatus.payload,
            pageText: capPageText,
          })
          : null;
        const passed = assessment.passed && (waitingRoom ? waitingRoom.passed : true);
        const evidence = passed
          ? ""
          : await this.screenshotOnFailure(sessionC.page, "academy-capacity-cap-failed");
        return {
          passed,
          observed: waitingRoom
            ? `${assessment.summary} | waitingRoom=[${waitingRoom.summary}]`
            : assessment.summary,
          evidence,
        };
      } finally {
        if (sessionC) {
          await bestEffortEndAcademySessionApi(sessionC, academyBaseUrl);
          await sessionC.ctx.close().catch(() => {});
        }
        for (const filler of fillerSessions) {
          await bestEffortEndAcademySessionApi(filler, academyBaseUrl);
          await filler.ctx.close().catch(() => {});
        }
      }
    });

    // Step 4: User A clicks Reset Session -> redirects through /_academy/starting, auto-recovers
    // with zero double-login prompt, and old alarm / supervisor state is completely gone.
    await this.check({
      scenario: "academy-multi-tenant",
      category: "reset-session-recovery",
      action: "verify User A Reset Session redirects through /_academy/starting, auto-recovers with zero double-login, and wipes prior alarms",
      target: `${academyBaseUrl}/_academy/api/session/reset`,
      expected: "redirect through /_academy/starting, zero /_academy/login or /login prompt, auto-land on '/' on operator track with 0 pre-reset observations remaining",
    }, async () => {
      let sawStartingSplashOrRedirect = false;
      let sawLoginPromptAfterReset = false;
      const onFrameNavigated = (frame: Frame) => {
        if (frame !== sessionA!.page.mainFrame()) return;
        try {
          const p = new URL(frame.url()).pathname;
          if (p.startsWith("/_academy/starting")) sawStartingSplashOrRedirect = true;
          if (p.startsWith("/_academy/login") || p.startsWith("/login")) sawLoginPromptAfterReset = true;
        } catch {
          // Ignore non-HTTP intermediate frame URLs
        }
      };
      const onResetResponse = (response: {url(): string; status(): number; json(): Promise<unknown>}) => {
        if (!response.url().includes("/_academy/api/session/reset")) return;
        void response.json()
          .then((body: unknown) => {
            const redirectUrl = (body as {redirectUrl?: unknown})?.redirectUrl;
            if (typeof redirectUrl === "string" && redirectUrl.startsWith("/_academy/starting")) {
              sawStartingSplashOrRedirect = true;
            }
          })
          .catch(() => {});
      };

      sessionA!.page.on("framenavigated", onFrameNavigated);
      sessionA!.page.on("response", onResetResponse);
      try {
        if (!(await sessionA!.page.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
          await sessionA!.page.getByTestId("navbar-training-coach-toggle").click();
        }
        await sessionA!.page.getByTestId("training-coach-dock").waitFor({state: "visible", timeout: 10_000});

        const preResetKeys = new Set(preResetUserAFingerprints.map(fingerprintKey));
        await sessionA!.page.getByTestId("academy-reset-session-btn").click();
        await sessionA!.page.getByTestId("academy-confirm-bar").waitFor({state: "visible", timeout: 10_000});
        await sessionA!.page.getByTestId("academy-confirm-action-btn").click();

        await sessionA!.page.waitForURL(
          (u) => u.pathname.startsWith("/_academy/starting") || u.pathname.startsWith("/_academy/login"),
          {timeout: 25_000},
        ).catch(() => {});
        const afterClickPath = new URL(sessionA!.page.url()).pathname;
        if (afterClickPath.startsWith("/_academy/starting")) sawStartingSplashOrRedirect = true;
        if (afterClickPath.startsWith("/_academy/login") || afterClickPath.startsWith("/login")) {
          sawLoginPromptAfterReset = true;
        }

        const recovered = await waitForAcademySessionReady(sessionA!, academyBaseUrl);
        await waitForSandboxIdle(sessionA!.ctx.request, academyBaseUrl);

        const postResetFingerprints = await fetchTenantOccupancyFingerprints(
          sessionA!.ctx.request,
          academyBaseUrl,
        );
        const preResetObservationIdsRemaining = postResetFingerprints
          .map(fingerprintKey)
          .filter((key) => preResetKeys.has(key)).length;

        const healthB = await fetchSandboxActive(sessionB!.ctx.request, academyBaseUrl);
        const userBStillHealthy =
          healthB.status === 200 &&
          healthB.payload?.sandboxMode === true &&
          healthB.payload?.academyMode === true &&
          healthB.payload?.activeTrack === "operator";

        const assessment = assessAcademyResetRecovery({
          sawStartingSplashOrRedirect,
          sawLoginPromptAfterReset,
          recoveredPathname: recovered.landedPathname,
          activeStatusAfterReset: recovered.activeStatus,
          preResetObservationIdsRemaining,
          userBStillHealthy,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(sessionA!.page, "academy-reset-recovery-failed");
        return {
          passed: assessment.passed,
          observed: assessment.summary,
          evidence,
        };
      } finally {
        sessionA!.page.off("framenavigated", onFrameNavigated);
        sessionA!.page.off("response", onResetResponse);
      }
    });

    // Step 5a: User A clicks End Session -> clean /_academy/ended confirmation.
    await this.check({
      scenario: "academy-multi-tenant",
      category: "end-session-teardown",
      action: "verify User A End Session control lands cleanly on /_academy/ended",
      target: `${academyBaseUrl}/_academy/ended`,
      expected: "trainee reaches /_academy/ended with session-wiped confirmation",
    }, async () => {
      const session = sessionA!;
      if (!(await session.page.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
        await session.page.getByTestId("navbar-training-coach-toggle").click().catch(() => {});
      }
      await session.page.getByTestId("training-coach-dock").waitFor({state: "visible", timeout: 10_000});
      await session.page.getByTestId("academy-end-session-btn").click();
      await session.page.getByTestId("academy-confirm-bar").waitFor({state: "visible", timeout: 10_000});
      await session.page.getByTestId("academy-confirm-action-btn").click();

      const reachedEnded = await session.page
        .waitForURL((u) => u.pathname.startsWith("/_academy/ended"), {timeout: 30_000})
        .then(() => true)
        .catch(() => false);
      const bodyText = await session.page.evaluate(() => document.body?.innerText || "");
      const hasConfirmation = ACADEMY_ENDED_NOTICE_PATTERNS.some((pattern) => pattern.test(bodyText));
      if (reachedEnded) {
        session.ended = true;
      }
      const ok = reachedEnded && hasConfirmation;
      const evidence = ok
        ? ""
        : await this.screenshotOnFailure(session.page, "academy-end-session-failed");
      return {
        passed: ok,
        observed: `${session.traineeId}(endedUrl=${reachedEnded},confirmed=${hasConfirmation})`,
        evidence,
      };
    });

    // Step 5b: User B ends session via API and immediately fires a racing background
    // POST /sensorhub/oscar/sandbox/presence beacon using the pre-end Cookie header ->
    // must return HTTP 503 without respawning a ghost session (v4.3.9+).
    await this.check({
      scenario: "academy-multi-tenant",
      category: "no-ghost-session-respawn",
      action: "verify POST /_academy/api/session/end followed immediately by background POST /sensorhub/oscar/sandbox/presence returns HTTP 503 without respawning a ghost session",
      target: `${academyBaseUrl}/sensorhub/oscar/sandbox/presence`,
      expected: "POST /_academy/api/session/end returns 200, immediate background POST /sandbox/presence returns 503, and GET /_academy/api/status stays stopped without ghost respawn",
    }, async () => {
      const preCookies = await sessionB!.ctx.cookies(academyBaseUrl);
      const preEndCookieHeader = preCookies.map((c) => `${c.name}=${c.value}`).join("; ");
      const preStatus = await fetchAcademyPublicStatus(sessionB!.ctx.request, academyBaseUrl, false);
      const activeBefore = typeof preStatus.payload?.activeSessions === "number"
        ? preStatus.payload.activeSessions
        : undefined;

      const rawCtx = await browser.newContext({ignoreHTTPSErrors: true});
      try {
        const assessment = await verifyAcademyNoGhostSessionRespawn({
          academyBaseUrl,
          ...(preEndCookieHeader ? {cookieHeader: preEndCookieHeader} : {}),
          ...(activeBefore !== undefined ? {activeSessionsBeforeEnd: activeBefore} : {}),
          requestFn: async ({method, url, headers, body}) => {
            const res = await rawCtx.request.fetch(url, {
              method,
              headers,
              ...(body !== undefined ? {data: body} : {}),
              maxRedirects: 0,
            });
            try {
              const status = res.status();
              const resHeaders = res.headers();
              const json: unknown = await res.json().catch(() => null);
              return {status, headers: resHeaders, json};
            } finally {
              await res.dispose();
            }
          },
        });
        sessionB!.ended = true;
        return {
          passed: assessment.passed,
          observed: assessment.summary,
        };
      } finally {
        await rawCtx.close().catch(() => {});
      }
    });
  } finally {
    for (const session of activeSessions) {
      await bestEffortEndAcademySessionApi(session, academyBaseUrl);
      await session.ctx.close().catch(() => {});
    }
  }

  // Optional Step 5b: Local or SSH Docker zero-residue verification.
  if (this.config.academyAgentCheck) {
    await this.check({
      scenario: "academy-multi-tenant",
      category: "zero-academy-residue",
      action: "verify 0 residual trainee oscar-academy-* containers, oscar_academy_* volumes, and oscar_academy_s_* networks after teardown",
      target: this.config.academySshTarget ?? "local-docker",
      expected: "0 residual per-trainee containers, volumes, and session networks (control-plane proxy/tunnel allowed)",
    }, async () => {
      const deadline = Date.now() + ACADEMY_ZERO_RESIDUE_TIMEOUT_MS;
      let latest = assessAcademyZeroResidue({containers: [], volumes: [], networks: []});

      while (Date.now() < deadline) {
        const inventory = await collectAcademyDockerInventory({
          ...(this.config.academySshTarget ? {sshTarget: this.config.academySshTarget} : {}),
          ...(this.config.sshIdentityFile ? {sshIdentityFile: this.config.sshIdentityFile} : {}),
        });
        latest = assessAcademyZeroResidue(inventory);
        if (latest.passed) {
          break;
        }
        await new Promise((r) => setTimeout(r, 1_500));
      }

      return {
        passed: latest.passed,
        observed: latest.summary,
      };
    });
  }
}
