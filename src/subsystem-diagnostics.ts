/**
 * Pure validation oracles and contract helpers for OSCAR v4.1.0 Predictive
 * Subsystem Health ("Long-Term Status of Health") diagnostics, RBAC,
 * privacy-preserving fleet reliability export redaction, and zero interactive
 * DuckDB open checks.
 */

export const REQUIRED_DIAGNOSTIC_ADVISOR_IDS = [
  "rapiscan-rpm",
  "aspect-yantar",
  "mobile-spectroscopic",
  "camera-ocr",
  "host-ups",
  "generic-fallback",
] as const;

export const DIAGNOSTIC_DTC_CODES = [
  "DIAG-GAMMA-DIURNAL",
  "DIAG-GAMMA-DRIFT",
  "DIAG-GAMMA-ALIGNMENT",
  "DIAG-GAMMA-HV-SHORT",
  "DIAG-GAMMA-SUPPRESSION",
  "DIAG-GAMMA-HIGH-REPEAT",
  "DIAG-NEUTRON-CORONA",
  "DIAG-NEUTRON-DRIFT",
  "DIAG-RF-GAMMA-NEUTRON",
  "DIAG-WEATHER-RAINFALL",
  "DIAG-TAMPER-FLAP",
  "DIAG-POWER-LOSS-TAMPER",
  "DIAG-OCC-SPEED-ANOMALY",
  "DIAG-CAM-OPTICS-OCR",
  "DIAG-MOBILE-STAB-BATT",
  "DIAG-NET-CORRELATED-DROP",
  "DIAG-HOST-STORAGE-THERMAL",
  "DIAG-UPS-POWER-QUALITY",
  "DIAG-CONFIG-OR-REBOOT",
] as const;

export const VALID_BACKFILL_STATES = [
  "IDLE",
  "RUNNING",
  "PAUSED",
  "COMPLETED",
  "FAILED",
  "DISABLED",
] as const;

export type BackfillState = (typeof VALID_BACKFILL_STATES)[number];
export type BackfillControlAction = "start" | "pause" | "resume" | "rebuild";

export interface BackfillStatus {
  state: BackfillState;
  enabled: boolean;
  newestFirst: boolean;
  currentMonth: string | null;
  oldestArchiveMonth: string | null;
  newestArchiveMonth: string | null;
  monthsCompleted: number;
  monthsTotal: number;
  percentComplete: number;
  observationsScanned: number;
  rollupsWritten: number;
  startedAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  lastError: string | null;
}

export const DIAGNOSTICS_ENDPOINTS = {
  subsystems: "/sensorhub/oscar/diagnostics/subsystems",
  nationalSummary: "/sensorhub/oscar/diagnostics/national-summary",
  advisors: "/sensorhub/oscar/diagnostics/advisors",
  rules: "/sensorhub/oscar/diagnostics/rules",
  hostTrends: "/sensorhub/oscar/diagnostics/host/trends",
  laneTrends: (laneUidOrName: string): string =>
    `/sensorhub/oscar/diagnostics/lanes/${encodeURIComponent(laneUidOrName)}/trends`,
  serviceAnnotations: "/sensorhub/oscar/diagnostics/service-annotations",
  fleetExportPreview: "/sensorhub/oscar/diagnostics/fleet-export/preview",
  fleetExportDownload: "/sensorhub/oscar/diagnostics/fleet-export/download",
  backfill: "/sensorhub/oscar/diagnostics/backfill",
} as const;

/**
 * RFC 5737 / RFC 2606 synthetic privacy sentinels injected into a temporary
 * service annotation to prove the Voluntary Fleet Reliability Export redaction
 * gate never leaks IPs, hostnames, names, GPS, container IDs, or free text.
 */
export const SYNTHETIC_PRIVACY_SENTINELS = {
  ipv4: "198.51.100.77",
  hostname: "secret-port-node.example.test",
  technicianName: "Technician-Alex-Canary-9821",
  gpsPair: "35.9281,-84.3105",
  containerId: "MSKU9876540",
} as const;

export interface ContractValidationResult {
  valid: boolean;
  reason?: string;
}

export interface AdvisorsValidationResult extends ContractValidationResult {
  advisorIds: string[];
  missingRequired: string[];
}

export interface AssessmentRulesValidationResult extends ContractValidationResult {
  ruleIds: string[];
  builtInCount: number;
  pluginCount: number;
}

export interface FleetExportPrivacyValidationResult {
  passed: boolean;
  violations: string[];
  checklistSummary: string;
}

export interface InteractiveUiRequestRecord {
  method: string;
  url: string;
}

export interface DuckDbSafetyAssessment {
  passed: boolean;
  observed: string;
  suspiciousRequests: string[];
  logDuckDbOpenCount: number | null;
  counterDelta: number | null;
}

