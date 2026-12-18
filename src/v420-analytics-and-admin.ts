/**
 * Pure, unit-testable validation oracles, privacy/security boundary builders,
 * and contract assessments for OSCAR v4.2.0 Milestone #12 features:
 * - ORNL/oscar#159: Instant Multi-Year Operational Analytics & Streaming Report
 * - ORNL/oscar#160: Automated Post-Maintenance Before/After Verification
 * - ORNL/oscar#161: Cross-Site Equipment & Firmware Reliability Benchmarking
 * - ORNL/oscar#177: Visual 20-Rule Predictive Maintenance Editor & Zero-SSH Host-Admin Bridge
 *
 * All live runtime checks are strictly version-gated at `>= 4.2.0` via
 * {@link isV420Release} so OSCAR `<= 4.1.x` test sites remain 100% compatible.
 */

import {isReleaseAtLeast} from "./storage-oracles.js";

export const V420_MIN_RELEASE = {major: 4, minor: 2, patch: 0} as const;

/** Release gate keeping oscar-regression 100% backwards-compatible with v4.1.x portals. */
export function isV420Release(release: string): boolean {
  return isReleaseAtLeast(
    release,
    V420_MIN_RELEASE.major,
    V420_MIN_RELEASE.minor,
    V420_MIN_RELEASE.patch,
  );
}

export const V420_ENDPOINTS = {
  operationalAnalytics: "/sensorhub/oscar/diagnostics/operational-analytics",
  serviceAnnotationVerifications: "/sensorhub/oscar/diagnostics/service-annotations/verifications",
  subsystems: "/sensorhub/oscar/diagnostics/subsystems",
  nationalSummary: "/sensorhub/oscar/diagnostics/national-summary",
  fleetExportPreview: "/sensorhub/oscar/diagnostics/fleet-export/preview",
  fleetBenchmarkAggregate: "/sensorhub/oscar/diagnostics/fleet-benchmark/aggregate",
  hostAdminStatus: "/sensorhub/oscar/host-admin/status",
  hostAdminAction: "/sensorhub/oscar/host-admin/action",
  hostAdminResultsPrefix: "/sensorhub/oscar/host-admin/results",
} as const;

export const V420_CSRF_HEADER = "XMLHttpRequest" as const;

export const V420_UI_TESTIDS = {
  nationalTabOperationalAnalytics: "national-tab-operational-analytics",
  operationalAnalyticsPanel: "operational-analytics-panel",
  analyticsKpiOccupancies: "analytics-kpi-occupancies",
  analyticsKpiRpmUptime: "analytics-kpi-rpm-uptime",
  analyticsKpiCameraUptime: "analytics-kpi-camera-uptime",
  analyticsKpiSpeedCompliance: "analytics-kpi-speed-compliance",
  analyticsShiftHeatmap: "analytics-shift-heatmap",
  analyticsWindow30: "analytics-window-30",
  analyticsWindow365: "analytics-window-365",
  analyticsWindow3650: "analytics-window-3650",
  nationalTabFleetBenchmark: "national-tab-fleet-benchmark",
  fleetBenchmarkPanel: "fleet-benchmark-panel",
  diagnosticsVisualRuleEditor: "diagnostics-visual-rule-editor",
  hostAdminConsole: "host-admin-console",
  hostAdminUpsSection: "host-admin-ups-section",
  hostAdminTlsSection: "host-admin-tls-section",
  hostAdminArchiveSection: "host-admin-archive-section",
  hostAdminHostSection: "host-admin-host-section",
  hostAdminDiscoverSection: "host-admin-discover-section",
  hostAdminRemoteSection: "host-admin-remote-section",
} as const;

export const HOST_ADMIN_SECTION_TESTIDS = [
  V420_UI_TESTIDS.hostAdminUpsSection,
  V420_UI_TESTIDS.hostAdminTlsSection,
  V420_UI_TESTIDS.hostAdminArchiveSection,
  V420_UI_TESTIDS.hostAdminHostSection,
  V420_UI_TESTIDS.hostAdminDiscoverSection,
  V420_UI_TESTIDS.hostAdminRemoteSection,
] as const;

export const V420_REPORT_FORMATS = ["PDF", "CSV", "JSON", "XLSX"] as const;
export type V420ReportFormat = (typeof V420_REPORT_FORMATS)[number];

export const OPERATIONAL_ANALYTICS_REPORT_TYPE = "OPERATIONAL_ANALYTICS" as const;
export const SUBSYSTEM_HEALTH_REPORT_TYPE = "SUBSYSTEM_HEALTH" as const;
export const OPERATIONAL_ANALYTICS_MAX_LATENCY_MS = 2000 as const;
export const VISUAL_RULE_EDITOR_MIN_BUILTIN_RULES = 20 as const;

export const OPERATIONAL_ANALYTICS_GRANULARITIES = ["daily", "monthly"] as const;
export type OperationalAnalyticsGranularity = (typeof OPERATIONAL_ANALYTICS_GRANULARITIES)[number];

export const OPERATIONAL_ANALYTICS_SPEED_COMPLIANCE_METHODS = [
  "EXACT_SAMPLE_COUNT",
  "HOURLY_MODAL_ESTIMATE",
  "MIXED",
] as const;
export type OperationalAnalyticsSpeedComplianceMethod =
  (typeof OPERATIONAL_ANALYTICS_SPEED_COMPLIANCE_METHODS)[number];

export const POST_MAINTENANCE_VERIFICATION_STATUSES = [
  "VERIFIED_IMPROVED",
  "UNCHANGED_ESCALATE",
  "WORSENED_ESCALATE",
  "PENDING_POST_WINDOW",
  "INSUFFICIENT_DATA",
] as const;
export type PostMaintenanceVerificationStatus =
  (typeof POST_MAINTENANCE_VERIFICATION_STATUSES)[number];

export const POST_MAINTENANCE_METRIC_OUTCOMES = [
  "IMPROVED",
  "UNCHANGED",
  "WORSENED",
  "INSUFFICIENT_DATA",
] as const;
export type PostMaintenanceMetricOutcome = (typeof POST_MAINTENANCE_METRIC_OUTCOMES)[number];

export const NATIONAL_SUMMARY_DTC_TREND_DIRECTIONS = [
  "RISING",
  "STABLE",
  "FALLING",
  "UP",
  "DOWN",
] as const;

/** Exact 19 allowlisted Host-Admin actions from `dist/release/oscar-host-admin.{sh,ps1}`. */
export const HOST_ADMIN_ALLOWED_ACTIONS = [
  "ups-status",
  "ups-configure",
  "ups-disable",
  "ups-dry-run",
  "tls-refresh",
  "archive-status",
  "archive-verify",
  "archive-hold-list",
  "archive-hold-create",
  "archive-hold-release",
  "host-check",
  "host-health-refresh",
  "container-logs",
  "discover-devices",
  "remote-access-status",
  "remote-access-enroll",
  "rpm-proxy-status",
  "rpm-proxy-restart",
  "rpm-proxy-stop",
] as const;
export type HostAdminAllowedAction = (typeof HOST_ADMIN_ALLOWED_ACTIONS)[number];

/** CLI-only destructive or host-bootstrapping actions strictly forbidden over the HTTP bridge. */
export const HOST_ADMIN_FORBIDDEN_ACTIONS = [
  "archive-purge",
  "stop",
  "restore",
  "reset-admin-password",
  "ups-shutdown",
  "init",
  "prepare-host",
  "create-autoinstall-usb",
  "firstboot-wizard",
  "wizard",
  "identify-nics",
  "stage-site-network",
  "apply-site-network",
  "rollback-network",
  "usb-backup",
  "continual-backup",
  "archive-dry-run",
] as const;

export const HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES = [
  "archive-purge",
  "stop",
  "restore",
  "reset-admin-password",
  "ups-shutdown",
] as const;

export interface HostAdminSecurityBoundaryParamProbe {
  readonly label: string;
  readonly action: string;
  readonly params: Record<string, unknown>;
}

export const HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES: readonly HostAdminSecurityBoundaryParamProbe[] = [
  {
    label: "ups-configure(minBatteryPct=5)",
    action: "ups-configure",
    params: {
      driver: "auto",
      minBatteryPct: 5,
      minRuntimeSeconds: 300,
      autoShutdown: true,
      poweroffHost: false,
    },
  },
  {
    label: "container-logs(service=bash)",
    action: "container-logs",
    params: {
      service: "bash",
      tail: 50,
    },
  },
  {
    label: "container-logs(tail=999)",
    action: "container-logs",
    params: {
      service: "oscar",
      tail: 999,
    },
  },
] as const;

const VALID_GRANULARITIES = new Set<string>(OPERATIONAL_ANALYTICS_GRANULARITIES);
const VALID_SPEED_METHODS = new Set<string>(OPERATIONAL_ANALYTICS_SPEED_COMPLIANCE_METHODS);
const VALID_VERIFICATION_STATUSES = new Set<string>(POST_MAINTENANCE_VERIFICATION_STATUSES);
const VALID_METRIC_OUTCOMES = new Set<string>(POST_MAINTENANCE_METRIC_OUTCOMES);
const VALID_TREND_DIRECTIONS = new Set<string>(NATIONAL_SUMMARY_DTC_TREND_DIRECTIONS);
export const HOST_ADMIN_WINDOWS_ONLY_ACTIONS = ["wsl-vhdx-compact"] as const;
export const HOST_ADMIN_LINUX_ONLY_ACTIONS = [
  "os-patch-check",
  "os-patch-apply",
  "os-patch-export-manifest",
] as const;
const WINDOWS_ONLY_HOST_ADMIN_SET = new Set<string>(HOST_ADMIN_WINDOWS_ONLY_ACTIONS);
const LINUX_ONLY_HOST_ADMIN_SET = new Set<string>(HOST_ADMIN_LINUX_ONLY_ACTIONS);
const ALLOWED_HOST_ADMIN_SET = new Set<string>(HOST_ADMIN_ALLOWED_ACTIONS);
const FORBIDDEN_HOST_ADMIN_SET = new Set<string>(HOST_ADMIN_FORBIDDEN_ACTIONS);

const IPV4_PATTERN = /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/;
const SYSTEM_URN_PATTERN = /urn:osh:system:/i;
const FORBIDDEN_PII_KEYS = new Set<string>([
  "latitude",
  "longitude",
  "lat",
  "lon",
  "lng",
  "gps",
  "coordinates",
  "operatornotes",
  "freetext",
  "comment",
  "comments",
  "vehicleid",
  "licenseplate",
  "containerid",
  "ipaddress",
  "hostname",
]);
const UNREDACTED_SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /Authorization:\s*(?:Bearer|Basic)\s+(?!\[REDACTED\])[A-Za-z0-9._~+/-]{8,}/i,
];

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isIsoTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return isNonNegativeNumber(value) && Number.isInteger(value);
}

