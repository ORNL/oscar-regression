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

export const HEALTH_PAGE_TABS = ["live", "issues", "fleet", "infrastructure"] as const;
export type HealthPageTab = (typeof HEALTH_PAGE_TABS)[number];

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
  acknowledgeIndicator: (indicatorId: string): string =>
    `/sensorhub/oscar/diagnostics/subsystems/${encodeURIComponent(indicatorId)}/acknowledge`,
  acknowledgeBatch: "/sensorhub/oscar/diagnostics/subsystems/acknowledge-batch",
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
  unauthPostAcknowledgeBatchStatus?: number;
  adminPostAnnotationStatus: number;
  adminPostFleetExportStatus: number;
  adminPostBackfillStatus?: number;
  adminPostAcknowledgeBatchStatus?: number;
  viewerChecksExecuted: boolean;
  viewerGetSubsystemsStatus?: number;
  viewerPostAnnotationStatus?: number;
  viewerPostFleetExportStatus?: number;
  viewerPostBackfillStatus?: number;
  viewerPostAcknowledgeBatchStatus?: number;
  operatorChecksExecuted: boolean;
  operatorPostAnnotationStatus?: number;
  operatorPostFleetExportStatus?: number;
  operatorPostBackfillStatus?: number;
  operatorPostAcknowledgeBatchStatus?: number;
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
  if (strip.deferredMaintenanceCount !== undefined && !isNonNegativeNumber(strip.deferredMaintenanceCount)) {
    return {valid: false, reason: "exceptionStrip.deferredMaintenanceCount must be a non-negative number"};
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
  const unauthBatchOk = obs.unauthPostAcknowledgeBatchStatus === undefined ||
    isAuthRejectedStatus(obs.unauthPostAcknowledgeBatchStatus);
  const unauthOk = isAuthRejectedStatus(obs.unauthGetSubsystemsStatus) &&
    isAuthRejectedStatus(obs.unauthPostAnnotationStatus) &&
    isAuthRejectedStatus(obs.unauthPostFleetExportStatus) &&
    unauthBackfillOk &&
    unauthBatchOk;

  const adminBackfillOk = obs.adminPostBackfillStatus === undefined ||
    obs.adminPostBackfillStatus === 200;
  const adminBatchOk = obs.adminPostAcknowledgeBatchStatus === undefined ||
    obs.adminPostAcknowledgeBatchStatus === 200;
  const adminOk = (obs.adminPostAnnotationStatus === 200 || obs.adminPostAnnotationStatus === 201) &&
    obs.adminPostFleetExportStatus === 200 &&
    adminBackfillOk &&
    adminBatchOk;

  const viewerBackfillOk = obs.viewerPostBackfillStatus === undefined ||
    isStrictAuthDeniedStatus(obs.viewerPostBackfillStatus);
  const viewerBatchOk = obs.viewerPostAcknowledgeBatchStatus === undefined ||
    isStrictAuthDeniedStatus(obs.viewerPostAcknowledgeBatchStatus);
  const viewerOk = !obs.viewerChecksExecuted || (
    obs.viewerGetSubsystemsStatus === 200 &&
    isStrictAuthDeniedStatus(obs.viewerPostAnnotationStatus ?? 0) &&
    isStrictAuthDeniedStatus(obs.viewerPostFleetExportStatus ?? 0) &&
    viewerBackfillOk &&
    viewerBatchOk
  );

  const operatorBackfillOk = obs.operatorPostBackfillStatus === undefined ||
    isStrictAuthDeniedStatus(obs.operatorPostBackfillStatus);
  const operatorBatchOk = obs.operatorPostAcknowledgeBatchStatus === undefined ||
    obs.operatorPostAcknowledgeBatchStatus === 200;
  const operatorOk = !obs.operatorChecksExecuted || (
    (obs.operatorPostAnnotationStatus === 200 || obs.operatorPostAnnotationStatus === 201) &&
    isStrictAuthDeniedStatus(obs.operatorPostFleetExportStatus ?? 0) &&
    operatorBackfillOk &&
    operatorBatchOk
  );

  const passed = unauthOk && adminOk && viewerOk && operatorOk;
  const summary = [
    `unauth(get=${obs.unauthGetSubsystemsStatus},ann=${obs.unauthPostAnnotationStatus},export=${obs.unauthPostFleetExportStatus}` +
      `${obs.unauthPostBackfillStatus !== undefined ? `,backfill=${obs.unauthPostBackfillStatus}` : ""}` +
      `${obs.unauthPostAcknowledgeBatchStatus !== undefined ? `,batch=${obs.unauthPostAcknowledgeBatchStatus}` : ""})`,
    `admin(ann=${obs.adminPostAnnotationStatus},export=${obs.adminPostFleetExportStatus}` +
      `${obs.adminPostBackfillStatus !== undefined ? `,backfill=${obs.adminPostBackfillStatus}` : ""}` +
      `${obs.adminPostAcknowledgeBatchStatus !== undefined ? `,batch=${obs.adminPostAcknowledgeBatchStatus}` : ""})`,
    obs.viewerChecksExecuted
      ? `viewer(get=${obs.viewerGetSubsystemsStatus},ann=${obs.viewerPostAnnotationStatus},export=${obs.viewerPostFleetExportStatus}` +
        `${obs.viewerPostBackfillStatus !== undefined ? `,backfill=${obs.viewerPostBackfillStatus}` : ""}` +
        `${obs.viewerPostAcknowledgeBatchStatus !== undefined ? `,batch=${obs.viewerPostAcknowledgeBatchStatus}` : ""})`
      : "viewer=skipped(local-user-api-unavailable)",
    obs.operatorChecksExecuted
      ? `operator(ann=${obs.operatorPostAnnotationStatus},export=${obs.operatorPostFleetExportStatus}` +
        `${obs.operatorPostBackfillStatus !== undefined ? `,backfill=${obs.operatorPostBackfillStatus}` : ""}` +
        `${obs.operatorPostAcknowledgeBatchStatus !== undefined ? `,batch=${obs.operatorPostAcknowledgeBatchStatus}` : ""})`
      : "operator=skipped",
  ].join("; ");
  return {passed, summary};
}

/**
 * Verify a Dashboard CollapsedLaneExceptionStrip link targets `/health?tab=issues`
 * (allowing Next.js trailingSlash `/health/?tab=issues` and optional `?view=...`).
 */
