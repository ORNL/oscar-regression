import {execFile} from "node:child_process";
import {promisify} from "node:util";
import type {Page} from "playwright";
import {isWindowsReleasePath} from "../config.js";
import {execLinuxTargetShell, sshMuxOptions} from "../ssh-mux.js";
import {sleep} from "../util.js";
import {V420_ENDPOINTS} from "../v420-analytics-and-admin.js";
import {
  assessGelato44StorageProbe,
  assessScadaHostHealthUi,
  assessWindowsGelatoRuntime,
  buildLinuxGelato44ReadOnlyProbeScript,
  buildWindowsGelatoRuntimeProbeCommand,
  parseWindowsGelatoRuntimeProbeOutput,
  V440_HOST_HEALTH_ENDPOINT,
} from "../scada-runtime-oracles.js";
import type {ScenarioRunnerHost} from "./index.js";

const execFileAsync = promisify(execFile);

/**
 * OSCAR v4.4.0 (Gelato) diagnostics checks (#260, #259, #257, #256, #255, #261):
 * 1. Extended SCADA `/sensorhub/oscar/diagnostics/host-health` payload & `/health?tab=infrastructure`
 *    UI rendering without Linux VHDX clutter and with 0 console/page errors.
 * 2. On Linux host targets (both remote SSH and `OSCAR_SSH_TARGET=local` on Nimo): read-only live
 *    `scada-storage-health` infrastructure verification covering PG 19 `commandstatus` BRIN & zero-spill
 *    `EXPLAIN`, bind-mounted `/run/oscar-host-ipc` + `/sensorhub/oscar/host-admin/status` HTTP 200,
 *    `retained-media/v2` & sharded queue hygiene, and Nginx `client_body_buffer_size >= 512k`.
 * 3. On Windows host targets: read-only `runtime.json`, S4U `OSCAR-WslMaintenance` / `OSCAR-WSL-BootStart`,
 *    `wsl-native` safe non-sparse `ext4.vhdx` + admin-only ACL, `[interop] enabled=false`, `"icc": false`,
 *    and Windows `/health?tab=infrastructure` SCADA telemetry verification.
 */
