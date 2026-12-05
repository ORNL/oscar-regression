import assert from "node:assert/strict";
import test from "node:test";
import {
  assessDiagnosticsRuntimeExtension,
  buildInvalidOutOfBoundsDiagnosticsPack,
  buildValidDiagnosticsTuningPack,
  DIAGNOSTICS_CANARY_DEFAULT_VALUE,
  DIAGNOSTICS_CANARY_INVALID_VALUE,
  DIAGNOSTICS_CANARY_OVERRIDE_VALUE,
  DIAGNOSTICS_CANARY_PARAM_NAME,
  DIAGNOSTICS_CANARY_RULE_ID,
  DIAGNOSTICS_PACK_SCHEMA,
  DIAGNOSTICS_PACK_VERSION,
  extractRuleParameterValue,
  validateDiagnosticsPackV1,
  type DiagnosticsRuntimeExtensionObservation,
} from "../src/diagnostics-extension.js";
import {isReleaseAtLeast} from "../src/storage-oracles.js";

function makeBuiltinDiagnosticsStatus(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    activeSource: "builtin",
    customActive: false,
    packageKind: "builtin",
    fileName: "",
    sha256: "",
    packId: "",
    packVersion: "",
    displayName: "",
    description: "",
    builtinRuleCount: 19,
    customRuleCount: 0,
    totalRuleCount: 19,
    disabledRuleCount: 0,
    disabledRuleIds: [],
    parameterOverrideCount: 0,
    overriddenRuleIds: [],
    customRuleIds: [],
    builtinAdvisorCount: 6,
    customAdvisorCount: 0,
    totalAdvisorCount: 6,
    customAdvisorIds: [],
    loadedAt: null,
    lastError: "",
    ...overrides,
  };
}

function makeCustomDiagnosticsStatus(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return makeBuiltinDiagnosticsStatus({
    activeSource: "custom",
    customActive: true,
    packageKind: "json-pack",
    fileName: "reg-diag-tuning.json",
    sha256: "a".repeat(64),
    packId: "reg-diag-tuning",
    packVersion: "1.0.0",
    displayName: "Regression Predictive Maintenance Tuning Pack",
    parameterOverrideCount: 1,
    overriddenRuleIds: [DIAGNOSTICS_CANARY_RULE_ID],
    loadedAt: "2026-12-04T20:00:00Z",
    ...overrides,
  });
}

function makeRulesPayload(effectiveValue: number, defaultValue = DIAGNOSTICS_CANARY_DEFAULT_VALUE): Record<string, unknown> {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-04T20:00:00Z",
    rules: [
      {
        ruleId: DIAGNOSTICS_CANARY_RULE_ID,
        version: "4.1.0",
        displayName: "Gamma Diurnal Oscillation",
        targetDtc: "DIAG_GAMMA_DIURNAL",
        builtIn: true,
        enabled: true,
        parameters: [
          {
            name: DIAGNOSTICS_CANARY_PARAM_NAME,
            type: "DOUBLE",
            defaultValue,
            effectiveValue,
            minValue: 5.0,
            maxValue: 80.0,
            unit: "%",
            description: "Peak-to-mean diurnal gamma background oscillation percentage triggering maintenance review",
          },
          {
            name: "minConsecutiveDays",
            type: "INT",
            defaultValue: 3,
            effectiveValue: 3,
            minValue: 1,
            maxValue: 7,
            unit: "days",
          },
        ],
      },
    ],
  };
}