export interface SubsystemDiagnosticsRbacObservation {
  unauthGetSubsystemsStatus: number;
  unauthPostAnnotationStatus: number;
  unauthPostFleetExportStatus: number;
  unauthPostBackfillStatus?: number;
  adminPostAnnotationStatus: number;
  adminPostFleetExportStatus: number;
  adminPostBackfillStatus?: number;
  viewerChecksExecuted: boolean;
  viewerGetSubsystemsStatus?: number;
  viewerPostAnnotationStatus?: number;
  viewerPostFleetExportStatus?: number;
  viewerPostBackfillStatus?: number;
  operatorChecksExecuted: boolean;
  operatorPostAnnotationStatus?: number;
  operatorPostFleetExportStatus?: number;
  operatorPostBackfillStatus?: number;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isIsoTimestamp(value: unknown): boolean {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

function isYearMonthString(value: unknown): boolean {
  return typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isNonNegativeNumber(value) && Number.isInteger(value);
}

/** Extract a BackfillStatus record from either a direct response or a `{backfill: ...}` wrapper. */
export function extractBackfillStatus(payload: unknown): BackfillStatus | null {
  if (!isRecord(payload)) return null;
  const candidate = isRecord(payload.backfill) ? payload.backfill : payload;
  if (typeof candidate.state !== "string") return null;
  return candidate as unknown as BackfillStatus;
}

/** Validate Historical Rollup Backfill status payload from GET /subsystems or POST /backfill. */
export function validateBackfillStatus(payload: unknown): ContractValidationResult {
  if (!isRecord(payload)) return {valid: false, reason: "backfill status must be an object"};
  const status = isRecord(payload.backfill) ? payload.backfill : payload;

  if (!isNonEmptyString(status.state) || !(VALID_BACKFILL_STATES as readonly string[]).includes(status.state)) {
    return {valid: false, reason: `invalid backfill.state: ${String(status.state)}`};
  }
  if (typeof status.enabled !== "boolean") {
    return {valid: false, reason: "backfill.enabled must be a boolean"};
  }
  if (typeof status.newestFirst !== "boolean") {
    return {valid: false, reason: "backfill.newestFirst must be a boolean"};
  }
  if (!isNonNegativeInteger(status.monthsCompleted)) {
    return {valid: false, reason: `backfill.monthsCompleted must be a non-negative integer, got ${String(status.monthsCompleted)}`};
  }
  if (!isNonNegativeInteger(status.monthsTotal)) {
    return {valid: false, reason: `backfill.monthsTotal must be a non-negative integer, got ${String(status.monthsTotal)}`};
  }
  if (status.monthsTotal > 0 && status.monthsCompleted > status.monthsTotal) {
    return {
      valid: false,
      reason: `backfill.monthsCompleted (${status.monthsCompleted}) exceeds monthsTotal (${status.monthsTotal})`,
    };
  }
  if (!isNonNegativeNumber(status.percentComplete) || status.percentComplete > 100) {
    return {valid: false, reason: `backfill.percentComplete out of range [0, 100]: ${String(status.percentComplete)}`};
  }
  if (!isNonNegativeNumber(status.observationsScanned)) {
    return {valid: false, reason: "backfill.observationsScanned must be a non-negative number"};
  }
  if (!isNonNegativeNumber(status.rollupsWritten)) {
    return {valid: false, reason: "backfill.rollupsWritten must be a non-negative number"};
  }
  for (const monthField of ["currentMonth", "oldestArchiveMonth", "newestArchiveMonth"] as const) {
    const val = status[monthField];
    if (val !== null && val !== undefined && !isYearMonthString(val)) {
      return {valid: false, reason: `backfill.${monthField} must be null or YYYY-MM, got ${String(val)}`};
    }
  }
  for (const tsField of ["startedAt", "updatedAt", "completedAt"] as const) {
    const val = status[tsField];
    if (val !== null && val !== undefined && !isIsoTimestamp(val)) {
      return {valid: false, reason: `backfill.${tsField} must be null or ISO-8601 timestamp`};
    }
  }
  if (status.lastError !== null && status.lastError !== undefined && typeof status.lastError !== "string") {
    return {valid: false, reason: "backfill.lastError must be null or string"};
  }
  return {valid: true};
}

/** Return the expected /health UI data-testid rendered for a given backfill status (or null when hidden). */
export function expectedBackfillUiTestId(
  backfill: unknown,
): "subsystem-health-backfill-banner" | "subsystem-health-backfill-complete" | null {
  const status = extractBackfillStatus(backfill);
  if (!status) return null;
  if (status.state === "RUNNING" || status.state === "PAUSED" || status.state === "FAILED") {
    return "subsystem-health-backfill-banner";
  }
  if (status.state === "COMPLETED" && status.monthsTotal > 0) {
    return "subsystem-health-backfill-complete";
  }
  return null;
}

/**
 * Choose a non-destructive admin control action sequence for POST /sensorhub/oscar/diagnostics/backfill
 * that exercises control transitions without issuing a destructive `rebuild`.
 */
export function pickSafeBackfillControlSequence(initialState: BackfillState): BackfillControlAction[] {
  switch (initialState) {
    case "RUNNING":
      return ["pause", "resume"];
    case "PAUSED":
      return ["resume", "pause"];
    case "IDLE":
    case "FAILED":
    case "COMPLETED":
      return ["start"];
    case "DISABLED":
      return [];
  }
}

export function hasNoStoreCacheControl(
  headers: Readonly<Record<string, string | undefined>>,
): boolean {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "cache-control" && typeof value === "string") {
      return value.toLowerCase().includes("no-store");
    }
  }
  return false;
}

