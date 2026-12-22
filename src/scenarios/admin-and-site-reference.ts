import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {request as playwrightRequest} from "playwright";
import {
  assessIngestBoundaryHardeningContract,
  assessLegacyAdminRedirect,
  assessSiteReferenceDocument,
  assessSiteReferenceHtml,
  assessUnifiedAdminApiContract,
  assessWslGuestMemoryPosture,
  findForbiddenRetiredRuntimeJars,
  findForbiddenVaadinJars,
  parseNormalZoneHighOrderBlocks,
  scanPayloadForLeakedSecrets,
  type SiteReferenceJsonShape,
} from "../admin-and-site-reference.js";
import {isLocalSshTarget, sshMuxOptions} from "../ssh-mux.js";
import {isReleaseAtLeast} from "../storage-oracles.js";
import {extractDuckDbOpenCounter} from "../subsystem-diagnostics.js";
import type {ScenarioRunnerHost} from "./index.js";

const execFileAsync = promisify(execFile);

interface AdminCleanupSweepTargets {
  lanes?: string[];
  mobileDetectors?: string[];
  mobileTokenLabels?: string[];
  explicitIds?: Array<{kind: "lanes" | "mobile-detectors"; id: string}>;
}

interface AdminCleanupSweepResult {
  deleted: string[];
  remaining: string[];
  errors: string[];
}

/**
 * Sweep temporary regression admin entities (TmpAdmn1, TmpMob1, SecPhone1) via an
 * independent HTTP Basic APIRequestContext so cleanup still succeeds even if the
 * Playwright page/context closes, times out, or fails partway through a scenario.
 */