function makeHappyObservation(
  overrides: Partial<DiagnosticsRuntimeExtensionObservation> = {},
): DiagnosticsRuntimeExtensionObservation {
  const builtinEnvelope = {diagnostics: makeBuiltinDiagnosticsStatus()};
  const customEnvelope = {diagnostics: makeCustomDiagnosticsStatus()};
  return {
    initialStatus: {status: 200, body: builtinEnvelope},
    baselineRules: {status: 200, body: makeRulesPayload(DIAGNOSTICS_CANARY_DEFAULT_VALUE)},
    templatePack: {status: 200, body: buildValidDiagnosticsTuningPack(15.0)},
    exportPack: {
      status: 200,
      body: {
        schema: DIAGNOSTICS_PACK_SCHEMA,
        version: DIAGNOSTICS_PACK_VERSION,
        packId: "active-config",
        packVersion: "1.0.0",
        disabledRuleIds: [],
        ruleParameterOverrides: {},
      },
    },
    unauthGetExportStatus: 401,
    unauthPostUploadStatus: 401,
    unauthPostActionStatus: 401,
    viewerChecksExecuted: true,
    viewerGetExportStatus: 403,
    viewerPostUploadStatus: 403,
    viewerPostActionStatus: 403,
    invalidUploadStatus: 400,
    postInvalidStatus: {status: 200, body: builtinEnvelope},
    targetRuleId: DIAGNOSTICS_CANARY_RULE_ID,
    targetParamName: DIAGNOSTICS_CANARY_PARAM_NAME,
    expectedOverrideValue: DIAGNOSTICS_CANARY_OVERRIDE_VALUE,
    validUpload: {status: 200, body: customEnvelope},
    rulesAfterUpload: {status: 200, body: makeRulesPayload(DIAGNOSTICS_CANARY_OVERRIDE_VALUE)},
    resetAction: {status: 200, body: builtinEnvelope},
    rulesAfterReset: {status: 200, body: makeRulesPayload(DIAGNOSTICS_CANARY_DEFAULT_VALUE)},
    ui: {
      navStatus: 200,
      diagnosticsTabVisible: true,
      diagnosticsPanelVisible: true,
      newPageErrors: 0,
    },
    ...overrides,
  };
}

test("assessDiagnosticsRuntimeExtension passes on complete valid v4.1.2+ lifecycle observation", () => {
  const result = assessDiagnosticsRuntimeExtension(makeHappyObservation());
  assert.equal(result.passed, true, result.failures.join(" | "));
  assert.equal(result.statusOk, true);
  assert.equal(result.templateOk, true);
  assert.equal(result.exportOk, true);
  assert.equal(result.rbacOk, true);
  assert.equal(result.invalidUploadOk, true);
  assert.equal(result.validUploadOk, true);
  assert.equal(result.liveRulesOverrideOk, true);
  assert.equal(result.resetOk, true);
  assert.equal(result.uiOk, true);
  assert.equal(result.builtinRuleCount, 19);
  assert.equal(result.builtinAdvisorCount, 6);
  assert.equal(result.activeSource, "builtin");
  assert.equal(result.baselineParamValue, 20.0);
  assert.equal(result.overriddenParamValue, 15.5);
  assert.equal(result.restoredParamValue, 20.0);
  assert.deepEqual(result.failures, []);
});

