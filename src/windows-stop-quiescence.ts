import {isWindowsReleasePath} from "./config.js";
import {WINDOWS_DOCKER_RUNTIME_SHIM_PS_LINES} from "./metrics.js";

export const WINDOWS_STOP_PRIMARY_COMPOSE_PROJECT = "oscar";
export const WINDOWS_STOP_BRIDGE_PROJECTS = [
  "oscar-usb-backup",
  "oscar-sandbox-bridge",
  "oscar-update-bridge",
  "oscar-host-admin-bridge",
] as const;

export const WINDOWS_STOP_QUIESCENCE_DEFAULT_WINDOW_MS = 20_000;
export const WINDOWS_STOP_QUIESCENCE_MIN_WINDOW_MS = 5_000;
export const WINDOWS_STOP_QUIESCENCE_POLL_INTERVAL_MS = 2_000;
export const WINDOWS_STOP_QUIESCENCE_MIN_SAMPLES = 3;

const WINDOWS_BRIDGE_PROJECT_SET = new Set<string>(WINDOWS_STOP_BRIDGE_PROJECTS);
const ACTIVE_CONTAINER_STATES = new Set(["running", "restarting", "created", "paused"]);
const PRIMARY_FLAP_EVENT_ACTIONS = new Set(["create", "start", "restart", "unpause"]);
const BRIDGE_ACTIVITY_EVENT_ACTIONS = new Set(["create", "start", "restart", "unpause", "die", "destroy"]);

export type QuiescenceContainerClass = "primary-oscar" | "windows-bridge" | "unrelated";

export interface ObservedHostContainer {
  id: string;
  name: string;
  image?: string;
  state: string;
  status?: string;
  composeProject?: string;
  composeService?: string;
}

export interface HostContainerQuiescenceSnapshot {
  capturedAtMs: number;
  containers: readonly ObservedHostContainer[];
}

export interface HostContainerLifecycleEvent {
  timeMs?: number;
  action: string;
  containerId?: string;
  containerName?: string;
  composeProject?: string;
}

export interface StoppedHostContainerQuiescenceObservation {
  stopCommandExitCode: number;
  observationWindowMs: number;
  snapshots: readonly HostContainerQuiescenceSnapshot[];
  dockerEvents?: readonly HostContainerLifecycleEvent[];
  restartSucceeded?: boolean;
}

export interface QuiescenceAssessment {
  passed: boolean;
  failures: string[];
  runningPrimaryContainers: string[];
  spawnedBridgeContainers: string[];
  flappingContainers: string[];
  summary: string;
}

/**
 * Parses Docker `--format '{{json .}}'` `Labels` fields (either comma-separated
 * `"k1=v1,k2=v2"` strings from `docker ps` or object maps from `docker events`).
 */
export function parseDockerLabels(rawLabels: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawLabels) return out;
  if (typeof rawLabels === "string") {
    for (const part of rawLabels.split(",")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key) out[key] = val;
    }
    return out;
  }
  if (typeof rawLabels === "object" && !Array.isArray(rawLabels)) {
    for (const [key, val] of Object.entries(rawLabels as Record<string, unknown>)) {
      if (typeof val === "string") out[key] = val;
    }
  }
  return out;
}

/** Parses newline-delimited JSON output from `docker ps --all --no-trunc --format '{{json .}}'`. */
export function parseDockerPsJsonLines(stdout: string): ObservedHostContainer[] {
  const containers: ObservedHostContainer[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      const labels = parseDockerLabels(parsed.Labels);
      const rawName = String(parsed.Names ?? parsed.Name ?? "").trim().replace(/^\/+/, "");
      const id = String(parsed.ID ?? parsed.Id ?? "").trim();
      const state = String(parsed.State ?? "").trim().toLowerCase();
      const status = String(parsed.Status ?? "").trim();
      const image = String(parsed.Image ?? "").trim();
      const composeProject = (labels["com.docker.compose.project"] ?? "").trim();
      const composeService = (labels["com.docker.compose.service"] ?? "").trim();
      containers.push({
        id,
        name: rawName,
        ...(image ? {image} : {}),
        state,
        ...(status ? {status} : {}),
        ...(composeProject ? {composeProject} : {}),
        ...(composeService ? {composeService} : {}),
      });
    } catch {
      // Ignore non-JSON lines from Docker CLI noise.
    }
  }
  return containers;
}