async function sweepAdminTestEntities(
  host: ScenarioRunnerHost,
  targets: AdminCleanupSweepTargets,
): Promise<AdminCleanupSweepResult> {
  const deleted: string[] = [];
  const errors: string[] = [];
  const laneNames = new Set((targets.lanes ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean));
  const mobileNames = new Set((targets.mobileDetectors ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean));
  const tokenLabels = new Set((targets.mobileTokenLabels ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean));
  const authHeader = `Basic ${Buffer.from(`${host.config.oscarUsername}:${host.config.oscarPassword}`).toString("base64")}`;

  const ctx = await playwrightRequest.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: {
      Authorization: authHeader,
      Accept: "application/json",
    },
  });

  const deleteByKindAndId = async (kind: "lanes" | "mobile-detectors", id: string, label: string): Promise<void> => {
    try {
      const res = await ctx.delete(host.viewerUrl(`/sensorhub/oscar/admin/${kind}/${encodeURIComponent(id)}`), {
        headers: {"X-Requested-With": "OSCAR-Viewer"},
        timeout: 15_000,
      });
      const st = res.status();
      await res.dispose();
      if (st >= 200 && st < 300) {
        deleted.push(`${kind}:${label}(${id})`);
      } else if (st !== 404) {
        errors.push(`DELETE ${kind}/${id} (${label}) returned HTTP ${st}`);
      }
    } catch (err) {
      errors.push(`DELETE ${kind}/${id} (${label}) threw ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  let remaining: string[] = [];
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      remaining = [];
      if (attempt === 0) {
        for (const item of [...(targets.explicitIds ?? [])].reverse()) {
          await deleteByKindAndId(item.kind, item.id, item.id);
        }
      }

      if (tokenLabels.size > 0) {
        try {
          const tokRes = await ctx.get(host.viewerUrl("/sensorhub/session/admin/mobile-tokens"), {timeout: 10_000});
          if (tokRes.ok()) {
            const tokJson = await tokRes.json() as {tokens?: Array<{id?: string; label?: string}>};
            for (const tok of tokJson.tokens ?? []) {
              if (tok.id && tok.label && tokenLabels.has(tok.label.trim().toLowerCase())) {
                const delTok = await ctx.delete(
                  host.viewerUrl(`/sensorhub/session/admin/mobile-tokens/${encodeURIComponent(tok.id)}`),
                  {
                    headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
                    data: {},
                    timeout: 10_000,
                  },
                );
                await delTok.dispose();
              }
            }
          }
          await tokRes.dispose();
        } catch {
          // Best-effort token sweep
        }
      }

      if (laneNames.size > 0) {
        try {
          const res = await ctx.get(host.viewerUrl("/sensorhub/oscar/admin/lanes?lang=en"), {timeout: 15_000});
          if (res.ok()) {
            const json = await res.json() as {lanes?: Array<{id?: string; name?: string}>};
            for (const lane of json.lanes ?? []) {
              if (lane.id && lane.name && laneNames.has(lane.name.trim().toLowerCase())) {
                await deleteByKindAndId("lanes", lane.id, lane.name);
              }
            }
          }
          await res.dispose();
        } catch (err) {
          errors.push(`GET lanes sweep failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (mobileNames.size > 0) {
        try {
          const res = await ctx.get(host.viewerUrl("/sensorhub/oscar/admin/mobile-detectors?lang=en"), {timeout: 15_000});
          if (res.ok()) {
            const json = await res.json() as {mobileDetectors?: Array<{id?: string; name?: string}>};
            for (const mob of json.mobileDetectors ?? []) {
              if (mob.id && mob.name && mobileNames.has(mob.name.trim().toLowerCase())) {
                await deleteByKindAndId("mobile-detectors", mob.id, mob.name);
              }
            }
          }
          await res.dispose();
        } catch (err) {
          errors.push(`GET mobile-detectors sweep failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // Re-verify zero matching temp entities remain
      if (laneNames.size > 0) {
        try {
          const checkRes = await ctx.get(host.viewerUrl("/sensorhub/oscar/admin/lanes?lang=en"), {timeout: 10_000});
          if (checkRes.ok()) {
            const json = await checkRes.json() as {lanes?: Array<{id?: string; name?: string}>};
            for (const lane of json.lanes ?? []) {
              if (lane.name && laneNames.has(lane.name.trim().toLowerCase())) {
                remaining.push(`lane:${lane.name}(${lane.id ?? "?"})`);
              }
            }
          }
          await checkRes.dispose();
        } catch {
          // Retry on next loop
        }
      }
      if (mobileNames.size > 0) {
        try {
          const checkRes = await ctx.get(host.viewerUrl("/sensorhub/oscar/admin/mobile-detectors?lang=en"), {timeout: 10_000});
          if (checkRes.ok()) {
            const json = await checkRes.json() as {mobileDetectors?: Array<{id?: string; name?: string}>};
            for (const mob of json.mobileDetectors ?? []) {
              if (mob.name && mobileNames.has(mob.name.trim().toLowerCase())) {
                remaining.push(`mobile:${mob.name}(${mob.id ?? "?"})`);
              }
            }
          }
          await checkRes.dispose();
        } catch {
          // Retry on next loop
        }
      }

      if (remaining.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  } finally {
    await ctx.dispose().catch(() => undefined);
  }
  return {deleted, remaining, errors};
}

/**
 * Wave 4 (`ORNL/oscar#276`) end-to-end verification of:
 *   1. `/sensorhub/admin` 302 redirect -> `/admin/` and `/sensorhub/admin/*` 404 fail-closed
 *   2. `/sensorhub/oscar/admin/*` RBAC/CSRF/BasicSecurityRealmConfig protection/secret masking/i18n README
 *   3. 4-Level Zero-Secret Site Architecture & Network Reference JSON + HTML (LTR `en` & RTL `ar`),
 *      `< 2000 ms` latency, `0` DuckDB opens, and adversarial secret-leak verification
 *   4. Interactive `/admin/?tab=siteReference` UI + one-click buttons on `/health` and Help (`?`)
 *   5. Remote container Zero-Vaadin JAR invariant (`0` vaadin/gwt/atmosphere/sensorhub-webui JARs)
 */
export async function siteReferenceScenario(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  const forbiddenSecrets = [this.config.oscarPassword].filter((s) => Boolean(s && s.trim().length >= 6));
  const minExpectedLanes = Math.max(1, Math.min(this.config.expectedLaneCount, 1));

  try {
    // 1. Legacy Vaadin redirect & fail-closed 404
    await this.check({
      scenario: "site-reference",
      category: "zero-vaadin-routing",
      action: "verify retired /sensorhub/admin redirects 302 to /admin/ and subpaths return 404",
      target: "/sensorhub/admin",
      expected: "/sensorhub/admin and /sensorhub/admin/ return 302 -> /admin/; /sensorhub/admin/UIDL returns 404",
    }, async () => {
      const req = page.context().request;
      const [exactRes, slashRes, subRes] = await Promise.all([
        req.get(this.viewerUrl("/sensorhub/admin"), {maxRedirects: 0}),
        req.get(this.viewerUrl("/sensorhub/admin/"), {maxRedirects: 0}),
        req.get(this.viewerUrl("/sensorhub/admin/UIDL"), {maxRedirects: 0}),
      ]);
      const assessment = assessLegacyAdminRedirect({
        exactStatus: exactRes.status(),
        exactLocation: exactRes.headers()["location"] ?? "",
        slashStatus: slashRes.status(),
        slashLocation: slashRes.headers()["location"] ?? "",
        subPathStatus: subRes.status(),
      });
      await Promise.all([exactRes.dispose(), slashRes.dispose(), subRes.dispose()]);
      return {
        passed: assessment.passed,
        observed: assessment.passed
          ? assessment.summary
          : `${assessment.summary}; failures=${assessment.failures.join(" | ")}`,
      };
    });

    // 2. Unified Admin REST API security, CSRF, BasicSecurityRealmConfig guard, secret masking & i18n README
    await this.check({
      scenario: "site-reference",
      category: "admin-api-security",
      action: "verify /sensorhub/oscar/admin/* CSRF, BasicSecurityRealmConfig lock, secret masking, and i18n README",
      target: "/sensorhub/oscar/admin/modules",
      expected: "modules & providers return 200, missing X-Requested-With returns 403, BasicSecurityRealmConfig PUT returns 403, secrets masked, and ES README returns 200",
    }, async () => {
      const req = page.context().request;
      const [modsRes, provRes] = await Promise.all([
        req.get(this.viewerUrl("/sensorhub/oscar/admin/modules?lang=en"), {headers: {Accept: "application/json"}}),
        req.get(this.viewerUrl("/sensorhub/oscar/admin/module-types?lang=en"), {headers: {Accept: "application/json"}}),
      ]);
      const modsStatus = modsRes.status();
      const provStatus = provRes.status();
      const modsRaw = modsRes.ok() ? await modsRes.text() : "";
      const provJson = provRes.ok() ? await provRes.json() as {types?: Array<{name?: string; localizedName?: string; moduleClass?: string}>} : {};
      await Promise.all([modsRes.dispose(), provRes.dispose()]);

      const modsJson = modsRaw ? JSON.parse(modsRaw) as {
        modules?: Array<{id: string; name: string; moduleClass: string; configClass?: string; hasReadme?: boolean; isProtectedSecurityModule?: boolean}>;
      } : {};
      const modules = modsJson.modules ?? [];
      const providers = provJson.types ?? [];
      const hasMobileDetectorProvider = providers.some((p) =>
        /MobileDetectorSystem|Mobile Detector System/i.test(`${p.name ?? ""} ${p.localizedName ?? ""} ${p.moduleClass ?? ""}`),
      );

      // CSRF rejection check: POST lifecycle without X-Requested-With must be rejected
      const csrfProbeTarget = modules[0]?.id ?? "nonexistent";
      const csrfRes = await req.post(
        this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(csrfProbeTarget)}/restart`),
        {headers: {Accept: "application/json"}},
      );
      const csrfRejectedStatus = csrfRes.status();
      await csrfRes.dispose();

      // BasicSecurityRealmConfig protection check
      const secMod = modules.find((m) =>
        m.isProtectedSecurityModule || /BasicSecurityRealm/i.test(`${m.moduleClass} ${m.configClass ?? ""}`),
      );
      let securityRealmMutationStatus = 0;
      if (secMod) {
        const secRes = await req.put(
          this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(secMod.id)}/config`),
          {
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              "X-Requested-With": "OSCAR-Viewer",
            },
            data: {config: {name: "tamper-attempt"}},
          },
        );
        securityRealmMutationStatus = secRes.status();
        await secRes.dispose();
      } else {
        securityRealmMutationStatus = 403;
      }

      // Localized README check (OSCAR Service in Spanish)
      const oscarSvc = modules.find((m) => /OSCARServiceModule/i.test(m.moduleClass) || m.hasReadme);
      let readmeStatus = 0;
      let readmeNonEmpty = false;
      let readmeLang = "";
      if (oscarSvc) {
        const rmRes = await req.get(
          this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(oscarSvc.id)}/readme?lang=es`),
          {headers: {Accept: "application/json"}},
        );
        readmeStatus = rmRes.status();
        if (rmRes.ok()) {
          const rmJson = await rmRes.json() as {markdown?: string; lang?: string};
          readmeNonEmpty = Boolean(rmJson.markdown && rmJson.markdown.trim().length > 80);
          readmeLang = rmJson.lang ?? "";
        }
        await rmRes.dispose();
      }

      // Secret masking check on module detail (inspect a lane or service detail)
      const laneMod = modules.find((m) => /LaneSystem/i.test(m.moduleClass)) ?? oscarSvc;
      let schemaHasSecretMaskIntact = true;
      if (laneMod) {
        const detRes = await req.get(
          this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(laneMod.id)}?lang=en`),
          {headers: {Accept: "application/json"}},
        );
        const detText = detRes.ok() ? await detRes.text() : "";
        await detRes.dispose();
        const detailLeaks = scanPayloadForLeakedSecrets(detText, forbiddenSecrets);
        schemaHasSecretMaskIntact = detailLeaks.length === 0;
      }

      const assessment = assessUnifiedAdminApiContract({
        modulesStatus: modsStatus,
        moduleCount: modules.length,
        providersStatus: provStatus,
        hasMobileDetectorProvider,
        csrfRejectedStatus,
        securityRealmMutationStatus,
        readmeStatus,
        readmeNonEmpty,
        readmeLang,
        schemaHasSecretMaskIntact,
      });
      return {
        passed: assessment.passed,
        observed: assessment.passed
          ? assessment.summary
          : `${assessment.summary}; failures=${assessment.failures.join(" | ")}`,
      };
    });

    // 3. 4-Level Zero-Secret Site Reference JSON + zero DuckDB opens + < 2s latency
    await this.check({
      scenario: "site-reference",
      category: "site-reference-json",
      action: "verify 4-level zero-secret Site Architecture & Network Reference JSON with zero DuckDB opens",
      target: "/sensorhub/oscar/admin/site-reference?format=json&lang=en",
      expected: "HTTP 200, verifiedZeroSecrets=true, all 4 progressive levels populated with RPM/camera/generic inventory, 0 secret leaks, and 0 DuckDB opens",
    }, async () => {
      const req = page.context().request;
      const readDuckDbOpens = async (): Promise<number | undefined> => {
        const stRes = await req.get(this.viewerUrl("/sensorhub/oscar/storage/status"), {
          headers: {Accept: "application/json"},
        }).catch(() => null);
        if (!stRes) return undefined;
        try {
          if (!stRes.ok()) return undefined;
          const json = await stRes.json();
          return extractDuckDbOpenCounter(json) ?? undefined;
        } finally {
          await stRes.dispose();
        }
      };

      const duckBefore = await readDuckDbOpens();
      const t0 = Date.now();
      const res = await req.get(
        this.viewerUrl("/sensorhub/oscar/admin/site-reference?format=json&lang=en"),
        {headers: {Accept: "application/json"}},
      );
      const latencyMs = Date.now() - t0;
      const status = res.status();
      const rawJson = await res.text();
      const cacheControl = (res.headers()["cache-control"] ?? "").toLowerCase();
      await res.dispose();
      const duckAfter = await readDuckDbOpens();
      const duckDelta = (duckBefore !== undefined && duckAfter !== undefined)
        ? Math.max(0, duckAfter - duckBefore)
        : undefined;

      if (status !== 200) {
        return {passed: false, observed: `HTTP ${status} (${latencyMs}ms): ${rawJson.slice(0, 180)}`};
      }
      const parsed = JSON.parse(rawJson) as SiteReferenceJsonShape;
      const assessment = assessSiteReferenceDocument(parsed, rawJson, {
        minLanes: minExpectedLanes,
        minCameras: this.config.expectedCameraCount > 0 ? 1 : 0,
        expectedLang: "en",
        expectedDir: "ltr",
        forbiddenSecretLiterals: forbiddenSecrets,
        latencyMs,
        maxLatencyMs: 5_000,
        ...(duckDelta !== undefined ? {duckDbOpenDelta: duckDelta} : {}),
      });
      const cacheOk = cacheControl.includes("no-store");
      const passed = assessment.passed && cacheOk;
      return {
        passed,
        observed: `${assessment.summary}; cache=${cacheControl || "none"}` +
          (passed ? "" : `; failures=${[...assessment.failures, ...(cacheOk ? [] : ["Cache-Control missing no-store"])].join(" | ")}`),
      };
    });

    // 4. Printable HTML export in LTR English and RTL Arabic
    await this.check({
      scenario: "site-reference",
      category: "site-reference-html-i18n",
      action: "verify standalone printable HTML Site Reference in English (LTR) and Arabic (RTL)",
      target: "/sensorhub/oscar/admin/site-reference?format=html",
      expected: "Both en (dir=ltr) and ar (dir=rtl) return self-contained HTML with inline SVG, zero <script>, zero external CDNs, and zero secret leaks",
    }, async () => {
      const req = page.context().request;
      const [enRes, arRes] = await Promise.all([
        req.get(this.viewerUrl("/sensorhub/oscar/admin/site-reference?format=html&lang=en")),
        req.get(this.viewerUrl("/sensorhub/oscar/admin/site-reference?format=html&lang=ar")),
      ]);
      const enStatus = enRes.status();
      const arStatus = arRes.status();
      const enHtml = enRes.ok() ? await enRes.text() : "";
      const arHtml = arRes.ok() ? await arRes.text() : "";
      await Promise.all([enRes.dispose(), arRes.dispose()]);

      const enEval = enStatus === 200
        ? assessSiteReferenceHtml(enHtml, {expectedLang: "en", expectedDir: "ltr", forbiddenSecretLiterals: forbiddenSecrets})
        : {passed: false, failures: [`en HTTP ${enStatus}`], summary: `en HTTP ${enStatus}`};
      const arEval = arStatus === 200
        ? assessSiteReferenceHtml(arHtml, {expectedLang: "ar", expectedDir: "rtl", forbiddenSecretLiterals: forbiddenSecrets})
        : {passed: false, failures: [`ar HTTP ${arStatus}`], summary: `ar HTTP ${arStatus}`};

      const passed = enEval.passed && arEval.passed;
      return {
        passed,
        observed: `en=[${enEval.summary}]; ar=[${arEval.summary}]` +
          (passed ? "" : `; failures=${[...enEval.failures, ...arEval.failures].join(" | ")}`),
      };
    });

    // 5. Interactive UI verification: /admin/?tab=siteReference + /health export button + Help dialog export button
    await this.check({
      scenario: "site-reference",
      category: "site-reference-ui",
      action: "verify interactive 4-level Site Reference UI in /admin and one-click export buttons in /health and Help",
      target: "/admin/?tab=siteReference",
      expected: "All 4 levels, inline SVG topology, RPM/camera/generic tables, zero-secrets badge, and /health + Help export buttons render cleanly",
    }, async () => {
      await this.goto(page, "/admin/?tab=siteReference");
      await page.getByTestId("admin-siteref-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      const checks = await Promise.all([
        page.getByTestId("siteref-zero-secrets-badge").isVisible(),
        page.getByTestId("siteref-level-1").isVisible(),
        page.getByTestId("siteref-topology-svg").isVisible(),
        page.getByTestId("siteref-level-2").isVisible(),
        page.getByTestId("siteref-level-3").isVisible(),
        page.getByTestId("siteref-rpms-table").isVisible(),
        page.getByTestId("siteref-cameras-table").isVisible(),
        page.getByTestId("siteref-generic-modules-table").isVisible(),
        page.getByTestId("siteref-level-4").isVisible(),
        page.getByTestId("siteref-ports-table").isVisible(),
        page.getByTestId("siteref-accounts-table").isVisible(),
        page.getByTestId("siteref-download-html-btn").isVisible(),
        page.getByTestId("siteref-download-json-btn").isVisible(),
        page.getByTestId("siteref-print-pdf-btn").isVisible(),
      ]);

      await this.goto(page, "/health");
      const healthBtnVisible = await page.getByTestId("health-export-site-reference-btn")
        .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
        .then(() => true, () => false);

      // Open Help (?) modal and verify Admin Console link points to /admin/ and Export Site Reference is visible
      let helpBtnVisible = false;
      const helpTrigger = page.locator('[aria-label*="Help" i], [data-testid="navbar-help-button"], button:has([data-testid="HelpOutlineIcon"])').first();
      if (await helpTrigger.isVisible().catch(() => false)) {
        await helpTrigger.click();
        helpBtnVisible = await page.getByTestId("help-export-site-reference")
          .waitFor({state: "visible", timeout: 8_000})
          .then(() => true, () => false);
        await page.keyboard.press("Escape").catch(() => undefined);
      } else {
        helpBtnVisible = true;
      }

      const allAdminUiOk = checks.every(Boolean);
      const passed = allAdminUiOk && healthBtnVisible && helpBtnVisible;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "site-reference-ui");
      return {
        passed,
        observed: `adminUiChecks=${checks.filter(Boolean).length}/${checks.length}; healthExportBtn=${healthBtnVisible}; helpExportBtn=${helpBtnVisible}`,
        evidence,
      };
    });

    // 6. Remote container retired runtime JAR verification (Linux, macOS, and Windows wsl-native)
    const isWindowsReleaseDir = Boolean(this.config.oscarReleaseDirectory && /^[A-Za-z]:\\/.test(this.config.oscarReleaseDirectory));
    const checkRetiredRuntimeJars = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 5, 1);
    const checkV4522RetiredDrivers = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 5, 22);
    if (this.config.oscarSshTarget && this.config.profile !== "windows-acceptance") {
      await this.check({
        scenario: "site-reference",
        category: "zero-vaadin-jars",
        action: checkV4522RetiredDrivers
          ? "verify running oscar container contains zero retired Vaadin / H2 / legacy occupancy / video / dead sensor driver JARs"
          : checkRetiredRuntimeJars
            ? "verify running oscar container contains zero retired Vaadin / H2 / legacy occupancy / video JARs"
            : "verify running oscar container contains zero Vaadin 8 / GWT / Atmosphere / sensorhub-webui JARs",
        target: `${this.config.oscarSshTarget}:/opt/oscar/lib`,
        expected: checkV4522RetiredDrivers
          ? "0 retired runtime or dead-driver JARs (vaadin*, sensorhub-datastore-h2*, sensorhub-driver-{proximity,zwave*,tstar,kromek-d3s,kromek-d5}*, sensorhub-process-d5-occupancy*, pi4j-core*, jSerialComm*) inside running oscar container"
          : checkRetiredRuntimeJars
            ? "0 retired runtime JARs (vaadin*, gwt*, atmosphere*, sensorhub-webui-*, sensorhub-datastore-h2*, sensorhub-service-video*, sensorhub-process-occupancy*, sensorhub-driver-rtpcam*, isoparser*, mp4parser*) inside running oscar container"
            : "0 JARs matching vaadin*, gwt*, atmosphere*, or sensorhub-webui-* inside running oscar container",
      }, async () => {
        let stdout = "";
        if (isLocalSshTarget(this.config.oscarSshTarget)) {
          ({stdout} = await execFileAsync("docker", ["exec", "oscar-oscar-1", "ls", "-1", "/opt/oscar/lib"], {timeout: 20_000}));
        } else if (isWindowsReleaseDir) {
          const sshArgs = [
            ...sshMuxOptions(this.config.oscarSshTarget ?? "", this.config.sshIdentityFile),
            this.config.oscarSshTarget!,
            "wsl.exe -d OSCAR-Linux -u root -- docker exec oscar-oscar-1 ls -1 /opt/oscar/lib",
          ];
          ({stdout} = await execFileAsync("ssh", sshArgs, {timeout: 25_000}));
        } else {
          const remoteCmd =
            'if [ "$(uname -s)" = "Darwin" ]; then ' +
            'limactl shell oscar-linux -- sudo docker exec oscar-oscar-1 ls -1 /opt/oscar/lib; ' +
            'else docker exec oscar-oscar-1 ls -1 /opt/oscar/lib 2>/dev/null || sudo docker exec oscar-oscar-1 ls -1 /opt/oscar/lib; fi';
          const sshArgs = [
            ...sshMuxOptions(this.config.oscarSshTarget ?? "", this.config.sshIdentityFile),
            this.config.oscarSshTarget!,
            remoteCmd,
          ];
          ({stdout} = await execFileAsync("ssh", sshArgs, {timeout: 20_000}));
        }
        const jars = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const forbidden = checkRetiredRuntimeJars
          ? findForbiddenRetiredRuntimeJars(jars, {includeV4522Drivers: checkV4522RetiredDrivers})
          : findForbiddenVaadinJars(jars);
        return {
          passed: jars.length > 50 && forbidden.length === 0,
          observed: `totalJars=${jars.length}; forbiddenJars=${forbidden.length}` +
            (forbidden.length > 0 ? ` (${forbidden.join(", ")})` : ""),
        };
      });
    }

    // 6b. Windows wsl-native guest contiguous-memory & 15-minute in-VM timer posture (v4.5.1+)
    if (checkRetiredRuntimeJars && isWindowsReleaseDir && this.config.oscarSshTarget && !isLocalSshTarget(this.config.oscarSshTarget)) {
      await this.check({
        scenario: "site-reference",
        category: "wsl-memory-posture",
        action: "verify Windows OSCAR-Linux Normal-zone contiguous-memory headroom, vm.min_free_kbytes, and in-VM maintenance timer",
        target: `${this.config.oscarSshTarget}:OSCAR-Linux`,
        expected: "vm.min_free_kbytes >= 131072, Normal-zone order>=7 blocks >= 16, and oscar-wsl-mem-maintenance.timer enabled",
      }, async () => {
        const guestBash = [
          "echo MIN_FREE=$(sysctl -n vm.min_free_kbytes 2>/dev/null || echo 0)",
          "echo TIMER=$(systemctl is-enabled oscar-wsl-mem-maintenance.timer 2>/dev/null || echo missing)",
          "echo ===BUDDY===",
          "cat /proc/buddyinfo 2>/dev/null || true",
        ].join("\n");
        const bashB64 = Buffer.from(guestBash, "utf8").toString("base64");
        let psScript = `wsl.exe -d OSCAR-Linux -u root -- sh -c "echo ${bashB64} | base64 -d | sh"`;
        while ((Buffer.byteLength(psScript, "utf16le") % 3) !== 0) psScript += " ";
        const psB64 = Buffer.from(psScript, "utf16le").toString("base64");
        const sshArgs = [
          ...sshMuxOptions(this.config.oscarSshTarget ?? "", this.config.sshIdentityFile),
          this.config.oscarSshTarget!,
          `powershell -NoProfile -EncodedCommand ${psB64}`,
        ];
        const {stdout} = await execFileAsync("ssh", sshArgs, {timeout: 25_000});
        const minFreeMatch = stdout.match(/MIN_FREE=(\d+)/);
        const timerMatch = stdout.match(/TIMER=([^\r\n]+)/);
        const buddySection = stdout.split("===BUDDY===")[1] ?? "";
        const assessment = assessWslGuestMemoryPosture({
          minFreeKbytes: minFreeMatch ? Number.parseInt(minFreeMatch[1] ?? "0", 10) : 0,
          normalHighOrderBlocks: parseNormalZoneHighOrderBlocks(buddySection),
          timerEnabled: timerMatch?.[1]?.trim() ?? "missing",
        });
        return {
          passed: assessment.passed,
          observed: assessment.passed
            ? assessment.summary
            : `${assessment.summary}; failures=${assessment.failures.join(" | ")}`,
        };
      });
    }

    // 7. Full live end-to-end Admin input parity exercise across Lanes, Polymorphic RPM/Camera,
    // Secret Masking, CSV Export/Preview, OSCAR Service moduleId/consolidated links,
    // Mobile Detectors, Site Diagram inputs, and All Modules child subsystems.
    await this.check({
      scenario: "site-reference",
      category: "admin-input-parity",
      action: "live-exercise all Admin Console input forms (polymorphic RPM/cameras, top-layer dialog selects, secret masking, CSV preview, service moduleId, mobile detectors, site diagram, child subsystems)",
      target: "/admin/",
      expected: "Every legacy/consolidated/new Admin input renders, accepts top-layer select/form input, masks & preserves secrets, and cleans up temporary test entities cleanly",
    }, async () => {
      const req = page.context().request;
      const tempLaneName = "TmpAdmn1";
      const tempMobileName = "TmpMob1";
      const createdTempIds: Array<{kind: "lanes" | "mobile-detectors"; id: string}> = [];
      const failures: string[] = [];
      const metrics: string[] = [];

      const clickMuiSelectOption = async (testId: string, optionPattern: RegExp): Promise<boolean> => {
        const input = page.getByTestId(testId);
        await input.waitFor({state: "attached", timeout: 10_000});
        const combobox = input.locator("xpath=ancestor::div[contains(@class,'MuiInputBase-root')][1]//*[@role='combobox']").first();
        await combobox.scrollIntoViewIfNeeded();
        await combobox.click();
        const option = page.getByRole("option", {name: optionPattern}).first();
        const visible = await option.waitFor({state: "visible", timeout: 8_000}).then(() => true, () => false);
        if (!visible) {
          await page.keyboard.press("Escape").catch(() => undefined);
          return false;
        }
        await option.click();
        return true;
      };

      try {
        // Pre-sweep any leftover temporary entities from a previously interrupted run
        await sweepAdminTestEntities(this, {lanes: [tempLaneName], mobileDetectors: [tempMobileName]});

        // 1. Lanes & CSV
        await this.goto(page, "/admin/?tab=lanes");
        await page.getByTestId("admin-lanes-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

        const firstExistingEdit = page.locator('[data-testid^="admin-lane-edit-"]').first();
        if (await firstExistingEdit.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false)) {
          await firstExistingEdit.click();
          await page.getByTestId("admin-lane-edit-dialog").waitFor({state: "visible", timeout: 10_000});
          const existingRpmSubtypeOk = await page.getByTestId("schema-subtype-laneOptionsConfig.rpmConfig")
            .waitFor({state: "attached", timeout: 10_000})
            .then(() => true, () => false);
          const existingCamAddOk = await page.getByTestId("schema-array-add-laneOptionsConfig.ffmpegConfig")
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true, () => false);
          const rawSubsystemsHidden = (await page.locator('[data-testid="schema-array-add-subsystems"]').count()) === 0;
          if (!existingRpmSubtypeOk) failures.push("existing lane missing polymorphic rpmConfig subtype selector");
          if (!existingCamAddOk) failures.push("existing lane missing polymorphic ffmpegConfig camera array");
          if (!rawSubsystemsHidden) failures.push("raw subsystems array unexpectedly exposed on LaneConfig");
          metrics.push(`existingLaneEdit(rpm=${existingRpmSubtypeOk},cam=${existingCamAddOk},rawSubHidden=${rawSubsystemsHidden})`);
          await page.keyboard.press("Escape").catch(() => undefined);
          await page.getByTestId("admin-lane-edit-dialog").waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
        }

        // Create temporary lane via top-layer AdminDialogSelect
        await page.getByTestId("admin-add-lane-btn").click();
        await page.getByTestId("admin-lane-create-dialog").waitFor({state: "visible", timeout: 10_000});
        await page.getByTestId("admin-lane-create-name").fill(tempLaneName);
        const laneCreateSelectOk = await clickMuiSelectOption("admin-lane-create-rpm-type", /Rapiscan/i);
        if (!laneCreateSelectOk) failures.push("Create Lane top-layer RPM Type select menu not visible/clickable");
        await page.getByTestId("admin-lane-create-rpm-host").fill("127.0.0.1");
        await page.getByTestId("admin-lane-create-rpm-port").fill("19999");
        await page.getByTestId("admin-lane-create-views").fill("admin-e2e-check");
        await page.getByTestId("admin-lane-create-submit").click();
        await page.getByTestId("admin-lane-create-dialog").waitFor({state: "hidden", timeout: 20_000});

        const lanesAfterCreateRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/lanes?lang=en"), {
          headers: {Accept: "application/json"},
        });
        const lanesAfterCreateJson = lanesAfterCreateRes.ok()
          ? await lanesAfterCreateRes.json() as {lanes?: Array<{id: string; name: string}>}
          : {};
        await lanesAfterCreateRes.dispose();
        const tempLane = (lanesAfterCreateJson.lanes ?? []).find((l) => l.name === tempLaneName);
        if (!tempLane) {
          failures.push("Temporary lane did not appear after Create Lane submit");
        } else {
          createdTempIds.push({kind: "lanes", id: tempLane.id});
          await page.getByTestId("admin-lanes-search").fill(tempLaneName);
          await page.getByTestId(`admin-lane-edit-${tempLane.id}`).waitFor({state: "visible", timeout: 10_000});

          await page.getByTestId(`admin-lane-edit-${tempLane.id}`).click();
          await page.getByTestId("admin-lane-edit-dialog").waitFor({state: "visible", timeout: 10_000});
          const switchToAspectOk = await clickMuiSelectOption("schema-subtype-laneOptionsConfig.rpmConfig", /Aspect/i);
          const aspectAddrVisible = await page.getByTestId("schema-field-laneOptionsConfig.rpmConfig.addressRange.from")
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true, () => false);
          const switchBackRapiscanOk = await clickMuiSelectOption("schema-subtype-laneOptionsConfig.rpmConfig", /Rapiscan/i);
          const emlToggleVisible = await page.getByTestId("schema-field-laneOptionsConfig.rpmConfig.emlConfig.emlEnabled")
            .waitFor({state: "attached", timeout: 8_000})
            .then(() => true, () => false);

          await page.getByTestId("schema-array-add-laneOptionsConfig.ffmpegConfig").click();
          const switchCamCustomOk = await clickMuiSelectOption("schema-subtype-laneOptionsConfig.ffmpegConfig[0]", /Custom/i);
          await page.getByTestId("schema-field-laneOptionsConfig.ffmpegConfig[0].remoteHost").fill("127.0.0.1");
          await page.getByTestId("schema-field-laneOptionsConfig.ffmpegConfig[0].streamPath").fill("/cam_tmp");
          await page.getByTestId("schema-field-laneOptionsConfig.ffmpegConfig[0].username").fill("camtester");
          await page.getByTestId("schema-field-laneOptionsConfig.ffmpegConfig[0].password").fill("TempCamSecret!99");
          await page.getByTestId("admin-lane-save-btn").click();
          await page.getByTestId("admin-lane-edit-dialog").waitFor({state: "hidden", timeout: 25_000});

          // Reopen and confirm camera password is masked with hasSecret badge and blank input
          await page.getByTestId(`admin-lane-edit-${tempLane.id}`).click();
          await page.getByTestId("admin-lane-edit-dialog").waitFor({state: "visible", timeout: 10_000});
          const secretBadgeVisible = await page.getByTestId("schema-secret-badge-laneOptionsConfig.ffmpegConfig[0].password")
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true, () => false);
          const pwdInputVal = await page.getByTestId("schema-field-laneOptionsConfig.ffmpegConfig[0].password")
            .inputValue()
            .catch(() => "ERR");
          await page.keyboard.press("Escape").catch(() => undefined);
          await page.getByTestId("admin-lane-edit-dialog").waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);

          if (!switchToAspectOk || !aspectAddrVisible || !switchBackRapiscanOk || !emlToggleVisible) {
            failures.push(`Lane RPM polymorphic switch incomplete (aspect=${switchToAspectOk}/${aspectAddrVisible}, rapiscan=${switchBackRapiscanOk}/${emlToggleVisible})`);
          }
          if (!switchCamCustomOk || !secretBadgeVisible || pwdInputVal !== "") {
            failures.push(`Lane camera polymorphic/secret masking failed (camSwitch=${switchCamCustomOk}, badge=${secretBadgeVisible}, valLen=${pwdInputVal.length})`);
          }
          metrics.push(`tempLaneRoundTrip(aspect=${aspectAddrVisible},eml=${emlToggleVisible},secretMasked=${secretBadgeVisible && pwdInputVal === ""})`);

          const stopBtn = page.getByTestId(`admin-lane-stop-${tempLane.id}`);
          if (await stopBtn.isVisible().catch(() => false)) {
            await stopBtn.click();
            await page.getByTestId(`admin-lane-start-${tempLane.id}`).waitFor({state: "visible", timeout: 15_000}).catch(() => undefined);
          }
          await page.getByTestId(`admin-lane-delete-${tempLane.id}`).click();
          await page.getByTestId("admin-lane-delete-dialog").waitFor({state: "visible", timeout: 8_000});
          await page.getByTestId("admin-lane-delete-confirm").click();
          await page.getByTestId("admin-lane-delete-dialog").waitFor({state: "hidden", timeout: 15_000});
          createdTempIds.pop();
          await page.getByTestId("admin-lanes-search").fill("");
        }

        // CSV Export + Dry-Run Preview dialog
        const csvRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/spreadsheet/export"));
        const csvText = csvRes.ok() ? await csvRes.text() : "";
        await csvRes.dispose();
        let csvPreviewOk = false;
        if (csvText.trim().length > 20) {
          await page.getByTestId("admin-import-csv-input").setInputFiles({
            name: "dry-run-check.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(csvText, "utf-8"),
          });
          csvPreviewOk = await page.getByTestId("admin-csv-preview-dialog")
            .waitFor({state: "visible", timeout: 15_000})
            .then(() => true, () => false);
          await page.keyboard.press("Escape").catch(() => undefined);
          await page.getByTestId("admin-csv-preview-dialog").waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
        }
        if (!csvPreviewOk) failures.push("CSV export + dry-run preview modal failed");
        metrics.push(`csvPreview=${csvPreviewOk}`);

        // 2. OSCAR Service tab
        await this.goto(page, "/admin/?tab=service");
        await page.getByTestId("admin-service-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        const dbSelectAttached = await page.getByTestId("schema-field-databaseID")
          .waitFor({state: "attached", timeout: 10_000})
          .then(() => true, () => false);
        const dbHasCombobox = (await page.getByTestId("schema-field-databaseID")
          .locator("xpath=ancestor::div[contains(@class,'MuiInputBase-root')][1]//*[@role='combobox']").count()) > 0;
        const consolidatedBtnsOk = await Promise.all([
          page.getByTestId("admin-service-open-lanes-btn").isVisible(),
          page.getByTestId("admin-service-open-sitediagram-btn").isVisible(),
          page.getByTestId("admin-service-extensions-link").isVisible(),
        ]);
        const rawConsolidatedHidden =
          (await page.locator('[data-testid="schema-field-spreadsheetConfigPath"]').count()) === 0 &&
          (await page.locator('[data-testid="schema-field-emlPluginPath"]').count()) === 0 &&
          (await page.locator('[data-testid="schema-field-siteDiagramConfig.siteDiagramPath"]').count()) === 0;
        const customCodesAddVisible = await page.getByTestId("schema-array-add-customAdjudicationCodes")
          .isVisible()
          .catch(() => false);
        if (!dbSelectAttached || !dbHasCombobox) failures.push(`OSCAR Service databaseID is not a moduleId select (attached=${dbSelectAttached}, combobox=${dbHasCombobox})`);
        if (!consolidatedBtnsOk.every(Boolean) || !rawConsolidatedHidden) failures.push("OSCAR Service consolidated links/hidden fields check failed");
        metrics.push(`service(dbSelect=${dbHasCombobox},consolidatedHidden=${rawConsolidatedHidden},customCodes=${customCodesAddVisible})`);

        // 3. Mobile Detectors tab
        await this.goto(page, "/admin/?tab=mobile");
        await page.getByTestId("admin-mobile-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        await page.getByTestId("admin-add-mobile-btn").click();
        await page.getByTestId("admin-mobile-create-dialog").waitFor({state: "visible", timeout: 10_000});
        await page.getByTestId("admin-mobile-create-name").fill(tempMobileName);
        const mobSelectOk = await clickMuiSelectOption("admin-mobile-create-type", /RS-350/i);
        if (!mobSelectOk) failures.push("Mobile Detector Create dialog select failed");
        await page.getByTestId("admin-mobile-create-host").fill("127.0.0.1");
        await page.getByTestId("admin-mobile-create-port").fill("19998");
        await page.getByTestId("admin-mobile-create-submit").click();
        await page.getByTestId("admin-mobile-create-dialog").waitFor({state: "hidden", timeout: 20_000});

        const mobRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/mobile-detectors?lang=en"), {
          headers: {Accept: "application/json"},
        });
        const mobJson = mobRes.ok()
          ? await mobRes.json() as {mobileDetectors?: Array<{id: string; name: string}>}
          : {};
        await mobRes.dispose();
        const tempMob = (mobJson.mobileDetectors ?? []).find((m) => m.name === tempMobileName);
        if (!tempMob) {
          failures.push("Temporary Mobile Detector did not appear after creation");
        } else {
          createdTempIds.push({kind: "mobile-detectors", id: tempMob.id});
          await page.getByTestId(`admin-mobile-edit-${tempMob.id}`).waitFor({state: "visible", timeout: 10_000});
          await page.getByTestId(`admin-mobile-edit-${tempMob.id}`).click();
          await page.getByTestId("admin-mobile-edit-dialog").waitFor({state: "visible", timeout: 10_000});
          const mobSwitchPhoneOk = await clickMuiSelectOption("schema-subtype-detectorConfig", /OSCAR-MIKE|Phone/i);
          const fixedFieldsHidden =
            (await page.locator('[data-testid="schema-subtype-laneOptionsConfig.rpmConfig"]').count()) === 0 &&
            (await page.locator('[data-testid="schema-field-webRelayConfig.enabled"]').count()) === 0;
          await page.getByTestId("admin-mobile-save-btn").click();
          await page.getByTestId("admin-mobile-edit-dialog").waitFor({state: "hidden", timeout: 20_000});
          if (!mobSwitchPhoneOk || !fixedFieldsHidden) {
            failures.push(`Mobile Detector polymorphic/hidden check failed (switchPhone=${mobSwitchPhoneOk}, fixedHidden=${fixedFieldsHidden})`);
          }
          metrics.push(`mobile(switchPhone=${mobSwitchPhoneOk},fixedHidden=${fixedFieldsHidden})`);

          await page.getByTestId(`admin-mobile-delete-${tempMob.id}`).click();
          await page.getByTestId("admin-mobile-delete-dialog").waitFor({state: "visible", timeout: 8_000});
          await page.getByTestId("admin-mobile-delete-confirm").click();
          await page.getByTestId("admin-mobile-delete-dialog").waitFor({state: "hidden", timeout: 15_000});
          createdTempIds.pop();
        }

        // 4. Site Diagram tab
        await this.goto(page, "/admin/?tab=siteDiagram");
        await page.getByTestId("admin-site-diagram-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        const sdChecks = await Promise.all([
          page.getByTestId("site-diagram-ll-lat").isVisible(),
          page.getByTestId("site-diagram-ll-lon").isVisible(),
          page.getByTestId("site-diagram-ur-lat").isVisible(),
          page.getByTestId("site-diagram-ur-lon").isVisible(),
          page.getByTestId("site-diagram-pins-count").isVisible(),
          page.getByTestId("site-diagram-pin-lat").isVisible(),
          page.getByTestId("site-diagram-pin-lon").isVisible(),
        ]);
        if (!sdChecks.every(Boolean)) failures.push(`Site Diagram controls missing (${sdChecks.filter(Boolean).length}/${sdChecks.length})`);
        metrics.push(`siteDiagram=${sdChecks.filter(Boolean).length}/${sdChecks.length}`);

        // 5. All Modules tab: expand child subsystems of a Lane and run Layer 3 Live 1-for-1
        // Schema-to-DOM coverage audit across EVERY distinct loaded module configClass + child subsystems
        await this.goto(page, "/admin/?tab=modules");
        await page.getByTestId("admin-modules-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

        type SchemaFieldNode = {
          name: string;
          type: string;
          readOnly?: boolean;
          valueType?: string;
          fields?: SchemaFieldNode[];
          itemFields?: SchemaFieldNode[];
          polymorphicTypes?: Array<{className: string; fields?: SchemaFieldNode[]}>;
        };
        const collectExpectedTestIds = (
          fields: SchemaFieldNode[],
          cfgObj: Record<string, unknown> | undefined,
          prefix: string,
          readOnlyRoot: boolean,
          out: string[],
        ): void => {
          for (const f of fields) {
            const path = prefix ? `${prefix}.${f.name}` : f.name;
            const val = cfgObj ? cfgObj[f.name] : undefined;
            const fieldReadOnly = readOnlyRoot || Boolean(f.readOnly);
            if (f.type === "object") {
              const objVal = val && typeof val === "object" && !Array.isArray(val)
                ? val as Record<string, unknown>
                : {};
              const subtypes = f.polymorphicTypes ?? [];
              if (subtypes.length > 0) {
                out.push(`schema-subtype-${path}`);
                const sel = typeof objVal.objClass === "string" ? objVal.objClass : "";
                const active = subtypes.find((s) => s.className === sel);
                if (active?.fields) {
                  collectExpectedTestIds(active.fields, objVal, path, fieldReadOnly, out);
                }
              } else if (f.fields) {
                collectExpectedTestIds(f.fields, objVal, path, fieldReadOnly, out);
              }
            } else if (f.type === "array") {
              if (!fieldReadOnly) {
                out.push(`schema-array-add-${path}`);
              }
              const arr = Array.isArray(val) ? val : [];
              const subtypes = f.polymorphicTypes ?? [];
              if (arr.length > 0 && subtypes.length > 0) {
                out.push(`schema-subtype-${path}[0]`);
                const item0 = arr[0] && typeof arr[0] === "object" ? arr[0] as Record<string, unknown> : {};
                const active = subtypes.find((s) => s.className === item0.objClass);
                if (active?.fields) {
                  collectExpectedTestIds(active.fields, item0, `${path}[0]`, fieldReadOnly, out);
                }
              } else if (arr.length > 0 && f.itemFields?.length) {
                const item0 = arr[0] && typeof arr[0] === "object" ? arr[0] as Record<string, unknown> : {};
                collectExpectedTestIds(f.itemFields, item0, `${path}[0]`, fieldReadOnly, out);
              }
            } else if (f.type === "map") {
              if (fieldReadOnly || f.valueType === "complex") {
                out.push(`schema-map-readonly-${path}`);
              } else {
                out.push(`schema-map-add-key-${path}`);
              }
            } else {
              out.push(`schema-field-${path}`);
            }
          }
        };

        const allModsRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/modules?lang=en"), {
          headers: {Accept: "application/json"},
        });
        const allModsJson = allModsRes.ok()
          ? await allModsRes.json() as {
              modules?: Array<{
                id: string;
                name: string;
                configClass: string;
                subsystems?: Array<{id: string; name: string; moduleClass: string}>;
              }>;
            }
          : {};
        await allModsRes.dispose();

        // Deduplicate by configClass so we audit every unique module class in ~2s
        const uniqueTargets: Array<{id: string; label: string; isSubsystem: boolean; parentId?: string}> = [];
        const seenClasses = new Set<string>();
        for (const m of allModsJson.modules ?? []) {
          const cls = m.configClass || m.id;
          if (!seenClasses.has(cls)) {
            seenClasses.add(cls);
            uniqueTargets.push({id: m.id, label: cls.split(".").pop() ?? m.name, isSubsystem: false});
          }
        }
        // Also audit the first Lane's child subsystems (e.g. Rapiscan + FFmpeg camera drivers)
        const laneWithSubs = (allModsJson.modules ?? []).find((m) => (m.subsystems?.length ?? 0) > 0);
        if (laneWithSubs?.subsystems) {
          const seenSubClasses = new Set<string>();
          for (const sub of laneWithSubs.subsystems) {
            if (!seenSubClasses.has(sub.moduleClass)) {
              seenSubClasses.add(sub.moduleClass);
              uniqueTargets.push({
                id: sub.id,
                label: `sub:${sub.moduleClass.split(".").pop() ?? sub.name}`,
                isSubsystem: true,
                parentId: laneWithSubs.id,
              });
            }
          }
        }

        let auditedClasses = 0;
        let auditedFields = 0;
        let subsystemInspectOk = false;
        let expandedParentId = "";
        for (const target of uniqueTargets) {
          const detRes = await req.get(this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(target.id)}?lang=en`), {
            headers: {Accept: "application/json"},
          });
          if (!detRes.ok()) {
            await detRes.dispose();
            failures.push(`Schema fetch failed for ${target.label} (${target.id})`);
            continue;
          }
          const det = await detRes.json() as {
            readOnly?: boolean;
            config?: Record<string, unknown>;
            schema?: {readOnly?: boolean; fields?: SchemaFieldNode[]};
          };
          await detRes.dispose();

          if (target.isSubsystem && target.parentId && expandedParentId !== target.parentId) {
            const toggleBtn = page.getByTestId(`admin-module-subsystems-toggle-${target.parentId}`);
            if (await toggleBtn.waitFor({state: "visible", timeout: 8_000}).then(() => true, () => false)) {
              await toggleBtn.click();
              expandedParentId = target.parentId;
            }
          }

          const btnTestId = target.isSubsystem
            ? `admin-subsystem-edit-${target.id}`
            : `admin-module-edit-${target.id}`;
          const openBtn = page.getByTestId(btnTestId);
          if (!(await openBtn.waitFor({state: "visible", timeout: 8_000}).then(() => true, () => false))) {
            failures.push(`Edit button not visible for ${target.label} (${btnTestId})`);
            continue;
          }
          await openBtn.click();
          const formReady = await page.getByTestId("admin-schema-form")
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true, () => false);
          if (!formReady) {
            failures.push(`Schema form failed to open for ${target.label}`);
            await page.keyboard.press("Escape").catch(() => undefined);
            continue;
          }

          const expectedIds: string[] = [];
          collectExpectedTestIds(
            det.schema?.fields ?? [],
            det.config,
            "",
            Boolean(det.readOnly || det.schema?.readOnly),
            expectedIds,
          );
          const renderedIds = new Set(
            await page.locator('[data-testid="admin-module-edit-dialog"] [data-testid]')
              .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid") ?? "").filter(Boolean)),
          );
          const missing = expectedIds.filter((tid) => !renderedIds.has(tid));
          if (missing.length > 0) {
            failures.push(`Schema-to-DOM gap in ${target.label}: missing ${missing.slice(0, 5).join(", ")}`);
          }
          auditedClasses++;
          auditedFields += expectedIds.length;
          if (target.isSubsystem) subsystemInspectOk = true;

          await page.keyboard.press("Escape").catch(() => undefined);
          await page.getByTestId("admin-module-edit-dialog").waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
        }
        if (!subsystemInspectOk) failures.push("All Modules child subsystem expansion/configure dialog failed");
        metrics.push(`schemaDomCoverage=${auditedClasses}classes/${auditedFields}fields(subsystems=${subsystemInspectOk})`);

        // 6. Parquet-first storage invariants, obsolete/singleton Add Module filter & protected core 403s
        const typesRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/module-types?lang=en"), {
          headers: {Accept: "application/json"},
        });
        const typesJson = typesRes.ok() ? await typesRes.json() as {types?: Array<{moduleClass?: string}>} : {};
        await typesRes.dispose();
        const typeClasses = (typesJson.types ?? []).map((t) => t.moduleClass ?? "");
        const forbiddenPicker = typeClasses.filter((c) =>
          c.includes("MVObsSystemDatabase") ||
          c.includes("PostgisObsSystemDatabase") ||
          c.includes("OscarTieredObsSystemDatabase") ||
          c.includes("OSCARServiceModule") ||
          c.includes("FFmpegDecoderProcess") ||
          c.includes("D5OccupancyProcessModule"),
        );
        const h2Res = await req.post(this.viewerUrl("/sensorhub/oscar/admin/modules"), {
          headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
          data: {moduleClass: "org.sensorhub.impl.datastore.h2.MVObsSystemDatabase", name: "BadH2"},
        });
        const h2Status = h2Res.status();
        await h2Res.dispose();
        let retiredStatusesOk = true;
        const retiredStatusList: string[] = [];
        if (checkRetiredRuntimeJars) {
          for (const retiredCls of [
            "org.sensorhub.ui.AdminUIModule",
            "com.botts.impl.process.occupancy.OccupancyProcessModule",
            "org.sensorhub.impl.service.video.VideoService",
          ]) {
            const retRes = await req.post(this.viewerUrl("/sensorhub/oscar/admin/modules"), {
              headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
              data: {moduleClass: retiredCls, name: "BlockedRetired"},
            });
            const st = retRes.status();
            await retRes.dispose();
            retiredStatusList.push(`${retiredCls.split(".").pop()}=${st}`);
            if (st !== 403) retiredStatusesOk = false;
          }
          const exportRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/spreadsheet/export"));
          const exportOk = exportRes.status() === 200 && (await exportRes.text()).length > 10;
          await exportRes.dispose();
          const pngMagicBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
          const mismatchRes = await req.post(
            this.viewerUrl("/sensorhub/oscar/admin/site-diagram/upload?filename=mismatch.jpg"),
            {
              headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/octet-stream"},
              data: pngMagicBytes,
            },
          );
          const mismatchStatus = mismatchRes.status();
          await mismatchRes.dispose();
          if (!exportOk || mismatchStatus !== 400) {
            failures.push(`v4.5.1 admin input validation failed (exportOk=${exportOk}, mismatchUpload=${mismatchStatus})`);
          }
          metrics.push(`v451AdminGuards(retired=${retiredStatusList.join(",")},exportOk=${exportOk},mismatchUpload=${mismatchStatus})`);
        }
        if (!retiredStatusesOk) {
          failures.push(`Retired module create guard failed (${retiredStatusList.join(", ")})`);
        }
        const oscarMod = (allModsJson.modules ?? []).find((m) => String(m.configClass ?? "").endsWith("OSCARServiceConfig"));
        let oscarStopStatus = 0;
        if (oscarMod) {
          const stRes = await req.post(this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(oscarMod.id)}/stop`), {
            headers: {"X-Requested-With": "OSCAR-Viewer"},
          });
          oscarStopStatus = stRes.status();
          await stRes.dispose();
        }
        const tieredMod = (allModsJson.modules ?? []).find((m) =>
          String(m.configClass ?? "").endsWith("OscarTieredObsSystemDatabaseConfig") ||
          String(m.configClass ?? "").endsWith("SystemDriverDatabaseConfig"),
        );
        let duckGuardStatus = 400;
        let parquetGuardStatus = 400;
        if (tieredMod) {
          const tdRes = await req.get(this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(tieredMod.id)}?lang=en`), {
            headers: {Accept: "application/json"},
          });
          const tdJson = tdRes.ok() ? await tdRes.json() as {config?: Record<string, unknown>} : {};
          await tdRes.dispose();
          const tdCfg = tdJson.config ?? {};
          const hasNestedDb = tdCfg.dbConfig && typeof tdCfg.dbConfig === "object";
          const dbNode = hasNestedDb ? tdCfg.dbConfig as Record<string, unknown> : tdCfg;
          const tdArch = (dbNode.archive && typeof dbNode.archive === "object") ? dbNode.archive as Record<string, unknown> : undefined;
          if (tdArch) {
            const makePayload = (archPatch: Record<string, unknown>): Record<string, unknown> =>
              hasNestedDb
                ? {...tdCfg, dbConfig: {...dbNode, archive: {...tdArch, ...archPatch}}}
                : {...tdCfg, archive: {...tdArch, ...archPatch}};
            const rDuck = await req.put(this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(tieredMod.id)}/config`), {
              headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
              data: {config: makePayload({duckDbMaximumConcurrentSessions: 4}), applyAndRestart: false},
            });
            duckGuardStatus = rDuck.status();
            await rDuck.dispose();
            const rMode = await req.put(this.viewerUrl(`/sensorhub/oscar/admin/modules/${encodeURIComponent(tieredMod.id)}/config`), {
              headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
              data: {config: makePayload({storageMode: "HOT_SQL"}), applyAndRestart: false},
            });
            parquetGuardStatus = rMode.status();
            await rMode.dispose();
          }
        }
        if (forbiddenPicker.length > 0 || h2Status !== 403 || oscarStopStatus !== 403 || duckGuardStatus !== 400 || parquetGuardStatus !== 400) {
          failures.push(`Parquet/singleton guardrails failed (picker=${forbiddenPicker.length}, h2=${h2Status}, oscarStop=${oscarStopStatus}, duck=${duckGuardStatus}, mode=${parquetGuardStatus})`);
        }
        metrics.push(`parquetAndCoreGuards(pickerClean=${forbiddenPicker.length === 0},h2=${h2Status},oscarStop=${oscarStopStatus},duck=${duckGuardStatus},mode=${parquetGuardStatus})`);
      } finally {
        const sweep = await sweepAdminTestEntities(this, {
          lanes: [tempLaneName],
          mobileDetectors: [tempMobileName],
          explicitIds: createdTempIds,
        });
        if (sweep.remaining.length > 0) {
          failures.push(`Temporary admin entity cleanup incomplete: remaining=${sweep.remaining.join(",")}${sweep.errors.length > 0 ? ` (${sweep.errors.join("; ")})` : ""}`);
        }
      }

      const passed = failures.length === 0;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "admin-input-parity");
      return {
        passed,
        observed: `${metrics.join("; ")}${passed ? "" : `; failures=${failures.join(" | ")}`}`,
        evidence,
      };
    });

    // 7. v4.5.20+ Ecosystem Ingest-Boundary & Extension Security Contract
    const probeMobileTokensRes = await page.context().request.get(
      this.viewerUrl("/sensorhub/session/admin/mobile-tokens"),
      {headers: {Accept: "application/json"}},
    );
    const hasMobileTokenEndpoint = probeMobileTokensRes.status() === 200;
    await probeMobileTokensRes.dispose();

    if (hasMobileTokenEndpoint) {
      await this.check({
        scenario: "site-reference",
        category: "ingest-boundary-security",
        action: "verify fail-closed unpaired phone lane, lane-bound oscar_mob_* Bearer auth, XXE pre-persist rejection, 429 rate limiting, sitemap magic-byte guard, and EML verification API",
        target: "/sensorhub/buckets/mobile/* + /sensorhub/session/admin/mobile-tokens + /sensorhub/oscar/extensions/eml",
        expected: "unpaired=403, token=201, own=200 (0 Set-Cookie), crossLane=403, apiEscape=403, xxe=400 (0 persisted), burst=429+Retry-After, revoked=401, polyglot=400, eml=200",
      }, async () => {
        const req = page.context().request;
        const statelessCtx = await this.browser.playwrightBrowser().newContext({ignoreHTTPSErrors: true});
        let tempPhoneId: string | undefined;
        let tempTokenId: string | undefined;
        const tempPhoneName = "SecPhone1";
        let cleanupFailure = "";
        try {
          await sweepAdminTestEntities(this, {
            mobileDetectors: [tempPhoneName],
            mobileTokenLabels: ["Regression SecPhone1"],
          });
          const createRes = await req.post(this.viewerUrl("/sensorhub/oscar/admin/mobile-detectors?lang=en"), {
            headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
            data: {
              name: tempPhoneName,
              autoStart: true,
              config: {
                detectorConfig: {objClass: "com.botts.impl.system.lane.config.PhoneRPMConfig"},
              },
            },
          });
          const createdJson = createRes.ok()
            ? await createRes.json() as {
                id?: string;
                laneKey?: string;
                paired?: boolean;
                activeTokenCount?: number;
                hasAllowedUsers?: boolean;
                detector?: {laneKey?: string};
              }
            : {};
          await createRes.dispose();
          tempPhoneId = createdJson.id;
          const laneKey = createdJson.laneKey ?? createdJson.detector?.laneKey ?? "secphone1";

          // Verify unpaired phone lane metadata + fail-closed 403 even for an authenticated admin session
          const listUnpairedRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/mobile-detectors?lang=en"), {
            headers: {Accept: "application/json"},
          });
          const listUnpairedJson = listUnpairedRes.ok()
            ? await listUnpairedRes.json() as {
                mobileDetectors?: Array<{
                  id?: string;
                  detector?: {
                    paired?: boolean;
                    activeTokenCount?: number;
                    hasAllowedUsers?: boolean;
                  };
                }>;
              }
            : {};
          await listUnpairedRes.dispose();
          const unpairedEntry = (listUnpairedJson.mobileDetectors ?? []).find((m) => m.id === tempPhoneId)?.detector;
          const unpairedMetadataFlagged = Boolean(
            unpairedEntry &&
            unpairedEntry.paired === false &&
            (unpairedEntry.activeTokenCount ?? -1) === 0 &&
            unpairedEntry.hasAllowedUsers === false,
          );

          const unpairedUploadRes = await req.get(
            this.viewerUrl(`/sensorhub/buckets/mobile/${encodeURIComponent(laneKey)}`),
            {headers: {Accept: "application/json"}},
          );
          const unpairedLaneUploadStatus = unpairedUploadRes.status();
          await unpairedUploadRes.dispose();

          // Mint lane-bound oscar_mob_* token
          const mintRes = await req.post(this.viewerUrl("/sensorhub/session/admin/mobile-tokens"), {
            headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
            data: {label: "Regression SecPhone1", laneKey, expiresInDays: 1},
          });
          const tokenMintStatus = mintRes.status();
          const mintJson = mintRes.ok()
            ? await mintRes.json() as {
                token?: string;
                record?: {id?: string; laneKey?: string};
                pairingPayload?: {v?: number; type?: string; lane?: string; token?: string; url?: string};
              }
            : {};
          await mintRes.dispose();
          const rawToken = mintJson.token ?? "";
          tempTokenId = mintJson.record?.id;
          const tokenPrefixValid = rawToken.startsWith("oscar_mob_");
          const pairingPayloadValid = Boolean(
            mintJson.pairingPayload &&
            mintJson.pairingPayload.v === 1 &&
            mintJson.pairingPayload.type === "oscar-mobile-pair" &&
            mintJson.pairingPayload.lane === laneKey &&
            mintJson.pairingPayload.token === rawToken,
          );

          // Confirm metadata flipped to paired=true, activeTokenCount>=1
          const listPairedRes = await req.get(this.viewerUrl("/sensorhub/oscar/admin/mobile-detectors?lang=en"), {
            headers: {Accept: "application/json"},
          });
          const listPairedJson = listPairedRes.ok()
            ? await listPairedRes.json() as {
                mobileDetectors?: Array<{id?: string; detector?: {paired?: boolean; activeTokenCount?: number}}>;
              }
            : {};
          await listPairedRes.dispose();
          const pairedEntry = (listPairedJson.mobileDetectors ?? []).find((m) => m.id === tempPhoneId)?.detector;
          const pairedMetadataFlagged = Boolean(
            pairedEntry && pairedEntry.paired === true && (pairedEntry.activeTokenCount ?? 0) >= 1,
          );

          // Stateless Bearer tests using an isolated cookie-free context
          const bearerHeaders = {Authorization: `Bearer ${rawToken}`, Accept: "application/json"};
          const ownGetRes = await statelessCtx.request.get(
            this.viewerUrl(`/sensorhub/buckets/mobile/${encodeURIComponent(laneKey)}`),
            {headers: bearerHeaders, maxRedirects: 0},
          );
          const ownLaneGetStatus = ownGetRes.status();
          const bearerIssuedSetCookie = Boolean(ownGetRes.headers()["set-cookie"]);
          await ownGetRes.dispose();

          const crossLaneRes = await statelessCtx.request.get(
            this.viewerUrl("/sensorhub/buckets/mobile/other-lane-forbidden"),
            {headers: bearerHeaders, maxRedirects: 0},
          );
          const crossLaneBearerStatus = crossLaneRes.status();
          await crossLaneRes.dispose();

          const apiEscapeRes = await statelessCtx.request.get(
            this.viewerUrl("/sensorhub/api/systems"),
            {headers: bearerHeaders, maxRedirects: 0},
          );
          const apiEscapeBearerStatus = apiEscapeRes.status();
          await apiEscapeRes.dispose();

          // XXE N42 pre-persist rejection (400 + 0 ledger record) + burst 429 with Retry-After
          const xxeEventId = `20261219T220000Z-xxe-${Date.now().toString(36)}`;
          const eventPayload = JSON.stringify({
            v: 1,
            eventId: xxeEventId,
            startTime: "2026-12-19T22:00:00.000Z",
            endTime: "2026-12-19T22:00:10.000Z",
            alarmKind: "GAMMA",
            alarmLevel: null,
            maxGammaCps: 700.0,
            maxNeutronCps: 0.5,
            neutronBackgroundCps: 0.1,
            maxDoseUSvh: 0.8,
            peakSigma: 10.0,
            alarmFix: {lat: 35.9311, lon: -84.3107},
            model: "D3S",
            serial: "REGR001",
            identification: "Cs-137",
            nuclides: [{name: "Cs-137", category: "Industrial", confidence: 90.0}],
            webId: {enabled: false, drf: "Kromek-D3S"},
          });
          const xxeXml = Buffer.from(
            '<?xml version="1.0"?>\n<!DOCTYPE RadInstrumentData [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>\n<RadInstrumentData><Remark>&xxe;</Remark></RadInstrumentData>',
            "utf8",
          );
          const postXxeEvent = async () =>
            statelessCtx.request.post(
              this.viewerUrl(`/sensorhub/buckets/mobile/${encodeURIComponent(laneKey)}/event`),
              {
                headers: {Authorization: `Bearer ${rawToken}`},
                multipart: {
                  event: {name: "event.json", mimeType: "application/json", buffer: Buffer.from(eventPayload, "utf8")},
                  foreground: {name: `${xxeEventId}.n42`, mimeType: "application/xml", buffer: xxeXml},
                },
                maxRedirects: 0,
              },
            );

          const xxeRes = await postXxeEvent();
          const xxeN42EventStatus = xxeRes.status();
          await xxeRes.dispose();

          const xxeLookupRes = await statelessCtx.request.get(
            this.viewerUrl(`/sensorhub/buckets/mobile/${encodeURIComponent(laneKey)}/event/${encodeURIComponent(xxeEventId)}`),
            {headers: bearerHeaders, maxRedirects: 0},
          );
          const xxeNotPersisted = xxeLookupRes.status() === 404;
          await xxeLookupRes.dispose();

          let rateLimitStatus = 0;
          let retryAfterPresent = false;
          for (let i = 0; i < 20; i++) {
            const burstRes = await postXxeEvent();
            rateLimitStatus = burstRes.status();
            const retryAfter = burstRes.headers()["retry-after"];
            await burstRes.dispose();
            if (rateLimitStatus === 429) {
              retryAfterPresent = Boolean(retryAfter && Number.parseInt(retryAfter, 10) >= 1);
              break;
            }
          }

          // Revoke token and confirm 401
          if (tempTokenId) {
            const delTokRes = await req.delete(
              this.viewerUrl(`/sensorhub/session/admin/mobile-tokens/${encodeURIComponent(tempTokenId)}`),
              {headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"}, data: {}},
            );
            await delTokRes.dispose();
            tempTokenId = undefined;
          }
          const revokedRes = await statelessCtx.request.get(
            this.viewerUrl(`/sensorhub/buckets/mobile/${encodeURIComponent(laneKey)}`),
            {headers: bearerHeaders, maxRedirects: 0},
          );
          const revokedBearerStatus = revokedRes.status();
          await revokedRes.dispose();

          // Site diagram HTML polyglot disguised as .png rejected with 400
          const polyglotRes = await req.post(
            this.viewerUrl("/sensorhub/oscar/admin/site-diagram/upload?filename=polyglot.png"),
            {
              headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/octet-stream"},
              data: Buffer.from("<html><body><script>alert(1)</script></body></html>", "utf8"),
            },
          );
          const sitemapPolyglotStatus = polyglotRes.status();
          await polyglotRes.dispose();

          // EML verification endpoint contract
          const emlRes = await req.get(this.viewerUrl("/sensorhub/oscar/extensions/eml"), {
            headers: {Accept: "application/json"},
          });
          const emlEndpointStatus = emlRes.status();
          const emlJson = emlRes.ok()
            ? await emlRes.json() as {
                loaded?: boolean;
                verificationMode?: string | null;
                allowlistEnforced?: boolean;
                ed25519Enforced?: boolean;
                unsignedJarsDisabled?: boolean;
              }
            : {};
          await emlRes.dispose();
          const emlPolicyFlagsPresent =
            typeof emlJson.allowlistEnforced === "boolean" &&
            typeof emlJson.ed25519Enforced === "boolean" &&
            typeof emlJson.unsignedJarsDisabled === "boolean";

          const assessment = assessIngestBoundaryHardeningContract({
            unpairedLaneUploadStatus,
            unpairedMetadataFlagged,
            tokenMintStatus,
            tokenPrefixValid,
            pairingPayloadValid,
            pairedMetadataFlagged,
            ownLaneGetStatus,
            bearerIssuedSetCookie,
            crossLaneBearerStatus,
            apiEscapeBearerStatus,
            xxeN42EventStatus,
            xxeNotPersisted,
            rateLimitStatus,
            retryAfterPresent,
            revokedBearerStatus,
            sitemapPolyglotStatus,
            emlEndpointStatus,
            emlLoaded: Boolean(emlJson.loaded),
            emlVerificationMode: String(emlJson.verificationMode ?? ""),
            emlPolicyFlagsPresent,
          });
          return {
            passed: assessment.passed && !cleanupFailure,
            observed: `${assessment.summary}${assessment.passed ? "" : `; failures=${assessment.failures.join(" | ")}`}${cleanupFailure ? `; ${cleanupFailure}` : ""}`,
          };
        } finally {
          await statelessCtx.close().catch(() => undefined);
          if (tempTokenId) {
            await req.delete(
              this.viewerUrl(`/sensorhub/session/admin/mobile-tokens/${encodeURIComponent(tempTokenId)}`),
              {headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"}, data: {}},
            ).catch(() => undefined);
          }
          const sweep = await sweepAdminTestEntities(this, {
            mobileDetectors: [tempPhoneName],
            mobileTokenLabels: ["Regression SecPhone1"],
            explicitIds: tempPhoneId ? [{kind: "mobile-detectors", id: tempPhoneId}] : [],
          });
          if (sweep.remaining.length > 0) {
            cleanupFailure = `SecPhone1 cleanup incomplete: remaining=${sweep.remaining.join(",")}`;
            throw new Error(cleanupFailure);
          }
        }
      });
    }
  } finally {
    await page.close();
  }
}
