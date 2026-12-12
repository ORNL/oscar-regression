/**
 * Pure, unit-testable validation oracles for OSCAR v4.4.0 (Gelato, Milestone #16):
 * - ORNL/oscar#248: National Statistics refresh latency (< 15 s) isolated from stage sealing
 * - ORNL/oscar#255: Date-sharded YYYY/MM/ buckets (dailyfiles/adjudication/reports),
 *   MediaSetStore v2 (retained-media/v2/events/YYYY/MM/...) & 00..ff queue sharding + dual-read
 * - ORNL/oscar#256: Bind-mounted non-symlink /run/oscar-host-ipc control queues
 * - ORNL/oscar#257 / #260: Extended SCADA /sensorhub/oscar/diagnostics/host-health telemetry
 *   and clean Linux /health rendering without Windows VHDX clutter
 * - ORNL/oscar#259: PostgreSQL 19 constant-size commandstatus_reporttime_brin_idx BRIN index
 *   and zero-spill direct-join EXPLAIN (FORMAT JSON) plan (zero Materialize / CTE spill barrier)
 * - ORNL/oscar#261: Retired-lane N42 persistence/display, nginx client_body_buffer_size >= 512k
 *   (zero /tmp/client_temp buffering warnings), and zero 503 teardown `baseUrl` console errors
 *
 * All live runtime checks are version-gated at >= 4.4.0 via {@link isV440Release} so
 * OSCAR <= 4.3.x test deployments and Nimo local certifier runs remain 100% compatible.
 */

import {isReleaseAtLeast} from "./storage-oracles.js";

export const V440_MIN_RELEASE = {major: 4, minor: 4, patch: 0} as const;

export function isV440Release(release: string): boolean {
  return isReleaseAtLeast(
    release,
    V440_MIN_RELEASE.major,
    V440_MIN_RELEASE.minor,
    V440_MIN_RELEASE.patch,
  );
}

export const V440_HOST_HEALTH_ENDPOINT = "/sensorhub/oscar/diagnostics/host-health" as const;
export const V440_NATIONAL_STATS_MAX_REFRESH_MS = 15_000 as const;
export const V440_HOST_IPC_ROOT = "/run/oscar-host-ipc" as const;
export const V440_HOST_IPC_CONTROL_DIRS = [
  "usb-backup-control",
  "sandbox-control",
  "host-admin-control",
  "update-control",
] as const;
export type HostIpcControlDirName = (typeof V440_HOST_IPC_CONTROL_DIRS)[number];

export const V440_SHARDED_BUCKETS = ["dailyfiles", "adjudication", "reports"] as const;
export type ShardedBucketName = (typeof V440_SHARDED_BUCKETS)[number];

export const V440_COMMANDSTATUS_BRIN_INDEX_NAME = "commandstatus_reporttime_brin_idx" as const;
export const V440_COMMANDSTATUS_BRIN_MAX_BYTES = 2 * 1024 * 1024;
export const V440_GATEWAY_MIN_CLIENT_BODY_BUFFER_BYTES = 512 * 1024;

export const V440_EXTENDED_SCADA_FIELDS = [
  "inodeUsedPct",
  "inodeUsedCount",
  "inodeTotalCount",
  "maxFlatDirEntries",
  "backupLastVerifiedAt",
  "backupVerifyPassed",
  "backupVerifyMessage",
  "containerRuntime",
  "wslVhdxBytes",
  "wslVhdxSparse",
  "dockerBackendRssBytes",
  "vmmemWslBytes",
  "hostWatchdogActive",
] as const;

export const V440_WINDOWS_ONLY_SCADA_FIELDS = [
  "wslVhdxBytes",
  "wslVhdxSparse",
  "dockerBackendRssBytes",
  "vmmemWslBytes",
  "wslGuestRebootRequired",
  "wslGuestPendingSecurityUpdates",
  "wslGuestLastPatchedAt",
] as const;

export const V440_SCADA_METRIC_TESTIDS = {
  inodes: "host-health-metric-inodes",
  flatDir: "host-health-metric-flat-dir",
  backupVerify: "host-health-metric-backup-verify",
  watchdog: "host-health-metric-watchdog",
  runtime: "host-health-metric-runtime",
  wslVhdx: "host-health-metric-wsl-vhdx",
  vmmemWsl: "host-health-metric-vmmem-wsl",
  dockerBackendRss: "host-health-metric-docker-backend-rss",
  wslGuestMaintenance: "host-health-metric-wsl-guest-maintenance",
  windowsMaintenanceCard: "windows-host-maintenance-guidance-card",
} as const;

export const V440_WINDOWS_ONLY_UI_TESTIDS = [
  V440_SCADA_METRIC_TESTIDS.wslVhdx,
  V440_SCADA_METRIC_TESTIDS.vmmemWsl,
  V440_SCADA_METRIC_TESTIDS.dockerBackendRss,
  V440_SCADA_METRIC_TESTIDS.wslGuestMaintenance,
  V440_SCADA_METRIC_TESTIDS.windowsMaintenanceCard,
] as const;