export function isHealthIssuesDeepLink(
  href: string | null | undefined,
  expectedViewKey?: string | null,
): boolean {
  if (!isNonEmptyString(href)) return false;
  const trimmed = href.trim();
  if (!trimmed.startsWith("/")) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://portal.example.test");
  } catch {
    return false;
  }
  if (parsed.origin !== "https://portal.example.test") return false;
  const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath !== "/health") return false;
  if (parsed.searchParams.get("tab") !== "issues") return false;
  if (expectedViewKey && expectedViewKey.trim().length > 0) {
    return parsed.searchParams.get("view") === expectedViewKey.trim();
  }
  return true;
}

export interface DiagnosticIndicatorSummary {
  indicatorId: string;
  dtcCode: string;
  severity: string;
  state: string;
  resolvedAt: string | null;
}

export interface ExceptionStripCounts {
  activeMaintenanceCount: number;
  deferredMaintenanceCount: number | null;
  criticalMaintenanceCount: number | null;
  advisoryCount: number | null;
}

export interface JsonHttpObservation {
  status: number;
  noStore: boolean;
  body: unknown;
}

export interface IndicatorLifecycleObservation {
  original: DiagnosticIndicatorSummary;
  beforeStrip: ExceptionStripCounts;
  deferPost: JsonHttpObservation;
  afterDeferDefault: JsonHttpObservation;
  resolvePost: JsonHttpObservation;
  afterResolveDefault: JsonHttpObservation;
  afterResolveIncluded: JsonHttpObservation;
  reopenPost: JsonHttpObservation | null;
  afterReopenDefault: JsonHttpObservation | null;
}

export interface IndicatorLifecycleAssessment {
  passed: boolean;
  deferOk: boolean;
  resolveOk: boolean;
  reopenOk: boolean;
  summary: string;
  failures: string[];
}

function parseIndicatorSummary(candidate: unknown): DiagnosticIndicatorSummary | null {
  if (!isRecord(candidate)) return null;
  if (!isNonEmptyString(candidate.indicatorId)) return null;
  if (!isNonEmptyString(candidate.state)) return null;
  const severity = isNonEmptyString(candidate.severity) ? candidate.severity.trim().toUpperCase() : "UNKNOWN";
  const dtcCode = isNonEmptyString(candidate.dtcCode) ? candidate.dtcCode.trim() : "";
  const resolvedAt = typeof candidate.resolvedAt === "string" ? candidate.resolvedAt : null;
  return {
    indicatorId: candidate.indicatorId.trim(),
    dtcCode,
    severity,
    state: candidate.state.trim().toUpperCase(),
    resolvedAt,
  };
}

/** Extract exceptionStrip maintenance/deferred counts from GET /subsystems. */
export function extractExceptionStripCounts(payload: unknown): ExceptionStripCounts | null {
  if (!isRecord(payload) || !isRecord(payload.exceptionStrip)) return null;
  const strip = payload.exceptionStrip;
  if (!isNonNegativeNumber(strip.activeMaintenanceCount)) return null;
  return {
    activeMaintenanceCount: strip.activeMaintenanceCount,
    deferredMaintenanceCount: isNonNegativeNumber(strip.deferredMaintenanceCount)
      ? strip.deferredMaintenanceCount
      : null,
    criticalMaintenanceCount: isNonNegativeNumber(strip.criticalMaintenanceCount)
      ? strip.criticalMaintenanceCount
      : null,
    advisoryCount: isNonNegativeNumber(strip.advisoryCount)
      ? strip.advisoryCount
      : null,
  };
}

/** Locate an indicator by indicatorId in a GET /subsystems response payload. */
export function findIndicatorById(payload: unknown, indicatorId: string): DiagnosticIndicatorSummary | null {
  if (!isRecord(payload) || !Array.isArray(payload.indicators)) return null;
  const needle = indicatorId.trim();
  for (const item of payload.indicators) {
    const parsed = parseIndicatorSummary(item);
    if (parsed && parsed.indicatorId === needle) return parsed;
  }
  return null;
}

/** Extract the updated indicator from a POST /subsystems/{id}/acknowledge response. */
export function extractAcknowledgedIndicator(payload: unknown): DiagnosticIndicatorSummary | null {
  if (!isRecord(payload)) return null;
  const candidate = isRecord(payload.indicator) ? payload.indicator : payload;
  return parseIndicatorSummary(candidate);
}

/**
 * Pick an ACTIVE indicator from GET /subsystems for the non-destructive
 * DEFER_FOR_MAINTENANCE -> RESOLVE -> REOPEN lifecycle check. Prefers CRITICAL
 * or MAINTENANCE indicators so exceptionStrip.activeMaintenanceCount decrement
 * is verified when present. Returns null on a spotless nominal site.
 */
export function pickActiveIndicatorForLifecycleTest(
  payload: unknown,
): {indicator: DiagnosticIndicatorSummary; exceptionStrip: ExceptionStripCounts} | null {
  if (!isRecord(payload) || !Array.isArray(payload.indicators)) return null;
  const exceptionStrip = extractExceptionStripCounts(payload);
  if (!exceptionStrip) return null;
  const activeIndicators: DiagnosticIndicatorSummary[] = [];
  for (const item of payload.indicators) {
    const parsed = parseIndicatorSummary(item);
    if (parsed && parsed.state === "ACTIVE") {
      activeIndicators.push(parsed);
    }
  }
  if (activeIndicators.length === 0) return null;
  const preferred = activeIndicators.find(
    (ind) => ind.severity === "CRITICAL" || ind.severity === "MAINTENANCE",
  );
  return {
    indicator: preferred ?? activeIndicators[0]!,
    exceptionStrip,
  };
}

/**
 * Assess the complete DEFER_FOR_MAINTENANCE -> RESOLVE -> REOPEN lifecycle
 * transitions and exceptionStrip counts for an ACTIVE diagnostic indicator.
 */
