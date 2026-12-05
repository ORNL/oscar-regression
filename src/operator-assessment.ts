/**
 * Pure, unit-testable validation oracles, contract assessments, and
 * BulkAdjudicationDialog v4.2.0+ compatibility helpers for ORNL/oscar#178
 * (Operator Assessment & Bulk Provenance).
 */

import {isReleaseAtLeast} from "./storage-oracles.js";

export const OPERATOR_ASSESSMENT_ENDPOINTS = {
  operatorAssessment: "/sensorhub/oscar/diagnostics/operator-assessment",
  backfill: "/sensorhub/oscar/diagnostics/operator-assessment/backfill",
} as const;

export const OPERATOR_ASSESSMENT_CSRF_HEADER = "OSCAR-Viewer" as const;
export const OPERATOR_ASSESSMENT_SCHEMA_VERSION = 1 as const;
export const OPERATOR_ASSESSMENT_MIN_RELEASE = {major: 4, minor: 2, patch: 0} as const;

export const OPERATOR_ASSESSMENT_ACCOUNT_STATUSES = [
  "ACTIVE",
  "INACTIVE_HISTORICAL",
  "AUTOMATED",
  "UNATTRIBUTED",
] as const;
export type OperatorAssessmentAccountStatus = (typeof OPERATOR_ASSESSMENT_ACCOUNT_STATUSES)[number];

export const OPERATOR_ASSESSMENT_BACKFILL_STATES = [
  "IDLE",
  "RUNNING",
  "PAUSED",
  "COMPLETED",
  "FAILED",
  "DISABLED",
] as const;
export type OperatorAssessmentBackfillState = (typeof OPERATOR_ASSESSMENT_BACKFILL_STATES)[number];

export const OPERATOR_ASSESSMENT_REPORT_TYPE = "OPERATOR_ASSESSMENT" as const;
export const OPERATOR_ASSESSMENT_REPORT_FORMATS = ["PDF", "CSV", "JSON", "XLSX"] as const;
export type OperatorAssessmentReportFormat = (typeof OPERATOR_ASSESSMENT_REPORT_FORMATS)[number];

export const OPERATOR_ASSESSMENT_UI_TESTIDS = {
  nationalTab: "national-tab-operator-oversight",
  usersTab: "users-tab-operator-oversight",
} as const;

const VALID_ACCOUNT_STATUS_SET = new Set<string>(OPERATOR_ASSESSMENT_ACCOUNT_STATUSES);
const VALID_BACKFILL_STATE_SET = new Set<string>(OPERATOR_ASSESSMENT_BACKFILL_STATES);
const VALID_FLAG_SEVERITY_SET = new Set<string>([
  "INFO",
  "LOW",
  "MEDIUM",
  "WARN",
  "WARNING",
  "HIGH",
  "CRITICAL",
  "ADVISORY",
]);

/** Release gate keeping oscar-regression 100% backwards-compatible with v4.1.x portals. */
export function isOperatorAssessmentRelease(release: string): boolean {
  return isReleaseAtLeast(
    release,
    OPERATOR_ASSESSMENT_MIN_RELEASE.major,
    OPERATOR_ASSESSMENT_MIN_RELEASE.minor,
    OPERATOR_ASSESSMENT_MIN_RELEASE.patch,
  );
}

export interface OperatorAssessmentPayloadValidation {
  valid: boolean;
  reason?: string;
  violations: string[];
  schemaVersion: number | null;
  siteName: string | null;
  backfillState: string | null;
  totalAdjudicationActions: number | null;
  uniqueAlarmsTouched: number | null;
  operatorCount: number;
  recentBulkBatchCount: number;
  inactiveHistoricalOperatorCount: number;
  multiActorReAdjudicationPresent: boolean;
  faultOrWeatherContextBatchCount: number;
}

export interface OperatorAssessmentHttpObservation {
  status: number;
  noStore?: boolean;
  body?: unknown;
}

export interface OperatorAssessmentUiObservation {
  /** Whether /national-view tab verification ran */
  nationalViewChecked: boolean;
  nationalTabVisible?: boolean;
  nationalTabClicked?: boolean;
  nationalPanelRendered?: boolean;
  /** Whether /users tab verification ran */
  usersViewChecked?: boolean;
  usersTabVisible?: boolean;
  usersTabClicked?: boolean;
  usersPanelRendered?: boolean;
  /** Count of new viewer-page JS errors observed during UI navigation & tab switches */
  newPageErrors: number;
}

export interface OperatorAssessmentReportFormatObservation {
  format: OperatorAssessmentReportFormat;
  status: number;
  byteLength: number;
  formatValid: boolean;
  parsedJson?: unknown;
  error?: string;
}

export interface OperatorAssessmentReportsObservation {
  executed: boolean;
  formats: readonly OperatorAssessmentReportFormatObservation[];
  requiredFormats?: readonly OperatorAssessmentReportFormat[];
}

export interface OperatorAssessmentReportsAssessment {
  passed: boolean;
  executed: boolean;
  verifiedFormats: OperatorAssessmentReportFormat[];
  missingFormats: OperatorAssessmentReportFormat[];
  failures: string[];
  summary: string;
}

export interface OperatorAssessmentArtifactValidation {
  valid: boolean;
  format: OperatorAssessmentReportFormat;
  byteLength: number;
  parsedJson?: unknown;
  reason?: string;
}

export interface OperatorAssessmentContractObservation {
  /** Admin GET /sensorhub/oscar/diagnostics/operator-assessment */
  adminGet: OperatorAssessmentHttpObservation;
  /** Optional Admin GET /operator-assessment?includeBatches=false */
  adminGetWithoutBatches?: OperatorAssessmentHttpObservation;
  /** Optional Admin POST /operator-assessment/backfill (with CSRF X-Requested-With: OSCAR-Viewer) */
  adminPostBackfill?: OperatorAssessmentHttpObservation;
  /** Unauthenticated GET /operator-assessment status (must be 401/403/302) */
  unauthGetStatus: number;
  /** Optional unauthenticated POST /operator-assessment/backfill status (must be 401/403/302) */
  unauthPostBackfillStatus?: number;
  /** Ephemeral local viewer RBAC checks (must be 403 when executed) */
  viewerChecksExecuted: boolean;
  viewerGetStatus?: number;
  viewerPostBackfillStatus?: number;
  /** Ephemeral local operator RBAC checks (must be 403 when executed) */
  operatorChecksExecuted?: boolean;
  operatorGetStatus?: number;
  operatorPostBackfillStatus?: number;
  /** Optional federation service token (svc-fed-*) GET /operator-assessment status (must be 200) */
  federationTokenGetStatus?: number;
  /** Optional UI checks (/national-view and/or /users) */
  ui?: OperatorAssessmentUiObservation;
  /** Optional multi-format OPERATOR_ASSESSMENT report verification */
  reports?: OperatorAssessmentReportsObservation;
}

export interface OperatorAssessmentContractAssessment {
  passed: boolean;
  payloadOk: boolean;
  rbacOk: boolean;
  uiOk: boolean;
  reportsOk: boolean;
  payloadValidation: OperatorAssessmentPayloadValidation;
  summary: string;
  failures: string[];
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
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

function isPositiveInteger(value: unknown): value is number {
  return isNonNegativeInteger(value) && value >= 1;
}

function isAuthRejectedStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 302;
}

function isStrictForbiddenStatus(status: number): boolean {
  return status === 403;
}

/**
 * Reads a required non-negative integer supporting canonical Shared Wire Contract
 * field names and backend DTO aliases. If multiple aliases are present, enforces equality.
 */
function readRequiredNonNegativeInt(
  obj: JsonRecord,
  prefix: string,
  keys: readonly [string, ...string[]],
  violations: string[],
): number | null {
  let resolved: number | null = null;
  let resolvedKey: string | null = null;
  let sawAny = false;
  for (const key of keys) {
    if (!hasOwn(obj, key) || obj[key] === undefined) continue;
    sawAny = true;
    const val = obj[key];
    if (!isNonNegativeInteger(val)) {
      violations.push(`${prefix}.${key} must be a non-negative integer, got ${String(val)}`);
      continue;
    }
    if (resolved === null) {
      resolved = val;
      resolvedKey = key;
    } else if (resolved !== val) {
      violations.push(`${prefix}.${key} (${val}) disagrees with ${prefix}.${resolvedKey} (${resolved})`);
    }
  }
  if (!sawAny) {
    violations.push(`${prefix}.${keys[0]} must be a non-negative integer, got undefined`);
  }
  return resolved;
}