function validateIndicator(item: unknown, index: number): string | null {
  if (!isRecord(item)) return `indicators[${index}] must be an object`;
  if (!isNonEmptyString(item.dtcCode)) return `indicators[${index}].dtcCode missing`;
  if (!isNonEmptyString(item.domain)) return `indicators[${index}].domain missing`;
  if (!isNonEmptyString(item.severity)) return `indicators[${index}].severity missing`;
  if (!isNonEmptyString(item.targetUid)) return `indicators[${index}].targetUid missing`;
  if (!isNonEmptyString(item.observedText)) return `indicators[${index}].observedText missing`;
  if (!isNonEmptyString(item.operatorImpact)) return `indicators[${index}].operatorImpact missing`;
  if (!Array.isArray(item.possibleCauses)) return `indicators[${index}].possibleCauses must be an array`;
  if (!Array.isArray(item.recommendedChecks)) return `indicators[${index}].recommendedChecks must be an array`;
  return null;
}

function validateAdvisorEntry(item: unknown, index: number): {id: string | null; error: string | null} {
  if (!isRecord(item)) return {id: null, error: `advisors[${index}] must be an object`};
  if (!isNonEmptyString(item.advisorId)) return {id: null, error: `advisors[${index}].advisorId missing`};
  if (!isNonEmptyString(item.displayName)) return {id: null, error: `advisors[${index}].displayName missing`};
  if (!Array.isArray(item.supportedFamilies)) {
    return {id: null, error: `advisors[${index}].supportedFamilies must be an array`};
  }
  return {id: item.advisorId.trim(), error: null};
}

/** Validate GET /sensorhub/oscar/diagnostics/subsystems response against v4.1.0 schemaVersion 1. */
export function validateSubsystemsPayload(
  payload: unknown,
  options?: {requireBackfill?: boolean},
): ContractValidationResult {
  const requireBackfill = options?.requireBackfill ?? true;
  if (!isRecord(payload)) return {valid: false, reason: "subsystems payload is not an object"};
  if (payload.schemaVersion !== 1) {
    return {valid: false, reason: `expected schemaVersion=1, got ${String(payload.schemaVersion)}`};
  }
  if (!isIsoTimestamp(payload.generatedAt)) {
    return {valid: false, reason: "generatedAt must be a valid ISO-8601 timestamp"};
  }
  if (!isNonNegativeNumber(payload.windowDays) || payload.windowDays < 1 || payload.windowDays > 365) {
    return {valid: false, reason: `windowDays out of range: ${String(payload.windowDays)}`};
  }

  if (!isRecord(payload.exceptionStrip)) {
    return {valid: false, reason: "exceptionStrip must be an object"};
  }
  const strip = payload.exceptionStrip;
  for (const field of [
    "camerasDown",
    "rpmsOffline",
    "tampersActive",
    "activeMaintenanceCount",
    "criticalMaintenanceCount",
    "advisoryCount",
    "mobileWarningsCount",
    "hostWarningsCount",
  ] as const) {
    if (!isNonNegativeNumber(strip[field])) {
      return {valid: false, reason: `exceptionStrip.${field} must be a non-negative number`};
    }
  }
  if (!Array.isArray(strip.affectedSummary)) {
    return {valid: false, reason: "exceptionStrip.affectedSummary must be an array"};
  }

  if (!isRecord(payload.fleetMatrix) ||
      !Array.isArray(payload.fleetMatrix.days) ||
      !Array.isArray(payload.fleetMatrix.rows)) {
    return {valid: false, reason: "fleetMatrix must contain days[] and rows[]"};
  }
  if (!Array.isArray(payload.correlatedOutageGroups)) {
    return {valid: false, reason: "correlatedOutageGroups must be an array"};
  }
  if (!Array.isArray(payload.mobileUnits)) {
    return {valid: false, reason: "mobileUnits must be an array"};
  }
  if (!isRecord(payload.hostSnapshot) ||
      typeof payload.hostSnapshot.configured !== "boolean" ||
      typeof payload.hostSnapshot.available !== "boolean" ||
      typeof payload.hostSnapshot.stale !== "boolean") {
    return {valid: false, reason: "hostSnapshot must expose configured/available/stale booleans"};
  }
  if (!Array.isArray(payload.indicators)) {
    return {valid: false, reason: "indicators must be an array"};
  }
  for (let i = 0; i < payload.indicators.length; i++) {
    const err = validateIndicator(payload.indicators[i], i);
    if (err) return {valid: false, reason: err};
  }
  if (!Array.isArray(payload.serviceAnnotations)) {
    return {valid: false, reason: "serviceAnnotations must be an array"};
  }
  if (!Array.isArray(payload.advisors)) {
    return {valid: false, reason: "advisors must be an array"};
  }
  for (let i = 0; i < payload.advisors.length; i++) {
    const {error} = validateAdvisorEntry(payload.advisors[i], i);
    if (error) return {valid: false, reason: error};
  }
  if (payload.backfill !== undefined && payload.backfill !== null) {
    const backfillCheck = validateBackfillStatus(payload.backfill);
    if (!backfillCheck.valid) return backfillCheck;
  } else if (requireBackfill) {
    return {valid: false, reason: "backfill status missing from subsystems payload"};
  }
  return {valid: true};
}

