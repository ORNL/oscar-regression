/**
 * Pure validation oracles and contract helpers for OSCAR v4.1.0+ Predictive
 * Subsystem Health ("Long-Term Status of Health") diagnostics, RBAC,
 * privacy-preserving fleet reliability export redaction, zero interactive
 * DuckDB open checks, v4.1.1 NMT Maintenance Handoff & Closed-Loop Service
 * Receipt Ed25519/Base45/QR contracts, and v4.1.2 ISA-101 High-Performance
 * HMI /lane-view & GlobalActiveAlarmBanner checks.
 */

import {createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify} from "node:crypto";
import {constants as zlibConstants, deflateSync, inflateSync} from "node:zlib";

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
  "DIAG-GAMMA-SEASONAL",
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

export const SEASONAL_ASSESSMENT_RULE_ID = "oscar.builtin.gamma.seasonal-and-yoy";
export const SEASONAL_ASSESSMENT_RULE_DTC = "DIAG-GAMMA-SEASONAL";
export const REQUIRED_SEASONAL_RULE_PARAMETERS = [
  "yoyBaselineDriftThresholdPct",
  "seasonalAmplitudeThresholdPct",
  "seasonalGrowthThresholdPct",
  "yoyFanoDeltaThreshold",
  "yoyFanoAbsoluteFloor",
  "minMonthsForSeasonal",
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
  hostHealth: "/sensorhub/oscar/diagnostics/host-health",
  hostTrends: "/sensorhub/oscar/diagnostics/host/trends",
  laneTrends: (laneUidOrName: string): string =>
    `/sensorhub/oscar/diagnostics/lanes/${encodeURIComponent(laneUidOrName)}/trends`,
  serviceAnnotations: "/sensorhub/oscar/diagnostics/service-annotations",
  fleetExportPreview: "/sensorhub/oscar/diagnostics/fleet-export/preview",
  fleetExportDownload: "/sensorhub/oscar/diagnostics/fleet-export/download",
  backfill: "/sensorhub/oscar/diagnostics/backfill",
  handoffPublicKey: "/sensorhub/oscar/diagnostics/handoff/public-key",
  handoffPackage: "/sensorhub/oscar/diagnostics/handoff/package",
  handoffImportReceipt: "/sensorhub/oscar/diagnostics/handoff/import-receipt",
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

export interface SeasonalAnalysisValidationResult extends ContractValidationResult {
  monthsAvailable: number;
  yearsSpanned: number;
  sufficientForSeasonal: boolean;
  sufficientForYoy: boolean;
  matchedYoyMonthCount: number;
  monthlySeriesLength: number;
  yoyMonthComparisonsLength: number;
}

export interface SeasonalRuleCatalogValidationResult extends ContractValidationResult {
  present: boolean;
  ruleId: string;
  targetDtc: string | null;
  declaredParameters: string[];
  missingParameters: string[];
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

/**
 * Validate `oscar.builtin.gamma.seasonal-and-yoy` inside GET /sensorhub/oscar/diagnostics/rules.
 * On pre-v4.1.3 deployments where the rule is absent, returns `{valid: true, present: false}` unless
 * `options.requirePresent` is set. Whenever the rule is present, strictly asserts `targetDtc === "DIAG-GAMMA-SEASONAL"`
 * and all 6 required tuning parameters.
 */
export function validateSeasonalRuleInCatalog(
  rulesPayload: unknown,
  options?: {requirePresent?: boolean},
): SeasonalRuleCatalogValidationResult {
  const requirePresent = options?.requirePresent ?? false;
  if (!isRecord(rulesPayload) || !Array.isArray(rulesPayload.rules)) {
    return {
      valid: false,
      reason: "rules payload must be an object with a rules array",
      present: false,
      ruleId: SEASONAL_ASSESSMENT_RULE_ID,
      targetDtc: null,
      declaredParameters: [],
      missingParameters: [...REQUIRED_SEASONAL_RULE_PARAMETERS],
    };
  }
  const match = rulesPayload.rules.find(
    (entry) => isRecord(entry) && entry.ruleId === SEASONAL_ASSESSMENT_RULE_ID,
  );
  if (!match || !isRecord(match)) {
    if (requirePresent) {
      return {
        valid: false,
        reason: `required seasonal rule ${SEASONAL_ASSESSMENT_RULE_ID} not found in /diagnostics/rules`,
        present: false,
        ruleId: SEASONAL_ASSESSMENT_RULE_ID,
        targetDtc: null,
        declaredParameters: [],
        missingParameters: [...REQUIRED_SEASONAL_RULE_PARAMETERS],
      };
    }
    return {
      valid: true,
      present: false,
      ruleId: SEASONAL_ASSESSMENT_RULE_ID,
      targetDtc: null,
      declaredParameters: [],
      missingParameters: [],
    };
  }

  const targetDtc = isNonEmptyString(match.targetDtc) ? match.targetDtc.trim() : null;
  const declaredParameters: string[] = [];
  if (Array.isArray(match.parameters)) {
    for (const param of match.parameters) {
      if (isRecord(param) && isNonEmptyString(param.name)) {
        declaredParameters.push(param.name.trim());
      }
    }
  }
  const declaredSet = new Set(declaredParameters);
  const missingParameters = REQUIRED_SEASONAL_RULE_PARAMETERS.filter((name) => !declaredSet.has(name));

  if (targetDtc !== SEASONAL_ASSESSMENT_RULE_DTC) {
    return {
      valid: false,
      reason: `${SEASONAL_ASSESSMENT_RULE_ID} expected targetDtc=${SEASONAL_ASSESSMENT_RULE_DTC}, got ${String(match.targetDtc)}`,
      present: true,
      ruleId: SEASONAL_ASSESSMENT_RULE_ID,
      targetDtc,
      declaredParameters,
      missingParameters,
    };
  }
  if (!Array.isArray(match.parameters)) {
    return {
      valid: false,
      reason: `${SEASONAL_ASSESSMENT_RULE_ID}.parameters must be an array`,
      present: true,
      ruleId: SEASONAL_ASSESSMENT_RULE_ID,
      targetDtc,
      declaredParameters,
      missingParameters: [...REQUIRED_SEASONAL_RULE_PARAMETERS],
    };
  }
  if (missingParameters.length > 0) {
    return {
      valid: false,
      reason: `${SEASONAL_ASSESSMENT_RULE_ID} missing required parameter(s): ${missingParameters.join(", ")}`,
      present: true,
      ruleId: SEASONAL_ASSESSMENT_RULE_ID,
      targetDtc,
      declaredParameters,
      missingParameters,
    };
  }

  return {
    valid: true,
    present: true,
    ruleId: SEASONAL_ASSESSMENT_RULE_ID,
    targetDtc,
    declaredParameters,
    missingParameters: [],
  };
}

function isMonthOfYear(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12;
}

function isOptionalNullableFiniteNumber(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "number" && Number.isFinite(value));
}

/**
 * Validate `seasonalAnalysis` embedded on GET /sensorhub/oscar/diagnostics/lanes/{laneUid}/trends.
 * Enforces timezone & local window metadata, monthly/YoY counters, peerMode, monthlySeries &
 * yoyMonthComparisons element schemas, and consistency invariants when `sufficientForYoy === true`.
 */
export function validateSeasonalAnalysisPayload(raw: unknown): SeasonalAnalysisValidationResult {
  const invalid = (
    reason: string,
    partial?: Partial<Omit<SeasonalAnalysisValidationResult, "valid" | "reason">>,
  ): SeasonalAnalysisValidationResult => ({
    valid: false,
    reason,
    monthsAvailable: partial?.monthsAvailable ?? 0,
    yearsSpanned: partial?.yearsSpanned ?? 0,
    sufficientForSeasonal: partial?.sufficientForSeasonal ?? false,
    sufficientForYoy: partial?.sufficientForYoy ?? false,
    matchedYoyMonthCount: partial?.matchedYoyMonthCount ?? 0,
    monthlySeriesLength: partial?.monthlySeriesLength ?? 0,
    yoyMonthComparisonsLength: partial?.yoyMonthComparisonsLength ?? 0,
  });

  if (!isRecord(raw)) {
    return invalid("seasonalAnalysis must be an object");
  }
  if (!isNonEmptyString(raw.timeZoneId)) {
    return invalid("seasonalAnalysis.timeZoneId must be a non-empty string");
  }
  if (typeof raw.quietWindowLocal !== "string") {
    return invalid("seasonalAnalysis.quietWindowLocal must be a string");
  }
  if (typeof raw.peakWindowLocal !== "string") {
    return invalid("seasonalAnalysis.peakWindowLocal must be a string");
  }
  if (!isNonNegativeInteger(raw.monthsAvailable)) {
    return invalid(`seasonalAnalysis.monthsAvailable must be a non-negative integer, got ${String(raw.monthsAvailable)}`);
  }
  if (!isNonNegativeInteger(raw.yearsSpanned)) {
    return invalid(`seasonalAnalysis.yearsSpanned must be a non-negative integer, got ${String(raw.yearsSpanned)}`);
  }
  if (typeof raw.sufficientForSeasonal !== "boolean") {
    return invalid("seasonalAnalysis.sufficientForSeasonal must be a boolean");
  }
  if (typeof raw.sufficientForYoy !== "boolean") {
    return invalid("seasonalAnalysis.sufficientForYoy must be a boolean");
  }
  if (raw.peerMode !== "SITE_MEDIAN" && raw.peerMode !== "SELF_BASELINE") {
    return invalid(`seasonalAnalysis.peerMode must be SITE_MEDIAN or SELF_BASELINE, got ${String(raw.peerMode)}`);
  }
  if (!isNonNegativeInteger(raw.matchedYoyMonthCount)) {
    return invalid(
      `seasonalAnalysis.matchedYoyMonthCount must be a non-negative integer, got ${String(raw.matchedYoyMonthCount)}`,
    );
  }

  for (const numField of [
    "latestAnnualAmplitudePct",
    "priorAnnualAmplitudePct",
    "yoyAmplitudeDeltaPct",
    "sitePeerAnnualAmplitudePct",
    "peerAmplitudeRatio",
    "yoyQuietBaselineDriftPct",
    "yoyPeerNormalizedDriftPct",
    "yoyPeakFanoDelta",
    "latestPeakFanoMedian",
    "priorPeakFanoMedian",
    "latestQuietFanoMedian",
    "latestPeakToQuietDeltaPct",
    "priorPeakToQuietDeltaPct",
    "yoyNeutronBaselineDriftPct",
  ] as const) {
    if (!isOptionalNullableFiniteNumber(raw[numField])) {
      return invalid(`seasonalAnalysis.${numField} must be a finite number or null`);
    }
  }

  if (!Array.isArray(raw.monthlySeries)) {
    return invalid("seasonalAnalysis.monthlySeries must be an array");
  }
  if (!Array.isArray(raw.yoyMonthComparisons)) {
    return invalid("seasonalAnalysis.yoyMonthComparisons must be an array");
  }

  const summary = {
    monthsAvailable: raw.monthsAvailable,
    yearsSpanned: raw.yearsSpanned,
    sufficientForSeasonal: raw.sufficientForSeasonal,
    sufficientForYoy: raw.sufficientForYoy,
    matchedYoyMonthCount: raw.matchedYoyMonthCount,
    monthlySeriesLength: raw.monthlySeries.length,
    yoyMonthComparisonsLength: raw.yoyMonthComparisons.length,
  };

  for (let i = 0; i < raw.monthlySeries.length; i++) {
    const item = raw.monthlySeries[i];
    if (!isRecord(item)) {
      return invalid(`seasonalAnalysis.monthlySeries[${i}] must be an object`, summary);
    }
    if (!isYearMonthString(item.month)) {
      return invalid(
        `seasonalAnalysis.monthlySeries[${i}].month must be YYYY-MM, got ${String(item.month)}`,
        summary,
      );
    }
    if (typeof item.year !== "number" || !Number.isInteger(item.year) || item.year < 1970 || item.year > 2200) {
      return invalid(
        `seasonalAnalysis.monthlySeries[${i}].year must be a valid integer year, got ${String(item.year)}`,
        summary,
      );
    }
    if (!isMonthOfYear(item.monthOfYear)) {
      return invalid(
        `seasonalAnalysis.monthlySeries[${i}].monthOfYear must be integer 1..12, got ${String(item.monthOfYear)}`,
        summary,
      );
    }
    const expectedYm = `${String(item.year).padStart(4, "0")}-${String(item.monthOfYear).padStart(2, "0")}`;
    if (item.month !== expectedYm) {
      return invalid(
        `seasonalAnalysis.monthlySeries[${i}].month (${String(item.month)}) does not match year/monthOfYear (${expectedYm})`,
        summary,
      );
    }
    if (!isNonNegativeInteger(item.cleanHours)) {
      return invalid(
        `seasonalAnalysis.monthlySeries[${i}].cleanHours must be a non-negative integer, got ${String(item.cleanHours)}`,
        summary,
      );
    }
    for (const metricField of [
      "gammaBgMedian",
      "quietGammaBgMedian",
      "peakGammaBgMedian",
      "peakToQuietDeltaPct",
      "sitePeerGammaMedian",
      "gammaFanoMedian",
      "quietGammaFanoMedian",
      "peakGammaFanoMedian",
      "neutronBgMedian",
      "neutronFanoMedian",
    ] as const) {
      if (!isOptionalNullableFiniteNumber(item[metricField])) {
        return invalid(
          `seasonalAnalysis.monthlySeries[${i}].${metricField} must be a finite number or null`,
          summary,
        );
      }
    }
  }

  for (let i = 0; i < raw.yoyMonthComparisons.length; i++) {
    const comp = raw.yoyMonthComparisons[i];
    if (!isRecord(comp)) {
      return invalid(`seasonalAnalysis.yoyMonthComparisons[${i}] must be an object`, summary);
    }
    if (!isMonthOfYear(comp.monthOfYear)) {
      return invalid(
        `seasonalAnalysis.yoyMonthComparisons[${i}].monthOfYear must be integer 1..12, got ${String(comp.monthOfYear)}`,
        summary,
      );
    }
    if (!isYearMonthString(comp.latestMonth)) {
      return invalid(
        `seasonalAnalysis.yoyMonthComparisons[${i}].latestMonth must be YYYY-MM, got ${String(comp.latestMonth)}`,
        summary,
      );
    }
    if (!isYearMonthString(comp.priorMonth)) {
      return invalid(
        `seasonalAnalysis.yoyMonthComparisons[${i}].priorMonth must be YYYY-MM, got ${String(comp.priorMonth)}`,
        summary,
      );
    }
    const expectedMonthSuffix = `-${String(comp.monthOfYear).padStart(2, "0")}`;
    if (!String(comp.latestMonth).endsWith(expectedMonthSuffix) || !String(comp.priorMonth).endsWith(expectedMonthSuffix)) {
      return invalid(
        `seasonalAnalysis.yoyMonthComparisons[${i}] latestMonth (${String(comp.latestMonth)}) and priorMonth (${String(comp.priorMonth)}) must match monthOfYear=${comp.monthOfYear}`,
        summary,
      );
    }
    if (!(String(comp.latestMonth) > String(comp.priorMonth))) {
      return invalid(
        `seasonalAnalysis.yoyMonthComparisons[${i}] latestMonth (${String(comp.latestMonth)}) must be later than priorMonth (${String(comp.priorMonth)})`,
        summary,
      );
    }
    for (const metricField of [
      "latestQuietGamma",
      "priorQuietGamma",
      "yoyBaselineDriftPct",
      "peerNormalizedDriftPct",
      "latestPeakFano",
      "priorPeakFano",
      "yoyPeakFanoDelta",
      "latestPeakToQuietDeltaPct",
      "priorPeakToQuietDeltaPct",
    ] as const) {
      if (!isOptionalNullableFiniteNumber(comp[metricField])) {
        return invalid(
          `seasonalAnalysis.yoyMonthComparisons[${i}].${metricField} must be a finite number or null`,
          summary,
        );
      }
    }
  }

  if (raw.sufficientForYoy) {
    if (raw.monthsAvailable < 12) {
      return invalid(
        `seasonalAnalysis.sufficientForYoy is true but monthsAvailable=${raw.monthsAvailable} (< 12)`,
        summary,
      );
    }
    if (raw.matchedYoyMonthCount < 1) {
      return invalid(
        `seasonalAnalysis.sufficientForYoy is true but matchedYoyMonthCount=${raw.matchedYoyMonthCount} (< 1)`,
        summary,
      );
    }
    if (raw.yoyMonthComparisons.length < 1) {
      return invalid(
        "seasonalAnalysis.sufficientForYoy is true but yoyMonthComparisons is empty",
        summary,
      );
    }
  }

  return {
    valid: true,
    ...summary,
  };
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
  if (payload.seasonalAnalysis !== undefined && payload.seasonalAnalysis !== null) {
    const seasonalCheck = validateSeasonalAnalysisPayload(payload.seasonalAnalysis);
    if (!seasonalCheck.valid) {
      return {valid: false, reason: seasonalCheck.reason ?? "invalid seasonalAnalysis payload"};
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

// ============================================================================
// 5. NMT Maintenance Handoff & Closed-Loop Service Receipt (v4.1.1)
// ============================================================================

export const MAINTENANCE_HANDOFF_SCHEMA = "org.oscar.maintenance-handoff" as const;
export const SERVICE_RECEIPT_SCHEMA = "org.oscar.service-receipt" as const;
export const MAINTENANCE_HANDOFF_VERSION = 1 as const;
export const MAINTENANCE_HANDOFF_PAYLOAD_ENCODING = "utf8-json-base64url" as const;
export const MAINTENANCE_HANDOFF_QR_PREFIX = "OSCAR-MH:1:" as const;
export const SERVICE_RECEIPT_QR_PREFIX = "OSCAR-SR:1:" as const;
export const BASE45_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:" as const;
export const MAX_HANDOFF_QR_FRAMES = 32;
export const MAX_HANDOFF_QR_CHUNK_CHARS = 900;
export const MAX_HANDOFF_QR_COMPRESSED_BYTES = 32_768;
export const MAX_HANDOFF_QR_DECOMPRESSED_BYTES = 262_144;

export const MAINTENANCE_HANDOFF_CSV_HEADER = [
  "handoffId",
  "generatedAt",
  "deploymentName",
  "oscarVersion",
  "targetUid",
  "targetLabel",
  "domain",
  "subsystemType",
  "equipmentFamily",
  "dtcCode",
  "severity",
  "state",
  "observedText",
  "possibleCauses",
  "recommendedChecks",
  "firstSeenAt",
  "lastSeenAt",
  "ackAction",
  "ackAuthor",
  "ackNote",
].join(",");

// RFC 8410 Ed25519 X.509 SubjectPublicKeyInfo (SPKI) 12-byte DER header
const ED25519_SPKI_DER_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const HEX64_LOWER_PATTERN = /^[0-9a-f]{64}$/;
const HEX_KEY_ID_PATTERN = /^[0-9a-f]{8,64}$/;
const BASE64URL_UNPADDED_PATTERN = /^[A-Za-z0-9_-]+$/;
const QR_MSG_ID_PATTERN = /^[0-9A-F]{8}$/;
const POSITIVE_INT_STR_PATTERN = /^[1-9]\d*$/;
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", {fatal: true});

const BASE45_DECODE_TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE45_ALPHABET.length; i++) {
  BASE45_DECODE_TABLE[BASE45_ALPHABET.charCodeAt(i)] = i;
}

function sha256HexLower(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  return leftBuf.length === rightBuf.length && timingSafeEqual(leftBuf, rightBuf);
}

function decodeBase64UrlStrict(value: unknown, label: string): Buffer {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 === 1 || !BASE64URL_UNPADDED_PATTERN.test(value)) {
    throw new Error(`${label} must be a valid unpadded base64url string`);
  }
  const decoded = Buffer.from(value, "base64url");
  if (decoded.toString("base64url") !== value) {
    throw new Error(`${label} has non-canonical base64url encoding`);
  }
  return decoded;
}

function buildEd25519SpkiDer(rawPub32: Uint8Array): Buffer {
  if (rawPub32.length !== 32) {
    throw new Error(`Ed25519 raw public key must be 32 bytes (got ${rawPub32.length})`);
  }
  return Buffer.concat([ED25519_SPKI_DER_PREFIX, Buffer.from(rawPub32.buffer, rawPub32.byteOffset, rawPub32.byteLength)]);
}

function jsonValuesEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      if (!jsonValuesEqual(left[i], right[i])) return false;
    }
    return true;
  }
  const leftRec = left as JsonRecord;
  const rightRec = right as JsonRecord;
  const leftKeys = Object.keys(leftRec);
  const rightKeys = Object.keys(rightRec);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!(key in rightRec)) return false;
    if (!jsonValuesEqual(leftRec[key], rightRec[key])) return false;
  }
  return true;
}