/**
 * Reads an optional non-negative integer supporting canonical Shared Wire Contract
 * field names and backend DTO aliases. When omitted, returns `{present: false, value: null}`
 * without adding a violation; when present, enforces non-negative integer and alias equality.
 */
function readOptionalNonNegativeInt(
  obj: JsonRecord,
  prefix: string,
  keys: readonly [string, ...string[]],
  violations: string[],
): {present: boolean; value: number | null} {
  let resolved: number | null = null;
  let resolvedKey: string | null = null;
  let sawAny = false;
  for (const key of keys) {
    if (!hasOwn(obj, key) || obj[key] === undefined) continue;
    sawAny = true;
    const val = obj[key];
    if (!isNonNegativeInteger(val)) {
      violations.push(`${prefix}.${key} must be a non-negative integer, got ${String(val)}`);
      continue;
    }
    if (resolved === null) {
      resolved = val;
      resolvedKey = key;
    } else if (resolved !== val) {
      violations.push(`${prefix}.${key} (${val}) disagrees with ${prefix}.${resolvedKey} (${resolved})`);
    }
  }
  return {present: sawAny, value: resolved};
}

/**
 * Reads a required numeric ratio/percentage in [0, 100] across canonical aliases.
 */
function readRequiredPct(
  obj: JsonRecord,
  prefix: string,
  keys: readonly [string, ...string[]],
  violations: string[],
): number | null {
  let resolved: number | null = null;
  let resolvedKey: string | null = null;
  let sawAny = false;
  for (const key of keys) {
    if (!hasOwn(obj, key) || obj[key] === undefined) continue;
    sawAny = true;
    const val = obj[key];
    if (!isNonNegativeNumber(val) || val > 100) {
      violations.push(`${prefix}.${key} must be in [0, 100], got ${String(val)}`);
      continue;
    }
    if (resolved === null) {
      resolved = val;
      resolvedKey = key;
    } else if (Math.abs(resolved - val) > 0.15) {
      violations.push(`${prefix}.${key} (${val}) disagrees with ${prefix}.${resolvedKey} (${resolved})`);
    }
  }
  if (!sawAny) {
    violations.push(`${prefix}.${keys[0]} must be in [0, 100], got undefined`);
  }
  return resolved;
}

/**
 * Reads a required nullable non-negative number (must be explicitly present as `null` or >= 0).
 */
function readRequiredNullableNonNegativeNumber(
  obj: JsonRecord,
  prefix: string,
  keys: readonly [string, ...string[]],
  violations: string[],
): {present: boolean; value: number | null; key: string} {
  let sawAny = false;
  let firstKey = keys[0];
  let resolved: number | null = null;
  let hasResolved = false;

  for (const key of keys) {
    if (!hasOwn(obj, key) || obj[key] === undefined) continue;
    if (!sawAny) firstKey = key;
    sawAny = true;
    const val = obj[key];
    if (val !== null && !isNonNegativeNumber(val)) {
      violations.push(`${prefix}.${key} must be null or non-negative number, got ${String(val)}`);
      continue;
    }
    if (!hasResolved) {
      resolved = val;
      hasResolved = true;
    } else if (resolved !== val && (resolved === null || val === null || Math.abs(resolved - val) > 0.15)) {
      violations.push(`${prefix}.${key} (${String(val)}) disagrees with ${prefix}.${firstKey} (${String(resolved)})`);
    }
  }
  if (!sawAny) {
    violations.push(`${prefix}.${keys[0]} must be null or non-negative number, got undefined`);
  }
  return {present: sawAny, value: resolved, key: firstKey};
}

function validateBackfillObject(backfill: unknown, prefix: string, violations: string[]): string | null {
  if (!isRecord(backfill)) {
    violations.push(`${prefix} must be a JSON object`);
    return null;
  }
  const state = backfill.state;
  let validState: string | null = null;
  if (!isNonEmptyString(state) || !VALID_BACKFILL_STATE_SET.has(state)) {
    violations.push(`${prefix}.state must be one of ${OPERATOR_ASSESSMENT_BACKFILL_STATES.join("|")}, got ${String(state)}`);
  } else {
    validState = state;
  }
  if (backfill.enabled !== undefined && typeof backfill.enabled !== "boolean") {
    violations.push(`${prefix}.enabled must be a boolean`);
  }
  if (backfill.newestFirst !== undefined && typeof backfill.newestFirst !== "boolean") {
    violations.push(`${prefix}.newestFirst must be a boolean`);
  }

  const completedPairs: ReadonlyArray<[string, string]> = [
    ["monthsCompleted", "monthsTotal"],
    ["processedMonths", "totalMonthsDiscovered"],
  ];
  for (const [doneKey, totalKey] of completedPairs) {
    const doneVal = backfill[doneKey];
    const totalVal = backfill[totalKey];
    if (doneVal !== undefined && doneVal !== null && !isNonNegativeInteger(doneVal)) {
      violations.push(`${prefix}.${doneKey} must be a non-negative integer`);
    }
    if (totalVal !== undefined && totalVal !== null && !isNonNegativeInteger(totalVal)) {
      violations.push(`${prefix}.${totalKey} must be a non-negative integer`);
    }
    if (
      isNonNegativeInteger(doneVal) &&
      isNonNegativeInteger(totalVal) &&
      totalVal > 0 &&
      doneVal > totalVal
    ) {
      violations.push(`${prefix}.${doneKey} (${doneVal}) exceeds ${totalKey} (${totalVal})`);
    }
  }

  if (
    backfill.percentComplete !== undefined &&
    backfill.percentComplete !== null &&
    (!isNonNegativeNumber(backfill.percentComplete) || backfill.percentComplete > 100)
  ) {
    violations.push(`${prefix}.percentComplete must be in [0, 100], got ${String(backfill.percentComplete)}`);
  }
  if (backfill.currentMonth !== undefined && backfill.currentMonth !== null && typeof backfill.currentMonth !== "string") {
    violations.push(`${prefix}.currentMonth must be null or string`);
  }
  for (const tsField of ["startedAt", "updatedAt", "completedAt"] as const) {
    const val = backfill[tsField];
    if (val !== undefined && val !== null && !isIsoTimestamp(val)) {
      violations.push(`${prefix}.${tsField} must be null or ISO-8601 timestamp`);
    }
  }
  if (backfill.lastError !== undefined && backfill.lastError !== null && typeof backfill.lastError !== "string") {
    violations.push(`${prefix}.lastError must be null or string`);
  }
  for (const counterField of [
    "observationsScanned",
    "rollupsWritten",
    "processedRecords",
    "actionsIndexed",
    "rowsIndexed",
    "recordsProcessed",
    "filesScanned",
  ] as const) {
    const val = backfill[counterField];
    if (val !== undefined && val !== null && !isNonNegativeNumber(val)) {
      violations.push(`${prefix}.${counterField} must be a non-negative number`);
    }
  }
  return validState;
}

function validateAttentionFlags(
  flags: unknown,
  opPrefix: string,
  violations: string[],
): void {
  if (!Array.isArray(flags)) {
    violations.push(`${opPrefix}.attentionFlags must be an array`);
    return;
  }
  const seenCodes = new Set<string>();
  for (let i = 0; i < flags.length; i++) {
    const entry = flags[i];
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed.length === 0) {
        violations.push(`${opPrefix}.attentionFlags[${i}] must not be blank`);
        continue;
      }
      if (seenCodes.has(trimmed)) {
        violations.push(`${opPrefix}.attentionFlags[${i}] duplicate flag "${trimmed}"`);
      }
      seenCodes.add(trimmed);
      continue;
    }
    if (isRecord(entry)) {
      const code = entry.code ?? entry.flag ?? entry.id;
      if (!isNonEmptyString(code)) {
        violations.push(`${opPrefix}.attentionFlags[${i}] object missing non-empty code/flag/id`);
        continue;
      }
      const key = code.trim();
      if (seenCodes.has(key)) {
        violations.push(`${opPrefix}.attentionFlags[${i}] duplicate flag "${key}"`);
      }
      seenCodes.add(key);
      if (entry.severity !== undefined && entry.severity !== null) {
        if (!isNonEmptyString(entry.severity) || !VALID_FLAG_SEVERITY_SET.has(entry.severity.trim().toUpperCase())) {
          violations.push(`${opPrefix}.attentionFlags[${i}].severity invalid: ${String(entry.severity)}`);
        }
      }
      for (const textField of ["message", "detail", "summary", "label"] as const) {
        const val = entry[textField];
        if (val !== undefined && val !== null && typeof val !== "string") {
          violations.push(`${opPrefix}.attentionFlags[${i}].${textField} must be a string`);
        }
      }
      continue;
    }
    violations.push(`${opPrefix}.attentionFlags[${i}] must be a non-empty string or structured flag object`);
  }
}