export function assessIndicatorLifecycleTransitions(
  obs: IndicatorLifecycleObservation,
): IndicatorLifecycleAssessment {
  const failures: string[] = [];
  const id = obs.original.indicatorId;
  const wasMaintenanceOrCritical =
    obs.original.severity === "CRITICAL" || obs.original.severity === "MAINTENANCE";

  // 1. DEFER_FOR_MAINTENANCE
  const deferRespInd = extractAcknowledgedIndicator(obs.deferPost.body);
  const afterDeferInd = findIndicatorById(obs.afterDeferDefault.body, id);
  const afterDeferStrip = extractExceptionStripCounts(obs.afterDeferDefault.body);

  if (obs.deferPost.status !== 200) failures.push(`defer POST status=${obs.deferPost.status}`);
  if (!obs.deferPost.noStore) failures.push("defer POST missing Cache-Control: no-store");
  if (deferRespInd?.state !== "DEFERRED_MAINTENANCE") {
    failures.push(`defer response state=${deferRespInd?.state ?? "missing"}`);
  }
  if (obs.afterDeferDefault.status !== 200) {
    failures.push(`afterDefer GET status=${obs.afterDeferDefault.status}`);
  }
  if (afterDeferInd?.state !== "DEFERRED_MAINTENANCE") {
    failures.push(`afterDefer default GET state=${afterDeferInd?.state ?? "hidden"}`);
  }
  if (afterDeferStrip === null || afterDeferStrip.deferredMaintenanceCount === null || afterDeferStrip.deferredMaintenanceCount < 1) {
    failures.push(`afterDefer deferredMaintenanceCount=${String(afterDeferStrip?.deferredMaintenanceCount ?? "missing")}`);
  }
  if (wasMaintenanceOrCritical) {
    // Verify activeMaintenanceCount matches the exact count of ACTIVE CRITICAL/MAINTENANCE
    // indicators in the afterDefer snapshot (tolerating an unrelated live indicator arriving
    // during evaluateNow() while still failing if the deferred indicator was double-counted).
    const afterDeferIndicators = isRecord(obs.afterDeferDefault.body) &&
        Array.isArray(obs.afterDeferDefault.body.indicators)
      ? obs.afterDeferDefault.body.indicators
      : null;
    const expectedActive = afterDeferIndicators !== null
      ? afterDeferIndicators.filter((item) => {
          const parsed = parseIndicatorSummary(item);
          return parsed !== null &&
            parsed.state === "ACTIVE" &&
            (parsed.severity === "CRITICAL" || parsed.severity === "MAINTENANCE");
        }).length
      : Math.max(0, obs.beforeStrip.activeMaintenanceCount - 1);
    if (afterDeferStrip === null || afterDeferStrip.activeMaintenanceCount !== expectedActive) {
      failures.push(
        `afterDefer activeMaintenanceCount=${String(afterDeferStrip?.activeMaintenanceCount ?? "missing")} (expected ${expectedActive})`,
      );
    }
  }
  const deferOk = failures.length === 0;

  // 2. RESOLVE
  const resolveStartErrors = failures.length;
  const resolveRespInd = extractAcknowledgedIndicator(obs.resolvePost.body);
  const afterResolveDefaultInd = findIndicatorById(obs.afterResolveDefault.body, id);
  const afterResolveIncludedInd = findIndicatorById(obs.afterResolveIncluded.body, id);

  if (obs.resolvePost.status !== 200) failures.push(`resolve POST status=${obs.resolvePost.status}`);
  if (!obs.resolvePost.noStore) failures.push("resolve POST missing Cache-Control: no-store");
  if (resolveRespInd?.state !== "RESOLVED") {
    failures.push(`resolve response state=${resolveRespInd?.state ?? "missing"}`);
  }
  if (!isIsoTimestamp(resolveRespInd?.resolvedAt)) {
    failures.push(`resolve response resolvedAt=${String(resolveRespInd?.resolvedAt ?? null)}`);
  }
  if (obs.afterResolveDefault.status !== 200) {
    failures.push(`afterResolve default GET status=${obs.afterResolveDefault.status}`);
  }
  if (afterResolveDefaultInd !== null) {
    failures.push(`afterResolve default GET still exposed indicator (state=${afterResolveDefaultInd.state})`);
  }
  if (obs.afterResolveIncluded.status !== 200) {
    failures.push(`afterResolve includeDismissed GET status=${obs.afterResolveIncluded.status}`);
  }
  if (afterResolveIncludedInd?.state !== "RESOLVED") {
    failures.push(`afterResolve includeDismissed state=${afterResolveIncludedInd?.state ?? "missing"}`);
  }
  if (!isIsoTimestamp(afterResolveIncludedInd?.resolvedAt)) {
    failures.push(`afterResolve includeDismissed resolvedAt=${String(afterResolveIncludedInd?.resolvedAt ?? null)}`);
  }
  const resolveOk = failures.length === resolveStartErrors;

  // 3. REOPEN (restore)
  const reopenStartErrors = failures.length;
  const reopenRespInd = obs.reopenPost ? extractAcknowledgedIndicator(obs.reopenPost.body) : null;
  const afterReopenInd = obs.afterReopenDefault ? findIndicatorById(obs.afterReopenDefault.body, id) : null;

  if (!obs.reopenPost || obs.reopenPost.status !== 200) {
    failures.push(`reopen POST status=${String(obs.reopenPost?.status ?? "failed")}`);
  }
  if (obs.reopenPost && !obs.reopenPost.noStore) {
    failures.push("reopen POST missing Cache-Control: no-store");
  }
  if (reopenRespInd?.state !== "ACTIVE") {
    failures.push(`reopen response state=${reopenRespInd?.state ?? "missing"}`);
  }
  if ((reopenRespInd?.resolvedAt ?? null) !== null) {
    failures.push(`reopen response resolvedAt=${String(reopenRespInd?.resolvedAt)} (expected null)`);
  }
  if (!obs.afterReopenDefault || obs.afterReopenDefault.status !== 200) {
    failures.push(`afterReopen GET status=${String(obs.afterReopenDefault?.status ?? "failed")}`);
  }
  if (afterReopenInd?.state !== "ACTIVE") {
    failures.push(`afterReopen default GET state=${afterReopenInd?.state ?? "missing"}`);
  }
  const reopenOk = failures.length === reopenStartErrors;

  const summary = [
    `indicator=${id}(${obs.original.dtcCode || "dtc"},${obs.original.severity})`,
    `defer=${deferOk}(state=${afterDeferInd?.state ?? "hidden"},activeMaint=${obs.beforeStrip.activeMaintenanceCount}->${String(afterDeferStrip?.activeMaintenanceCount ?? "?")},deferred=${String(obs.beforeStrip.deferredMaintenanceCount ?? "null")}->${String(afterDeferStrip?.deferredMaintenanceCount ?? "?")})`,
    `resolve=${resolveOk}(state=${resolveRespInd?.state ?? "?"},resolvedAt=${resolveRespInd?.resolvedAt ? "set" : "null"},defaultHidden=${afterResolveDefaultInd === null},includedState=${afterResolveIncludedInd?.state ?? "missing"})`,
    `reopen=${reopenOk}(state=${afterReopenInd?.state ?? "missing"})`,
  ].join("; ");

  return {
    passed: failures.length === 0,
    deferOk,
    resolveOk,
    reopenOk,
    summary,
    failures,
  };
}

// ============================================================================
// 1. Bulk Multi-Select Maintenance Issue Triage (#97/#84)
// ============================================================================

export interface BatchAcknowledgeExpectation {
  requestedCount: number;
  expectedUpdatedIds: readonly string[];
  expectedNotFoundIds: readonly string[];
  expectedState?: string;
}