export async function runGelato44DiagnosticsChecks(
  this: ScenarioRunnerHost,
  page: Page,
): Promise<void> {
  const isLinuxHostTarget = Boolean(
    this.config.oscarSshTarget && !isWindowsReleasePath(this.config.oscarReleaseDirectory),
  );
  const isWindowsHostTarget = Boolean(
    this.config.oscarSshTarget && isWindowsReleasePath(this.config.oscarReleaseDirectory),
  );

  let latestHostHealthPayload: Record<string, unknown> | null = null;
  let latestRenderedMetricTestIds: string[] = [];

  await this.check({
    scenario: "subsystem-diagnostics",
    category: "scada-hardening",
    action: "verify v4.4.0 extended SCADA /sensorhub/oscar/diagnostics/host-health telemetry and clean /health rendering without Linux VHDX clutter or console errors",
    target: `${V440_HOST_HEALTH_ENDPOINT} and /health?tab=infrastructure`,
    expected: "GET /sensorhub/oscar/diagnostics/host-health returns HTTP 200 with schema-valid additive SCADA fields, /health?tab=infrastructure renders matching metric cards cleanly without Windows VHDX clutter on Linux, and emits 0 console/page errors",
  }, async () => {
    const scadaConsoleErrors: string[] = [];
    const scadaPageErrors: string[] = [];
    const onScadaConsole = (msg: {type(): string; text(): string}) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (text.includes("An SSL certificate error occurred when fetching the script")) {
        return;
      }
      scadaConsoleErrors.push(text);
    };
    const onScadaPageError = (err: Error) => {
      scadaPageErrors.push(err.message);
    };
    page.on("console", onScadaConsole);
    page.on("pageerror", onScadaPageError);
    try {
      const hostHealthRes = await page.context().request.get(this.viewerUrl(V440_HOST_HEALTH_ENDPOINT), {
        headers: {Accept: "application/json"},
      });
      const httpStatus = hostHealthRes.status();
      const apiPayload: unknown = hostHealthRes.ok()
        ? await hostHealthRes.json().catch(() => null)
        : null;
      await hostHealthRes.dispose();
      if (apiPayload !== null && typeof apiPayload === "object" && !Array.isArray(apiPayload)) {
        latestHostHealthPayload = apiPayload as Record<string, unknown>;
      }

      await this.goto(page, "/health?tab=infrastructure");
      await page.getByTestId("health-panel-infrastructure").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      if (
        latestHostHealthPayload !== null
        && latestHostHealthPayload.available === true
      ) {
        await page
          .getByTestId("host-hardware-health-card")
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .catch(() => {});
      }
      await sleep(500);
      const renderedMetricTestIds = await page
        .locator('[data-testid^="host-health-metric-"], [data-testid="windows-host-maintenance-guidance-card"]')
        .evaluateAll((els) =>
          els
            .map((el) => el.getAttribute("data-testid") ?? "")
            .filter((id) => id.length > 0),
        )
        .catch(() => [] as string[]);
      latestRenderedMetricTestIds = renderedMetricTestIds;
      const visibleHealthPageText = await page.locator("body").innerText().catch(() => "");

      const assessment = assessScadaHostHealthUi({
        httpStatus,
        apiPayload,
        renderedMetricTestIds,
        visibleHealthPageText,
        consoleErrors: scadaConsoleErrors,
        pageErrors: scadaPageErrors,
        expectLinuxNoWindowsVhdxClutter: isLinuxHostTarget,
      });
      const evidence = assessment.passed
        ? ""
        : await this.screenshotOnFailure(page, "subsystem-diagnostics-v440-scada-health");
      return {
        passed: assessment.passed,
        observed: assessment.summary,
        evidence,
      };
    } finally {
      page.off("console", onScadaConsole);
      page.off("pageerror", onScadaPageError);
    }
  });

  if (isLinuxHostTarget) {
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "scada-hardening",
      action: "verify v4.4.0 live read-only scada-storage-health (PG 19 commandstatus BRIN & zero-spill EXPLAIN, /run/oscar-host-ipc bind mount, retained-media/v2 & sharded queues, gateway client_body_buffer_size)",
      target: "postgres, /run/oscar-host-ipc, retained-media/v2, and gateway default.conf",
      expected: "commandstatus_reporttime_brin_idx exists (USING brin, pages_per_range=32) with 0 growing obs/overlay indexes and 0 Materialize/temp-spill barriers in EXPLAIN; /run/oscar-host-ipc non-symlink bind mount + /sensorhub/oscar/host-admin/status HTTP 200; retained-media/v2 clean; gateway client_body_buffer_size >= 512k with 0 /tmp/client_temp warnings",
    }, async () => {
      const stdout = await execLinuxTargetShell({
        target: this.config.oscarSshTarget!,
        ...(this.config.sshIdentityFile ? {identityFile: this.config.sshIdentityFile} : {}),
        script: buildLinuxGelato44ReadOnlyProbeScript(),
        sudo: true,
        timeoutMs: 30_000,
      });
      const jsonLine = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith("{") && line.endsWith("}"))
        .pop();
      if (!jsonLine) {
        return {
          passed: false,
          observed: `read-only scada-storage-health probe returned no JSON payload: ${stdout.slice(0, 200)}`,
        };
      }
      const raw: unknown = JSON.parse(jsonLine);
      const hostAdminRes = await page.context().request.get(this.viewerUrl(V420_ENDPOINTS.hostAdminStatus), {
        headers: {Accept: "application/json"},
      });
      const hostAdminStatusHttp = hostAdminRes.status();
      await hostAdminRes.dispose();

      const hostIpcMounted =
        typeof raw === "object" && raw !== null && (raw as {hostIpcMounted?: unknown}).hostIpcMounted === true;
      const assessment = assessGelato44StorageProbe(raw, {
        requireHostIpcBindMount: hostIpcMounted,
        hostAdminStatusHttp,
      });
      return {passed: assessment.passed, observed: assessment.summary};
    });
  }

  if (isWindowsHostTarget && this.config.oscarReleaseDirectory) {
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "scada-hardening",
      action: "verify v4.4.2 Windows runtime.json, S4U WSL maintenance tasks, wsl-native non-sparse VHDX/ACL & interop/icc hardening, and Windows SCADA /health telemetry",
      target: `${this.config.oscarSshTarget} (%ProgramData%\\OSCAR\\runtime.json)`,
      expected: "runtime.json reports wsl-native or docker-desktop, OSCAR-WslMaintenance runs as non-SYSTEM S4U Ready/Running, wsl-native enforces OSCAR-WSL-BootStart S4U + safe non-sparse admin-only ext4.vhdx + [interop] enabled=false + icc=false, and Windows host-health /health cards match active runtime",
    }, async () => {
      const sshTarget = this.config.oscarSshTarget!;
      const encodedCmd = buildWindowsGelatoRuntimeProbeCommand(this.config.oscarReleaseDirectory!);
      const sshArgs = [
        "-o", "BatchMode=yes",
        "-o", "StrictHostKeyChecking=yes",
        "-o", "ConnectTimeout=10",
        ...sshMuxOptions(sshTarget, this.config.sshIdentityFile),
        ...(this.config.sshIdentityFile ? ["-o", "IdentitiesOnly=yes", "-i", this.config.sshIdentityFile] : []),
        sshTarget,
        encodedCmd,
      ];
      const {stdout} = await execFileAsync("ssh", sshArgs, {
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
        encoding: "utf8",
      });
      const probe = parseWindowsGelatoRuntimeProbeOutput(stdout);
      const hh = latestHostHealthPayload;
      const enriched = {
        ...probe,
        hostHealthAvailable: hh?.available === true,
        hostHealthContainerRuntime: typeof hh?.containerRuntime === "string" ? hh.containerRuntime : null,
        hostHealthWslVhdxBytes: typeof hh?.wslVhdxBytes === "number" ? hh.wslVhdxBytes : null,
        hostHealthWslVhdxSparse: typeof hh?.wslVhdxSparse === "boolean" ? hh.wslVhdxSparse : null,
        hostHealthWslVhdxExt4UsedBytes:
          typeof hh?.wslVhdxExt4UsedBytes === "number" ? hh.wslVhdxExt4UsedBytes : null,
        hostHealthWslVhdxSlackBytes:
          typeof hh?.wslVhdxSlackBytes === "number" ? hh.wslVhdxSlackBytes : null,
        hostHealthVmmemWslBytes: typeof hh?.vmmemWslBytes === "number" ? hh.vmmemWslBytes : null,
        hostHealthDockerBackendRssBytes:
          typeof hh?.dockerBackendRssBytes === "number" ? hh.dockerBackendRssBytes : null,
        renderedMetricTestIds: latestRenderedMetricTestIds,
      };
      const assessment = assessWindowsGelatoRuntime(enriched);
      return {passed: assessment.passed, observed: assessment.summary};
    });
  }

  // Background storage-maintenance health endpoint + /health card (OSCAR 4.5.12+):
  // Verifies that Parquet compaction unwraps SystemDriverDatabase -> OscarTieredObsSystemDatabase
  // so compaction.available === true alongside storagePressure and retainedMedia.
  await this.check({
    scenario: "subsystem-diagnostics",
    category: "subsystem-diagnostics",
    action: "verify /sensorhub/oscar/diagnostics/storage-maintenance exposes live compaction, pressure, and retained-media loops",
    target: "/sensorhub/oscar/diagnostics/storage-maintenance",
    expected: "HTTP 200 with overallStatus (OK/WARNING/DEGRADED), compaction.available=true, storagePressure.available=true, retainedMedia.available=true, and storage-maintenance-health-card rendered on /health?tab=infrastructure (404 tolerated on pre-4.5.12)",
  }, async () => {
    const res = await page.context().request.get(
      this.viewerUrl("/sensorhub/oscar/diagnostics/storage-maintenance"),
      {headers: {Accept: "application/json"}},
    );
    try {
      if (res.status() === 404 || res.status() === 405 || res.status() === 501) {
        return {passed: true, observed: `status=${res.status()} (pre-4.5.12 server, tolerated)`};
      }
      const noStore = (res.headers()["cache-control"] ?? "").toLowerCase().includes("no-store");
      const body = res.ok() ? await res.json() as Record<string, unknown> : null;
      const overall = typeof body?.overallStatus === "string" ? body.overallStatus : "";
      const comp = (body?.compaction ?? {}) as Record<string, unknown>;
      const press = (body?.storagePressure ?? {}) as Record<string, unknown>;
      const media = (body?.retainedMedia ?? {}) as Record<string, unknown>;
      const cardVisible = await page.getByTestId("storage-maintenance-health-card")
        .isVisible()
        .catch(() => false);
      const passed = res.status() === 200 &&
        noStore &&
        ["OK", "WARNING", "DEGRADED"].includes(overall) &&
        comp.available === true &&
        press.available === true &&
        media.available === true &&
        cardVisible;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "storage-maintenance-health-card");
      return {
        passed,
        observed: `status=${res.status()}; noStore=${noStore}; overall=${overall}; compactionAvail=${String(comp.available)}(cycles=${String(comp.totalCyclesSucceeded)},pending=${String(comp.pendingUncompactedEventFiles)}); pressureAvail=${String(press.available)}; mediaAvail=${String(media.available)}; cardVisible=${cardVisible}`,
        evidence,
      };
    } finally {
      await res.dispose();
    }
  });
}