function validateStringOrObjectArray(value: unknown, fieldPath: string, violations: string[]): boolean {
  if (!Array.isArray(value)) {
    violations.push(`${fieldPath} must be an array`);
    return false;
  }
  let valid = true;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isNonEmptyString(item) && !isRecord(item)) {
      violations.push(`${fieldPath}[${i}] must be a non-empty string or object`);
      valid = false;
    }
  }
  return valid;
}

function validateRecentBulkBatch(
  batch: unknown,
  index: number,
  seenBatchIds: Set<string>,
  violations: string[],
): {hasFaultOrWeatherContext: boolean} {
  const prefix = `recentBulkBatches[${index}]`;
  if (!isRecord(batch)) {
    violations.push(`${prefix} must be an object`);
    return {hasFaultOrWeatherContext: false};
  }

  const rawId = batch.batchId ?? batch.id;
  if (!isNonEmptyString(rawId)) {
    violations.push(`${prefix}.batchId must be a non-empty string`);
  } else {
    const id = rawId.trim();
    if (seenBatchIds.has(id)) {
      violations.push(`${prefix} duplicate batchId "${id}"`);
    }
    seenBatchIds.add(id);
  }

  const rawActor = batch.username ?? batch.operator ?? batch.actor;
  if (!isNonEmptyString(rawActor)) {
    violations.push(`${prefix}.username must be a non-empty string`);
  }

  if (batch.accountStatus !== undefined && batch.accountStatus !== null) {
    if (!isNonEmptyString(batch.accountStatus) || !VALID_ACCOUNT_STATUS_SET.has(batch.accountStatus)) {
      violations.push(`${prefix}.accountStatus invalid: ${String(batch.accountStatus)}`);
    }
  }

  // Validate action/event count (accepting canonical field names and requiring >= 1)
  let batchSize: number | null = null;
  for (const countField of ["actionCount", "eventCount", "count", "alarmCount"] as const) {
    const val = batch[countField];
    if (val !== undefined) {
      if (!isPositiveInteger(val)) {
        violations.push(`${prefix}.${countField} must be a positive integer, got ${String(val)}`);
      } else if (batchSize === null) {
        batchSize = val;
      }
    }
  }
  if (batchSize === null) {
    violations.push(`${prefix} missing positive integer actionCount/eventCount/count/alarmCount`);
  }

  // Validate timestamps
  let hasTimestamp = false;
  let startMs: number | null = null;
  let endMs: number | null = null;
  for (const tsField of [
    "startedAt",
    "submittedAt",
    "timestamp",
    "createdAt",
    "firstActionAt",
    "endedAt",
    "completedAt",
    "lastActionAt",
  ] as const) {
    const val = batch[tsField];
    if (val === undefined || val === null) continue;
    if (!isIsoTimestamp(val)) {
      violations.push(`${prefix}.${tsField} must be an ISO-8601 timestamp`);
      continue;
    }
    hasTimestamp = true;
    const ms = Date.parse(val);
    if (tsField === "startedAt" || tsField === "firstActionAt") {
      startMs = ms;
    } else if (tsField === "endedAt" || tsField === "completedAt" || tsField === "lastActionAt") {
      endMs = ms;
    }
  }
  if (!hasTimestamp) {
    violations.push(`${prefix} missing valid ISO-8601 timestamp (startedAt/submittedAt/timestamp)`);
  }
  if (startMs !== null && endMs !== null && startMs > endMs) {
    violations.push(`${prefix} start timestamp exceeds end timestamp`);
  }

  if (batch.durationSec !== undefined && batch.durationSec !== null && !isNonNegativeNumber(batch.durationSec)) {
    violations.push(`${prefix}.durationSec must be a non-negative number`);
  }

  for (const neutronField of ["neutronCount", "neutronBulkCount", "neutronAlarmCount"] as const) {
    const val = batch[neutronField];
    if (val !== undefined) {
      if (!isNonNegativeInteger(val)) {
        violations.push(`${prefix}.${neutronField} must be a non-negative integer`);
      } else if (batchSize !== null && val > batchSize) {
        violations.push(`${prefix}.${neutronField} (${val}) exceeds batch size (${batchSize})`);
      }
    }
  }

  if (batch.gammaAlarmCount !== undefined && !isNonNegativeInteger(batch.gammaAlarmCount)) {
    violations.push(`${prefix}.gammaAlarmCount must be a non-negative integer`);
  }

  if (batch.observedDwellSamples !== undefined) {
    if (!isNonNegativeInteger(batch.observedDwellSamples)) {
      violations.push(`${prefix}.observedDwellSamples must be a non-negative integer`);
    } else if (hasOwn(batch, "avgDwellSec") && batch.avgDwellSec !== undefined) {
      if (batch.observedDwellSamples === 0 && batch.avgDwellSec !== null) {
        violations.push(`${prefix}.avgDwellSec must be null when observedDwellSamples === 0`);
      } else if (batch.observedDwellSamples > 0 && !isNonNegativeNumber(batch.avgDwellSec)) {
        violations.push(`${prefix}.avgDwellSec must be a non-negative number when observedDwellSamples > 0`);
      }
    }
  }

  for (const codeField of ["adjudicationCode", "dispositionCode", "primaryCode"] as const) {
    const val = batch[codeField];
    if (val !== undefined && val !== null) {
      const ok = isNonNegativeInteger(val) || isNonEmptyString(val);
      if (!ok) {
        violations.push(`${prefix}.${codeField} must be a non-negative integer or non-empty string`);
      }
    }
  }

  for (const textField of [
    "feedback",
    "notes",
    "justification",
    "reason",
    "submissionMode",
    "overlappingContextSummary",
    "laneUID",
    "laneUid",
    "laneName",
  ] as const) {
    const val = batch[textField];
    if (val !== undefined && val !== null && typeof val !== "string") {
      violations.push(`${prefix}.${textField} must be null or string`);
    }
  }
  for (const listField of ["laneUIDs", "laneUids", "laneNames", "lanes"] as const) {
    const val = batch[listField];
    if (val !== undefined && val !== null) {
      if (!Array.isArray(val) || !val.every(isNonEmptyString)) {
        violations.push(`${prefix}.${listField} must be an array of non-empty strings`);
      }
    }
  }

  // Fault / weather operational context fields (supports both Shared Wire Contract and OperatorAssessmentModels.java)
  let hasFaultOrWeatherContext = false;
  for (const countField of ["concurrentFaultCount", "activeFaultCount", "weatherEventCount"] as const) {
    const val = batch[countField];
    if (val !== undefined && val !== null) {
      if (!isNonNegativeInteger(val)) {
        violations.push(`${prefix}.${countField} must be a non-negative integer`);
      } else if (val > 0) {
        hasFaultOrWeatherContext = true;
      }
    }
  }
  for (const boolField of [
    "overlappingFaultOrWeatherContext",
    "hasFaultContext",
    "hasWeatherContext",
    "faultContextPresent",
    "weatherContextPresent",
    "duringLaneFault",
    "duringWeatherEvent",
  ] as const) {
    const val = batch[boolField];
    if (val !== undefined && val !== null) {
      if (typeof val !== "boolean") {
        violations.push(`${prefix}.${boolField} must be a boolean`);
      } else if (val) {
        hasFaultOrWeatherContext = true;
      }
    }
  }
  for (const ctxArrayField of [
    "overlappingContextCodes",
    "contextFlags",
    "contextTags",
    "concurrentFaults",
    "activeDiagnosticCodes",
    "weatherAlerts",
  ] as const) {
    const val = batch[ctxArrayField];
    if (val !== undefined && val !== null) {
      if (validateStringOrObjectArray(val, `${prefix}.${ctxArrayField}`, violations) && Array.isArray(val) && val.length > 0) {
        hasFaultOrWeatherContext = true;
      }
    }
  }
  for (const ctxField of ["faultContext", "weatherContext", "operationalContext", "context"] as const) {
    const val = batch[ctxField];
    if (val === undefined || val === null) continue;
    if (typeof val === "boolean") {
      if (val) hasFaultOrWeatherContext = true;
    } else if (typeof val === "string") {
      if (val.trim().length > 0) hasFaultOrWeatherContext = true;
    } else if (Array.isArray(val)) {
      if (validateStringOrObjectArray(val, `${prefix}.${ctxField}`, violations) && val.length > 0) {
        hasFaultOrWeatherContext = true;
      }
    } else if (isRecord(val)) {
      if (Object.keys(val).length > 0) {
        const activeSignal = Object.values(val).some((v) =>
          v === true ||
          (typeof v === "number" && v > 0) ||
          (typeof v === "string" && v.trim().length > 0) ||
          (Array.isArray(v) && v.length > 0),
        );
        if (activeSignal) hasFaultOrWeatherContext = true;
      }
    } else {
      violations.push(`${prefix}.${ctxField} must be null, boolean, string, array, or object`);
    }
  }

  return {hasFaultOrWeatherContext};
}