test("assessDiagnosticsRuntimeExtension fails on bad initial status, missing diagnostics, or insufficient builtin counts", () => {
  const http500 = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({initialStatus: {status: 500, body: null}}),
  );
  assert.equal(http500.passed, false);
  assert.equal(http500.statusOk, false);
  assert.ok(http500.failures.some((f) => f.includes("HTTP 500")));

  const missingDiag = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({initialStatus: {status: 200, body: {ocr: {customActive: false}}}}),
  );
  assert.equal(missingDiag.passed, false);
  assert.equal(missingDiag.statusOk, false);
  assert.ok(missingDiag.failures.some((f) => f.includes("missing diagnostics object")));

  const lowCounts = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      initialStatus: {
        status: 200,
        body: {
          diagnostics: makeBuiltinDiagnosticsStatus({
            builtinRuleCount: 18,
            builtinAdvisorCount: 5,
            activeSource: "unknown",
          }),
        },
      },
      postInvalidStatus: {
        status: 200,
        body: {
          diagnostics: makeBuiltinDiagnosticsStatus({
            builtinRuleCount: 18,
            builtinAdvisorCount: 5,
            activeSource: "unknown",
          }),
        },
      },
    }),
  );
  assert.equal(lowCounts.passed, false);
  assert.equal(lowCounts.statusOk, false);
  assert.ok(lowCounts.failures.some((f) => f.includes("builtinRuleCount=18")));
  assert.ok(lowCounts.failures.some((f) => f.includes("builtinAdvisorCount=5")));
  assert.ok(lowCounts.failures.some((f) => f.includes("activeSource=unknown")));

  const mismatchedSource = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      initialStatus: {
        status: 200,
        body: {diagnostics: makeBuiltinDiagnosticsStatus({customActive: true, activeSource: "builtin"})},
      },
      postInvalidStatus: {
        status: 200,
        body: {diagnostics: makeBuiltinDiagnosticsStatus({customActive: true, activeSource: "builtin"})},
      },
    }),
  );
  assert.equal(mismatchedSource.passed, false);
  assert.equal(mismatchedSource.statusOk, false);
  assert.ok(mismatchedSource.failures.some((f) => f.includes("contradicts customActive")));
});

test("assessDiagnosticsRuntimeExtension fails on missing/malformed template or export pack", () => {
  const missingTemplate = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({templatePack: {status: 404, body: null}}),
  );
  assert.equal(missingTemplate.passed, false);
  assert.equal(missingTemplate.templateOk, false);
  assert.ok(missingTemplate.failures.some((f) => f.includes("templates/diagnostics-pack.json HTTP 404")));

  const badTemplateSchema = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      templatePack: {
        status: 200,
        body: {schema: "wrong.schema", version: 2, disabledRuleIds: "not-array", ruleParameterOverrides: null},
      },
    }),
  );
  assert.equal(badTemplateSchema.passed, false);
  assert.equal(badTemplateSchema.templateOk, false);
  assert.ok(badTemplateSchema.failures.some((f) => f.includes("template.schema=wrong.schema")));
  assert.ok(badTemplateSchema.failures.some((f) => f.includes("template.version=2")));

  const badExport = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({exportPack: {status: 500, body: null}}),
  );
  assert.equal(badExport.passed, false);
  assert.equal(badExport.exportOk, false);
  assert.ok(badExport.failures.some((f) => f.includes("diagnostics/export HTTP 500")));
});

test("assessDiagnosticsRuntimeExtension enforces unauthenticated (401/403/302) and Viewer (403) RBAC rejection", () => {
  // 401, 403, and 302 are all valid unauthenticated rejections
  const mixedUnauth = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      unauthGetExportStatus: 302,
      unauthPostUploadStatus: 401,
      unauthPostActionStatus: 403,
    }),
  );
  assert.equal(mixedUnauth.passed, true);
  assert.equal(mixedUnauth.rbacOk, true);

  const unauthBypass = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      unauthGetExportStatus: 200,
      unauthPostUploadStatus: 200,
      unauthPostActionStatus: 200,
    }),
  );
  assert.equal(unauthBypass.passed, false);
  assert.equal(unauthBypass.rbacOk, false);
  assert.ok(unauthBypass.failures.some((f) => f.includes("unauth GET /extensions/diagnostics/export HTTP 200")));
  assert.ok(unauthBypass.failures.some((f) => f.includes("unauth POST /extensions/diagnostics/upload HTTP 200")));
  assert.ok(unauthBypass.failures.some((f) => f.includes("unauth POST /extensions/diagnostics/action HTTP 200")));

  const viewerBypass = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      viewerChecksExecuted: true,
      viewerGetExportStatus: 200,
      viewerPostUploadStatus: 200,
      viewerPostActionStatus: 401,
    }),
  );
  assert.equal(viewerBypass.passed, false);
  assert.equal(viewerBypass.rbacOk, false);
  assert.ok(viewerBypass.failures.some((f) => f.includes("viewer GET /extensions/diagnostics/export HTTP 200")));
  assert.ok(viewerBypass.failures.some((f) => f.includes("viewer POST /extensions/diagnostics/upload HTTP 200")));
  assert.ok(viewerBypass.failures.some((f) => f.includes("viewer POST /extensions/diagnostics/action HTTP 401")));
});