function isPct(value: unknown): value is number {
  return isNonNegativeNumber(value) && value <= 100;
}

function isValidModalSpeed(value: unknown): boolean {
  return value === null || (isNonNegativeInteger(value) && value >= 1 && value <= 100);
}

function scanForForbiddenKeys(value: unknown, path: string, violations: string[]): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanForForbiddenKeys(value[i], `${path}[${i}]`, violations);
    }
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PII_KEYS.has(key.toLowerCase())) {
      violations.push(`forbidden PII/telemetry key at ${path}.${key}`);
    }
    scanForForbiddenKeys(child, `${path}.${key}`, violations);
  }
}

// ============================================================================
// #159 — Instant Multi-Year Operational Analytics & Streaming Report
// ============================================================================

export interface OperationalAnalyticsPayloadValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  schemaVersion: number | null;
  granularity: string | null;
  windowDays: number | null;
  monthsCovered: number | null;
  laneCount: number | null;
  seriesCount: number;
  speedBinCount: number;
  speedMaxKph: number | null;
}

export function validateOperationalAnalyticsPayload(
  payload: unknown,
  options?: {expectedGranularity?: OperationalAnalyticsGranularity},
): OperationalAnalyticsPayloadValidation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      reason: "operational-analytics payload must be a JSON object",
      violations: ["operational-analytics payload must be a JSON object"],
      schemaVersion: null,
      granularity: null,
      windowDays: null,
      monthsCovered: null,
      laneCount: null,
      seriesCount: 0,
      speedBinCount: 0,
      speedMaxKph: null,
    };
  }

  const schemaVersion = typeof payload.schemaVersion === "number" ? payload.schemaVersion : null;
  if (payload.schemaVersion !== 1) {
    violations.push(`schemaVersion must be 1, got ${String(payload.schemaVersion)}`);
  }
  if (!isIsoTimestamp(payload.generatedAt)) {
    violations.push(`generatedAt must be a valid ISO-8601 timestamp, got ${String(payload.generatedAt)}`);
  }
  if (!isIsoTimestamp(payload.windowStartUtc)) {
    violations.push(`windowStartUtc must be a valid ISO-8601 timestamp, got ${String(payload.windowStartUtc)}`);
  }
  if (!isIsoTimestamp(payload.windowEndUtc)) {
    violations.push(`windowEndUtc must be a valid ISO-8601 timestamp, got ${String(payload.windowEndUtc)}`);
  }
  if (isIsoTimestamp(payload.windowStartUtc) && isIsoTimestamp(payload.windowEndUtc)) {
    if (Date.parse(payload.windowStartUtc) > Date.parse(payload.windowEndUtc)) {
      violations.push(`windowStartUtc (${payload.windowStartUtc}) is after windowEndUtc (${payload.windowEndUtc})`);
    }
  }

  const windowDays = isNonNegativeInteger(payload.windowDays) ? payload.windowDays : null;
  if (windowDays === null || windowDays < 1 || windowDays > 3650) {
    violations.push(`windowDays must be an integer in [1, 3650], got ${String(payload.windowDays)}`);
  }

  const granularity = isNonEmptyString(payload.granularity) ? payload.granularity : null;
  if (granularity === null || !VALID_GRANULARITIES.has(granularity)) {
    violations.push(`granularity must be daily|monthly, got ${String(payload.granularity)}`);
  } else if (options?.expectedGranularity && granularity !== options.expectedGranularity) {
    violations.push(`expected granularity=${options.expectedGranularity}, got ${granularity}`);
  }

  const monthsCovered = isNonNegativeInteger(payload.monthsCovered) ? payload.monthsCovered : null;
  if (monthsCovered === null) {
    violations.push(`monthsCovered must be a non-negative integer, got ${String(payload.monthsCovered)}`);
  }

  const laneCount = isNonNegativeInteger(payload.laneCount) ? payload.laneCount : null;
  if (laneCount === null) {
    violations.push(`laneCount must be a non-negative integer, got ${String(payload.laneCount)}`);
  }

  // siteSummary
  if (!isRecord(payload.siteSummary)) {
    violations.push("siteSummary must be an object");
  } else {
    const s = payload.siteSummary;
    for (const intField of [
      "totalOccupancies",
      "gammaAlarms",
      "neutronAlarms",
      "gammaNeutronAlarms",
      "totalAlarms",
      "rpmDisconnects",
      "cameraDisconnects",
      "observedLaneHours",
      "speedSamplesValid",
      "speedArtifactsExcludedGt100",
      "speedMissingOrZero",
      "speedAbove8KphCount",
    ] as const) {
      if (!isNonNegativeInteger(s[intField])) {
        violations.push(`siteSummary.${intField} must be a non-negative integer, got ${String(s[intField])}`);
      }
    }
    if (
      isNonNegativeInteger(s.gammaAlarms) &&
      isNonNegativeInteger(s.neutronAlarms) &&
      isNonNegativeInteger(s.gammaNeutronAlarms) &&
      isNonNegativeInteger(s.totalAlarms)
    ) {
      if (s.gammaAlarms + s.neutronAlarms + s.gammaNeutronAlarms !== s.totalAlarms) {
        violations.push(
          `siteSummary exclusive alarm sum (${s.gammaAlarms}+${s.neutronAlarms}+${s.gammaNeutronAlarms}) !== totalAlarms (${s.totalAlarms})`,
        );
      }
    }
    for (const pctField of [
      "alarmRatePct",
      "gammaAlarmRatePct",
      "neutronAlarmRatePct",
      "rpmUptimePct",
      "cameraUptimePct",
      "speedAbove8KphPct",
    ] as const) {
      if (!isPct(s[pctField])) {
        violations.push(`siteSummary.${pctField} must be in [0, 100], got ${String(s[pctField])}`);
      }
    }
    if (!isNonEmptyString(s.speedComplianceMethod) || !VALID_SPEED_METHODS.has(s.speedComplianceMethod)) {
      violations.push(`siteSummary.speedComplianceMethod invalid: ${String(s.speedComplianceMethod)}`);
    }
    if (!isValidModalSpeed(s.modalSpeedKph)) {
      violations.push(`siteSummary.modalSpeedKph must be null or integer in [1, 100], got ${String(s.modalSpeedKph)}`);
    }
  }

  // series
  let seriesCount = 0;
  if (!Array.isArray(payload.series)) {
    violations.push("series must be an array");
  } else {
    seriesCount = payload.series.length;
    for (let i = 0; i < payload.series.length; i++) {
      const b = payload.series[i];
      const prefix = `series[${i}]`;
      if (!isRecord(b)) {
        violations.push(`${prefix} must be an object`);
        continue;
      }
      if (!isNonEmptyString(b.bucketKey)) {
        violations.push(`${prefix}.bucketKey must be a non-empty string`);
      }
      if (!isIsoTimestamp(b.bucketStartUtc)) {
        violations.push(`${prefix}.bucketStartUtc must be a valid ISO timestamp`);
      }
      for (const intField of [
        "occupancies",
        "gammaAlarms",
        "neutronAlarms",
        "gammaNeutronAlarms",
        "totalAlarms",
      ] as const) {
        if (!isNonNegativeInteger(b[intField])) {
          violations.push(`${prefix}.${intField} must be a non-negative integer`);
        }
      }
      if (
        isNonNegativeInteger(b.gammaAlarms) &&
        isNonNegativeInteger(b.neutronAlarms) &&
        isNonNegativeInteger(b.gammaNeutronAlarms) &&
        isNonNegativeInteger(b.totalAlarms) &&
        b.gammaAlarms + b.neutronAlarms + b.gammaNeutronAlarms !== b.totalAlarms
      ) {
        violations.push(`${prefix} exclusive alarm counts do not sum to totalAlarms`);
      }
      for (const pctField of ["alarmRatePct", "rpmUptimePct", "cameraUptimePct", "speedAbove8KphPct"] as const) {
        if (!isPct(b[pctField])) {
          violations.push(`${prefix}.${pctField} must be in [0, 100], got ${String(b[pctField])}`);
        }
      }
      if (!isValidModalSpeed(b.modalSpeedKph)) {
        violations.push(`${prefix}.modalSpeedKph must be null or integer in [1, 100]`);
      }
    }
  }

  // shiftHeatmap (7x24 matrix)
  if (!isRecord(payload.shiftHeatmap)) {
    violations.push("shiftHeatmap must be an object");
  } else {
    const hm = payload.shiftHeatmap;
    if (!isNonEmptyString(hm.timezone)) {
      violations.push("shiftHeatmap.timezone must be a non-empty string");
    }
    if (!Array.isArray(hm.days) || hm.days.length !== 7 || !hm.days.every((d) => isNonEmptyString(d))) {
      violations.push(`shiftHeatmap.days must be a 7-element array of non-empty strings`);
    }
    for (const matrixKey of ["occupanciesByDayHour", "alarmsByDayHour"] as const) {
      const matrix = hm[matrixKey];
      if (!Array.isArray(matrix) || matrix.length !== 7) {
        violations.push(`shiftHeatmap.${matrixKey} must be a 7x24 matrix (got ${Array.isArray(matrix) ? matrix.length : typeof matrix} rows)`);
      } else {
        for (let d = 0; d < 7; d++) {
          const row = matrix[d];
          if (!Array.isArray(row) || row.length !== 24) {
            violations.push(`shiftHeatmap.${matrixKey}[${d}] must have 24 hourly buckets`);
            break;
          }
          for (let h = 0; h < 24; h++) {
            if (!isNonNegativeInteger(row[h])) {
              violations.push(`shiftHeatmap.${matrixKey}[${d}][${h}] must be a non-negative integer`);
              break;
            }
          }
        }
      }
    }
    if (hm.peakDay !== null && !isNonEmptyString(hm.peakDay)) {
      violations.push(`shiftHeatmap.peakDay must be null or non-empty string`);
    }
    if (hm.peakHour !== null && (!isNonNegativeInteger(hm.peakHour) || hm.peakHour > 23)) {
      violations.push(`shiftHeatmap.peakHour must be null or integer in [0, 23]`);
    }
    if (!isNonNegativeInteger(hm.peakHourOccupancies)) {
      violations.push(`shiftHeatmap.peakHourOccupancies must be a non-negative integer`);
    }
  }

  // speedDistribution — strictly 1..100 kph (zero entries > 100 kph!)
  let speedBinCount = 0;
  let speedMaxKph: number | null = null;
  if (!Array.isArray(payload.speedDistribution)) {
    violations.push("speedDistribution must be an array");
  } else {
    speedBinCount = payload.speedDistribution.length;
    for (let i = 0; i < payload.speedDistribution.length; i++) {
      const bin = payload.speedDistribution[i];
      if (!isRecord(bin)) {
        violations.push(`speedDistribution[${i}] must be an object`);
        continue;
      }
      const kph = bin.speedKph;
      if (!isNonNegativeInteger(kph) || kph < 1 || kph > 100) {
        violations.push(
          `speedDistribution[${i}].speedKph must be an integer in [1, 100] (strictly <= 100 kph), got ${String(kph)}`,
        );
      } else if (speedMaxKph === null || kph > speedMaxKph) {
        speedMaxKph = kph;
      }
      if (!isNonNegativeInteger(bin.sampleCount)) {
        violations.push(`speedDistribution[${i}].sampleCount must be a non-negative integer`);
      }
    }
  }

  // lanes
  if (!Array.isArray(payload.lanes)) {
    violations.push("lanes must be an array");
  } else {
    for (let i = 0; i < payload.lanes.length; i++) {
      const lane = payload.lanes[i];
      const prefix = `lanes[${i}]`;
      if (!isRecord(lane)) {
        violations.push(`${prefix} must be an object`);
        continue;
      }
      if (!isNonEmptyString(lane.laneUid)) violations.push(`${prefix}.laneUid must be a non-empty string`);
      if (!isNonEmptyString(lane.laneLabel)) violations.push(`${prefix}.laneLabel must be a non-empty string`);
      if (!isNonEmptyString(lane.equipmentFamily)) violations.push(`${prefix}.equipmentFamily must be a non-empty string`);
      for (const intField of [
        "observedHours",
        "occupancies",
        "gammaAlarms",
        "neutronAlarms",
        "gammaNeutronAlarms",
        "rpmOfflineSeconds",
        "cameraOfflineSeconds",
        "rpmDisconnects",
        "cameraDisconnects",
        "speedSamplesValid",
        "speedArtifactsExcludedGt100",
      ] as const) {
        if (!isNonNegativeInteger(lane[intField])) {
          violations.push(`${prefix}.${intField} must be a non-negative integer`);
        }
      }
      for (const pctField of ["alarmRatePct", "rpmUptimePct", "cameraUptimePct", "speedAbove8KphPct"] as const) {
        if (!isPct(lane[pctField])) {
          violations.push(`${prefix}.${pctField} must be in [0, 100], got ${String(lane[pctField])}`);
        }
      }
      if (!isValidModalSpeed(lane.modalSpeedKph)) {
        violations.push(`${prefix}.modalSpeedKph must be null or integer in [1, 100]`);
      }
    }
  }

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    schemaVersion,
    granularity,
    windowDays,
    monthsCovered,
    laneCount,
    seriesCount,
    speedBinCount,
    speedMaxKph,
  };
}