/**
 * Validates the JSON response from `GET /sensorhub/oscar/diagnostics/operator-assessment`
 * against the OSCAR v4.2.0+ Shared Wire Contract and arithmetic invariants.
 */
export function validateOperatorAssessmentPayload(
  body: unknown,
  options?: {expectBatchesExcluded?: boolean},
): OperatorAssessmentPayloadValidation {
  const emptyFail = (reason: string): OperatorAssessmentPayloadValidation => ({
    valid: false,
    reason,
    violations: [reason],
    schemaVersion: null,
    siteName: null,
    backfillState: null,
    totalAdjudicationActions: null,
    uniqueAlarmsTouched: null,
    operatorCount: 0,
    recentBulkBatchCount: 0,
    inactiveHistoricalOperatorCount: 0,
    multiActorReAdjudicationPresent: false,
    faultOrWeatherContextBatchCount: 0,
  });

  if (!isRecord(body)) {
    return emptyFail("operator-assessment payload must be a JSON object");
  }

  const violations: string[] = [];

  const schemaVersion = typeof body.schemaVersion === "number" ? body.schemaVersion : null;
  if (body.schemaVersion !== OPERATOR_ASSESSMENT_SCHEMA_VERSION) {
    violations.push(`schemaVersion must be ${OPERATOR_ASSESSMENT_SCHEMA_VERSION}, got ${String(body.schemaVersion)}`);
  }

  if (!isIsoTimestamp(body.generatedAt)) {
    violations.push("generatedAt must be an ISO-8601 timestamp");
  }

  const siteName = isNonEmptyString(body.siteName) ? body.siteName.trim() : null;
  if (!siteName) {
    violations.push("siteName must be a non-empty string");
  }

  const windowStartValid = isIsoTimestamp(body.windowStart);
  const windowEndValid = isIsoTimestamp(body.windowEnd);
  if (!windowStartValid) violations.push("windowStart must be an ISO-8601 timestamp");
  if (!windowEndValid) violations.push("windowEnd must be an ISO-8601 timestamp");
  if (windowStartValid && windowEndValid && Date.parse(body.windowStart as string) > Date.parse(body.windowEnd as string)) {
    violations.push(`windowStart (${String(body.windowStart)}) exceeds windowEnd (${String(body.windowEnd)})`);
  }

  const backfillState = validateBackfillObject(body.backfill, "backfill", violations);

  // Summary block (supports both Shared Wire Contract and OperatorAssessmentModels.java names)
  let totalAdjudicationActions: number | null = null;
  let uniqueAlarmsTouched: number | null = null;
  let initialTriageCount: number | null = null;
  let reAdjudicationCount: number | null = null;
  let dispositionRevisionCount: number | null = null;
  let bulkUiActionCount: number | null = null;
  let bulkBatchCount: number | null = null;
  let neutronBulkActionCount: number | null = null;
  let rapidBurstClusterCount: number | null = null;
  let rapidBurstActionCount: number | null = null;

  if (!isRecord(body.summary)) {
    violations.push("summary must be a JSON object");
  } else {
    const s = body.summary;
    totalAdjudicationActions = readRequiredNonNegativeInt(
      s,
      "summary",
      ["totalAdjudicationActions", "totalActions"],
      violations,
    );
    uniqueAlarmsTouched = readRequiredNonNegativeInt(s, "summary", ["uniqueAlarmsTouched"], violations);
    initialTriageCount = readRequiredNonNegativeInt(
      s,
      "summary",
      ["initialTriageCount", "totalInitialTriages"],
      violations,
    );
    reAdjudicationCount = readRequiredNonNegativeInt(
      s,
      "summary",
      ["reAdjudicationCount", "totalReAdjudications"],
      violations,
    );
    dispositionRevisionCount = readRequiredNonNegativeInt(
      s,
      "summary",
      ["dispositionRevisionCount", "totalDispositionRevisions"],
      violations,
    );
    bulkUiActionCount = readRequiredNonNegativeInt(
      s,
      "summary",
      ["bulkUiActionCount", "totalBulkActions"],
      violations,
    );
    bulkBatchCount = readRequiredNonNegativeInt(
      s,
      "summary",
      ["bulkBatchCount", "totalBulkBatches"],
      violations,
    );
    neutronBulkActionCount = readRequiredNonNegativeInt(
      s,
      "summary",
      ["neutronBulkActionCount", "totalNeutronBulkCount"],
      violations,
    );
    rapidBurstClusterCount = readRequiredNonNegativeInt(s, "summary", ["rapidBurstClusterCount"], violations);
    rapidBurstActionCount = readOptionalNonNegativeInt(
      s,
      "summary",
      ["rapidBurstActionCount", "totalRapidBurstActions"],
      violations,
    ).value;

    const bulkRatioPct = readRequiredPct(s, "summary", ["bulkRatioPct", "siteBulkRatioPct"], violations);
    if (bulkRatioPct !== null && totalAdjudicationActions !== null && bulkUiActionCount !== null) {
      if (totalAdjudicationActions === 0 && bulkRatioPct !== 0) {
        violations.push(`summary.bulkRatioPct must be 0 when totalAdjudicationActions === 0, got ${bulkRatioPct}`);
      } else if (totalAdjudicationActions > 0) {
        const expectedRatio = (bulkUiActionCount / totalAdjudicationActions) * 100;
        if (Math.abs(bulkRatioPct - expectedRatio) > 0.55) {
          violations.push(
            `summary.bulkRatioPct (${bulkRatioPct}) inconsistent with bulkUiActionCount/totalAdjudicationActions (${expectedRatio.toFixed(2)}%)`,
          );
        }
      }
    }

    const medianLat = readRequiredNullableNonNegativeNumber(
      s,
      "summary",
      ["medianInitialLatencySec", "latencyP50Sec"],
      violations,
    );
    const p90Lat = readRequiredNullableNonNegativeNumber(
      s,
      "summary",
      ["p90InitialLatencySec", "latencyP90Sec"],
      violations,
    );
    if (medianLat.value !== null && p90Lat.value !== null && p90Lat.value + 1e-6 < medianLat.value) {
      violations.push(`summary.${p90Lat.key} (${p90Lat.value}) < ${medianLat.key} (${medianLat.value})`);
    }

    // Core summary invariants
    if (totalAdjudicationActions !== null && uniqueAlarmsTouched !== null) {
      if (totalAdjudicationActions < uniqueAlarmsTouched) {
        violations.push(
          `summary.totalAdjudicationActions (${totalAdjudicationActions}) < uniqueAlarmsTouched (${uniqueAlarmsTouched})`,
        );
      }
      if (totalAdjudicationActions > 0 && uniqueAlarmsTouched === 0) {
        violations.push(
          `summary.uniqueAlarmsTouched must be >= 1 when totalAdjudicationActions (${totalAdjudicationActions}) > 0`,
        );
      }
    }
    if (totalAdjudicationActions !== null && initialTriageCount !== null && reAdjudicationCount !== null) {
      if (initialTriageCount + reAdjudicationCount !== totalAdjudicationActions) {
        violations.push(
          `summary.initialTriageCount (${initialTriageCount}) + reAdjudicationCount (${reAdjudicationCount}) !== totalAdjudicationActions (${totalAdjudicationActions})`,
        );
      }
    }
    if (dispositionRevisionCount !== null && reAdjudicationCount !== null && dispositionRevisionCount > reAdjudicationCount) {
      violations.push(
        `summary.dispositionRevisionCount (${dispositionRevisionCount}) > reAdjudicationCount (${reAdjudicationCount})`,
      );
    }
    if (bulkUiActionCount !== null && totalAdjudicationActions !== null && bulkUiActionCount > totalAdjudicationActions) {
      violations.push(
        `summary.bulkUiActionCount (${bulkUiActionCount}) > totalAdjudicationActions (${totalAdjudicationActions})`,
      );
    }
    // neutronBulkActionCount covers neutron alarms cleared via explicit BULK_UI or rapidBurst clusters.
    if (
      neutronBulkActionCount !== null &&
      totalAdjudicationActions !== null &&
      neutronBulkActionCount > totalAdjudicationActions
    ) {
      violations.push(
        `summary.neutronBulkActionCount (${neutronBulkActionCount}) > totalAdjudicationActions (${totalAdjudicationActions})`,
      );
    }
    if (
      neutronBulkActionCount !== null &&
      bulkUiActionCount !== null &&
      rapidBurstActionCount !== null &&
      neutronBulkActionCount > bulkUiActionCount + rapidBurstActionCount
    ) {
      violations.push(
        `summary.neutronBulkActionCount (${neutronBulkActionCount}) > bulkUiActionCount (${bulkUiActionCount}) + rapidBurstActionCount (${rapidBurstActionCount})`,
      );
    }
    if (bulkBatchCount !== null && bulkUiActionCount !== null && bulkBatchCount > bulkUiActionCount) {
      violations.push(
        `summary.bulkBatchCount (${bulkBatchCount}) > bulkUiActionCount (${bulkUiActionCount})`,
      );
    }
  }

  // Operators block
  let operatorCount = 0;
  let inactiveHistoricalOperatorCount = 0;
  let sumTotalActions = 0;
  let sumUniqueAlarms = 0;
  let sumInitialTriage = 0;
  let sumReAdjudication = 0;
  let sumDispositionRevision = 0;
  let sumBulkUi = 0;
  let sumNeutronBulk = 0;
  let sumRapidBurstActions = 0;
  let anyOperatorRapidBurstActions = false;
  let operatorsStructurallyComplete = true;

  if (!Array.isArray(body.operators)) {
    violations.push("operators must be an array");
    operatorsStructurallyComplete = false;
  } else {
    operatorCount = body.operators.length;
    const seenUsernames = new Set<string>();
    for (let i = 0; i < body.operators.length; i++) {
      const op = body.operators[i];
      const prefix = `operators[${i}]`;
      if (!isRecord(op)) {
        violations.push(`${prefix} must be an object`);
        operatorsStructurallyComplete = false;
        continue;
      }

      if (!isNonEmptyString(op.username)) {
        violations.push(`${prefix}.username must be a non-empty string`);
      } else {
        const uname = op.username.trim();
        if (seenUsernames.has(uname)) {
          violations.push(`${prefix} duplicate username "${uname}"`);
        }
        seenUsernames.add(uname);
      }

      if (!isNonEmptyString(op.accountStatus) || !VALID_ACCOUNT_STATUS_SET.has(op.accountStatus)) {
        violations.push(
          `${prefix}.accountStatus must be one of ${OPERATOR_ASSESSMENT_ACCOUNT_STATUSES.join("|")}, got ${String(op.accountStatus)}`,
        );
      } else if (op.accountStatus === "INACTIVE_HISTORICAL") {
        inactiveHistoricalOperatorCount++;
      }

      const readOpCount = (keys: readonly [string, ...string[]]): number | null => {
        const val = readRequiredNonNegativeInt(op, prefix, keys, violations);
        if (val === null) operatorsStructurallyComplete = false;
        return val;
      };

      const opTotal = readOpCount(["totalActions"]);
      const opUnique = readOpCount(["uniqueAlarmsTouched"]);
      const opInitial = readOpCount(["initialTriageCount"]);
      const opReAdj = readOpCount(["reAdjudicationCount"]);
      const opRev = readOpCount(["dispositionRevisionCount"]);
      const opOverturned = readOpCount(["overturnedByLaterReviewerCount"]);
      const opBulk = readOpCount(["bulkUiCount", "bulkActionCount"]);
      const opNeutronBulk = readOpCount(["neutronBulkCount"]);
      const opDwellSamples = readOpCount(["observedDwellSamples"]);
      const opRapidBurst = readOptionalNonNegativeInt(op, prefix, ["rapidBurstActionCount"], violations);
      if (opRapidBurst.present) {
        anyOperatorRapidBurstActions = true;
        if (opRapidBurst.value === null) {
          operatorsStructurallyComplete = false;
        }
      }
      const opRapidBurstActions = opRapidBurst.present ? opRapidBurst.value : 0;

      if (opTotal !== null) sumTotalActions += opTotal;
      if (opUnique !== null) sumUniqueAlarms += opUnique;
      if (opInitial !== null) sumInitialTriage += opInitial;
      if (opReAdj !== null) sumReAdjudication += opReAdj;
      if (opRev !== null) sumDispositionRevision += opRev;
      if (opBulk !== null) sumBulkUi += opBulk;
      if (opNeutronBulk !== null) sumNeutronBulk += opNeutronBulk;
      if (opRapidBurstActions !== null) sumRapidBurstActions += opRapidBurstActions;

      if (opTotal !== null && opUnique !== null) {
        if (opTotal < opUnique) {
          violations.push(`${prefix}.totalActions (${opTotal}) < uniqueAlarmsTouched (${opUnique})`);
        }
        if (opTotal > 0 && opUnique === 0) {
          violations.push(`${prefix}.uniqueAlarmsTouched must be >= 1 when totalActions (${opTotal}) > 0`);
        }
      }
      if (opTotal !== null && opInitial !== null && opReAdj !== null) {
        if (opInitial + opReAdj !== opTotal) {
          violations.push(
            `${prefix}.initialTriageCount (${opInitial}) + reAdjudicationCount (${opReAdj}) !== totalActions (${opTotal})`,
          );
        }
      }
      if (opRev !== null && opReAdj !== null && opRev > opReAdj) {
        violations.push(`${prefix}.dispositionRevisionCount (${opRev}) > reAdjudicationCount (${opReAdj})`);
      }
      if (opOverturned !== null && opTotal !== null && opOverturned > opTotal) {
        violations.push(`${prefix}.overturnedByLaterReviewerCount (${opOverturned}) > totalActions (${opTotal})`);
      }
      if (opBulk !== null && opTotal !== null && opBulk > opTotal) {
        violations.push(`${prefix}.bulkUiCount (${opBulk}) > totalActions (${opTotal})`);
      }
      if (opNeutronBulk !== null && opTotal !== null && opNeutronBulk > opTotal) {
        violations.push(`${prefix}.neutronBulkCount (${opNeutronBulk}) > totalActions (${opTotal})`);
      }
      if (
        opNeutronBulk !== null &&
        opBulk !== null &&
        opRapidBurstActions !== null &&
        opNeutronBulk > opBulk + opRapidBurstActions
      ) {
        violations.push(
          `${prefix}.neutronBulkCount (${opNeutronBulk}) > bulkUiCount (${opBulk}) + rapidBurstActionCount (${opRapidBurstActions})`,
        );
      }

      // Dwell-time invariant: observedDwellSamples === 0 implies observedMeanDwellSec/avgDwellSec === null
      const meanDwell = readRequiredNullableNonNegativeNumber(
        op,
        prefix,
        ["observedMeanDwellSec", "avgDwellSec"],
        violations,
      );
      if (opDwellSamples !== null && meanDwell.present) {
        if (opDwellSamples === 0) {
          if (meanDwell.value !== null) {
            violations.push(
              `${prefix}.${meanDwell.key} must be null when observedDwellSamples === 0, got ${String(meanDwell.value)}`,
            );
          }
        } else if (meanDwell.value === null) {
          violations.push(
            `${prefix}.${meanDwell.key} must be a non-negative number when observedDwellSamples (${opDwellSamples}) > 0, got null`,
          );
        }
      }

      validateAttentionFlags(op.attentionFlags, prefix, violations);
      if (op.attentionFlagDetails !== undefined) {
        validateAttentionFlags(op.attentionFlagDetails, `${prefix}.attentionFlagDetails`, violations);
      }
    }

    // Cross-operator vs summary consistency
    if (operatorsStructurallyComplete) {
      if (totalAdjudicationActions !== null && sumTotalActions !== totalAdjudicationActions) {
        violations.push(
          `sum(operators.totalActions) (${sumTotalActions}) !== summary.totalAdjudicationActions (${totalAdjudicationActions})`,
        );
      }
      if (initialTriageCount !== null && sumInitialTriage !== initialTriageCount) {
        violations.push(
          `sum(operators.initialTriageCount) (${sumInitialTriage}) !== summary.initialTriageCount (${initialTriageCount})`,
        );
      }
      if (reAdjudicationCount !== null && sumReAdjudication !== reAdjudicationCount) {
        violations.push(
          `sum(operators.reAdjudicationCount) (${sumReAdjudication}) !== summary.reAdjudicationCount (${reAdjudicationCount})`,
        );
      }
      if (dispositionRevisionCount !== null && sumDispositionRevision !== dispositionRevisionCount) {
        violations.push(
          `sum(operators.dispositionRevisionCount) (${sumDispositionRevision}) !== summary.dispositionRevisionCount (${dispositionRevisionCount})`,
        );
      }
      if (bulkUiActionCount !== null && sumBulkUi !== bulkUiActionCount) {
        violations.push(
          `sum(operators.bulkUiCount) (${sumBulkUi}) !== summary.bulkUiActionCount (${bulkUiActionCount})`,
        );
      }
      if (neutronBulkActionCount !== null && sumNeutronBulk !== neutronBulkActionCount) {
        violations.push(
          `sum(operators.neutronBulkCount) (${sumNeutronBulk}) !== summary.neutronBulkActionCount (${neutronBulkActionCount})`,
        );
      }
      if (
        rapidBurstActionCount !== null &&
        (anyOperatorRapidBurstActions || operatorCount === 0) &&
        sumRapidBurstActions !== rapidBurstActionCount
      ) {
        violations.push(
          `sum(operators.rapidBurstActionCount) (${sumRapidBurstActions}) !== summary.rapidBurstActionCount (${rapidBurstActionCount})`,
        );
      }
      if (
        neutronBulkActionCount !== null &&
        bulkUiActionCount !== null &&
        rapidBurstActionCount === null &&
        neutronBulkActionCount > bulkUiActionCount + sumRapidBurstActions
      ) {
        violations.push(
          `summary.neutronBulkActionCount (${neutronBulkActionCount}) > bulkUiActionCount (${bulkUiActionCount}) + sum(operators.rapidBurstActionCount) (${sumRapidBurstActions})`,
        );
      }
      if (uniqueAlarmsTouched !== null && sumUniqueAlarms < uniqueAlarmsTouched) {
        violations.push(
          `sum(operators.uniqueAlarmsTouched) (${sumUniqueAlarms}) < summary.uniqueAlarmsTouched (${uniqueAlarmsTouched})`,
        );
      }
    }
  }

  // Recent bulk batches block
  let recentBulkBatchCount = 0;
  let faultOrWeatherContextBatchCount = 0;
  if (!Array.isArray(body.recentBulkBatches)) {
    violations.push("recentBulkBatches must be an array");
  } else {
    recentBulkBatchCount = body.recentBulkBatches.length;
    if (options?.expectBatchesExcluded && recentBulkBatchCount > 0) {
      violations.push(`recentBulkBatches must be empty when includeBatches=false (got ${recentBulkBatchCount})`);
    }
    if (
      bulkBatchCount !== null &&
      rapidBurstClusterCount !== null &&
      bulkBatchCount === 0 &&
      rapidBurstClusterCount === 0 &&
      recentBulkBatchCount > 0
    ) {
      violations.push(
        `recentBulkBatches has ${recentBulkBatchCount} entries while summary.bulkBatchCount=0 and rapidBurstClusterCount=0`,
      );
    }
    const seenBatchIds = new Set<string>();
    for (let i = 0; i < body.recentBulkBatches.length; i++) {
      const {hasFaultOrWeatherContext} = validateRecentBulkBatch(
        body.recentBulkBatches[i],
        i,
        seenBatchIds,
        violations,
      );
      if (hasFaultOrWeatherContext) {
        faultOrWeatherContextBatchCount++;
      }
    }
  }

  const multiActorReAdjudicationPresent =
    totalAdjudicationActions !== null &&
    uniqueAlarmsTouched !== null &&
    totalAdjudicationActions > uniqueAlarmsTouched &&
    sumUniqueAlarms > uniqueAlarmsTouched;

  return {
    valid: violations.length === 0,
    ...(violations[0] ? {reason: violations[0]} : {}),
    violations,
    schemaVersion,
    siteName,
    backfillState,
    totalAdjudicationActions,
    uniqueAlarmsTouched,
    operatorCount,
    recentBulkBatchCount,
    inactiveHistoricalOperatorCount,
    multiActorReAdjudicationPresent,
    faultOrWeatherContextBatchCount,
  };
}