/** Validate GET /sensorhub/oscar/diagnostics/national-summary response against v4.1.0 schemaVersion 1. */
export function validateNationalSummaryPayload(payload: unknown): ContractValidationResult {
  if (!isRecord(payload)) return {valid: false, reason: "national-summary payload is not an object"};
  if (payload.schemaVersion !== 1) {
    return {valid: false, reason: `expected schemaVersion=1, got ${String(payload.schemaVersion)}`};
  }
  if (!isIsoTimestamp(payload.generatedAt)) {
    return {valid: false, reason: "generatedAt must be a valid ISO-8601 timestamp"};
  }
  for (const field of [
    "activeMaintenanceCount",
    "criticalMaintenanceCount",
    "advisoryCount",
    "offlineSubsystemsCount",
    "camerasDown",
    "rpmsOffline",
    "tampersActive",
    "mobileWarningsCount",
    "hostWarningsCount",
  ] as const) {
    if (!isNonNegativeNumber(payload[field])) {
      return {valid: false, reason: `${field} must be a non-negative number`};
    }
  }
  if (!Array.isArray(payload.topDtcCodes) ||
      !payload.topDtcCodes.every((code) => isNonEmptyString(code))) {
    return {valid: false, reason: "topDtcCodes must be an array of non-empty strings"};
  }
  return {valid: true};
}

/** Validate GET /sensorhub/oscar/diagnostics/advisors and confirm all 6 built-in modular advisors exist. */
export function validateAdvisorsPayload(payload: unknown): AdvisorsValidationResult {
  let list: unknown;
  if (Array.isArray(payload)) {
    list = payload;
  } else if (isRecord(payload)) {
    if ("schemaVersion" in payload && payload.schemaVersion !== 1) {
      return {
        valid: false,
        reason: `expected schemaVersion=1, got ${String(payload.schemaVersion)}`,
        advisorIds: [],
        missingRequired: [...REQUIRED_DIAGNOSTIC_ADVISOR_IDS],
      };
    }
    list = payload.advisors;
  }

  if (!Array.isArray(list)) {
    return {
      valid: false,
      reason: "advisors payload must contain an advisors array",
      advisorIds: [],
      missingRequired: [...REQUIRED_DIAGNOSTIC_ADVISOR_IDS],
    };
  }

  const advisorIds: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const {id, error} = validateAdvisorEntry(list[i], i);
    if (error || !id) {
      return {
        valid: false,
        reason: error ?? `advisors[${i}] invalid`,
        advisorIds,
        missingRequired: [...REQUIRED_DIAGNOSTIC_ADVISOR_IDS],
      };
    }
    advisorIds.push(id);
  }

  const registered = new Set(advisorIds);
  const missingRequired = REQUIRED_DIAGNOSTIC_ADVISOR_IDS.filter((id) => !registered.has(id));
  if (missingRequired.length > 0) {
    return {
      valid: false,
      reason: `missing required modular advisor(s): ${missingRequired.join(", ")}`,
      advisorIds,
      missingRequired,
    };
  }
  return {valid: true, advisorIds, missingRequired: []};
}

/** Validate GET /sensorhub/oscar/diagnostics/rules introspection payload for the Layer 1 SPI. */
export function validateAssessmentRulesPayload(payload: unknown): AssessmentRulesValidationResult {
  if (!isRecord(payload)) {
    return {valid: false, reason: "rules payload must be an object", ruleIds: [], builtInCount: 0, pluginCount: 0};
  }
  if (!isIsoTimestamp(payload.generatedAt)) {
    return {valid: false, reason: "rules.generatedAt must be an ISO-8601 timestamp", ruleIds: [], builtInCount: 0, pluginCount: 0};
  }
  if (!Array.isArray(payload.rules) || payload.rules.length === 0) {
    return {valid: false, reason: "rules.rules must be a non-empty array", ruleIds: [], builtInCount: 0, pluginCount: 0};
  }
  const ruleIds: string[] = [];
  let builtInCount = 0;
  let pluginCount = 0;
  for (let i = 0; i < payload.rules.length; i++) {
    const r = payload.rules[i];
    if (!isRecord(r)) {
      return {valid: false, reason: `rules[${i}] must be an object`, ruleIds, builtInCount, pluginCount};
    }
    if (!isNonEmptyString(r.ruleId) || !isNonEmptyString(r.version) || !isNonEmptyString(r.displayName) || !isNonEmptyString(r.targetDtc)) {
      return {valid: false, reason: `rules[${i}] missing ruleId/version/displayName/targetDtc`, ruleIds, builtInCount, pluginCount};
    }
    if (typeof r.priority !== "number" || !Number.isFinite(r.priority)) {
      return {valid: false, reason: `rules[${i}].priority must be finite number`, ruleIds, builtInCount, pluginCount};
    }
    if (typeof r.builtIn !== "boolean" || typeof r.enabled !== "boolean") {
      return {valid: false, reason: `rules[${i}] builtIn/enabled must be booleans`, ruleIds, builtInCount, pluginCount};
    }
    if (!Array.isArray(r.supportedFamilies) || !Array.isArray(r.parameters)) {
      return {valid: false, reason: `rules[${i}] supportedFamilies/parameters must be arrays`, ruleIds, builtInCount, pluginCount};
    }
    ruleIds.push(r.ruleId);
    if (r.builtIn) builtInCount++;
    else pluginCount++;
  }
  if (builtInCount === 0) {
    return {valid: false, reason: "expected at least one built-in assessment rule", ruleIds, builtInCount, pluginCount};
  }
  return {valid: true, ruleIds, builtInCount, pluginCount};
}