test("assessDiagnosticsRuntimeExtension catches invalid out-of-bounds pack accepted bug or silent state mutation", () => {
  const acceptedBug = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({invalidUploadStatus: 200}),
  );
  assert.equal(acceptedBug.passed, false);
  assert.equal(acceptedBug.invalidUploadOk, false);
  assert.ok(acceptedBug.failures.some((f) => f.includes("invalid out-of-bounds") && f.includes("HTTP 200")));

  const mutatedAfter400 = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      invalidUploadStatus: 400,
      postInvalidStatus: {
        status: 200,
        body: {diagnostics: makeCustomDiagnosticsStatus()},
      },
    }),
  );
  assert.equal(mutatedAfter400.passed, false);
  assert.equal(mutatedAfter400.invalidUploadOk, false);
  assert.ok(mutatedAfter400.failures.some((f) => f.includes("invalid upload mutated activeSource")));
  assert.ok(mutatedAfter400.failures.some((f) => f.includes("invalid upload mutated customActive")));
  assert.ok(mutatedAfter400.failures.some((f) => f.includes("invalid upload mutated parameterOverrideCount")));
});

test("assessDiagnosticsRuntimeExtension catches valid upload metadata violations and live /diagnostics/rules override mismatch", () => {
  const badUploadMeta = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      validUpload: {
        status: 200,
        body: {
          diagnostics: makeCustomDiagnosticsStatus({
            packageKind: "spi-jar",
            parameterOverrideCount: 0,
            overriddenRuleIds: [],
          }),
        },
      },
    }),
  );
  assert.equal(badUploadMeta.passed, false);
  assert.equal(badUploadMeta.validUploadOk, false);
  assert.ok(badUploadMeta.failures.some((f) => f.includes('packageKind=spi-jar (expected "json-pack")')));
  assert.ok(badUploadMeta.failures.some((f) => f.includes("parameterOverrideCount=0")));
  assert.ok(badUploadMeta.failures.some((f) => f.includes(`overriddenRuleIds missing "${DIAGNOSTICS_CANARY_RULE_ID}"`)));

  const staleLiveRule = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      rulesAfterUpload: {status: 200, body: makeRulesPayload(DIAGNOSTICS_CANARY_DEFAULT_VALUE)},
    }),
  );
  assert.equal(staleLiveRule.passed, false);
  assert.equal(staleLiveRule.liveRulesOverrideOk, false);
  assert.equal(staleLiveRule.overriddenParamValue, 20.0);
  assert.ok(staleLiveRule.failures.some((f) => f.includes("effectiveValue=20 (expected 15.5)")));

  const missingRule = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      rulesAfterUpload: {status: 200, body: {schemaVersion: 1, rules: []}},
    }),
  );
  assert.equal(missingRule.passed, false);
  assert.equal(missingRule.liveRulesOverrideOk, false);
  assert.ok(missingRule.failures.some((f) => f.includes(`missing rule "${DIAGNOSTICS_CANARY_RULE_ID}"`)));
});