/**
 * Validates raw downloaded bytes for an `OPERATOR_ASSESSMENT` report artifact
 * in `PDF`, `CSV`, `JSON`, or `XLSX` format.
 */
export function validateOperatorAssessmentReportArtifact(
  format: OperatorAssessmentReportFormat,
  bytes: Uint8Array,
): OperatorAssessmentArtifactValidation {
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

  // JSON format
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

  // If the JSON extract embeds the full v1 operator-assessment payload directly, validate every invariant.
  if (
    parsedJson.schemaVersion !== undefined &&
    parsedJson.windowStart !== undefined &&
    parsedJson.windowEnd !== undefined &&
    parsedJson.backfill !== undefined
  ) {
    const payloadCheck = validateOperatorAssessmentPayload(parsedJson);
    if (!payloadCheck.valid) {
      return {
        valid: false,
        format,
        byteLength,
        parsedJson,
        reason: `JSON report payload invariant failure: ${payloadCheck.reason ?? "invalid"}`,
      };
    }
    return {valid: true, format, byteLength, parsedJson};
  }

  // Otherwise verify a structured report envelope containing summary or operators/records.
  const hasReportType =
    typeof parsedJson.reportType === "string" &&
    parsedJson.reportType.toUpperCase() === OPERATOR_ASSESSMENT_REPORT_TYPE;
  const hasSummaryOrOperators =
    isRecord(parsedJson.summary) ||
    Array.isArray(parsedJson.operators) ||
    Array.isArray(parsedJson.records);
  if (!hasReportType && !hasSummaryOrOperators) {
    return {
      valid: false,
      format,
      byteLength,
      parsedJson,
      reason: "JSON artifact lacks OPERATOR_ASSESSMENT reportType, summary, or operators/records",
    };
  }
  return {valid: true, format, byteLength, parsedJson};
}