/** Validate GET /sensorhub/oscar/diagnostics/host/trends response. */
export function validateHostTrendsPayload(payload: unknown): ContractValidationResult {
  if (!isRecord(payload)) return {valid: false, reason: "host/trends payload is not an object"};
  if (payload.schemaVersion !== 1) {
    return {valid: false, reason: `expected schemaVersion=1, got ${String(payload.schemaVersion)}`};
  }
  for (const field of [
    "smartWearSeries",
    "cpuThermalSeries",
    "upsPowerQualitySeries",
    "correlatedOutageBursts",
    "engineVitalSeries",
    "serviceAnnotations",
    "indicators",
  ] as const) {
    if (!Array.isArray(payload[field])) {
      return {valid: false, reason: `${field} must be an array`};
    }
  }
  return {valid: true};
}

/** Validate GET /sensorhub/oscar/diagnostics/lanes/{laneUid}/trends response. */
export function validateLaneTrendsPayload(
  payload: unknown,
  expectedLaneLabelOrUid?: string,
): ContractValidationResult {
  if (!isRecord(payload)) return {valid: false, reason: "lanes/{laneUid}/trends payload is not an object"};
  if (payload.schemaVersion !== 1) {
    return {valid: false, reason: `expected schemaVersion=1, got ${String(payload.schemaVersion)}`};
  }
  if (!isNonEmptyString(payload.laneUid) || !isNonEmptyString(payload.laneLabel)) {
    return {valid: false, reason: "laneUid and laneLabel must be non-empty strings"};
  }
  if (expectedLaneLabelOrUid) {
    const normalizedExpected = expectedLaneLabelOrUid.trim().toLowerCase();
    const matchesUid = payload.laneUid.trim().toLowerCase() === normalizedExpected;
    const matchesLabel = payload.laneLabel.trim().toLowerCase() === normalizedExpected;
    if (!matchesUid && !matchesLabel) {
      return {
        valid: false,
        reason: `lane mismatch: expected ${expectedLaneLabelOrUid}, got laneUid=${payload.laneUid} laneLabel=${payload.laneLabel}`,
      };
    }
  }
  if (!isNonNegativeNumber(payload.days) || payload.days < 1 || payload.days > 365) {
    return {valid: false, reason: `days out of range: ${String(payload.days)}`};
  }
  if (payload.peerMode !== "SITE_MEDIAN" && payload.peerMode !== "SELF_BASELINE") {
    return {valid: false, reason: `invalid peerMode: ${String(payload.peerMode)}`};
  }
  for (const field of [
    "laneSeries",
    "sitePeerRibbon",
    "faultBarcodeTicks",
    "serviceAnnotations",
    "indicators",
  ] as const) {
    if (!Array.isArray(payload[field])) {
      return {valid: false, reason: `${field} must be an array`};
    }
  }
  if (payload.diurnalMatrix !== null && payload.diurnalMatrix !== undefined) {
    if (!isRecord(payload.diurnalMatrix) ||
        !Array.isArray(payload.diurnalMatrix.dates) ||
        !Array.isArray(payload.diurnalMatrix.hoursUtc) ||
        !Array.isArray(payload.diurnalMatrix.deltaPctGrid)) {
      return {valid: false, reason: "diurnalMatrix must contain dates[], hoursUtc[], and deltaPctGrid[]"};
    }
  }
  return {valid: true};
}

/** Build a synthetic, sanitized adversarial service annotation payload to test privacy redaction. */
export function buildAdversarialPrivacyAnnotation(
  targetUid: string,
  targetLabel: string,
  runToken: string,
  serviceTimeUtc = new Date().toISOString(),
): {
  payload: {
    scopeType: "LANE";
    targetUid: string;
    targetLabel: string;
    serviceTimeUtc: string;
    category: "CALIBRATION";
    summary: string;
    linkedIndicatorIds: string[];
  };
  sentinels: string[];
} {
  const uniqueToken = `canary-${runToken.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "privacy"}`;
  const summary =
    `[REGRESSION-PRIVACY-CANARY ${uniqueToken}] ` +
    `${SYNTHETIC_PRIVACY_SENTINELS.technicianName} verified host ` +
    `${SYNTHETIC_PRIVACY_SENTINELS.hostname} (${SYNTHETIC_PRIVACY_SENTINELS.ipv4}) ` +
    `near ${SYNTHETIC_PRIVACY_SENTINELS.gpsPair} container ${SYNTHETIC_PRIVACY_SENTINELS.containerId}`;
  return {
    payload: {
      scopeType: "LANE",
      targetUid,
      targetLabel,
      serviceTimeUtc,
      category: "CALIBRATION",
      summary,
      linkedIndicatorIds: [],
    },
    sentinels: [
      uniqueToken,
      SYNTHETIC_PRIVACY_SENTINELS.ipv4,
      SYNTHETIC_PRIVACY_SENTINELS.hostname,
      SYNTHETIC_PRIVACY_SENTINELS.technicianName,
      SYNTHETIC_PRIVACY_SENTINELS.gpsPair,
      SYNTHETIC_PRIVACY_SENTINELS.containerId,
    ],
  };
}