export interface BulkAcknowledgeRoundTripObservation {
  pickedIds: readonly string[];
  syntheticNotFoundId: string;
  deferPost: JsonHttpObservation;
  afterDeferDefault: JsonHttpObservation | null;
  reopenPost: JsonHttpObservation | null;
  afterReopenDefault: JsonHttpObservation | null;
}

export interface BulkAcknowledgeRoundTripAssessment {
  passed: boolean;
  deferOk: boolean;
  reopenOk: boolean;
  nominalMode: boolean;
  summary: string;
  failures: string[];
}

/**
 * Pick up to `maxCount` (default 2) distinct ACTIVE indicators from GET /subsystems
 * for the non-destructive bulk DEFER_FOR_MAINTENANCE -> REOPEN check. Prefers
 * CRITICAL/MAINTENANCE indicators first, returning [] on a nominal site.
 */
export function pickActiveIndicatorsForBulkTest(
  payload: unknown,
  maxCount = 2,
): DiagnosticIndicatorSummary[] {
  if (!isRecord(payload) || !Array.isArray(payload.indicators) || maxCount <= 0) return [];
  const prioritized: DiagnosticIndicatorSummary[] = [];
  const advisory: DiagnosticIndicatorSummary[] = [];
  const seen = new Set<string>();
  for (const item of payload.indicators) {
    const parsed = parseIndicatorSummary(item);
    if (!parsed || parsed.state !== "ACTIVE" || seen.has(parsed.indicatorId)) continue;
    seen.add(parsed.indicatorId);
    if (parsed.severity === "CRITICAL" || parsed.severity === "MAINTENANCE") {
      prioritized.push(parsed);
    } else {
      advisory.push(parsed);
    }
  }
  return [...prioritized, ...advisory].slice(0, maxCount);
}

/** Validate POST /sensorhub/oscar/diagnostics/subsystems/acknowledge-batch JSON response. */
export function validateAcknowledgeBatchPayload(
  payload: unknown,
  expected: BatchAcknowledgeExpectation,
): ContractValidationResult {
  if (!isRecord(payload)) return {valid: false, reason: "acknowledge-batch payload must be an object"};
  if (payload.requestedCount !== expected.requestedCount) {
    return {
      valid: false,
      reason: `requestedCount=${String(payload.requestedCount)} (expected ${expected.requestedCount})`,
    };
  }
  if (payload.updatedCount !== expected.expectedUpdatedIds.length) {
    return {
      valid: false,
      reason: `updatedCount=${String(payload.updatedCount)} (expected ${expected.expectedUpdatedIds.length})`,
    };
  }
  if (payload.notFoundCount !== expected.expectedNotFoundIds.length) {
    return {
      valid: false,
      reason: `notFoundCount=${String(payload.notFoundCount)} (expected ${expected.expectedNotFoundIds.length})`,
    };
  }
  if (!Array.isArray(payload.indicators)) {
    return {valid: false, reason: "indicators must be an array"};
  }
  if (payload.indicators.length !== expected.expectedUpdatedIds.length) {
    return {
      valid: false,
      reason: `indicators.length=${payload.indicators.length} (expected ${expected.expectedUpdatedIds.length})`,
    };
  }
  const returnedById = new Map<string, DiagnosticIndicatorSummary>();
  for (const item of payload.indicators) {
    const parsed = parseIndicatorSummary(item);
    if (!parsed) return {valid: false, reason: "acknowledge-batch returned malformed indicator entry"};
    returnedById.set(parsed.indicatorId, parsed);
  }
  for (const id of expected.expectedUpdatedIds) {
    const ind = returnedById.get(id);
    if (!ind) return {valid: false, reason: `updated indicator ${id} missing from batch response`};
    if (expected.expectedState && ind.state !== expected.expectedState) {
      return {
        valid: false,
        reason: `indicator ${id} state=${ind.state} (expected ${expected.expectedState})`,
      };
    }
  }
  if (!Array.isArray(payload.notFoundIds)) {
    return {valid: false, reason: "notFoundIds must be an array"};
  }
  const notFoundSet = new Set(payload.notFoundIds.filter((v): v is string => typeof v === "string"));
  for (const missingId of expected.expectedNotFoundIds) {
    if (!notFoundSet.has(missingId)) {
      return {valid: false, reason: `notFoundIds missing expected synthetic ID ${missingId}`};
    }
  }
  if (payload.notFoundIds.length !== expected.expectedNotFoundIds.length) {
    return {
      valid: false,
      reason: `notFoundIds.length=${payload.notFoundIds.length} (expected ${expected.expectedNotFoundIds.length})`,
    };
  }
  if (!Array.isArray(payload.serviceAnnotations)) {
    return {valid: false, reason: "serviceAnnotations must be an array"};
  }
  return {valid: true};
}

/**
 * Assess the complete non-destructive bulk POST /subsystems/acknowledge-batch
 * DEFER_FOR_MAINTENANCE -> REOPEN round-trip (or nominal 0-indicator contract check).
 */