/**
 * Assesses multi-format `OPERATOR_ASSESSMENT` report generation across `PDF`, `CSV`, `JSON`, and `XLSX`.
 */
export function assessOperatorAssessmentReports(
  obs: OperatorAssessmentReportsObservation,
): OperatorAssessmentReportsAssessment {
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

  const required = obs.requiredFormats ?? OPERATOR_ASSESSMENT_REPORT_FORMATS;
  const byFormat = new Map<OperatorAssessmentReportFormat, OperatorAssessmentReportFormatObservation>();
  for (const item of obs.formats) {
    byFormat.set(item.format, item);
  }

  const verifiedFormats: OperatorAssessmentReportFormat[] = [];
  const missingFormats: OperatorAssessmentReportFormat[] = [];
  const failures: string[] = [];

  for (const fmt of required) {
    const entry = byFormat.get(fmt);
    if (!entry) {
      missingFormats.push(fmt);
      failures.push(`report[${fmt}] missing`);
      continue;
    }
    const fmtErrors: string[] = [];
    if (entry.status !== 200) fmtErrors.push(`status=${entry.status}`);
    if (!Number.isFinite(entry.byteLength) || entry.byteLength <= 0) fmtErrors.push(`bytes=${entry.byteLength}`);
    if (!entry.formatValid) fmtErrors.push("formatValid=false");
    if (entry.error && entry.error.trim().length > 0) fmtErrors.push(`error=${entry.error.trim()}`);
    if (fmt === "JSON" && entry.parsedJson !== undefined) {
      if (!isRecord(entry.parsedJson)) {
        fmtErrors.push("parsedJson is not an object");
      } else if (
        entry.parsedJson.schemaVersion !== undefined &&
        entry.parsedJson.windowStart !== undefined &&
        entry.parsedJson.windowEnd !== undefined &&
        entry.parsedJson.backfill !== undefined
      ) {
        const check = validateOperatorAssessmentPayload(entry.parsedJson);
        if (!check.valid) fmtErrors.push(`jsonSchema=${check.reason ?? "invalid"}`);
      }
    }
    if (fmtErrors.length > 0) {
      failures.push(`report[${fmt}] ${fmtErrors.join(",")}`);
    } else {
      verifiedFormats.push(fmt);
    }
  }

  const passed = failures.length === 0 && missingFormats.length === 0;
  const summary = `reports=${passed ? "ok" : "failed"}(verified=[${verifiedFormats.join(",")}]${
    missingFormats.length > 0 ? `,missing=[${missingFormats.join(",")}]` : ""
  })`;
  return {
    passed,
    executed: true,
    verifiedFormats,
    missingFormats,
    failures,
    summary,
  };
}