/** Encode arbitrary bytes using RFC 9285 Base45 (100% QR Code Alphanumeric mode safe). */
export function base45Encode(bytes: Uint8Array): string {
  let output = "";
  for (let i = 0; i < bytes.length; i += 2) {
    const b0 = bytes[i]!;
    if (i + 1 < bytes.length) {
      const b1 = bytes[i + 1]!;
      const x = (b0 << 8) | b1;
      const c = x % 45;
      const d = Math.floor(x / 45) % 45;
      const e = Math.floor(x / 2025);
      output += BASE45_ALPHABET.charAt(c) + BASE45_ALPHABET.charAt(d) + BASE45_ALPHABET.charAt(e);
    } else {
      const c = b0 % 45;
      const d = Math.floor(b0 / 45);
      output += BASE45_ALPHABET.charAt(c) + BASE45_ALPHABET.charAt(d);
    }
  }
  return output;
}

/**
 * Strictly decode an RFC 9285 Base45 string into bytes.
 * Never trims spaces, because SPACE (0x20) is a valid Base45 alphabet character (value 36).
 */
export function base45Decode(
  encoded: string,
  maxOutputBytes = MAX_HANDOFF_QR_COMPRESSED_BYTES,
): Uint8Array {
  if (typeof encoded !== "string") {
    throw new TypeError("Base45 input must be a string");
  }
  if (encoded.length === 0) return new Uint8Array(0);
  if (encoded.length % 3 === 1) {
    throw new Error(`Invalid Base45 length (${encoded.length}; length % 3 === 1)`);
  }
  const expectedBytes = Math.floor(encoded.length / 3) * 2 + (encoded.length % 3 === 2 ? 1 : 0);
  if (expectedBytes > maxOutputBytes) {
    throw new Error(`Decoded Base45 payload (${expectedBytes} bytes) exceeds limit (${maxOutputBytes} bytes)`);
  }

  const out = new Uint8Array(expectedBytes);
  let outIdx = 0;
  for (let i = 0; i < encoded.length;) {
    const remaining = encoded.length - i;
    const c0 = encoded.charCodeAt(i);
    const c1 = encoded.charCodeAt(i + 1);
    const v0 = c0 < 128 ? (BASE45_DECODE_TABLE[c0] ?? -1) : -1;
    const v1 = c1 < 128 ? (BASE45_DECODE_TABLE[c1] ?? -1) : -1;
    if (v0 < 0 || v1 < 0) {
      throw new Error(`Invalid Base45 character at offset ${v0 < 0 ? i : i + 1}`);
    }
    if (remaining >= 3) {
      const c2 = encoded.charCodeAt(i + 2);
      const v2 = c2 < 128 ? (BASE45_DECODE_TABLE[c2] ?? -1) : -1;
      if (v2 < 0) {
        throw new Error(`Invalid Base45 character at offset ${i + 2}`);
      }
      const val = v0 + v1 * 45 + v2 * 2025;
      if (val > 0xffff) {
        throw new Error(`Base45 triplet overflows uint16 at offset ${i}`);
      }
      out[outIdx++] = (val >> 8) & 0xff;
      out[outIdx++] = val & 0xff;
      i += 3;
    } else {
      const val = v0 + v1 * 45;
      if (val > 0xff) {
        throw new Error(`Base45 pair overflows uint8 at offset ${i}`);
      }
      out[outIdx++] = val & 0xff;
      i += 2;
    }
  }
  return out;
}

/** Compute the lowercase 64-hex SHA-256 fingerprint of a 44-byte X.509 SPKI DER Ed25519 public key. */
export function computeEd25519SpkiFingerprintSha256(publicKeyB64: string): string {
  const rawPub32 = decodeBase64UrlStrict(publicKeyB64, "publicKeyB64");
  const spkiDer = buildEd25519SpkiDer(rawPub32);
  return sha256HexLower(spkiDer);
}

/** Extract the unpadded base64url 32-byte raw Ed25519 public key from an X.509 SPKI PEM block. */
export function extractRawEd25519PublicKeyFromPem(pem: string): string {
  if (typeof pem !== "string" || !pem.includes("-----BEGIN PUBLIC KEY-----")) {
    throw new Error("Expected an X.509 SPKI PEM public key");
  }
  const matches = [...pem.matchAll(/-----BEGIN PUBLIC KEY-----([\s\S]*?)-----END PUBLIC KEY-----/g)];
  if (matches.length !== 1) {
    throw new Error(`Expected exactly 1 SPKI PEM block (found ${matches.length})`);
  }
  const b64Body = (matches[0]?.[1] ?? "").replace(/\s+/g, "");
  const der = Buffer.from(b64Body, "base64");
  if (der.length !== 44 || !der.subarray(0, 12).equals(ED25519_SPKI_DER_PREFIX)) {
    throw new Error("SPKI PEM is not a valid 44-byte Ed25519 X.509 SubjectPublicKeyInfo key");
  }
  return der.subarray(12).toString("base64url");
}