export function assessBulkAcknowledgeRoundTrip(
  obs: BulkAcknowledgeRoundTripObservation,
): BulkAcknowledgeRoundTripAssessment {
  const failures: string[] = [];
  const nominalMode = obs.pickedIds.length === 0;

  if (obs.deferPost.status !== 200) {
    failures.push(`bulk defer POST status=${obs.deferPost.status}`);
  }
  if (!obs.deferPost.noStore) {
    failures.push("bulk defer POST missing Cache-Control: no-store");
  }
  const deferContract = validateAcknowledgeBatchPayload(obs.deferPost.body, {
    requestedCount: obs.pickedIds.length + 1,
    expectedUpdatedIds: obs.pickedIds,
    expectedNotFoundIds: [obs.syntheticNotFoundId],
    expectedState: "DEFERRED_MAINTENANCE",
  });
  if (!deferContract.valid) {
    failures.push(`bulk defer payload invalid: ${deferContract.reason ?? "unknown"}`);
  }

  if (!nominalMode) {
    if (!obs.afterDeferDefault || obs.afterDeferDefault.status !== 200) {
      failures.push(`afterBulkDefer GET status=${String(obs.afterDeferDefault?.status ?? "missing")}`);
    } else {
      for (const id of obs.pickedIds) {
        const ind = findIndicatorById(obs.afterDeferDefault.body, id);
        if (ind?.state !== "DEFERRED_MAINTENANCE") {
          failures.push(`afterBulkDefer indicator ${id} state=${ind?.state ?? "missing"}`);
        }
      }
    }
  }
  const deferOk = failures.length === 0;

  const reopenStartErrors = failures.length;
  if (!nominalMode) {
    if (!obs.reopenPost || obs.reopenPost.status !== 200) {
      failures.push(`bulk reopen POST status=${String(obs.reopenPost?.status ?? "failed")}`);
    }
    if (obs.reopenPost && !obs.reopenPost.noStore) {
      failures.push("bulk reopen POST missing Cache-Control: no-store");
    }
    const reopenContract = obs.reopenPost
      ? validateAcknowledgeBatchPayload(obs.reopenPost.body, {
          requestedCount: obs.pickedIds.length,
          expectedUpdatedIds: obs.pickedIds,
          expectedNotFoundIds: [],
          expectedState: "ACTIVE",
        })
      : {valid: false, reason: "reopen response missing"};
    if (!reopenContract.valid) {
      failures.push(`bulk reopen payload invalid: ${reopenContract.reason ?? "unknown"}`);
    }
    if (!obs.afterReopenDefault || obs.afterReopenDefault.status !== 200) {
      failures.push(`afterBulkReopen GET status=${String(obs.afterReopenDefault?.status ?? "failed")}`);
    } else {
      for (const id of obs.pickedIds) {
        const ind = findIndicatorById(obs.afterReopenDefault.body, id);
        if (ind?.state !== "ACTIVE") {
          failures.push(`afterBulkReopen indicator ${id} state=${ind?.state ?? "missing"}`);
        }
      }
    }
  }
  const reopenOk = failures.length === reopenStartErrors;

  const summary = nominalMode
    ? `nominal(0 active); notFound=${obs.syntheticNotFoundId}; defer=${deferOk}(status=${obs.deferPost.status},noStore=${obs.deferPost.noStore})`
    : `picked=${obs.pickedIds.length}; notFound=${obs.syntheticNotFoundId}; defer=${deferOk}(status=${obs.deferPost.status},noStore=${obs.deferPost.noStore}); reopen=${reopenOk}(status=${String(obs.reopenPost?.status ?? "failed")},noStore=${String(obs.reopenPost?.noStore ?? false)})`;

  return {
    passed: failures.length === 0,
    deferOk,
    reopenOk,
    nominalMode,
    summary,
    failures,
  };
}

// ============================================================================
// 2. Universal 4-Language Diagnostics Localization & Structured `metrics` (#98/#85)
// ============================================================================

export const UNTRANSLATED_ACK_ENUM_LITERALS = [
  "DEFER_FOR_MAINTENANCE",
  "DISMISS_AT_BASELINE",
  "SNOOZE_24H",
  "SNOOZE_7D",
  "SNOOZE_30D",
  "REOPEN",
] as const;

export const GREEK_LETTER_PATTERN = /[\u0370-\u03FF]/;

export interface IndicatorMetricsValidationResult extends ContractValidationResult {
  checkedCount: number;
  violations: string[];
}

/**
 * Validate that every built-in indicator (`dtcCode.startsWith("DIAG-")`) in a
 * GET /subsystems payload carries a structured `metrics` plain object.
 */
export function validateIndicatorMetricsContract(payload: unknown): IndicatorMetricsValidationResult {
  if (!isRecord(payload) || !Array.isArray(payload.indicators)) {
    return {
      valid: false,
      checkedCount: 0,
      violations: ["subsystems payload missing indicators array"],
      reason: "subsystems payload missing indicators array",
    };
  }
  let checkedCount = 0;
  const violations: string[] = [];
  for (let i = 0; i < payload.indicators.length; i++) {
    const item = payload.indicators[i];
    if (!isRecord(item)) continue;
    const dtcCode = typeof item.dtcCode === "string" ? item.dtcCode.trim() : "";
    if (!dtcCode.startsWith("DIAG-")) continue;
    checkedCount++;
    if (!isRecord(item.metrics)) {
      violations.push(`indicators[${i}] (${dtcCode}) missing plain-object metrics (got ${item.metrics === null ? "null" : Array.isArray(item.metrics) ? "array" : typeof item.metrics})`);
    }
  }
  return {
    valid: violations.length === 0,
    checkedCount,
    violations,
    ...(violations.length > 0 ? {reason: violations[0]} : {}),
  };
}

/** Return true if a rendered card headline/title is just a bare untranslated DIAG-* code. */
export function isBareDtcCodeText(text: string): boolean {
  const cleaned = text.trim().replace(/^[·•\-–—:\s]+/, "").trim();
  return /^DIAG-[A-Z0-9-]+$/i.test(cleaned);
}

/** Find any leaked untranslated diagnostics acknowledgement enum literals in visible UI text. */
export function findUntranslatedAckEnumLiterals(text: string): string[] {
  const found: string[] = [];
  for (const literal of UNTRANSLATED_ACK_ENUM_LITERALS) {
    if (new RegExp(`\\b${literal}\\b`).test(text)) {
      found.push(literal);
    }
  }
  return found;
}

export interface DiagnosticsCardUiSample {
  testId: string;
  headlineText: string;
  visibleText: string;
}

export interface DiagnosticsGreekLocalizationObservation {
  tabHeaderText: string;
  consoleText: string;
  cards: readonly DiagnosticsCardUiSample[];
  restoredEnglishOk?: boolean;
}

export interface DiagnosticsGreekLocalizationAssessment {
  passed: boolean;
  hasGreekText: boolean;
  cardsChecked: number;
  violations: string[];
  summary: string;
}

/** Assess rendered Greek (el) UI localization on `/health?tab=issues`. */
export function assessDiagnosticsGreekLocalizationUi(
  obs: DiagnosticsGreekLocalizationObservation,
): DiagnosticsGreekLocalizationAssessment {
  const violations: string[] = [];
  const hasGreekText = GREEK_LETTER_PATTERN.test(obs.tabHeaderText) ||
    GREEK_LETTER_PATTERN.test(obs.consoleText);
  if (!hasGreekText) {
    violations.push("Greek characters ([\\u0370-\\u03FF]) absent from /health?tab=issues tabs and diagnostics console");
  }

  for (const card of obs.cards) {
    const trimmedHeadline = card.headlineText.trim();
    if (!trimmedHeadline) {
      violations.push(`${card.testId}: empty primary headline`);
    } else if (isBareDtcCodeText(trimmedHeadline)) {
      violations.push(`${card.testId}: primary headline leaked bare DTC code (${trimmedHeadline})`);
    }
    const leakedEnums = findUntranslatedAckEnumLiterals(card.visibleText);
    if (leakedEnums.length > 0) {
      violations.push(`${card.testId}: leaked untranslated enum literal(s): ${leakedEnums.join(",")}`);
    }
  }

  if (obs.restoredEnglishOk === false) {
    violations.push("failed to restore Viewer language to English (en)");
  }

  const passed = violations.length === 0;
  const summary = [
    `greekText=${hasGreekText}`,
    `cardsChecked=${obs.cards.length}`,
    ...(obs.restoredEnglishOk !== undefined ? [`restoredEnglish=${obs.restoredEnglishOk}`] : []),
    ...(violations.length > 0 ? [`violations=${violations.join(" | ")}`] : []),
  ].join("; ");

  return {
    passed,
    hasGreekText,
    cardsChecked: obs.cards.length,
    violations,
    summary,
  };
}