export const V440_BASEURL_CONSOLE_ERROR_PATTERN =
  /Cannot read properties of undefined \(reading ['"]baseUrl['"]\)/i;

export const V440_NGINX_CLIENT_TEMP_PATTERN =
  /(?:a client request body is buffered to a temporary file|\/tmp\/client_temp)/i;

const YEAR_MONTH_SHARDED_KEY_PATTERN = /^\d{4}\/(?:0[1-9]|1[0-2])\/[^/]+$/;
const RETAINED_MEDIA_V2_EVENT_PATTERN =
  /^retained-media\/v2\/events\/\d{4}\/(?:0[1-9]|1[0-2])\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+(?:\/.*)?$/;
const RETAINED_MEDIA_V1_EVENT_PATTERN =
  /^retained-media\/v1\/events\/[A-Za-z0-9_-]+\/lanes\/[A-Za-z0-9_-]+\/cameras\/[A-Za-z0-9_-]+(?:\/.*)?$/;
const LINUX_RUNTIMES = new Set(["linux-dockerd", "docker-ce", "linux-docker-ce", "docker"]);

function isLinuxOsFamily(osFamily: string | null): boolean {
  if (!osFamily) return false;
  return /\b(?:linux|ubuntu|debian|rhel|centos|rocky|alma|fedora|suse)\b/i.test(osFamily);
}

export interface GelatoAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

function isIsoTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

// ============================================================================
// #259 — PostgreSQL 19 commandstatus BRIN & Zero-Spill Direct-Join Oracle
// ============================================================================

export interface ExplainPlanInspection {
  valid: boolean;
  hasMaterializeBarrier: boolean;
  hasCteScanBarrier: boolean;
  hasTempDiskSpill: boolean;
  nodeTypes: string[];
  reasons: string[];
}

/**
 * Recursively inspects a PostgreSQL `EXPLAIN (FORMAT JSON)` plan tree for
 * `Materialize` barriers, `CTE Scan` (`matched_cs`) barriers, or disk temp spills.
 */
export function inspectExplainJsonForMaterializeOrSpill(explainJson: unknown): ExplainPlanInspection {
  const nodeTypes: string[] = [];
  const reasons: string[] = [];
  let hasMaterializeBarrier = false;
  let hasCteScanBarrier = false;
  let hasTempDiskSpill = false;

  const rootPlan = (() => {
    if (Array.isArray(explainJson) && explainJson.length > 0 && isRecord(explainJson[0])) {
      return isRecord(explainJson[0].Plan) ? explainJson[0].Plan : explainJson[0];
    }
    if (isRecord(explainJson)) {
      return isRecord(explainJson.Plan) ? explainJson.Plan : explainJson;
    }
    return null;
  })();

  if (!rootPlan || typeof rootPlan["Node Type"] !== "string") {
    return {
      valid: false,
      hasMaterializeBarrier: false,
      hasCteScanBarrier: false,
      hasTempDiskSpill: false,
      nodeTypes: [],
      reasons: ["EXPLAIN (FORMAT JSON) payload is missing a root Plan with Node Type"],
    };
  }

  const walk = (node: JsonRecord): void => {
    const nodeType = typeof node["Node Type"] === "string" ? node["Node Type"] : "";
    if (nodeType) {
      nodeTypes.push(nodeType);
    }
    if (nodeType === "Materialize") {
      hasMaterializeBarrier = true;
      reasons.push("found forbidden Materialize node in commandstatus query plan");
    }
    if (nodeType === "CTE Scan") {
      hasCteScanBarrier = true;
      const cteName = typeof node["CTE Name"] === "string" ? node["CTE Name"] : "unknown";
      reasons.push(`found forbidden CTE Scan (${cteName}) barrier in commandstatus query plan`);
    }
    if (typeof node["Subplan Name"] === "string" && /matched_cs/i.test(node["Subplan Name"])) {
      hasCteScanBarrier = true;
      reasons.push(`found legacy matched_cs subplan barrier (${node["Subplan Name"]})`);
    }
    if (typeof node["Sort Space Type"] === "string" && node["Sort Space Type"].toLowerCase() === "disk") {
      hasTempDiskSpill = true;
      reasons.push(`node ${nodeType} spilled sort to disk (Sort Space Type=Disk)`);
    }
    if (typeof node["Temp Written Blocks"] === "number" && node["Temp Written Blocks"] > 0) {
      hasTempDiskSpill = true;
      reasons.push(`node ${nodeType} wrote ${node["Temp Written Blocks"]} temp disk blocks`);
    }
    if (typeof node["Temp Read Blocks"] === "number" && node["Temp Read Blocks"] > 0) {
      hasTempDiskSpill = true;
      reasons.push(`node ${nodeType} read ${node["Temp Read Blocks"]} temp disk blocks`);
    }
    if (typeof node["Hash Batches"] === "number" && node["Hash Batches"] > 1) {
      hasTempDiskSpill = true;
      reasons.push(`node ${nodeType} spilled hash table across ${node["Hash Batches"]} batches`);
    }
    if (Array.isArray(node.Plans)) {
      for (const child of node.Plans) {
        if (isRecord(child)) {
          walk(child);
        }
      }
    }
  };

  walk(rootPlan);
  return {
    valid: true,
    hasMaterializeBarrier,
    hasCteScanBarrier,
    hasTempDiskSpill,
    nodeTypes,
    reasons,
  };
}

export interface CommandStatusBrinAndZeroSpillProbe {
  brinIndexPresent: boolean;
  brinIndexDef: string;
  brinIndexBytes: number;
  forbiddenGrowingObsOverlayIndexes: string[];
  explainPlan: unknown;
}

export function assessCommandStatusBrinAndZeroSpill(
  probe: CommandStatusBrinAndZeroSpillProbe,
): GelatoAssessment {
  const failures: string[] = [];
  if (!probe.brinIndexPresent) {
    failures.push(`missing ${V440_COMMANDSTATUS_BRIN_INDEX_NAME} on oscar.commandstatus`);
  }
  const normalizedDef = (probe.brinIndexDef ?? "").trim();
  if (!/USING\s+brin\s*\(\s*reporttime\s*\)/i.test(normalizedDef)) {
    failures.push(`unexpected BRIN index definition: '${normalizedDef || "empty"}'`);
  }
  if (!/pages_per_range\s*=\s*'?32'?/i.test(normalizedDef)) {
    failures.push(`BRIN index definition missing pages_per_range=32: '${normalizedDef || "empty"}'`);
  }
  if (!isNonNegativeInteger(probe.brinIndexBytes) || probe.brinIndexBytes <= 0) {
    failures.push(`invalid BRIN index size: ${String(probe.brinIndexBytes)}`);
  } else if (probe.brinIndexBytes > V440_COMMANDSTATUS_BRIN_MAX_BYTES) {
    failures.push(
      `commandstatus BRIN index size ${probe.brinIndexBytes} B exceeds constant-size ceiling ${V440_COMMANDSTATUS_BRIN_MAX_BYTES} B`,
    );
  }
  if (probe.forbiddenGrowingObsOverlayIndexes.length > 0) {
    failures.push(
      `forbidden growing observation/overlay SQL indexes found: ${probe.forbiddenGrowingObsOverlayIndexes.join(", ")}`,
    );
  }

  const plan = inspectExplainJsonForMaterializeOrSpill(probe.explainPlan);
  if (!plan.valid) {
    failures.push(...plan.reasons);
  } else if (plan.hasMaterializeBarrier || plan.hasCteScanBarrier || plan.hasTempDiskSpill) {
    failures.push(...plan.reasons);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `brinPresent=${probe.brinIndexPresent}; brinBytes=${probe.brinIndexBytes}; ` +
      `forbiddenGrowingIdx=${probe.forbiddenGrowingObsOverlayIndexes.length}; ` +
      `planNodes=[${plan.nodeTypes.join(",")}]` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// #255 — Sharded YYYY/MM/ Bucket & retained-media/v2 Dual-Read Oracle
// ============================================================================

export function isYearMonthShardedKey(key: string): boolean {
  return YEAR_MONTH_SHARDED_KEY_PATTERN.test(key.replace(/^\/+/, ""));
}

export function stripYearMonthPrefix(key: string): string | null {
  const normalized = key.replace(/^\/+/, "");
  if (!YEAR_MONTH_SHARDED_KEY_PATTERN.test(normalized)) {
    return null;
  }
  return normalized.slice(8);
}

export function isRetainedMediaV2EventKey(key: string): boolean {
  return RETAINED_MEDIA_V2_EVENT_PATTERN.test(key.replace(/^\/+/, ""));
}

export function isRetainedMediaV1EventKey(key: string): boolean {
  return RETAINED_MEDIA_V1_EVENT_PATTERN.test(key.replace(/^\/+/, ""));
}

export interface BucketDualReadSample {
  bucket: ShardedBucketName;
  shardedKey: string;
  flatKey: string;
  shardedStatus: number;
  flatStatus: number;
  shardedBytes?: number;
  flatBytes?: number;
}

export interface ShardedBucketDualReadObservation {
  bucketSamples: BucketDualReadSample[];
  dailyfileSliceStatus?: number | null;
  retainedMediaV2Checked?: boolean;
  retainedMediaV2RootPresent?: boolean;
  retainedMediaV2SymlinkCount?: number;
  retainedMediaV2WrapperDirViolations?: number;
  shardedQueueInvalidShardDirs?: number;
  retainedMediaApiStatus?: number | null;
  retainedMediaApiAssetCount?: number;
  requireAtLeastOneBucketSample?: boolean;
}

export function assessShardedBucketAndMediaV2DualRead(
  obs: ShardedBucketDualReadObservation,
): GelatoAssessment {
  const failures: string[] = [];

  if (obs.requireAtLeastOneBucketSample && obs.bucketSamples.length === 0) {
    failures.push("expected at least one sharded YYYY/MM/ bucket dual-read sample");
  }

  for (const sample of obs.bucketSamples) {
    if (!isYearMonthShardedKey(sample.shardedKey)) {
      failures.push(`${sample.bucket}: shardedKey '${sample.shardedKey}' does not match YYYY/MM/<file>`);
    }
    const derivedFlat = stripYearMonthPrefix(sample.shardedKey);
    if (!sample.flatKey || sample.flatKey.includes("/") || (derivedFlat !== null && sample.flatKey !== derivedFlat)) {
      failures.push(`${sample.bucket}: flatKey '${sample.flatKey}' does not match stripped basename of '${sample.shardedKey}'`);
    }
    if (sample.shardedStatus !== 200) {
      failures.push(`${sample.bucket}: sharded GET '${sample.shardedKey}' returned HTTP ${sample.shardedStatus}`);
    }
    if (sample.flatStatus !== 200) {
      failures.push(`${sample.bucket}: dual-read flat GET '${sample.flatKey}' returned HTTP ${sample.flatStatus}`);
    }
    if (sample.shardedBytes !== undefined && sample.shardedBytes <= 0) {
      failures.push(`${sample.bucket}: sharded GET '${sample.shardedKey}' returned empty body`);
    }
    if (
      sample.shardedBytes !== undefined &&
      sample.flatBytes !== undefined &&
      sample.shardedBytes !== sample.flatBytes
    ) {
      failures.push(
        `${sample.bucket}: dual-read byte mismatch (sharded=${sample.shardedBytes}, flat=${sample.flatBytes})`,
      );
    }
  }

  if (obs.dailyfileSliceStatus !== undefined && obs.dailyfileSliceStatus !== null && obs.dailyfileSliceStatus !== 200) {
    failures.push(`dailyfile-slice dual-read returned HTTP ${obs.dailyfileSliceStatus}`);
  }

  if (obs.retainedMediaApiStatus !== undefined && obs.retainedMediaApiStatus !== null) {
    if (obs.retainedMediaApiStatus !== 200) {
      failures.push(`retained-media API returned HTTP ${obs.retainedMediaApiStatus}`);
    } else if (obs.retainedMediaApiAssetCount !== undefined && obs.retainedMediaApiAssetCount < 1) {
      failures.push("retained-media API returned 0 frame assets");
    }
  }

  if (obs.retainedMediaV2Checked) {
    if ((obs.retainedMediaV2SymlinkCount ?? 0) > 0) {
      failures.push(`retained-media/v2 contains ${obs.retainedMediaV2SymlinkCount} symlink(s)`);
    }
    if ((obs.retainedMediaV2WrapperDirViolations ?? 0) > 0) {
      failures.push(
        `retained-media/v2/events contains ${obs.retainedMediaV2WrapperDirViolations} legacy lanes/ or cameras/ wrapper directory violation(s)`,
      );
    }
    if ((obs.shardedQueueInvalidShardDirs ?? 0) > 0) {
      failures.push(
        `catalog-queue/pressure-queue items contains ${obs.shardedQueueInvalidShardDirs} invalid or symlinked shard dir(s)`,
      );
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `bucketDualReadSamples=${obs.bucketSamples.length}; ` +
      `v2Checked=${Boolean(obs.retainedMediaV2Checked)}; ` +
      `v2Present=${Boolean(obs.retainedMediaV2RootPresent)}` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// #256 — Bind-Mounted /run/oscar-host-ipc Oracle
// ============================================================================

export interface HostIpcControlDirStatus {
  exists: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
}

export interface HostIpcBindMountProbe {
  hostIpcMounted: boolean;
  mountType: string;
  mountDestination: string;
  mountReadWrite: boolean;
  rootExists: boolean;
  rootIsDirectory: boolean;
  rootIsSymlink: boolean;
  controlDirs: Partial<Record<HostIpcControlDirName, HostIpcControlDirStatus>>;
  hostAdminStatusHttp?: number | null;
}

export function assessHostIpcBindMount(
  probe: HostIpcBindMountProbe,
  options?: {requireBindMount?: boolean},
): GelatoAssessment {
  const failures: string[] = [];
  const requireMount = options?.requireBindMount === true;

  if (probe.rootIsSymlink) {
    failures.push(`${V440_HOST_IPC_ROOT} must never be a symlink`);
  }
  for (const name of V440_HOST_IPC_CONTROL_DIRS) {
    const dir = probe.controlDirs[name];
    if (dir?.isSymlink) {
      failures.push(`${V440_HOST_IPC_ROOT}/${name} must never be a symlink`);
    }
  }

  if (probe.hostIpcMounted || requireMount) {
    if (!probe.hostIpcMounted) {
      failures.push(`${V440_HOST_IPC_ROOT} bind mount is missing on oscar container`);
    }
    if (probe.mountType !== "bind") {
      failures.push(`expected ${V440_HOST_IPC_ROOT} mountType=bind, got '${probe.mountType || "none"}'`);
    }
    if (probe.mountDestination !== V440_HOST_IPC_ROOT) {
      failures.push(
        `expected mountDestination=${V440_HOST_IPC_ROOT}, got '${probe.mountDestination || "none"}'`,
      );
    }
    if (!probe.mountReadWrite) {
      failures.push(`${V440_HOST_IPC_ROOT} bind mount must be read-write`);
    }
    if (!probe.rootExists || !probe.rootIsDirectory) {
      failures.push(`${V440_HOST_IPC_ROOT} directory does not exist inside oscar container`);
    }
    for (const name of V440_HOST_IPC_CONTROL_DIRS) {
      const dir = probe.controlDirs[name];
      if (!dir || !dir.exists || !dir.isDirectory) {
        failures.push(`missing host-IPC control directory ${V440_HOST_IPC_ROOT}/${name}`);
      }
    }
  }

  if (probe.hostAdminStatusHttp !== undefined && probe.hostAdminStatusHttp !== null) {
    if (probe.hostAdminStatusHttp !== 200) {
      failures.push(`/sensorhub/oscar/host-admin/status returned HTTP ${probe.hostAdminStatusHttp}`);
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `mounted=${probe.hostIpcMounted}; type=${probe.mountType || "none"}; rw=${probe.mountReadWrite}; ` +
      `dirsReady=${V440_HOST_IPC_CONTROL_DIRS.filter((n) => {
        const d = probe.controlDirs[n];
        return Boolean(d && d.exists && d.isDirectory && !d.isSymlink);
      }).length}/${V440_HOST_IPC_CONTROL_DIRS.length}` +
      (probe.hostAdminStatusHttp != null ? `; hostAdminHttp=${probe.hostAdminStatusHttp}` : "") +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// #260 / #257 — Extended SCADA /health Telemetry Oracle
// ============================================================================

export interface HostHealthScadaPayloadValidation {
  valid: boolean;
  configured: boolean;
  available: boolean;
  stale: boolean;
  osFamily: string | null;
  containerRuntime: string | null;
  presentScadaFields: string[];
  violations: string[];
}

export function validateHostHealthScadaPayload(payload: unknown): HostHealthScadaPayloadValidation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      configured: false,
      available: false,
      stale: false,
      osFamily: null,
      containerRuntime: null,
      presentScadaFields: [],
      violations: ["host-health payload must be a JSON object"],
    };
  }

  const configured = typeof payload.configured === "boolean" ? payload.configured : false;
  if (typeof payload.configured !== "boolean") {
    violations.push("configured must be a boolean");
  }
  const available = typeof payload.available === "boolean" ? payload.available : false;
  if (typeof payload.available !== "boolean") {
    violations.push("available must be a boolean");
  }
  const stale = typeof payload.stale === "boolean" ? payload.stale : false;
  if (typeof payload.stale !== "boolean") {
    violations.push("stale must be a boolean");
  }

  const osFamily = isNonEmptyString(payload.osFamily) ? payload.osFamily.trim().toLowerCase() : null;
  const containerRuntime = isNonEmptyString(payload.containerRuntime)
    ? payload.containerRuntime.trim().toLowerCase()
    : null;

  const presentScadaFields: string[] = [];
  for (const field of V440_EXTENDED_SCADA_FIELDS) {
    if (payload[field] !== undefined && payload[field] !== null) {
      presentScadaFields.push(field);
    }
  }

  if (payload.inodeUsedPct !== undefined && payload.inodeUsedPct !== null) {
    if (!isFiniteNumber(payload.inodeUsedPct) || payload.inodeUsedPct < 0 || payload.inodeUsedPct > 100) {
      violations.push(`inodeUsedPct must be in [0, 100], got ${String(payload.inodeUsedPct)}`);
    }
  }
  if (payload.inodeUsedCount !== undefined && payload.inodeUsedCount !== null) {
    if (!isNonNegativeInteger(payload.inodeUsedCount)) {
      violations.push(`inodeUsedCount must be a non-negative integer, got ${String(payload.inodeUsedCount)}`);
    }
  }
  if (payload.inodeTotalCount !== undefined && payload.inodeTotalCount !== null) {
    if (!isNonNegativeInteger(payload.inodeTotalCount) || payload.inodeTotalCount <= 0) {
      violations.push(`inodeTotalCount must be a positive integer, got ${String(payload.inodeTotalCount)}`);
    }
  }
  if (
    isNonNegativeInteger(payload.inodeUsedCount) &&
    isNonNegativeInteger(payload.inodeTotalCount) &&
    payload.inodeUsedCount > payload.inodeTotalCount
  ) {
    violations.push(`inodeUsedCount (${payload.inodeUsedCount}) exceeds inodeTotalCount (${payload.inodeTotalCount})`);
  }
  if (payload.maxFlatDirEntries !== undefined && payload.maxFlatDirEntries !== null) {
    if (!isNonNegativeInteger(payload.maxFlatDirEntries)) {
      violations.push(`maxFlatDirEntries must be a non-negative integer, got ${String(payload.maxFlatDirEntries)}`);
    }
  }
  if (payload.backupLastVerifiedAt !== undefined && payload.backupLastVerifiedAt !== null) {
    if (!isIsoTimestamp(payload.backupLastVerifiedAt)) {
      violations.push(`backupLastVerifiedAt must be an ISO-8601 timestamp, got ${String(payload.backupLastVerifiedAt)}`);
    }
  }
  if (payload.backupVerifyPassed !== undefined && payload.backupVerifyPassed !== null) {
    if (typeof payload.backupVerifyPassed !== "boolean") {
      violations.push(`backupVerifyPassed must be a boolean, got ${String(payload.backupVerifyPassed)}`);
    }
  }
  if (payload.backupVerifyMessage !== undefined && payload.backupVerifyMessage !== null) {
    if (typeof payload.backupVerifyMessage !== "string") {
      violations.push(`backupVerifyMessage must be a string, got ${typeof payload.backupVerifyMessage}`);
    }
  }
  if (payload.containerRuntime !== undefined && payload.containerRuntime !== null) {
    if (!isNonEmptyString(payload.containerRuntime)) {
      violations.push("containerRuntime must be a non-empty string when present");
    }
  }
  if (payload.hostWatchdogActive !== undefined && payload.hostWatchdogActive !== null) {
    if (typeof payload.hostWatchdogActive !== "boolean") {
      violations.push(`hostWatchdogActive must be a boolean, got ${String(payload.hostWatchdogActive)}`);
    }
  }
  for (const byteField of ["wslVhdxBytes", "dockerBackendRssBytes", "vmmemWslBytes"] as const) {
    if (payload[byteField] !== undefined && payload[byteField] !== null) {
      if (!isNonNegativeInteger(payload[byteField])) {
        violations.push(`${byteField} must be a non-negative integer, got ${String(payload[byteField])}`);
      }
    }
  }
  if (payload.wslVhdxSparse !== undefined && payload.wslVhdxSparse !== null) {
    if (typeof payload.wslVhdxSparse !== "boolean") {
      violations.push(`wslVhdxSparse must be a boolean, got ${String(payload.wslVhdxSparse)}`);
    }
  }
  if (payload.wslGuestRebootRequired !== undefined && payload.wslGuestRebootRequired !== null) {
    if (typeof payload.wslGuestRebootRequired !== "boolean") {
      violations.push(`wslGuestRebootRequired must be a boolean, got ${String(payload.wslGuestRebootRequired)}`);
    }
  }
  if (payload.wslGuestPendingSecurityUpdates !== undefined && payload.wslGuestPendingSecurityUpdates !== null) {
    if (!isNonNegativeInteger(payload.wslGuestPendingSecurityUpdates)) {
      violations.push(`wslGuestPendingSecurityUpdates must be a non-negative integer, got ${String(payload.wslGuestPendingSecurityUpdates)}`);
    }
  }
  if (payload.wslGuestLastPatchedAt !== undefined && payload.wslGuestLastPatchedAt !== null) {
    if (!isIsoTimestamp(payload.wslGuestLastPatchedAt)) {
      violations.push(`wslGuestLastPatchedAt must be an ISO-8601 timestamp, got ${String(payload.wslGuestLastPatchedAt)}`);
    }
  }

  // Linux SCADA hygiene: Windows-only WSL/VHDX/Docker-Desktop fields must stay absent/null on Linux hosts
  const isLinuxHost = isLinuxOsFamily(osFamily) || (containerRuntime !== null && LINUX_RUNTIMES.has(containerRuntime));
  if (isLinuxHost) {
    for (const winField of V440_WINDOWS_ONLY_SCADA_FIELDS) {
      if (payload[winField] !== undefined && payload[winField] !== null) {
        violations.push(`Linux host-health payload must not expose Windows-only field '${winField}'`);
      }
    }
  }

  return {
    valid: violations.length === 0,
    configured,
    available,
    stale,
    osFamily,
    containerRuntime,
    presentScadaFields,
    violations,
  };
}

export interface ScadaHostHealthUiObservation {
  httpStatus: number;
  apiPayload: unknown;
  renderedMetricTestIds: readonly string[];
  visibleHealthPageText: string;
  consoleErrors: readonly string[];
  pageErrors: readonly string[];
  expectLinuxNoWindowsVhdxClutter?: boolean;
}

export function assessScadaHostHealthUi(obs: ScadaHostHealthUiObservation): GelatoAssessment {
  const failures: string[] = [];
  if (obs.httpStatus !== 200) {
    failures.push(`GET ${V440_HOST_HEALTH_ENDPOINT} returned HTTP ${obs.httpStatus}`);
  }

  const payloadCheck = validateHostHealthScadaPayload(obs.apiPayload);
  if (!payloadCheck.valid) {
    failures.push(...payloadCheck.violations);
  }

  const baseUrlErrors = findBaseUrlConsoleErrors([...obs.consoleErrors, ...obs.pageErrors]);
  if (baseUrlErrors.length > 0) {
    failures.push(`detected ${baseUrlErrors.length} baseUrl console/page error(s) on /health`);
  }
  if (obs.consoleErrors.length > 0) {
    failures.push(`/health emitted ${obs.consoleErrors.length} console error(s): ${obs.consoleErrors[0]}`);
  }
  if (obs.pageErrors.length > 0) {
    failures.push(`/health emitted ${obs.pageErrors.length} page error(s): ${obs.pageErrors[0]}`);
  }

  const renderedSet = new Set(obs.renderedMetricTestIds);
  const rec = isRecord(obs.apiPayload) ? obs.apiPayload : {};

  if (payloadCheck.configured && payloadCheck.available) {
    const hasInodes =
      isFiniteNumber(rec.inodeUsedPct) ||
      (isNonNegativeInteger(rec.inodeUsedCount) && isNonNegativeInteger(rec.inodeTotalCount) && rec.inodeTotalCount > 0);
    if (hasInodes && !renderedSet.has(V440_SCADA_METRIC_TESTIDS.inodes)) {
      failures.push(`API exposed inode telemetry but /health omitted ${V440_SCADA_METRIC_TESTIDS.inodes}`);
    }
    if (isNonNegativeInteger(rec.maxFlatDirEntries) && !renderedSet.has(V440_SCADA_METRIC_TESTIDS.flatDir)) {
      failures.push(`API exposed maxFlatDirEntries but /health omitted ${V440_SCADA_METRIC_TESTIDS.flatDir}`);
    }
    if (typeof rec.hostWatchdogActive === "boolean" && !renderedSet.has(V440_SCADA_METRIC_TESTIDS.watchdog)) {
      failures.push(`API exposed hostWatchdogActive but /health omitted ${V440_SCADA_METRIC_TESTIDS.watchdog}`);
    }
    if (isNonEmptyString(rec.containerRuntime) && !renderedSet.has(V440_SCADA_METRIC_TESTIDS.runtime)) {
      failures.push(`API exposed containerRuntime but /health omitted ${V440_SCADA_METRIC_TESTIDS.runtime}`);
    }
  }

  const isLinux =
    obs.expectLinuxNoWindowsVhdxClutter === true ||
    isLinuxOsFamily(payloadCheck.osFamily) ||
    (payloadCheck.containerRuntime !== null && LINUX_RUNTIMES.has(payloadCheck.containerRuntime));
  if (isLinux) {
    for (const winTestId of V440_WINDOWS_ONLY_UI_TESTIDS) {
      if (renderedSet.has(winTestId)) {
        failures.push(`Linux /health must not render Windows-only metric '${winTestId}'`);
      }
    }
    if (/WSL\s*2\s+Virtual\s+Disk/i.test(obs.visibleHealthPageText)) {
      failures.push("Linux /health rendered Windows-only 'WSL 2 Virtual Disk' clutter");
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `http=${obs.httpStatus}; configured=${payloadCheck.configured}; available=${payloadCheck.available}; ` +
      `osFamily=${payloadCheck.osFamily ?? "none"}; runtime=${payloadCheck.containerRuntime ?? "none"}; ` +
      `scadaFields=[${payloadCheck.presentScadaFields.join(",")}]; ` +
      `renderedMetrics=[${obs.renderedMetricTestIds.join(",")}]` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// #261 — Retired-Lane N42, Nginx Buffering & Zero 503 baseUrl Console Error
// ============================================================================

export function parseNginxSizeBytes(raw: string): number | null {
  const match = /^\s*(\d+)\s*([kKmMgG]?)\s*;?\s*$/.exec(raw);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  const unit = (match[2] ?? "").toLowerCase();
  if (unit === "k") return amount * 1024;
  if (unit === "m") return amount * 1024 * 1024;
  if (unit === "g") return amount * 1024 * 1024 * 1024;
  return amount;
}

export function findBaseUrlConsoleErrors(messages: readonly string[]): string[] {
  return messages.filter((msg) => V440_BASEURL_CONSOLE_ERROR_PATTERN.test(msg));
}

export function findNginxClientTempWarnings(logLines: readonly string[]): string[] {
  return logLines.filter((line) => V440_NGINX_CLIENT_TEMP_PATTERN.test(line));
}

export interface N42NginxAndBaseUrlObservation {
  gatewayClientBodyBufferSizeBytes?: number | null;
  nginxLogLines?: readonly string[];
  consoleErrors: readonly string[];
  pageErrors?: readonly string[];
  n42UploadChecked?: boolean;
  n42UploadSucceeded?: boolean;
  n42PersistedOnReload?: boolean;
  retiredLaneN42Checked?: boolean;
  retiredLaneN42Rendered?: boolean;
  retiredLaneN42Http5xxCount?: number;
}

export function assessN42NginxAndZeroBaseUrlErrors(
  obs: N42NginxAndBaseUrlObservation,
): GelatoAssessment {
  const failures: string[] = [];

  if (obs.gatewayClientBodyBufferSizeBytes !== undefined && obs.gatewayClientBodyBufferSizeBytes !== null) {
    if (obs.gatewayClientBodyBufferSizeBytes < V440_GATEWAY_MIN_CLIENT_BODY_BUFFER_BYTES) {
      failures.push(
        `gateway client_body_buffer_size (${obs.gatewayClientBodyBufferSizeBytes} B) is below 512 KiB minimum`,
      );
    }
  }

  const tempWarnings = findNginxClientTempWarnings(obs.nginxLogLines ?? []);
  if (tempWarnings.length > 0) {
    failures.push(`detected ${tempWarnings.length} nginx /tmp/client_temp buffering warning(s): ${tempWarnings[0]}`);
  }

  const baseUrlErrors = findBaseUrlConsoleErrors([...obs.consoleErrors, ...(obs.pageErrors ?? [])]);
  if (baseUrlErrors.length > 0) {
    failures.push(
      `detected ${baseUrlErrors.length} 'Cannot read properties of undefined (reading baseUrl)' error(s): ${baseUrlErrors[0]}`,
    );
  }

  if (obs.n42UploadChecked) {
    if (!obs.n42UploadSucceeded) {
      failures.push("N42 upload/render did not succeed");
    }
    if (!obs.n42PersistedOnReload) {
      failures.push("N42 report did not persist after reload");
    }
  }

  if (obs.retiredLaneN42Checked) {
    if (!obs.retiredLaneN42Rendered) {
      failures.push("retired/historical lane N42 report did not render cleanly");
    }
    if ((obs.retiredLaneN42Http5xxCount ?? 0) > 0) {
      failures.push(`retired/historical lane N42 view triggered ${obs.retiredLaneN42Http5xxCount} HTTP 5xx response(s)`);
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `clientBodyBufferBytes=${obs.gatewayClientBodyBufferSizeBytes ?? "unchecked"}; ` +
      `nginxTempWarnings=${tempWarnings.length}; baseUrlErrors=${baseUrlErrors.length}; ` +
      `n42UploadChecked=${Boolean(obs.n42UploadChecked)}` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// #248 — National Statistics Refresh Latency Oracle (< 15 s)
// ============================================================================

export interface NationalStatisticsRefreshLatencyObservation {
  commandSubmittedOk: boolean;
  completed: boolean;
  renderedExactObservation: boolean;
  durationMs: number;
  maxDurationMs?: number;
  consoleErrors?: readonly string[];
}

export function assessNationalStatisticsRefreshLatency(
  obs: NationalStatisticsRefreshLatencyObservation,
): GelatoAssessment {
  const maxMs = obs.maxDurationMs ?? V440_NATIONAL_STATS_MAX_REFRESH_MS;
  const failures: string[] = [];

  if (!obs.commandSubmittedOk) {
    failures.push("national statistics refresh command submission failed");
  }
  if (!obs.completed) {
    failures.push("national statistics refresh command did not complete");
  }
  if (!obs.renderedExactObservation) {
    failures.push("national statistics refresh did not render the exact refreshed observation");
  }
  if (!isFiniteNumber(obs.durationMs) || obs.durationMs < 0) {
    failures.push(`invalid refresh durationMs: ${String(obs.durationMs)}`);
  } else if (obs.durationMs >= maxMs) {
    failures.push(
      `national statistics refresh took ${obs.durationMs} ms (must complete in < ${maxMs} ms / ${(maxMs / 1000).toFixed(1)} s)`,
    );
  }
  const baseUrlErrors = findBaseUrlConsoleErrors(obs.consoleErrors ?? []);
  if (baseUrlErrors.length > 0) {
    failures.push(`detected ${baseUrlErrors.length} baseUrl console error(s) during national statistics refresh`);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `durationMs=${obs.durationMs}; limitMs=<${maxMs}; completed=${obs.completed}; ` +
      `rendered=${obs.renderedExactObservation}; baseUrlErrors=${baseUrlErrors.length}` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// Combined scada-storage-health Storage Probe Parser & Assessor
// ============================================================================

export interface Gelato44StorageProbe {
  commandStatusBrinIndexPresent: boolean;
  commandStatusBrinIndexDef: string;
  commandStatusBrinIndexBytes: number;
  forbiddenGrowingObsOverlayIndexes: string[];
  commandStatusExplainPlan: unknown;
  hostIpc: HostIpcBindMountProbe;
  retainedMediaV2RootPresent: boolean;
  retainedMediaV2SymlinkCount: number;
  retainedMediaV2WrapperDirViolations: number;
  shardedQueueInvalidShardDirs: number;
  gatewayClientBodyBufferSizeBytes: number;
  gatewayClientTempWarningCount: number;
}

export function parseGelato44StorageProbe(value: unknown): Gelato44StorageProbe {
  if (!isRecord(value)) {
    throw new Error("scada-storage-health probe must be a JSON object");
  }
  const bool = (v: unknown, field: string): boolean => {
    if (typeof v !== "boolean") throw new Error(`${field} must be a boolean`);
    return v;
  };
  const int = (v: unknown, field: string): number => {
    if (!isNonNegativeInteger(v)) throw new Error(`${field} must be a non-negative integer`);
    return v;
  };
  const str = (v: unknown): string => (typeof v === "string" ? v : "");

  const rawForbidden = Array.isArray(value.forbiddenGrowingObsOverlayIndexes)
    ? value.forbiddenGrowingObsOverlayIndexes.filter((x): x is string => typeof x === "string")
    : [];

  const rawDirs = isRecord(value.hostIpcControlDirs) ? value.hostIpcControlDirs : {};
  const controlDirs: Partial<Record<HostIpcControlDirName, HostIpcControlDirStatus>> = {};
  for (const name of V440_HOST_IPC_CONTROL_DIRS) {
    const entry = rawDirs[name];
    if (isRecord(entry)) {
      controlDirs[name] = {
        exists: entry.exists === true,
        isDirectory: entry.isDirectory === true,
        isSymlink: entry.isSymlink === true,
      };
    }
  }

  return {
    commandStatusBrinIndexPresent: bool(value.commandStatusBrinIndexPresent, "commandStatusBrinIndexPresent"),
    commandStatusBrinIndexDef: str(value.commandStatusBrinIndexDef),
    commandStatusBrinIndexBytes: int(value.commandStatusBrinIndexBytes, "commandStatusBrinIndexBytes"),
    forbiddenGrowingObsOverlayIndexes: rawForbidden,
    commandStatusExplainPlan: value.commandStatusExplainPlan,
    hostIpc: {
      hostIpcMounted: bool(value.hostIpcMounted, "hostIpcMounted"),
      mountType: str(value.hostIpcMountType),
      mountDestination: str(value.hostIpcMountDestination),
      mountReadWrite: bool(value.hostIpcMountReadWrite, "hostIpcMountReadWrite"),
      rootExists: bool(value.hostIpcRootExists, "hostIpcRootExists"),
      rootIsDirectory: bool(value.hostIpcRootIsDirectory, "hostIpcRootIsDirectory"),
      rootIsSymlink: bool(value.hostIpcRootIsSymlink, "hostIpcRootIsSymlink"),
      controlDirs,
    },
    retainedMediaV2RootPresent: bool(value.retainedMediaV2RootPresent, "retainedMediaV2RootPresent"),
    retainedMediaV2SymlinkCount: int(value.retainedMediaV2SymlinkCount, "retainedMediaV2SymlinkCount"),
    retainedMediaV2WrapperDirViolations: int(
      value.retainedMediaV2WrapperDirViolations,
      "retainedMediaV2WrapperDirViolations",
    ),
    shardedQueueInvalidShardDirs: int(value.shardedQueueInvalidShardDirs, "shardedQueueInvalidShardDirs"),
    gatewayClientBodyBufferSizeBytes: int(
      value.gatewayClientBodyBufferSizeBytes,
      "gatewayClientBodyBufferSizeBytes",
    ),
    gatewayClientTempWarningCount: int(value.gatewayClientTempWarningCount, "gatewayClientTempWarningCount"),
  };
}

export function assessGelato44StorageProbe(
  raw: unknown,
  options?: {requireHostIpcBindMount?: boolean; hostAdminStatusHttp?: number | null},
): GelatoAssessment {
  const probe = parseGelato44StorageProbe(raw);
  const brin = assessCommandStatusBrinAndZeroSpill({
    brinIndexPresent: probe.commandStatusBrinIndexPresent,
    brinIndexDef: probe.commandStatusBrinIndexDef,
    brinIndexBytes: probe.commandStatusBrinIndexBytes,
    forbiddenGrowingObsOverlayIndexes: probe.forbiddenGrowingObsOverlayIndexes,
    explainPlan: probe.commandStatusExplainPlan,
  });
  const hostIpc = assessHostIpcBindMount(
    {
      ...probe.hostIpc,
      ...(options?.hostAdminStatusHttp !== undefined ? {hostAdminStatusHttp: options.hostAdminStatusHttp} : {}),
    },
    {requireBindMount: options?.requireHostIpcBindMount ?? true},
  );
  const mediaV2 = assessShardedBucketAndMediaV2DualRead({
    bucketSamples: [],
    retainedMediaV2Checked: true,
    retainedMediaV2RootPresent: probe.retainedMediaV2RootPresent,
    retainedMediaV2SymlinkCount: probe.retainedMediaV2SymlinkCount,
    retainedMediaV2WrapperDirViolations: probe.retainedMediaV2WrapperDirViolations,
    shardedQueueInvalidShardDirs: probe.shardedQueueInvalidShardDirs,
  });
  const nginx = assessN42NginxAndZeroBaseUrlErrors({
    gatewayClientBodyBufferSizeBytes: probe.gatewayClientBodyBufferSizeBytes,
    nginxLogLines: probe.gatewayClientTempWarningCount > 0
      ? ["a client request body is buffered to a temporary file /tmp/client_temp/0000000001"]
      : [],
    consoleErrors: [],
  });

  const failures = [
    ...brin.failures.map((f) => `#259:${f}`),
    ...hostIpc.failures.map((f) => `#256:${f}`),
    ...mediaV2.failures.map((f) => `#255:${f}`),
    ...nginx.failures.map((f) => `#261:${f}`),
  ];

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `brin(${brin.passed ? "ok" : "FAIL"}); hostIpc(${hostIpc.passed ? "ok" : "FAIL"}); ` +
      `mediaV2(${mediaV2.passed ? "ok" : "FAIL"}); nginx(${nginx.passed ? "ok" : "FAIL"})` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}

// ============================================================================
// Live Read-Only Linux scada-storage-health Probe Builder (Nimo Local & Remote SSH)
// ============================================================================

/**
 * Builds a strictly read-only bash script that discovers running OSCAR containers
 * by `com.docker.compose.project=oscar` labels (working identically on both remote
 * Linux lab hosts and Nimo's isolated local 10-year certification stack even when
 * `STORAGE_WORKFLOW=disabled`) and emits the JSON contract parsed by
 * {@link assessGelato44StorageProbe}.
 */
export function buildLinuxGelato44ReadOnlyProbeScript(): string {
  return [
    "set -euo pipefail",
    "pg_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=postgres --format '{{.ID}}' | head -n 1 | tr -d '[:space:]')",
    "oscar_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=oscar --format '{{.ID}}' | head -n 1 | tr -d '[:space:]')",
    "gw_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=gateway --format '{{.ID}}' | head -n 1 | tr -d '[:space:]')",
    "test -n \"$pg_cid\" && test -n \"$oscar_cid\" && test -n \"$gw_cid\"",
    "psql_ro() {",
    "  docker exec -i \"$pg_cid\" sh -eu -c '",
    "    PGPASSWORD=$(cat /run/secrets/postgres_bootstrap_password)",
    "    PGOPTIONS=\"-csearch_path=oscar,public -ctimezone=UTC\"",
    "    export PGPASSWORD PGOPTIONS",
    "    exec psql --set=ON_ERROR_STOP=1 --username oscar_bootstrap --dbname gis \"$@\"",
    "  ' psql-ro \"$@\"",
    "}",
    "brin_json=$(psql_ro --quiet --tuples-only --no-align -f - <<'SQL'",
    "WITH brin AS (",
    "  SELECT indexdef,",
    "         pg_relation_size(format('%I.%I', schemaname, indexname)::regclass) AS bytes",
    "  FROM pg_indexes",
    "  WHERE schemaname = 'oscar'",
    "    AND tablename = 'commandstatus'",
    "    AND indexname = 'commandstatus_reporttime_brin_idx'",
    "  LIMIT 1",
    "),",
    "forbidden_idx AS (",
    "  SELECT indexname",
    "  FROM pg_indexes",
    "  WHERE schemaname = 'oscar'",
    "    AND (",
    "      (tablename = 'obs' AND indexname NOT IN (",
    "        'obs_pkey','obs_unique_constraint_v2','obs_result_time_idx',",
    "        'obs_datastream_result_time_id_idx',",
    "        'obs_phenomenon_time_id_nulls_first_idx',",
    "        'obs_phenomenon_time_desc_id_nulls_first_idx',",
    "        'obs_datastream_phenomenon_time_id_nulls_first_idx',",
    "        'obs_datastream_phenomenon_time_desc_id_nulls_first_idx',",
    "        'obs_foi_idx','obs_unadjudicated_alarm_idx',",
    "        'obs_result_path_ops_idx','obs_result_occupancy_count_idx',",
    "        'obs_result_max_gamma_idx','obs_result_max_neutron_idx',",
    "        'obs_non_alarm_ptime_desc_idx'",
    "      ))",
    "      OR (tablename = 'oscar_obs_overlay' AND (",
    "        indexdef ~* 'using[[:space:]]+gin'",
    "        OR indexname NOT IN (",
    "          'oscar_obs_overlay_pkey',",
    "          'oscar_obs_overlay_legacy_schema_idx',",
    "          'oscar_obs_overlay_stream_result_idx',",
    "          'oscar_obs_overlay_generation_idx',",
    "          'oscar_obs_overlay_query_idx'",
    "        )",
    "      ))",
    "    )",
    "  ORDER BY indexname",
    ")",
    "SELECT json_build_object(",
    "  'commandStatusBrinIndexPresent', EXISTS(SELECT 1 FROM brin),",
    "  'commandStatusBrinIndexDef', coalesce((SELECT indexdef FROM brin), ''),",
    "  'commandStatusBrinIndexBytes', coalesce((SELECT bytes FROM brin), 0)::bigint,",
    "  'forbiddenGrowingObsOverlayIndexes', coalesce((SELECT json_agg(indexname) FROM forbidden_idx), '[]'::json)",
    ");",
    "SQL",
    ")",
    "brin_json=${brin_json%$'\\r'}",
    "brin_inner=${brin_json#\\{}",
    "brin_inner=${brin_inner%\\}}",
    "explain_json=$(psql_ro --quiet --tuples-only --no-align -f - <<'SQL'",
    "EXPLAIN (FORMAT JSON)",
    "SELECT cs.*, c.commandstreamid AS _oscar_cmd_stream_id",
    "FROM oscar.commandstatus cs",
    "LEFT JOIN oscar.cmd c ON c.id = cs.commandid",
    "WHERE cs.reporttime >= (now() AT TIME ZONE 'UTC') - interval '30 days'",
    "  AND cs.result IS NOT NULL",
    "  AND (cs.result::text COLLATE \"C\") ILIKE '%EGHU%'",
    "ORDER BY cs.reporttime DESC, cs.id DESC",
    "LIMIT 50;",
    "SQL",
    ")",
    "explain_compact=$(printf '%s' \"$explain_json\" | tr -d '\\r\\n')",
    "[[ -n $explain_compact ]] || explain_compact='[]'",
    "ipc_mounted=false; ipc_mount_type=''; ipc_mount_dest=''; ipc_mount_rw=false",
    "while IFS='|' read -r mtype mdest mrw; do",
    "  if [[ $mdest == /run/oscar-host-ipc ]]; then",
    "    ipc_mounted=true; ipc_mount_type=$mtype; ipc_mount_dest=$mdest",
    "    [[ $mrw == true ]] && ipc_mount_rw=true",
    "    break",
    "  fi",
    "done < <(docker inspect --format '{{range .Mounts}}{{.Type}}|{{.Destination}}|{{.RW}}{{println}}{{end}}' \"$oscar_cid\")",
    "ipc_exec_json=$(docker exec \"$oscar_cid\" sh -eu -c '",
    "  stat_dir() {",
    "    p=$1; ex=false; isd=false; isl=false",
    "    [ -L \"$p\" ] && isl=true",
    "    { [ -e \"$p\" ] || [ -L \"$p\" ]; } && ex=true",
    "    [ -d \"$p\" ] && [ ! -L \"$p\" ] && isd=true",
    "    printf \"{\\\"exists\\\":%s,\\\"isDirectory\\\":%s,\\\"isSymlink\\\":%s}\" \"$ex\" \"$isd\" \"$isl\"",
    "  }",
    "  r_ex=false; r_isd=false; r_isl=false",
    "  [ -L /run/oscar-host-ipc ] && r_isl=true",
    "  { [ -e /run/oscar-host-ipc ] || [ -L /run/oscar-host-ipc ]; } && r_ex=true",
    "  [ -d /run/oscar-host-ipc ] && [ ! -L /run/oscar-host-ipc ] && r_isd=true",
    "  printf \"\\\"hostIpcRootExists\\\":%s,\\\"hostIpcRootIsDirectory\\\":%s,\\\"hostIpcRootIsSymlink\\\":%s,\\\"hostIpcControlDirs\\\":{\\\"usb-backup-control\\\":%s,\\\"sandbox-control\\\":%s,\\\"host-admin-control\\\":%s,\\\"update-control\\\":%s}\" \\",
    "    \"$r_ex\" \"$r_isd\" \"$r_isl\" \\",
    "    \"$(stat_dir /run/oscar-host-ipc/usb-backup-control)\" \\",
    "    \"$(stat_dir /run/oscar-host-ipc/sandbox-control)\" \\",
    "    \"$(stat_dir /run/oscar-host-ipc/host-admin-control)\" \\",
    "    \"$(stat_dir /run/oscar-host-ipc/update-control)\"",
    "')",
    "media_v2_stats=$(docker exec \"$oscar_cid\" sh -eu -c '",
    "  v2_root=/var/lib/oscar/files/videos/retained-media/v2",
    "  v2_present=false; v2_symlinks=0; v2_wrapper_violations=0",
    "  if [ -L \"$v2_root\" ]; then",
    "    v2_symlinks=1",
    "  elif [ -d \"$v2_root\" ]; then",
    "    v2_present=true",
    "    top_links=$(find \"$v2_root\" -xdev -mindepth 1 -maxdepth 3 -type l 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "    v2_symlinks=$((v2_symlinks + ${top_links:-0}))",
    "    if [ -d \"$v2_root/events\" ] && [ ! -L \"$v2_root/events\" ]; then",
    "      stray_list=$(find \"$v2_root/events\" -xdev -mindepth 1 -maxdepth 1 ! -name \"[0-9][0-9][0-9][0-9]\" 2>/dev/null | head -n 64 || true)",
    "      set --",
    "      while IFS= read -r stray; do",
    "        [ -n \"$stray\" ] || continue",
    "        if [ -d \"$stray\" ] && [ ! -L \"$stray\" ]; then",
    "          base_stray=$(basename \"$stray\")",
    "          if [ \"$base_stray\" = \"lanes\" ] || [ \"$base_stray\" = \"cameras\" ]; then",
    "            v2_wrapper_violations=$((v2_wrapper_violations + 1))",
    "          fi",
    "          set -- \"$@\" \"$stray\"",
    "        fi",
    "      done <<EOF",
    "$stray_list",
    "EOF",
    "      if [ \"$#\" -gt 0 ]; then",
    "        s_links=$(find \"$@\" -xdev -mindepth 2 -maxdepth 5 -type l 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "        s_wrap=$(find \"$@\" -xdev -mindepth 1 -maxdepth 5 -type d \\( -name lanes -o -name cameras \\) 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "        v2_symlinks=$((v2_symlinks + ${s_links:-0}))",
    "        v2_wrapper_violations=$((v2_wrapper_violations + ${s_wrap:-0}))",
    "      fi",
    "      ym_all=$(find \"$v2_root/events\" -xdev -mindepth 2 -maxdepth 2 -type d 2>/dev/null | sort || true)",
    "      ym_total=$(printf \"%s\\n\" \"$ym_all\" | sed \"/^$/d\" | wc -l | tr -d \"[:space:]\")",
    "      if [ \"${ym_total:-0}\" -gt 0 ]; then",
    "        ym_mid=$(( (ym_total + 1) / 2 ))",
    "        ym_selected=$( {",
    "          printf \"%s\\n\" \"$ym_all\" | head -n 1",
    "          printf \"%s\\n\" \"$ym_all\" | sed -n \"${ym_mid}p\"",
    "          printf \"%s\\n\" \"$ym_all\" | tail -n 2",
    "        } | sed \"/^$/d\" | sort -u )",
    "        while IFS= read -r ym; do",
    "          [ -n \"$ym\" ] || continue",
    "          ev_list=$(ls -1t \"$ym\" 2>/dev/null | head -n 64 || true)",
    "          set --",
    "          while IFS= read -r ev_name; do",
    "            [ -n \"$ev_name\" ] || continue",
    "            ev_path=\"$ym/$ev_name\"",
    "            if [ -L \"$ev_path\" ]; then",
    "              v2_symlinks=$((v2_symlinks + 1))",
    "            elif [ -d \"$ev_path\" ]; then",
    "              if [ \"$ev_name\" = \"lanes\" ] || [ \"$ev_name\" = \"cameras\" ]; then",
    "                v2_wrapper_violations=$((v2_wrapper_violations + 1))",
    "              fi",
    "              set -- \"$@\" \"$ev_path\"",
    "            fi",
    "          done <<EOF",
    "$ev_list",
    "EOF",
    "          if [ \"$#\" -gt 0 ]; then",
    "            e_links=$(find \"$@\" -xdev -mindepth 1 -maxdepth 5 -type l 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "            e_wrap=$(find \"$@\" -xdev -mindepth 1 -maxdepth 5 -type d \\( -name lanes -o -name cameras \\) 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "            v2_symlinks=$((v2_symlinks + ${e_links:-0}))",
    "            v2_wrapper_violations=$((v2_wrapper_violations + ${e_wrap:-0}))",
    "          fi",
    "        done <<EOF",
    "$ym_selected",
    "EOF",
    "      fi",
    "    fi",
    "  fi",
    "  bad_queue_shards=0",
    "  for qroot in /var/lib/oscar/files/videos/retained-media/v1/catalog-queue/items /var/lib/oscar/files/videos/retained-media/v1/pressure-queue/items; do",
    "    if [ -L \"$qroot\" ]; then",
    "      bad_queue_shards=$((bad_queue_shards + 1))",
    "    elif [ -d \"$qroot\" ]; then",
    "      q_links=$(find \"$qroot\" -xdev -mindepth 1 -maxdepth 2 -type l 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "      q_bad=$(find \"$qroot\" -xdev -mindepth 1 -maxdepth 1 -type d ! -name \"[0-9a-f][0-9a-f]\" 2>/dev/null | wc -l | tr -d \"[:space:]\")",
    "      bad_queue_shards=$((bad_queue_shards + q_links + q_bad))",
    "    fi",
    "  done",
    "  printf \"%s|%s|%s|%s\\n\" \"$v2_present\" \"${v2_symlinks:-0}\" \"${v2_wrapper_violations:-0}\" \"${bad_queue_shards:-0}\"",
    "')",
    "IFS='|' read -r v2_present v2_symlinks v2_wrapper_violations bad_queue_shards <<<\"$media_v2_stats\"",
    "gw_conf=$(docker exec \"$gw_cid\" cat /etc/nginx/conf.d/default.conf)",
    "gw_buf_raw=$(printf '%s\\n' \"$gw_conf\" | awk '$1 == \"client_body_buffer_size\" { gsub(/;/, \"\", $2); print $2; exit }' | tr -d '[:space:]')",
    "gw_buf_bytes=0",
    "if [[ $gw_buf_raw =~ ^([0-9]+)([kKmMgG]?)$ ]]; then",
    "  gw_buf_num=${BASH_REMATCH[1]}; gw_buf_unit=${BASH_REMATCH[2],,}",
    "  case $gw_buf_unit in",
    "    k) gw_buf_bytes=$((gw_buf_num * 1024)) ;;",
    "    m) gw_buf_bytes=$((gw_buf_num * 1024 * 1024)) ;;",
    "    g) gw_buf_bytes=$((gw_buf_num * 1024 * 1024 * 1024)) ;;",
    "    *) gw_buf_bytes=$gw_buf_num ;;",
    "  esac",
    "fi",
    "gw_temp_warns=$(docker logs --tail 500 \"$gw_cid\" 2>&1 | grep -Eic 'a client request body is buffered to a temporary file|/tmp/client_temp' || true)",
    "gw_temp_warns=${gw_temp_warns:-0}",
    "printf '{%s,\"commandStatusExplainPlan\":%s,\"hostIpcMounted\":%s,\"hostIpcMountType\":\"%s\",\"hostIpcMountDestination\":\"%s\",\"hostIpcMountReadWrite\":%s,%s,\"retainedMediaV2RootPresent\":%s,\"retainedMediaV2SymlinkCount\":%s,\"retainedMediaV2WrapperDirViolations\":%s,\"shardedQueueInvalidShardDirs\":%s,\"gatewayClientBodyBufferSizeBytes\":%s,\"gatewayClientTempWarningCount\":%s}\\n' \\",
    "  \"$brin_inner\" \"$explain_compact\" \\",
    "  \"$ipc_mounted\" \"$ipc_mount_type\" \"$ipc_mount_dest\" \"$ipc_mount_rw\" \"$ipc_exec_json\" \\",
    "  \"$v2_present\" \"${v2_symlinks:-0}\" \"${v2_wrapper_violations:-0}\" \"${bad_queue_shards:-0}\" \\",
    "  \"${gw_buf_bytes:-0}\" \"${gw_temp_warns:-0}\"",
  ].join("\n");
}

// ============================================================================
// #257 — Windows 11 wsl-native (OSCAR-Linux) & docker-desktop Runtime Probe
// ============================================================================

export type WindowsRuntimeMode = "wsl-native" | "docker-desktop";

export interface WindowsGelatoRuntimeProbe {
  runtimeJsonPresent: boolean;
  runtime: string;
  wslDistro: string;
  installDir: string | null;
  wslMaintenanceTaskPresent: boolean;
  wslMaintenanceTaskState: string | null;
  wslMaintenanceTaskUserId: string | null;
  wslBootStartTaskPresent: boolean;
  wslBootStartTaskState: string | null;
  wslBootStartTaskUserId: string | null;
  vhdxPathPresent: boolean;
  vhdxSparse: boolean | null;
  vhdxUsersAcePresent: boolean | null;
  vhdxAclReadError: string | null;
  wslConfInteropDisabled: boolean | null;
  wslConfSystemdEnabled: boolean | null;
  dockerDaemonIccFalse: boolean | null;
  hostHealthAvailable?: boolean;
  hostHealthContainerRuntime?: string | null;
  hostHealthWslVhdxBytes?: number | null;
  hostHealthWslVhdxSparse?: boolean | null;
  hostHealthWslVhdxExt4UsedBytes?: number | null;
  hostHealthWslVhdxSlackBytes?: number | null;
  hostHealthVmmemWslBytes?: number | null;
  hostHealthDockerBackendRssBytes?: number | null;
  renderedMetricTestIds?: readonly string[];
}

function isSystemScheduledTaskPrincipal(userId: string | null | undefined): boolean {
  if (!isNonEmptyString(userId)) return false;
  const norm = userId.trim().toUpperCase();
  return norm === "SYSTEM" || norm === "NT AUTHORITY\\SYSTEM" || norm === "S-1-5-18";
}

function isHealthyScheduledTaskState(state: string | null | undefined): boolean {
  if (!isNonEmptyString(state)) return false;
  const norm = state.trim().toLowerCase();
  return norm === "ready" || norm === "running" || norm === "3" || norm === "4";
}

/**
 * Builds a strictly read-only PowerShell `-EncodedCommand` probe inspecting
 * OSCAR v4.4.0 Windows runtime configuration (`%ProgramData%\OSCAR\runtime.json`),
 * S4U scheduled tasks (`OSCAR-WslMaintenance`, `OSCAR-WSL-BootStart`), and
 * `wsl-native` defense-in-depth hardening (`ext4.vhdx` `SparseFile` + admin-only ACL,
 * `/etc/wsl.conf` `[interop] enabled=false` + `[boot] systemd=true`, and
 * `/etc/docker/daemon.json` `"icc": false`).
 */
export function buildWindowsGelatoRuntimeProbeCommand(releaseDirectory: string): string {
  const escapedDir = releaseDirectory.replaceAll("'", "''");
  const ps = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$releaseDir = '${escapedDir}'`,
    "$progData = if ($env:ProgramData) { $env:ProgramData } else { 'C:\\ProgramData' }",
    "$rtPath = [System.IO.Path]::Combine($progData, 'OSCAR', 'runtime.json')",
    "$rtPresent = Test-Path -LiteralPath $rtPath",
    "$runtime = 'docker-desktop'",
    "$wslDistro = 'OSCAR-Linux'",
    "$installDir = $null",
    "if ($rtPresent) {",
    "  try {",
    "    $parsed = Get-Content -LiteralPath $rtPath -Raw -Encoding UTF8 | ConvertFrom-Json",
    "    if ($parsed.runtime) { $runtime = ([string]$parsed.runtime).Trim().ToLowerInvariant() }",
    "    if ($parsed.wslDistro) { $wslDistro = ([string]$parsed.wslDistro).Trim() }",
    "    if ($parsed.installDir) { $installDir = ([string]$parsed.installDir).Trim() }",
    "  } catch {}",
    "}",
    "$maintTask = Get-ScheduledTask -TaskName 'OSCAR-WslMaintenance' -ErrorAction SilentlyContinue",
    "$bootTask = Get-ScheduledTask -TaskName 'OSCAR-WSL-BootStart' -ErrorAction SilentlyContinue",
    "$vhdxPath = $null",
    "$vhdxSparse = $null",
    "$vhdxUsersAce = $null",
    "$vhdxAclErr = $null",
    "$interopDisabled = $null",
    "$systemdEnabled = $null",
    "$daemonIccFalse = $null",
    "if ($runtime -ceq 'wsl-native') {",
    "  $candidates = New-Object System.Collections.Generic.List[string]",
    "  if ($installDir) { [void]$candidates.Add((Join-Path $installDir 'ext4.vhdx')) }",
    "  [void]$candidates.Add([System.IO.Path]::Combine($progData, 'OSCAR', 'wsl', $wslDistro, 'ext4.vhdx'))",
    "  if ($env:USERPROFILE) { [void]$candidates.Add((Join-Path $env:USERPROFILE ('AppData\\Local\\OSCAR\\wsl\\' + $wslDistro + '\\ext4.vhdx'))) }",
    "  try {",
    "    Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss' -ErrorAction SilentlyContinue | ForEach-Object {",
    "      $p = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue",
    "      if ($p -and $p.DistributionName -ceq $wslDistro -and $p.BasePath) {",
    "        $bp = ([string]$p.BasePath) -replace '^\\\\\\\\\\?\\\\', ''",
    "        [void]$candidates.Add((Join-Path $bp 'ext4.vhdx'))",
    "      }",
    "    }",
    "  } catch {}",
    "  foreach ($c in $candidates) {",
    "    if ($c -and (Test-Path -LiteralPath $c)) { $vhdxPath = $c; break }",
    "  }",
    "  if ($vhdxPath) {",
    "    try {",
    "      $item = Get-Item -LiteralPath $vhdxPath -Force -ErrorAction Stop",
    "      $vhdxSparse = (($item.Attributes -band [System.IO.FileAttributes]::SparseFile) -ne 0)",
    "    } catch {}",
    "    try {",
    "      $acl = Get-Acl -LiteralPath $vhdxPath -ErrorAction Stop",
    "      $hasBroadAllow = $false",
    "      foreach ($ace in $acl.Access) {",
    "        if ($ace.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }",
    "        $id = ([string]$ace.IdentityReference).Trim().ToUpperInvariant()",
    "        if ($id -eq 'BUILTIN\\USERS' -or $id -eq 'USERS' -or $id -eq 'EVERYONE' -or $id -eq 'NT AUTHORITY\\AUTHENTICATED USERS' -or $id -eq 'S-1-5-32-545' -or $id -eq 'S-1-1-0' -or $id -eq 'S-1-5-11') {",
    "          $hasBroadAllow = $true; break",
    "        }",
    "      }",
    "      $vhdxUsersAce = $hasBroadAllow",
    "    } catch {",
    "      $vhdxAclErr = $_.Exception.Message",
    "    }",
    "  }",
    "  try {",
    "    $wslConf = (& wsl.exe -d $wslDistro -- sh -c 'cat /etc/wsl.conf 2>/dev/null' 2>$null) -join \"`n\"",
    "    if ($wslConf) {",
    "      $section = ''",
    "      $interopVal = $null",
    "      $systemdVal = $null",
    "      foreach ($rawLine in ($wslConf -split \"`r?`n\")) {",
    "        $line = ($rawLine -replace '#.*$', '').Trim()",
    "        if (-not $line) { continue }",
    "        if ($line -match '^\\[(.+)\\]$') { $section = $Matches[1].Trim().ToLowerInvariant(); continue }",
    "        if ($line -match '^([A-Za-z0-9_.-]+)\\s*=\\s*(.+)$') {",
    "          $k = $Matches[1].Trim().ToLowerInvariant()",
    "          $v = $Matches[2].Trim().ToLowerInvariant()",
    "          if ($section -eq 'interop' -and $k -eq 'enabled') { $interopVal = ($v -eq 'false') }",
    "          if ($section -eq 'boot' -and $k -eq 'systemd') { $systemdVal = ($v -eq 'true') }",
    "        }",
    "      }",
    "      $interopDisabled = $interopVal",
    "      $systemdEnabled = $systemdVal",
    "    }",
    "  } catch {}",
    "  try {",
    "    $daemonRaw = (& wsl.exe -d $wslDistro -- sh -c 'cat /etc/docker/daemon.json 2>/dev/null' 2>$null) -join \"`n\"",
    "    if ($daemonRaw) {",
    "      $dj = $daemonRaw | ConvertFrom-Json",
    "      if ($null -ne $dj.PSObject.Properties['icc']) { $daemonIccFalse = ($dj.icc -eq $false) }",
    "    }",
    "  } catch {}",
    "}",
    "$out = [ordered]@{",
    "  releaseDirectory = $releaseDir",
    "  runtimeJsonPresent = [bool]$rtPresent",
    "  runtime = $runtime",
    "  wslDistro = $wslDistro",
    "  installDir = $installDir",
    "  wslMaintenanceTaskPresent = ($null -ne $maintTask)",
    "  wslMaintenanceTaskState = if ($maintTask) { [string]$maintTask.State } else { $null }",
    "  wslMaintenanceTaskUserId = if ($maintTask -and $maintTask.Principal) { [string]$maintTask.Principal.UserId } else { $null }",
    "  wslBootStartTaskPresent = ($null -ne $bootTask)",
    "  wslBootStartTaskState = if ($bootTask) { [string]$bootTask.State } else { $null }",
    "  wslBootStartTaskUserId = if ($bootTask -and $bootTask.Principal) { [string]$bootTask.Principal.UserId } else { $null }",
    "  vhdxPathPresent = ($null -ne $vhdxPath)",
    "  vhdxSparse = $vhdxSparse",
    "  vhdxUsersAcePresent = $vhdxUsersAce",
    "  vhdxAclReadError = $vhdxAclErr",
    "  wslConfInteropDisabled = $interopDisabled",
    "  wslConfSystemdEnabled = $systemdEnabled",
    "  dockerDaemonIccFalse = $daemonIccFalse",
    "}",
    "[Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))",
  ].join("\n");
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(ps, "utf16le").toString("base64")}`;
}

export function parseWindowsGelatoRuntimeProbeOutput(stdout: string): WindowsGelatoRuntimeProbe {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{") && line.endsWith("}"));
  const jsonLine = lines[lines.length - 1];
  if (!jsonLine) {
    throw new Error(`Windows Gelato runtime probe returned no JSON payload (stdout=${stdout.slice(0, 200)})`);
  }
  const parsed: unknown = JSON.parse(jsonLine);
  if (!isRecord(parsed)) {
    throw new Error("Windows Gelato runtime probe JSON must be an object");
  }
  const optBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
  const optStr = (v: unknown): string | null => (isNonEmptyString(v) ? v.trim() : null);
  return {
    runtimeJsonPresent: Boolean(parsed.runtimeJsonPresent),
    runtime: isNonEmptyString(parsed.runtime) ? parsed.runtime.trim().toLowerCase() : "",
    wslDistro: isNonEmptyString(parsed.wslDistro) ? parsed.wslDistro.trim() : "",
    installDir: optStr(parsed.installDir),
    wslMaintenanceTaskPresent: Boolean(parsed.wslMaintenanceTaskPresent),
    wslMaintenanceTaskState: optStr(parsed.wslMaintenanceTaskState),
    wslMaintenanceTaskUserId: optStr(parsed.wslMaintenanceTaskUserId),
    wslBootStartTaskPresent: Boolean(parsed.wslBootStartTaskPresent),
    wslBootStartTaskState: optStr(parsed.wslBootStartTaskState),
    wslBootStartTaskUserId: optStr(parsed.wslBootStartTaskUserId),
    vhdxPathPresent: Boolean(parsed.vhdxPathPresent),
    vhdxSparse: optBool(parsed.vhdxSparse),
    vhdxUsersAcePresent: optBool(parsed.vhdxUsersAcePresent),
    vhdxAclReadError: optStr(parsed.vhdxAclReadError),
    wslConfInteropDisabled: optBool(parsed.wslConfInteropDisabled),
    wslConfSystemdEnabled: optBool(parsed.wslConfSystemdEnabled),
    dockerDaemonIccFalse: optBool(parsed.dockerDaemonIccFalse),
  };
}

export function assessWindowsGelatoRuntime(
  probe: WindowsGelatoRuntimeProbe,
  options?: {requireScheduledTasks?: boolean},
): GelatoAssessment {
  const failures: string[] = [];
  const requireTasks = options?.requireScheduledTasks ?? true;

  if (probe.runtime !== "wsl-native" && probe.runtime !== "docker-desktop") {
    failures.push(`unsupported Windows runtime '${probe.runtime || "empty"}' (expected wsl-native or docker-desktop)`);
  }

  if (requireTasks) {
    if (!probe.wslMaintenanceTaskPresent) {
      failures.push("scheduled task OSCAR-WslMaintenance is not registered");
    } else {
      if (!isHealthyScheduledTaskState(probe.wslMaintenanceTaskState)) {
        failures.push(`OSCAR-WslMaintenance state must be Ready/Running, got '${probe.wslMaintenanceTaskState ?? "unknown"}'`);
      }
      if (isSystemScheduledTaskPrincipal(probe.wslMaintenanceTaskUserId)) {
        failures.push(`OSCAR-WslMaintenance must run under owning admin S4U principal, not '${probe.wslMaintenanceTaskUserId}'`);
      }
    }
  }

  if (probe.runtime === "wsl-native") {
    if (!probe.runtimeJsonPresent) {
      failures.push("wsl-native runtime requires %ProgramData%\\OSCAR\\runtime.json");
    }
    if (requireTasks) {
      if (!probe.wslBootStartTaskPresent) {
        failures.push("scheduled task OSCAR-WSL-BootStart is not registered for wsl-native");
      } else {
        if (!isHealthyScheduledTaskState(probe.wslBootStartTaskState)) {
          failures.push(`OSCAR-WSL-BootStart state must be Ready/Running, got '${probe.wslBootStartTaskState ?? "unknown"}'`);
        }
        if (isSystemScheduledTaskPrincipal(probe.wslBootStartTaskUserId)) {
          failures.push(`OSCAR-WSL-BootStart must run under owning admin S4U principal, not '${probe.wslBootStartTaskUserId}'`);
        }
      }
    }
    if (!probe.vhdxPathPresent) {
      failures.push(`OSCAR-Linux ext4.vhdx not found for distro '${probe.wslDistro || "OSCAR-Linux"}'`);
    } else {
      if (probe.vhdxSparse !== false) {
        failures.push(`ext4.vhdx SparseFile attribute must be false (safe non-sparse dynamic VHDX on WSL 2.5.6+/2.7.x), got ${String(probe.vhdxSparse)}`);
      }
      if (probe.vhdxAclReadError) {
        failures.push(`unable to verify ext4.vhdx admin-only ACL: ${probe.vhdxAclReadError}`);
      } else if (probe.vhdxUsersAcePresent !== false) {
        failures.push("ext4.vhdx NTFS ACL must strip BUILTIN\\Users / Everyone / Authenticated Users (Protect-AdminOnlyPath)");
      }
    }
    if (probe.wslConfInteropDisabled !== true) {
      failures.push(`/etc/wsl.conf inside ${probe.wslDistro || "OSCAR-Linux"} must set [interop] enabled=false`);
    }
    if (probe.wslConfSystemdEnabled !== true) {
      failures.push(`/etc/wsl.conf inside ${probe.wslDistro || "OSCAR-Linux"} must set [boot] systemd=true`);
    }
    if (probe.dockerDaemonIccFalse !== true) {
      failures.push(`/etc/docker/daemon.json inside ${probe.wslDistro || "OSCAR-Linux"} must set "icc": false`);
    }
  }

  if (probe.hostHealthAvailable === true) {
    const expectedRuntime = probe.runtime === "wsl-native" ? "windows-wsl-native" : "windows-docker-desktop";
    const actualRuntime = isNonEmptyString(probe.hostHealthContainerRuntime)
      ? probe.hostHealthContainerRuntime.trim().toLowerCase()
      : "";
    if (actualRuntime !== expectedRuntime) {
      failures.push(`host-health containerRuntime '${actualRuntime || "none"}' does not match Windows runtime '${expectedRuntime}'`);
    }
    if (!isNonNegativeInteger(probe.hostHealthWslVhdxBytes) || probe.hostHealthWslVhdxBytes <= 0) {
      failures.push(`Windows host-health must expose positive wslVhdxBytes, got ${String(probe.hostHealthWslVhdxBytes)}`);
    }
    if (probe.runtime === "wsl-native" && probe.hostHealthWslVhdxSparse !== false) {
      failures.push(`wsl-native host-health must report wslVhdxSparse=false (safe non-sparse dynamic VHDX), got ${String(probe.hostHealthWslVhdxSparse)}`);
    }
    if (probe.hostHealthWslVhdxExt4UsedBytes !== undefined && probe.hostHealthWslVhdxExt4UsedBytes !== null) {
      if (!isNonNegativeInteger(probe.hostHealthWslVhdxExt4UsedBytes) || probe.hostHealthWslVhdxExt4UsedBytes <= 0) {
        failures.push(`Windows host-health wslVhdxExt4UsedBytes must be positive when present, got ${String(probe.hostHealthWslVhdxExt4UsedBytes)}`);
      } else if (
        isNonNegativeInteger(probe.hostHealthWslVhdxBytes)
        && probe.hostHealthWslVhdxSlackBytes !== undefined
        && probe.hostHealthWslVhdxSlackBytes !== null
        && (!isNonNegativeInteger(probe.hostHealthWslVhdxSlackBytes) || probe.hostHealthWslVhdxSlackBytes < 0)
      ) {
        failures.push(`Windows host-health wslVhdxSlackBytes must be non-negative when present, got ${String(probe.hostHealthWslVhdxSlackBytes)}`);
      }
    }
    if (probe.renderedMetricTestIds) {
      const rendered = new Set(probe.renderedMetricTestIds);
      for (const reqId of [V440_SCADA_METRIC_TESTIDS.runtime, V440_SCADA_METRIC_TESTIDS.wslVhdx] as const) {
        if (!rendered.has(reqId)) {
          failures.push(`Windows /health?tab=infrastructure omitted required card '${reqId}'`);
        }
      }
      if (isNonNegativeInteger(probe.hostHealthVmmemWslBytes) && !rendered.has(V440_SCADA_METRIC_TESTIDS.vmmemWsl)) {
        failures.push(`Windows /health?tab=infrastructure omitted '${V440_SCADA_METRIC_TESTIDS.vmmemWsl}'`);
      }
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary:
      `runtime=${probe.runtime || "unknown"} (distro=${probe.wslDistro || "none"}); ` +
      `maintTask=${probe.wslMaintenanceTaskPresent ? (probe.wslMaintenanceTaskState ?? "present") : "missing"}; ` +
      `vhdxSparse=${String(probe.vhdxSparse)}; vhdxUsersAce=${String(probe.vhdxUsersAcePresent)}; ` +
      `interopOff=${String(probe.wslConfInteropDisabled)}; iccFalse=${String(probe.dockerDaemonIccFalse)}` +
      (failures.length > 0 ? `; failures=${failures.join(" | ")}` : ""),
  };
}