export interface HandoffEnvelopeVerificationResult extends ContractValidationResult {
  keyId: string | null;
  keyFingerprintSha256: string | null;
  publicKeyB64: string | null;
  payloadSha256: string | null;
  payload: Record<string, unknown> | null;
}

function failedEnvelopeVerification(reason: string): HandoffEnvelopeVerificationResult {
  return {
    valid: false,
    reason,
    keyId: null,
    keyFingerprintSha256: null,
    publicKeyB64: null,
    payloadSha256: null,
    payload: null,
  };
}

/**
 * Cryptographically verify an `org.oscar.maintenance-handoff` v1 Ed25519 envelope using Node
 * built-in `node:crypto`:
 * - `schema === "org.oscar.maintenance-handoff"`, `version === 1`, `payloadEncoding === "utf8-json-base64url"`
 * - `payloadSha256 === sha256(base64urlDecode(payloadB64))`
 * - 44-byte X.509 SPKI DER SHA-256 matches `signature.keyFingerprintSha256` & `signature.keyId` prefix
 * - Optional pinned `expectedPublicKeyB64` constant-time match
 * - `crypto.verify(null, payloadBytes, spkiKeyObj, sigBytes) === true`
 * - Embedded human-readable `payload` (when present) matches decoded `payloadB64` structurally
 */
