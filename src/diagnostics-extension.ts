/**
 * Pure, unit-testable helpers and assessment oracles for OSCAR v4.1.2+
 * Runtime Extension Domain #8 (`diagnostics` — Predictive Maintenance Rules
 * & Equipment Diagnostic Advisors).
 */

export const DIAGNOSTICS_EXTENSION_ENDPOINTS = {
  status: "/sensorhub/oscar/extensions/status",
  template: "/sensorhub/oscar/extensions/templates/diagnostics-pack.json",
  exportPack: "/sensorhub/oscar/extensions/diagnostics/export",
  upload: "/sensorhub/oscar/extensions/diagnostics/upload",
  action: "/sensorhub/oscar/extensions/diagnostics/action",
  liveRules: "/sensorhub/oscar/diagnostics/rules",
} as const;

export const DIAGNOSTICS_PACK_SCHEMA = "org.oscar.diagnostics-pack";
export const DIAGNOSTICS_PACK_VERSION = 1;
export const DIAGNOSTICS_MIN_BUILTIN_RULES = 19;
export const DIAGNOSTICS_MIN_BUILTIN_ADVISORS = 6;
export const DIAGNOSTICS_CANARY_RULE_ID = "oscar.builtin.gamma.diurnal-oscillation";
export const DIAGNOSTICS_CANARY_PARAM_NAME = "diurnalAmplitudeThresholdPct";
export const DIAGNOSTICS_CANARY_DEFAULT_VALUE = 20.0;
export const DIAGNOSTICS_CANARY_OVERRIDE_VALUE = 15.5;
export const DIAGNOSTICS_CANARY_INVALID_VALUE = 9999;

export interface DiagnosticsExtHttpObservation {
  status: number;
  body: unknown;
}

export interface DiagnosticsExtensionUiObservation {
  navStatus: number;
  diagnosticsTabVisible: boolean;
  diagnosticsPanelVisible: boolean;
  newPageErrors: number;
}

export interface DiagnosticsRuntimeExtensionObservation {
  /** Initial GET /sensorhub/oscar/extensions/status */
  initialStatus: DiagnosticsExtHttpObservation;
  /** Baseline GET /sensorhub/oscar/diagnostics/rules captured before upload */
  baselineRules?: DiagnosticsExtHttpObservation;
  /** GET /sensorhub/oscar/extensions/templates/diagnostics-pack.json */
  templatePack: DiagnosticsExtHttpObservation;
  /** GET /sensorhub/oscar/extensions/diagnostics/export */
  exportPack: DiagnosticsExtHttpObservation;
  /** Require activeRuleCatalog (>=20 rules) in both template and export (OSCAR >= 4.1.3) */
  requireActiveRuleCatalog?: boolean;
  /** Verbatim round-trip upload status for downloaded starter template (expected 200 when run) */
  templateRoundTripUploadStatus?: number;
  /** Verbatim round-trip upload status for downloaded active export (expected 200 when run) */
  exportRoundTripUploadStatus?: number;
  /** Unauthenticated RBAC probe HTTP statuses (expected 401/403/302) */
  unauthGetExportStatus: number;
  unauthPostUploadStatus: number;
  unauthPostActionStatus: number;
  /** Ephemeral Viewer-role RBAC probe HTTP statuses (expected 403 when executed) */
  viewerChecksExecuted: boolean;
  viewerGetExportStatus?: number;
  viewerPostUploadStatus?: number;
  viewerPostActionStatus?: number;
  /** Invalid out-of-bounds upload status (expected 400) and status immediately after */
  invalidUploadStatus: number;
  postInvalidStatus: DiagnosticsExtHttpObservation;
  /**
   * When true, a pre-existing custom diagnostics extension was active prior to
   * regression and was preserved without mutating or resetting it.
   */
  preservedPreExistingCustom?: boolean;
  /** Target rule & parameter overridden during the valid tuning upload test */
  targetRuleId?: string;
  targetParamName?: string;
  expectedOverrideValue?: number;
  /** Valid JSON rule pack upload response (expected HTTP 200) */
  validUpload?: DiagnosticsExtHttpObservation;
  /** Live GET /sensorhub/oscar/diagnostics/rules immediately after valid upload */
  rulesAfterUpload?: DiagnosticsExtHttpObservation;
  /** Explicit POST /sensorhub/oscar/extensions/diagnostics/action {action:"reset"} response */
  resetAction?: DiagnosticsExtHttpObservation;
  /** Live GET /sensorhub/oscar/diagnostics/rules immediately after reset */
  rulesAfterReset?: DiagnosticsExtHttpObservation;
  /** Browser UI verification on /extensions?tab=diagnostics */
  ui: DiagnosticsExtensionUiObservation;
}