test("assessDiagnosticsRuntimeExtension catches failed reset status or un-reverted live /diagnostics/rules parameter", () => {
  const resetHttp500 = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({resetAction: {status: 500, body: null}}),
  );
  assert.equal(resetHttp500.passed, false);
  assert.equal(resetHttp500.resetOk, false);
  assert.ok(resetHttp500.failures.some((f) => f.includes("reset HTTP 500")));

  const resetStuckCustom = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      resetAction: {status: 200, body: {diagnostics: makeCustomDiagnosticsStatus()}},
      rulesAfterReset: {status: 200, body: makeRulesPayload(DIAGNOSTICS_CANARY_OVERRIDE_VALUE)},
    }),
  );
  assert.equal(resetStuckCustom.passed, false);
  assert.equal(resetStuckCustom.resetOk, false);
  assert.ok(resetStuckCustom.failures.some((f) => f.includes("reset diagnostics.customActive=true")));
  assert.ok(resetStuckCustom.failures.some((f) => f.includes('reset diagnostics.activeSource=custom (expected "builtin")')));
  assert.ok(resetStuckCustom.failures.some((f) => f.includes("reset diagnostics.parameterOverrideCount=1")));
  assert.ok(resetStuckCustom.failures.some((f) => f.includes("did not revert to 20")));
});

test("assessDiagnosticsRuntimeExtension fails on UI tab/panel visibility errors or non-zero page errors", () => {
  const missingUi = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      ui: {
        navStatus: 200,
        diagnosticsTabVisible: false,
        diagnosticsPanelVisible: false,
        newPageErrors: 2,
      },
    }),
  );
  assert.equal(missingUi.passed, false);
  assert.equal(missingUi.uiOk, false);
  assert.ok(missingUi.failures.some((f) => f.includes("extensions-tab-diagnostics tab not visible")));
  assert.ok(missingUi.failures.some((f) => f.includes("diagnostics-extension-panel not visible")));
  assert.ok(missingUi.failures.some((f) => f.includes("raised 2 page error(s)")));

  const badNav = assessDiagnosticsRuntimeExtension(
    makeHappyObservation({
      ui: {
        navStatus: 500,
        diagnosticsTabVisible: true,
        diagnosticsPanelVisible: true,
        newPageErrors: 0,
      },
    }),
  );
  assert.equal(badNav.passed, false);
  assert.equal(badNav.uiOk, false);
  assert.ok(badNav.failures.some((f) => f.includes("HTTP 500")));
});

test("assessDiagnosticsRuntimeExtension preserves pre-existing custom diagnostics extension without mutating it", () => {
  const customEnvelope = {diagnostics: makeCustomDiagnosticsStatus()};
  const obs = makeHappyObservation({
    initialStatus: {status: 200, body: customEnvelope},
    postInvalidStatus: {status: 200, body: customEnvelope},
    preservedPreExistingCustom: true,
  });
  delete obs.validUpload;
  delete obs.rulesAfterUpload;
  delete obs.resetAction;
  delete obs.rulesAfterReset;

  const result = assessDiagnosticsRuntimeExtension(obs);
  assert.equal(result.passed, true, result.failures.join(" | "));
  assert.equal(result.activeSource, "custom");
  assert.ok(result.summary.includes("lifecycle=preserved-custom"));
});