export function verifyHandoffEnvelopeEd25519(
  envelope: unknown,
  expectedPublicKeyB64?: string | null,
): HandoffEnvelopeVerificationResult {
  if (!isRecord(envelope)) {
    return failedEnvelopeVerification("handoff envelope must be a JSON object");
  }
  if (envelope.schema !== MAINTENANCE_HANDOFF_SCHEMA) {
    return failedEnvelopeVerification(
      `unexpected envelope schema: ${String(envelope.schema)} (expected ${MAINTENANCE_HANDOFF_SCHEMA})`,
    );
  }
  if (envelope.version !== MAINTENANCE_HANDOFF_VERSION) {
    return failedEnvelopeVerification(
      `unexpected envelope version: ${String(envelope.version)} (expected ${MAINTENANCE_HANDOFF_VERSION})`,
    );
  }
  if (envelope.payloadEncoding !== MAINTENANCE_HANDOFF_PAYLOAD_ENCODING) {
    return failedEnvelopeVerification(
      `unexpected payloadEncoding: ${String(envelope.payloadEncoding)} (expected ${MAINTENANCE_HANDOFF_PAYLOAD_ENCODING})`,
    );
  }
  if (typeof envelope.payloadSha256 !== "string" || !HEX64_LOWER_PATTERN.test(envelope.payloadSha256)) {
    return failedEnvelopeVerification("payloadSha256 must be a 64-character lowercase hex SHA-256 digest");
  }

  const sig = isRecord(envelope.signature) ? envelope.signature : null;
  if (!sig) {
    return failedEnvelopeVerification("envelope.signature object is required");
  }
  if (sig.algorithm !== "Ed25519") {
    return failedEnvelopeVerification(`unsupported signature algorithm: ${String(sig.algorithm)}`);
  }
  if (typeof sig.keyFingerprintSha256 !== "string" || !HEX64_LOWER_PATTERN.test(sig.keyFingerprintSha256)) {
    return failedEnvelopeVerification("signature.keyFingerprintSha256 must be a 64-character lowercase hex digest");
  }
  if (typeof sig.keyId !== "string" || !HEX_KEY_ID_PATTERN.test(sig.keyId)) {
    return failedEnvelopeVerification("signature.keyId must be an 8..64 character lowercase hex prefix");
  }

  let payloadBytes: Buffer;
  let rawPub32: Buffer;
  let sigBytes: Buffer;
  try {
    payloadBytes = decodeBase64UrlStrict(envelope.payloadB64, "payloadB64");
    rawPub32 = decodeBase64UrlStrict(sig.publicKeyB64, "signature.publicKeyB64");
    sigBytes = decodeBase64UrlStrict(sig.signatureB64, "signature.signatureB64");
  } catch (err) {
    return failedEnvelopeVerification(err instanceof Error ? err.message : String(err));
  }

  if (payloadBytes.length > MAX_HANDOFF_QR_DECOMPRESSED_BYTES) {
    return failedEnvelopeVerification(
      `decoded payloadB64 (${payloadBytes.length} bytes) exceeds ${MAX_HANDOFF_QR_DECOMPRESSED_BYTES} byte limit`,
    );
  }
  if (rawPub32.length !== 32) {
    return failedEnvelopeVerification(`Ed25519 public key must be 32 bytes (got ${rawPub32.length})`);
  }
  if (sigBytes.length !== 64) {
    return failedEnvelopeVerification(`Ed25519 signature must be 64 bytes (got ${sigBytes.length})`);
  }

  // Constant-time payload SHA-256 verification
  const computedPayloadSha256 = sha256HexLower(payloadBytes);
  if (!constantTimeHexEqual(computedPayloadSha256, envelope.payloadSha256)) {
    return failedEnvelopeVerification("payloadSha256 does not match SHA-256 of decoded payloadB64");
  }

  // Optional pinned site public key verification
  if (expectedPublicKeyB64 !== undefined && expectedPublicKeyB64 !== null && expectedPublicKeyB64.trim().length > 0) {
    let expectedRaw32: Buffer;
    try {
      expectedRaw32 = decodeBase64UrlStrict(expectedPublicKeyB64.trim(), "expectedPublicKeyB64");
    } catch (err) {
      return failedEnvelopeVerification(err instanceof Error ? err.message : String(err));
    }
    if (expectedRaw32.length !== 32 || !timingSafeEqual(rawPub32, expectedRaw32)) {
      return failedEnvelopeVerification("envelope publicKeyB64 does not match expected pinned site public key");
    }
  }

  // Reconstruct 44-byte X.509 SPKI DER and verify fingerprint & keyId prefix
  const spkiDer = buildEd25519SpkiDer(rawPub32);
  const computedFingerprint = sha256HexLower(spkiDer);
  if (!constantTimeHexEqual(computedFingerprint, sig.keyFingerprintSha256)) {
    return failedEnvelopeVerification("44-byte X.509 SPKI DER SHA-256 does not match signature.keyFingerprintSha256");
  }
  if (!computedFingerprint.startsWith(sig.keyId)) {
    return failedEnvelopeVerification(
      `signature.keyId (${sig.keyId}) is not a prefix of SPKI SHA-256 fingerprint (${computedFingerprint})`,
    );
  }

  // Node native Ed25519 signature verification
  try {
    const spkiKeyObj = createPublicKey({key: spkiDer, format: "der", type: "spki"});
    const verified = cryptoVerify(null, payloadBytes, spkiKeyObj, sigBytes);
    if (!verified) {
      return failedEnvelopeVerification("Ed25519 signature verification failed");
    }
  } catch (err) {
    return failedEnvelopeVerification(`Ed25519 verification error: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Decode signed payload UTF-8 JSON and validate inner schema/version
  let parsedPayload: unknown;
  try {
    const payloadText = STRICT_UTF8_DECODER.decode(payloadBytes);
    parsedPayload = JSON.parse(payloadText);
  } catch (err) {
    return failedEnvelopeVerification(
      `signed payloadB64 is not valid UTF-8 JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!isRecord(parsedPayload)) {
    return failedEnvelopeVerification("signed payload must be a JSON object");
  }
  if (parsedPayload.schema !== MAINTENANCE_HANDOFF_SCHEMA || parsedPayload.version !== MAINTENANCE_HANDOFF_VERSION) {
    return failedEnvelopeVerification(
      `inner payload schema/version mismatch: got ${String(parsedPayload.schema)} v${String(parsedPayload.version)}`,
    );
  }
  if (!isNonEmptyString(parsedPayload.handoffId)) {
    return failedEnvelopeVerification("signed payload missing non-empty handoffId");
  }
  if (!Array.isArray(parsedPayload.issues)) {
    return failedEnvelopeVerification("signed payload missing issues[] array");
  }

  // If a human-readable `payload` mirror is attached (JSON/REST responses), ensure exact parity
  if (envelope.payload !== undefined && envelope.payload !== null) {
    if (!jsonValuesEqual(parsedPayload, envelope.payload)) {
      return failedEnvelopeVerification("embedded payload mirror does not match signed payloadB64");
    }
  }

  return {
    valid: true,
    keyId: sig.keyId,
    keyFingerprintSha256: computedFingerprint,
    publicKeyB64: sig.publicKeyB64 as string,
    payloadSha256: computedPayloadSha256,
    payload: parsedPayload,
  };
}

export interface DecodedHandoffQrResult {
  prefix: typeof MAINTENANCE_HANDOFF_QR_PREFIX;
  msgId: string;
  frameCount: number;
  compressedBytes: number;
  decompressedBytes: number;
  envelope: Record<string, unknown>;
}

export interface DecodedServiceReceiptQrResult {
  prefix: typeof SERVICE_RECEIPT_QR_PREFIX;
  msgId: string;
  frameCount: number;
  compressedBytes: number;
  decompressedBytes: number;
  receipt: Record<string, unknown>;
}

function splitQrFramesPreservingBase45Spaces(framesOrTransport: readonly string[] | string): string[] {
  if (Array.isArray(framesOrTransport)) {
    return framesOrTransport.map((line, idx) => {
      if (typeof line !== "string") {
        throw new TypeError(`QR frame at index ${idx} must be a string`);
      }
      return line.replace(/^[\r\n]+|[\r\n]+$/g, "");
    }).filter((line) => line.length > 0);
  }
  if (typeof framesOrTransport === "string") {
    return framesOrTransport
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
  }
  throw new TypeError("QR input must be a string or an array of frame strings");
}

function encodeFramedQrJson(
  prefix: typeof MAINTENANCE_HANDOFF_QR_PREFIX | typeof SERVICE_RECEIPT_QR_PREFIX,
  document: Record<string, unknown>,
  options?: {maxChunkChars?: number},
): string[] {
  if (!isRecord(document)) {
    throw new TypeError("QR document must be a plain JSON object");
  }
  const maxChunkChars = options?.maxChunkChars ?? MAX_HANDOFF_QR_CHUNK_CHARS;
  if (!Number.isInteger(maxChunkChars) || maxChunkChars < 1 || maxChunkChars > MAX_HANDOFF_QR_CHUNK_CHARS) {
    throw new Error(`maxChunkChars must be an integer between 1 and ${MAX_HANDOFF_QR_CHUNK_CHARS}`);
  }
  const utf8Bytes = Buffer.from(JSON.stringify(document), "utf8");
  if (utf8Bytes.length > MAX_HANDOFF_QR_DECOMPRESSED_BYTES) {
    throw new Error(`QR payload (${utf8Bytes.length} bytes) exceeds ${MAX_HANDOFF_QR_DECOMPRESSED_BYTES} byte limit`);
  }
  const compressed = deflateSync(utf8Bytes, {level: zlibConstants.Z_BEST_COMPRESSION});
  if (compressed.length > MAX_HANDOFF_QR_COMPRESSED_BYTES) {
    throw new Error(
      `Compressed QR payload (${compressed.length} bytes) exceeds ${MAX_HANDOFF_QR_COMPRESSED_BYTES} byte limit`,
    );
  }
  const msgId = sha256HexLower(compressed).slice(0, 8).toUpperCase();
  const base45 = base45Encode(compressed);
  const total = Math.max(1, Math.ceil(base45.length / maxChunkChars));
  if (total > MAX_HANDOFF_QR_FRAMES) {
    throw new Error(`QR payload requires ${total} frames, exceeding maximum of ${MAX_HANDOFF_QR_FRAMES}`);
  }
  const frames: string[] = [];
  for (let i = 0; i < total; i++) {
    const chunk = base45.slice(i * maxChunkChars, (i + 1) * maxChunkChars);
    frames.push(`${prefix}${i + 1}/${total}/${msgId}:${chunk}`);
  }
  return frames;
}

function decodeFramedQrJson<P extends typeof MAINTENANCE_HANDOFF_QR_PREFIX | typeof SERVICE_RECEIPT_QR_PREFIX>(
  expectedPrefix: P,
  framesOrTransport: readonly string[] | string,
): {
  prefix: P;
  msgId: string;
  frameCount: number;
  compressedBytes: number;
  decompressedBytes: number;
  json: Record<string, unknown>;
} {
  const frames = splitQrFramesPreservingBase45Spaces(framesOrTransport);
  if (frames.length === 0) {
    throw new Error("At least one QR frame is required");
  }
  if (frames.length > MAX_HANDOFF_QR_FRAMES * 4) {
    throw new Error(`Too many QR frames supplied (${frames.length})`);
  }

  let expectedTotal: number | null = null;
  let expectedMsgId: string | null = null;
  const partChunks = new Map<number, string>();

  for (let i = 0; i < frames.length; i++) {
    let cleaned = frames[i]!;
    // Strip leading whitespace strictly before the expected prefix without touching Base45 trailing spaces.
    const leadingMatch = /^\s+/.exec(cleaned);
    if (leadingMatch && cleaned.startsWith(expectedPrefix, leadingMatch[0].length)) {
      cleaned = cleaned.slice(leadingMatch[0].length);
    }
    if (cleaned.includes("\r") || cleaned.includes("\n")) {
      throw new Error(`QR frame at index ${i} contains embedded line breaks`);
    }
    if (!cleaned.startsWith(expectedPrefix)) {
      throw new Error(`QR frame at index ${i} does not start with expected prefix "${expectedPrefix}"`);
    }
    const headerStart = expectedPrefix.length;
    const colonIdx = cleaned.indexOf(":", headerStart);
    if (colonIdx <= headerStart) {
      throw new Error(`Malformed QR frame header at index ${i}`);
    }
    const header = cleaned.slice(headerStart, colonIdx);
    const chunk = cleaned.slice(colonIdx + 1);
    if (chunk.length < 1 || chunk.length > MAX_HANDOFF_QR_CHUNK_CHARS) {
      throw new Error(
        `QR frame chunk length (${chunk.length}) outside valid range 1..${MAX_HANDOFF_QR_CHUNK_CHARS}`,
      );
    }
    for (let j = 0; j < chunk.length; j++) {
      const code = chunk.charCodeAt(j);
      if (code >= 128 || (BASE45_DECODE_TABLE[code] ?? -1) < 0) {
        throw new Error(`QR frame at index ${i} contains non-Base45 character at chunk offset ${j}`);
      }
    }

    const segments = header.split("/");
    if (segments.length !== 3) {
      throw new Error(`Malformed QR frame header "${header}"`);
    }
    const [partRaw, totalRaw, msgId] = segments as [string, string, string];
    if (!POSITIVE_INT_STR_PATTERN.test(partRaw) || !POSITIVE_INT_STR_PATTERN.test(totalRaw)) {
      throw new Error(`Invalid QR frame numbering in header "${header}"`);
    }
    const part = Number.parseInt(partRaw, 10);
    const total = Number.parseInt(totalRaw, 10);
    if (!Number.isInteger(total) || total < 1 || total > MAX_HANDOFF_QR_FRAMES) {
      throw new Error(`QR frame total ${total} outside allowed range 1..${MAX_HANDOFF_QR_FRAMES}`);
    }
    if (!Number.isInteger(part) || part < 1 || part > total) {
      throw new Error(`QR frame part ${part} outside valid range 1..${total}`);
    }
    if (!QR_MSG_ID_PATTERN.test(msgId)) {
      throw new Error(`Invalid QR MSG_ID "${msgId}" (expected 8 uppercase hex chars)`);
    }

    if (expectedTotal === null) {
      expectedTotal = total;
      expectedMsgId = msgId;
    } else {
      if (expectedTotal !== total) {
        throw new Error(`Mismatched QR frame TOTAL: expected ${expectedTotal}, got ${total}`);
      }
      if (expectedMsgId !== msgId) {
        throw new Error(`Mismatched QR frame MSG_ID: expected ${expectedMsgId}, got ${msgId}`);
      }
    }

    const existing = partChunks.get(part);
    if (existing !== undefined) {
      if (existing !== chunk) {
        throw new Error(`Conflicting duplicate QR frame payload for part ${part}/${total}`);
      }
    } else {
      partChunks.set(part, chunk);
    }
  }

  if (expectedTotal === null || expectedMsgId === null) {
    throw new Error("No valid QR frames found");
  }
  if (partChunks.size !== expectedTotal) {
    const missing: number[] = [];
    for (let p = 1; p <= expectedTotal; p++) {
      if (!partChunks.has(p)) missing.push(p);
    }
    throw new Error(
      `Incomplete QR sequence (${partChunks.size}/${expectedTotal}); missing parts: ${missing.join(", ")}`,
    );
  }

  let combinedBase45 = "";
  for (let p = 1; p <= expectedTotal; p++) {
    combinedBase45 += partChunks.get(p)!;
  }

  const compressed = base45Decode(combinedBase45, MAX_HANDOFF_QR_COMPRESSED_BYTES);
  if (compressed.length === 0) {
    throw new Error("Compressed QR payload is empty");
  }
  const computedMsgId = sha256HexLower(compressed).slice(0, 8).toUpperCase();
  if (!constantTimeHexEqual(computedMsgId, expectedMsgId)) {
    throw new Error(`QR MSG_ID checksum mismatch: expected ${expectedMsgId}, computed ${computedMsgId}`);
  }

  let inflated: Buffer;
  try {
    inflated = inflateSync(compressed, {maxOutputLength: MAX_HANDOFF_QR_DECOMPRESSED_BYTES});
  } catch (err) {
    const code = (err as {code?: string} | null)?.code;
    if (code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError) {
      throw new Error(`Decompressed QR payload exceeds ${MAX_HANDOFF_QR_DECOMPRESSED_BYTES} byte zip-bomb limit`);
    }
    throw new Error(`Failed to zlib-decompress QR payload: ${err instanceof Error ? err.message : String(err)}`);
  }

  const text = STRICT_UTF8_DECODER.decode(inflated);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`Decompressed QR payload is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isRecord(parsed)) {
    throw new Error("Decompressed QR payload must be a JSON object");
  }

  return {
    prefix: expectedPrefix,
    msgId: expectedMsgId,
    frameCount: expectedTotal,
    compressedBytes: compressed.length,
    decompressedBytes: inflated.length,
    json: parsed,
  };
}

/**
 * Reassemble, Base45-decode, verify SHA-256 MSG_ID, and zlib-decompress
 * `OSCAR-MH:1:<PART>/<TOTAL>/<MSG_ID>:<CHUNK>` Maintenance Handoff QR frames.
 */
export function decodeHandoffQrFrames(frames: readonly string[] | string): DecodedHandoffQrResult {
  const decoded = decodeFramedQrJson(MAINTENANCE_HANDOFF_QR_PREFIX, frames);
  return {
    prefix: decoded.prefix,
    msgId: decoded.msgId,
    frameCount: decoded.frameCount,
    compressedBytes: decoded.compressedBytes,
    decompressedBytes: decoded.decompressedBytes,
    envelope: decoded.json,
  };
}

/** Encode a Maintenance Handoff wire envelope into `OSCAR-MH:1:` Base45+zlib QR frames. */
export function encodeHandoffQrFrames(
  envelope: Record<string, unknown>,
  options?: {maxChunkChars?: number},
): string[] {
  return encodeFramedQrJson(MAINTENANCE_HANDOFF_QR_PREFIX, envelope, options);
}

/** Encode an `org.oscar.service-receipt` v1 object into `OSCAR-SR:1:` Base45+zlib QR frames. */
export function encodeServiceReceiptQrFrames(
  receipt: Record<string, unknown>,
  options?: {maxChunkChars?: number},
): string[] {
  return encodeFramedQrJson(SERVICE_RECEIPT_QR_PREFIX, receipt, options);
}

/** Reassemble, Base45-decode, verify SHA-256 MSG_ID, and zlib-decompress `OSCAR-SR:1:` Service Receipt QR frames. */
export function decodeServiceReceiptQrFrames(frames: readonly string[] | string): DecodedServiceReceiptQrResult {
  const decoded = decodeFramedQrJson(SERVICE_RECEIPT_QR_PREFIX, frames);
  return {
    prefix: decoded.prefix,
    msgId: decoded.msgId,
    frameCount: decoded.frameCount,
    compressedBytes: decoded.compressedBytes,
    decompressedBytes: decoded.decompressedBytes,
    receipt: decoded.json,
  };
}

export interface ServiceReceiptEntryPayload {
  indicatorId?: string | null;
  targetUid?: string | null;
  targetLabel?: string | null;
  dtcCode?: string | null;
  externalTicketId?: string | null;
  serviceCategory: "HARDWARE_REPLACE" | "CALIBRATION" | "CLEANING_ALIGNMENT" | "NETWORK_FIX" | "FIRMWARE_UPDATE" | "OTHER";
  workPerformed: string;
  partsReplaced: string[];
  resolutionAction:
    | "RESOLVE"
    | "DEFER_FOR_MAINTENANCE"
    | "SNOOZE_24H"
    | "SNOOZE_7D"
    | "SNOOZE_30D"
    | "DISMISS_AT_BASELINE"
    | "ANNOTATION_ONLY";
  serviceTimestamp?: string | null;
}

export interface ServiceReceiptPayload extends Record<string, unknown> {
  schema: typeof SERVICE_RECEIPT_SCHEMA;
  version: typeof MAINTENANCE_HANDOFF_VERSION;
  receiptId: string;
  sourceSystem: string;
  handoffId: string | null;
  completedAt: string;
  technician: string;
  entries: ServiceReceiptEntryPayload[];
}

/**
 * Build a 100% non-destructive `ANNOTATION_ONLY` canary `org.oscar.service-receipt` v1 payload
 * using a unique `receiptId` so active lane indicators are never disturbed during E2E checks.
 */
export function buildNonDestructiveCanaryServiceReceipt(options: {
  receiptId: string;
  handoffId?: string | null;
  targetUid: string;
  targetLabel: string;
  serviceTimestamp?: string;
}): ServiceReceiptPayload {
  const ts = options.serviceTimestamp ?? new Date().toISOString();
  const shortTag = options.receiptId.replace(/[^A-Za-z0-9_-]/g, "").slice(-12) || "canary";
  return {
    schema: SERVICE_RECEIPT_SCHEMA,
    version: MAINTENANCE_HANDOFF_VERSION,
    receiptId: options.receiptId,
    sourceSystem: "NMT-REGRESSION",
    handoffId: options.handoffId ?? null,
    completedAt: ts,
    technician: "Regression-Verifier",
    entries: [
      {
        targetUid: options.targetUid,
        targetLabel: options.targetLabel,
        externalTicketId: `WO-REG-${shortTag}`,
        serviceCategory: "OTHER",
        workPerformed: `[REGRESSION-HANDOFF-CANARY ${options.receiptId}] Non-destructive closed-loop receipt round-trip check`,
        partsReplaced: [],
        resolutionAction: "ANNOTATION_ONLY",
        serviceTimestamp: ts,
      },
    ],
  };
}

export interface TextHttpObservation {
  status: number;
  noStore: boolean;
  text: string;
  contentType?: string;
}

export interface MaintenanceHandoffUiObservation {
  openBtnVisible: boolean;
  dialogVisible: boolean;
  signedChipVisible?: boolean;
  qrImageVisible?: boolean;
  dialogClosed: boolean;
  newPageErrors?: number;
}

export interface MaintenanceHandoffRoundTripObservation {
  publicKeyJson: JsonHttpObservation;
  publicKeyPem: TextHttpObservation;
  jsonPackage: JsonHttpObservation;
  csvPackage: TextHttpObservation;
  qrPackage: JsonHttpObservation;
  unauthPostImportReceiptStatus: number;
  unauthGetPublicKeyStatus?: number;
  unauthGetPackageStatus?: number;
  viewerChecksExecuted: boolean;
  viewerPostImportReceiptStatus?: number;
  receiptId: string;
  dryRunImport: JsonHttpObservation;
  realImport: JsonHttpObservation;
  replayImport: JsonHttpObservation;
  ui: MaintenanceHandoffUiObservation;
}

export interface MaintenanceHandoffRoundTripAssessment {
  passed: boolean;
  publicKeyOk: boolean;
  packagesOk: boolean;
  qrParityOk: boolean;
  rbacOk: boolean;
  dryRunOk: boolean;
  realImportOk: boolean;
  replayOk: boolean;
  uiOk: boolean;
  keyId: string | null;
  qrFrameCount: number;
  createdAnnotationId: string | null;
  summary: string;
  failures: string[];
}

/**
 * Evaluate the complete v4.1.1 NMT Maintenance Handoff & Closed-Loop Service Receipt E2E round-trip:
 * - Ed25519 public-key JSON & PEM consistency
 * - Signed JSON, CSV, and multi-frame QR handoff packages + Ed25519 verification + QR decode parity
 * - RBAC enforcement (`401` unauthenticated, `403` viewer on `POST /handoff/import-receipt`)
 * - `dryRun: true` preview (`WILL_ANNOTATE_ONLY` or `WILL_APPLY` with zero mutation)
 * - Non-destructive real import (`ANNOTATION_ONLY` with `indicatorsUpdated === 0`)
 * - Idempotent replay (`alreadyImported: true`, `appliedEntries: 0`)
 * - Viewer `/health?tab=issues` `open-maintenance-handoff-btn` -> `maintenance-handoff-dialog` visibility & clean close
 */
export function assessMaintenanceHandoffRoundTrip(
  obs: MaintenanceHandoffRoundTripObservation,
): MaintenanceHandoffRoundTripAssessment {
  const failures: string[] = [];

  // 1. Public Key JSON + PEM
  const pubKeyStartErrs = failures.length;
  let pinnedPublicKeyB64: string | null = null;
  let pinnedFingerprint: string | null = null;
  let keyId: string | null = null;

  if (obs.publicKeyJson.status !== 200) {
    failures.push(`public-key JSON status=${obs.publicKeyJson.status}`);
  }
  if (!obs.publicKeyJson.noStore) {
    failures.push("public-key JSON missing Cache-Control: no-store");
  }
  if (isRecord(obs.publicKeyJson.body)) {
    const pkBody = obs.publicKeyJson.body;
    if (pkBody.algorithm !== "Ed25519") {
      failures.push(`public-key JSON algorithm=${String(pkBody.algorithm)} (expected Ed25519)`);
    }
    const rawKeyB64 = typeof pkBody.publicKeyB64 === "string" ? pkBody.publicKeyB64.trim() : "";
    const fp = typeof pkBody.keyFingerprintSha256 === "string" ? pkBody.keyFingerprintSha256.trim() : "";
    const kid = typeof pkBody.keyId === "string" ? pkBody.keyId.trim() : "";
    const pemInJson = typeof pkBody.publicKeyPem === "string" ? pkBody.publicKeyPem : "";

    if (!rawKeyB64) {
      failures.push("public-key JSON missing publicKeyB64");
    } else {
      try {
        const computedFp = computeEd25519SpkiFingerprintSha256(rawKeyB64);
        pinnedPublicKeyB64 = rawKeyB64;
        pinnedFingerprint = computedFp;
        if (!HEX64_LOWER_PATTERN.test(fp) || !constantTimeHexEqual(computedFp, fp)) {
          failures.push("public-key JSON keyFingerprintSha256 does not match SPKI DER SHA-256");
        }
        if (!HEX_KEY_ID_PATTERN.test(kid) || !computedFp.startsWith(kid)) {
          failures.push(`public-key JSON keyId (${kid}) does not match fingerprint prefix`);
        } else {
          keyId = kid;
        }
      } catch (err) {
        failures.push(`public-key JSON invalid publicKeyB64: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (!pemInJson) {
      failures.push("public-key JSON missing publicKeyPem");
    } else if (pinnedPublicKeyB64) {
      try {
        const rawFromJsonPem = extractRawEd25519PublicKeyFromPem(pemInJson);
        if (rawFromJsonPem !== pinnedPublicKeyB64) {
          failures.push("public-key JSON publicKeyPem does not match publicKeyB64");
        }
      } catch (err) {
        failures.push(`public-key JSON invalid publicKeyPem: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } else {
    failures.push("public-key JSON body is not an object");
  }

  if (obs.publicKeyPem.status !== 200) {
    failures.push(`public-key PEM status=${obs.publicKeyPem.status}`);
  }
  if (!obs.publicKeyPem.noStore) {
    failures.push("public-key PEM missing Cache-Control: no-store");
  }
  try {
    const rawFromEndpointPem = extractRawEd25519PublicKeyFromPem(obs.publicKeyPem.text);
    if (pinnedPublicKeyB64 && rawFromEndpointPem !== pinnedPublicKeyB64) {
      failures.push("public-key PEM endpoint key does not match public-key JSON publicKeyB64");
    }
  } catch (err) {
    failures.push(`public-key PEM endpoint invalid: ${err instanceof Error ? err.message : String(err)}`);
  }
  const publicKeyOk = failures.length === pubKeyStartErrs;

  // 2. Signed JSON / CSV / QR Handoff Packages + Ed25519 signature verification
  const packagesStartErrs = failures.length;

  if (obs.jsonPackage.status !== 200) {
    failures.push(`handoff JSON package status=${obs.jsonPackage.status}`);
  }
  if (!obs.jsonPackage.noStore) {
    failures.push("handoff JSON package missing Cache-Control: no-store");
  }
  const jsonVerify = verifyHandoffEnvelopeEd25519(obs.jsonPackage.body, pinnedPublicKeyB64);
  if (!jsonVerify.valid) {
    failures.push(`handoff JSON Ed25519 verification failed: ${jsonVerify.reason ?? "unknown"}`);
  } else if (pinnedFingerprint && jsonVerify.keyFingerprintSha256 !== pinnedFingerprint) {
    failures.push("handoff JSON signing key fingerprint does not match site public key");
  }

  if (obs.csvPackage.status !== 200) {
    failures.push(`handoff CSV package status=${obs.csvPackage.status}`);
  }
  if (!obs.csvPackage.noStore) {
    failures.push("handoff CSV package missing Cache-Control: no-store");
  }
  const firstCsvLine = obs.csvPackage.text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  if (firstCsvLine.trim() !== MAINTENANCE_HANDOFF_CSV_HEADER) {
    failures.push(`handoff CSV header mismatch: got "${firstCsvLine.slice(0, 80)}"`);
  }

  if (obs.qrPackage.status !== 200) {
    failures.push(`handoff QR package status=${obs.qrPackage.status}`);
  }
  if (!obs.qrPackage.noStore) {
    failures.push("handoff QR package missing Cache-Control: no-store");
  }
  const qrBody = isRecord(obs.qrPackage.body) ? obs.qrPackage.body : null;
  const qrEnvelopeObj = qrBody && isRecord(qrBody.envelope) ? qrBody.envelope : qrBody;
  const qrVerify = verifyHandoffEnvelopeEd25519(qrEnvelopeObj, pinnedPublicKeyB64);
  if (!qrVerify.valid) {
    failures.push(`handoff QR REST envelope Ed25519 verification failed: ${qrVerify.reason ?? "unknown"}`);
  }
  const packagesOk = failures.length === packagesStartErrs;

  // 3. QR Frame Decode + Parity Check
  const qrParityStartErrs = failures.length;
  let qrFrameCount = 0;
  const rawQrFrames = qrBody && Array.isArray(qrBody.qrFrames) ? qrBody.qrFrames : null;
  if (!rawQrFrames || rawQrFrames.length === 0 || !rawQrFrames.every((f): f is string => typeof f === "string")) {
    failures.push("handoff QR package missing non-empty qrFrames[] string array");
  } else {
    qrFrameCount = rawQrFrames.length;
    const qrMeta = qrBody && isRecord(qrBody.qrMeta) ? qrBody.qrMeta : null;
    if (qrMeta && typeof qrMeta.frameCount === "number" && qrMeta.frameCount !== qrFrameCount) {
      failures.push(`handoff qrMeta.frameCount (${qrMeta.frameCount}) !== qrFrames.length (${qrFrameCount})`);
    }
    if (qrBody && typeof qrBody.frameCount === "number" && qrBody.frameCount !== qrFrameCount) {
      failures.push(`handoff frameCount (${qrBody.frameCount}) !== qrFrames.length (${qrFrameCount})`);
    }
    try {
      const decodedQr = decodeHandoffQrFrames(rawQrFrames);
      if (decodedQr.frameCount !== qrFrameCount) {
        failures.push(`decoded QR frameCount (${decodedQr.frameCount}) !== qrFrames.length (${qrFrameCount})`);
      }
      if (qrMeta && typeof qrMeta.msgId === "string" && decodedQr.msgId !== qrMeta.msgId) {
        failures.push(`decoded QR msgId (${decodedQr.msgId}) !== qrMeta.msgId (${qrMeta.msgId})`);
      }
      const decodedVerify = verifyHandoffEnvelopeEd25519(decodedQr.envelope, pinnedPublicKeyB64);
      if (!decodedVerify.valid) {
        failures.push(`decoded QR wire envelope Ed25519 verification failed: ${decodedVerify.reason ?? "unknown"}`);
      } else if (qrVerify.valid && qrEnvelopeObj) {
        if (decodedQr.envelope.payloadB64 !== qrEnvelopeObj.payloadB64) {
          failures.push("QR decode parity mismatch: decoded payloadB64 differs from REST envelope");
        }
        if (decodedVerify.payloadSha256 !== qrVerify.payloadSha256) {
          failures.push("QR decode parity mismatch: decoded payloadSha256 differs from REST envelope");
        }
        const restSig = isRecord(qrEnvelopeObj.signature) ? qrEnvelopeObj.signature : null;
        const wireSig = isRecord(decodedQr.envelope.signature) ? decodedQr.envelope.signature : null;
        if (!restSig || !wireSig || wireSig.signatureB64 !== restSig.signatureB64) {
          failures.push("QR decode parity mismatch: decoded signatureB64 differs from REST envelope");
        }
        if (decodedVerify.payload?.handoffId !== qrVerify.payload?.handoffId) {
          failures.push("QR decode parity mismatch: decoded handoffId differs from REST envelope");
        }
      }
    } catch (err) {
      failures.push(`handoff QR decode failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const qrParityOk = failures.length === qrParityStartErrs;

  // 4. RBAC (401 unauthenticated, 403 viewer on POST /handoff/import-receipt)
  const rbacStartErrs = failures.length;
  if (!isAuthRejectedStatus(obs.unauthPostImportReceiptStatus)) {
    failures.push(`unauth POST /handoff/import-receipt status=${obs.unauthPostImportReceiptStatus} (expected 401/403/302)`);
  }
  if (obs.unauthGetPublicKeyStatus !== undefined && !isAuthRejectedStatus(obs.unauthGetPublicKeyStatus)) {
    failures.push(`unauth GET /handoff/public-key status=${obs.unauthGetPublicKeyStatus} (expected 401/403/302)`);
  }
  if (obs.unauthGetPackageStatus !== undefined && !isAuthRejectedStatus(obs.unauthGetPackageStatus)) {
    failures.push(`unauth GET /handoff/package status=${obs.unauthGetPackageStatus} (expected 401/403/302)`);
  }
  if (obs.viewerChecksExecuted && obs.viewerPostImportReceiptStatus !== 403) {
    failures.push(
      `viewer POST /handoff/import-receipt status=${String(obs.viewerPostImportReceiptStatus)} (expected 403)`,
    );
  }
  const rbacOk = failures.length === rbacStartErrs;

  // 5. dryRun: true preview (WILL_ANNOTATE_ONLY or WILL_APPLY with zero mutation)
  const dryRunStartErrs = failures.length;
  if (obs.dryRunImport.status !== 200) {
    failures.push(`dryRun POST /handoff/import-receipt status=${obs.dryRunImport.status}`);
  }
  if (!obs.dryRunImport.noStore) {
    failures.push("dryRun POST /handoff/import-receipt missing Cache-Control: no-store");
  }
  if (isRecord(obs.dryRunImport.body)) {
    const dr = obs.dryRunImport.body;
    if (dr.schema !== SERVICE_RECEIPT_SCHEMA || dr.version !== MAINTENANCE_HANDOFF_VERSION) {
      failures.push(`dryRun schema/version invalid: ${String(dr.schema)} v${String(dr.version)}`);
    }
    if (dr.receiptId !== obs.receiptId) {
      failures.push(`dryRun receiptId=${String(dr.receiptId)} (expected ${obs.receiptId})`);
    }
    if (dr.dryRun !== true) {
      failures.push(`dryRun.dryRun=${String(dr.dryRun)} (expected true)`);
    }
    if (dr.alreadyImported !== false) {
      failures.push(`dryRun.alreadyImported=${String(dr.alreadyImported)} (expected false)`);
    }
    if (dr.appliedEntries !== 0 || dr.annotationsCreated !== 0 || dr.indicatorsUpdated !== 0) {
      failures.push(
        `dryRun reported non-zero mutations: applied=${String(dr.appliedEntries)} ann=${String(dr.annotationsCreated)} ind=${String(dr.indicatorsUpdated)}`,
      );
    }
    if (dr.unmatchedEntries !== 0) {
      failures.push(`dryRun.unmatchedEntries=${String(dr.unmatchedEntries)} (expected 0)`);
    }
    if (!Array.isArray(dr.results) || dr.results.length === 0) {
      failures.push("dryRun.results must be a non-empty array");
    } else {
      for (let i = 0; i < dr.results.length; i++) {
        const entry = dr.results[i];
        if (!isRecord(entry)) {
          failures.push(`dryRun.results[${i}] must be an object`);
          continue;
        }
        if (entry.status !== "WILL_ANNOTATE_ONLY" && entry.status !== "WILL_APPLY") {
          failures.push(`dryRun.results[${i}].status=${String(entry.status)} (expected WILL_ANNOTATE_ONLY or WILL_APPLY)`);
        }
        if (entry.annotationId !== null && entry.annotationId !== undefined) {
          failures.push(`dryRun.results[${i}].annotationId must be null (got ${String(entry.annotationId)})`);
        }
      }
    }
  } else {
    failures.push("dryRun response body is not an object");
  }
  const dryRunOk = failures.length === dryRunStartErrs;

  // 6. Non-destructive real import (ANNOTATION_ONLY canary -> indicatorsUpdated === 0)
  const realImportStartErrs = failures.length;
  let createdAnnotationId: string | null = null;
  if (obs.realImport.status !== 200) {
    failures.push(`real POST /handoff/import-receipt status=${obs.realImport.status}`);
  }
  if (!obs.realImport.noStore) {
    failures.push("real POST /handoff/import-receipt missing Cache-Control: no-store");
  }
  if (isRecord(obs.realImport.body)) {
    const ri = obs.realImport.body;
    if (ri.schema !== SERVICE_RECEIPT_SCHEMA || ri.version !== MAINTENANCE_HANDOFF_VERSION) {
      failures.push(`realImport schema/version invalid: ${String(ri.schema)} v${String(ri.version)}`);
    }
    if (ri.receiptId !== obs.receiptId) {
      failures.push(`realImport receiptId=${String(ri.receiptId)} (expected ${obs.receiptId})`);
    }
    if (ri.dryRun !== false) {
      failures.push(`realImport.dryRun=${String(ri.dryRun)} (expected false)`);
    }
    if (ri.alreadyImported !== false) {
      failures.push(`realImport.alreadyImported=${String(ri.alreadyImported)} (expected false)`);
    }
    if (!isNonNegativeInteger(ri.appliedEntries) || ri.appliedEntries < 1) {
      failures.push(`realImport.appliedEntries=${String(ri.appliedEntries)} (expected >= 1)`);
    }
    if (!isNonNegativeInteger(ri.annotationsCreated) || ri.annotationsCreated < 1) {
      failures.push(`realImport.annotationsCreated=${String(ri.annotationsCreated)} (expected >= 1)`);
    }
    if (ri.indicatorsUpdated !== 0) {
      failures.push(`realImport.indicatorsUpdated=${String(ri.indicatorsUpdated)} (expected 0 for ANNOTATION_ONLY canary)`);
    }
    if (ri.unmatchedEntries !== 0) {
      failures.push(`realImport.unmatchedEntries=${String(ri.unmatchedEntries)} (expected 0)`);
    }
    if (!Array.isArray(ri.results) || ri.results.length === 0) {
      failures.push("realImport.results must be a non-empty array");
    } else {
      const first = ri.results[0];
      if (!isRecord(first)) {
        failures.push("realImport.results[0] must be an object");
      } else {
        if (first.status !== "ANNOTATED_ONLY") {
          failures.push(`realImport.results[0].status=${String(first.status)} (expected ANNOTATED_ONLY)`);
        }
        if (first.resolutionAction !== "ANNOTATION_ONLY") {
          failures.push(`realImport.results[0].resolutionAction=${String(first.resolutionAction)} (expected ANNOTATION_ONLY)`);
        }
        if (isNonEmptyString(first.annotationId)) {
          createdAnnotationId = first.annotationId.trim();
        } else {
          failures.push("realImport.results[0].annotationId missing");
        }
      }
    }
  } else {
    failures.push("realImport response body is not an object");
  }
  const realImportOk = failures.length === realImportStartErrs;

  // 7. Idempotent replay (alreadyImported: true, appliedEntries: 0, zero duplicate mutations)
  const replayStartErrs = failures.length;
  if (obs.replayImport.status !== 200) {
    failures.push(`replay POST /handoff/import-receipt status=${obs.replayImport.status}`);
  }
  if (!obs.replayImport.noStore) {
    failures.push("replay POST /handoff/import-receipt missing Cache-Control: no-store");
  }
  if (isRecord(obs.replayImport.body)) {
    const rp = obs.replayImport.body;
    if (rp.schema !== SERVICE_RECEIPT_SCHEMA || rp.version !== MAINTENANCE_HANDOFF_VERSION) {
      failures.push(`replay schema/version invalid: ${String(rp.schema)} v${String(rp.version)}`);
    }
    if (rp.receiptId !== obs.receiptId) {
      failures.push(`replay receiptId=${String(rp.receiptId)} (expected ${obs.receiptId})`);
    }
    if (rp.alreadyImported !== true) {
      failures.push(`replay.alreadyImported=${String(rp.alreadyImported)} (expected true)`);
    }
    if (rp.appliedEntries !== 0) {
      failures.push(`replay.appliedEntries=${String(rp.appliedEntries)} (expected 0)`);
    }
    if (rp.annotationsCreated !== 0 || rp.indicatorsUpdated !== 0) {
      failures.push(
        `replay mutated state: annotationsCreated=${String(rp.annotationsCreated)} indicatorsUpdated=${String(rp.indicatorsUpdated)}`,
      );
    }
    if (isRecord(rp.originalImport) && rp.originalImport.receiptId !== obs.receiptId) {
      failures.push(`replay.originalImport.receiptId=${String(rp.originalImport.receiptId)} (expected ${obs.receiptId})`);
    }
  } else {
    failures.push("replay response body is not an object");
  }
  const replayOk = failures.length === replayStartErrs;

  // 8. UI open-maintenance-handoff-btn -> maintenance-handoff-dialog visibility & clean close
  const uiStartErrs = failures.length;
  if (!obs.ui.openBtnVisible) {
    failures.push("UI open-maintenance-handoff-btn not visible on /health?tab=issues");
  }
  if (!obs.ui.dialogVisible) {
    failures.push("UI maintenance-handoff-dialog did not open");
  }
  if (obs.ui.signedChipVisible === false) {
    failures.push("UI handoff-signed-chip not visible inside maintenance-handoff-dialog");
  }
  if (obs.ui.qrImageVisible === false) {
    failures.push("UI handoff-qr-image not visible inside maintenance-handoff-dialog");
  }
  if (!obs.ui.dialogClosed) {
    failures.push("UI maintenance-handoff-dialog did not close cleanly");
  }
  if (obs.ui.newPageErrors !== undefined && obs.ui.newPageErrors !== 0) {
    failures.push(`UI raised ${obs.ui.newPageErrors} page error(s) while opening maintenance-handoff-dialog`);
  }
  const uiOk = failures.length === uiStartErrs;

  const summary = [
    `pubKey=${publicKeyOk}(keyId=${keyId ?? "missing"})`,
    `packages=${packagesOk}`,
    `qrParity=${qrParityOk}(frames=${qrFrameCount})`,
    `rbac=${rbacOk}(unauth=${obs.unauthPostImportReceiptStatus},viewer=${obs.viewerChecksExecuted ? String(obs.viewerPostImportReceiptStatus ?? "missing") : "skipped"})`,
    `dryRun=${dryRunOk}`,
    `realImport=${realImportOk}(receiptId=${obs.receiptId})`,
    `replay=${replayOk}`,
    `ui=${uiOk}(btn=${obs.ui.openBtnVisible},dialog=${obs.ui.dialogVisible},closed=${obs.ui.dialogClosed})`,
  ].join("; ");

  return {
    passed: failures.length === 0,
    publicKeyOk,
    packagesOk,
    qrParityOk,
    rbacOk,
    dryRunOk,
    realImportOk,
    replayOk,
    uiOk,
    keyId,
    qrFrameCount,
    createdAnnotationId,
    summary,
    failures,
  };
}

// ============================================================================
// 5. OSCAR v4.1.2 ISA-101 High-Performance HMI Refinements
//    (Check Engine / Events-first /lane-view layout, 24h local-time Diurnal
//     Profile + collapsed matrix <details>, and GlobalActiveAlarmBanner dual
//     Watch Live + Alarm Queue routing)
// ============================================================================

export interface LaneViewDiurnalProfileObservation {
  /** Whether `lane-diurnal-heatmap` rendered (false when the lane has no diurnal rollup buckets yet). */
  present: boolean;
  summaryBadgeVisible?: boolean;
  summaryBadgeText?: string;
  profileChartVisible?: boolean;
  timezoneToggleVisible?: boolean;
  defaultLocalPressed?: boolean;
  defaultUtcPressed?: boolean;
  afterUtcClickUtcPressed?: boolean;
  afterUtcClickLocalPressed?: boolean;
  afterLocalClickLocalPressed?: boolean;
  afterLocalClickUtcPressed?: boolean;
  advancedMatrixVisible?: boolean;
  advancedMatrixInitiallyOpen?: boolean | null;
  advancedMatrixOpenAfterClick?: boolean | null;
  advancedMatrixOpenAfterSecondClick?: boolean | null;
}

export interface LaneViewIsa101HmiObservation {
  sectionVisible: boolean;
  eventsTop: number | null;
  healthSectionTop: number | null;
  checkEngineBannerVisible: boolean;
  checkEngineBannerTop?: number | null;
  toggleVisible: boolean;
  initialExpanded: boolean | null;
  expandedAfterToggle?: boolean | null;
  nominalSummaryVisible?: boolean;
  diurnal: LaneViewDiurnalProfileObservation;
  seasonalAnalysisExpected?: boolean;
  seasonalCardVisible?: boolean;
  newPageErrors: number;
}

export interface LaneViewIsa101HmiAssessment {
  passed: boolean;
  layoutOrderOk: boolean;
  checkEngineOrCollapsedOk: boolean;
  diurnalChecked: boolean;
  diurnalOk: boolean;
  seasonalCardChecked: boolean;
  seasonalCardOk: boolean;
  zeroPageErrors: boolean;
  mode: "degraded" | "nominal";
  failures: string[];
  summary: string;
}

/**
 * Assess OSCAR v4.1.2 ISA-101 High-Performance HMI refinements on `/lane-view`:
 *  1. Lane Events/Faults table renders above `lane-long-term-health-section`
 *     (`eventsTop < healthSectionTop`), and when degraded, `lane-check-engine-banner`
 *     renders above the Events/Faults table (`checkEngineBannerTop < eventsTop`).
 *  2. Degraded lanes with active MAINTENANCE/CRITICAL indicators surface
 *     `lane-check-engine-banner` and auto-expand `lane-long-term-health-toggle`;
 *     nominal lanes collapse by default (`aria-expanded="false"`) and expand cleanly
 *     when clicking `lane-long-term-health-toggle`.
 *  3. Once expanded, if `lane-diurnal-heatmap` is present (lane has diurnal rollup data),
 *     it renders `diurnal-summary-badge`, `diurnal-profile-chart`, `diurnal-timezone-toggle`
 *     (defaults to Local, switches cleanly to UTC and back to Local), and
 *     `diurnal-advanced-matrix` (`<details>` starts closed `[open]` absent, opens cleanly
 *     on `<summary>` click, and closes cleanly on second click).
 *  4. Zero new `viewer-page` JS errors throughout.
 */
export function assessLaneViewIsa101Hmi(
  obs: LaneViewIsa101HmiObservation,
): LaneViewIsa101HmiAssessment {
  const failures: string[] = [];
  const mode: "degraded" | "nominal" = obs.checkEngineBannerVisible ? "degraded" : "nominal";

  if (!obs.sectionVisible) {
    failures.push("lane-long-term-health-section not visible");
  }

  // 1. Vertical ISA-101 layout hierarchy
  const layoutStart = failures.length;
  const eventsTopValid = typeof obs.eventsTop === "number" && Number.isFinite(obs.eventsTop);
  const healthTopValid = typeof obs.healthSectionTop === "number" && Number.isFinite(obs.healthSectionTop);
  if (!eventsTopValid) {
    failures.push("Lane Events/Faults table vertical position unavailable");
  }
  if (!healthTopValid) {
    failures.push("lane-long-term-health-section vertical position unavailable");
  }
  if (eventsTopValid && healthTopValid && !(obs.eventsTop! < obs.healthSectionTop!)) {
    failures.push(
      `ISA-101 layout regression: Lane Events/Faults table (top=${Math.round(obs.eventsTop!)}) is not above lane-long-term-health-section (top=${Math.round(obs.healthSectionTop!)})`,
    );
  }
  if (obs.checkEngineBannerVisible) {
    const bannerTopValid =
      typeof obs.checkEngineBannerTop === "number" && Number.isFinite(obs.checkEngineBannerTop);
    if (!bannerTopValid) {
      failures.push("lane-check-engine-banner vertical position unavailable");
    } else if (eventsTopValid && !(obs.checkEngineBannerTop! < obs.eventsTop!)) {
      failures.push(
        `ISA-101 layout regression: lane-check-engine-banner (top=${Math.round(obs.checkEngineBannerTop!)}) is not above Lane Events/Faults table (top=${Math.round(obs.eventsTop!)})`,
      );
    }
  }
  const layoutOrderOk = failures.length === layoutStart;

  // 2. Check Engine banner (degraded) OR collapsed-by-default toggle (nominal) -> expand cleanly
  const collapseStart = failures.length;
  if (!obs.toggleVisible) {
    failures.push("lane-long-term-health-toggle not visible");
  } else if (obs.checkEngineBannerVisible) {
    if (obs.initialExpanded !== true) {
      failures.push(
        `degraded lane with Check Engine banner expected lane-long-term-health-toggle aria-expanded="true", got ${String(obs.initialExpanded)}`,
      );
    }
  } else {
    if (obs.initialExpanded !== false) {
      failures.push(
        `nominal lane expected lane-long-term-health-toggle aria-expanded="false" by default, got ${String(obs.initialExpanded)}`,
      );
    }
    if (obs.expandedAfterToggle !== true) {
      failures.push(
        `clicking lane-long-term-health-toggle did not expand section (aria-expanded=${String(obs.expandedAfterToggle)})`,
      );
    }
  }
  const checkEngineOrCollapsedOk = failures.length === collapseStart;

  // 3. Expanded 24h Diurnal Profile (when lane has diurnal rollup data)
  const diurnalChecked = obs.diurnal.present;
  const diurnalStart = failures.length;
  if (obs.diurnal.present) {
    if (obs.diurnal.summaryBadgeVisible !== true) {
      failures.push("diurnal-summary-badge not visible");
    } else if (
      obs.diurnal.summaryBadgeText !== undefined &&
      obs.diurnal.summaryBadgeText.trim().length === 0
    ) {
      failures.push("diurnal-summary-badge text is empty");
    }

    if (obs.diurnal.profileChartVisible !== true) {
      failures.push("diurnal-profile-chart not visible");
    }

    if (obs.diurnal.timezoneToggleVisible !== true) {
      failures.push("diurnal-timezone-toggle not visible");
    } else {
      if (obs.diurnal.defaultLocalPressed !== true || obs.diurnal.defaultUtcPressed === true) {
        failures.push(
          `diurnal-timezone-toggle did not default to Local (local=${String(obs.diurnal.defaultLocalPressed)}, utc=${String(obs.diurnal.defaultUtcPressed)})`,
        );
      }
      if (obs.diurnal.afterUtcClickUtcPressed !== true || obs.diurnal.afterUtcClickLocalPressed === true) {
        failures.push(
          `diurnal-timezone-toggle did not toggle cleanly to UTC (utc=${String(obs.diurnal.afterUtcClickUtcPressed)}, local=${String(obs.diurnal.afterUtcClickLocalPressed)})`,
        );
      }
      if (obs.diurnal.afterLocalClickLocalPressed !== true || obs.diurnal.afterLocalClickUtcPressed === true) {
        failures.push(
          `diurnal-timezone-toggle did not toggle cleanly back to Local (local=${String(obs.diurnal.afterLocalClickLocalPressed)}, utc=${String(obs.diurnal.afterLocalClickUtcPressed)})`,
        );
      }
    }

    if (obs.diurnal.advancedMatrixVisible !== true) {
      failures.push("diurnal-advanced-matrix not visible");
    } else if (obs.diurnal.advancedMatrixInitiallyOpen !== false) {
      failures.push(
        `diurnal-advanced-matrix <details> must start closed ([open] absent), got open=${String(obs.diurnal.advancedMatrixInitiallyOpen)}`,
      );
    } else {
      if (obs.diurnal.advancedMatrixOpenAfterClick !== true) {
        failures.push(
          `diurnal-advanced-matrix <details> did not open on <summary> click (open=${String(obs.diurnal.advancedMatrixOpenAfterClick)})`,
        );
      }
      if (obs.diurnal.advancedMatrixOpenAfterSecondClick !== false) {
        failures.push(
          `diurnal-advanced-matrix <details> did not close cleanly on second <summary> click (open=${String(obs.diurnal.advancedMatrixOpenAfterSecondClick)})`,
        );
      }
    }
  }
  const diurnalOk = failures.length === diurnalStart;

  // 4. Expanded Seasonal & Year-over-Year Analysis card (when seasonalAnalysis is returned by API)
  const seasonalCardChecked = obs.seasonalAnalysisExpected === true;
  const seasonalStart = failures.length;
  if (seasonalCardChecked && obs.seasonalCardVisible !== true) {
    failures.push("seasonal-yoy-analysis-card not visible despite seasonalAnalysis present in lane trends API");
  }
  const seasonalCardOk = failures.length === seasonalStart;

  // 5. Zero new viewer-page JS errors
  const zeroPageErrors = obs.newPageErrors === 0;
  if (!zeroPageErrors) {
    failures.push(`raised ${obs.newPageErrors} new viewer-page JS error(s)`);
  }

  const fmtTop = (v: number | null | undefined): string =>
    typeof v === "number" && Number.isFinite(v) ? `${Math.round(v)}px` : "none";

  const diurnalSummary = obs.diurnal.present
    ? `present(badge=${String(obs.diurnal.summaryBadgeVisible)},chart=${String(obs.diurnal.profileChartVisible)},` +
      `tz=${String(obs.diurnal.defaultLocalPressed)}->utc:${String(obs.diurnal.afterUtcClickUtcPressed)}->local:${String(obs.diurnal.afterLocalClickLocalPressed)},` +
      `matrixOpen=${String(obs.diurnal.advancedMatrixInitiallyOpen)}->${String(obs.diurnal.advancedMatrixOpenAfterClick)}->${String(obs.diurnal.advancedMatrixOpenAfterSecondClick)})`
    : "absent(no-rollup-data)";

  const summary = [
    `mode=${mode}`,
    `section=${obs.sectionVisible}`,
    `layout(bannerTop=${fmtTop(obs.checkEngineBannerTop)},eventsTop=${fmtTop(obs.eventsTop)},healthTop=${fmtTop(obs.healthSectionTop)},ok=${layoutOrderOk})`,
    `toggle(visible=${obs.toggleVisible},initialExpanded=${String(obs.initialExpanded)},afterClick=${String(obs.expandedAfterToggle ?? obs.initialExpanded)},ok=${checkEngineOrCollapsedOk})`,
    `diurnal=${diurnalSummary}`,
    ...(seasonalCardChecked ? [`seasonalCard=${String(obs.seasonalCardVisible)}`] : []),
    `newPageErrors=${obs.newPageErrors}`,
    ...(failures.length > 0 ? [`failures=${failures.join(" | ")}`] : []),
  ].join("; ");

  return {
    passed: failures.length === 0,
    layoutOrderOk,
    checkEngineOrCollapsedOk,
    diurnalChecked,
    diurnalOk,
    seasonalCardChecked,
    seasonalCardOk,
    zeroPageErrors,
    mode,
    failures,
    summary,
  };
}

/** Return true if a same-origin relative href routes to `/lane-view` (optional trailing slash & query). */
export function isRelativeLaneViewHref(href: string | null | undefined): boolean {
  if (!isNonEmptyString(href)) return false;
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  try {
    const parsed = new URL(trimmed, "https://portal.example.test");
    if (parsed.origin !== "https://portal.example.test") return false;
    const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
    return normalizedPath === "/lane-view";
  } catch {
    return false;
  }
}

/** Return true if a same-origin relative href routes to the Dashboard Alarm Queue (`/`, optionally with `?view=...`). */
export function isDashboardQueueHref(href: string | null | undefined): boolean {
  if (!isNonEmptyString(href)) return false;
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  try {
    const parsed = new URL(trimmed, "https://portal.example.test");
    if (parsed.origin !== "https://portal.example.test") return false;
    const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
    return normalizedPath === "/";
  } catch {
    return false;
  }
}

function isRelativeEventDetailsHref(href: string | null | undefined): boolean {
  if (!href || typeof href !== "string") return false;
  try {
    const u = new URL(href, "https://oscar.local");
    return u.origin === "https://oscar.local" &&
      (u.pathname === "/event-details" || u.pathname === "/event-details/");
  } catch {
    return false;
  }
}

export interface GlobalActiveAlarmBannerObservation {
  bannerVisible: boolean;
  openLaneBtnVisible: boolean;
  openLaneHref?: string | null;
  openQueueBtnVisible: boolean;
  openQueueHref?: string | null;
  openEventBtnVisible?: boolean;
  openEventHref?: string | null;
  requireEventDetailsMode?: boolean | undefined;
  requirePostOccupancyMultiPillMode?: boolean | undefined;
  pillCount?: number | undefined;
  settingsTogglePresent?: boolean | undefined;
  settingsToggleHidesBanner?: boolean | undefined;
  newPageErrors?: number | undefined;
}

export interface GlobalActiveAlarmBannerAssessment {
  passed: boolean;
  bannerCaptured: boolean;
  openLaneOk: boolean;
  openQueueOk: boolean;
  openEventOk?: boolean;
  failures: string[];
  summary: string;
}

/**
 * Assess `GlobalActiveAlarmBanner` routing:
 * - On v4.5.7+ (post-occupancy multi-pill mode): fires only after a non-downgraded occupancy
 *   event completes, displays clickable `/event-details?...` pill(s) with no mid-transit
 *   `Watch Live` (`/lane-view`) or `Alarm Queue` button, and can be disabled from Navbar Settings.
 * - On v4.1.3–v4.5.6 (two-phase mode): shows `global-alarm-open-lane-btn` (`Watch Live` -> `/lane-view?...`)
 *   while the alarm is completing, then switches to `global-alarm-open-event-btn`
 *   (`Inspect Alarm` -> `/event-details?...`) once the alarm event is available, with no redundant
 *   `Alarm Queue` button.
 * - On v4.1.2 (legacy dual-action mode): when `openEventBtnVisible` is absent/false and
 *   `requireEventDetailsMode` is not enabled, validates `global-alarm-open-lane-btn` and
 *   `global-alarm-open-queue-btn`.
 */
export function assessGlobalActiveAlarmBanner(
  obs: GlobalActiveAlarmBannerObservation,
): GlobalActiveAlarmBannerAssessment {
  const failures: string[] = [];
  if (obs.newPageErrors !== undefined && obs.newPageErrors !== 0) {
    failures.push(`raised ${obs.newPageErrors} new viewer-page JS error(s)`);
  }

  if (obs.requirePostOccupancyMultiPillMode && obs.settingsTogglePresent === false) {
    failures.push("toggle-alarm-banner missing from Navbar Settings menu");
  }

  if (!obs.bannerVisible) {
    return {
      passed: failures.length === 0,
      bannerCaptured: false,
      openLaneOk: true,
      openQueueOk: true,
      openEventOk: true,
      failures,
      summary: [
        "bannerVisible=false (brief live alarm already cleared before DOM capture; non-blocking)",
        ...(obs.settingsTogglePresent !== undefined ? [`settingsToggle(present=${obs.settingsTogglePresent})`] : []),
        ...(obs.newPageErrors !== undefined ? [`newPageErrors=${obs.newPageErrors}`] : []),
        ...(failures.length > 0 ? [`failures=${failures.join(" | ")}`] : []),
      ].join("; "),
    };
  }

  const postOccupancyMode = Boolean(obs.requirePostOccupancyMultiPillMode);
  const eventMode = postOccupancyMode || Boolean(obs.openEventBtnVisible) || Boolean(obs.requireEventDetailsMode);
  if (eventMode) {
    let openEventOk = true;
    let openLaneOk = true;
    if (postOccupancyMode) {
      if (!obs.openEventBtnVisible) {
        failures.push("global-alarm-open-event-btn (/event-details pill) not visible on post-occupancy global-active-alarm-banner");
        openEventOk = false;
      } else if (obs.openEventHref !== undefined && !isRelativeEventDetailsHref(obs.openEventHref)) {
        failures.push(`global-alarm-open-event-btn href invalid: ${String(obs.openEventHref)}`);
        openEventOk = false;
      }
      if (obs.openLaneBtnVisible) {
        failures.push("legacy global-alarm-open-lane-btn (Watch Live) must not appear on v4.5.7+ post-occupancy alarm banner");
        openLaneOk = false;
      }
      if (obs.pillCount !== undefined && obs.pillCount < 1) {
        failures.push(`expected >= 1 clickable alarm pill, observed ${obs.pillCount}`);
        openEventOk = false;
      }
      if (obs.settingsToggleHidesBanner === false) {
        failures.push("disabling toggle-alarm-banner in Settings did not hide global-active-alarm-banner");
      }
    } else if (obs.openEventBtnVisible) {
      if (obs.openEventHref !== undefined && !isRelativeEventDetailsHref(obs.openEventHref)) {
        failures.push(`global-alarm-open-event-btn href invalid: ${String(obs.openEventHref)}`);
        openEventOk = false;
      }
      if (obs.openLaneBtnVisible) {
        failures.push("global-alarm-open-lane-btn must be replaced once global-alarm-open-event-btn is available");
        openLaneOk = false;
      }
    } else if (obs.openLaneBtnVisible) {
      if (obs.openLaneHref !== undefined && !isRelativeLaneViewHref(obs.openLaneHref)) {
        failures.push(`global-alarm-open-lane-btn href invalid: ${String(obs.openLaneHref)}`);
        openLaneOk = false;
      }
    } else {
      failures.push("neither global-alarm-open-event-btn nor global-alarm-open-lane-btn is visible on global-active-alarm-banner");
      openEventOk = false;
      openLaneOk = false;
    }
    const openQueueOk = !obs.openQueueBtnVisible;
    if (!openQueueOk) {
      failures.push("redundant global-alarm-open-queue-btn must not appear in Event Details banner mode");
    }
    return {
      passed: failures.length === 0,
      bannerCaptured: true,
      openLaneOk,
      openQueueOk,
      openEventOk,
      failures,
      summary: [
        "bannerVisible=true",
        `openEvent(visible=${Boolean(obs.openEventBtnVisible)},href=${String(obs.openEventHref ?? "n/a")},ok=${openEventOk})`,
        `openLane(visible=${obs.openLaneBtnVisible},href=${String(obs.openLaneHref ?? "n/a")},ok=${openLaneOk})`,
        `openQueue(visible=${obs.openQueueBtnVisible},ok=${openQueueOk})`,
        ...(obs.pillCount !== undefined ? [`pills=${obs.pillCount}`] : []),
        ...(obs.settingsTogglePresent !== undefined
          ? [`settingsToggle(present=${obs.settingsTogglePresent},hidesBanner=${String(obs.settingsToggleHidesBanner ?? "n/a")})`]
          : []),
        ...(obs.newPageErrors !== undefined ? [`newPageErrors=${obs.newPageErrors}`] : []),
        ...(failures.length > 0 ? [`failures=${failures.join(" | ")}`] : []),
      ].join("; "),
    };
  }

  const laneStart = failures.length;
  if (!obs.openLaneBtnVisible) {
    failures.push("global-alarm-open-lane-btn (Watch Live) not visible on global-active-alarm-banner");
  } else if (obs.openLaneHref !== undefined && !isRelativeLaneViewHref(obs.openLaneHref)) {
    failures.push(`global-alarm-open-lane-btn href invalid: ${String(obs.openLaneHref)}`);
  }
  const openLaneOk = failures.length === laneStart;

  const queueStart = failures.length;
  if (!obs.openQueueBtnVisible) {
    failures.push("global-alarm-open-queue-btn (Alarm Queue) not visible on global-active-alarm-banner");
  } else if (obs.openQueueHref !== undefined && !isDashboardQueueHref(obs.openQueueHref)) {
    failures.push(`global-alarm-open-queue-btn href invalid: ${String(obs.openQueueHref)}`);
  }
  const openQueueOk = failures.length === queueStart;

  return {
    passed: failures.length === 0,
    bannerCaptured: true,
    openLaneOk,
    openQueueOk,
    openEventOk: true,
    failures,
    summary: [
      "bannerVisible=true",
      `openLane(visible=${obs.openLaneBtnVisible},href=${String(obs.openLaneHref ?? "n/a")},ok=${openLaneOk})`,
      `openQueue(visible=${obs.openQueueBtnVisible},href=${String(obs.openQueueHref ?? "n/a")},ok=${openQueueOk})`,
      ...(obs.newPageErrors !== undefined ? [`newPageErrors=${obs.newPageErrors}`] : []),
      ...(failures.length > 0 ? [`failures=${failures.join(" | ")}`] : []),
    ].join("; "),
  };
}

// =============================================================================
// v4.3.1 Regression Oracles (#223, #224, #225)
// =============================================================================

export const BACKEND_STRIPPED_INTERNAL_METRIC_KEYS: readonly string[] = [
  "affectedChannels",
  "brownouts",
  "channelDetail",
  "detail",
  "diskBurnRate",
  "nicDegraded",
  "outageBursts",
  "shiftDetail",
  "smartWear",
  "tlsExpiry",
  "uffSmbIssue",
];

export interface DiagnosticsLabelAndMetricIntegrityResult {
  valid: boolean;
  indicatorsChecked: number;
  fleetRowsChecked: number;
  mobileUnitsChecked: number;
  violations: string[];
  summary: string;
}

/**
 * Validate v4.3.1+ backend label resolution, stripped-key hygiene, and rate-metric
 * integrity across `GET /sensorhub/oscar/diagnostics/subsystems` (#224, #225).
 */
export function validateDiagnosticsLabelAndMetricIntegrity(
  payload: unknown,
): DiagnosticsLabelAndMetricIntegrityResult {
  if (!isRecord(payload)) {
    return {
      valid: false,
      indicatorsChecked: 0,
      fleetRowsChecked: 0,
      mobileUnitsChecked: 0,
      violations: ["subsystems payload is not an object"],
      summary: "valid=false; violations=subsystems payload is not an object",
    };
  }

  const strippedSet = new Set(BACKEND_STRIPPED_INTERNAL_METRIC_KEYS);
  const violations: string[] = [];
  let indicatorsChecked = 0;
  let fleetRowsChecked = 0;
  let mobileUnitsChecked = 0;

  if (Array.isArray(payload.indicators)) {
    for (let i = 0; i < payload.indicators.length; i++) {
      const ind = payload.indicators[i];
      if (!isRecord(ind)) continue;
      indicatorsChecked++;
      const dtc = typeof ind.dtcCode === "string" ? ind.dtcCode.trim() : "";
      const targetLabel = typeof ind.targetLabel === "string" ? ind.targetLabel.trim() : "";
      if (/^urn:/i.test(targetLabel)) {
        violations.push(`indicators[${i}] (${dtc}) leaked raw URN targetLabel=${targetLabel}`);
      }
      if (isRecord(ind.metrics)) {
        for (const key of Object.keys(ind.metrics)) {
          if (strippedSet.has(key)) {
            violations.push(`indicators[${i}] (${dtc}) leaked stripped internal metric key "${key}"`);
          }
        }
      }
      if (dtc === "DIAG-HOST-STORAGE-THERMAL" && ind.state === "ACTIVE") {
        const rate = typeof ind.currentRateMetric === "number" ? ind.currentRateMetric : NaN;
        if (!Number.isFinite(rate) || rate <= 0) {
          violations.push(`indicators[${i}] (DIAG-HOST-STORAGE-THERMAL) active indicator has non-positive currentRateMetric=${String(ind.currentRateMetric)}`);
        }
      }
    }
  }

  const fleetMatrix = isRecord(payload.fleetMatrix) ? payload.fleetMatrix : null;
  if (fleetMatrix && Array.isArray(fleetMatrix.rows)) {
    for (let i = 0; i < fleetMatrix.rows.length; i++) {
      const row = fleetMatrix.rows[i];
      if (!isRecord(row)) continue;
      fleetRowsChecked++;
      const label = typeof row.label === "string" ? row.label.trim() : "";
      if (/^urn:/i.test(label)) {
        violations.push(`fleetMatrix.rows[${i}] leaked raw URN label=${label}`);
      }
    }
  }

  if (Array.isArray(payload.mobileUnits)) {
    for (let i = 0; i < payload.mobileUnits.length; i++) {
      const unit = payload.mobileUnits[i];
      if (!isRecord(unit)) continue;
      mobileUnitsChecked++;
      const label = typeof unit.label === "string" ? unit.label.trim() : "";
      if (/^urn:/i.test(label)) {
        violations.push(`mobileUnits[${i}] leaked raw URN label=${label}`);
      }
    }
  }

  const valid = violations.length === 0;
  const shown = violations.slice(0, 6);
  return {
    valid,
    indicatorsChecked,
    fleetRowsChecked,
    mobileUnitsChecked,
    violations,
    summary: [
      `valid=${valid}`,
      `indicators=${indicatorsChecked}`,
      `fleetRows=${fleetRowsChecked}`,
      `mobileUnits=${mobileUnitsChecked}`,
      ...(shown.length > 0 ? [`violations(${violations.length})=${shown.join(" | ")}`] : []),
    ].join("; "),
  };
}

export interface RenderedDiagnosticsTelemetryFidelityResult {
  passed: boolean;
  cardsChecked: number;
  violations: string[];
  summary: string;
}

/**
 * Cross-check rendered `/health?tab=issues` English cards against backend `metrics`
 * to prevent #224 regressions (e.g., false SMART NVMe 0.0% warnings when `nvmeIssue === false`
 * or nonsensical `"host NIC link 1000 Mbps with 0 errors in 24h"` without drops/flaps).
 */
export function assessRenderedDiagnosticsTelemetryFidelity(
  payload: unknown,
  cards: readonly DiagnosticsCardUiSample[],
): RenderedDiagnosticsTelemetryFidelityResult {
  const violations: string[] = [];
  const indicatorsById = new Map<string, Record<string, unknown>>();
  if (isRecord(payload) && Array.isArray(payload.indicators)) {
    for (const ind of payload.indicators) {
      if (isRecord(ind) && typeof ind.indicatorId === "string" && ind.indicatorId.trim().length > 0) {
        indicatorsById.set(ind.indicatorId.trim(), ind);
      }
    }
  }

  for (const card of cards) {
    const id = card.testId.startsWith("dtc-card-") ? card.testId.slice("dtc-card-".length) : "";
    const ind = id ? indicatorsById.get(id) : undefined;
    const text = `${card.headlineText}\n${card.visibleText}`;
    if (!ind || !isRecord(ind.metrics)) continue;
    const dtc = typeof ind.dtcCode === "string" ? ind.dtcCode : "";
    const metrics = ind.metrics;

    if (dtc === "DIAG-HOST-STORAGE-THERMAL" && metrics.nvmeIssue === false) {
      if (/SMART health warning|NVMe wear\s+0\.0%/i.test(text)) {
        violations.push(`${card.testId}: rendered false SMART/NVMe wear warning while metrics.nvmeIssue=false`);
      }
    }
    if (dtc === "DIAG-NET-CORRELATED-DROP" && metrics.nicIssue === true && metrics.nicErrors24h === 0) {
      if (/host NIC link \d+ Mbps with 0 errors in 24h/i.test(text)) {
        violations.push(`${card.testId}: rendered misleading "with 0 errors in 24h" copy without actual NIC drop/flap/downgrade reason`);
      }
    }
  }

  const passed = violations.length === 0;
  return {
    passed,
    cardsChecked: cards.length,
    violations,
    summary: [
      `passed=${passed}`,
      `cardsChecked=${cards.length}`,
      ...(violations.length > 0 ? [`violations=${violations.join(" | ")}`] : []),
    ].join("; "),
  };
}

export interface MobileLanguageSelectorViewportCheck {
  viewportWidth: number;
  selectorVisible: boolean;
  selectorRect: {left: number; right: number; width: number; height: number} | null;
  appBarScrollWidth: number;
  appBarClientWidth: number;
  menuOptionCount: number;
  rtlDirAfterArabic: string;
  rtlAppBarScrollWidth: number;
  rtlAppBarClientWidth: number;
  ltrDirAfterRestore: string;
}

export interface MobileLanguageSelectorAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

/**
 * Enforce handheld Android / narrow mobile viewport language selector visibility,
 * touch-target size (>= 44x44 CSS px), zero AppBar horizontal overflow, and LTR/RTL switching (#223).
 */
export function assessMobileLanguageSelectorObservation(
  obs: MobileLanguageSelectorViewportCheck,
): MobileLanguageSelectorAssessment {
  const failures: string[] = [];
  if (!obs.selectorVisible || !obs.selectorRect) {
    failures.push(`navbar-language-selector not visible at ${obs.viewportWidth}px viewport`);
  } else {
    if (obs.selectorRect.left < -1 || obs.selectorRect.right > obs.viewportWidth + 1) {
      failures.push(
        `navbar-language-selector clipped outside [0, ${obs.viewportWidth}] (left=${obs.selectorRect.left.toFixed(1)}, right=${obs.selectorRect.right.toFixed(1)})`,
      );
    }
    if (obs.selectorRect.width < 43.5 || obs.selectorRect.height < 43.5) {
      failures.push(
        `navbar-language-selector touch target below 44x44px (${obs.selectorRect.width.toFixed(1)}x${obs.selectorRect.height.toFixed(1)}px)`,
      );
    }
  }
  if (obs.appBarScrollWidth > obs.appBarClientWidth + 1) {
    failures.push(`AppBar overflowed horizontally in LTR (${obs.appBarScrollWidth} > ${obs.appBarClientWidth})`);
  }
  if (obs.menuOptionCount < 11) {
    failures.push(`mobile language menu listed only ${obs.menuOptionCount} locale options (expected >= 11)`);
  }
  if (obs.rtlDirAfterArabic !== "rtl") {
    failures.push(`selecting Arabic on mobile did not set dir="rtl" (got "${obs.rtlDirAfterArabic}")`);
  }
  if (obs.rtlAppBarScrollWidth > obs.rtlAppBarClientWidth + 1) {
    failures.push(`AppBar overflowed horizontally in RTL (${obs.rtlAppBarScrollWidth} > ${obs.rtlAppBarClientWidth})`);
  }
  if (obs.ltrDirAfterRestore !== "ltr") {
    failures.push(`restoring English on mobile did not set dir="ltr" (got "${obs.ltrDirAfterRestore}")`);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary: [
      `vp=${obs.viewportWidth}px`,
      `visible=${obs.selectorVisible}`,
      obs.selectorRect
        ? `rect=${Math.round(obs.selectorRect.width)}x${Math.round(obs.selectorRect.height)}@[${Math.round(obs.selectorRect.left)}..${Math.round(obs.selectorRect.right)}]`
        : "rect=none",
      `appBarLtr=${obs.appBarScrollWidth}/${obs.appBarClientWidth}`,
      `options=${obs.menuOptionCount}`,
      `arDir=${obs.rtlDirAfterArabic}`,
      `appBarRtl=${obs.rtlAppBarScrollWidth}/${obs.rtlAppBarClientWidth}`,
      `restoredDir=${obs.ltrDirAfterRestore}`,
      ...(failures.length > 0 ? [`failures=${failures.join(" | ")}`] : []),
    ].join("; "),
  };
}