/** Parses newline-delimited JSON output from `docker events --filter type=container --format '{{json .}}'`. */
export function parseDockerEventsJsonLines(stdout: string): HostContainerLifecycleEvent[] {
  const events: HostContainerLifecycleEvent[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as {
        Action?: unknown;
        status?: unknown;
        id?: unknown;
        time?: unknown;
        timeNano?: unknown;
        Actor?: {ID?: unknown; Attributes?: Record<string, unknown>};
      };
      const action = String(parsed.Action ?? parsed.status ?? "").trim();
      if (!action) continue;
      const attrs = parseDockerLabels(parsed.Actor?.Attributes);
      const containerId = String(parsed.id ?? parsed.Actor?.ID ?? "").trim();
      const containerName = (attrs.name ?? "").trim().replace(/^\/+/, "");
      const composeProject = (attrs["com.docker.compose.project"] ?? "").trim();
      let timeMs: number | undefined;
      if (typeof parsed.timeNano === "number" && Number.isFinite(parsed.timeNano) && parsed.timeNano > 0) {
        timeMs = Math.floor(parsed.timeNano / 1_000_000);
      } else if (typeof parsed.time === "number" && Number.isFinite(parsed.time) && parsed.time > 0) {
        timeMs = Math.floor(parsed.time * 1_000);
      }
      events.push({
        ...(timeMs !== undefined ? {timeMs} : {}),
        action,
        ...(containerId ? {containerId} : {}),
        ...(containerName ? {containerName} : {}),
        ...(composeProject ? {composeProject} : {}),
      });
    } catch {
      // Ignore malformed lines.
    }
  }
  return events;
}

/**
 * Classifies a container into the primary OSCAR Compose stack
 * (`com.docker.compose.project=oscar`), one of the Windows ephemeral bridge
 * helpers (`oscar-usb-backup`, `oscar-sandbox-bridge`, `oscar-update-bridge`,
 * `oscar-host-admin-bridge`), or an unrelated host container.
 */
export function classifyQuiescenceContainer(
  container: {name?: string | undefined; composeProject?: string | undefined},
): QuiescenceContainerClass {
  const project = (container.composeProject ?? "").trim().toLowerCase();
  if (project === WINDOWS_STOP_PRIMARY_COMPOSE_PROJECT) {
    return "primary-oscar";
  }
  if (WINDOWS_BRIDGE_PROJECT_SET.has(project)) {
    return "windows-bridge";
  }
  const normalizedName = (container.name ?? "").trim().replace(/^\/+/, "").toLowerCase();
  for (const bridge of WINDOWS_STOP_BRIDGE_PROJECTS) {
    if (normalizedName === bridge || normalizedName.startsWith(`${bridge}-`) || normalizedName.startsWith(`${bridge}_`)) {
      return "windows-bridge";
    }
  }
  return "unrelated";
}

/** Returns true for any non-stopped container state (`running`, `restarting`, `created`, `paused`). */
export function isActiveContainerState(state: string): boolean {
  return ACTIVE_CONTAINER_STATES.has(state.trim().toLowerCase());
}

/**
 * Evaluates post-`oscar.bat stop` container snapshots and optional Docker
 * lifecycle events over an idle observation window (`ORNL/oscar#234`).
 *
 * Fails if:
 *   - `oscar.bat stop` returned a non-zero exit code;
 *   - any `com.docker.compose.project=oscar` container remains active (`running`,
 *     `restarting`, `created`, `paused`) or flaps/restarts during the idle window;
 *   - any Windows bridge ephemeral container (`oscar-usb-backup`,
 *     `oscar-sandbox-bridge`, `oscar-update-bridge`, `oscar-host-admin-bridge`)
 *     spawns or appears during the idle window;
 *   - too few snapshots or too short an observation window was captured; or
 *   - post-check `oscar.bat start` recovery failed.
 */