// ============================================================================
// 3. Non-Lane Dashboard Maintenance Popover Routing & Formatted Timestamps (#98/#85)
// ============================================================================

export const RAW_NANOSECOND_ISO_TIMESTAMP_PATTERN =
  /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6,}Z/;

const NON_LANE_SUBSYSTEM_TYPES = new Set([
  "HOST",
  "NETWORK",
  "UPS",
  "STORAGE",
  "MOBILE",
]);

export interface DiagnosticTargetRef {
  domain?: unknown;
  subsystemType?: unknown;
  targetUid?: unknown;
  targetLabel?: unknown;
  label?: unknown;
}

/**
 * Return true if a diagnostic indicator or exceptionStrip affectedSummary item
 * represents a non-lane target (host, site/network, UPS, storage, or mobile)
 * that must NEVER link to `/lane-view`.
 */
export function isNonLaneDiagnosticTarget(target: DiagnosticTargetRef): boolean {
  const domain = typeof target.domain === "string" ? target.domain.trim().toUpperCase() : "";
  if (domain === "HOST" || domain === "NETWORK") return true;

  const subsystemType = typeof target.subsystemType === "string"
    ? target.subsystemType.trim().toUpperCase()
    : "";
  if (NON_LANE_SUBSYSTEM_TYPES.has(subsystemType)) return true;

  const uid = typeof target.targetUid === "string" ? target.targetUid.trim().toLowerCase() : "";
  if (
    uid === "urn:osh:system:host" ||
    uid === "urn:osh:system:site" ||
    uid.startsWith("urn:osh:system:host:") ||
    uid.startsWith("urn:osh:system:site:") ||
    uid.startsWith("urn:osh:system:mobile:") ||
    uid.startsWith("host:") ||
    uid.startsWith("site:") ||
    uid.startsWith("mobile:")
  ) {
    return true;
  }

  const labelRaw = typeof target.targetLabel === "string"
    ? target.targetLabel
    : typeof target.label === "string"
      ? target.label
      : "";
  const label = labelRaw.trim();
  if (/^oscar host server$/i.test(label) || /^site\s/i.test(label)) {
    return true;
  }

  return false;
}

export interface NonLaneDrilldownValidationResult extends ContractValidationResult {
  checkedIndicators: number;
  checkedSummaryItems: number;
  nonLaneLabels: string[];
  violations: string[];
}

/**
 * Validate that every non-lane indicator and matching non-lane entry in
 * `exceptionStrip.affectedSummary[]` sets `laneView` to null/omitted (never `/lane-view`).
 */
export function validateNonLaneDrilldownContract(payload: unknown): NonLaneDrilldownValidationResult {
  if (!isRecord(payload)) {
    return {
      valid: false,
      checkedIndicators: 0,
      checkedSummaryItems: 0,
      nonLaneLabels: [],
      violations: ["subsystems payload must be an object"],
      reason: "subsystems payload must be an object",
    };
  }
  const violations: string[] = [];
  const nonLaneUids = new Set<string>();
  const nonLaneLabelSet = new Set<string>();
  let checkedIndicators = 0;
  let checkedSummaryItems = 0;

  if (Array.isArray(payload.indicators)) {
    for (let i = 0; i < payload.indicators.length; i++) {
      const ind = payload.indicators[i];
      if (!isRecord(ind) || !isNonLaneDiagnosticTarget(ind)) continue;
      checkedIndicators++;
      if (isNonEmptyString(ind.targetUid)) nonLaneUids.add(ind.targetUid.trim().toLowerCase());
      if (isNonEmptyString(ind.targetLabel)) nonLaneLabelSet.add(ind.targetLabel.trim());
      const links = isRecord(ind.drilldownLinks) ? ind.drilldownLinks : null;
      if (links && links.laneView !== null && links.laneView !== undefined) {
        violations.push(
          `indicators[${i}] (${String(ind.dtcCode ?? "unknown")}/${String(ind.targetUid ?? "unknown")}) exposed non-null drilldownLinks.laneView=${String(links.laneView)}`,
        );
      }
    }
  }

  const affectedSummary = isRecord(payload.exceptionStrip) && Array.isArray(payload.exceptionStrip.affectedSummary)
    ? payload.exceptionStrip.affectedSummary
    : [];
  for (let i = 0; i < affectedSummary.length; i++) {
    const item = affectedSummary[i];
    if (!isRecord(item)) continue;
    const itemUid = isNonEmptyString(item.targetUid) ? item.targetUid.trim().toLowerCase() : "";
    if (!isNonLaneDiagnosticTarget(item) && !nonLaneUids.has(itemUid)) continue;
    checkedSummaryItems++;
    if (isNonEmptyString(item.label)) nonLaneLabelSet.add(item.label.trim());
    if (item.laneView !== null && item.laneView !== undefined) {
      violations.push(
        `exceptionStrip.affectedSummary[${i}] (${String(item.targetUid ?? item.label ?? "unknown")}) exposed non-null laneView=${String(item.laneView)}`,
      );
    }
    const nestedLinks = isRecord(item.drilldownLinks) ? item.drilldownLinks : null;
    if (nestedLinks && nestedLinks.laneView !== null && nestedLinks.laneView !== undefined) {
      violations.push(
        `exceptionStrip.affectedSummary[${i}] (${String(item.targetUid ?? item.label ?? "unknown")}) exposed non-null drilldownLinks.laneView=${String(nestedLinks.laneView)}`,
      );
    }
  }

  return {
    valid: violations.length === 0,
    checkedIndicators,
    checkedSummaryItems,
    nonLaneLabels: [...nonLaneLabelSet],
    violations,
    ...(violations.length > 0 ? {reason: violations[0]} : {}),
  };
}

/** Return true if a relative href routes to `/lane-view`. */
export function isLaneViewHref(href: string | null | undefined): boolean {
  if (!isNonEmptyString(href)) return false;
  try {
    const parsed = new URL(href.trim(), "https://portal.example.test");
    const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
    return normalizedPath === "/lane-view";
  } catch {
    return false;
  }
}

const ALLOWED_NON_LANE_HEALTH_TABS = new Set(["infrastructure", "fleet", "issues"]);

/**
 * Return true if a relative href routes to `/health?tab=infrastructure`,
 * `/health?tab=fleet`, or `/health?tab=issues` (allowing optional trailing slash
 * and `?view=...`).
 */