const FORBIDDEN_EXPORT_KEYS = new Set([
  "latitude",
  "longitude",
  "gpslat",
  "gpslon",
  "vehicleid",
  "containerid",
  "licenseplate",
  "frameurl",
  "clippath",
  "hostname",
  "ipaddress",
  "sitename",
  "operatorfreetext",
  "acknote",
  "summary",
  "author",
]);

function scanForbiddenExportKeys(node: unknown, path: string, violations: string[]): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      scanForbiddenExportKeys(node[i], `${path}[${i}]`, violations);
    }
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_EXPORT_KEYS.has(key.toLowerCase())) {
      violations.push(`forbidden export key present: ${nextPath}`);
    }
    scanForbiddenExportKeys(value, nextPath, violations);
  }
}

/**
 * Validate POST /sensorhub/oscar/diagnostics/fleet-export/preview against the
 * v4.1.0 Voluntary Fleet Reliability Export Privacy Checklist and independently
 * scan exportPayload for any leaked IPs, hostnames, GPS, media IDs, or free text.
 */
export function validateFleetExportPreviewPayload(
  payload: unknown,
  forbiddenSentinels: readonly string[] = [],
): FleetExportPrivacyValidationResult {
  const violations: string[] = [];
  if (!isRecord(payload)) {
    return {
      passed: false,
      violations: ["fleet-export/preview response is not an object"],
      checklistSummary: "invalid-response",
    };
  }
  if (payload.schemaVersion !== 1) {
    violations.push(`expected top-level schemaVersion=1, got ${String(payload.schemaVersion)}`);
  }

  const checklist = isRecord(payload.privacyChecklist) ? payload.privacyChecklist : null;
  if (!checklist) {
    violations.push("privacyChecklist missing");
  } else {
    if (checklist.passed !== true) violations.push(`privacyChecklist.passed=${String(checklist.passed)}`);
    for (const countField of [
      "siteIdentityCount",
      "ipOrHostnameCount",
      "gpsCoordinateCount",
      "vehicleOrMediaCount",
      "operatorFreeTextCount",
    ] as const) {
      if (checklist[countField] !== 0) {
        violations.push(`privacyChecklist.${countField}=${String(checklist[countField])} (expected 0)`);
      }
    }
    if (!Array.isArray(checklist.violations) || checklist.violations.length !== 0) {
      violations.push(`privacyChecklist.violations non-empty: ${JSON.stringify(checklist.violations)}`);
    }
  }

  const exportPayload = isRecord(payload.exportPayload) ? payload.exportPayload : null;
  if (!exportPayload) {
    violations.push("exportPayload missing");
  } else {
    if (exportPayload.schemaVersion !== 1) {
      violations.push(`exportPayload.schemaVersion=${String(exportPayload.schemaVersion)} (expected 1)`);
    }
    if (exportPayload.exportType !== "OSCAR_VOLUNTARY_FLEET_RELIABILITY") {
      violations.push(`exportPayload.exportType=${String(exportPayload.exportType)}`);
    }
    const attestation = isRecord(exportPayload.privacyAttestation)
      ? exportPayload.privacyAttestation
      : null;
    if (!attestation) {
      violations.push("exportPayload.privacyAttestation missing");
    } else {
      if (attestation.allowlistSerialized !== true) violations.push("privacyAttestation.allowlistSerialized!==true");
      if (attestation.containsSiteIdentity !== false) violations.push("privacyAttestation.containsSiteIdentity!==false");
      if (attestation.containsLocationOrIp !== false) violations.push("privacyAttestation.containsLocationOrIp!==false");
      if (attestation.containsVehicleOrMediaData !== false) {
        violations.push("privacyAttestation.containsVehicleOrMediaData!==false");
      }
      if (attestation.containsOperatorFreeText !== false) {
        violations.push("privacyAttestation.containsOperatorFreeText!==false");
      }
    }

    scanForbiddenExportKeys(exportPayload, "exportPayload", violations);

    const serialized = JSON.stringify(exportPayload);
    const serializedLower = serialized.toLowerCase();
    for (const sentinel of forbiddenSentinels) {
      const needle = sentinel.trim();
      if (needle.length >= 4 && serializedLower.includes(needle.toLowerCase())) {
        violations.push(`adversarial sentinel leaked into exportPayload: ${needle}`);
      }
    }

    // Independent IPv4 literal check (strict dotted-quad 0..255)
    const ipv4Matches = serialized.match(
      /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
    );
    if (ipv4Matches && ipv4Matches.length > 0) {
      violations.push(`IPv4 address leaked into exportPayload: ${[...new Set(ipv4Matches)].join(",")}`);
    }

    // Independent private/internal hostname check
    const internalHostMatches = serialized.match(/\b[a-z0-9-]+\.(?:local|internal|lan|home\.arpa)\b/gi);
    if (internalHostMatches && internalHostMatches.length > 0) {
      violations.push(`internal hostname leaked into exportPayload: ${[...new Set(internalHostMatches)].join(",")}`);
    }
  }

  const checklistSummary = checklist
    ? `passed=${String(checklist.passed)} site=${String(checklist.siteIdentityCount)} ` +
      `ipHost=${String(checklist.ipOrHostnameCount)} gps=${String(checklist.gpsCoordinateCount)} ` +
      `vehicleMedia=${String(checklist.vehicleOrMediaCount)} freeText=${String(checklist.operatorFreeTextCount)}`
    : "missing";

  return {
    passed: violations.length === 0,
    violations,
    checklistSummary,
  };
}