export function assessStoppedHostContainerQuiescence(
  obs: StoppedHostContainerQuiescenceObservation,
  options?: {
    minSamples?: number;
    minWindowMs?: number;
  },
): QuiescenceAssessment {
  const minSamples = options?.minSamples ?? WINDOWS_STOP_QUIESCENCE_MIN_SAMPLES;
  const minWindowMs = options?.minWindowMs ?? WINDOWS_STOP_QUIESCENCE_MIN_WINDOW_MS;
  const failures: string[] = [];
  const runningPrimaryContainers: string[] = [];
  const spawnedBridgeContainers: string[] = [];
  const flappingContainers: string[] = [];

  if (!Number.isInteger(obs.stopCommandExitCode) || obs.stopCommandExitCode !== 0) {
    failures.push(`oscar.bat stop exited with code ${obs.stopCommandExitCode} (expected 0)`);
  }
  if (obs.snapshots.length < minSamples) {
    failures.push(`captured ${obs.snapshots.length} container snapshots < required ${minSamples}`);
  }
  if (!Number.isFinite(obs.observationWindowMs) || obs.observationWindowMs < minWindowMs) {
    failures.push(`observationWindowMs=${obs.observationWindowMs} < ${minWindowMs}`);
  }

  const seenRunningPrimary = new Set<string>();
  const seenSpawnedBridge = new Set<string>();
  const seenFlapping = new Set<string>();
  const primaryLastStateByKey = new Map<string, string>();
  const initialPrimaryIds = new Set<string>();

  obs.snapshots.forEach((snapshot, sampleIndex) => {
    for (const container of snapshot.containers) {
      const kind = classifyQuiescenceContainer(container);
      const stateLower = (container.state ?? "").trim().toLowerCase();
      const label = container.composeService || container.name || container.id || "unknown";

      if (kind === "primary-oscar") {
        const key = container.id || container.name || label;
        if (sampleIndex === 0 && container.id) {
          initialPrimaryIds.add(container.id);
        }
        if (isActiveContainerState(stateLower)) {
          const desc = `${label}(${stateLower}@sample#${sampleIndex})`;
          if (!seenRunningPrimary.has(desc)) {
            seenRunningPrimary.add(desc);
            runningPrimaryContainers.push(desc);
          }
        }
        const prevState = primaryLastStateByKey.get(key);
        if (prevState !== undefined && prevState !== stateLower) {
          const flapDesc = `${label}:${prevState}->${stateLower}@sample#${sampleIndex}`;
          if (!seenFlapping.has(flapDesc)) {
            seenFlapping.add(flapDesc);
            flappingContainers.push(flapDesc);
          }
        } else if (sampleIndex > 0 && container.id && !initialPrimaryIds.has(container.id)) {
          const appearDesc = `${label}:spawned(${stateLower || "unknown"})@sample#${sampleIndex}`;
          if (!seenFlapping.has(appearDesc)) {
            seenFlapping.add(appearDesc);
            flappingContainers.push(appearDesc);
          }
        }
        primaryLastStateByKey.set(key, stateLower);
        continue;
      }

      if (kind === "windows-bridge") {
        const bridgeName = container.composeProject || container.name || container.id || "windows-bridge";
        const desc = `${bridgeName}(${stateLower || "present"}@sample#${sampleIndex})`;
        if (!seenSpawnedBridge.has(desc)) {
          seenSpawnedBridge.add(desc);
          spawnedBridgeContainers.push(desc);
        }
      }
    }
  });

  for (const ev of obs.dockerEvents ?? []) {
    const actionLower = (ev.action ?? "").trim().toLowerCase();
    const kind = classifyQuiescenceContainer({
      name: ev.containerName,
      composeProject: ev.composeProject,
    });
    if (kind === "primary-oscar" && PRIMARY_FLAP_EVENT_ACTIONS.has(actionLower)) {
      const desc = `${ev.containerName || ev.containerId || "oscar"}:event(${actionLower})`;
      if (!seenFlapping.has(desc)) {
        seenFlapping.add(desc);
        flappingContainers.push(desc);
      }
    } else if (kind === "windows-bridge" && BRIDGE_ACTIVITY_EVENT_ACTIONS.has(actionLower)) {
      const desc = `${ev.composeProject || ev.containerName || ev.containerId || "windows-bridge"}:event(${actionLower})`;
      if (!seenSpawnedBridge.has(desc)) {
        seenSpawnedBridge.add(desc);
        spawnedBridgeContainers.push(desc);
      }
    }
  }

  if (runningPrimaryContainers.length > 0) {
    failures.push(
      `primary com.docker.compose.project=oscar container(s) remained active after stop: ${runningPrimaryContainers.slice(0, 6).join(", ")}`,
    );
  }
  if (flappingContainers.length > 0) {
    failures.push(
      `primary OSCAR container(s) flapped/restarted during idle window: ${flappingContainers.slice(0, 6).join(", ")}`,
    );
  }
  if (spawnedBridgeContainers.length > 0) {
    failures.push(
      `Windows bridge ephemeral container(s) spawned during idle window: ${spawnedBridgeContainers.slice(0, 6).join(", ")}`,
    );
  }
  if (obs.restartSucceeded === false) {
    failures.push("oscar.bat start failed to restore deployment after quiescence window");
  }

  return {
    passed: failures.length === 0,
    failures,
    runningPrimaryContainers,
    spawnedBridgeContainers,
    flappingContainers,
    summary: `stopExit=${obs.stopCommandExitCode}; window=${Math.round(obs.observationWindowMs)}ms; ` +
      `snapshots=${obs.snapshots.length}; activePrimary=${runningPrimaryContainers.length}; ` +
      `flapping=${flappingContainers.length}; spawnedBridges=${spawnedBridgeContainers.length}` +
      (obs.restartSucceeded !== undefined ? `; restartOk=${obs.restartSucceeded}` : ""),
  };
}