export function isAllowedNonLaneHealthHref(href: string | null | undefined): boolean {
  if (!isNonEmptyString(href)) return false;
  const trimmed = href.trim();
  if (!trimmed.startsWith("/")) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://portal.example.test");
  } catch {
    return false;
  }
  if (parsed.origin !== "https://portal.example.test") return false;
  const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath !== "/health") return false;
  const tab = parsed.searchParams.get("tab") ?? "";
  return ALLOWED_NON_LANE_HEALTH_TABS.has(tab);
}

export interface MaintenancePopoverItem {
  labelText: string;
  href: string | null;
  testId: string | null;
}

export interface MaintenancePopoverAssessment {
  passed: boolean;
  checkedNonLaneLinks: number;
  rawNanosecondTimestampFound: boolean;
  violations: string[];
  summary: string;
}

/**
 * Verify that Dashboard maintenance exception popover never routes non-lane
 * items to `/lane-view` and never renders raw nanosecond ISO timestamps.
 */
export function assessMaintenancePopoverRouting(obs: {
  popoverText: string;
  items: readonly MaintenancePopoverItem[];
  nonLaneLabels?: readonly string[];
}): MaintenancePopoverAssessment {
  const violations: string[] = [];
  const rawNanosecondTimestampFound = RAW_NANOSECOND_ISO_TIMESTAMP_PATTERN.test(obs.popoverText);
  if (rawNanosecondTimestampFound) {
    const match = obs.popoverText.match(RAW_NANOSECOND_ISO_TIMESTAMP_PATTERN)?.[0] ?? "raw-iso";
    violations.push(`raw nanosecond ISO timestamp leaked in popover: ${match}`);
  }

  const knownNonLaneLower = new Set<string>(["oscar host server"]);
  for (const label of obs.nonLaneLabels ?? []) {
    const trimmed = label.trim().toLowerCase();
    if (trimmed) knownNonLaneLower.add(trimmed);
  }

  let checkedNonLaneLinks = 0;
  for (const item of obs.items) {
    const labelClean = item.labelText.trim();
    const labelLower = labelClean.toLowerCase();
    const testId = (item.testId ?? "").trim();

    const matchedByTestId =
      testId.startsWith("exception-popover-infra-link-") ||
      testId.startsWith("exception-popover-fleet-link-") ||
      testId.startsWith("exception-popover-issues-link-");
    const matchedByLabel =
      /^oscar host server\b/i.test(labelClean) ||
      /^site\s/i.test(labelClean) ||
      [...knownNonLaneLower].some((needle) => labelLower === needle || labelLower.startsWith(`${needle}\n`) || labelLower.startsWith(`${needle} `));

    if (!matchedByTestId && !matchedByLabel) continue;
    checkedNonLaneLinks++;
    if (isLaneViewHref(item.href)) {
      violations.push(`non-lane popover item "${labelClean}" routed to /lane-view (href=${String(item.href)})`);
    } else if (!isAllowedNonLaneHealthHref(item.href)) {
      violations.push(
        `non-lane popover item "${labelClean}" expected /health?tab=infrastructure|fleet|issues, got href=${String(item.href)}`,
      );
    }
  }

  const passed = violations.length === 0;
  const summary = [
    `nonLaneLinks=${checkedNonLaneLinks}`,
    `rawNanoIso=${rawNanosecondTimestampFound}`,
    ...(violations.length > 0 ? [`violations=${violations.join(" | ")}`] : []),
  ].join("; ");

  return {
    passed,
    checkedNonLaneLinks,
    rawNanosecondTimestampFound,
    violations,
    summary,
  };
}

// ============================================================================
// 4. Disk Capacity Forecast 3-Day Minimum History Guard (#98)
// ============================================================================

export const MIN_DISK_FORECAST_HISTORY_HOURS = 72;
export const DISK_FORECAST_IMMEDIATE_THRESHOLD_PCT = 85;
const DISK_FORECAST_WINDOW_MS = 30 * 86_400_000;

export interface DiskCapacityForecastGuardAssessment {
  passed: boolean;
  guardEnforced: boolean;
  observedSpanHours: number;
  diskUsedPct: number | null;
  projectedDaysTo85PctDisk: number | null;
  violations: string[];
  summary: string;
}

function toFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Compute observed host telemetry history span (in hours) within the 30-day
 * rolling disk-forecast window from GET /sensorhub/oscar/diagnostics/host/trends.
 */
export function computeHostTelemetrySpanHours(hostTrendsPayload: unknown): number {
  if (!isRecord(hostTrendsPayload)) return 0;

  const collectWindowSpanHours = (timestampsMs: number[]): number => {
    if (timestampsMs.length < 2) return 0;
    let maxMs = -Infinity;
    for (const ts of timestampsMs) {
      if (ts > maxMs) maxMs = ts;
    }
    const windowStart = maxMs - DISK_FORECAST_WINDOW_MS;
    let minInWindow = Infinity;
    let countInWindow = 0;
    for (const ts of timestampsMs) {
      if (ts >= windowStart) {
        countInWindow++;
        if (ts < minInWindow) minInWindow = ts;
      }
    }
    if (countInWindow < 2 || !Number.isFinite(minInWindow)) return 0;
    return Math.max(0, (maxMs - minInWindow) / 3_600_000);
  };

  const smartSeries = Array.isArray(hostTrendsPayload.smartWearSeries)
    ? hostTrendsPayload.smartWearSeries
    : [];
  const diskSampleTimestamps: number[] = [];
  let sawExplicitDiskKey = false;
  const rawSmartTimestamps: number[] = [];

  for (const entry of smartSeries) {
    if (!isRecord(entry)) continue;
    const rawTs = typeof entry.bucketHourUtc === "string"
      ? entry.bucketHourUtc
      : typeof entry.timestamp === "string"
        ? entry.timestamp
        : "";
    const parsedMs = rawTs ? Date.parse(rawTs) : NaN;
    if (!Number.isFinite(parsedMs)) continue;
    rawSmartTimestamps.push(parsedMs);
    if ("diskUsedPct" in entry) {
      sawExplicitDiskKey = true;
      if (toFiniteNumberOrNull(entry.diskUsedPct) !== null) {
        diskSampleTimestamps.push(parsedMs);
      }
    }
  }

  if (diskSampleTimestamps.length > 0) {
    return collectWindowSpanHours(diskSampleTimestamps);
  }
  if (sawExplicitDiskKey) {
    // smartWearSeries explicitly carried diskUsedPct: null on all rows -> 0h of disk history
    return 0;
  }
  if (rawSmartTimestamps.length > 0) {
    return collectWindowSpanHours(rawSmartTimestamps);
  }

  // Fallback to other host series if smartWearSeries is absent/empty
  for (const seriesKey of ["engineVitalSeries", "cpuThermalSeries", "upsPowerQualitySeries"] as const) {
    const arr = Array.isArray(hostTrendsPayload[seriesKey]) ? hostTrendsPayload[seriesKey] : [];
    const tsList: number[] = [];
    for (const entry of arr) {
      if (!isRecord(entry)) continue;
      const rawTs = typeof entry.bucketHourUtc === "string" ? entry.bucketHourUtc : "";
      const parsedMs = rawTs ? Date.parse(rawTs) : NaN;
      if (Number.isFinite(parsedMs)) tsList.push(parsedMs);
    }
    if (tsList.length > 0) return collectWindowSpanHours(tsList);
  }
  return 0;
}