/** Extract an explicit DuckDB session open counter if exposed in diagnostics telemetry payloads. */
export function extractDuckDbOpenCounter(payload: unknown): number | null {
  if (!isRecord(payload)) return null;
  for (const key of [
    "interactiveDuckDbOpens",
    "duckDbSessionOpens",
    "duckdbSessionOpens",
    "duckdbOpens",
    "duckDbOpens",
  ] as const) {
    const candidate = payload[key];
    if (isNonNegativeNumber(candidate)) return candidate;
  }
  if (isRecord(payload.metrics)) {
    const nested = extractDuckDbOpenCounter(payload.metrics);
    if (nested !== null) return nested;
  }
  if (Array.isArray(payload.engineVitalSeries) && payload.engineVitalSeries.length > 0) {
    const latest = payload.engineVitalSeries[payload.engineVitalSeries.length - 1];
    if (isRecord(latest)) {
      const nested = extractDuckDbOpenCounter(latest);
      if (nested !== null) return nested;
    }
  }
  return null;
}

/**
 * Verify that loading interactive UI routes (`/` and `/health`) never issues
 * historical cold-archive scans, report queries, or unbounded observation fetches
 * that would open interactive DuckDB sessions.
 */
export function assessInteractiveUiNetworkForDuckDbSafety(
  requests: readonly InteractiveUiRequestRecord[],
  expectedOrigin: string,
): {passed: boolean; suspiciousRequests: string[]} {
  const suspiciousRequests: string[] = [];
  let normalizedOrigin = "";
  try {
    normalizedOrigin = new URL(expectedOrigin).origin;
  } catch {
    normalizedOrigin = expectedOrigin;
  }

  for (const req of requests) {
    let parsed: URL;
    try {
      parsed = new URL(req.url);
    } catch {
      continue;
    }
    if (normalizedOrigin && parsed.origin !== normalizedOrigin) continue;
    const path = parsed.pathname;

    if (/\/archive\/(?:query|scan|export)/i.test(path) || /\/duckdb\b/i.test(path)) {
      suspiciousRequests.push(`${req.method} ${path}${parsed.search}`);
      continue;
    }

    if (/\/sensorhub\/api\/observations\/?$/i.test(path)) {
      const resultTime = (parsed.searchParams.get("resultTime") ?? "").trim();
      if (resultTime && resultTime.toLowerCase() !== "latest" && resultTime.includes("/")) {
        const [startRaw, endRaw] = resultTime.split("/");
        const startMs = startRaw && startRaw !== ".." ? Date.parse(startRaw) : NaN;
        const endMs = endRaw && endRaw !== ".." && endRaw.toLowerCase() !== "now"
          ? Date.parse(endRaw)
          : Date.now();
        // Interactive dashboard/health views must stay within the bounded hot PG
        // ring (never issuing multi-month cold Parquet/DuckDB range queries).
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs - startMs > 35 * 86_400_000) {
          suspiciousRequests.push(`${req.method} ${path}${parsed.search}`);
        }
      }
    }
  }

  return {
    passed: suspiciousRequests.length === 0,
    suspiciousRequests,
  };
}

/**
 * Count interactive DuckDB session open lines in backend container logs captured
 * strictly during `/` and `/health` loads, excluding background compaction/archival
 * workers if explicitly tagged.
 */
export function countDuckDbOpenLogLines(logText: string): number {
  let count = 0;
  for (const rawLine of logText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const isDuckDbOpen =
      /\bduckdb[a-z0-9_]*\b.*(?:open(?:ed|ing)?\s+(?:session|connection)|jdbc:duckdb|acquire(?:d)?\s+session|interactive\s+query)/i.test(line) ||
      /(?:opening|opened|acquired)\s+duckdb\s+(?:session|connection)/i.test(line) ||
      /\bjdbc:duckdb:/i.test(line);
    if (!isDuckDbOpen) continue;
    const isBackgroundArchival =
      /\b(?:archival|compaction|parquet-seal|background-export|retention-worker)\b/i.test(line);
    if (!isBackgroundArchival) count++;
  }
  return count;
}