/**
 * Builds an encoded Windows PowerShell command for SSH execution that runs
 * `<releaseDir>\oscar.bat stop`, samples `docker ps --all --no-trunc` repeatedly
 * across `windowMs`, and captures `docker events` over that exact idle window.
 */
export function buildWindowsStopQuiescenceCommand(
  releaseDirectory: string,
  options?: {
    windowMs?: number;
    pollIntervalMs?: number;
  },
): string {
  if (!isWindowsReleasePath(releaseDirectory)) {
    throw new Error(`Expected canonical Windows release directory, got: ${releaseDirectory}`);
  }
  const windowMs = Math.max(
    WINDOWS_STOP_QUIESCENCE_MIN_WINDOW_MS,
    Math.round(options?.windowMs ?? WINDOWS_STOP_QUIESCENCE_DEFAULT_WINDOW_MS),
  );
  const pollIntervalMs = Math.max(
    500,
    Math.round(options?.pollIntervalMs ?? WINDOWS_STOP_QUIESCENCE_POLL_INTERVAL_MS),
  );
  const escapedDir = releaseDirectory.replaceAll("'", "''");

  const ps = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Continue'",
    ...WINDOWS_DOCKER_RUNTIME_SHIM_PS_LINES,
    `$releaseDir = '${escapedDir}'`,
    "$bat = Join-Path $releaseDir 'oscar.bat'",
    "if (-not (Test-Path -LiteralPath $bat)) { [Console]::Out.WriteLine('__STOP_EXIT__\t127'); [Console]::Out.WriteLine('__END__'); exit 0 }",
    "& cmd.exe /c \"`\"$bat`\" stop\" 2>&1 | Out-Null",
    "$stopCode = $LASTEXITCODE",
    "[Console]::Out.WriteLine(\"__STOP_EXIT__`t$stopCode\")",
    "$windowStart = [DateTimeOffset]::UtcNow",
    "$sinceEpoch = $windowStart.ToUnixTimeSeconds()",
    `$windowMs = ${windowMs}`,
    `$pollMs = ${pollIntervalMs}`,
    "$sw = [System.Diagnostics.Stopwatch]::StartNew()",
    "while ($true) {",
    "  $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
    "  [Console]::Out.WriteLine(\"__SNAPSHOT__`t$nowMs\")",
    "  & docker ps --all --no-trunc --format '{{json .}}' 2>$null",
    "  if ($sw.ElapsedMilliseconds -ge $windowMs) { break }",
    "  $remaining = $windowMs - $sw.ElapsedMilliseconds",
    "  $sleepMs = [Math]::Min($pollMs, [Math]::Max(250, [int]$remaining))",
    "  Start-Sleep -Milliseconds $sleepMs",
    "}",
    "$elapsedMs = [int64]$sw.ElapsedMilliseconds",
    "$untilEpoch = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()",
    "[Console]::Out.WriteLine(\"__WINDOW_MS__`t$elapsedMs\")",
    "[Console]::Out.WriteLine('__EVENTS__')",
    "& docker events --since \"$sinceEpoch\" --until \"$untilEpoch\" --filter 'type=container' --format '{{json .}}' 2>$null",
    "[Console]::Out.WriteLine('__END__')",
  ].join("\n");
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(ps, "utf16le").toString("base64")}`;
}

/** Builds an encoded Windows PowerShell command to restore the stopped deployment via `oscar.bat start`. */
export function buildWindowsStartDeploymentCommand(releaseDirectory: string): string {
  if (!isWindowsReleasePath(releaseDirectory)) {
    throw new Error(`Expected canonical Windows release directory, got: ${releaseDirectory}`);
  }
  const escapedDir = releaseDirectory.replaceAll("'", "''");
  const ps = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Continue'",
    ...WINDOWS_DOCKER_RUNTIME_SHIM_PS_LINES,
    `$releaseDir = '${escapedDir}'`,
    "$bat = Join-Path $releaseDir 'oscar.bat'",
    "& cmd.exe /c \"`\"$bat`\" start\"",
    "exit $LASTEXITCODE",
  ].join("\n");
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(ps, "utf16le").toString("base64")}`;
}

/** Parses stdout from {@link buildWindowsStopQuiescenceCommand} into an assessment observation. */
export function parseWindowsStopQuiescenceOutput(
  stdout: string,
): StoppedHostContainerQuiescenceObservation {
  let stopCommandExitCode = -1;
  let observationWindowMs = 0;
  const snapshots: HostContainerQuiescenceSnapshot[] = [];
  const eventLines: string[] = [];
  let mode: "none" | "snapshot" | "events" = "none";
  let currentCapturedAtMs = 0;
  let currentLines: string[] = [];

  const flushSnapshot = () => {
    if (mode === "snapshot") {
      snapshots.push({
        capturedAtMs: currentCapturedAtMs,
        containers: parseDockerPsJsonLines(currentLines.join("\n")),
      });
      currentLines = [];
    }
  };

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("__STOP_EXIT__\t")) {
      stopCommandExitCode = Number.parseInt(line.slice("__STOP_EXIT__\t".length).trim(), 10);
      continue;
    }
    if (line.startsWith("__SNAPSHOT__\t")) {
      flushSnapshot();
      mode = "snapshot";
      currentCapturedAtMs = Number.parseInt(line.slice("__SNAPSHOT__\t".length).trim(), 10) || 0;
      currentLines = [];
      continue;
    }
    if (line.startsWith("__WINDOW_MS__\t")) {
      flushSnapshot();
      mode = "none";
      observationWindowMs = Number.parseInt(line.slice("__WINDOW_MS__\t".length).trim(), 10) || 0;
      continue;
    }
    if (line === "__EVENTS__") {
      flushSnapshot();
      mode = "events";
      continue;
    }
    if (line === "__END__") {
      flushSnapshot();
      mode = "none";
      break;
    }
    if (mode === "snapshot") {
      currentLines.push(line);
    } else if (mode === "events") {
      eventLines.push(line);
    }
  }
  flushSnapshot();

  if (observationWindowMs <= 0 && snapshots.length >= 2) {
    const first = snapshots[0]!.capturedAtMs;
    const last = snapshots[snapshots.length - 1]!.capturedAtMs;
    if (last > first) observationWindowMs = last - first;
  }

  return {
    stopCommandExitCode: Number.isFinite(stopCommandExitCode) ? stopCommandExitCode : -1,
    observationWindowMs,
    snapshots,
    dockerEvents: parseDockerEventsJsonLines(eventLines.join("\n")),
  };
}