/**
 * Enforce the 3-day (72-hour) minimum history guard for disk capacity forecasting:
 * when observed host telemetry span < 72h and diskUsedPct < 85%, projectedDaysTo85PctDisk
 * must be null and no active disk-capacity forecast indicator may fire.
 */
export function assessDiskCapacityForecastGuard(input: {
  subsystemsPayload: unknown;
  hostTrendsPayload: unknown;
}): DiskCapacityForecastGuardAssessment {
  const observedSpanHours = Math.round(computeHostTelemetrySpanHours(input.hostTrendsPayload) * 10) / 10;

  const subsSnap = isRecord(input.subsystemsPayload) && isRecord(input.subsystemsPayload.hostSnapshot)
    ? input.subsystemsPayload.hostSnapshot
    : null;
  const trendsSnap = isRecord(input.hostTrendsPayload) && isRecord(input.hostTrendsPayload.hostSnapshot)
    ? input.hostTrendsPayload.hostSnapshot
    : null;
  const diskForecast = isRecord(input.hostTrendsPayload) && isRecord(input.hostTrendsPayload.diskForecast)
    ? input.hostTrendsPayload.diskForecast
    : null;

  const diskPctCandidates = [
    toFiniteNumberOrNull(subsSnap?.diskUsedPct),
    toFiniteNumberOrNull(diskForecast?.diskUsedPct),
    toFiniteNumberOrNull(trendsSnap?.diskUsedPct),
  ].filter((v): v is number => v !== null);

  // Also include latest rollup diskUsedPct (matching backend computeProjectedDaysTo85PctDisk)
  if (isRecord(input.hostTrendsPayload) && Array.isArray(input.hostTrendsPayload.smartWearSeries)) {
    let latestMs = -Infinity;
    let latestPct: number | null = null;
    for (const entry of input.hostTrendsPayload.smartWearSeries) {
      if (!isRecord(entry)) continue;
      const pct = toFiniteNumberOrNull(entry.diskUsedPct);
      const ts = typeof entry.bucketHourUtc === "string" ? Date.parse(entry.bucketHourUtc) : NaN;
      if (pct !== null && Number.isFinite(ts) && ts >= latestMs) {
        latestMs = ts;
        latestPct = pct;
      }
    }
    if (latestPct !== null) diskPctCandidates.push(latestPct);
  }

  const diskUsedPct = diskPctCandidates.length > 0 ? Math.max(...diskPctCandidates) : null;

  const subsProjected = toFiniteNumberOrNull(subsSnap?.projectedDaysTo85PctDisk);
  const trendsProjected = toFiniteNumberOrNull(trendsSnap?.projectedDaysTo85PctDisk);
  const forecastProjected = toFiniteNumberOrNull(diskForecast?.projectedDaysTo85PctDisk);
  const projectedDaysTo85PctDisk = subsProjected ?? forecastProjected ?? trendsProjected;

  const guardEnforced = observedSpanHours < MIN_DISK_FORECAST_HISTORY_HOURS &&
    (diskUsedPct === null || diskUsedPct < DISK_FORECAST_IMMEDIATE_THRESHOLD_PCT);

  const violations: string[] = [];
  if (guardEnforced) {
    if (subsProjected !== null) {
      violations.push(
        `subsystems.hostSnapshot.projectedDaysTo85PctDisk=${subsProjected} with only ${observedSpanHours}h (< 72h) history`,
      );
    }
    if (forecastProjected !== null) {
      violations.push(
        `hostTrends.diskForecast.projectedDaysTo85PctDisk=${forecastProjected} with only ${observedSpanHours}h (< 72h) history`,
      );
    }
    if (trendsProjected !== null) {
      violations.push(
        `hostTrends.hostSnapshot.projectedDaysTo85PctDisk=${trendsProjected} with only ${observedSpanHours}h (< 72h) history`,
      );
    }

    const inspectIndicators = (sourceLabel: string, container: unknown): void => {
      if (!isRecord(container) || !Array.isArray(container.indicators)) return;
      for (const item of container.indicators) {
        if (!isRecord(item)) continue;
        const state = typeof item.state === "string" ? item.state.trim().toUpperCase() : "ACTIVE";
        if (state !== "ACTIVE") continue;
        const dtc = typeof item.dtcCode === "string" ? item.dtcCode.trim() : "";
        if (dtc === "DIAG-DISK-CAPACITY-FORECAST") {
          violations.push(`${sourceLabel}: active DIAG-DISK-CAPACITY-FORECAST with only ${observedSpanHours}h (< 72h) history`);
        } else if (dtc === "DIAG-HOST-STORAGE-THERMAL" && isRecord(item.metrics)) {
          const diskDays = toFiniteNumberOrNull(item.metrics.diskDaysTo85);
          if (diskDays !== null) {
            violations.push(
              `${sourceLabel}: active DIAG-HOST-STORAGE-THERMAL carries metrics.diskDaysTo85=${diskDays} with only ${observedSpanHours}h (< 72h) history`,
            );
          }
        }
      }
    };
    inspectIndicators("subsystems", input.subsystemsPayload);
    inspectIndicators("hostTrends", input.hostTrendsPayload);
  }

  const passed = violations.length === 0;
  const summary = [
    `spanHours=${observedSpanHours}h`,
    `diskUsedPct=${diskUsedPct === null ? "null" : `${diskUsedPct}%`}`,
    `projectedDaysTo85=${projectedDaysTo85PctDisk === null ? "null" : String(projectedDaysTo85PctDisk)}`,
    `guardEnforced=${guardEnforced}`,
    ...(violations.length > 0 ? [`violations=${violations.join(" | ")}`] : []),
  ].join("; ");

  return {
    passed,
    guardEnforced,
    observedSpanHours,
    diskUsedPct,
    projectedDaysTo85PctDisk,
    violations,
    summary,
  };
}