/**
 * End-to-end contract oracle for OSCAR v4.2.0+ Operator Assessment & Bulk Provenance:
 * - Schema & arithmetic invariants on `GET /sensorhub/oscar/diagnostics/operator-assessment`
 * - Strict RBAC matrix (`unauth`, `viewer`, `operator` rejected; `admin` and `svc-fed-*` accepted)
 * - UI tab render verification (`/national-view` `national-tab-operator-oversight`,
 *   `/users` `users-tab-operator-oversight`, 0 new page errors)
 * - Multi-format `OPERATOR_ASSESSMENT` report verification (`PDF`, `CSV`, `JSON`, `XLSX`) when executed
 */
export function assessOperatorAssessmentContract(
  obs: OperatorAssessmentContractObservation,
): OperatorAssessmentContractAssessment {
  const failures: string[] = [];

  // 1. Payload & invariants
  let payloadOk = true;
  if (obs.adminGet.status !== 200) {
    payloadOk = false;
    failures.push(`admin GET /operator-assessment returned HTTP ${obs.adminGet.status} (expected 200)`);
  }
  if (obs.adminGet.noStore === false) {
    payloadOk = false;
    failures.push("admin GET /operator-assessment missing Cache-Control: no-store");
  }
  const payloadValidation = validateOperatorAssessmentPayload(obs.adminGet.body);
  if (!payloadValidation.valid) {
    payloadOk = false;
    failures.push(...payloadValidation.violations.map((v) => `payload: ${v}`));
  }

  if (obs.adminGetWithoutBatches !== undefined) {
    if (obs.adminGetWithoutBatches.status !== 200) {
      payloadOk = false;
      failures.push(
        `admin GET /operator-assessment?includeBatches=false returned HTTP ${obs.adminGetWithoutBatches.status} (expected 200)`,
      );
    } else {
      if (obs.adminGetWithoutBatches.noStore === false) {
        payloadOk = false;
        failures.push("admin GET /operator-assessment?includeBatches=false missing Cache-Control: no-store");
      }
      const noBatchCheck = validateOperatorAssessmentPayload(obs.adminGetWithoutBatches.body, {
        expectBatchesExcluded: true,
      });
      if (!noBatchCheck.valid) {
        payloadOk = false;
        failures.push(...noBatchCheck.violations.map((v) => `includeBatches=false: ${v}`));
      }
    }
  }

  if (obs.adminPostBackfill !== undefined) {
    if (obs.adminPostBackfill.status !== 200) {
      payloadOk = false;
      failures.push(`admin POST /operator-assessment/backfill returned HTTP ${obs.adminPostBackfill.status} (expected 200)`);
    } else if (obs.adminPostBackfill.noStore === false) {
      payloadOk = false;
      failures.push("admin POST /operator-assessment/backfill missing Cache-Control: no-store");
    } else if (obs.adminPostBackfill.body !== undefined && obs.adminPostBackfill.body !== null) {
      const bfViolations: string[] = [];
      const bfTarget = isRecord(obs.adminPostBackfill.body) && isRecord(obs.adminPostBackfill.body.backfill)
        ? obs.adminPostBackfill.body.backfill
        : obs.adminPostBackfill.body;
      validateBackfillObject(bfTarget, "postBackfill", bfViolations);
      if (bfViolations.length > 0) {
        payloadOk = false;
        failures.push(...bfViolations);
      }
    }
  }

  // 2. Strict RBAC matrix
  let rbacOk = true;
  if (!isAuthRejectedStatus(obs.unauthGetStatus)) {
    rbacOk = false;
    failures.push(`unauthenticated GET /operator-assessment returned HTTP ${obs.unauthGetStatus} (expected 401/403/302)`);
  }
  if (obs.unauthPostBackfillStatus !== undefined && !isAuthRejectedStatus(obs.unauthPostBackfillStatus)) {
    rbacOk = false;
    failures.push(
      `unauthenticated POST /operator-assessment/backfill returned HTTP ${obs.unauthPostBackfillStatus} (expected 401/403/302)`,
    );
  }
  if (obs.viewerChecksExecuted) {
    if (!isStrictForbiddenStatus(obs.viewerGetStatus ?? 0)) {
      rbacOk = false;
      failures.push(`local viewer GET /operator-assessment returned HTTP ${String(obs.viewerGetStatus)} (expected 403)`);
    }
    if (obs.viewerPostBackfillStatus !== undefined && !isStrictForbiddenStatus(obs.viewerPostBackfillStatus)) {
      rbacOk = false;
      failures.push(
        `local viewer POST /operator-assessment/backfill returned HTTP ${obs.viewerPostBackfillStatus} (expected 403)`,
      );
    }
  } else if (obs.viewerGetStatus !== undefined && !isStrictForbiddenStatus(obs.viewerGetStatus)) {
    rbacOk = false;
    failures.push(`local viewer GET /operator-assessment returned HTTP ${obs.viewerGetStatus} (expected 403)`);
  }
  if (obs.operatorChecksExecuted) {
    if (!isStrictForbiddenStatus(obs.operatorGetStatus ?? 0)) {
      rbacOk = false;
      failures.push(
        `local operator GET /operator-assessment returned HTTP ${String(obs.operatorGetStatus)} (expected 403)`,
      );
    }
    if (obs.operatorPostBackfillStatus !== undefined && !isStrictForbiddenStatus(obs.operatorPostBackfillStatus)) {
      rbacOk = false;
      failures.push(
        `local operator POST /operator-assessment/backfill returned HTTP ${obs.operatorPostBackfillStatus} (expected 403)`,
      );
    }
  } else if (obs.operatorGetStatus !== undefined && !isStrictForbiddenStatus(obs.operatorGetStatus)) {
    rbacOk = false;
    failures.push(`local operator GET /operator-assessment returned HTTP ${obs.operatorGetStatus} (expected 403)`);
  }
  if (obs.federationTokenGetStatus !== undefined && obs.federationTokenGetStatus !== 200) {
    rbacOk = false;
    failures.push(
      `federation svc-fed-* GET /operator-assessment returned HTTP ${obs.federationTokenGetStatus} (expected 200)`,
    );
  }

  // 3. UI verification
  let uiOk = true;
  let uiSummary = "ui=skipped";
  if (obs.ui !== undefined) {
    const ui = obs.ui;
    const uiFailures: string[] = [];
    if (!ui.nationalViewChecked && !ui.usersViewChecked) {
      uiFailures.push("ui check ran neither /national-view nor /users tab verification");
    }
    if (!Number.isInteger(ui.newPageErrors) || ui.newPageErrors !== 0) {
      uiFailures.push(`ui recorded ${ui.newPageErrors} new viewer-page error(s) (expected 0)`);
    }
    if (ui.nationalViewChecked) {
      if (!ui.nationalTabVisible) {
        uiFailures.push(`/national-view missing visible ${OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab}`);
      }
      if (!ui.nationalTabClicked) {
        uiFailures.push(`/national-view failed to activate ${OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab}`);
      }
      if (ui.nationalPanelRendered === false) {
        uiFailures.push(`/national-view ${OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab} panel did not render cleanly`);
      }
    }
    if (ui.usersViewChecked) {
      if (!ui.usersTabVisible) {
        uiFailures.push(`/users missing visible ${OPERATOR_ASSESSMENT_UI_TESTIDS.usersTab}`);
      }
      if (!ui.usersTabClicked) {
        uiFailures.push(`/users failed to activate ${OPERATOR_ASSESSMENT_UI_TESTIDS.usersTab}`);
      }
      if (ui.usersPanelRendered === false) {
        uiFailures.push(`/users ${OPERATOR_ASSESSMENT_UI_TESTIDS.usersTab} panel did not render cleanly`);
      }
    }
    if (uiFailures.length > 0) {
      uiOk = false;
      failures.push(...uiFailures);
    }
    uiSummary = [
      "ui=",
      uiOk ? "ok" : "failed",
      `(national=${ui.nationalViewChecked ? `vis:${Boolean(ui.nationalTabVisible)}/sel:${Boolean(ui.nationalTabClicked)}` : "n/a"}`,
      `,users=${ui.usersViewChecked ? `vis:${Boolean(ui.usersTabVisible)}/sel:${Boolean(ui.usersTabClicked)}` : "n/a"}`,
      `,newPageErrors=${ui.newPageErrors})`,
    ].join("");
  }

  // 4. Multi-format reports verification
  const reportsAssessment = obs.reports
    ? assessOperatorAssessmentReports(obs.reports)
    : {
        passed: true,
        executed: false,
        verifiedFormats: [] as OperatorAssessmentReportFormat[],
        missingFormats: [] as OperatorAssessmentReportFormat[],
        failures: [] as string[],
        summary: "reports=skipped",
      };
  const reportsOk = reportsAssessment.passed;
  if (!reportsOk) {
    failures.push(...reportsAssessment.failures);
  }

  const passed = payloadOk && rbacOk && uiOk && reportsOk && failures.length === 0;
  const summary = [
    `adminGet=${obs.adminGet.status}`,
    `schemaValid=${payloadValidation.valid}(actions=${payloadValidation.totalAdjudicationActions ?? "n/a"},unique=${payloadValidation.uniqueAlarmsTouched ?? "n/a"},ops=${payloadValidation.operatorCount},batches=${payloadValidation.recentBulkBatchCount},backfill=${payloadValidation.backfillState ?? "n/a"})`,
    `rbac=${rbacOk ? "ok" : "failed"}(unauth=${obs.unauthGetStatus}${
      obs.unauthPostBackfillStatus !== undefined ? `/bf:${obs.unauthPostBackfillStatus}` : ""
    },viewer=${obs.viewerChecksExecuted ? String(obs.viewerGetStatus ?? "n/a") : "skipped"}${
      obs.viewerChecksExecuted && obs.viewerPostBackfillStatus !== undefined ? `/bf:${obs.viewerPostBackfillStatus}` : ""
    },operator=${obs.operatorChecksExecuted ? String(obs.operatorGetStatus ?? "n/a") : "skipped"}${
      obs.operatorChecksExecuted && obs.operatorPostBackfillStatus !== undefined ? `/bf:${obs.operatorPostBackfillStatus}` : ""
    }${obs.federationTokenGetStatus !== undefined ? `,fed=${obs.federationTokenGetStatus}` : ""})`,
    uiSummary,
    reportsAssessment.summary,
  ].join("; ");

  return {
    passed,
    payloadOk,
    rbacOk,
    uiOk,
    reportsOk,
    payloadValidation,
    summary,
    failures,
  };
}