export interface DiagnosticsRuntimeExtensionAssessment {
  passed: boolean;
  statusOk: boolean;
  templateOk: boolean;
  exportOk: boolean;
  rbacOk: boolean;
  invalidUploadOk: boolean;
  validUploadOk: boolean;
  liveRulesOverrideOk: boolean;
  resetOk: boolean;
  uiOk: boolean;
  builtinRuleCount: number | null;
  builtinAdvisorCount: number | null;
  activeSource: string | null;
  baselineParamValue: number | null;
  overriddenParamValue: number | null;
  restoredParamValue: number | null;
  summary: string;
  failures: string[];
}

export interface ExtractedRuleParameter {
  foundRule: boolean;
  foundParam: boolean;
  effectiveValue: number | null;
  defaultValue: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isAuthRejectedStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 302;
}

function numbersClose(a: number, b: number, epsilon = 1e-6): boolean {
  return Math.abs(a - b) <= epsilon;
}

function normalizedStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    out.push(item.trim());
  }
  return out.sort();
}

/**
 * Builds a valid, non-destructive `org.oscar.diagnostics-pack` v1 tuning pack
 * overriding a single built-in parameter within its declared `[5.0, 80.0]` range.
 */
export function buildValidDiagnosticsTuningPack(
  overrideValue: number = DIAGNOSTICS_CANARY_OVERRIDE_VALUE,
): Record<string, unknown> {
  return {
    schema: DIAGNOSTICS_PACK_SCHEMA,
    version: DIAGNOSTICS_PACK_VERSION,
    packId: "reg-diag-tuning",
    packVersion: "1.0.0",
    displayName: "Regression Predictive Maintenance Tuning Pack",
    description: "Non-destructive single-parameter tuning pack for OSCAR v4.1.2+ regression verification.",
    disabledRuleIds: [],
    ruleParameterOverrides: {
      [DIAGNOSTICS_CANARY_RULE_ID]: {
        [DIAGNOSTICS_CANARY_PARAM_NAME]: overrideValue,
      },
    },
  };
}

/**
 * Builds an invalid `org.oscar.diagnostics-pack` v1 payload with an out-of-bounds
 * threshold (`diurnalAmplitudeThresholdPct: 9999`, outside `[5.0, 80.0]`) that
 * OSCAR must fail-fast reject with HTTP 400 without mutating active state.
 */
export function buildInvalidOutOfBoundsDiagnosticsPack(
  invalidValue: number = DIAGNOSTICS_CANARY_INVALID_VALUE,
): Record<string, unknown> {
  return {
    schema: DIAGNOSTICS_PACK_SCHEMA,
    version: DIAGNOSTICS_PACK_VERSION,
    packId: "reg-diag-invalid",
    packVersion: "1.0.0",
    displayName: "Regression Invalid Out-Of-Bounds Pack",
    description: "Intentionally out-of-bounds parameter value that must be rejected with HTTP 400.",
    disabledRuleIds: [],
    ruleParameterOverrides: {
      [DIAGNOSTICS_CANARY_RULE_ID]: {
        [DIAGNOSTICS_CANARY_PARAM_NAME]: invalidValue,
      },
    },
  };
}

/**
 * Extracts the `diagnostics` status object from a full `/extensions/status`
 * (or `/extensions/diagnostics/upload` / `/action`) response envelope.
 */
export function extractDiagnosticsStatus(body: unknown): Record<string, unknown> | null {
  if (!isRecord(body)) return null;
  if (!isRecord(body.diagnostics)) return null;
  return body.diagnostics;
}

/**
 * Validates the read-only `activeRuleCatalog` array embedded in OSCAR >= 4.1.3
 * diagnostics starter templates and exported packs.
 */