/** Combine network, optional metric counter, and optional backend log checks for zero DuckDB opens. */
export function assessZeroInteractiveDuckDbOpens(input: {
  requests: readonly InteractiveUiRequestRecord[];
  expectedOrigin: string;
  counterBefore: number | null;
  counterAfter: number | null;
  logText?: string | null;
}): DuckDbSafetyAssessment {
  const network = assessInteractiveUiNetworkForDuckDbSafety(input.requests, input.expectedOrigin);
  const counterDelta = input.counterBefore !== null && input.counterAfter !== null
    ? input.counterAfter - input.counterBefore
    : null;
  const logDuckDbOpenCount = typeof input.logText === "string"
    ? countDuckDbOpenLogLines(input.logText)
    : null;
  const passed = network.passed &&
    (counterDelta === null || counterDelta === 0) &&
    (logDuckDbOpenCount === null || logDuckDbOpenCount === 0);
  const observed = [
    `requestsChecked=${input.requests.length}`,
    `suspiciousColdQueries=${network.suspiciousRequests.length}`,
    `counterDelta=${counterDelta === null ? "unexposed" : String(counterDelta)}`,
    `logDuckDbOpens=${logDuckDbOpenCount === null ? "ssh-not-configured" : String(logDuckDbOpenCount)}`,
  ].join("; ");
  return {
    passed,
    observed,
    suspiciousRequests: network.suspiciousRequests,
    logDuckDbOpenCount,
    counterDelta,
  };
}

export function isAuthRejectedStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 302;
}

export function isStrictAuthDeniedStatus(status: number): boolean {
  return status === 401 || status === 403;
}

/** Validate RBAC matrix across unauthenticated, viewer, operator, and admin callers. */
export function assessSubsystemDiagnosticsRbac(
  obs: SubsystemDiagnosticsRbacObservation,
): {passed: boolean; summary: string} {
  const unauthBackfillOk = obs.unauthPostBackfillStatus === undefined ||
    isAuthRejectedStatus(obs.unauthPostBackfillStatus);
  const unauthOk = isAuthRejectedStatus(obs.unauthGetSubsystemsStatus) &&
    isAuthRejectedStatus(obs.unauthPostAnnotationStatus) &&
    isAuthRejectedStatus(obs.unauthPostFleetExportStatus) &&
    unauthBackfillOk;

  const adminBackfillOk = obs.adminPostBackfillStatus === undefined ||
    obs.adminPostBackfillStatus === 200;
  const adminOk = (obs.adminPostAnnotationStatus === 200 || obs.adminPostAnnotationStatus === 201) &&
    obs.adminPostFleetExportStatus === 200 &&
    adminBackfillOk;

  const viewerBackfillOk = obs.viewerPostBackfillStatus === undefined ||
    isStrictAuthDeniedStatus(obs.viewerPostBackfillStatus);
  const viewerOk = !obs.viewerChecksExecuted || (
    obs.viewerGetSubsystemsStatus === 200 &&
    isStrictAuthDeniedStatus(obs.viewerPostAnnotationStatus ?? 0) &&
    isStrictAuthDeniedStatus(obs.viewerPostFleetExportStatus ?? 0) &&
    viewerBackfillOk
  );

  const operatorBackfillOk = obs.operatorPostBackfillStatus === undefined ||
    isStrictAuthDeniedStatus(obs.operatorPostBackfillStatus);
  const operatorOk = !obs.operatorChecksExecuted || (
    (obs.operatorPostAnnotationStatus === 200 || obs.operatorPostAnnotationStatus === 201) &&
    isStrictAuthDeniedStatus(obs.operatorPostFleetExportStatus ?? 0) &&
    operatorBackfillOk
  );

  const passed = unauthOk && adminOk && viewerOk && operatorOk;
  const summary = [
    `unauth(get=${obs.unauthGetSubsystemsStatus},ann=${obs.unauthPostAnnotationStatus},export=${obs.unauthPostFleetExportStatus}` +
      `${obs.unauthPostBackfillStatus !== undefined ? `,backfill=${obs.unauthPostBackfillStatus}` : ""})`,
    `admin(ann=${obs.adminPostAnnotationStatus},export=${obs.adminPostFleetExportStatus}` +
      `${obs.adminPostBackfillStatus !== undefined ? `,backfill=${obs.adminPostBackfillStatus}` : ""})`,
    obs.viewerChecksExecuted
      ? `viewer(get=${obs.viewerGetSubsystemsStatus},ann=${obs.viewerPostAnnotationStatus},export=${obs.viewerPostFleetExportStatus}` +
        `${obs.viewerPostBackfillStatus !== undefined ? `,backfill=${obs.viewerPostBackfillStatus}` : ""})`
      : "viewer=skipped(local-user-api-unavailable)",
    obs.operatorChecksExecuted
      ? `operator(ann=${obs.operatorPostAnnotationStatus},export=${obs.operatorPostFleetExportStatus}` +
        `${obs.operatorPostBackfillStatus !== undefined ? `,backfill=${obs.operatorPostBackfillStatus}` : ""})`
      : "operator=skipped",
  ].join("; ");
  return {passed, summary};
}