export interface BulkDialogCheckboxLike {
  isVisible(): Promise<boolean>;
  isChecked(): Promise<boolean>;
  check(options?: {timeout?: number}): Promise<void>;
  click(options?: {timeout?: number}): Promise<void>;
  getAttribute?(name: string): Promise<string | null>;
}

export interface BulkDialogFieldLike {
  first(): {
    isVisible(): Promise<boolean>;
    inputValue(): Promise<string>;
    fill(value: string): Promise<void>;
  };
}

export interface BulkDialogLocatorLike {
  count(): Promise<number>;
  nth(index: number): BulkDialogCheckboxLike;
  first?(): {
    isVisible(): Promise<boolean>;
    inputValue(): Promise<string>;
    fill(value: string): Promise<void>;
  };
}

export interface BulkDialogSubmitButtonLike {
  isDisabled(): Promise<boolean>;
}

export interface BulkAdjudicationDialogLike {
  locator?(selector: string): BulkDialogLocatorLike;
  getByLabel?(text: string | RegExp): BulkDialogFieldLike;
}

export interface BulkAdjudicationDialogPrepResult {
  notesFilled: boolean;
  neutronConfirmationFound: boolean;
  neutronConfirmationChecked: boolean;
  submitDisabledBeforeNeutronAck: boolean | null;
}

/**
 * Ensures `BulkAdjudicationDialog` satisfies OSCAR v4.2.0+ safety & provenance
 * guards before clicking Submit while remaining a clean no-op on v4.1.x builds:
 * 1. Supplies a meaningful justification comment in Notes when empty (or forced).
 * 2. Detects and checks the Neutron bulk confirmation checkbox (`bulk-neutron-confirm-checkbox`) when present.
 */
export async function prepareBulkAdjudicationDialogForSubmit(
  dialog: BulkAdjudicationDialogLike,
  options: {
    notes?: string;
    forceFillNotes?: boolean;
    submitButton?: BulkDialogSubmitButtonLike;
  } = {},
): Promise<BulkAdjudicationDialogPrepResult> {
  let notesFilled = false;
  if (options.notes && options.notes.trim().length > 0) {
    const tryFillField = async (
      field: {isVisible(): Promise<boolean>; inputValue(): Promise<string>; fill(value: string): Promise<void>} | undefined,
    ): Promise<boolean> => {
      if (!field) return false;
      if (!(await field.isVisible().catch(() => false))) return false;
      const current = (await field.inputValue().catch(() => "")).trim();
      if (options.forceFillNotes || current.length === 0) {
        await field.fill(options.notes!);
        return true;
      }
      return false;
    };

    try {
      if (typeof dialog.locator === "function") {
        const byTestId = dialog.locator('[data-testid="bulk-adjudication-notes-input"]');
        if (typeof byTestId.first === "function") {
          notesFilled = await tryFillField(byTestId.first());
        }
      }
      if (!notesFilled && typeof dialog.getByLabel === "function") {
        notesFilled = await tryFillField(dialog.getByLabel(/Notes|Justification|Feedback/i).first());
      }
    } catch {
      // Narrow unit-test dialog mocks may not expose Notes field.
    }
  }

  let neutronConfirmationFound = false;
  let neutronConfirmationChecked = false;
  let submitDisabledBeforeNeutronAck: boolean | null = null;

  if (typeof dialog.locator === "function") {
    const checkMatchingInputs = async (selector: string): Promise<boolean> => {
      const checkboxes = dialog.locator!(selector);
      const count = await checkboxes.count().catch(() => 0);
      let handled = false;
      for (let i = 0; i < count; i++) {
        const cb = checkboxes.nth(i);
        const visible = await cb.isVisible().catch(() => false);
        if (!visible) continue;
        neutronConfirmationFound = true;
        if (submitDisabledBeforeNeutronAck === null && options.submitButton) {
          submitDisabledBeforeNeutronAck = await options.submitButton.isDisabled().catch(() => null);
        }
        const alreadyChecked = await cb.isChecked().catch(() => false);
        if (!alreadyChecked) {
          await cb.check({timeout: 5_000}).catch(() => cb.click({timeout: 5_000}));
        }
        neutronConfirmationChecked = await cb.isChecked().catch(() => true);
        handled = true;
      }
      return handled;
    };

    // Priority 1: explicit Neutron confirmation checkbox testid/aria/name selectors
    const handledExplicit = await checkMatchingInputs(
      [
        '[data-testid="bulk-neutron-confirm-checkbox"] input[type="checkbox"]',
        '[data-testid*="neutron" i] input[type="checkbox"]',
        'input[type="checkbox"][data-testid*="neutron" i]',
        'input[type="checkbox"][aria-label*="neutron" i]',
        'input[type="checkbox"][name*="neutron" i]',
      ].join(", "),
    );

    // Priority 2: any remaining visible confirmation checkbox inside BulkAdjudicationDialog
    // (BulkAdjudicationDialog has zero non-confirmation checkboxes on v4.1.x/v4.2.0)
    if (!handledExplicit) {
      await checkMatchingInputs('input[type="checkbox"]');
    }
  }

  return {
    notesFilled,
    neutronConfirmationFound,
    neutronConfirmationChecked,
    submitDisabledBeforeNeutronAck,
  };
}