export function validateActiveRuleCatalog(
  catalog: unknown,
  label: string,
  minRules = 20,
): string[] {
  const errors: string[] = [];
  if (!Array.isArray(catalog)) {
    return [`${label}.activeRuleCatalog must be an array`];
  }
  if (catalog.length < minRules) {
    errors.push(`${label}.activeRuleCatalog has ${catalog.length} rules (expected >= ${minRules})`);
  }
  for (let i = 0; i < catalog.length; i++) {
    const entry = catalog[i];
    if (!isRecord(entry)) {
      errors.push(`${label}.activeRuleCatalog[${i}] must be an object`);
      continue;
    }
    if (typeof entry.ruleId !== "string" || entry.ruleId.trim().length === 0) {
      errors.push(`${label}.activeRuleCatalog[${i}].ruleId must be a non-empty string`);
    }
    if (typeof entry.targetDtc !== "string") {
      errors.push(`${label}.activeRuleCatalog[${i}].targetDtc must be a string`);
    }
    if (typeof entry.displayName !== "string" || entry.displayName.trim().length === 0) {
      errors.push(`${label}.activeRuleCatalog[${i}].displayName must be a non-empty string`);
    }
    if (typeof entry.enabled !== "boolean") {
      errors.push(`${label}.activeRuleCatalog[${i}].enabled must be a boolean`);
    }
    if (!Array.isArray(entry.parameters)) {
      errors.push(`${label}.activeRuleCatalog[${i}].parameters must be an array`);
    } else {
      for (let j = 0; j < entry.parameters.length; j++) {
        const param = entry.parameters[j];
        if (!isRecord(param) || typeof param.name !== "string" || param.name.trim().length === 0) {
          errors.push(`${label}.activeRuleCatalog[${i}].parameters[${j}] missing valid name`);
          break;
        }
        if (param.defaultValue === undefined || param.effectiveValue === undefined) {
          errors.push(`${label}.activeRuleCatalog[${i}].parameters[${j}] missing defaultValue/effectiveValue`);
          break;
        }
      }
    }
  }
  return errors;
}

/**
 * Validates that a parsed JSON document conforms to `org.oscar.diagnostics-pack` v1.
 */
export function validateDiagnosticsPackV1(
  body: unknown,
  label: string,
  options: {requireActiveRuleCatalog?: boolean; minCatalogRules?: number} = {},
): string[] {
  const errors: string[] = [];
  if (!isRecord(body)) {
    return [`${label} payload is not a JSON object`];
  }
  if (body.schema !== DIAGNOSTICS_PACK_SCHEMA) {
    errors.push(`${label}.schema=${String(body.schema)} (expected ${DIAGNOSTICS_PACK_SCHEMA})`);
  }
  if (body.version !== DIAGNOSTICS_PACK_VERSION) {
    errors.push(`${label}.version=${String(body.version)} (expected ${DIAGNOSTICS_PACK_VERSION})`);
  }
  if (body.packId !== undefined && typeof body.packId !== "string") {
    errors.push(`${label}.packId must be a string when present`);
  }
  if (body.packVersion !== undefined && typeof body.packVersion !== "string") {
    errors.push(`${label}.packVersion must be a string when present`);
  }
  if (!Array.isArray(body.disabledRuleIds)) {
    errors.push(`${label}.disabledRuleIds must be an array`);
  } else if (!body.disabledRuleIds.every((id) => typeof id === "string")) {
    errors.push(`${label}.disabledRuleIds must contain only strings`);
  }
  if (!isRecord(body.ruleParameterOverrides)) {
    errors.push(`${label}.ruleParameterOverrides must be an object`);
  } else {
    for (const [ruleId, params] of Object.entries(body.ruleParameterOverrides)) {
      if (!isRecord(params)) {
        errors.push(`${label}.ruleParameterOverrides[${ruleId}] must be an object`);
      }
    }
  }
  if (body.activeRuleCatalog !== undefined || options.requireActiveRuleCatalog) {
    errors.push(...validateActiveRuleCatalog(body.activeRuleCatalog, label, options.minCatalogRules ?? 20));
  }
  return errors;
}