test("diagnostics pack builders, schema validator, parameter extractor, and v4.1.2 version gate behave accurately", () => {
  const validPack = buildValidDiagnosticsTuningPack();
  assert.deepEqual(validateDiagnosticsPackV1(validPack, "valid"), []);
  const overrides = validPack.ruleParameterOverrides as Record<string, Record<string, number>>;
  assert.equal(
    overrides[DIAGNOSTICS_CANARY_RULE_ID]?.[DIAGNOSTICS_CANARY_PARAM_NAME],
    DIAGNOSTICS_CANARY_OVERRIDE_VALUE,
  );

  const invalidPack = buildInvalidOutOfBoundsDiagnosticsPack();
  assert.deepEqual(validateDiagnosticsPackV1(invalidPack, "invalid"), []);
  const badOverrides = invalidPack.ruleParameterOverrides as Record<string, Record<string, number>>;
  assert.equal(
    badOverrides[DIAGNOSTICS_CANARY_RULE_ID]?.[DIAGNOSTICS_CANARY_PARAM_NAME],
    DIAGNOSTICS_CANARY_INVALID_VALUE,
  );

  const extracted = extractRuleParameterValue(
    makeRulesPayload(15.5, 20.0),
    DIAGNOSTICS_CANARY_RULE_ID,
    DIAGNOSTICS_CANARY_PARAM_NAME,
  );
  assert.deepEqual(extracted, {
    foundRule: true,
    foundParam: true,
    effectiveValue: 15.5,
    defaultValue: 20.0,
  });

  const missingParam = extractRuleParameterValue(
    makeRulesPayload(15.5, 20.0),
    DIAGNOSTICS_CANARY_RULE_ID,
    "nonExistentParam",
  );
  assert.deepEqual(missingParam, {
    foundRule: true,
    foundParam: false,
    effectiveValue: null,
    defaultValue: null,
  });

  assert.equal(isReleaseAtLeast("4.1.1", 4, 1, 2), false);
  assert.equal(isReleaseAtLeast("4.1.0", 4, 1, 2), false);
  assert.equal(isReleaseAtLeast("4.1.2-rc.1", 4, 1, 2), true);
  assert.equal(isReleaseAtLeast("4.1.2", 4, 1, 2), true);
  assert.equal(isReleaseAtLeast("4.2.0", 4, 1, 2), true);
});

test("diagnostics-extension: enforces 20-rule activeRuleCatalog and verbatim round-trip uploads on >= 4.1.3", () => {
  const catalog20 = Array.from({length: 20}, (_, idx) => ({
    ruleId: idx === 19 ? "oscar.builtin.gamma.seasonal-and-yoy" : `oscar.builtin.rule.${idx + 1}`,
    targetDtc: idx === 19 ? "DIAG-GAMMA-SEASONAL" : `DIAG-RULE-${idx + 1}`,
    displayName: `Rule ${idx + 1}`,
    enabled: true,
    parameters: [
      {name: "threshold", type: "DOUBLE", defaultValue: 10, effectiveValue: 10, minValue: 1, maxValue: 100},
    ],
  }));

  const happyObs = makeHappyObservation({
    initialStatus: {status: 200, body: {diagnostics: makeBuiltinDiagnosticsStatus({builtinRuleCount: 20, totalRuleCount: 20})}},
    templatePack: {status: 200, body: {...buildValidDiagnosticsTuningPack(20.0), activeRuleCatalog: catalog20}},
    exportPack: {
      status: 200,
      body: {
        schema: DIAGNOSTICS_PACK_SCHEMA,
        version: DIAGNOSTICS_PACK_VERSION,
        packId: "oscar-site-diagnostics-pack",
        packVersion: "1.0.0",
        disabledRuleIds: [],
        ruleParameterOverrides: {},
        activeRuleCatalog: catalog20,
      },
    },
    requireActiveRuleCatalog: true,
    templateRoundTripUploadStatus: 200,
    exportRoundTripUploadStatus: 200,
  });
  const happyRes = assessDiagnosticsRuntimeExtension(happyObs);
  assert.equal(happyRes.passed, true, happyRes.failures.join("; "));

  const missingCatRes = assessDiagnosticsRuntimeExtension(makeHappyObservation({
    initialStatus: {status: 200, body: {diagnostics: makeBuiltinDiagnosticsStatus({builtinRuleCount: 20, totalRuleCount: 20})}},
    requireActiveRuleCatalog: true,
  }));
  assert.equal(missingCatRes.passed, false);
  assert.ok(missingCatRes.failures.some((f) => f.includes("template.activeRuleCatalog must be an array")));
  assert.ok(missingCatRes.failures.some((f) => f.includes("export.activeRuleCatalog must be an array")));

  const badRoundTripRes = assessDiagnosticsRuntimeExtension({
    ...happyObs,
    exportRoundTripUploadStatus: 400,
  });
  assert.equal(badRoundTripRes.passed, false);
  assert.ok(badRoundTripRes.failures.some((f) => f.includes("verbatim round-trip POST export")));
});