export interface V420ReportArtifactValidation {
  valid: boolean;
  format: V420ReportFormat;
  byteLength: number;
  parsedJson?: unknown;
  reason?: string;
}

export function validateOperationalAnalyticsReportArtifact(
  format: V420ReportFormat,
  bytes: Uint8Array,
): V420ReportArtifactValidation {
  const byteLength = bytes.byteLength;
  if (byteLength === 0) {
    return {valid: false, format, byteLength, reason: `${format} artifact is empty (0 bytes)`};
  }

  if (format === "PDF") {
    const magic = Buffer.from(bytes.subarray(0, 4)).toString("ascii");
    if (magic !== "%PDF") {
      return {valid: false, format, byteLength, reason: `PDF magic header mismatch (got ${JSON.stringify(magic)})`};
    }
    return {valid: true, format, byteLength};
  }

  if (format === "XLSX") {
    const isZip =
      byteLength >= 64 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04;
    if (!isZip) {
      return {
        valid: false,
        format,
        byteLength,
        reason: `XLSX artifact missing OOXML ZIP signature PK\\x03\\x04 (bytes=${byteLength})`,
      };
    }
    return {valid: true, format, byteLength};
  }

  let text = "";
  try {
    text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
  } catch {
    return {valid: false, format, byteLength, reason: `${format} artifact is not valid UTF-8`};
  }

  if (format === "CSV") {
    const firstNonEmptyLine = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    if (!firstNonEmptyLine) {
      return {valid: false, format, byteLength, reason: "CSV artifact has no header line"};
    }
    const cols = firstNonEmptyLine.split(",").map((c) => c.replace(/^"|"$/g, "").trim()).filter(Boolean);
    if (cols.length < 2) {
      return {valid: false, format, byteLength, reason: `CSV header has fewer than 2 columns: ${firstNonEmptyLine}`};
    }
    return {valid: true, format, byteLength};
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (err) {
    return {
      valid: false,
      format,
      byteLength,
      reason: `JSON artifact failed to parse: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isRecord(parsedJson)) {
    return {valid: false, format, byteLength, reason: "JSON artifact top-level value must be an object"};
  }
  if (!isRecord(parsedJson.siteSummary) || !Array.isArray(parsedJson.series) || !Array.isArray(parsedJson.lanes)) {
    return {
      valid: false,
      format,
      byteLength,
      parsedJson,
      reason: "OPERATIONAL_ANALYTICS JSON report missing required siteSummary, series, or lanes keys",
    };
  }
  const payloadCheck = validateOperationalAnalyticsPayload(parsedJson);
  if (!payloadCheck.valid) {
    return {
      valid: false,
      format,
      byteLength,
      parsedJson,
      reason: `OPERATIONAL_ANALYTICS JSON schema invalid: ${payloadCheck.reason ?? "invalid"}`,
    };
  }
  return {valid: true, format, byteLength, parsedJson};
}

export interface V420ReportFormatObservation {
  format: V420ReportFormat;
  status: number;
  byteLength: number;
  formatValid: boolean;
  parsedJson?: unknown;
  error?: string;
}

export interface OperationalAnalyticsReportsObservation {
  executed: boolean;
  formats: readonly V420ReportFormatObservation[];
  requiredFormats?: readonly V420ReportFormat[];
}

export interface OperationalAnalyticsReportsAssessment {
  passed: boolean;
  executed: boolean;
  verifiedFormats: V420ReportFormat[];
  missingFormats: V420ReportFormat[];
  failures: string[];
  summary: string;
}

export function assessOperationalAnalyticsReports(
  obs: OperationalAnalyticsReportsObservation,
): OperationalAnalyticsReportsAssessment {
  if (!obs.executed) {
    return {
      passed: true,
      executed: false,
      verifiedFormats: [],
      missingFormats: [],
      failures: [],
      summary: "reports=skipped",
    };
  }
  const required = obs.requiredFormats ?? V420_REPORT_FORMATS;
  const byFormat = new Map<V420ReportFormat, V420ReportFormatObservation>();
  for (const item of obs.formats) {
    byFormat.set(item.format, item);
  }
  const verifiedFormats: V420ReportFormat[] = [];
  const missingFormats: V420ReportFormat[] = [];
  const failures: string[] = [];

  for (const fmt of required) {
    const entry = byFormat.get(fmt);
    if (!entry) {
      missingFormats.push(fmt);
      failures.push(`report[${fmt}] missing`);
      continue;
    }
    const errs: string[] = [];
    if (entry.status !== 200) errs.push(`status=${entry.status}`);
    if (!Number.isFinite(entry.byteLength) || entry.byteLength <= 0) errs.push(`bytes=${entry.byteLength}`);
    if (!entry.formatValid) errs.push("formatValid=false");
    if (entry.error && entry.error.trim().length > 0) errs.push(`error=${entry.error.trim()}`);
    if (fmt === "JSON" && entry.parsedJson !== undefined) {
      const check = validateOperationalAnalyticsPayload(entry.parsedJson);
      if (!check.valid) errs.push(`jsonSchema=${check.reason ?? "invalid"}`);
    }
    if (errs.length > 0) {
      failures.push(`report[${fmt}] ${errs.join(",")}`);
    } else {
      verifiedFormats.push(fmt);
    }
  }
  const passed = failures.length === 0 && missingFormats.length === 0;
  return {
    passed,
    executed: true,
    verifiedFormats,
    missingFormats,
    failures,
    summary: `reports=${passed ? "ok" : "failed"}(verified=[${verifiedFormats.join(",")}]${
      missingFormats.length > 0 ? `,missing=[${missingFormats.join(",")}]` : ""
    })`,
  };
}

export interface OperationalAnalyticsUiObservation {
  tabVisible: boolean;
  tabClicked: boolean;
  panelVisible: boolean;
  kpiCardsVisible: boolean;
  heatmapVisible: boolean;
  horizon30dOk: boolean;
  horizon1yOk: boolean;
  horizon10yOk: boolean;
  newPageErrors: number;
  newConsoleErrors?: number;
}

export interface OperationalAnalyticsContractObservation {
  adminGetStatus: number;
  adminGetNoStore?: boolean;
  adminGetLatencyMs: number;
  maxLatencyMs?: number;
  adminGetBody: unknown;
  expectedGranularity?: OperationalAnalyticsGranularity;
  unauthGetStatus: number;
  ui?: OperationalAnalyticsUiObservation;
}

export interface OperationalAnalyticsContractAssessment {
  passed: boolean;
  payloadOk: boolean;
  latencyOk: boolean;
  authOk: boolean;
  uiOk: boolean;
  payloadValidation: OperationalAnalyticsPayloadValidation;
  failures: string[];
  summary: string;
}

export function assessOperationalAnalyticsContract(
  obs: OperationalAnalyticsContractObservation,
): OperationalAnalyticsContractAssessment {
  const failures: string[] = [];
  const maxLatencyMs = obs.maxLatencyMs ?? OPERATIONAL_ANALYTICS_MAX_LATENCY_MS;

  let payloadOk = true;
  if (obs.adminGetStatus !== 200) {
    payloadOk = false;
    failures.push(`admin GET /operational-analytics returned HTTP ${obs.adminGetStatus} (expected 200)`);
  }
  if (obs.adminGetNoStore === false) {
    payloadOk = false;
    failures.push("admin GET /operational-analytics missing Cache-Control: no-store");
  }
  const payloadValidation = validateOperationalAnalyticsPayload(
    obs.adminGetBody,
    obs.expectedGranularity ? {expectedGranularity: obs.expectedGranularity} : undefined,
  );
  if (!payloadValidation.valid) {
    payloadOk = false;
    failures.push(...payloadValidation.violations.map((v) => `payload: ${v}`));
  }

  const latencyOk = Number.isFinite(obs.adminGetLatencyMs) && obs.adminGetLatencyMs >= 0 && obs.adminGetLatencyMs < maxLatencyMs;
  if (!latencyOk) {
    failures.push(
      `GET /operational-analytics latency ${Math.round(obs.adminGetLatencyMs)}ms exceeded budget (< ${maxLatencyMs}ms)`,
    );
  }

  const authOk = obs.unauthGetStatus === 401;
  if (!authOk) {
    failures.push(`unauthenticated GET /operational-analytics returned HTTP ${obs.unauthGetStatus} (expected 401)`);
  }

  let uiOk = true;
  if (obs.ui) {
    const ui = obs.ui;
    const uiErrs: string[] = [];
    if (!ui.tabVisible) uiErrs.push(`missing ${V420_UI_TESTIDS.nationalTabOperationalAnalytics}`);
    if (!ui.tabClicked) uiErrs.push(`failed to activate ${V420_UI_TESTIDS.nationalTabOperationalAnalytics}`);
    if (!ui.panelVisible) uiErrs.push(`missing ${V420_UI_TESTIDS.operationalAnalyticsPanel}`);
    if (!ui.kpiCardsVisible) uiErrs.push("KPI SLA scorecards not all visible");
    if (!ui.heatmapVisible) uiErrs.push(`missing ${V420_UI_TESTIDS.analyticsShiftHeatmap}`);
    if (!ui.horizon30dOk) uiErrs.push("30d horizon switch failed");
    if (!ui.horizon1yOk) uiErrs.push("1y horizon switch failed");
    if (!ui.horizon10yOk) uiErrs.push("10y horizon switch failed");
    if (!Number.isInteger(ui.newPageErrors) || ui.newPageErrors !== 0) {
      uiErrs.push(`viewer-page errors=${ui.newPageErrors} (expected 0)`);
    }
    if (ui.newConsoleErrors !== undefined && (!Number.isInteger(ui.newConsoleErrors) || ui.newConsoleErrors !== 0)) {
      uiErrs.push(`viewer-console errors=${ui.newConsoleErrors} (expected 0)`);
    }
    if (uiErrs.length > 0) {
      uiOk = false;
      failures.push(...uiErrs.map((e) => `ui: ${e}`));
    }
  }

  const passed = payloadOk && latencyOk && authOk && uiOk;
  const summary =
    `status=${obs.adminGetStatus}; latency=${Math.round(obs.adminGetLatencyMs)}ms (<${maxLatencyMs}ms); ` +
    `unauth=${obs.unauthGetStatus}; granularity=${payloadValidation.granularity ?? "invalid"}; ` +
    `lanes=${payloadValidation.laneCount ?? "n/a"}; series=${payloadValidation.seriesCount}; ` +
    `speedBins=${payloadValidation.speedBinCount}(max=${payloadValidation.speedMaxKph ?? "none"}kph); ` +
    `ui=${obs.ui ? (uiOk ? "ok" : "failed") : "skipped"}`;

  return {
    passed,
    payloadOk,
    latencyOk,
    authOk,
    uiOk,
    payloadValidation,
    failures,
    summary,
  };
}

// ============================================================================
// #160 — Automated Post-Maintenance Before/After Verification
// ============================================================================

export function validatePostMaintenanceVerificationItem(
  item: unknown,
  prefix = "verification",
): string[] {
  const violations: string[] = [];
  if (!isRecord(item)) {
    return [`${prefix} must be an object`];
  }
  if (!isNonEmptyString(item.annotationId)) {
    violations.push(`${prefix}.annotationId must be a non-empty string`);
  }
  const status = typeof item.status === "string" ? item.status : "";
  if (!VALID_VERIFICATION_STATUSES.has(status)) {
    violations.push(
      `${prefix}.status must be one of ${POST_MAINTENANCE_VERIFICATION_STATUSES.join("|")}, got ${String(item.status)}`,
    );
  }
  if (!isNonNegativeInteger(item.preWindowHours)) {
    violations.push(`${prefix}.preWindowHours must be a non-negative integer`);
  }
  if (!isNonNegativeInteger(item.postWindowHours)) {
    violations.push(`${prefix}.postWindowHours must be a non-negative integer`);
  }
  if (!isFiniteNumber(item.daysElapsedSinceService)) {
    violations.push(`${prefix}.daysElapsedSinceService must be a finite number`);
  }
  for (const optStr of ["primaryMetricKey", "primaryMetricLabel", "unit"] as const) {
    const val = item[optStr];
    if (val !== null && val !== undefined && !isNonEmptyString(val)) {
      violations.push(`${prefix}.${optStr} must be null or a non-empty string`);
    }
  }
  for (const optNum of ["preValue", "postValue", "deltaPct"] as const) {
    const val = item[optNum];
    if (val !== null && val !== undefined && !isFiniteNumber(val)) {
      violations.push(`${prefix}.${optNum} must be null or a finite number`);
    }
  }
  if (typeof item.improved !== "boolean") {
    violations.push(`${prefix}.improved must be a boolean`);
  }
  if (typeof item.escalateRecommended !== "boolean") {
    violations.push(`${prefix}.escalateRecommended must be a boolean`);
  }
  if (typeof item.improved === "boolean" && typeof item.escalateRecommended === "boolean") {
    if (status === "VERIFIED_IMPROVED" && (!item.improved || item.escalateRecommended)) {
      violations.push(`${prefix} VERIFIED_IMPROVED must have improved=true and escalateRecommended=false`);
    }
    if ((status === "UNCHANGED_ESCALATE" || status === "WORSENED_ESCALATE") && (item.improved || !item.escalateRecommended)) {
      violations.push(`${prefix} ${status} must have improved=false and escalateRecommended=true`);
    }
  }
  if (!isNonEmptyString(item.summary)) {
    violations.push(`${prefix}.summary must be a non-empty evidence-first string`);
  }
  if (!Array.isArray(item.metricDeltas)) {
    violations.push(`${prefix}.metricDeltas must be an array`);
  } else {
    for (let i = 0; i < item.metricDeltas.length; i++) {
      const md = item.metricDeltas[i];
      const mp = `${prefix}.metricDeltas[${i}]`;
      if (!isRecord(md)) {
        violations.push(`${mp} must be an object`);
        continue;
      }
      if (!isNonEmptyString(md.metricKey)) violations.push(`${mp}.metricKey must be a non-empty string`);
      if (!isNonEmptyString(md.label)) violations.push(`${mp}.label must be a non-empty string`);
      if (typeof md.unit !== "string") violations.push(`${mp}.unit must be a string`);
      if (typeof md.higherIsBetter !== "boolean") violations.push(`${mp}.higherIsBetter must be a boolean`);
      for (const nKey of ["preValue", "postValue", "deltaAbsolute", "deltaPct"] as const) {
        if (md[nKey] !== null && md[nKey] !== undefined && !isFiniteNumber(md[nKey])) {
          violations.push(`${mp}.${nKey} must be null or finite number`);
        }
      }
      if (!isNonEmptyString(md.outcome) || !VALID_METRIC_OUTCOMES.has(md.outcome)) {
        violations.push(`${mp}.outcome must be one of ${POST_MAINTENANCE_METRIC_OUTCOMES.join("|")}`);
      }
    }
  }
  return violations;
}

export interface ServiceAnnotationVerificationsValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  schemaVersion: number | null;
  verificationCount: number;
  statusesObserved: string[];
}

export function validateServiceAnnotationVerificationsPayload(
  payload: unknown,
): ServiceAnnotationVerificationsValidation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      reason: "service-annotations/verifications payload must be an object",
      violations: ["service-annotations/verifications payload must be an object"],
      schemaVersion: null,
      verificationCount: 0,
      statusesObserved: [],
    };
  }
  const schemaVersion = typeof payload.schemaVersion === "number" ? payload.schemaVersion : null;
  if (payload.schemaVersion !== 1) {
    violations.push(`schemaVersion must be 1, got ${String(payload.schemaVersion)}`);
  }
  if (payload.generatedAt !== undefined && !isIsoTimestamp(payload.generatedAt)) {
    violations.push(`generatedAt must be a valid ISO-8601 timestamp`);
  }
  const statuses = new Set<string>();
  let verificationCount = 0;
  if (!Array.isArray(payload.verifications)) {
    violations.push("verifications must be an array");
  } else {
    verificationCount = payload.verifications.length;
    for (let i = 0; i < payload.verifications.length; i++) {
      const entry = payload.verifications[i];
      violations.push(...validatePostMaintenanceVerificationItem(entry, `verifications[${i}]`));
      if (isRecord(entry) && typeof entry.status === "string") {
        statuses.add(entry.status);
      }
    }
  }
  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    schemaVersion,
    verificationCount,
    statusesObserved: [...statuses],
  };
}

export interface SubsystemsAnnotationVerificationsValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  annotationCount: number;
  verifiedAnnotationCount: number;
  indicatorVerificationCount: number;
}

export function validateSubsystemsAnnotationVerifications(
  subsystemsPayload: unknown,
): SubsystemsAnnotationVerificationsValidation {
  const violations: string[] = [];
  if (!isRecord(subsystemsPayload)) {
    return {
      valid: false,
      reason: "subsystems payload must be an object",
      violations: ["subsystems payload must be an object"],
      annotationCount: 0,
      verifiedAnnotationCount: 0,
      indicatorVerificationCount: 0,
    };
  }
  if (!Array.isArray(subsystemsPayload.serviceAnnotations)) {
    return {
      valid: false,
      reason: "subsystems.serviceAnnotations must be an array",
      violations: ["subsystems.serviceAnnotations must be an array"],
      annotationCount: 0,
      verifiedAnnotationCount: 0,
      indicatorVerificationCount: 0,
    };
  }

  let verifiedAnnotationCount = 0;
  for (let i = 0; i < subsystemsPayload.serviceAnnotations.length; i++) {
    const ann = subsystemsPayload.serviceAnnotations[i];
    if (!isRecord(ann)) {
      violations.push(`serviceAnnotations[${i}] must be an object`);
      continue;
    }
    const annId = isNonEmptyString(ann.annotationId) ? ann.annotationId.trim() : null;
    if (!isRecord(ann.verification)) {
      violations.push(`serviceAnnotations[${i}] (${annId ?? "unknown"}) missing attached verification object`);
      continue;
    }
    const itemViolations = validatePostMaintenanceVerificationItem(
      ann.verification,
      `serviceAnnotations[${i}].verification`,
    );
    if (annId && isNonEmptyString(ann.verification.annotationId) && ann.verification.annotationId.trim() !== annId) {
      itemViolations.push(
        `serviceAnnotations[${i}].verification.annotationId (${ann.verification.annotationId}) !== annotationId (${annId})`,
      );
    }
    if (itemViolations.length === 0) {
      verifiedAnnotationCount++;
    } else {
      violations.push(...itemViolations);
    }
  }

  let indicatorVerificationCount = 0;
  if (Array.isArray(subsystemsPayload.indicators)) {
    for (let i = 0; i < subsystemsPayload.indicators.length; i++) {
      const ind = subsystemsPayload.indicators[i];
      if (!isRecord(ind)) continue;
      if (ind.postMaintenanceVerification !== undefined && ind.postMaintenanceVerification !== null) {
        const indViolations = validatePostMaintenanceVerificationItem(
          ind.postMaintenanceVerification,
          `indicators[${i}].postMaintenanceVerification`,
        );
        if (indViolations.length === 0) {
          indicatorVerificationCount++;
        } else {
          violations.push(...indViolations);
        }
      }
    }
  }

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    annotationCount: subsystemsPayload.serviceAnnotations.length,
    verifiedAnnotationCount,
    indicatorVerificationCount,
  };
}

export interface SubsystemHealthReportPostMaintenanceValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  verificationCount: number;
  annotationCount: number;
}

export function validateSubsystemHealthReportPostMaintenanceJson(
  parsedJson: unknown,
): SubsystemHealthReportPostMaintenanceValidation {
  const violations: string[] = [];
  if (!isRecord(parsedJson)) {
    return {
      valid: false,
      reason: "SUBSYSTEM_HEALTH JSON report must be an object",
      violations: ["SUBSYSTEM_HEALTH JSON report must be an object"],
      verificationCount: 0,
      annotationCount: 0,
    };
  }
  if (!Array.isArray(parsedJson.postMaintenanceVerifications)) {
    violations.push("SUBSYSTEM_HEALTH JSON report missing postMaintenanceVerifications array");
  }
  const verifications = Array.isArray(parsedJson.postMaintenanceVerifications)
    ? parsedJson.postMaintenanceVerifications
    : [];
  const seenVerificationIds = new Set<string>();
  for (let i = 0; i < verifications.length; i++) {
    const entry = verifications[i];
    violations.push(...validatePostMaintenanceVerificationItem(entry, `postMaintenanceVerifications[${i}]`));
    if (isRecord(entry) && isNonEmptyString(entry.annotationId)) {
      seenVerificationIds.add(entry.annotationId.trim());
    }
  }

  const annotations = Array.isArray(parsedJson.serviceAnnotations) ? parsedJson.serviceAnnotations : [];
  for (let i = 0; i < annotations.length; i++) {
    const ann = annotations[i];
    if (!isRecord(ann)) continue;
    if (ann.verification !== undefined && ann.verification !== null) {
      violations.push(
        ...validatePostMaintenanceVerificationItem(ann.verification, `serviceAnnotations[${i}].verification`),
      );
    }
    if (isNonEmptyString(ann.annotationId) && !seenVerificationIds.has(ann.annotationId.trim())) {
      violations.push(
        `serviceAnnotations[${i}] (${ann.annotationId}) not present in postMaintenanceVerifications`,
      );
    }
  }

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    verificationCount: verifications.length,
    annotationCount: annotations.length,
  };
}

export interface PostMaintenanceVerificationContractObservation {
  verificationsGetStatus: number;
  verificationsGetNoStore?: boolean;
  verificationsBody: unknown;
  subsystemsGetStatus: number;
  subsystemsBody: unknown;
  subsystemHealthReportJson?: unknown;
}

export interface PostMaintenanceVerificationContractAssessment {
  passed: boolean;
  verificationsEndpointOk: boolean;
  subsystemsAttachedOk: boolean;
  reportSectionOk: boolean;
  failures: string[];
  summary: string;
}

export function assessPostMaintenanceVerificationContract(
  obs: PostMaintenanceVerificationContractObservation,
): PostMaintenanceVerificationContractAssessment {
  const failures: string[] = [];

  let verificationsEndpointOk = true;
  if (obs.verificationsGetStatus !== 200) {
    verificationsEndpointOk = false;
    failures.push(`GET /service-annotations/verifications returned HTTP ${obs.verificationsGetStatus} (expected 200)`);
  }
  if (obs.verificationsGetNoStore === false) {
    verificationsEndpointOk = false;
    failures.push("GET /service-annotations/verifications missing Cache-Control: no-store");
  }
  const verCheck = validateServiceAnnotationVerificationsPayload(obs.verificationsBody);
  if (!verCheck.valid) {
    verificationsEndpointOk = false;
    failures.push(...verCheck.violations.map((v) => `verifications: ${v}`));
  }

  let subsystemsAttachedOk = true;
  if (obs.subsystemsGetStatus !== 200) {
    subsystemsAttachedOk = false;
    failures.push(`GET /subsystems returned HTTP ${obs.subsystemsGetStatus} (expected 200)`);
  }
  const subCheck = validateSubsystemsAnnotationVerifications(obs.subsystemsBody);
  if (!subCheck.valid) {
    subsystemsAttachedOk = false;
    failures.push(...subCheck.violations.map((v) => `subsystems: ${v}`));
  }

  let reportSectionOk = true;
  let reportVerificationCount: number | null = null;
  if (obs.subsystemHealthReportJson !== undefined) {
    const repCheck = validateSubsystemHealthReportPostMaintenanceJson(obs.subsystemHealthReportJson);
    reportVerificationCount = repCheck.verificationCount;
    if (!repCheck.valid) {
      reportSectionOk = false;
      failures.push(...repCheck.violations.map((v) => `report: ${v}`));
    }
  }

  const passed = verificationsEndpointOk && subsystemsAttachedOk && reportSectionOk;
  const summary =
    `verificationsEndpoint=${obs.verificationsGetStatus}(count=${verCheck.verificationCount},statuses=[${verCheck.statusesObserved.join(",")}]); ` +
    `subsystemsAttached=${subCheck.verifiedAnnotationCount}/${subCheck.annotationCount}(indicatorLinks=${subCheck.indicatorVerificationCount}); ` +
    `report=${reportVerificationCount === null ? "skipped" : (reportSectionOk ? `ok(${reportVerificationCount})` : "failed")}`;

  return {
    passed,
    verificationsEndpointOk,
    subsystemsAttachedOk,
    reportSectionOk,
    failures,
    summary,
  };
}

// ============================================================================
// #161 — Cross-Site Equipment & Firmware Reliability Benchmarking
// ============================================================================

export interface NationalSummaryV420Validation {
  valid: boolean;
  reason?: string;
  violations: string[];
  laneCount: number | null;
  observedHours30d: number | null;
  rpmUptimePct30d: number | null;
  cameraUptimePct30d: number | null;
  topDtcTrendCount: number;
}

export function validateNationalSummaryV420Payload(
  payload: unknown,
  sensitiveSentinels: readonly string[] = [],
): NationalSummaryV420Validation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      reason: "national-summary payload must be an object",
      violations: ["national-summary payload must be an object"],
      laneCount: null,
      observedHours30d: null,
      rpmUptimePct30d: null,
      cameraUptimePct30d: null,
      topDtcTrendCount: 0,
    };
  }
  if (payload.schemaVersion !== 1) {
    violations.push(`schemaVersion must be 1, got ${String(payload.schemaVersion)}`);
  }
  if (!isIsoTimestamp(payload.generatedAt)) {
    violations.push("generatedAt must be a valid ISO-8601 timestamp");
  }

  const laneCount = isNonNegativeInteger(payload.laneCount) ? payload.laneCount : null;
  if (laneCount === null) {
    violations.push(`laneCount must be a non-negative integer, got ${String(payload.laneCount)}`);
  }
  const observedHours30d = isNonNegativeInteger(payload.observedHours30d) ? payload.observedHours30d : null;
  if (observedHours30d === null) {
    violations.push(`observedHours30d must be a non-negative integer, got ${String(payload.observedHours30d)}`);
  }
  const rpmUptimePct30d = isPct(payload.rpmUptimePct30d) ? payload.rpmUptimePct30d : null;
  if (rpmUptimePct30d === null) {
    violations.push(`rpmUptimePct30d must be in [0, 100], got ${String(payload.rpmUptimePct30d)}`);
  }
  const cameraUptimePct30d = isPct(payload.cameraUptimePct30d) ? payload.cameraUptimePct30d : null;
  if (cameraUptimePct30d === null) {
    violations.push(`cameraUptimePct30d must be in [0, 100], got ${String(payload.cameraUptimePct30d)}`);
  }
  if (payload.dtcRatePer1000LaneHours !== undefined && !isNonNegativeNumber(payload.dtcRatePer1000LaneHours)) {
    violations.push(`dtcRatePer1000LaneHours must be a non-negative number`);
  }

  let topDtcTrendCount = 0;
  if (!Array.isArray(payload.topDtcTrends)) {
    violations.push("topDtcTrends must be an array");
  } else {
    topDtcTrendCount = payload.topDtcTrends.length;
    for (let i = 0; i < payload.topDtcTrends.length; i++) {
      const t = payload.topDtcTrends[i];
      const prefix = `topDtcTrends[${i}]`;
      if (!isRecord(t)) {
        violations.push(`${prefix} must be an object`);
        continue;
      }
      if (!isNonEmptyString(t.dtcCode)) violations.push(`${prefix}.dtcCode must be a non-empty string`);
      if (!isNonNegativeInteger(t.activeCount)) violations.push(`${prefix}.activeCount must be a non-negative integer`);
      if (!isNonNegativeNumber(t.ratePer1000Hours)) violations.push(`${prefix}.ratePer1000Hours must be a non-negative number`);
      if (!isNonEmptyString(t.trendDirection) || !VALID_TREND_DIRECTIONS.has(t.trendDirection)) {
        violations.push(`${prefix}.trendDirection invalid: ${String(t.trendDirection)}`);
      }
    }
  }

  if (payload.equipmentFamilyCounts !== undefined) {
    if (!isRecord(payload.equipmentFamilyCounts)) {
      violations.push("equipmentFamilyCounts must be an object");
    } else {
      for (const [fam, count] of Object.entries(payload.equipmentFamilyCounts)) {
        if (!isNonEmptyString(fam) || !isNonNegativeInteger(count)) {
          violations.push(`equipmentFamilyCounts[${fam}] must be a non-negative integer`);
        }
      }
    }
  }

  // Zero PII / raw telemetry check
  scanForForbiddenKeys(payload, "$", violations);
  const serialized = JSON.stringify(payload);
  if (IPV4_PATTERN.test(serialized)) {
    violations.push("national-summary leaked an IPv4 address");
  }
  if (SYSTEM_URN_PATTERN.test(serialized)) {
    violations.push("national-summary leaked raw urn:osh:system: telemetry identifier");
  }
  const lowerSerialized = serialized.toLowerCase();
  for (const sentinel of sensitiveSentinels) {
    const trimmed = sentinel.trim();
    if (trimmed.length >= 4 && lowerSerialized.includes(trimmed.toLowerCase())) {
      violations.push(`national-summary leaked sensitive sentinel "${trimmed}"`);
    }
  }

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    laneCount,
    observedHours30d,
    rpmUptimePct30d,
    cameraUptimePct30d,
    topDtcTrendCount,
  };
}

/**
 * Clones a clean voluntary fleet reliability export and injects an RFC 5737
 * documentation IPv4 address (`198.51.100.42`) plus a forbidden free-text field
 * so `POST /fleet-benchmark/aggregate` MUST reject it via `verifyPrivacyGate()`.
 */
export function buildAdversarialLeakingFleetExport(
  cleanExportPayload: Record<string, unknown>,
  options?: {syntheticIp?: string; freeText?: string},
): Record<string, unknown> {
  const ip = options?.syntheticIp ?? "198.51.100.42";
  const freeText = options?.freeText ?? `Adversarial free-text leak probe host=${ip} operator=canary`;
  const cloned = JSON.parse(JSON.stringify(cleanExportPayload)) as Record<string, unknown>;
  const existingProfile = isRecord(cloned.siteProfile) ? cloned.siteProfile : {};
  cloned.siteProfile = {
    ...existingProfile,
    operatorNotes: freeText,
    sourceIp: ip,
  };
  return cloned;
}

export interface FleetBenchmarkAggregateValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  exportsAccepted: number | null;
  privacyGatePassedAll: boolean | null;
  portalModelCount: number;
  mobileModelCount: number;
  climateTagCount: number;
  siteComparisonCount: number;
}

export function validateFleetBenchmarkAggregatePayload(
  payload: unknown,
  options?: {expectedExportsAccepted?: number},
): FleetBenchmarkAggregateValidation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      reason: "fleet-benchmark/aggregate payload must be an object",
      violations: ["fleet-benchmark/aggregate payload must be an object"],
      exportsAccepted: null,
      privacyGatePassedAll: null,
      portalModelCount: 0,
      mobileModelCount: 0,
      climateTagCount: 0,
      siteComparisonCount: 0,
    };
  }
  if (payload.schemaVersion !== 1) {
    violations.push(`schemaVersion must be 1, got ${String(payload.schemaVersion)}`);
  }
  if (!isIsoTimestamp(payload.generatedAt)) {
    violations.push("generatedAt must be a valid ISO-8601 timestamp");
  }
  const exportsAccepted = isNonNegativeInteger(payload.exportsAccepted) ? payload.exportsAccepted : null;
  if (exportsAccepted === null || exportsAccepted < 1) {
    violations.push(`exportsAccepted must be a positive integer, got ${String(payload.exportsAccepted)}`);
  } else if (options?.expectedExportsAccepted !== undefined && exportsAccepted !== options.expectedExportsAccepted) {
    violations.push(`expected exportsAccepted=${options.expectedExportsAccepted}, got ${exportsAccepted}`);
  }
  const privacyGatePassedAll = typeof payload.privacyGatePassedAll === "boolean"
    ? payload.privacyGatePassedAll
    : null;
  if (privacyGatePassedAll !== true) {
    violations.push(`privacyGatePassedAll must be true, got ${String(payload.privacyGatePassedAll)}`);
  }
  if (!isNonNegativeInteger(payload.totalOperatingLaneHours)) {
    violations.push("totalOperatingLaneHours must be a non-negative integer");
  }
  if (!isNonNegativeInteger(payload.totalOperatingMobileHours)) {
    violations.push("totalOperatingMobileHours must be a non-negative integer");
  }
  if (!Array.isArray(payload.climateBandsRepresented)) {
    violations.push("climateBandsRepresented must be an array");
  }

  let portalModelCount = 0;
  if (!Array.isArray(payload.byPortalModel)) {
    violations.push("byPortalModel must be an array");
  } else {
    portalModelCount = payload.byPortalModel.length;
    for (let i = 0; i < payload.byPortalModel.length; i++) {
      const row = payload.byPortalModel[i];
      const prefix = `byPortalModel[${i}]`;
      if (!isRecord(row)) {
        violations.push(`${prefix} must be an object`);
        continue;
      }
      if (!isNonEmptyString(row.equipmentFamily)) violations.push(`${prefix}.equipmentFamily required`);
      if (!isNonEmptyString(row.driverModel)) violations.push(`${prefix}.driverModel required`);
      if (!isNonNegativeInteger(row.siteCount)) violations.push(`${prefix}.siteCount must be non-negative int`);
      if (!isNonNegativeInteger(row.unitCount)) violations.push(`${prefix}.unitCount must be non-negative int`);
      if (!isNonNegativeInteger(row.operatingHours)) violations.push(`${prefix}.operatingHours must be non-negative int`);
      if (row.rpmUptimePct !== null && !isPct(row.rpmUptimePct)) violations.push(`${prefix}.rpmUptimePct out of [0,100]`);
      if (row.cameraUptimePct !== null && !isPct(row.cameraUptimePct)) violations.push(`${prefix}.cameraUptimePct out of [0,100]`);
    }
  }

  let mobileModelCount = 0;
  if (!Array.isArray(payload.byMobileModelFirmware)) {
    violations.push("byMobileModelFirmware must be an array");
  } else {
    mobileModelCount = payload.byMobileModelFirmware.length;
  }

  let climateTagCount = 0;
  if (!Array.isArray(payload.byClimateTag)) {
    violations.push("byClimateTag must be an array");
  } else {
    climateTagCount = payload.byClimateTag.length;
    for (let i = 0; i < payload.byClimateTag.length; i++) {
      const row = payload.byClimateTag[i];
      const prefix = `byClimateTag[${i}]`;
      if (!isRecord(row)) {
        violations.push(`${prefix} must be an object`);
        continue;
      }
      if (!isNonEmptyString(row.climateTag)) violations.push(`${prefix}.climateTag required`);
      if (!isNonNegativeInteger(row.siteCount)) violations.push(`${prefix}.siteCount must be non-negative int`);
      if (!isNonNegativeInteger(row.operatingHours)) violations.push(`${prefix}.operatingHours must be non-negative int`);
    }
  }

  let siteComparisonCount = 0;
  if (!Array.isArray(payload.siteComparisons)) {
    violations.push("siteComparisons must be an array");
  } else {
    siteComparisonCount = payload.siteComparisons.length;
    if (exportsAccepted !== null && siteComparisonCount !== exportsAccepted) {
      violations.push(`siteComparisons.length (${siteComparisonCount}) !== exportsAccepted (${exportsAccepted})`);
    }
    for (let i = 0; i < payload.siteComparisons.length; i++) {
      const row = payload.siteComparisons[i];
      const prefix = `siteComparisons[${i}]`;
      if (!isRecord(row)) {
        violations.push(`${prefix} must be an object`);
        continue;
      }
      if (!isNonEmptyString(row.sitePseudonym)) violations.push(`${prefix}.sitePseudonym required`);
      if (!isNonEmptyString(row.laneCountBucket)) violations.push(`${prefix}.laneCountBucket required`);
      if (!isNonNegativeInteger(row.operatingHours)) violations.push(`${prefix}.operatingHours must be non-negative int`);
    }
  }

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    exportsAccepted,
    privacyGatePassedAll,
    portalModelCount,
    mobileModelCount,
    climateTagCount,
    siteComparisonCount,
  };
}

export interface FleetBenchmarkUiObservation {
  tabVisible: boolean;
  tabClicked: boolean;
  panelVisible: boolean;
  newPageErrors: number;
  newConsoleErrors?: number;
}

export interface FleetBenchmarkContractObservation {
  nationalSummaryStatus: number;
  nationalSummaryBody: unknown;
  sensitiveSentinels?: readonly string[];
  previewStatus: number;
  previewPassedPrivacyGate: boolean;
  aggregateStatus: number;
  aggregateNoStore?: boolean;
  aggregateBody: unknown;
  expectedExportsAccepted?: number;
  adversarialLeakStatus: number;
  unauthAggregateStatus: number;
  missingCsrfStatus: number;
  viewerChecksExecuted?: boolean;
  viewerAggregateStatus?: number;
  operatorChecksExecuted?: boolean;
  operatorAggregateStatus?: number;
  ui?: FleetBenchmarkUiObservation;
}

export interface FleetBenchmarkContractAssessment {
  passed: boolean;
  nationalSummaryOk: boolean;
  aggregateOk: boolean;
  privacyGateRejectionOk: boolean;
  rbacAndCsrfOk: boolean;
  uiOk: boolean;
  failures: string[];
  summary: string;
}

export function assessFleetBenchmarkContract(
  obs: FleetBenchmarkContractObservation,
): FleetBenchmarkContractAssessment {
  const failures: string[] = [];

  // 1. Extended /national-summary
  let nationalSummaryOk = true;
  if (obs.nationalSummaryStatus !== 200) {
    nationalSummaryOk = false;
    failures.push(`GET /national-summary returned HTTP ${obs.nationalSummaryStatus} (expected 200)`);
  }
  const nsCheck = validateNationalSummaryV420Payload(obs.nationalSummaryBody, obs.sensitiveSentinels);
  if (!nsCheck.valid) {
    nationalSummaryOk = false;
    failures.push(...nsCheck.violations.map((v) => `national-summary: ${v}`));
  }

  // 2. Preview + 2-copy Aggregate
  let aggregateOk = true;
  if (obs.previewStatus !== 200 || !obs.previewPassedPrivacyGate) {
    aggregateOk = false;
    failures.push(
      `POST /fleet-export/preview failed (status=${obs.previewStatus}, privacyPassed=${obs.previewPassedPrivacyGate})`,
    );
  }
  if (obs.aggregateStatus !== 200) {
    aggregateOk = false;
    failures.push(`POST /fleet-benchmark/aggregate returned HTTP ${obs.aggregateStatus} (expected 200)`);
  }
  if (obs.aggregateNoStore === false) {
    aggregateOk = false;
    failures.push("POST /fleet-benchmark/aggregate missing Cache-Control: no-store");
  }
  const aggCheck = validateFleetBenchmarkAggregatePayload(obs.aggregateBody, {
    expectedExportsAccepted: obs.expectedExportsAccepted ?? 2,
  });
  if (!aggCheck.valid) {
    aggregateOk = false;
    failures.push(...aggCheck.violations.map((v) => `aggregate: ${v}`));
  }

  // 3. Adversarial privacy-gate rejection (422 or 400, NEVER 200!)
  const privacyGateRejectionOk = obs.adversarialLeakStatus === 422 || obs.adversarialLeakStatus === 400;
  if (!privacyGateRejectionOk) {
    failures.push(
      `adversarial leaking export returned HTTP ${obs.adversarialLeakStatus} (expected 422 or 400, NEVER 200)`,
    );
  }

  // 4. Role & CSRF gating
  let rbacAndCsrfOk = true;
  if (obs.unauthAggregateStatus !== 401 && obs.unauthAggregateStatus !== 403) {
    rbacAndCsrfOk = false;
    failures.push(`unauthenticated POST /fleet-benchmark/aggregate returned HTTP ${obs.unauthAggregateStatus} (expected 401)`);
  }
  if (obs.missingCsrfStatus !== 403) {
    rbacAndCsrfOk = false;
    failures.push(`missing-CSRF POST /fleet-benchmark/aggregate returned HTTP ${obs.missingCsrfStatus} (expected 403)`);
  }
  if (obs.viewerChecksExecuted && obs.viewerAggregateStatus !== 403) {
    rbacAndCsrfOk = false;
    failures.push(`viewer POST /fleet-benchmark/aggregate returned HTTP ${String(obs.viewerAggregateStatus)} (expected 403)`);
  }
  if (obs.operatorChecksExecuted && obs.operatorAggregateStatus !== 403) {
    rbacAndCsrfOk = false;
    failures.push(`operator POST /fleet-benchmark/aggregate returned HTTP ${String(obs.operatorAggregateStatus)} (expected 403)`);
  }

  // 5. Browser UI
  let uiOk = true;
  if (obs.ui) {
    const ui = obs.ui;
    const uiErrs: string[] = [];
    if (!ui.tabVisible) uiErrs.push(`missing ${V420_UI_TESTIDS.nationalTabFleetBenchmark}`);
    if (!ui.tabClicked) uiErrs.push(`failed to activate ${V420_UI_TESTIDS.nationalTabFleetBenchmark}`);
    if (!ui.panelVisible) uiErrs.push(`missing ${V420_UI_TESTIDS.fleetBenchmarkPanel}`);
    if (!Number.isInteger(ui.newPageErrors) || ui.newPageErrors !== 0) {
      uiErrs.push(`viewer-page errors=${ui.newPageErrors} (expected 0)`);
    }
    if (ui.newConsoleErrors !== undefined && (!Number.isInteger(ui.newConsoleErrors) || ui.newConsoleErrors !== 0)) {
      uiErrs.push(`viewer-console errors=${ui.newConsoleErrors} (expected 0)`);
    }
    if (uiErrs.length > 0) {
      uiOk = false;
      failures.push(...uiErrs.map((e) => `ui: ${e}`));
    }
  }

  const passed = nationalSummaryOk && aggregateOk && privacyGateRejectionOk && rbacAndCsrfOk && uiOk;
  const summary =
    `nationalSummary=${obs.nationalSummaryStatus}(lanes=${nsCheck.laneCount ?? "n/a"},hours30d=${nsCheck.observedHours30d ?? "n/a"},trends=${nsCheck.topDtcTrendCount}); ` +
    `aggregate=${obs.aggregateStatus}(accepted=${aggCheck.exportsAccepted ?? "n/a"},portal=${aggCheck.portalModelCount},climate=${aggCheck.climateTagCount},sites=${aggCheck.siteComparisonCount}); ` +
    `leakReject=${obs.adversarialLeakStatus}; missingCsrf=${obs.missingCsrfStatus}; unauth=${obs.unauthAggregateStatus}; ` +
    `ui=${obs.ui ? (uiOk ? "ok" : "failed") : "skipped"}`;

  return {
    passed,
    nationalSummaryOk,
    aggregateOk,
    privacyGateRejectionOk,
    rbacAndCsrfOk,
    uiOk,
    failures,
    summary,
  };
}

// ============================================================================
// #177 — Visual 20-Rule Predictive Maintenance Editor & Zero-SSH Host-Admin Bridge
// ============================================================================

export interface HostAdminStatusValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  agentActive: boolean;
  hostAdminEnabled: boolean;
  busy: boolean;
  supportedActionCount: number;
  missingAllowedActions: string[];
  forbiddenActionsPresent: string[];
}

export function validateHostAdminStatusPayload(payload: unknown): HostAdminStatusValidation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      reason: "host-admin /status payload must be an object",
      violations: ["host-admin /status payload must be an object"],
      agentActive: false,
      hostAdminEnabled: false,
      busy: false,
      supportedActionCount: 0,
      missingAllowedActions: [...HOST_ADMIN_ALLOWED_ACTIONS],
      forbiddenActionsPresent: [],
    };
  }
  if (payload.schemaVersion !== 1) {
    violations.push(`schemaVersion must be 1, got ${String(payload.schemaVersion)}`);
  }
  if (typeof payload.agentActive !== "boolean") {
    violations.push(`agentActive must be a boolean, got ${String(payload.agentActive)}`);
  }
  if (typeof payload.busy !== "boolean") {
    violations.push(`busy must be a boolean, got ${String(payload.busy)}`);
  }
  if (payload.hostAdminEnabled !== undefined && typeof payload.hostAdminEnabled !== "boolean") {
    violations.push(`hostAdminEnabled must be a boolean when present, got ${String(payload.hostAdminEnabled)}`);
  }
  if (!Array.isArray(payload.recentTasks)) {
    violations.push("recentTasks must be an array");
  }
  if (!isRecord(payload.latestByAction)) {
    violations.push("latestByAction must be an object");
  }

  const hostOsNorm = typeof payload.hostOs === "string" ? payload.hostOs.trim().toLowerCase() : "";
  const isWindowsHost = hostOsNorm === "windows";
  const isLinuxHost = hostOsNorm === "linux";
  const missingAllowedActions: string[] = [];
  const forbiddenActionsPresent: string[] = [];
  let supportedActionCount = 0;

  if (!Array.isArray(payload.supportedActions)) {
    violations.push("supportedActions must be an array");
    missingAllowedActions.push(...HOST_ADMIN_ALLOWED_ACTIONS);
  } else {
    const seen = new Set<string>();
    for (const raw of payload.supportedActions) {
      if (!isNonEmptyString(raw)) {
        violations.push(`supportedActions contains invalid entry: ${String(raw)}`);
        continue;
      }
      const action = raw.trim();
      if (seen.has(action)) {
        violations.push(`supportedActions contains duplicate action "${action}"`);
      }
      seen.add(action);
      if (FORBIDDEN_HOST_ADMIN_SET.has(action)) {
        forbiddenActionsPresent.push(action);
        violations.push(`supportedActions contains forbidden CLI-only action "${action}"`);
      } else if (WINDOWS_ONLY_HOST_ADMIN_SET.has(action)) {
        if (!isWindowsHost) {
          violations.push(`supportedActions contains Windows-only action "${action}" on non-Windows hostOs="${String(payload.hostOs)}"`);
        }
      } else if (LINUX_ONLY_HOST_ADMIN_SET.has(action)) {
        if (!isLinuxHost) {
          violations.push(`supportedActions contains Linux-only action "${action}" on non-Linux hostOs="${String(payload.hostOs)}"`);
        }
      } else if (!ALLOWED_HOST_ADMIN_SET.has(action)) {
        violations.push(`supportedActions contains unexpected un-allowlisted action "${action}"`);
      }
    }
    supportedActionCount = seen.size;
    for (const expected of HOST_ADMIN_ALLOWED_ACTIONS) {
      if (!seen.has(expected)) {
        missingAllowedActions.push(expected);
      }
    }
    if (missingAllowedActions.length > 0) {
      violations.push(`supportedActions missing allowlisted action(s): ${missingAllowedActions.join(", ")}`);
    }
  }

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    agentActive: payload.agentActive === true,
    hostAdminEnabled: payload.hostAdminEnabled !== false,
    busy: payload.busy === true,
    supportedActionCount,
    missingAllowedActions,
    forbiddenActionsPresent,
  };
}

export interface HostAdminTaskResultValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  state: string | null;
  exitCode: number | null;
  redactedOutputLength: number;
}

export function validateHostAdminTaskResultPayload(
  payload: unknown,
  options?: {expectedRequestId?: string; expectedAction?: string},
): HostAdminTaskResultValidation {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      valid: false,
      reason: "host-admin task result payload must be an object",
      violations: ["host-admin task result payload must be an object"],
      state: null,
      exitCode: null,
      redactedOutputLength: 0,
    };
  }
  if (!isNonEmptyString(payload.requestId)) {
    violations.push("requestId must be a non-empty string");
  } else if (options?.expectedRequestId && payload.requestId !== options.expectedRequestId) {
    violations.push(`requestId (${payload.requestId}) !== expected (${options.expectedRequestId})`);
  }
  if (!isNonEmptyString(payload.action)) {
    violations.push("action must be a non-empty string");
  } else if (options?.expectedAction && payload.action !== options.expectedAction) {
    violations.push(`action (${payload.action}) !== expected (${options.expectedAction})`);
  }
  const state = isNonEmptyString(payload.state) ? payload.state : null;
  if (state !== "SUCCEEDED") {
    violations.push(`task state must be SUCCEEDED, got ${String(payload.state)}`);
  }
  const exitCode = typeof payload.exitCode === "number" ? payload.exitCode : null;
  if (exitCode !== null && exitCode !== 0) {
    violations.push(`task exitCode must be 0 when SUCCEEDED, got ${exitCode}`);
  }
  const redactedOutput = typeof payload.redactedOutput === "string" ? payload.redactedOutput : null;
  if (redactedOutput === null) {
    violations.push("redactedOutput must be a string");
  } else {
    for (const secretPattern of UNREDACTED_SECRET_PATTERNS) {
      if (secretPattern.test(redactedOutput)) {
        violations.push(`redactedOutput matched unredacted secret pattern ${secretPattern.source}`);
      }
    }
  }
  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    state,
    exitCode,
    redactedOutputLength: redactedOutput?.length ?? 0,
  };
}

export interface HostAdminSecurityBoundaryProbeResult {
  label: string;
  status: number;
}

export interface HostAdminLiveActionObservation {
  executed: boolean;
  skippedReason?: string;
  action?: string;
  submitStatus?: number;
  requestId?: string;
  resultStatus?: number;
  resultBody?: unknown;
}

export interface HostAdminUiObservation {
  consoleVisible: boolean;
  sectionsVisible: Readonly<Record<string, boolean>>;
  rootCaDownloadLinkPresent: boolean;
  liveShutdownButtonCount: number;
  newPageErrors: number;
  newConsoleErrors?: number;
}

export interface HostAdminContractObservation {
  unauthStatusCode: number;
  viewerChecksExecuted?: boolean;
  viewerStatusCode?: number;
  viewerActionCode?: number;
  operatorChecksExecuted?: boolean;
  operatorStatusCode?: number;
  operatorActionCode?: number;
  missingCsrfActionCode: number;
  adminStatusCode: number;
  adminStatusNoStore?: boolean;
  adminStatusBody: unknown;
  forbiddenActionProbes: readonly HostAdminSecurityBoundaryProbeResult[];
  outOfBoundsParamProbes: readonly HostAdminSecurityBoundaryProbeResult[];
  liveAction?: HostAdminLiveActionObservation;
  ui?: HostAdminUiObservation;
}

export interface HostAdminContractAssessment {
  passed: boolean;
  rbacAndCsrfOk: boolean;
  statusPayloadOk: boolean;
  securityBoundariesOk: boolean;
  liveActionOk: boolean;
  uiOk: boolean;
  statusValidation: HostAdminStatusValidation;
  failures: string[];
  summary: string;
}

export function assessHostAdminContract(
  obs: HostAdminContractObservation,
): HostAdminContractAssessment {
  const failures: string[] = [];

  // 1. Auth, RBAC, and CSRF
  let rbacAndCsrfOk = true;
  if (obs.unauthStatusCode !== 401) {
    rbacAndCsrfOk = false;
    failures.push(`unauthenticated GET /host-admin/status returned HTTP ${obs.unauthStatusCode} (expected 401)`);
  }
  if (obs.viewerChecksExecuted) {
    if (obs.viewerStatusCode !== 403) {
      rbacAndCsrfOk = false;
      failures.push(`viewer GET /host-admin/status returned HTTP ${String(obs.viewerStatusCode)} (expected 403)`);
    }
    if (obs.viewerActionCode !== 403) {
      rbacAndCsrfOk = false;
      failures.push(`viewer POST /host-admin/action returned HTTP ${String(obs.viewerActionCode)} (expected 403)`);
    }
  }
  if (obs.operatorChecksExecuted) {
    if (obs.operatorStatusCode !== 403) {
      rbacAndCsrfOk = false;
      failures.push(`operator GET /host-admin/status returned HTTP ${String(obs.operatorStatusCode)} (expected 403)`);
    }
    if (obs.operatorActionCode !== 403) {
      rbacAndCsrfOk = false;
      failures.push(`operator POST /host-admin/action returned HTTP ${String(obs.operatorActionCode)} (expected 403)`);
    }
  }
  if (obs.missingCsrfActionCode !== 403) {
    rbacAndCsrfOk = false;
    failures.push(`missing-CSRF POST /host-admin/action returned HTTP ${obs.missingCsrfActionCode} (expected 403)`);
  }

  // 2. Admin GET /status
  let statusPayloadOk = true;
  if (obs.adminStatusCode !== 200) {
    statusPayloadOk = false;
    failures.push(`admin GET /host-admin/status returned HTTP ${obs.adminStatusCode} (expected 200)`);
  }
  if (obs.adminStatusNoStore === false) {
    statusPayloadOk = false;
    failures.push("admin GET /host-admin/status missing Cache-Control: no-store");
  }
  const statusValidation = validateHostAdminStatusPayload(obs.adminStatusBody);
  if (!statusValidation.valid) {
    statusPayloadOk = false;
    failures.push(...statusValidation.violations.map((v) => `status: ${v}`));
  }

  // 3. Explicit security-boundary rejections (MUST all return HTTP 400!)
  let securityBoundariesOk = true;
  if (obs.forbiddenActionProbes.length < HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES.length) {
    securityBoundariesOk = false;
    failures.push(
      `only ${obs.forbiddenActionProbes.length}/${HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES.length} forbidden-action probes executed`,
    );
  }
  for (const probe of obs.forbiddenActionProbes) {
    if (probe.status !== 400) {
      securityBoundariesOk = false;
      failures.push(`forbidden action "${probe.label}" returned HTTP ${probe.status} (expected 400)`);
    }
  }
  if (obs.outOfBoundsParamProbes.length < HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES.length) {
    securityBoundariesOk = false;
    failures.push(
      `only ${obs.outOfBoundsParamProbes.length}/${HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES.length} out-of-bounds param probes executed`,
    );
  }
  for (const probe of obs.outOfBoundsParamProbes) {
    if (probe.status !== 400) {
      securityBoundariesOk = false;
      failures.push(`out-of-bounds probe "${probe.label}" returned HTTP ${probe.status} (expected 400)`);
    }
  }

  // 4. Safe read-only live host-admin action (or clean informational fallback if host agent inactive)
  let liveActionOk = true;
  let liveActionSummary = "liveAction=skipped";
  if (obs.liveAction) {
    const la = obs.liveAction;
    if (!la.executed) {
      liveActionSummary = `liveAction=cli-fallback(${la.skippedReason ?? "agentActive=false"})`;
    } else {
      const submitOk = la.submitStatus === 200 || la.submitStatus === 202;
      if (!submitOk) {
        liveActionOk = false;
        failures.push(`live read-only action ${la.action ?? "unknown"} submit returned HTTP ${String(la.submitStatus)} (expected 200/202)`);
      }
      if (!isNonEmptyString(la.requestId)) {
        liveActionOk = false;
        failures.push("live read-only action did not return a requestId");
      }
      if (la.resultStatus !== 200) {
        liveActionOk = false;
        failures.push(`live read-only action result poll returned HTTP ${String(la.resultStatus)} (expected 200)`);
      }
      const resultCheck = validateHostAdminTaskResultPayload(la.resultBody, {
        ...(la.requestId ? {expectedRequestId: la.requestId} : {}),
        ...(la.action ? {expectedAction: la.action} : {}),
      });
      if (!resultCheck.valid) {
        liveActionOk = false;
        failures.push(...resultCheck.violations.map((v) => `liveAction: ${v}`));
      }
      liveActionSummary = `liveAction=${la.action ?? "unknown"}(${resultCheck.state ?? "unknown"},out=${resultCheck.redactedOutputLength}B)`;
    }
  }

  // 5. Browser UI on /health?tab=infrastructure
  let uiOk = true;
  if (obs.ui) {
    const ui = obs.ui;
    const uiErrs: string[] = [];
    if (!ui.consoleVisible) uiErrs.push(`missing ${V420_UI_TESTIDS.hostAdminConsole}`);
    for (const sectionId of HOST_ADMIN_SECTION_TESTIDS) {
      if (!ui.sectionsVisible[sectionId]) {
        uiErrs.push(`missing section ${sectionId}`);
      }
    }
    if (!ui.rootCaDownloadLinkPresent) {
      uiErrs.push("missing 1-click Root CA download link in host-admin-tls-section");
    }
    if (ui.liveShutdownButtonCount !== 0) {
      uiErrs.push(`found ${ui.liveShutdownButtonCount} forbidden live-shutdown button(s) (expected 0)`);
    }
    if (!Number.isInteger(ui.newPageErrors) || ui.newPageErrors !== 0) {
      uiErrs.push(`viewer-page errors=${ui.newPageErrors} (expected 0)`);
    }
    if (ui.newConsoleErrors !== undefined && (!Number.isInteger(ui.newConsoleErrors) || ui.newConsoleErrors !== 0)) {
      uiErrs.push(`viewer-console errors=${ui.newConsoleErrors} (expected 0)`);
    }
    if (uiErrs.length > 0) {
      uiOk = false;
      failures.push(...uiErrs.map((e) => `ui: ${e}`));
    }
  }

  const passed = rbacAndCsrfOk && statusPayloadOk && securityBoundariesOk && liveActionOk && uiOk;
  const summary =
    `unauth=${obs.unauthStatusCode}; missingCsrf=${obs.missingCsrfActionCode}; ` +
    `status=${obs.adminStatusCode}(actions=${statusValidation.supportedActionCount}/19,agentActive=${statusValidation.agentActive}); ` +
    `forbiddenProbes=${obs.forbiddenActionProbes.filter((p) => p.status === 400).length}/${obs.forbiddenActionProbes.length}; ` +
    `paramProbes=${obs.outOfBoundsParamProbes.filter((p) => p.status === 400).length}/${obs.outOfBoundsParamProbes.length}; ` +
    `${liveActionSummary}; ui=${obs.ui ? (uiOk ? "ok" : "failed") : "skipped"}`;

  return {
    passed,
    rbacAndCsrfOk,
    statusPayloadOk,
    securityBoundariesOk,
    liveActionOk,
    uiOk,
    statusValidation,
    failures,
    summary,
  };
}

export interface VisualRuleEditorUiObservation {
  editorVisible: boolean;
  renderedRuleCount: number;
  toggleSwitchCount: number;
  boundedNumericInputCount: number;
  minExpectedRules?: number;
  newPageErrors: number;
  newConsoleErrors?: number;
}

export interface VisualRuleEditorUiAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export function assessVisualRuleEditorUi(
  obs: VisualRuleEditorUiObservation,
): VisualRuleEditorUiAssessment {
  const failures: string[] = [];
  const minRules = obs.minExpectedRules ?? VISUAL_RULE_EDITOR_MIN_BUILTIN_RULES;
  if (!obs.editorVisible) {
    failures.push(`missing ${V420_UI_TESTIDS.diagnosticsVisualRuleEditor} on /extensions?tab=diagnostics`);
  }
  if (!isNonNegativeInteger(obs.renderedRuleCount) || obs.renderedRuleCount < minRules) {
    failures.push(`rendered ${obs.renderedRuleCount} rules (expected >= ${minRules})`);
  }
  if (!isNonNegativeInteger(obs.toggleSwitchCount) || obs.toggleSwitchCount < minRules) {
    failures.push(`rendered ${obs.toggleSwitchCount} rule toggle switches (expected >= ${minRules})`);
  }
  if (!isNonNegativeInteger(obs.boundedNumericInputCount) || obs.boundedNumericInputCount < 1) {
    failures.push(`rendered ${obs.boundedNumericInputCount} bounded numeric parameter inputs (expected >= 1)`);
  }
  if (!Number.isInteger(obs.newPageErrors) || obs.newPageErrors !== 0) {
    failures.push(`viewer-page errors=${obs.newPageErrors} (expected 0)`);
  }
  if (obs.newConsoleErrors !== undefined && (!Number.isInteger(obs.newConsoleErrors) || obs.newConsoleErrors !== 0)) {
    failures.push(`viewer-console errors=${obs.newConsoleErrors} (expected 0)`);
  }
  const passed = failures.length === 0;
  return {
    passed,
    failures,
    summary:
      `editor=${obs.editorVisible}; rules=${obs.renderedRuleCount}(min=${minRules}); ` +
      `toggles=${obs.toggleSwitchCount}; numericInputs=${obs.boundedNumericInputCount}; ` +
      `pageErrors=${obs.newPageErrors}${obs.newConsoleErrors !== undefined ? `,consoleErrors=${obs.newConsoleErrors}` : ""}`,
  };
}