/**
 * Looks up a specific `(ruleId, paramName)` descriptor inside a
 * `GET /sensorhub/oscar/diagnostics/rules` JSON response.
 */
export function extractRuleParameterValue(
  rulesBody: unknown,
  ruleId: string,
  paramName: string,
): ExtractedRuleParameter {
  if (!isRecord(rulesBody) || !Array.isArray(rulesBody.rules)) {
    return {foundRule: false, foundParam: false, effectiveValue: null, defaultValue: null};
  }
  const rule = rulesBody.rules.find(
    (entry): entry is Record<string, unknown> => isRecord(entry) && entry.ruleId === ruleId,
  );
  if (!rule) {
    return {foundRule: false, foundParam: false, effectiveValue: null, defaultValue: null};
  }
  if (!Array.isArray(rule.parameters)) {
    return {foundRule: true, foundParam: false, effectiveValue: null, defaultValue: null};
  }
  const param = rule.parameters.find(
    (entry): entry is Record<string, unknown> => isRecord(entry) && entry.name === paramName,
  );
  if (!param) {
    return {foundRule: true, foundParam: false, effectiveValue: null, defaultValue: null};
  }
  const effectiveValue = isFiniteNumber(param.effectiveValue) ? param.effectiveValue : null;
  const defaultValue = isFiniteNumber(param.defaultValue) ? param.defaultValue : null;
  return {foundRule: true, foundParam: true, effectiveValue, defaultValue};
}

/**
 * Pure oracle assessing the full OSCAR v4.1.2+ Runtime Extension Domain #8
 * (`diagnostics`) verification across status, starter template, export, RBAC,
 * fail-fast invalid pack rejection, live JSON rule pack upload + `/diagnostics/rules`
 * reflection, explicit reset + live revert, and `/extensions?tab=diagnostics` UI.
 */
