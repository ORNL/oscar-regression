import type {Page} from "playwright";
import {isWindowsReleasePath} from "../config.js";
import {execLinuxTargetShell} from "../ssh-mux.js";
import {sleep} from "../util.js";
import {V420_ENDPOINTS} from "../v420-analytics-and-admin.js";
import {
  assessHostIpcBindMount,
  assessScadaHostHealthUi,
  V440_HOST_HEALTH_ENDPOINT,
  V440_HOST_IPC_CONTROL_DIRS,
  type HostIpcBindMountProbe,
  type HostIpcControlDirName,
  type HostIpcControlDirStatus,
} from "../v440-gelato-oracles.js";
import type {ScenarioRunnerHost} from "./index.js";

/**
 * OSCAR v4.4.0 (Gelato) diagnostics checks (#260, #257, #256):
 * 1. Extended SCADA `/sensorhub/oscar/diagnostics/host-health` payload & `/health` UI rendering
 *    without Linux VHDX clutter and with 0 console/page errors.
 * 2. Bind-mounted `/run/oscar-host-ipc` non-symlink control directory verification &
 *    `/sensorhub/oscar/host-admin/status` clean HTTP 200 response on Linux host targets
 *    (supporting both remote SSH and `OSCAR_SSH_TARGET=local`).
 */
export async function runGelato44DiagnosticsChecks(
  this: ScenarioRunnerHost,
  page: Page,
): Promise<void> {
  const isLinuxHostTarget = Boolean(
    this.config.oscarSshTarget && !isWindowsReleasePath(this.config.oscarReleaseDirectory),
  );

  await this.check({
    scenario: "subsystem-diagnostics",
    category: "gelato-44",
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

      await this.goto(page, "/health?tab=infrastructure");
      await page.getByTestId("health-panel-infrastructure").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      if (
        apiPayload !== null
        && typeof apiPayload === "object"
        && (apiPayload as {available?: unknown}).available === true
      ) {
        await page
          .getByTestId("host-hardware-health-card")
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .catch(() => {});
      }
      await sleep(500);
      const renderedMetricTestIds = await page
        .locator('[data-testid^="host-health-metric-"]')
        .evaluateAll((els) =>
          els
            .map((el) => el.getAttribute("data-testid") ?? "")
            .filter((id) => id.length > 0),
        )
        .catch(() => [] as string[]);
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
      category: "gelato-44",
      action: "verify v4.4.0 bind-mounted /run/oscar-host-ipc non-symlink control directories and clean bridge response",
      target: "/run/oscar-host-ipc and /sensorhub/oscar/host-admin/status",
      expected: "when ./host-ipc is mounted at /run/oscar-host-ipc, the mount is read-write bind, all 4 host-IPC control directories exist non-symlinked, and /sensorhub/oscar/host-admin/status responds HTTP 200",
    }, async () => {
      const ipcScript = [
        "set -eu",
        "oscar_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=oscar --format '{{.ID}}' | head -n 1)",
        "test -n \"$oscar_cid\"",
        "mount_line=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination \"/run/oscar-host-ipc\"}}{{.Type}}|{{.Destination}}|{{.RW}}{{end}}{{end}}' \"$oscar_cid\")",
        "exec_out=$(docker exec \"$oscar_cid\" sh -eu -c 'for p in /run/oscar-host-ipc /run/oscar-host-ipc/usb-backup-control /run/oscar-host-ipc/sandbox-control /run/oscar-host-ipc/host-admin-control /run/oscar-host-ipc/update-control; do ex=0; isd=0; isl=0; [ -L \"$p\" ] && isl=1; { [ -e \"$p\" ] || [ -L \"$p\" ]; } && ex=1; [ -d \"$p\" ] && [ ! -L \"$p\" ] && isd=1; printf \"%s=%s:%s:%s\\n\" \"$p\" \"$ex\" \"$isd\" \"$isl\"; done')",
        "printf 'MOUNT=%s\\n%s\\n' \"$mount_line\" \"$exec_out\"",
      ].join("; ");
      const stdout = await execLinuxTargetShell({
        target: this.config.oscarSshTarget!,
        ...(this.config.sshIdentityFile ? {identityFile: this.config.sshIdentityFile} : {}),
        script: ipcScript,
        sudo: true,
      });
      const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const mountLine = lines.find((l) => l.startsWith("MOUNT="))?.slice("MOUNT=".length) ?? "";
      const [mountType = "", mountDestination = "", mountRwRaw = ""] = mountLine.split("|");
      const parsePathState = (path: string): HostIpcControlDirStatus => {
        const raw = lines.find((l) => l.startsWith(`${path}=`))?.slice(path.length + 1) ?? "0:0:0";
        const [ex, isd, isl] = raw.split(":");
        return {exists: ex === "1", isDirectory: isd === "1", isSymlink: isl === "1"};
      };
      const rootState = parsePathState("/run/oscar-host-ipc");
      const controlDirs: Partial<Record<HostIpcControlDirName, HostIpcControlDirStatus>> = {};
      for (const dirName of V440_HOST_IPC_CONTROL_DIRS) {
        controlDirs[dirName] = parsePathState(`/run/oscar-host-ipc/${dirName}`);
      }
      const hostAdminRes = await page.context().request.get(this.viewerUrl(V420_ENDPOINTS.hostAdminStatus), {
        headers: {Accept: "application/json"},
      });
      const hostAdminStatusHttp = hostAdminRes.status();
      await hostAdminRes.dispose();

      const ipcProbe: HostIpcBindMountProbe = {
        hostIpcMounted: mountDestination === "/run/oscar-host-ipc",
        mountType,
        mountDestination,
        mountReadWrite: mountRwRaw === "true",
        rootExists: rootState.exists,
        rootIsDirectory: rootState.isDirectory,
        rootIsSymlink: rootState.isSymlink,
        controlDirs,
        hostAdminStatusHttp,
      };
      const assessment = assessHostIpcBindMount(ipcProbe, {
        requireBindMount: ipcProbe.hostIpcMounted,
      });
      return {passed: assessment.passed, observed: assessment.summary};
    });
  }
}