export function assessDiagnosticsRuntimeExtension(
  obs: DiagnosticsRuntimeExtensionObservation,
): DiagnosticsRuntimeExtensionAssessment {
  const failures: string[] = [];
  const targetRuleId = obs.targetRuleId ?? DIAGNOSTICS_CANARY_RULE_ID;
  const targetParamName = obs.targetParamName ?? DIAGNOSTICS_CANARY_PARAM_NAME;
  const expectedOverrideValue = obs.expectedOverrideValue ?? DIAGNOSTICS_CANARY_OVERRIDE_VALUE;

  // 1. Initial GET /sensorhub/oscar/extensions/status
  const statusStartErrs = failures.length;
  let builtinRuleCount: number | null = null;
  let builtinAdvisorCount: number | null = null;
  let activeSource: string | null = null;

  if (obs.initialStatus.status !== 200) {
    failures.push(`GET /extensions/status HTTP ${obs.initialStatus.status} (expected 200)`);
  }
  const initialDiag = extractDiagnosticsStatus(obs.initialStatus.body);
  if (!initialDiag) {
    failures.push("GET /extensions/status missing diagnostics object");
  } else {
    if (isNonNegativeInteger(initialDiag.builtinRuleCount)) {
      builtinRuleCount = initialDiag.builtinRuleCount;
      if (builtinRuleCount < DIAGNOSTICS_MIN_BUILTIN_RULES) {
        failures.push(
          `diagnostics.builtinRuleCount=${builtinRuleCount} (expected >= ${DIAGNOSTICS_MIN_BUILTIN_RULES})`,
        );
      }
    } else {
      failures.push(`diagnostics.builtinRuleCount invalid: ${String(initialDiag.builtinRuleCount)}`);
    }

    if (isNonNegativeInteger(initialDiag.builtinAdvisorCount)) {
      builtinAdvisorCount = initialDiag.builtinAdvisorCount;
      if (builtinAdvisorCount < DIAGNOSTICS_MIN_BUILTIN_ADVISORS) {
        failures.push(
          `diagnostics.builtinAdvisorCount=${builtinAdvisorCount} (expected >= ${DIAGNOSTICS_MIN_BUILTIN_ADVISORS})`,
        );
      }
    } else {
      failures.push(`diagnostics.builtinAdvisorCount invalid: ${String(initialDiag.builtinAdvisorCount)}`);
    }

    if (initialDiag.activeSource === "builtin" || initialDiag.activeSource === "custom") {
      activeSource = initialDiag.activeSource;
    } else {
      failures.push(`diagnostics.activeSource=${String(initialDiag.activeSource)} (expected "builtin" or "custom")`);
    }

    if (typeof initialDiag.customActive === "boolean" && activeSource !== null) {
      const expectedSource = initialDiag.customActive ? "custom" : "builtin";
      if (activeSource !== expectedSource) {
        failures.push(
          `diagnostics.activeSource="${activeSource}" contradicts customActive=${String(initialDiag.customActive)}`,
        );
      }
    }

    if (
      typeof initialDiag.totalRuleCount === "number" &&
      builtinRuleCount !== null &&
      initialDiag.totalRuleCount < builtinRuleCount
    ) {
      failures.push(
        `diagnostics.totalRuleCount (${initialDiag.totalRuleCount}) < builtinRuleCount (${builtinRuleCount})`,
      );
    }

    if (
      typeof initialDiag.totalAdvisorCount === "number" &&
      builtinAdvisorCount !== null &&
      initialDiag.totalAdvisorCount < builtinAdvisorCount
    ) {
      failures.push(
        `diagnostics.totalAdvisorCount (${initialDiag.totalAdvisorCount}) < builtinAdvisorCount (${builtinAdvisorCount})`,
      );
    }
  }
  const statusOk = failures.length === statusStartErrs;

  // 2. Starter template GET /sensorhub/oscar/extensions/templates/diagnostics-pack.json
  const catalogOpts = {
    ...(obs.requireActiveRuleCatalog ? {requireActiveRuleCatalog: true} : {}),
    minCatalogRules: builtinRuleCount ?? 20,
  };
  const templateStartErrs = failures.length;
  if (obs.templatePack.status !== 200) {
    failures.push(`GET /extensions/templates/diagnostics-pack.json HTTP ${obs.templatePack.status} (expected 200)`);
  } else {
    failures.push(...validateDiagnosticsPackV1(obs.templatePack.body, "template", catalogOpts));
  }
  if (obs.templateRoundTripUploadStatus !== undefined && obs.templateRoundTripUploadStatus !== 200) {
    failures.push(
      `verbatim round-trip POST template -> /extensions/diagnostics/upload HTTP ${obs.templateRoundTripUploadStatus} (expected 200)`,
    );
  }
  const templateOk = failures.length === templateStartErrs;

  // 3. Export GET /sensorhub/oscar/extensions/diagnostics/export
  const exportStartErrs = failures.length;
  if (obs.exportPack.status !== 200) {
    failures.push(`GET /extensions/diagnostics/export HTTP ${obs.exportPack.status} (expected 200)`);
  } else {
    failures.push(...validateDiagnosticsPackV1(obs.exportPack.body, "export", catalogOpts));
  }
  if (obs.exportRoundTripUploadStatus !== undefined && obs.exportRoundTripUploadStatus !== 200) {
    failures.push(
      `verbatim round-trip POST export -> /extensions/diagnostics/upload HTTP ${obs.exportRoundTripUploadStatus} (expected 200)`,
    );
  }
  const exportOk = failures.length === exportStartErrs;

  // 4. RBAC (Unauthenticated 401/403/302 & Viewer 403 across export, upload, action)
  const rbacStartErrs = failures.length;
  if (!isAuthRejectedStatus(obs.unauthGetExportStatus)) {
    failures.push(
      `unauth GET /extensions/diagnostics/export HTTP ${obs.unauthGetExportStatus} (expected 401/403/302)`,
    );
  }
  if (!isAuthRejectedStatus(obs.unauthPostUploadStatus)) {
    failures.push(
      `unauth POST /extensions/diagnostics/upload HTTP ${obs.unauthPostUploadStatus} (expected 401/403/302)`,
    );
  }
  if (!isAuthRejectedStatus(obs.unauthPostActionStatus)) {
    failures.push(
      `unauth POST /extensions/diagnostics/action HTTP ${obs.unauthPostActionStatus} (expected 401/403/302)`,
    );
  }
  if (obs.viewerChecksExecuted) {
    if (obs.viewerGetExportStatus !== 403) {
      failures.push(
        `viewer GET /extensions/diagnostics/export HTTP ${String(obs.viewerGetExportStatus)} (expected 403)`,
      );
    }
    if (obs.viewerPostUploadStatus !== 403) {
      failures.push(
        `viewer POST /extensions/diagnostics/upload HTTP ${String(obs.viewerPostUploadStatus)} (expected 403)`,
      );
    }
    if (obs.viewerPostActionStatus !== 403) {
      failures.push(
        `viewer POST /extensions/diagnostics/action HTTP ${String(obs.viewerPostActionStatus)} (expected 403)`,
      );
    }
  }
  const rbacOk = failures.length === rbacStartErrs;

  // 5. Invalid / out-of-bounds upload rejected HTTP 400 + zero active state mutation
  const invalidStartErrs = failures.length;
  if (obs.invalidUploadStatus !== 400) {
    failures.push(
      `invalid out-of-bounds POST /extensions/diagnostics/upload HTTP ${obs.invalidUploadStatus} (expected 400)`,
    );
  }
  if (obs.postInvalidStatus.status !== 200) {
    failures.push(
      `post-invalid GET /extensions/status HTTP ${obs.postInvalidStatus.status} (expected 200)`,
    );
  } else {
    const postInvalidDiag = extractDiagnosticsStatus(obs.postInvalidStatus.body);
    if (!postInvalidDiag) {
      failures.push("post-invalid GET /extensions/status missing diagnostics object");
    } else if (initialDiag) {
      if (postInvalidDiag.activeSource !== initialDiag.activeSource) {
        failures.push(
          `invalid upload mutated activeSource (${String(initialDiag.activeSource)} -> ${String(postInvalidDiag.activeSource)})`,
        );
      }
      if (postInvalidDiag.customActive !== initialDiag.customActive) {
        failures.push(
          `invalid upload mutated customActive (${String(initialDiag.customActive)} -> ${String(postInvalidDiag.customActive)})`,
        );
      }
      if (postInvalidDiag.parameterOverrideCount !== initialDiag.parameterOverrideCount) {
        failures.push(
          `invalid upload mutated parameterOverrideCount (${String(initialDiag.parameterOverrideCount)} -> ${String(postInvalidDiag.parameterOverrideCount)})`,
        );
      }
      if (postInvalidDiag.packageKind !== initialDiag.packageKind) {
        failures.push(
          `invalid upload mutated packageKind (${String(initialDiag.packageKind)} -> ${String(postInvalidDiag.packageKind)})`,
        );
      }
      const beforeIds = normalizedStringList(initialDiag.overriddenRuleIds);
      const afterIds = normalizedStringList(postInvalidDiag.overriddenRuleIds);
      if (beforeIds && afterIds && JSON.stringify(beforeIds) !== JSON.stringify(afterIds)) {
        failures.push(
          `invalid upload mutated overriddenRuleIds (${JSON.stringify(beforeIds)} -> ${JSON.stringify(afterIds)})`,
        );
      }
    }
  }
  const invalidUploadOk = failures.length === invalidStartErrs;

  // Extract baseline parameter value if available
  const baselineExtracted = obs.baselineRules?.status === 200
    ? extractRuleParameterValue(obs.baselineRules.body, targetRuleId, targetParamName)
    : null;
  const baselineParamValue = baselineExtracted?.effectiveValue ?? null;

  let validUploadOk = true;
  let liveRulesOverrideOk = true;
  let resetOk = true;
  let overriddenParamValue: number | null = null;
  let restoredParamValue: number | null = null;

  if (!obs.preservedPreExistingCustom) {
    // 6. Valid non-destructive JSON rule pack upload
    const uploadStartErrs = failures.length;
    if (!obs.validUpload) {
      failures.push("validUpload observation missing");
    } else if (obs.validUpload.status !== 200) {
      failures.push(`valid POST /extensions/diagnostics/upload HTTP ${obs.validUpload.status} (expected 200)`);
    } else {
      const uploadDiag = extractDiagnosticsStatus(obs.validUpload.body);
      if (!uploadDiag) {
        failures.push("valid upload response missing diagnostics object");
      } else {
        if (uploadDiag.customActive !== true) {
          failures.push(`valid upload diagnostics.customActive=${String(uploadDiag.customActive)} (expected true)`);
        }
        if (uploadDiag.activeSource !== undefined && uploadDiag.activeSource !== "custom") {
          failures.push(`valid upload diagnostics.activeSource=${String(uploadDiag.activeSource)} (expected "custom")`);
        }
        if (uploadDiag.packageKind !== "json-pack") {
          failures.push(`valid upload diagnostics.packageKind=${String(uploadDiag.packageKind)} (expected "json-pack")`);
        }
        if (!isNonNegativeInteger(uploadDiag.parameterOverrideCount) || uploadDiag.parameterOverrideCount < 1) {
          failures.push(
            `valid upload diagnostics.parameterOverrideCount=${String(uploadDiag.parameterOverrideCount)} (expected >= 1)`,
          );
        }
        const overriddenIds = normalizedStringList(uploadDiag.overriddenRuleIds);
        if (!overriddenIds || !overriddenIds.includes(targetRuleId)) {
          failures.push(
            `valid upload diagnostics.overriddenRuleIds missing "${targetRuleId}" (got ${JSON.stringify(uploadDiag.overriddenRuleIds)})`,
          );
        }
      }
    }
    validUploadOk = failures.length === uploadStartErrs;

    // 7. Live GET /sensorhub/oscar/diagnostics/rules reflects override immediately
    const liveRulesStartErrs = failures.length;
    if (!obs.rulesAfterUpload) {
      failures.push("rulesAfterUpload observation missing");
    } else if (obs.rulesAfterUpload.status !== 200) {
      failures.push(`post-upload GET /diagnostics/rules HTTP ${obs.rulesAfterUpload.status} (expected 200)`);
    } else {
      const afterUploadParam = extractRuleParameterValue(obs.rulesAfterUpload.body, targetRuleId, targetParamName);
      overriddenParamValue = afterUploadParam.effectiveValue;
      if (!afterUploadParam.foundRule) {
        failures.push(`post-upload /diagnostics/rules missing rule "${targetRuleId}"`);
      } else if (!afterUploadParam.foundParam) {
        failures.push(`post-upload /diagnostics/rules rule "${targetRuleId}" missing parameter "${targetParamName}"`);
      } else if (
        afterUploadParam.effectiveValue === null ||
        !numbersClose(afterUploadParam.effectiveValue, expectedOverrideValue)
      ) {
        failures.push(
          `post-upload ${targetRuleId}.${targetParamName} effectiveValue=${String(afterUploadParam.effectiveValue)} (expected ${expectedOverrideValue})`,
        );
      }
    }
    liveRulesOverrideOk = failures.length === liveRulesStartErrs;

    // 8. Explicit reset action + live GET /sensorhub/oscar/diagnostics/rules revert
    const resetStartErrs = failures.length;
    if (!obs.resetAction) {
      failures.push("resetAction observation missing");
    } else if (obs.resetAction.status !== 200) {
      failures.push(`POST /extensions/diagnostics/action reset HTTP ${obs.resetAction.status} (expected 200)`);
    } else {
      const resetDiag = extractDiagnosticsStatus(obs.resetAction.body);
      if (!resetDiag) {
        failures.push("reset action response missing diagnostics object");
      } else {
        if (resetDiag.customActive !== false) {
          failures.push(`reset diagnostics.customActive=${String(resetDiag.customActive)} (expected false)`);
        }
        if (resetDiag.activeSource !== "builtin") {
          failures.push(`reset diagnostics.activeSource=${String(resetDiag.activeSource)} (expected "builtin")`);
        }
        if (resetDiag.parameterOverrideCount !== 0) {
          failures.push(
            `reset diagnostics.parameterOverrideCount=${String(resetDiag.parameterOverrideCount)} (expected 0)`,
          );
        }
        if (Array.isArray(resetDiag.overriddenRuleIds) && resetDiag.overriddenRuleIds.length !== 0) {
          failures.push(
            `reset diagnostics.overriddenRuleIds not empty: ${JSON.stringify(resetDiag.overriddenRuleIds)}`,
          );
        }
      }
    }

    if (!obs.rulesAfterReset) {
      failures.push("rulesAfterReset observation missing");
    } else if (obs.rulesAfterReset.status !== 200) {
      failures.push(`post-reset GET /diagnostics/rules HTTP ${obs.rulesAfterReset.status} (expected 200)`);
    } else {
      const afterResetParam = extractRuleParameterValue(obs.rulesAfterReset.body, targetRuleId, targetParamName);
      restoredParamValue = afterResetParam.effectiveValue;
      if (!afterResetParam.foundRule) {
        failures.push(`post-reset /diagnostics/rules missing rule "${targetRuleId}"`);
      } else if (!afterResetParam.foundParam) {
        failures.push(`post-reset /diagnostics/rules rule "${targetRuleId}" missing parameter "${targetParamName}"`);
      } else if (afterResetParam.effectiveValue === null) {
        failures.push(`post-reset ${targetRuleId}.${targetParamName} effectiveValue is missing/non-numeric`);
      } else {
        const expectedRestored = baselineParamValue ?? afterResetParam.defaultValue;
        if (expectedRestored !== null && !numbersClose(afterResetParam.effectiveValue, expectedRestored)) {
          failures.push(
            `post-reset ${targetRuleId}.${targetParamName} effectiveValue=${afterResetParam.effectiveValue} did not revert to ${expectedRestored}`,
          );
        } else if (
          expectedRestored === null &&
          numbersClose(afterResetParam.effectiveValue, expectedOverrideValue)
        ) {
          failures.push(
            `post-reset ${targetRuleId}.${targetParamName} remained stuck at override ${expectedOverrideValue}`,
          );
        }
      }
    }
    resetOk = failures.length === resetStartErrs;
  }

  // 9. Browser UI verification on /extensions?tab=diagnostics
  const uiStartErrs = failures.length;
  if (obs.ui.navStatus < 200 || obs.ui.navStatus >= 400) {
    failures.push(`UI navigation /extensions?tab=diagnostics HTTP ${obs.ui.navStatus}`);
  }
  if (!obs.ui.diagnosticsTabVisible) {
    failures.push("UI extensions-tab-diagnostics tab not visible on /extensions?tab=diagnostics");
  }
  if (!obs.ui.diagnosticsPanelVisible) {
    failures.push("UI diagnostics-extension-panel not visible on /extensions?tab=diagnostics");
  }
  if (obs.ui.newPageErrors !== 0) {
    failures.push(`UI raised ${obs.ui.newPageErrors} page error(s) on /extensions?tab=diagnostics`);
  }
  const uiOk = failures.length === uiStartErrs;

  const summary = [
    `status=${statusOk}(rules=${String(builtinRuleCount)},advisors=${String(builtinAdvisorCount)},src=${String(activeSource)})`,
    `template=${templateOk}`,
    `export=${exportOk}`,
    `rbac=${rbacOk}(unauth=${obs.unauthGetExportStatus}/${obs.unauthPostUploadStatus}/${obs.unauthPostActionStatus},viewer=${
      obs.viewerChecksExecuted
        ? `${String(obs.viewerGetExportStatus)}/${String(obs.viewerPostUploadStatus)}/${String(obs.viewerPostActionStatus)}`
        : "skipped"
    })`,
    `invalid400=${invalidUploadOk}(http=${obs.invalidUploadStatus})`,
    obs.preservedPreExistingCustom
      ? "lifecycle=preserved-custom"
      : `upload=${validUploadOk}; liveRule=${liveRulesOverrideOk}(${String(baselineParamValue)}->${String(overriddenParamValue)}->${String(restoredParamValue)}); reset=${resetOk}`,
    `ui=${uiOk}(tab=${obs.ui.diagnosticsTabVisible},panel=${obs.ui.diagnosticsPanelVisible},errs=${obs.ui.newPageErrors})`,
  ].join("; ");

  return {
    passed: failures.length === 0,
    statusOk,
    templateOk,
    exportOk,
    rbacOk,
    invalidUploadOk,
    validUploadOk,
    liveRulesOverrideOk,
    resetOk,
    uiOk,
    builtinRuleCount,
    builtinAdvisorCount,
    activeSource,
    baselineParamValue,
    overriddenParamValue,
    restoredParamValue,
    summary,
    failures,
  };
}
