import assert from "node:assert/strict";
import {createHash, generateKeyPairSync, sign as cryptoSign} from "node:crypto";
import test from "node:test";
import {deflateSync} from "node:zlib";
import {
  assessBulkAcknowledgeRoundTrip,
  assessDiagnosticsGreekLocalizationUi,
  assessDiskCapacityForecastGuard,
  assessGlobalActiveAlarmBanner,
  assessIndicatorLifecycleTransitions,
  assessInteractiveUiNetworkForDuckDbSafety,
  assessLaneViewIsa101Hmi,
  assessMaintenanceHandoffRoundTrip,
  assessMaintenancePopoverRouting,
  assessMobileLanguageSelectorObservation,
  assessRenderedDiagnosticsTelemetryFidelity,
  assessSubsystemDiagnosticsRbac,
  validateDiagnosticsLabelAndMetricIntegrity,
  assessZeroInteractiveDuckDbOpens,
  base45Decode,
  base45Encode,
  buildAdversarialPrivacyAnnotation,
  buildNonDestructiveCanaryServiceReceipt,
  computeEd25519SpkiFingerprintSha256,
  computeHostTelemetrySpanHours,
  countDuckDbOpenLogLines,
  decodeHandoffQrFrames,
  decodeServiceReceiptQrFrames,
  DIAGNOSTIC_DTC_CODES,
  DIAGNOSTICS_ENDPOINTS,
  encodeHandoffQrFrames,
  encodeServiceReceiptQrFrames,
  expectedBackfillUiTestId,
  extractAcknowledgedIndicator,
  extractBackfillStatus,
  extractDuckDbOpenCounter,
  extractExceptionStripCounts,
  extractRawEd25519PublicKeyFromPem,
  findIndicatorById,
  findUntranslatedAckEnumLiterals,
  hasNoStoreCacheControl,
  HEALTH_PAGE_TABS,
  isAllowedNonLaneHealthHref,
  isBareDtcCodeText,
  isDashboardQueueHref,
  isHealthIssuesDeepLink,
  isLaneViewHref,
  isNonLaneDiagnosticTarget,
  isRelativeLaneViewHref,
  MAINTENANCE_HANDOFF_CSV_HEADER,
  MAINTENANCE_HANDOFF_PAYLOAD_ENCODING,
  MAINTENANCE_HANDOFF_QR_PREFIX,
  MAINTENANCE_HANDOFF_SCHEMA,
  pickActiveIndicatorForLifecycleTest,
  pickActiveIndicatorsForBulkTest,
  pickSafeBackfillControlSequence,
  REQUIRED_DIAGNOSTIC_ADVISOR_IDS,
  REQUIRED_SEASONAL_RULE_PARAMETERS,
  SEASONAL_ASSESSMENT_RULE_DTC,
  SEASONAL_ASSESSMENT_RULE_ID,
  SERVICE_RECEIPT_QR_PREFIX,
  SERVICE_RECEIPT_SCHEMA,
  SYNTHETIC_PRIVACY_SENTINELS,
  UNTRANSLATED_ACK_ENUM_LITERALS,
  VALID_BACKFILL_STATES,
  validateAcknowledgeBatchPayload,
  validateAdvisorsPayload,
  validateAssessmentRulesPayload,
  validateBackfillStatus,
  validateFleetExportPreviewPayload,
  validateHostTrendsPayload,
  validateIndicatorMetricsContract,
  validateLaneTrendsPayload,
  validateNationalSummaryPayload,
  validateNonLaneDrilldownContract,
  validateSeasonalAnalysisPayload,
  validateSeasonalRuleInCatalog,
  validateSubsystemsPayload,
  verifyHandoffEnvelopeEd25519,
  type LaneViewDiurnalProfileObservation,
  type LaneViewIsa101HmiObservation,
} from "../src/subsystem-diagnostics.js";

function validBackfillFixture() {
  return {
    state: "RUNNING" as const,
    enabled: true,
    newestFirst: true,
    currentMonth: "2026-11",
    oldestArchiveMonth: "2016-12",
    newestArchiveMonth: "2026-12",
    monthsCompleted: 14,
    monthsTotal: 121,
    percentComplete: 11.6,
    observationsScanned: 482_100,
    rollupsWritten: 16_800,
    startedAt: "2026-12-03T01:55:00Z",
    updatedAt: "2026-12-03T02:00:00Z",
    completedAt: null,
    lastError: null,
  };
}

function validSubsystemsFixture() {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-03T02:00:00Z",
    windowDays: 30,
    activeWeatherNotice: null,
    exceptionStrip: {
      camerasDown: 0,
      rpmsOffline: 0,
      tampersActive: 0,
      activeMaintenanceCount: 1,
      criticalMaintenanceCount: 0,
      deferredMaintenanceCount: 0,
      advisoryCount: 0,
      mobileWarningsCount: 0,
      hostWarningsCount: 0,
      affectedSummary: [],
    },
    fleetMatrix: {
      days: ["2026-12-02"],
      rows: [
        {
          targetUid: "urn:osh:system:lane:lane-07",
          label: "Lane07",
          domain: "SENSORS",
          equipmentFamily: "RAPISCAN_RPM",
          dailyStates: ["MAINTENANCE"],
        },
      ],
    },
    correlatedOutageGroups: [],
    mobileUnits: [],
    hostSnapshot: {
      configured: false,
      available: false,
      stale: false,
      updatedAt: null,
      upsStatus: "UNCONFIGURED",
    },
    indicators: [
      {
        indicatorId: "00000000-0000-4100-8000-000000000001",
        dtcCode: "DIAG-GAMMA-DIURNAL",
        domain: "SENSORS",
        severity: "MAINTENANCE",
        subsystemType: "GAMMA",
        targetUid: "urn:osh:system:lane:lane-07",
        targetLabel: "Lane07",
        equipmentFamily: "RAPISCAN_RPM",
        advisorId: "rapiscan-rpm",
        state: "ACTIVE",
        firstSeenAt: "2026-11-26T09:14:22Z",
        lastSeenAt: "2026-12-02T15:41:08Z",
        resolvedAt: null,
        occurrenceCount: 6,
        windowDays: 7,
        currentRateMetric: 3.4,
        observedText: "Gamma background diurnal amplitude is 34% of mean.",
        operatorImpact: "Detector sensitivity varies with afternoon temperature.",
        possibleCauses: ["Possible PMT HV thermal gain sensitivity"],
        recommendedChecks: ["Perform MCA alignment during next service visit."],
      },
    ],
    serviceAnnotations: [],
    advisors: REQUIRED_DIAGNOSTIC_ADVISOR_IDS.map((advisorId) => ({
      advisorId,
      displayName: `${advisorId} Advisor`,
      supportedFamilies: ["GENERIC"],
    })),
    backfill: validBackfillFixture(),
  };
}

function validFleetExportPreviewFixture() {
  return {
    schemaVersion: 1,
    privacyChecklist: {
      passed: true,
      siteIdentityCount: 0,
      ipOrHostnameCount: 0,
      gpsCoordinateCount: 0,
      vehicleOrMediaCount: 0,
      operatorFreeTextCount: 0,
      violations: [],
    },
    exportPayload: {
      schemaVersion: 1,
      exportType: "OSCAR_VOLUNTARY_FLEET_RELIABILITY",
      exportedAtUtc: "2026-12-03T02:00:00Z",
      windowDays: 90,
      privacyAttestation: {
        allowlistSerialized: true,
        containsSiteIdentity: false,
        containsLocationOrIp: false,
        containsVehicleOrMediaData: false,
        containsOperatorFreeText: false,
        pseudonymMode: "EPHEMERAL_PER_EXPORT",
      },
      siteProfile: {
        pseudonymId: "ephem-9f2c8d1a4b",
        climateTags: ["HUMID_COASTAL"],
        dailyThroughputTier: "1K_TO_5K",
        laneCountBucket: "26_TO_60",
      },
      portalModels: [{equipmentFamily: "RAPISCAN_RPM", activeDtcCounts: {"DIAG-GAMMA-DIURNAL": 1}}],
      mobileModels: [],
      hostAndPowerProfile: {upsConfigured: true},
    },
  };
}

test("subsystem diagnostics catalog includes all 20 DTC codes, backfill endpoint, and all 6 modular advisors", () => {
  assert.equal(DIAGNOSTIC_DTC_CODES.length, 20);
  assert.ok(DIAGNOSTIC_DTC_CODES.includes("DIAG-CONFIG-OR-REBOOT"));
  assert.ok(DIAGNOSTIC_DTC_CODES.includes("DIAG-GAMMA-SEASONAL"));
  assert.equal(DIAGNOSTICS_ENDPOINTS.backfill, "/sensorhub/oscar/diagnostics/backfill");
  assert.deepEqual([...VALID_BACKFILL_STATES], ["IDLE", "RUNNING", "PAUSED", "COMPLETED", "FAILED", "DISABLED"]);
  assert.deepEqual([...REQUIRED_DIAGNOSTIC_ADVISOR_IDS], [
    "rapiscan-rpm",
    "aspect-yantar",
    "mobile-spectroscopic",
    "camera-ocr",
    "host-ups",
    "generic-fallback",
  ]);
  assert.equal(hasNoStoreCacheControl({"Cache-Control": "no-store, max-age=0"}), true);
  assert.equal(hasNoStoreCacheControl({"cache-control": "private, max-age=60"}), false);
});

test("validateSubsystemsPayload enforces v4.1.0 schemaVersion 1, backfill status, and evidence-first indicator fields", () => {
  const valid = validSubsystemsFixture();
  assert.deepEqual(validateSubsystemsPayload(valid), {valid: true});

  assert.equal(validateSubsystemsPayload({...valid, schemaVersion: 2}).valid, false);
  assert.equal(validateSubsystemsPayload({...valid, generatedAt: "not-a-date"}).valid, false);
  assert.equal(validateSubsystemsPayload({...valid, backfill: null}).valid, false);
  assert.equal(validateSubsystemsPayload({...valid, backfill: null}, {requireBackfill: false}).valid, true);
  assert.equal(
    validateSubsystemsPayload({
      ...valid,
      backfill: {...valid.backfill, percentComplete: 105},
    }).valid,
    false,
  );
  assert.equal(
    validateSubsystemsPayload({
      ...valid,
      indicators: [{...valid.indicators[0], recommendedChecks: "not-an-array"}],
    }).valid,
    false,
  );
  assert.equal(
    validateSubsystemsPayload({
      ...valid,
      exceptionStrip: {...valid.exceptionStrip, activeMaintenanceCount: -1},
    }).valid,
    false,
  );
});

test("validateBackfillStatus, expectedBackfillUiTestId, and pickSafeBackfillControlSequence cover all backfill states", () => {
  const running = validBackfillFixture();
  assert.deepEqual(validateBackfillStatus(running), {valid: true});
  assert.deepEqual(validateBackfillStatus({backfill: running}), {valid: true});
  assert.equal(extractBackfillStatus({backfill: running})?.state, "RUNNING");

  assert.equal(validateBackfillStatus({...running, state: "BOGUS"}).valid, false);
  assert.equal(validateBackfillStatus({...running, monthsCompleted: 130, monthsTotal: 120}).valid, false);
  assert.equal(validateBackfillStatus({...running, currentMonth: "2026/11"}).valid, false);
  assert.equal(validateBackfillStatus({...running, observationsScanned: -1}).valid, false);
  assert.equal(validateBackfillStatus({...running, rollupsWritten: -5}).valid, false);
  assert.equal(validateBackfillStatus({...running, newestFirst: "yes"}).valid, false);

  // UI testid mapping across all 6 states
  assert.equal(expectedBackfillUiTestId({...running, state: "RUNNING"}), "subsystem-health-backfill-banner");
  assert.equal(expectedBackfillUiTestId({...running, state: "PAUSED"}), "subsystem-health-backfill-banner");
  assert.equal(expectedBackfillUiTestId({...running, state: "FAILED", lastError: "disk full"}), "subsystem-health-backfill-banner");
  assert.equal(
    expectedBackfillUiTestId({...running, state: "COMPLETED", monthsCompleted: 121, monthsTotal: 121, percentComplete: 100}),
    "subsystem-health-backfill-complete",
  );
  assert.equal(
    expectedBackfillUiTestId({...running, state: "COMPLETED", monthsCompleted: 0, monthsTotal: 0, percentComplete: 100}),
    null,
  );
  assert.equal(expectedBackfillUiTestId({...running, state: "IDLE"}), null);
  assert.equal(expectedBackfillUiTestId({...running, state: "DISABLED", enabled: false}), null);

  // Safe non-destructive control sequence never includes "rebuild"
  assert.deepEqual(pickSafeBackfillControlSequence("RUNNING"), ["pause", "resume"]);
  assert.deepEqual(pickSafeBackfillControlSequence("PAUSED"), ["resume", "pause"]);
  assert.deepEqual(pickSafeBackfillControlSequence("IDLE"), ["start"]);
  assert.deepEqual(pickSafeBackfillControlSequence("COMPLETED"), ["start"]);
  assert.deepEqual(pickSafeBackfillControlSequence("FAILED"), ["start"]);
  assert.deepEqual(pickSafeBackfillControlSequence("DISABLED"), []);
  for (const state of VALID_BACKFILL_STATES) {
    assert.ok(!pickSafeBackfillControlSequence(state).includes("rebuild"));
  }
});

test("validateNationalSummaryPayload, validateAdvisorsPayload, validateHostTrendsPayload, and validateLaneTrendsPayload enforce exact contracts", () => {
  assert.equal(
    validateNationalSummaryPayload({
      schemaVersion: 1,
      generatedAt: "2026-12-03T02:00:00Z",
      activeMaintenanceCount: 2,
      criticalMaintenanceCount: 0,
      advisoryCount: 1,
      offlineSubsystemsCount: 0,
      camerasDown: 0,
      rpmsOffline: 0,
      tampersActive: 0,
      mobileWarningsCount: 1,
      hostWarningsCount: 1,
      topDtcCodes: ["DIAG-GAMMA-DIURNAL", "DIAG-MOBILE-STAB-BATT"],
    }).valid,
    true,
  );
  assert.equal(validateNationalSummaryPayload({schemaVersion: 1}).valid, false);

  const allAdvisors = REQUIRED_DIAGNOSTIC_ADVISOR_IDS.map((advisorId) => ({
    advisorId,
    displayName: `${advisorId} Advisor`,
    supportedFamilies: ["TEST"],
  }));
  const advisorsRes = validateAdvisorsPayload({schemaVersion: 1, advisors: allAdvisors});
  assert.equal(advisorsRes.valid, true);
  assert.equal(advisorsRes.missingRequired.length, 0);

  const missingOne = validateAdvisorsPayload({
    schemaVersion: 1,
    advisors: allAdvisors.filter((a) => a.advisorId !== "aspect-yantar"),
  });
  assert.equal(missingOne.valid, false);
  assert.deepEqual(missingOne.missingRequired, ["aspect-yantar"]);

  assert.equal(
    validateHostTrendsPayload({
      schemaVersion: 1,
      smartWearSeries: [],
      cpuThermalSeries: [],
      upsPowerQualitySeries: [],
      diskForecast: null,
      correlatedOutageBursts: [],
      engineVitalSeries: [],
      serviceAnnotations: [],
      indicators: [],
    }).valid,
    true,
  );
  assert.equal(validateHostTrendsPayload({schemaVersion: 1}).valid, false);

  const laneTrends = {
    schemaVersion: 1,
    laneUid: "urn:osh:system:lane:lane-50",
    laneLabel: "Lane50",
    equipmentFamily: "RAPISCAN_RPM",
    days: 30,
    peerMode: "SITE_MEDIAN",
    laneSeries: [],
    sitePeerRibbon: [],
    diurnalMatrix: {dates: ["2026-12-02"], hoursUtc: [0, 1], deltaPctGrid: [[0.1, 0.2]]},
    faultBarcodeTicks: [],
    serviceAnnotations: [],
    indicators: [],
  };
  assert.equal(validateLaneTrendsPayload(laneTrends, "Lane50").valid, true);
  assert.equal(validateLaneTrendsPayload(laneTrends, "urn:osh:system:lane:lane-50").valid, true);
  assert.equal(validateLaneTrendsPayload(laneTrends, "Lane07").valid, false);
  assert.equal(validateLaneTrendsPayload({...laneTrends, peerMode: "INVALID"}).valid, false);
});

test("validateFleetExportPreviewPayload enforces zero-leak privacy checklist and catches adversarial canary leakage", () => {
  const {payload: canaryAnnotation, sentinels} = buildAdversarialPrivacyAnnotation(
    "urn:osh:system:lane:lane-50",
    "Lane50",
    "run-2026-12-03",
  );
  assert.ok(canaryAnnotation.summary.includes(SYNTHETIC_PRIVACY_SENTINELS.ipv4));
  assert.ok(canaryAnnotation.summary.includes(SYNTHETIC_PRIVACY_SENTINELS.hostname));

  const cleanPreview = validFleetExportPreviewFixture();
  const cleanResult = validateFleetExportPreviewPayload(cleanPreview, sentinels);
  assert.equal(cleanResult.passed, true);
  assert.deepEqual(cleanResult.violations, []);

  // Adversarial leak: synthetic IP or technician name slips into exportPayload
  const leakedSentinel = structuredClone(cleanPreview);
  (leakedSentinel.exportPayload.siteProfile as Record<string, unknown>).notes =
    `Checked by ${SYNTHETIC_PRIVACY_SENTINELS.technicianName} at ${SYNTHETIC_PRIVACY_SENTINELS.ipv4}`;
  const leakedResult = validateFleetExportPreviewPayload(leakedSentinel, sentinels);
  assert.equal(leakedResult.passed, false);
  assert.ok(leakedResult.violations.some((v) => v.includes(SYNTHETIC_PRIVACY_SENTINELS.technicianName)));
  assert.ok(leakedResult.violations.some((v) => v.includes("IPv4 address leaked")));

  // Forbidden key leak (e.g., latitude / author / summary)
  const leakedKey = structuredClone(cleanPreview);
  (leakedKey.exportPayload.siteProfile as Record<string, unknown>).latitude = 35.9;
  const leakedKeyResult = validateFleetExportPreviewPayload(leakedKey, sentinels);
  assert.equal(leakedKeyResult.passed, false);
  assert.ok(leakedKeyResult.violations.some((v) => v.includes("forbidden export key")));

  // Non-zero checklist counter rejected
  const badChecklist = structuredClone(cleanPreview);
  badChecklist.privacyChecklist.operatorFreeTextCount = 1;
  assert.equal(validateFleetExportPreviewPayload(badChecklist, sentinels).passed, false);
});

test("zero interactive DuckDB opens oracle passes bounded UI loads and catches cold scans or DuckDB opens", () => {
  const origin = "https://portal.example.test";
  const safeRequests = [
    {method: "GET", url: `${origin}/sensorhub/oscar/diagnostics/subsystems`},
    {method: "GET", url: `${origin}/sensorhub/api/observations?dataStream=s1,s2&resultTime=latest&limit=2`},
    {method: "GET", url: `${origin}/sensorhub/api/observations?resultTime=2026-12-01T00:00:00Z/2026-12-03T00:00:00Z&limit=25`},
  ];
  assert.equal(assessInteractiveUiNetworkForDuckDbSafety(safeRequests, origin).passed, true);

  const unsafeRequests = [
    ...safeRequests,
    {method: "GET", url: `${origin}/sensorhub/api/observations?resultTime=2025-01-01T00:00:00Z/2026-12-03T00:00:00Z&limit=100`},
  ];
  const unsafeNet = assessInteractiveUiNetworkForDuckDbSafety(unsafeRequests, origin);
  assert.equal(unsafeNet.passed, false);
  assert.equal(unsafeNet.suspiciousRequests.length, 1);

  assert.equal(extractDuckDbOpenCounter({engineVitalSeries: [{interactiveDuckDbOpens: 0}]}), 0);
  assert.equal(extractDuckDbOpenCounter({duckDbSessionOpens: 3}), 3);
  assert.equal(extractDuckDbOpenCounter({engineVitalSeries: []}), null);

  assert.equal(
    countDuckDbOpenLogLines([
      "2026-12-03T02:00:01Z INFO archival background-export opening duckdb session for monthly seal",
      "2026-12-03T02:00:02Z INFO SubsystemDiagnosticsServlet served /subsystems in 4ms",
    ].join("\n")),
    0,
  );
  assert.equal(
    countDuckDbOpenLogLines("2026-12-03T02:00:03Z INFO DuckDbQueryExecutor opened session jdbc:duckdb:"),
    1,
  );

  assert.equal(
    assessZeroInteractiveDuckDbOpens({
      requests: safeRequests,
      expectedOrigin: origin,
      counterBefore: 2,
      counterAfter: 2,
      logText: "INFO served /health in 5ms\n",
    }).passed,
    true,
  );
  assert.equal(
    assessZeroInteractiveDuckDbOpens({
      requests: safeRequests,
      expectedOrigin: origin,
      counterBefore: 2,
      counterAfter: 3,
      logText: "",
    }).passed,
    false,
  );
});

test("assessSubsystemDiagnosticsRbac enforces unauth/viewer/operator/admin authorization matrix including backfill control", () => {
  assert.equal(
    assessSubsystemDiagnosticsRbac({
      unauthGetSubsystemsStatus: 401,
      unauthPostAnnotationStatus: 401,
      unauthPostFleetExportStatus: 401,
      unauthPostBackfillStatus: 401,
      adminPostAnnotationStatus: 200,
      adminPostFleetExportStatus: 200,
      adminPostBackfillStatus: 200,
      viewerChecksExecuted: true,
      viewerGetSubsystemsStatus: 200,
      viewerPostAnnotationStatus: 403,
      viewerPostFleetExportStatus: 403,
      viewerPostBackfillStatus: 403,
      operatorChecksExecuted: true,
      operatorPostAnnotationStatus: 200,
      operatorPostFleetExportStatus: 403,
      operatorPostBackfillStatus: 403,
    }).passed,
    true,
  );

  // Operator allowed to trigger admin-only backfill control fails RBAC
  assert.equal(
    assessSubsystemDiagnosticsRbac({
      unauthGetSubsystemsStatus: 401,
      unauthPostAnnotationStatus: 401,
      unauthPostFleetExportStatus: 401,
      unauthPostBackfillStatus: 401,
      adminPostAnnotationStatus: 200,
      adminPostFleetExportStatus: 200,
      adminPostBackfillStatus: 200,
      viewerChecksExecuted: true,
      viewerGetSubsystemsStatus: 200,
      viewerPostAnnotationStatus: 403,
      viewerPostFleetExportStatus: 403,
      viewerPostBackfillStatus: 403,
      operatorChecksExecuted: true,
      operatorPostAnnotationStatus: 200,
      operatorPostFleetExportStatus: 403,
      operatorPostBackfillStatus: 200,
    }).passed,
    false,
  );

  // Viewer allowed to trigger admin-only backfill control fails RBAC
  assert.equal(
    assessSubsystemDiagnosticsRbac({
      unauthGetSubsystemsStatus: 401,
      unauthPostAnnotationStatus: 401,
      unauthPostFleetExportStatus: 401,
      unauthPostBackfillStatus: 401,
      adminPostAnnotationStatus: 200,
      adminPostFleetExportStatus: 200,
      adminPostBackfillStatus: 200,
      viewerChecksExecuted: true,
      viewerGetSubsystemsStatus: 200,
      viewerPostAnnotationStatus: 403,
      viewerPostFleetExportStatus: 403,
      viewerPostBackfillStatus: 200,
      operatorChecksExecuted: false,
    }).passed,
    false,
  );

  // Viewer allowed to write annotation fails RBAC
  assert.equal(
    assessSubsystemDiagnosticsRbac({
      unauthGetSubsystemsStatus: 401,
      unauthPostAnnotationStatus: 401,
      unauthPostFleetExportStatus: 401,
      adminPostAnnotationStatus: 200,
      adminPostFleetExportStatus: 200,
      viewerChecksExecuted: true,
      viewerGetSubsystemsStatus: 200,
      viewerPostAnnotationStatus: 200,
      viewerPostFleetExportStatus: 403,
      operatorChecksExecuted: false,
    }).passed,
    false,
  );

  // Operator allowed to run admin-only fleet export fails RBAC
  assert.equal(
    assessSubsystemDiagnosticsRbac({
      unauthGetSubsystemsStatus: 401,
      unauthPostAnnotationStatus: 401,
      unauthPostFleetExportStatus: 401,
      adminPostAnnotationStatus: 200,
      adminPostFleetExportStatus: 200,
      viewerChecksExecuted: false,
      operatorChecksExecuted: true,
      operatorPostAnnotationStatus: 200,
      operatorPostFleetExportStatus: 200,
    }).passed,
    false,
  );
});

test("validateAssessmentRulesPayload enforces Layer 1 SPI introspection schema", () => {
  const valid = validateAssessmentRulesPayload({
    generatedAt: "2026-12-03T12:00:00Z",
    rules: [
      {
        ruleId: "oscar.builtin.gamma.diurnal-oscillation",
        version: "1.0.0",
        displayName: "Gamma Diurnal Oscillation",
        description: "Detects recurring diurnal PMT temperature swing.",
        targetDtc: "DIAG-GAMMA-DIURNAL",
        priority: 100,
        builtIn: true,
        enabled: true,
        supportedFamilies: ["*"],
        parameters: [
          {
            name: "amplitudeThresholdPct",
            type: "DOUBLE",
            defaultValue: 20.0,
            effectiveValue: 20.0,
            minValue: 5.0,
            maxValue: 80.0,
            unit: "%",
            description: "Peak-to-mean diurnal swing threshold",
          },
        ],
      },
      {
        ruleId: "vendor.custom.harmonic-oscillation",
        version: "2.1.0",
        displayName: "Custom FFT Oscillation Detector",
        description: "Plugin override for custom detector family.",
        targetDtc: "DIAG-GAMMA-DIURNAL",
        priority: 50,
        builtIn: false,
        enabled: true,
        supportedFamilies: ["ASPECT_RPM"],
        parameters: [],
      },
    ],
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.builtInCount, 1);
  assert.equal(valid.pluginCount, 1);

  assert.equal(validateAssessmentRulesPayload({generatedAt: "2026-12-03T12:00:00Z", rules: []}).valid, false);
  assert.equal(validateAssessmentRulesPayload({generatedAt: "not-a-ts", rules: []}).valid, false);
});

test("4-tab /health contract constants, acknowledge endpoint, deferredMaintenanceCount, and /health?tab=issues deep-link validation", () => {
  assert.deepEqual([...HEALTH_PAGE_TABS], ["live", "issues", "fleet", "infrastructure"]);
  assert.equal(
    DIAGNOSTICS_ENDPOINTS.acknowledgeIndicator("ind/123"),
    "/sensorhub/oscar/diagnostics/subsystems/ind%2F123/acknowledge",
  );

  const valid = validSubsystemsFixture();
  assert.equal(validateSubsystemsPayload(valid).valid, true);
  assert.equal(
    validateSubsystemsPayload({
      ...valid,
      exceptionStrip: {...valid.exceptionStrip, deferredMaintenanceCount: -1},
    }).valid,
    false,
  );

  assert.equal(isHealthIssuesDeepLink("/health?tab=issues"), true);
  assert.equal(isHealthIssuesDeepLink("/health/?tab=issues"), true);
  assert.equal(isHealthIssuesDeepLink("/health/?view=east-gate&tab=issues"), true);
  assert.equal(isHealthIssuesDeepLink("/health/?view=east-gate&tab=issues", "east-gate"), true);
  assert.equal(isHealthIssuesDeepLink("/health/?view=east-gate&tab=issues", "west-gate"), false);
  assert.equal(isHealthIssuesDeepLink("/health"), false);
  assert.equal(isHealthIssuesDeepLink("/health?tab=live"), false);
  assert.equal(isHealthIssuesDeepLink("/event-log?tab=issues"), false);
  assert.equal(isHealthIssuesDeepLink("https://evil.example/health?tab=issues"), false);
  assert.equal(isHealthIssuesDeepLink(null), false);
});

test("pickActiveIndicatorForLifecycleTest and assessIndicatorLifecycleTransitions enforce DEFER_FOR_MAINTENANCE -> RESOLVE -> REOPEN contract", () => {
  const nominal = {
    ...validSubsystemsFixture(),
    exceptionStrip: {
      ...validSubsystemsFixture().exceptionStrip,
      activeMaintenanceCount: 0,
      deferredMaintenanceCount: 0,
    },
    indicators: [],
  };
  assert.equal(pickActiveIndicatorForLifecycleTest(nominal), null);

  // Prefers MAINTENANCE/CRITICAL over ADVISORY when both are ACTIVE
  const advisoryInd = {
    ...validSubsystemsFixture().indicators[0],
    indicatorId: "00000000-0000-4100-8000-000000000002",
    dtcCode: "DIAG-GAMMA-DRIFT",
    severity: "ADVISORY",
    state: "ACTIVE",
  };
  const maintInd = validSubsystemsFixture().indicators[0]!;
  const otherMaintInd = {
    ...maintInd,
    indicatorId: "00000000-0000-4100-8000-000000000003",
    dtcCode: "DIAG-GAMMA-HV-SHORT",
    targetUid: "urn:osh:system:lane:lane-50",
    targetLabel: "Lane50",
    state: "ACTIVE",
  };
  const multiActive = {
    ...validSubsystemsFixture(),
    exceptionStrip: {
      ...validSubsystemsFixture().exceptionStrip,
      activeMaintenanceCount: 2,
      advisoryCount: 1,
      deferredMaintenanceCount: 0,
    },
    indicators: [advisoryInd, maintInd, otherMaintInd],
  };
  const picked = pickActiveIndicatorForLifecycleTest(multiActive);
  assert.ok(picked);
  assert.equal(picked.indicator.indicatorId, maintInd.indicatorId);
  assert.equal(picked.indicator.severity, "MAINTENANCE");
  assert.equal(extractExceptionStripCounts(multiActive)?.deferredMaintenanceCount, 0);
  assert.equal(findIndicatorById(multiActive, maintInd.indicatorId)?.state, "ACTIVE");
  assert.equal(extractAcknowledgedIndicator({indicator: maintInd})?.indicatorId, maintInd.indicatorId);

  const deferredInd = {...maintInd, state: "DEFERRED_MAINTENANCE", resolvedAt: null};
  const resolvedInd = {...maintInd, state: "RESOLVED", resolvedAt: "2026-12-03T18:00:00Z"};
  const reopenedInd = {...maintInd, state: "ACTIVE", resolvedAt: null};

  const happyObs = {
    original: picked.indicator,
    beforeStrip: picked.exceptionStrip,
    deferPost: {status: 200, noStore: true, body: {indicator: deferredInd}},
    afterDeferDefault: {
      status: 200,
      noStore: true,
      body: {
        ...multiActive,
        exceptionStrip: {
          ...multiActive.exceptionStrip,
          activeMaintenanceCount: 1,
          deferredMaintenanceCount: 1,
        },
        indicators: [advisoryInd, deferredInd, otherMaintInd],
      },
    },
    resolvePost: {status: 200, noStore: true, body: {indicator: resolvedInd}},
    afterResolveDefault: {
      status: 200,
      noStore: true,
      body: {
        ...multiActive,
        exceptionStrip: {
          ...multiActive.exceptionStrip,
          activeMaintenanceCount: 1,
          deferredMaintenanceCount: 0,
        },
        indicators: [advisoryInd, otherMaintInd],
      },
    },
    afterResolveIncluded: {
      status: 200,
      noStore: true,
      body: {
        ...multiActive,
        indicators: [advisoryInd, resolvedInd, otherMaintInd],
      },
    },
    reopenPost: {status: 200, noStore: true, body: {indicator: reopenedInd}},
    afterReopenDefault: {
      status: 200,
      noStore: true,
      body: multiActive,
    },
  };

  const happyResult = assessIndicatorLifecycleTransitions(happyObs);
  assert.equal(happyResult.passed, true);
  assert.equal(happyResult.deferOk, true);
  assert.equal(happyResult.resolveOk, true);
  assert.equal(happyResult.reopenOk, true);
  assert.deepEqual(happyResult.failures, []);

  // Concurrent unrelated MAINTENANCE indicator arriving during evaluateNow() does not flake defer check
  const concurrentHostInd = {
    ...maintInd,
    indicatorId: "ind-host-001",
    dtcCode: "DIAG-HOST-STORAGE-THERMAL",
    targetUid: "oscar-host",
    targetLabel: "OSCAR Host Server",
    state: "ACTIVE",
  };
  const concurrentDefer = assessIndicatorLifecycleTransitions({
    ...happyObs,
    afterDeferDefault: {
      status: 200,
      noStore: true,
      body: {
        ...multiActive,
        exceptionStrip: {
          ...multiActive.exceptionStrip,
          activeMaintenanceCount: 2,
          deferredMaintenanceCount: 1,
        },
        indicators: [advisoryInd, deferredInd, {...maintInd, indicatorId: "ind-other-maint", state: "ACTIVE"}, concurrentHostInd],
      },
    },
  });
  assert.equal(concurrentDefer.passed, true);
  assert.equal(concurrentDefer.deferOk, true);

  // ADVISORY indicator does not require activeMaintenanceCount decrement
  const advisoryOnly = {
    ...validSubsystemsFixture(),
    exceptionStrip: {
      ...validSubsystemsFixture().exceptionStrip,
      activeMaintenanceCount: 0,
      advisoryCount: 1,
      deferredMaintenanceCount: 0,
    },
    indicators: [advisoryInd],
  };
  const pickedAdv = pickActiveIndicatorForLifecycleTest(advisoryOnly);
  assert.ok(pickedAdv);
  assert.equal(pickedAdv.indicator.severity, "ADVISORY");
  const advResult = assessIndicatorLifecycleTransitions({
    original: pickedAdv.indicator,
    beforeStrip: pickedAdv.exceptionStrip,
    deferPost: {status: 200, noStore: true, body: {indicator: {...advisoryInd, state: "DEFERRED_MAINTENANCE"}}},
    afterDeferDefault: {
      status: 200,
      noStore: true,
      body: {
        ...advisoryOnly,
        exceptionStrip: {...advisoryOnly.exceptionStrip, activeMaintenanceCount: 0, deferredMaintenanceCount: 1},
        indicators: [{...advisoryInd, state: "DEFERRED_MAINTENANCE"}],
      },
    },
    resolvePost: {status: 200, noStore: true, body: {indicator: {...advisoryInd, state: "RESOLVED", resolvedAt: "2026-12-03T18:01:00Z"}}},
    afterResolveDefault: {status: 200, noStore: true, body: {...advisoryOnly, indicators: []}},
    afterResolveIncluded: {
      status: 200,
      noStore: true,
      body: {...advisoryOnly, indicators: [{...advisoryInd, state: "RESOLVED", resolvedAt: "2026-12-03T18:01:00Z"}]},
    },
    reopenPost: {status: 200, noStore: true, body: {indicator: {...advisoryInd, state: "ACTIVE", resolvedAt: null}}},
    afterReopenDefault: {status: 200, noStore: true, body: advisoryOnly},
  });
  assert.equal(advResult.passed, true);

  // Defer fails if default GET hides DEFERRED_MAINTENANCE or activeMaintenanceCount does not drop
  const badDefer = assessIndicatorLifecycleTransitions({
    ...happyObs,
    afterDeferDefault: {
      status: 200,
      noStore: true,
      body: {
        ...multiActive,
        exceptionStrip: {...multiActive.exceptionStrip, activeMaintenanceCount: 2, deferredMaintenanceCount: 0},
        indicators: [advisoryInd],
      },
    },
  });
  assert.equal(badDefer.passed, false);
  assert.equal(badDefer.deferOk, false);
  assert.ok(badDefer.failures.some((f) => f.includes("afterDefer default GET")));
  assert.ok(badDefer.failures.some((f) => f.includes("activeMaintenanceCount")));
  assert.ok(badDefer.failures.some((f) => f.includes("deferredMaintenanceCount")));

  // Resolve fails if resolvedAt is null or default GET still shows indicator
  const badResolve = assessIndicatorLifecycleTransitions({
    ...happyObs,
    resolvePost: {status: 200, noStore: true, body: {indicator: {...maintInd, state: "RESOLVED", resolvedAt: null}}},
    afterResolveDefault: {status: 200, noStore: true, body: {...multiActive, indicators: [resolvedInd]}},
  });
  assert.equal(badResolve.passed, false);
  assert.equal(badResolve.resolveOk, false);
  assert.ok(badResolve.failures.some((f) => f.includes("resolvedAt")));
  assert.ok(badResolve.failures.some((f) => f.includes("still exposed indicator")));

  // Reopen fails if indicator does not return to ACTIVE
  const badReopen = assessIndicatorLifecycleTransitions({
    ...happyObs,
    afterReopenDefault: {status: 200, noStore: true, body: {...multiActive, indicators: []}},
  });
  assert.equal(badReopen.passed, false);
  assert.equal(badReopen.reopenOk, false);
  assert.ok(badReopen.failures.some((f) => f.includes("afterReopen default GET")));
});

test("acknowledge-batch endpoint, RBAC matrix, payload validator, and bulk round-trip assessor cover active & nominal paths", () => {
  assert.equal(
    DIAGNOSTICS_ENDPOINTS.acknowledgeBatch,
    "/sensorhub/oscar/diagnostics/subsystems/acknowledge-batch",
  );

  // RBAC matrix with acknowledge-batch: unauth rejected, viewer 403, operator 200, admin 200
  const baseRbac = {
    unauthGetSubsystemsStatus: 401,
    unauthPostAnnotationStatus: 401,
    unauthPostFleetExportStatus: 401,
    unauthPostBackfillStatus: 401,
    unauthPostAcknowledgeBatchStatus: 401,
    adminPostAnnotationStatus: 200,
    adminPostFleetExportStatus: 200,
    adminPostBackfillStatus: 200,
    adminPostAcknowledgeBatchStatus: 200,
    viewerChecksExecuted: true,
    viewerGetSubsystemsStatus: 200,
    viewerPostAnnotationStatus: 403,
    viewerPostFleetExportStatus: 403,
    viewerPostBackfillStatus: 403,
    viewerPostAcknowledgeBatchStatus: 403,
    operatorChecksExecuted: true,
    operatorPostAnnotationStatus: 200,
    operatorPostFleetExportStatus: 403,
    operatorPostBackfillStatus: 403,
    operatorPostAcknowledgeBatchStatus: 200,
  };
  const passRbac = assessSubsystemDiagnosticsRbac(baseRbac);
  assert.equal(passRbac.passed, true);
  assert.ok(passRbac.summary.includes("batch=200"));
  assert.ok(passRbac.summary.includes("batch=403"));

  // Fail if viewer allowed or operator denied or unauth allowed on acknowledge-batch
  assert.equal(assessSubsystemDiagnosticsRbac({...baseRbac, viewerPostAcknowledgeBatchStatus: 200}).passed, false);
  assert.equal(assessSubsystemDiagnosticsRbac({...baseRbac, operatorPostAcknowledgeBatchStatus: 403}).passed, false);
  assert.equal(assessSubsystemDiagnosticsRbac({...baseRbac, unauthPostAcknowledgeBatchStatus: 200}).passed, false);
  assert.equal(assessSubsystemDiagnosticsRbac({...baseRbac, adminPostAcknowledgeBatchStatus: 500}).passed, false);

  // Pick up to 2 ACTIVE indicators, prioritizing CRITICAL/MAINTENANCE
  const ind1 = {
    ...validSubsystemsFixture().indicators[0]!,
    indicatorId: "ind-bulk-1",
    severity: "MAINTENANCE",
    state: "ACTIVE",
  };
  const ind2 = {
    ...validSubsystemsFixture().indicators[0]!,
    indicatorId: "ind-bulk-2",
    dtcCode: "DIAG-GAMMA-HV-SHORT",
    severity: "CRITICAL",
    state: "ACTIVE",
  };
  const ind3 = {
    ...validSubsystemsFixture().indicators[0]!,
    indicatorId: "ind-bulk-3",
    dtcCode: "DIAG-GAMMA-DRIFT",
    severity: "ADVISORY",
    state: "ACTIVE",
  };
  const indDeferred = {
    ...validSubsystemsFixture().indicators[0]!,
    indicatorId: "ind-bulk-deferred",
    severity: "MAINTENANCE",
    state: "DEFERRED_MAINTENANCE",
  };
  const subsWithThree = {
    ...validSubsystemsFixture(),
    indicators: [ind3, indDeferred, ind1, ind2],
  };
  const picked = pickActiveIndicatorsForBulkTest(subsWithThree, 2);
  assert.deepEqual(picked.map((i) => i.indicatorId), ["ind-bulk-1", "ind-bulk-2"]);
  assert.deepEqual(pickActiveIndicatorsForBulkTest({...validSubsystemsFixture(), indicators: []}, 2), []);

  // Validate batch payload pass & fail cases
  const syntheticMissing = "reg-nonexistent-bulk-id";
  const deferred1 = {...ind1, state: "DEFERRED_MAINTENANCE"};
  const deferred2 = {...ind2, state: "DEFERRED_MAINTENANCE"};
  const validDeferBatchBody = {
    requestedCount: 3,
    updatedCount: 2,
    notFoundCount: 1,
    indicators: [deferred1, deferred2],
    serviceAnnotations: [],
    notFoundIds: [syntheticMissing],
  };
  assert.equal(
    validateAcknowledgeBatchPayload(validDeferBatchBody, {
      requestedCount: 3,
      expectedUpdatedIds: ["ind-bulk-1", "ind-bulk-2"],
      expectedNotFoundIds: [syntheticMissing],
      expectedState: "DEFERRED_MAINTENANCE",
    }).valid,
    true,
  );
  // Fails when notFoundIds omits synthetic ID or updatedCount mismatches or wrong state
  assert.equal(
    validateAcknowledgeBatchPayload({...validDeferBatchBody, notFoundIds: [], notFoundCount: 0}, {
      requestedCount: 3,
      expectedUpdatedIds: ["ind-bulk-1", "ind-bulk-2"],
      expectedNotFoundIds: [syntheticMissing],
      expectedState: "DEFERRED_MAINTENANCE",
    }).valid,
    false,
  );
  assert.equal(
    validateAcknowledgeBatchPayload({...validDeferBatchBody, updatedCount: 1}, {
      requestedCount: 3,
      expectedUpdatedIds: ["ind-bulk-1", "ind-bulk-2"],
      expectedNotFoundIds: [syntheticMissing],
    }).valid,
    false,
  );
  assert.equal(
    validateAcknowledgeBatchPayload({...validDeferBatchBody, indicators: [ind1, deferred2]}, {
      requestedCount: 3,
      expectedUpdatedIds: ["ind-bulk-1", "ind-bulk-2"],
      expectedNotFoundIds: [syntheticMissing],
      expectedState: "DEFERRED_MAINTENANCE",
    }).valid,
    false,
  );

  // Full active bulk round-trip passes
  const activeRoundTrip = assessBulkAcknowledgeRoundTrip({
    pickedIds: ["ind-bulk-1", "ind-bulk-2"],
    syntheticNotFoundId: syntheticMissing,
    deferPost: {status: 200, noStore: true, body: validDeferBatchBody},
    afterDeferDefault: {
      status: 200,
      noStore: true,
      body: {...subsWithThree, indicators: [ind3, deferred1, deferred2]},
    },
    reopenPost: {
      status: 200,
      noStore: true,
      body: {
        requestedCount: 2,
        updatedCount: 2,
        notFoundCount: 0,
        indicators: [ind1, ind2],
        serviceAnnotations: [],
        notFoundIds: [],
      },
    },
    afterReopenDefault: {status: 200, noStore: true, body: subsWithThree},
  });
  assert.equal(activeRoundTrip.passed, true);
  assert.equal(activeRoundTrip.nominalMode, false);
  assert.deepEqual(activeRoundTrip.failures, []);

  // Nominal 0-indicator site passes with updatedCount=0 and synthetic notFoundId
  const nominalRoundTrip = assessBulkAcknowledgeRoundTrip({
    pickedIds: [],
    syntheticNotFoundId: syntheticMissing,
    deferPost: {
      status: 200,
      noStore: true,
      body: {
        requestedCount: 1,
        updatedCount: 0,
        notFoundCount: 1,
        indicators: [],
        serviceAnnotations: [],
        notFoundIds: [syntheticMissing],
      },
    },
    afterDeferDefault: null,
    reopenPost: null,
    afterReopenDefault: null,
  });
  assert.equal(nominalRoundTrip.passed, true);
  assert.equal(nominalRoundTrip.nominalMode, true);

  // Fails if Cache-Control: no-store missing or reopen failed to restore ACTIVE
  const badRoundTrip = assessBulkAcknowledgeRoundTrip({
    pickedIds: ["ind-bulk-1"],
    syntheticNotFoundId: syntheticMissing,
    deferPost: {
      status: 200,
      noStore: false,
      body: {
        requestedCount: 2,
        updatedCount: 1,
        notFoundCount: 1,
        indicators: [deferred1],
        serviceAnnotations: [],
        notFoundIds: [syntheticMissing],
      },
    },
    afterDeferDefault: {status: 200, noStore: true, body: {...subsWithThree, indicators: [deferred1]}},
    reopenPost: {
      status: 200,
      noStore: true,
      body: {
        requestedCount: 1,
        updatedCount: 1,
        notFoundCount: 0,
        indicators: [ind1],
        serviceAnnotations: [],
        notFoundIds: [],
      },
    },
    afterReopenDefault: {status: 200, noStore: true, body: {...subsWithThree, indicators: [deferred1]}},
  });
  assert.equal(badRoundTrip.passed, false);
  assert.ok(badRoundTrip.failures.some((f) => f.includes("no-store")));
  assert.ok(badRoundTrip.failures.some((f) => f.includes("afterBulkReopen")));
});

test("validateIndicatorMetricsContract and assessDiagnosticsGreekLocalizationUi enforce structured metrics and Greek UI i18n", () => {
  const subsWithMetrics = {
    ...validSubsystemsFixture(),
    indicators: [
      {...validSubsystemsFixture().indicators[0]!, metrics: {maxSwingPct: 34.0, peerRatio: 2.1}},
      {
        ...validSubsystemsFixture().indicators[0]!,
        indicatorId: "custom-plugin-ind",
        dtcCode: "VENDOR-CUSTOM-01",
        // Non-DIAG-* custom plugin indicator does not fail built-in DIAG-* metrics rule
      },
    ],
  };
  const validMetrics = validateIndicatorMetricsContract(subsWithMetrics);
  assert.equal(validMetrics.valid, true);
  assert.equal(validMetrics.checkedCount, 1);

  // Built-in DIAG-* indicator missing metrics, null metrics, or array metrics must fail
  assert.equal(validateIndicatorMetricsContract(validSubsystemsFixture()).valid, false);
  assert.equal(
    validateIndicatorMetricsContract({
      ...validSubsystemsFixture(),
      indicators: [{...validSubsystemsFixture().indicators[0]!, metrics: null}],
    }).valid,
    false,
  );
  assert.equal(
    validateIndicatorMetricsContract({
      ...validSubsystemsFixture(),
      indicators: [{...validSubsystemsFixture().indicators[0]!, metrics: []}],
    }).valid,
    false,
  );

  // Bare DTC headline detection & enum literal leak scanner
  assert.equal(isBareDtcCodeText("DIAG-GAMMA-DIURNAL"), true);
  assert.equal(isBareDtcCodeText("· DIAG-HOST-STORAGE-THERMAL"), true);
  assert.equal(isBareDtcCodeText("· Ημερήσια μεταβολή υποβάθρου γάμμα"), false);
  assert.equal(UNTRANSLATED_ACK_ENUM_LITERALS.length, 6);
  assert.deepEqual(findUntranslatedAckEnumLiterals("Αναβολή για συντήρηση"), []);
  assert.deepEqual(
    findUntranslatedAckEnumLiterals("Status: DEFER_FOR_MAINTENANCE or SNOOZE_7D"),
    ["DEFER_FOR_MAINTENANCE", "SNOOZE_7D"],
  );

  // Greek UI assessment passes on localized Greek cards + English restored
  const goodGreek = assessDiagnosticsGreekLocalizationUi({
    tabHeaderText: "Ζωντανές Λωρίδες  Διαγνωστικά & Ζητήματα  Μήτρα Στόλου  Υποδομή",
    consoleText: "Κατάσταση Υποσυστημάτων — Διαγνωστικά",
    cards: [
      {
        testId: "dtc-card-DIAG-GAMMA-DIURNAL-lane07",
        headlineText: "· Ημερήσια διακύμανση υποβάθρου γάμμα",
        visibleText: "Συντήρηση Lane07 · Ημερήσια διακύμανση υποβάθρου γάμμα Ενέργεια Τεχνικός κωδικός: DIAG-GAMMA-DIURNAL",
      },
    ],
    restoredEnglishOk: true,
  });
  assert.equal(goodGreek.passed, true);
  assert.equal(goodGreek.hasGreekText, true);
  assert.equal(goodGreek.cardsChecked, 1);

  // Nominal 0-card site still passes when Greek tab/console text rendered
  const nominalGreek = assessDiagnosticsGreekLocalizationUi({
    tabHeaderText: "Διαγνωστικά & Ζητήματα",
    consoleText: "Δεν υπάρχουν ενεργά διαγνωστικά ζητήματα.",
    cards: [],
    restoredEnglishOk: true,
  });
  assert.equal(nominalGreek.passed, true);

  // Fails when Greek characters missing, bare DIAG-* headline leaked, enum literal leaked, or English not restored
  const badGreek = assessDiagnosticsGreekLocalizationUi({
    tabHeaderText: "Live Lanes Issues Fleet Infrastructure",
    consoleText: "Subsystem Diagnostics Console",
    cards: [
      {
        testId: "dtc-card-DIAG-GAMMA-DIURNAL-lane07",
        headlineText: "· DIAG-GAMMA-DIURNAL",
        visibleText: "Last action: DEFER_FOR_MAINTENANCE by admin",
      },
    ],
    restoredEnglishOk: false,
  });
  assert.equal(badGreek.passed, false);
  assert.equal(badGreek.hasGreekText, false);
  assert.ok(badGreek.violations.some((v) => v.includes("Greek characters")));
  assert.ok(badGreek.violations.some((v) => v.includes("bare DTC code")));
  assert.ok(badGreek.violations.some((v) => v.includes("DEFER_FOR_MAINTENANCE")));
  assert.ok(badGreek.violations.some((v) => v.includes("English")));
});

test("validateNonLaneDrilldownContract and assessMaintenancePopoverRouting reject /lane-view for non-lane targets and raw nanosecond timestamps", () => {
  assert.equal(isNonLaneDiagnosticTarget({domain: "HOST", subsystemType: "STORAGE", targetUid: "host:server"}), true);
  assert.equal(isNonLaneDiagnosticTarget({domain: "NETWORK", subsystemType: "NETWORK", targetUid: "site:network"}), true);
  assert.equal(isNonLaneDiagnosticTarget({domain: "SENSORS", subsystemType: "MOBILE", targetUid: "mobile:u1"}), true);
  assert.equal(isNonLaneDiagnosticTarget({domain: "SENSORS", subsystemType: "GAMMA", targetUid: "urn:osh:system:host"}), true);
  assert.equal(isNonLaneDiagnosticTarget({domain: "SENSORS", subsystemType: "GAMMA", targetUid: "urn:osh:system:site"}), true);
  assert.equal(isNonLaneDiagnosticTarget({domain: "SENSORS", subsystemType: "GAMMA", targetUid: "urn:osh:system:lane:lane-07", targetLabel: "Lane07"}), false);

  assert.equal(isLaneViewHref("/lane-view?name=OSCAR+Host+Server"), true);
  assert.equal(isLaneViewHref("/lane-view/?name=Lane07"), true);
  assert.equal(isLaneViewHref("/health?tab=infrastructure"), false);
  assert.equal(isAllowedNonLaneHealthHref("/health?tab=infrastructure"), true);
  assert.equal(isAllowedNonLaneHealthHref("/health/?view=east&tab=fleet"), true);
  assert.equal(isAllowedNonLaneHealthHref("/health?tab=issues"), true);
  assert.equal(isAllowedNonLaneHealthHref("/health?tab=live"), false);
  assert.equal(isAllowedNonLaneHealthHref("/lane-view?name=Host"), false);

  const validMixedSubs = {
    ...validSubsystemsFixture(),
    exceptionStrip: {
      ...validSubsystemsFixture().exceptionStrip,
      activeMaintenanceCount: 2,
      hostWarningsCount: 1,
      affectedSummary: [
        {
          type: "MAINTENANCE_DTC",
          domain: "SENSORS",
          subsystemType: "GAMMA",
          targetUid: "urn:osh:system:lane:lane-07",
          label: "Lane07",
          severity: "MAINTENANCE",
          dtcCode: "DIAG-GAMMA-DIURNAL",
          laneView: "/lane-view?name=Lane07",
          since: "2026-12-02T15:41:08Z",
        },
        {
          type: "MAINTENANCE_DTC",
          domain: "HOST",
          subsystemType: "STORAGE",
          targetUid: "host:server",
          label: "OSCAR Host Server",
          severity: "MAINTENANCE",
          dtcCode: "DIAG-HOST-STORAGE-THERMAL",
          laneView: null,
          since: "2026-12-03T10:00:00Z",
        },
      ],
    },
    indicators: [
      {
        ...validSubsystemsFixture().indicators[0]!,
        drilldownLinks: {laneView: "/lane-view?name=Lane07", eventLog: "/event-log?lane=Lane07"},
      },
      {
        ...validSubsystemsFixture().indicators[0]!,
        indicatorId: "host-ind-1",
        dtcCode: "DIAG-HOST-STORAGE-THERMAL",
        domain: "HOST",
        subsystemType: "STORAGE",
        targetUid: "host:server",
        targetLabel: "OSCAR Host Server",
        drilldownLinks: {laneView: null, eventLog: null},
      },
    ],
  };
  const validNonLane = validateNonLaneDrilldownContract(validMixedSubs);
  assert.equal(validNonLane.valid, true);
  assert.equal(validNonLane.checkedIndicators, 1);
  assert.equal(validNonLane.checkedSummaryItems, 1);
  assert.deepEqual(validNonLane.nonLaneLabels, ["OSCAR Host Server"]);

  // Rejects non-lane indicator or affectedSummary pointing to /lane-view
  const badNonLaneInd = structuredClone(validMixedSubs);
  (badNonLaneInd.indicators[1] as Record<string, unknown>).drilldownLinks = {
    laneView: "/lane-view?name=OSCAR+Host+Server",
  };
  assert.equal(validateNonLaneDrilldownContract(badNonLaneInd).valid, false);

  const badNonLaneSummary = structuredClone(validMixedSubs);
  (badNonLaneSummary.exceptionStrip.affectedSummary[1] as Record<string, unknown>).laneView =
    "/lane-view?name=OSCAR+Host+Server";
  assert.equal(validateNonLaneDrilldownContract(badNonLaneSummary).valid, false);

  // Popover UI assessment: passes with formatted timestamps and /health?tab=infrastructure link
  const goodPopover = assessMaintenancePopoverRouting({
    popoverText: "Maintenance Issues\nOSCAR Host Server\nSince Dec 3, 2026, 10:00 AM\nHost & Power",
    items: [
      {
        labelText: "OSCAR Host Server",
        href: "/health?tab=infrastructure",
        testId: "exception-popover-infra-link-oscar-host-server",
      },
      {
        labelText: "Lane07",
        href: "/lane-view?name=Lane07",
        testId: "exception-popover-lane-link-Lane07",
      },
    ],
    nonLaneLabels: validNonLane.nonLaneLabels,
  });
  assert.equal(goodPopover.passed, true);
  assert.equal(goodPopover.checkedNonLaneLinks, 1);
  assert.equal(goodPopover.rawNanosecondTimestampFound, false);

  // Fails when non-lane item links to /lane-view OR raw nanosecond ISO timestamp leaks into popover
  const badPopover = assessMaintenancePopoverRouting({
    popoverText: "Maintenance Issues\nOSCAR Host Server\nSince 2026-12-03T10:15:22.123456789Z",
    items: [
      {
        labelText: "OSCAR Host Server",
        href: "/lane-view?name=OSCAR+Host+Server",
        testId: "exception-popover-lane-link-OSCAR Host Server",
      },
    ],
    nonLaneLabels: ["OSCAR Host Server"],
  });
  assert.equal(badPopover.passed, false);
  assert.equal(badPopover.rawNanosecondTimestampFound, true);
  assert.ok(badPopover.violations.some((v) => v.includes("nanosecond")));
  assert.ok(badPopover.violations.some((v) => v.includes("/lane-view")));
});

test("computeHostTelemetrySpanHours and assessDiskCapacityForecastGuard enforce the 3-day (72h) minimum history guard", () => {
  const shortHostTrends = {
    schemaVersion: 1,
    hostSnapshot: {diskUsedPct: 42.5, projectedDaysTo85PctDisk: null},
    diskForecast: {diskUsedPct: 42.5, projectedDaysTo85PctDisk: null},
    smartWearSeries: [
      {bucketHourUtc: "2026-12-02T00:00:00Z", diskUsedPct: 41.0},
      {bucketHourUtc: "2026-12-03T00:00:00Z", diskUsedPct: 42.5},
    ],
    indicators: [],
  };
  assert.equal(computeHostTelemetrySpanHours(shortHostTrends), 24);

  const shortSubs = {
    ...validSubsystemsFixture(),
    hostSnapshot: {...validSubsystemsFixture().hostSnapshot, diskUsedPct: 42.5, projectedDaysTo85PctDisk: null},
    indicators: [],
  };
  const guardedPass = assessDiskCapacityForecastGuard({
    subsystemsPayload: shortSubs,
    hostTrendsPayload: shortHostTrends,
  });
  assert.equal(guardedPass.passed, true);
  assert.equal(guardedPass.guardEnforced, true);
  assert.equal(guardedPass.observedSpanHours, 24);

  // Fails when < 72h history & disk < 85% yet projectedDaysTo85PctDisk is populated or forecast indicator fires
  const prematureForecast = assessDiskCapacityForecastGuard({
    subsystemsPayload: {
      ...shortSubs,
      hostSnapshot: {...shortSubs.hostSnapshot, projectedDaysTo85PctDisk: 14.2},
      indicators: [
        {
          ...validSubsystemsFixture().indicators[0]!,
          dtcCode: "DIAG-HOST-STORAGE-THERMAL",
          domain: "HOST",
          state: "ACTIVE",
          metrics: {diskPressure: true, diskDaysTo85: 14.2},
        },
      ],
    },
    hostTrendsPayload: {
      ...shortHostTrends,
      diskForecast: {diskUsedPct: 42.5, projectedDaysTo85PctDisk: 14.2},
    },
  });
  assert.equal(prematureForecast.passed, false);
  assert.equal(prematureForecast.guardEnforced, true);
  assert.ok(prematureForecast.violations.some((v) => v.includes("projectedDaysTo85PctDisk=14.2")));
  assert.ok(prematureForecast.violations.some((v) => v.includes("diskDaysTo85=14.2")));

  // Also fails on explicit DIAG-DISK-CAPACITY-FORECAST active with < 72h history
  const explicitForecastDtc = assessDiskCapacityForecastGuard({
    subsystemsPayload: {
      ...shortSubs,
      indicators: [
        {
          ...validSubsystemsFixture().indicators[0]!,
          dtcCode: "DIAG-DISK-CAPACITY-FORECAST",
          domain: "HOST",
          state: "ACTIVE",
        },
      ],
    },
    hostTrendsPayload: shortHostTrends,
  });
  assert.equal(explicitForecastDtc.passed, false);
  assert.ok(explicitForecastDtc.violations.some((v) => v.includes("DIAG-DISK-CAPACITY-FORECAST")));

  // Passes cleanly when >= 72h history exists (even with projectedDaysTo85PctDisk populated)
  const longHostTrends = {
    ...shortHostTrends,
    diskForecast: {diskUsedPct: 68.0, projectedDaysTo85PctDisk: 18.5},
    smartWearSeries: [
      {bucketHourUtc: "2026-11-28T00:00:00Z", diskUsedPct: 60.0},
      {bucketHourUtc: "2026-12-03T00:00:00Z", diskUsedPct: 68.0},
    ],
  };
  assert.equal(computeHostTelemetrySpanHours(longHostTrends), 120);
  const longPass = assessDiskCapacityForecastGuard({
    subsystemsPayload: {
      ...shortSubs,
      hostSnapshot: {...shortSubs.hostSnapshot, diskUsedPct: 68.0, projectedDaysTo85PctDisk: 18.5},
    },
    hostTrendsPayload: longHostTrends,
  });
  assert.equal(longPass.passed, true);
  assert.equal(longPass.guardEnforced, false);
  assert.equal(longPass.observedSpanHours, 120);

  // Passes cleanly when diskUsedPct >= 85% even with < 72h history (immediate threshold)
  const immediateDiskPass = assessDiskCapacityForecastGuard({
    subsystemsPayload: {
      ...shortSubs,
      hostSnapshot: {...shortSubs.hostSnapshot, diskUsedPct: 88.0, projectedDaysTo85PctDisk: 0},
    },
    hostTrendsPayload: {
      ...shortHostTrends,
      diskForecast: {diskUsedPct: 88.0, projectedDaysTo85PctDisk: 0},
    },
  });
  assert.equal(immediateDiskPass.passed, true);
  assert.equal(immediateDiskPass.guardEnforced, false);
});

function createSignedHandoffFixture(
  handoffId = "mh-20261204T120000Z-a1b2c3d4",
  keyPair = generateKeyPairSync("ed25519"),
) {
  const spkiDer = keyPair.publicKey.export({format: "der", type: "spki"});
  const publicKeyPem = keyPair.publicKey.export({format: "pem", type: "spki"}).toString();
  const rawPub32 = spkiDer.subarray(12);
  const publicKeyB64 = rawPub32.toString("base64url");
  const keyFingerprintSha256 = createHash("sha256").update(spkiDer).digest("hex");
  const keyId = keyFingerprintSha256.slice(0, 16);

  const payload = {
    schema: MAINTENANCE_HANDOFF_SCHEMA,
    version: 1,
    handoffId,
    generatedAt: "2026-12-04T12:00:00Z",
    site: {
      deploymentName: "Regression Test Site",
      oscarVersion: "4.1.1",
      nodeId: "reg-node-01",
      totalLanes: 50,
      onlineLanes: 50,
      degradedLanes: 1,
    },
    scope: {
      statuses: ["ACTIVE", "DEFERRED_MAINTENANCE"],
      operationalView: null,
      filteredIndicatorIds: [],
    },
    summary: {
      totalIssues: 1,
      critical: 0,
      maintenance: 1,
      advisory: 0,
      targetsNeedingService: ["Lane1"],
    },
    issues: [
      {
        indicatorId: "ind-lane1-diurnal",
        targetUid: "urn:osh:system:lane:lane-1",
        targetLabel: "Lane1",
        domain: "SENSORS",
        subsystemType: "GAMMA",
        equipmentFamily: "RAPISCAN_RPM",
        dtcCode: "DIAG-GAMMA-DIURNAL",
        ruleId: "oscar.builtin.gamma.diurnal-oscillation",
        ruleVersion: "4.1.0",
        severity: "MAINTENANCE",
        state: "ACTIVE",
        observedText: "Gamma diurnal swing exceeded threshold.",
        operatorImpact: "Reduced alarm margin.",
        metrics: {maxSwingPct: 28.4, peerRatio: 3.8},
        possibleCauses: ["Blocked ventilation filter"],
        recommendedChecks: ["Check cabinet airflow"],
        firstSeenAt: "2026-12-01T12:00:00Z",
        lastSeenAt: "2026-12-04T12:00:00Z",
        occurrenceCount: 4,
        ack: {action: null, author: null, timestampUtc: null, note: null},
      },
    ],
    recentServiceHistory: [],
    sandboxMode: false,
  };

  const payloadBytes = Buffer.from(JSON.stringify(payload), "utf8");
  const payloadB64 = payloadBytes.toString("base64url");
  const payloadSha256 = createHash("sha256").update(payloadBytes).digest("hex");
  const sigBytes = cryptoSign(null, payloadBytes, keyPair.privateKey);
  const signatureB64 = sigBytes.toString("base64url");

  const wireEnvelope = {
    schema: MAINTENANCE_HANDOFF_SCHEMA,
    version: 1,
    payloadEncoding: MAINTENANCE_HANDOFF_PAYLOAD_ENCODING,
    payloadB64,
    payloadSha256,
    signature: {
      algorithm: "Ed25519",
      keyId,
      keyFingerprintSha256,
      publicKeyB64,
      signatureB64,
    },
  };

  const restEnvelope = {
    ...wireEnvelope,
    payload: structuredClone(payload),
  };

  return {
    keyPair,
    publicKeyB64,
    publicKeyPem,
    keyFingerprintSha256,
    keyId,
    payload,
    wireEnvelope,
    restEnvelope,
  };
}

test("verifyHandoffEnvelopeEd25519 validates Ed25519 signatures, SPKI fingerprints, pinned keys, and rejects tampering", () => {
  assert.equal(DIAGNOSTICS_ENDPOINTS.handoffPublicKey, "/sensorhub/oscar/diagnostics/handoff/public-key");
  assert.equal(DIAGNOSTICS_ENDPOINTS.handoffPackage, "/sensorhub/oscar/diagnostics/handoff/package");
  assert.equal(DIAGNOSTICS_ENDPOINTS.handoffImportReceipt, "/sensorhub/oscar/diagnostics/handoff/import-receipt");

  const fixture = createSignedHandoffFixture();
  assert.equal(extractRawEd25519PublicKeyFromPem(fixture.publicKeyPem), fixture.publicKeyB64);
  assert.equal(computeEd25519SpkiFingerprintSha256(fixture.publicKeyB64), fixture.keyFingerprintSha256);

  // Wire envelope (no embedded payload mirror) and REST envelope (with payload mirror) both verify
  const wireResult = verifyHandoffEnvelopeEd25519(fixture.wireEnvelope, fixture.publicKeyB64);
  assert.equal(wireResult.valid, true);
  assert.equal(wireResult.keyId, fixture.keyId);
  assert.equal(wireResult.keyFingerprintSha256, fixture.keyFingerprintSha256);
  assert.equal(wireResult.payload?.handoffId, fixture.payload.handoffId);

  const restResult = verifyHandoffEnvelopeEd25519(fixture.restEnvelope, fixture.publicKeyB64);
  assert.equal(restResult.valid, true);

  // Also verify official OSCAR v4.1.1 cross-language reference signature vector
  const officialVector = {
    schema: "org.oscar.maintenance-handoff",
    version: 1,
    payloadEncoding: "utf8-json-base64url",
    payloadB64:
      "eyJzY2hlbWEiOiJvcmcub3NjYXIubWFpbnRlbmFuY2UtaGFuZG9mZiIsInZlcnNpb24iOjEsImhhbmRvZmZJZCI6Im1oLTIwMjYxMjA0VDEyMDAwMFotMWM5N2YzN2MiLCJnZW5lcmF0ZWRBdCI6IjIwMjYtMTItMDRUMTI6MDA6MDBaIiwic2l0ZSI6eyJkZXBsb3ltZW50TmFtZSI6IkV4YW1wbGUgUG9ydCBUZXJtaW5hbCIsIm9zY2FyVmVyc2lvbiI6IjQuMS4xIiwibm9kZUlkIjoiZXhhbXBsZS1zaXRlLTAxIiwidG90YWxMYW5lcyI6OCwib25saW5lTGFuZXMiOjcsImRlZ3JhZGVkTGFuZXMiOjN9LCJzY29wZSI6eyJzdGF0dXNlcyI6WyJBQ1RJVkUiLCJERUZFUlJFRF9NQUlOVEVOQU5DRSJdLCJvcGVyYXRpb25hbFZpZXciOm51bGwsImZpbHRlcmVkSW5kaWNhdG9ySWRzIjpbXX0sInN1bW1hcnkiOnsidG90YWxJc3N1ZXMiOjMsImNyaXRpY2FsIjoxLCJtYWludGVuYW5jZSI6MSwiYWR2aXNvcnkiOjEsInRhcmdldHNOZWVkaW5nU2VydmljZSI6WyJMYW5lIDIiLCJMYW5lIDQiLCJMYW5lIDciXX0sImlzc3VlcyI6W3siaW5kaWNhdG9ySWQiOiJpbmQtbGFuZTItaHYiLCJ0YXJnZXRVaWQiOiJ1cm46b3NoOnN5c3RlbTpsYW5lOmV4YW1wbGUtbGFuZS0wMiIsInRhcmdldExhYmVsIjoiTGFuZSAyIiwiZG9tYWluIjoiU0VOU09SUyIsInN1YnN5c3RlbVR5cGUiOiJHQU1NQSIsImVxdWlwbWVudEZhbWlseSI6IlJBUElTQ0FOX1JQTSIsImR0Y0NvZGUiOiJESUFHLUdBTU1BLUhWLVNIT1JUIiwicnVsZUlkIjoib3NjYXIuYnVpbHRpbi5nYW1tYS5odi1zaG9ydC1hbmQtZ2wiLCJydWxlVmVyc2lvbiI6IjQuMS4wIiwic2V2ZXJpdHkiOiJDUklUSUNBTCIsInN0YXRlIjoiQUNUSVZFIiwib2JzZXJ2ZWRUZXh0IjoiRGV0ZWN0b3IgZzIgZXhoaWJpdHMgYmlkaXJlY3Rpb25hbCBIViBzd2luZ3Mgd2l0aCBGYW5vIHJhdGlvIDkuNCBhY3Jvc3MgMTAgaG91cnMgaW4gMjRoLiIsIm9wZXJhdG9ySW1wYWN0IjoiSGlnaC12b2x0YWdlIGluc3RhYmlsaXR5IGNhbiBjYXVzZSBmYWxzZSBHYW1tYSBMb3cgZmF1bHRzIGFuZCBkZWdyYWRlZCBkZXRlY3Rpb24gc2Vuc2l0aXZpdHkuIiwibWV0cmljcyI6eyJtYXhGYW5vUmF0aW8iOjkuNCwiYmFkSG91cnMyNGgiOjEwLCJhZmZlY3RlZENoYW5uZWwiOiJnMiJ9LCJwb3NzaWJsZUNhdXNlcyI6WyJGYWlsaW5nIFBNVCBoaWdoLXZvbHRhZ2UgZGl2aWRlciBib2FyZCIsIk1vaXN0dXJlIGluZ3Jlc3MgaW4gSFYgY29heGlhbCBjb25uZWN0b3IiXSwicmVjb21tZW5kZWRDaGVja3MiOlsiSW5zcGVjdCBnMiBIViBjb25uZWN0b3IgZm9yIG1vaXN0dXJlIG9yIGFyY2luZyIsIk1lYXN1cmUgUE1UIEhWIHJhaWwgc3RhYmlsaXR5Il0sImZpcnN0U2VlbkF0IjoiMjAyNi0xMi0wM1QxODowMDowMFoiLCJsYXN0U2VlbkF0IjoiMjAyNi0xMi0wNFQxMjowMDowMFoiLCJvY2N1cnJlbmNlQ291bnQiOjEwLCJhY2siOnsiYWN0aW9uIjpudWxsLCJhdXRob3IiOm51bGwsInRpbWVzdGFtcFV0YyI6bnVsbCwibm90ZSI6bnVsbH19LHsiaW5kaWNhdG9ySWQiOiJpbmQtbGFuZTQtZGl1cm5hbCIsInRhcmdldFVpZCI6InVybjpvc2g6c3lzdGVtOmxhbmU6ZXhhbXBsZS1sYW5lLTA0IiwidGFyZ2V0TGFiZWwiOiJMYW5lIDQiLCJkb21haW4iOiJTRU5TT1JTIiwic3Vic3lzdGVtVHlwZSI6IkdBTU1BIiwiZXF1aXBtZW50RmFtaWx5IjoiUkFQSVNDQU5fUlBNIiwiZHRjQ29kZSI6IkRJQUctR0FNTUEtRElVUk5BTCIsInJ1bGVJZCI6Im9zY2FyLmJ1aWx0aW4uZ2FtbWEuZGl1cm5hbC1vc2NpbGxhdGlvbiIsInJ1bGVWZXJzaW9uIjoiNC4xLjAiLCJzZXZlcml0eSI6Ik1BSU5URU5BTkNFIiwic3RhdGUiOiJBQ1RJVkUiLCJvYnNlcnZlZFRleHQiOiJDbGVhbi1kYXkgZ2FtbWEgYmFja2dyb3VuZCBkaXVybmFsIHN3aW5nIGF2ZXJhZ2VkIDI4LjQlIGFjcm9zcyA0IGNvbnNlY3V0aXZlIGRheXMgKDQuMXggc2l0ZSBwZWVyIG1lZGlhbikuIiwib3BlcmF0b3JJbXBhY3QiOiJUaGVybWFsIGdhaW4gZHJpZnQgbmFycm93cyBhbGFybSBtYXJnaW4gZHVyaW5nIHBlYWsgZGF5dGltZSBjYWJpbmV0IHRlbXBlcmF0dXJlcy4iLCJtZXRyaWNzIjp7Im1heFN3aW5nUGN0IjoyOC40LCJwZWVyUmF0aW8iOjQuMSwiZmxhZ2dlZERheXMiOjR9LCJwb3NzaWJsZUNhdXNlcyI6WyJCbG9ja2VkIHBpbGxhciB2ZW50aWxhdGlvbiBmaWx0ZXIiLCJBZ2luZyBQTVQgdGhlcm1hbCBnYWluIGRyaWZ0Il0sInJlY29tbWVuZGVkQ2hlY2tzIjpbIkNoZWNrIHBpbGxhciBpbnRha2UgZmlsdGVyIGFpcmZsb3ciLCJDb21wYXJlIDctZGF5IGRpdXJuYWwgaGVhdG1hcCBhZ2FpbnN0IHBlZXIgbGFuZXMiXSwiZmlyc3RTZWVuQXQiOiIyMDI2LTEyLTAxVDE0OjAwOjAwWiIsImxhc3RTZWVuQXQiOiIyMDI2LTEyLTA0VDEyOjAwOjAwWiIsIm9jY3VycmVuY2VDb3VudCI6NCwiYWNrIjp7ImFjdGlvbiI6bnVsbCwiYXV0aG9yIjpudWxsLCJ0aW1lc3RhbXBVdGMiOm51bGwsIm5vdGUiOm51bGx9fSx7ImluZGljYXRvcklkIjoiaW5kLWxhbmU3LXRhbXBlciIsInRhcmdldFVpZCI6InVybjpvc2g6c3lzdGVtOmxhbmU6ZXhhbXBsZS1sYW5lLTA3IiwidGFyZ2V0TGFiZWwiOiJMYW5lIDciLCJkb21haW4iOiJTRU5TT1JTIiwic3Vic3lzdGVtVHlwZSI6IlRBTVBFUiIsImVxdWlwbWVudEZhbWlseSI6IlJBUElTQ0FOX1JQTSIsImR0Y0NvZGUiOiJESUFHLVRBTVBFUi1GTEFQIiwicnVsZUlkIjoib3NjYXIuYnVpbHRpbi50YW1wZXIuc3dpdGNoLWNoYXR0ZXIiLCJydWxlVmVyc2lvbiI6IjQuMS4wIiwic2V2ZXJpdHkiOiJBRFZJU09SWSIsInN0YXRlIjoiREVGRVJSRURfTUFJTlRFTkFOQ0UiLCJvYnNlcnZlZFRleHQiOiJNYXN0ZXIgY2FiaW5ldCB0YW1wZXIgc3dpdGNoIHJlY29yZGVkIDkgYnJpZWYgdHJhbnNpdGlvbnMgKG1lZGlhbiBkd2VsbCA2LjAgcykgaW4gMjRoLiIsIm9wZXJhdG9ySW1wYWN0IjoiSW50ZXJtaXR0ZW50IHN3aXRjaCBjaGF0dGVyIHByb2R1Y2VzIG51aXNhbmNlIHRhbXBlciBldmVudHMgd2hlbiBjYWJpbmV0IGRvb3JzIGFyZSBjbG9zZWQuIiwibWV0cmljcyI6eyJ0cmFuc2l0aW9uczI0aCI6OSwibWVkaWFuRHdlbGxTZWMiOjYuMH0sInBvc3NpYmxlQ2F1c2VzIjpbIk1pc2FsaWduZWQgbWFnbmV0aWMgcmVlZCBzd2l0Y2ggc3RyaWtlciBwbGF0ZSIsIkxvb3NlIGNhYmluZXQgZG9vciBsYXRjaCJdLCJyZWNvbW1lbmRlZENoZWNrcyI6WyJJbnNwZWN0IE1hc3RlciBkb29yIGxhdGNoIHRlbnNpb24iLCJSZS1hbGlnbiB0YW1wZXIgcmVlZCBzd2l0Y2ggc3RyaWtlciJdLCJmaXJzdFNlZW5BdCI6IjIwMjYtMTItMDNUMDY6MDA6MDBaIiwibGFzdFNlZW5BdCI6IjIwMjYtMTItMDRUMTI6MDA6MDBaIiwib2NjdXJyZW5jZUNvdW50Ijo5LCJhY2siOnsiYWN0aW9uIjoiREVGRVJfRk9SX01BSU5URU5BTkNFIiwiYXV0aG9yIjoic2hpZnQtbGVhZCIsInRpbWVzdGFtcFV0YyI6IjIwMjYtMTItMDRUMTE6MzA6MDBaIiwibm90ZSI6IlNjaGVkdWxlZCB3aXRoIE5NVCBjcmV3In19XSwicmVjZW50U2VydmljZUhpc3RvcnkiOlt7ImFubm90YXRpb25JZCI6ImFubi1leGFtcGxlLTAwMSIsInNjb3BlVHlwZSI6IkxBTkUiLCJ0YXJnZXRVaWQiOiJ1cm46b3NoOnN5c3RlbTpsYW5lOmV4YW1wbGUtbGFuZS0wNCIsInRhcmdldExhYmVsIjoiTGFuZSA0Iiwic2VydmljZVRpbWVVdGMiOiIyMDI2LTExLTI4VDA5OjE1OjAwWiIsImNhdGVnb3J5IjoiQ0FMSUJSQVRJT04iLCJzdW1tYXJ5IjoiVmVyaWZpZWQgYmFzZWxpbmUgc2lnbWEgYW5kIGhpZ2gtdm9sdGFnZSBwbGF0ZWF1IGR1cmluZyBtb250aGx5IHByZXZlbnRpdmUgaW5zcGVjdGlvbi4iLCJhdXRob3IiOiJvcGVyYXRvciIsImxpbmtlZEluZGljYXRvcklkcyI6W119XSwic2FuZGJveE1vZGUiOmZhbHNlfQ",
    payloadSha256: "182b4e1b05b7dbfc7db0de1e32d733add99bd6810d9cf152e1963eb01169e9fb",
    signature: {
      algorithm: "Ed25519",
      keyId: "674f1e7becb48a17",
      keyFingerprintSha256: "674f1e7becb48a1763afbab878cdaf5b1e9990349edd68db201150fc6cf98872",
      publicKeyB64: "rGgU1yYe8_KwhQN_DSdNTJkW8hugTubgFUyDx-B0wy8",
      signatureB64: "kzDwxItWPP26ygNkVqlRWNG-b6AcLn8Olt5176WPTpsCwyI1_10rCYWAS-b8811oF3rZRLWt2KY7YqSoAfsFBw",
    },
  };
  const vectorResult = verifyHandoffEnvelopeEd25519(
    officialVector,
    "rGgU1yYe8_KwhQN_DSdNTJkW8hugTubgFUyDx-B0wy8",
  );
  assert.equal(vectorResult.valid, true);
  assert.equal(vectorResult.payload?.handoffId, "mh-20261204T120000Z-1c97f37c");

  // Reject wrong schema / version
  assert.equal(verifyHandoffEnvelopeEd25519({...fixture.wireEnvelope, schema: "org.other"}).valid, false);
  assert.equal(verifyHandoffEnvelopeEd25519({...fixture.wireEnvelope, version: 2}).valid, false);

  // Reject tampered payloadB64 (digest mismatch)
  const alteredPayloadBytes = Buffer.from(JSON.stringify({...fixture.payload, sandboxMode: true}), "utf8");
  const alteredB64 = alteredPayloadBytes.toString("base64url");
  assert.equal(verifyHandoffEnvelopeEd25519({...fixture.wireEnvelope, payloadB64: alteredB64}).valid, false);

  // Reject tampered payloadB64 even when payloadSha256 is recomputed (Ed25519 signature failure)
  const alteredSha = createHash("sha256").update(alteredPayloadBytes).digest("hex");
  const forgedDigest = verifyHandoffEnvelopeEd25519({
    ...fixture.wireEnvelope,
    payloadB64: alteredB64,
    payloadSha256: alteredSha,
  });
  assert.equal(forgedDigest.valid, false);
  assert.ok(forgedDigest.reason?.includes("Ed25519 signature verification failed"));

  // Reject corrupted signature byte
  const badSigBytes = Buffer.from(fixture.wireEnvelope.signature.signatureB64, "base64url");
  badSigBytes[0] = (badSigBytes[0]! ^ 0xff) & 0xff;
  assert.equal(
    verifyHandoffEnvelopeEd25519({
      ...fixture.wireEnvelope,
      signature: {...fixture.wireEnvelope.signature, signatureB64: badSigBytes.toString("base64url")},
    }).valid,
    false,
  );

  // Reject wrong keyFingerprintSha256 or mismatched keyId prefix
  assert.equal(
    verifyHandoffEnvelopeEd25519({
      ...fixture.wireEnvelope,
      signature: {...fixture.wireEnvelope.signature, keyFingerprintSha256: "0".repeat(64)},
    }).valid,
    false,
  );
  assert.equal(
    verifyHandoffEnvelopeEd25519({
      ...fixture.wireEnvelope,
      signature: {...fixture.wireEnvelope.signature, keyId: "deadbeef12345678"},
    }).valid,
    false,
  );

  // Reject unpinned / different trusted public key
  const otherKey = createSignedHandoffFixture("mh-other");
  assert.equal(verifyHandoffEnvelopeEd25519(fixture.wireEnvelope, otherKey.publicKeyB64).valid, false);

  // Reject tampered human-readable payload mirror disagreeing with signed payloadB64
  const tamperedMirror = structuredClone(fixture.restEnvelope);
  tamperedMirror.payload.sandboxMode = true;
  const mirrorResult = verifyHandoffEnvelopeEd25519(tamperedMirror, fixture.publicKeyB64);
  assert.equal(mirrorResult.valid, false);
  assert.ok(mirrorResult.reason?.includes("mirror"));
});

test("Base45, zlib, OSCAR-MH:1: handoff QR decoding, and OSCAR-SR:1: service receipt QR framing round-trip and reject corruption", () => {
  // RFC 9285 Section 4 test vectors
  assert.equal(base45Encode(Buffer.from("AB", "ascii")), "BB8");
  assert.equal(base45Encode(Buffer.from("Hello!!", "ascii")), "%69 VD92EX0");
  assert.equal(base45Encode(Buffer.from("base-45", "ascii")), "UJCLQE7W581");
  assert.equal(base45Encode(Buffer.from("ietf!", "ascii")), "QED8WEX0");
  assert.equal(Buffer.from(base45Decode("%69 VD92EX0")).toString("ascii"), "Hello!!");
  assert.equal(Buffer.from(base45Decode("QED8WEX0")).toString("ascii"), "ietf!");

  // Strict Base45 validation
  assert.throws(() => base45Decode("A"), /Invalid Base45 length/);
  assert.throws(() => base45Decode("abc"), /Invalid Base45 character/);
  assert.throws(() => base45Decode("ZZZ"), /overflows uint16/);
  assert.throws(() => base45Decode("ZZ"), /overflows uint8/);

  // Multi-frame OSCAR-MH:1: round-trip (out-of-order + duplicate frame + newline transport)
  const fixture = createSignedHandoffFixture();
  const handoffFrames = encodeHandoffQrFrames(fixture.wireEnvelope, {maxChunkChars: 140});
  assert.ok(handoffFrames.length >= 3, `expected multi-frame handoff QR, got ${handoffFrames.length}`);
  assert.ok(handoffFrames.every((f) => f.startsWith(MAINTENANCE_HANDOFF_QR_PREFIX)));

  const shuffledWithDuplicate = [...handoffFrames].reverse();
  shuffledWithDuplicate.push(handoffFrames[0]!);
  const decodedHandoff = decodeHandoffQrFrames(shuffledWithDuplicate);
  assert.equal(decodedHandoff.prefix, MAINTENANCE_HANDOFF_QR_PREFIX);
  assert.equal(decodedHandoff.frameCount, handoffFrames.length);
  assert.equal(decodedHandoff.envelope.payloadSha256, fixture.wireEnvelope.payloadSha256);
  assert.equal(verifyHandoffEnvelopeEd25519(decodedHandoff.envelope, fixture.publicKeyB64).valid, true);

  // Newline transport string also decodes cleanly
  const decodedFromTransport = decodeHandoffQrFrames(handoffFrames.join("\r\n"));
  assert.equal(decodedFromTransport.msgId, decodedHandoff.msgId);

  // OSCAR-SR:1: service receipt encode/decode round-trip
  const receipt = buildNonDestructiveCanaryServiceReceipt({
    receiptId: "reg-receipt-1733313600000-abcd1234",
    handoffId: fixture.payload.handoffId,
    targetUid: "urn:osh:system:lane:lane-1",
    targetLabel: "Lane1",
    serviceTimestamp: "2026-12-04T12:15:00Z",
  });
  const receiptFrames = encodeServiceReceiptQrFrames(receipt, {maxChunkChars: 120});
  assert.ok(receiptFrames.length >= 2);
  assert.ok(receiptFrames.every((f) => f.startsWith(SERVICE_RECEIPT_QR_PREFIX)));
  const decodedReceipt = decodeServiceReceiptQrFrames([...receiptFrames].reverse());
  assert.equal(decodedReceipt.prefix, SERVICE_RECEIPT_QR_PREFIX);
  assert.equal(decodedReceipt.receipt.schema, SERVICE_RECEIPT_SCHEMA);
  assert.equal(decodedReceipt.receipt.receiptId, receipt.receiptId);
  assert.equal((decodedReceipt.receipt.entries as Array<{resolutionAction: string}>)[0]?.resolutionAction, "ANNOTATION_ONLY");

  // Prefix isolation & integrity failure guards
  assert.throws(() => decodeHandoffQrFrames(receiptFrames), /expected prefix/);
  assert.throws(() => decodeServiceReceiptQrFrames(handoffFrames), /expected prefix/);
  assert.throws(() => decodeHandoffQrFrames(handoffFrames.slice(0, -1)), /Incomplete QR sequence/);
  const conflictingFirst = `${handoffFrames[0]!.slice(0, -1)}${
    handoffFrames[0]!.endsWith("0") ? "1" : "0"
  }`;
  assert.throws(
    () => decodeHandoffQrFrames([handoffFrames[0]!, conflictingFirst]),
    /Conflicting duplicate/,
  );

  // Corrupted payload triggers MSG_ID checksum mismatch
  const tamperedLast = `${handoffFrames[handoffFrames.length - 1]!.slice(0, -1)}${
    handoffFrames[handoffFrames.length - 1]!.endsWith("0") ? "1" : "0"
  }`;
  assert.throws(
    () => decodeHandoffQrFrames([...handoffFrames.slice(0, -1), tamperedLast]),
    /MSG_ID checksum mismatch|Invalid Base45|overflow/,
  );

  // Zip-bomb guard rejects decompressed payload > 262,144 bytes
  const bombCompressed = deflateSync(Buffer.alloc(300_000, 0x41));
  const bombMsgId = createHash("sha256").update(bombCompressed).digest("hex").slice(0, 8).toUpperCase();
  const bombB45 = base45Encode(bombCompressed);
  const bombFrame = `${MAINTENANCE_HANDOFF_QR_PREFIX}1/1/${bombMsgId}:${bombB45}`;
  assert.throws(() => decodeHandoffQrFrames([bombFrame]), /zip-bomb limit/);
});

test("assessMaintenanceHandoffRoundTrip validates complete E2E pass and catches crypto, parity, RBAC, mutation, replay, and UI failures", () => {
  const keyPair = generateKeyPairSync("ed25519");
  const jsonFix = createSignedHandoffFixture("mh-20261204T120000Z-11112222", keyPair);
  const qrFix = createSignedHandoffFixture("mh-20261204T120001Z-33334444", keyPair);
  const qrFrames = encodeHandoffQrFrames(qrFix.wireEnvelope);
  const decodedQrMeta = decodeHandoffQrFrames(qrFrames);
  const receiptId = "reg-receipt-1733313600000-feedcafe";

  const happyObs = {
    publicKeyJson: {
      status: 200,
      noStore: true,
      body: {
        schemaVersion: 1,
        algorithm: "Ed25519",
        keyId: jsonFix.keyId,
        keyFingerprintSha256: jsonFix.keyFingerprintSha256,
        publicKeyB64: jsonFix.publicKeyB64,
        publicKeyPem: jsonFix.publicKeyPem,
      },
    },
    publicKeyPem: {
      status: 200,
      noStore: true,
      text: jsonFix.publicKeyPem,
      contentType: "application/x-pem-file; charset=US-ASCII",
    },
    jsonPackage: {
      status: 200,
      noStore: true,
      body: jsonFix.restEnvelope,
    },
    csvPackage: {
      status: 200,
      noStore: true,
      text: `${MAINTENANCE_HANDOFF_CSV_HEADER}\r\n`,
      contentType: "text/csv; charset=UTF-8",
    },
    qrPackage: {
      status: 200,
      noStore: true,
      body: {
        ...qrFix.restEnvelope,
        qrFrames,
        qrTransport: qrFrames.join("\n"),
        qrMeta: {
          prefix: MAINTENANCE_HANDOFF_QR_PREFIX,
          frameCount: qrFrames.length,
          msgId: decodedQrMeta.msgId,
          compressedBytes: decodedQrMeta.compressedBytes,
        },
      },
    },
    unauthPostImportReceiptStatus: 401,
    unauthGetPublicKeyStatus: 401,
    unauthGetPackageStatus: 401,
    viewerChecksExecuted: true,
    viewerPostImportReceiptStatus: 403,
    receiptId,
    dryRunImport: {
      status: 200,
      noStore: true,
      body: {
        schema: SERVICE_RECEIPT_SCHEMA,
        version: 1,
        receiptId,
        sourceSystem: "NMT-REGRESSION",
        handoffId: jsonFix.payload.handoffId,
        dryRun: true,
        alreadyImported: false,
        entryCount: 1,
        appliedEntries: 0,
        annotationsCreated: 0,
        indicatorsUpdated: 0,
        unmatchedEntries: 0,
        wouldApplyEntries: 0,
        wouldAnnotateOnlyEntries: 1,
        results: [
          {
            index: 0,
            status: "WILL_ANNOTATE_ONLY",
            resolutionAction: "ANNOTATION_ONLY",
            annotationId: null,
          },
        ],
      },
    },
    realImport: {
      status: 200,
      noStore: true,
      body: {
        schema: SERVICE_RECEIPT_SCHEMA,
        version: 1,
        receiptId,
        sourceSystem: "NMT-REGRESSION",
        handoffId: jsonFix.payload.handoffId,
        dryRun: false,
        alreadyImported: false,
        entryCount: 1,
        appliedEntries: 1,
        annotationsCreated: 1,
        indicatorsUpdated: 0,
        unmatchedEntries: 0,
        results: [
          {
            index: 0,
            status: "ANNOTATED_ONLY",
            resolutionAction: "ANNOTATION_ONLY",
            annotationId: "ann-canary-uuid-001",
          },
        ],
      },
    },
    replayImport: {
      status: 200,
      noStore: true,
      body: {
        schema: SERVICE_RECEIPT_SCHEMA,
        version: 1,
        receiptId,
        dryRun: false,
        alreadyImported: true,
        appliedEntries: 0,
        annotationsCreated: 0,
        indicatorsUpdated: 0,
        unmatchedEntries: 0,
        originalImport: {
          receiptId,
          appliedEntries: 1,
          annotationsCreated: 1,
          indicatorsUpdated: 0,
        },
        results: [],
      },
    },
    ui: {
      openBtnVisible: true,
      dialogVisible: true,
      signedChipVisible: true,
      qrImageVisible: true,
      dialogClosed: true,
      newPageErrors: 0,
    },
  };

  const pass = assessMaintenanceHandoffRoundTrip(happyObs);
  assert.equal(pass.passed, true, `unexpected failures: ${pass.failures.join("; ")}`);
  assert.equal(pass.publicKeyOk, true);
  assert.equal(pass.packagesOk, true);
  assert.equal(pass.qrParityOk, true);
  assert.equal(pass.rbacOk, true);
  assert.equal(pass.dryRunOk, true);
  assert.equal(pass.realImportOk, true);
  assert.equal(pass.replayOk, true);
  assert.equal(pass.uiOk, true);
  assert.equal(pass.keyId, jsonFix.keyId);
  assert.equal(pass.qrFrameCount, qrFrames.length);
  assert.equal(pass.createdAnnotationId, "ann-canary-uuid-001");

  // Also passes when GET /handoff/package?format=qr wraps the signed envelope under .envelope (v4.1.1 REST contract)
  const wrappedQrPass = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    qrPackage: {
      status: 200,
      noStore: true,
      body: {
        envelope: qrFix.restEnvelope,
        qrFrames,
        frameCount: qrFrames.length,
        totalQrChars: qrFrames.reduce((sum, f) => sum + f.length, 0),
        maxChunkChars: 900,
      },
    },
  });
  assert.equal(wrappedQrPass.passed, true, `unexpected wrapped QR failures: ${wrappedQrPass.failures.join("; ")}`);
  assert.equal(wrappedQrPass.packagesOk, true);
  assert.equal(wrappedQrPass.qrParityOk, true);

  // Also passes with WILL_APPLY dryRun status and skipped viewer checks (e.g. OIDC-only host)
  const willApplyPass = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    viewerChecksExecuted: false,
    dryRunImport: {
      ...happyObs.dryRunImport,
      body: {
        ...happyObs.dryRunImport.body,
        wouldApplyEntries: 1,
        wouldAnnotateOnlyEntries: 0,
        results: [{index: 0, status: "WILL_APPLY", resolutionAction: "RESOLVE", annotationId: null}],
      },
    },
  });
  assert.equal(willApplyPass.passed, true);

  // Fails when PEM endpoint key does not match publicKey JSON
  const otherKey = createSignedHandoffFixture("mh-other-key");
  const badPem = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    publicKeyPem: {...happyObs.publicKeyPem, text: otherKey.publicKeyPem},
  });
  assert.equal(badPem.passed, false);
  assert.equal(badPem.publicKeyOk, false);

  // Fails when QR frames encode a different envelope than the REST QR response (parity violation)
  const mismatchedQrFrames = encodeHandoffQrFrames(jsonFix.wireEnvelope);
  const badParity = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    qrPackage: {
      ...happyObs.qrPackage,
      body: {...happyObs.qrPackage.body, qrFrames: mismatchedQrFrames},
    },
  });
  assert.equal(badParity.passed, false);
  assert.equal(badParity.qrParityOk, false);
  assert.ok(badParity.failures.some((f) => f.includes("parity") || f.includes("msgId")));

  // Fails when RBAC allows unauthenticated or viewer POST /handoff/import-receipt
  const badRbac = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    unauthPostImportReceiptStatus: 200,
    viewerPostImportReceiptStatus: 200,
  });
  assert.equal(badRbac.passed, false);
  assert.equal(badRbac.rbacOk, false);
  assert.ok(badRbac.failures.some((f) => f.includes("unauth POST")));
  assert.ok(badRbac.failures.some((f) => f.includes("viewer POST")));

  // Fails when dryRun mutates state
  const badDryRun = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    dryRunImport: {
      ...happyObs.dryRunImport,
      body: {...happyObs.dryRunImport.body, appliedEntries: 1, annotationsCreated: 1},
    },
  });
  assert.equal(badDryRun.passed, false);
  assert.equal(badDryRun.dryRunOk, false);

  // Fails when non-destructive ANNOTATION_ONLY canary mutates an active indicator
  const badRealImport = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    realImport: {
      ...happyObs.realImport,
      body: {...happyObs.realImport.body, indicatorsUpdated: 1},
    },
  });
  assert.equal(badRealImport.passed, false);
  assert.equal(badRealImport.realImportOk, false);
  assert.ok(badRealImport.failures.some((f) => f.includes("indicatorsUpdated")));

  // Fails when idempotent replay re-applies entries
  const badReplay = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    replayImport: {
      ...happyObs.replayImport,
      body: {...happyObs.replayImport.body, alreadyImported: false, appliedEntries: 1},
    },
  });
  assert.equal(badReplay.passed, false);
  assert.equal(badReplay.replayOk, false);

  // Fails when UI button/dialog fails to open or close cleanly
  const badUi = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    ui: {openBtnVisible: true, dialogVisible: true, signedChipVisible: false, dialogClosed: false, newPageErrors: 1},
  });
  assert.equal(badUi.passed, false);
  assert.equal(badUi.uiOk, false);
  assert.ok(badUi.failures.some((f) => f.includes("handoff-signed-chip")));
  assert.ok(badUi.failures.some((f) => f.includes("did not close")));

  // Fails on malformed CSV header, wrong signing key, viewer 401 instead of 403, missing annotationId, and missing no-store
  const badCsvAndKey = assessMaintenanceHandoffRoundTrip({
    ...happyObs,
    csvPackage: {...happyObs.csvPackage, text: "wrong,header\r\n"},
    jsonPackage: {...happyObs.jsonPackage, body: otherKey.restEnvelope, noStore: false},
    viewerPostImportReceiptStatus: 401,
    realImport: {
      ...happyObs.realImport,
      body: {
        ...happyObs.realImport.body,
        results: [{index: 0, status: "ANNOTATED_ONLY", resolutionAction: "ANNOTATION_ONLY", annotationId: null}],
      },
    },
  });
  assert.equal(badCsvAndKey.passed, false);
  assert.equal(badCsvAndKey.packagesOk, false);
  assert.equal(badCsvAndKey.rbacOk, false);
  assert.equal(badCsvAndKey.realImportOk, false);
  assert.ok(badCsvAndKey.failures.some((f) => f.includes("CSV header mismatch")));
  assert.ok(badCsvAndKey.failures.some((f) => f.includes("no-store")));
  assert.ok(badCsvAndKey.failures.some((f) => f.includes("expected 403")));
  assert.ok(badCsvAndKey.failures.some((f) => f.includes("annotationId missing")));
});

test("decodeHandoffQrFrames and decodeServiceReceiptQrFrames interoperate with Java-generated v4.1.1 golden QR vectors", () => {
  const goldenHandoffQrFrames = [
    "OSCAR-MH:1:1/6/BCC73942:NCF6-L5MRVVKZ+2B.219LD00$.63-CJHGNV0978G:5UN1C24.YK38D%GBEEV70A5/1$SF/MP1+FZV51CLCYO7%VDUS95HIJBWVTIPS:YO7 4J%EIW966J:ZTBYDLX9337D5T.72DMRRVN.KV8OSSEF-3JK8T$XM8YP1D48FR84Q8$94CQR+43YQ*1FJ+U*6FJ174QIECN4.1S26CPS/*7VU7KY506QK%GGIOI4GG%5%YSR7R 85Z9BV76L2AA6M:OI+-CV.L.J8D$DIY9/Z8/TBL-KM*QGCHX*HB89.FC5-RO0INYBWC978K3G7TOKL.7AQDO8OIWTXOEE:BA1S1GSK4D2C7C4OJUTDY6KQEDF9L:P3%P%96OPJD04-ZM3-GH9N/YHR2S6BT3SE8BNU%QUNUXXHTOUX$OCEFAPAJ91LUKK92QT2BPP6B3O$2X51JJBTOTK.B/XO+-2MJHE7T$%40LRLGEQEO1QCUSAKM2C:BYEPK2UIUR0GM8A7.GD91R+WE.1B728V/SNKE:/KW6VMO2S26:72VQS2$1F2N 38%PFOX96L80LDNQ2A8LK4J9R7D+HWGR..LR-9NIHZ$K5WPBNQE3510Q$6S NBCSUTS1C1T48PAWQ:74OT5D3JWB3:J9%W1DME%%70YRAVA0B3U/L-6RB CQ6E.W5C6UFJD9-8BEUOLLY$EY9CD03P2AK 1OCIPWPTP4DPRMYVA5HI:D:2OC3TASKE8VEF065FJ6E0/U.74IB09:NH*O./2Y$MIQP:QEZ0QY4963JL9P7ICDTL65WE-Q$CHEWB32ELWVDYI63SE 6LBA-1LX95/BS/TSGK7**M:/2W$B0+EXQM .MYUF4 V%E3%UUYZL7*VP-SKRD12ARTPU7WZ3VAQEBRU",
    "OSCAR-MH:1:2/6/BCC73942:FQD$L9*-B$8K2KM3BO5 C7FRBU4$NL6FL:DOUQ7SCD0843CGXHOFVSY 38.L8SC:SFAXD4CA2405BRHO46WMV9SBYQ8KS5:2: SF-3Q*T/YG13998J48I PEQ371:36Z34ONF9F63B2Y32XQH$9L9R3T7EYI/-5N082LNA.MJ3154SA$U%Z42.ND+6JOHH5D5V1Q4JHLHJSC9-IY 5.KQW:LB:NB12V3R:UT:AJ71MO4CGJJ$.EQ*C +2SRO5.UXAD3XJZ*H YF-4U%7I82P+N15NIY QD8PLVED5AWHSWPE2T50:DMXETLFAIJO*CHOS /K1*JKFGI5HP-B6Q3B8N-4MMLBGNF.XUR-L /8-1MKWP5 N :SVNI5M37JIQ$DRBMPHT4SB*EOCN9% 0Q+3YFUGT2NHR7+E7U7ZBB/*0XH1E3F*:99/RU*I5+4FNAS563*VXSS8PKB3DP%F+FKI-TA3AKRI*DA77EU-5A%3Y2WFK48B6* PL7VPLN XM0TH2%UNLGF7UY72-94+CKJR3* 66U8QH2ZG1T2D-CR:81IP8*JRIAJ.NTGYAP-KWJBNAN7DA3AEP9W-YV9G52G66 UZ+AP-QZ:K2%6KG9NNV%+0W86$93-PTFC3XFL JH.J59H4JYSPCR4DVOQ2K44IL8BQRA55$.F-Q608V2DOMOPF+RA1R-PT8RT*V5*/FCHQ E0+Q9SUMO0D-PUSD5426.8KRP53SQ3K1T8E:%F-M1$:S5RCR+0P.N VE5LMCHH+$3KYVN42LGIF82K-D1EDDNH7N84J56WKB$8ZATBT7BDS%G5E8RQTR%FL7UA9:8OQE.KBNJQ91VT8HK/J6$FHJ0AI0D51NV8XMDRAP$4P79NK:0L/2+S5CY9SJTT 1A-H/HF",
    "OSCAR-MH:1:3/6/BCC73942:Z:739ITRPT2M0+R-6W1WN BE5PU76BRAB2:6F3GVSN$%L+61YJMWMP1RT8M2G%4M-E1EQ90JGI5C207UA/-IW.QVKOKFE ZBUAV3TII$Q2QUWCH75GBAO.0MRZS SN.P3GCH$96TL7S3N:TCBED47EPF1+N4SFBV5CLYP72IHA1EP7/3FKBCNIL17EB.R527E49SHKEZA751-SN2Q3.%44:9WD79EW6VH7NC79O282T8RRKDK7KIAM32L9-0-SMA7MD:E7PE 2T8YE/EM69R%WTH.U W3SCJJTB-86J*GVY14:2D/4RM2.P73+7SAFJ0GE-0GRND5NPJQ:I7K5TZJ6.SP9 7JD7T+URXNVT6UULFI58IGCDTB-HB-3M8R-CR2I9ZC7+Z6L/V$ONKMMY.NXRF%E3*:VE4NANE-2RBUA%2UXJBX2PT6NJ/RQPPB$9AUN*LT*FOW%6S L:$7T2A1$KZGUOAL/F3%ALMT7H1FAI7JYIATDNGQTRBRVN2ED42H01PZKJH-GLIOJ/QEGS .B5PH*:H-+SKYL.Q9K UJHMLDRT4I48WFBB*/7OIMN:M%:C5YV4.O.DQ7HM8QG0BO- 0NUAAKM3+EEHOHF7::0KEBXGJ96N: JXMJ9D3V7WXV2VST/IM$EGARTY 8FFD81KV3R2KOCOSIJ4DQOA0FXA15/V3P2J14UIFL.L%J1* 6U%H5+OQUUBMA9.GA MU6CECOJ-UCCP:NG7Y3MRSA9R STA+3S%H**Q+ME+/Q3AS4QRZX0.8RM2I0QQC9UEMU:+3OUBXIKVZGNBLQ QC5W8K7GK2LX7L5HFJO8WFKSSLPRFILJ 5HS23MB51C6LS+SHEURE6U:WB-XNZTCMEI5BAAAUOI9AP19901K47RG+UUYHE",
    "OSCAR-MH:1:4/6/BCC73942:H8W/*85E2J.8EFAYLN%CEDY5Z31 GOIU3VH9+IVUG0X3C-DH%IIXJB6TLQUQ2 O3LI4.6JL4JQ2DR4%V1S%6TL5YQJG$SC5B+HSQ%Q53AV4B *3OFVQDCWVUAY8GLJ2U3P2DAXV:CDONOG3L4AUMU7QYGKUHU$M8JBS5M7ID44E.IOK%UAP5BW3DR4/YG:5AV Q+D6HNPIQIWZNPXLM.7RFL CDQ7AC%EG/E$KBR1DSNVFAF.FC/SFLGQXCQJA5C%V84WAZUG+FQYN 6U*81V.88RJZ1H2FU2LR-QVQ0G6UN2DRAUE7QE.547SUU/4W5G3A2N8G326*ZPK:F1ZES/VZCWR1TRSE9OJW67/NVA9KRRL*-8NQI-6K0XR2C2U EZETO+MK$1-2M-LTS9RA-CLPDWFAHWU*ES::N9-MK D5OA$6GR.55+SDEGJJVZ+T4HD 1GOVOAS0PO5WDWE2CQUD+I6.14V6QK1GO1KGQJHA353U+YRHSL:PD1XL2I9 2MW/3$SKZZUQFUUW1*+B$IV3AR8$UW6BWDW%NCCLUY 3.+13ITL14:93.606CEM67N49IUU*PEC*I2ZG71DPMF57LC4VH*V.+UQ5KKHLHKV.+M+DM4JU9WNN4Q *O5MNXX42V5MFVL9HX PE9FX7FOBDWW3IG1NCO:UUWA3RBPS-1PFLC3DH*50XPL%UUNJGVHA2RDZNN-7K:NJ$OKI96J71J6U:K-6OE2O% 7NZUHEGDFSKEDZ8FZCTYW8IYFZZE%WTQ$NSH5PO2%8RAOU*TS.-0911MZ0+EVF2H7HHDK6L7H5YR+.5HG8205*U0SOD /1ZHKORUPHUD4BY$HONS8Q82AC6OG6WPS R.:7Z3V-DTT 1H6F/LVN/B3EVYZKR7F6 6",
    "OSCAR-MH:1:5/6/BCC73942:D5LZEF/ FFPI%IQTESYEFZQQDRTS:CT0WNR0 ME3$8UH31DKECU0IVB LBBWCCTHQBCHBZ0OM7QF:0AZ6.LSFAU7EIW4A6GWT$FIF4/M76E6D ONNRL2Q2ECY6N3-F L18NUTPD2NML513MFF3FL*RENC31QN2J8K8*SF37EYTSQPUN6PY:T3XF504HK65DF/I51V63X878SVSMK%J0FSH$N/5SNUUH4IW J9/JC2SRBGY6VP1GPNI%6K 1QVN7ZXNUROWIAUL3$P9MMID:B-*BG1FPO50$77W2 SNLWVM.DN:F -EN9UL+Q0FUOQJDTE4*FQYBMQDOGT56KRKUCVS2O1X6EM 6RO4-VK3XB6DE26D+NR:LBW537$C/ 5OWV+A97E6V:11:3A37V4V+.92-S9I39ATQ5HEU1F$I0-65*CE0FID4:-O*+SNH4V7I7LNK8D4R9GV3O33%G8RL2NHSUFCDLV.-T:9TN8I-:V1FA++NUI7$3W27PUX5-9VJW9%UFCFU .IPZ7ZHE+*PR:FJ*Q3Y68SHB5B 1E3Y3OJI%KVEZUTGV$Y4N+H6417%SWP92B51B15/8-Q14+T4660UMR1J0ZD1P4*IJ70E+II B27NUKQI%MKP:I-RU9LO98PM6E+9VEPMKLVSAT-+P/0W:JRC 641K:QQDT4JFNYRR1MFUO54CP6:A8R7.RJR83X0P*SCT*IX.6O8T7HUL.6XOBKDW BTM32NRI3GF3WF:UMDM77%O$T5ZPO155HH6%4J7D25D3KXR-YJL1TS6L9GH%W78ZL:8OZSNX%A4TH0VND/2T1K9DW7A5X7R2NA3XME/8*/7 7LY$FCNE/1U*9RPMH1OTP%76/QDXBW2LXWLLVV60WD-HF+R-ZN:EJORBC7L",
    "OSCAR-MH:1:6/6/BCC73942:3.V5+5M159/C773S8S:OTG/KU0PO$8:YC$VVS5QB.SXA9GFV6FS6NMY.FE FV04*18V4W98VDH5B7HOAW2/1FEB33",
  ];
  const decodedHandoff = decodeHandoffQrFrames(goldenHandoffQrFrames);
  assert.equal(decodedHandoff.msgId, "BCC73942");
  assert.equal(decodedHandoff.frameCount, 6);
  const verifiedHandoff = verifyHandoffEnvelopeEd25519(
    decodedHandoff.envelope,
    "rGgU1yYe8_KwhQN_DSdNTJkW8hugTubgFUyDx-B0wy8",
  );
  assert.equal(verifiedHandoff.valid, true);
  assert.equal(verifiedHandoff.payload?.handoffId, "mh-20261204T120000Z-1c97f37c");

  const goldenReceiptQrFrames = [
    "OSCAR-SR:1:1/2/AF12C388:NCF/-KA3E.VRJ52T9OJ.IP53XJK.LBRGJAY5QOI-B1M 99AAEI7Y3PKJCD1NJ76.6F*E7BGJVOP4JBEV8TPVSXMGQV:-F ZLCFKAA8SAD1E7X-ASQE9NOU%KKJD3DGJMNG758TGDKAS24ZZ3BCQD$K1T3SB7R*OLLQ$329A3SPG.$G98SPKBOTGJ62W$L 86:-54.LX*1CFFJLCZNSCRQY.RBIT$CRNE2RIVO6LSNU-VBPVH.I9%8V7Q35*PYERQLT3ZKEPF*%H:K4XVK8GGIWISPI5UV8IV-.F+UI+.AYZOWUA4KE%JGDMK9/18VAUS21HDZAQM6G:.SEK8G+TVA58.6G+5M04V96WSQZGH6COQGP/OKP9U:+1$YG683.1C1RHTC5WEHU1B.T9:S0.LJ6VD5ATHUPC 75MKACTHQOT20Y$15SSSC5U%21 N.QED16Z/NX26NT9DOOIXD1JN$-OPL5W 88W9HT4QUS68J0:Q-SNPOAAXQG7M6GO .S$G57LAMEPTQ8XPNMUFA KWQFREGCSDQY9YYMEY2PI54%0I615C0TAH47RI7LFDD7E1WUBRLC$VI$33VRRS SGO9MU6Z162:6- 90FTKCP8SE4BC1ADAX0::FOAB35SDOL4TOLJ3Q75DRHNJF5DWZ L.V3 5HS1OCL7E+UO:3P6S5Z6$-IMQUV FTOR176WLQLGPWKP*IID+UHIC*.00Z9POJDX2%R9MQV-BDYXC1KENZKUUFE KXW5A/Q5JQ:IJRDOP950-R9 OJ7C86SIZ6RSD%GT$KT5UUAFM:R4/M9FQ9LF6PZF57HIW9GDBYZL.RHQ-I%P4%YS11T46GDZEHA29E6MFF0%74FD963%GVA KB C%VDD2J82TBAHH3HY*K5XPTYF",
    "OSCAR-SR:1:2/2/AF12C388:FH80%U :RAZ8%K5VD1ZXCFKFKNGW%KS$K49NUAGWHP%G94F3:OUULRBP1497 YUH:VFUKXADXTOX6HZ4WULQF1OB048:3/60C1Q95",
  ];
  const decodedReceipt = decodeServiceReceiptQrFrames(goldenReceiptQrFrames);
  assert.equal(decodedReceipt.msgId, "AF12C388");
  assert.equal(decodedReceipt.frameCount, 2);
  assert.equal(decodedReceipt.receipt.schema, SERVICE_RECEIPT_SCHEMA);
  assert.equal(decodedReceipt.receipt.receiptId, "nmt-rcpt-20261204-example-001");
  assert.equal((decodedReceipt.receipt.entries as unknown[]).length, 3);
});

function healthyDiurnalProfileFixture(): LaneViewDiurnalProfileObservation {
  return {
    present: true,
    summaryBadgeVisible: true,
    summaryBadgeText: "Normal daily pattern: ±3.1% variation (within ±10% band)",
    profileChartVisible: true,
    timezoneToggleVisible: true,
    defaultLocalPressed: true,
    defaultUtcPressed: false,
    afterUtcClickUtcPressed: true,
    afterUtcClickLocalPressed: false,
    afterLocalClickLocalPressed: true,
    afterLocalClickUtcPressed: false,
    advancedMatrixVisible: true,
    advancedMatrixInitiallyOpen: false,
    advancedMatrixOpenAfterClick: true,
    advancedMatrixOpenAfterSecondClick: false,
  };
}

function nominalLaneViewIsa101Fixture(): LaneViewIsa101HmiObservation {
  return {
    sectionVisible: true,
    eventsTop: 480,
    healthSectionTop: 1340,
    checkEngineBannerVisible: false,
    checkEngineBannerTop: null,
    toggleVisible: true,
    initialExpanded: false,
    expandedAfterToggle: true,
    nominalSummaryVisible: true,
    diurnal: healthyDiurnalProfileFixture(),
    newPageErrors: 0,
  };
}

test("assessLaneViewIsa101Hmi passes nominal collapsed -> expanded -> Local/UTC toggle -> <details> open/close and no-rollup nominal lanes", () => {
  const nominalPass = assessLaneViewIsa101Hmi(nominalLaneViewIsa101Fixture());
  assert.equal(nominalPass.passed, true, `unexpected failures: ${nominalPass.failures.join("; ")}`);
  assert.equal(nominalPass.mode, "nominal");
  assert.equal(nominalPass.layoutOrderOk, true);
  assert.equal(nominalPass.checkEngineOrCollapsedOk, true);
  assert.equal(nominalPass.diurnalChecked, true);
  assert.equal(nominalPass.diurnalOk, true);
  assert.equal(nominalPass.zeroPageErrors, true);
  assert.deepEqual(nominalPass.failures, []);

  // Nominal lane on fresh host with no diurnal rollup data yet passes cleanly
  const noDiurnalPass = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {present: false},
  });
  assert.equal(noDiurnalPass.passed, true, `unexpected failures: ${noDiurnalPass.failures.join("; ")}`);
  assert.equal(noDiurnalPass.diurnalChecked, false);
  assert.equal(noDiurnalPass.diurnalOk, true);
});

test("assessLaneViewIsa101Hmi passes degraded Check Engine banner above Events and catches degraded layout/auto-expand regressions", () => {
  const degradedObs: LaneViewIsa101HmiObservation = {
    sectionVisible: true,
    eventsTop: 520,
    healthSectionTop: 1380,
    checkEngineBannerVisible: true,
    checkEngineBannerTop: 430,
    toggleVisible: true,
    initialExpanded: true,
    expandedAfterToggle: true,
    nominalSummaryVisible: false,
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      summaryBadgeText: "Daily peak: +31.2% around 10:00 AM (EST)",
    },
    newPageErrors: 0,
  };
  const degradedPass = assessLaneViewIsa101Hmi(degradedObs);
  assert.equal(degradedPass.passed, true, `unexpected failures: ${degradedPass.failures.join("; ")}`);
  assert.equal(degradedPass.mode, "degraded");
  assert.equal(degradedPass.layoutOrderOk, true);
  assert.equal(degradedPass.checkEngineOrCollapsedOk, true);
  assert.equal(degradedPass.diurnalOk, true);

  // Degraded Check Engine banner sitting below Events table fails layout hierarchy
  const badBannerOrder = assessLaneViewIsa101Hmi({
    ...degradedObs,
    checkEngineBannerTop: 600,
    eventsTop: 520,
  });
  assert.equal(badBannerOrder.passed, false);
  assert.equal(badBannerOrder.layoutOrderOk, false);
  assert.ok(badBannerOrder.failures.some((f) => f.includes("lane-check-engine-banner")));

  // Degraded lane that failed to auto-expand fails Check Engine contract
  const badDegradedCollapsed = assessLaneViewIsa101Hmi({
    ...degradedObs,
    initialExpanded: false,
  });
  assert.equal(badDegradedCollapsed.passed, false);
  assert.equal(badDegradedCollapsed.checkEngineOrCollapsedOk, false);
  assert.ok(badDegradedCollapsed.failures.some((f) => f.includes('aria-expanded="true"')));
});

test("assessLaneViewIsa101Hmi catches layout order regression when health section sits above Events and nominal collapse regressions", () => {
  // Layout order regression: health section rendered above Events table
  const badOrder = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    eventsTop: 940,
    healthSectionTop: 420,
  });
  assert.equal(badOrder.passed, false);
  assert.equal(badOrder.layoutOrderOk, false);
  assert.ok(badOrder.failures.some((f) => f.includes("ISA-101 layout regression")));

  // Equal top also fails strict above check
  const equalTop = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    eventsTop: 480,
    healthSectionTop: 480,
  });
  assert.equal(equalTop.passed, false);
  assert.equal(equalTop.layoutOrderOk, false);

  // Nominal lane unexpectedly expanded by default fails
  const nominalExpandedByDefault = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    initialExpanded: true,
    expandedAfterToggle: true,
  });
  assert.equal(nominalExpandedByDefault.passed, false);
  assert.equal(nominalExpandedByDefault.checkEngineOrCollapsedOk, false);
  assert.ok(nominalExpandedByDefault.failures.some((f) => f.includes('aria-expanded="false"')));

  // Nominal lane toggle click fails to expand
  const toggleStuckClosed = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    initialExpanded: false,
    expandedAfterToggle: false,
  });
  assert.equal(toggleStuckClosed.passed, false);
  assert.equal(toggleStuckClosed.checkEngineOrCollapsedOk, false);
  assert.ok(toggleStuckClosed.failures.some((f) => f.includes("did not expand")));
});

test("assessLaneViewIsa101Hmi catches <details> open-by-default, diurnal Local/UTC toggle, missing chart/badge, and JS error failures", () => {
  // <details> unexpectedly open by default
  const detailsOpenByDefault = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      advancedMatrixInitiallyOpen: true,
    },
  });
  assert.equal(detailsOpenByDefault.passed, false);
  assert.equal(detailsOpenByDefault.diurnalOk, false);
  assert.ok(detailsOpenByDefault.failures.some((f) => f.includes("[open] absent")));

  // <details> fails to open on click or fails to close on second click
  const detailsWontOpen = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      advancedMatrixInitiallyOpen: false,
      advancedMatrixOpenAfterClick: false,
    },
  });
  assert.equal(detailsWontOpen.passed, false);
  assert.equal(detailsWontOpen.diurnalOk, false);
  assert.ok(detailsWontOpen.failures.some((f) => f.includes("did not open")));

  const detailsWontClose = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      advancedMatrixInitiallyOpen: false,
      advancedMatrixOpenAfterClick: true,
      advancedMatrixOpenAfterSecondClick: true,
    },
  });
  assert.equal(detailsWontClose.passed, false);
  assert.equal(detailsWontClose.diurnalOk, false);
  assert.ok(detailsWontClose.failures.some((f) => f.includes("did not close")));

  // Timezone toggle regressions (defaults to UTC, fails to switch to UTC, or fails to switch back to Local)
  const badDefaultTz = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      defaultLocalPressed: false,
      defaultUtcPressed: true,
    },
  });
  assert.equal(badDefaultTz.passed, false);
  assert.equal(badDefaultTz.diurnalOk, false);
  assert.ok(badDefaultTz.failures.some((f) => f.includes("default to Local")));

  const badUtcSwitch = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      afterUtcClickUtcPressed: false,
      afterUtcClickLocalPressed: true,
    },
  });
  assert.equal(badUtcSwitch.passed, false);
  assert.ok(badUtcSwitch.failures.some((f) => f.includes("toggle cleanly to UTC")));

  const badLocalReturn = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      afterLocalClickLocalPressed: false,
      afterLocalClickUtcPressed: true,
    },
  });
  assert.equal(badLocalReturn.passed, false);
  assert.ok(badLocalReturn.failures.some((f) => f.includes("back to Local")));

  // Missing badge/chart & non-zero viewer-page JS errors
  const missingElementsAndJsErr = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    diurnal: {
      ...healthyDiurnalProfileFixture(),
      summaryBadgeVisible: false,
      profileChartVisible: false,
    },
    newPageErrors: 2,
  });
  assert.equal(missingElementsAndJsErr.passed, false);
  assert.equal(missingElementsAndJsErr.diurnalOk, false);
  assert.equal(missingElementsAndJsErr.zeroPageErrors, false);
  assert.ok(missingElementsAndJsErr.failures.some((f) => f.includes("diurnal-summary-badge")));
  assert.ok(missingElementsAndJsErr.failures.some((f) => f.includes("diurnal-profile-chart")));
  assert.ok(missingElementsAndJsErr.failures.some((f) => f.includes("2 new viewer-page")));
});

test("assessGlobalActiveAlarmBanner validates dual Watch Live + Alarm Queue buttons and degrades non-blockingly when auto-cleared", () => {
  assert.equal(isRelativeLaneViewHref("/lane-view?name=Lane50"), true);
  assert.equal(isRelativeLaneViewHref("/lane-view/?view=east-gate&name=Lane50"), true);
  assert.equal(isRelativeLaneViewHref("https://evil.example/lane-view?name=Lane50"), false);
  assert.equal(isRelativeLaneViewHref("//evil.example/lane-view"), false);

  assert.equal(isDashboardQueueHref("/"), true);
  assert.equal(isDashboardQueueHref("/?view=north-gate"), true);
  assert.equal(isDashboardQueueHref("/lane-view?name=Lane50"), false);
  assert.equal(isDashboardQueueHref("https://evil.example/"), false);

  // Banner captured with both Watch Live and Alarm Queue actions visible
  const capturedPass = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: true,
    openLaneHref: "/lane-view?view=north-gate&name=Lane50",
    openQueueBtnVisible: true,
    openQueueHref: "/?view=north-gate",
    newPageErrors: 0,
  });
  assert.equal(capturedPass.passed, true);
  assert.equal(capturedPass.bannerCaptured, true);
  assert.equal(capturedPass.openLaneOk, true);
  assert.equal(capturedPass.openQueueOk, true);

  // Brief live alarm auto-cleared before DOM capture -> non-blocking pass
  const autoClearedPass = assessGlobalActiveAlarmBanner({
    bannerVisible: false,
    openLaneBtnVisible: false,
    openLaneHref: null,
    openQueueBtnVisible: false,
    openQueueHref: null,
    newPageErrors: 0,
  });
  assert.equal(autoClearedPass.passed, true);
  assert.equal(autoClearedPass.bannerCaptured, false);

  // Banner captured but Alarm Queue button missing (pre-4.1.2 regression) -> fail
  const missingQueueBtn = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: true,
    openLaneHref: "/lane-view?name=Lane50",
    openQueueBtnVisible: false,
    openQueueHref: null,
    newPageErrors: 0,
  });
  assert.equal(missingQueueBtn.passed, false);
  assert.equal(missingQueueBtn.openLaneOk, true);
  assert.equal(missingQueueBtn.openQueueOk, false);
  assert.ok(missingQueueBtn.failures.some((f) => f.includes("global-alarm-open-queue-btn")));

  // Banner captured with invalid external hrefs or missing Watch Live button -> fail
  const badHrefAndLane = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: false,
    openLaneHref: null,
    openQueueBtnVisible: true,
    openQueueHref: "https://evil.example/",
    newPageErrors: 1,
  });
  assert.equal(badHrefAndLane.passed, false);
  assert.equal(badHrefAndLane.openLaneOk, false);
  assert.equal(badHrefAndLane.openQueueOk, false);
  assert.ok(badHrefAndLane.failures.some((f) => f.includes("global-alarm-open-lane-btn")));
  assert.ok(badHrefAndLane.failures.some((f) => f.includes("href invalid")));
  assert.ok(badHrefAndLane.failures.some((f) => f.includes("1 new viewer-page")));
});

function validSeasonalAnalysisFixture(months = 14) {
  const monthlySeries = [];
  for (let idx = 0; idx < months; idx++) {
    const year = 2025 + Math.floor(idx / 12);
    const monthOfYear = (idx % 12) + 1;
    const month = `${year}-${String(monthOfYear).padStart(2, "0")}`;
    monthlySeries.push({
      month,
      year,
      monthOfYear,
      cleanHours: 640,
      gammaBgMedian: 120.5,
      quietGammaBgMedian: 118.2,
      peakGammaBgMedian: 124.8,
      peakToQuietDeltaPct: 5.58,
      sitePeerGammaMedian: 119.0,
      gammaFanoMedian: 1.09,
      quietGammaFanoMedian: 1.05,
      peakGammaFanoMedian: idx >= 12 ? 1.92 : 1.06,
      neutronBgMedian: 1.62,
      neutronFanoMedian: 1.04,
    });
  }
  const yoyMonthComparisons = months >= 13
    ? [
      {
        monthOfYear: 1,
        latestMonth: "2026-01",
        priorMonth: "2025-01",
        latestQuietGamma: 118.5,
        priorQuietGamma: 118.0,
        yoyBaselineDriftPct: 0.42,
        peerNormalizedDriftPct: 0.21,
        latestPeakFano: 1.92,
        priorPeakFano: 1.06,
        yoyPeakFanoDelta: 0.86,
        latestPeakToQuietDeltaPct: 5.58,
        priorPeakToQuietDeltaPct: 4.12,
      },
      {
        monthOfYear: 2,
        latestMonth: "2026-02",
        priorMonth: "2025-02",
        latestQuietGamma: 119.1,
        priorQuietGamma: 118.4,
        yoyBaselineDriftPct: 0.59,
        peerNormalizedDriftPct: 0.31,
        latestPeakFano: 1.91,
        priorPeakFano: 1.05,
        yoyPeakFanoDelta: 0.86,
        latestPeakToQuietDeltaPct: 5.4,
        priorPeakToQuietDeltaPct: 4.05,
      },
    ]
    : [];
  return {
    timeZoneId: "UTC",
    quietWindowLocal: "02:00-05:00",
    peakWindowLocal: "12:00-16:00",
    monthsAvailable: months,
    yearsSpanned: months >= 13 ? 2 : 1,
    sufficientForSeasonal: months >= 9,
    sufficientForYoy: yoyMonthComparisons.length >= 1,
    peerMode: "SITE_MEDIAN" as const,
    latestAnnualAmplitudePct: 18.4,
    priorAnnualAmplitudePct: 8.2,
    yoyAmplitudeDeltaPct: 10.2,
    sitePeerAnnualAmplitudePct: 8.0,
    peerAmplitudeRatio: 2.3,
    yoyQuietBaselineDriftPct: 0.5,
    yoyPeerNormalizedDriftPct: 0.25,
    yoyPeakFanoDelta: 0.86,
    latestPeakFanoMedian: 1.92,
    priorPeakFanoMedian: 1.06,
    latestQuietFanoMedian: 1.05,
    latestPeakToQuietDeltaPct: 5.5,
    priorPeakToQuietDeltaPct: 4.1,
    yoyNeutronBaselineDriftPct: 0.3,
    matchedYoyMonthCount: yoyMonthComparisons.length,
    monthlySeries,
    yoyMonthComparisons,
  };
}

test("validateSeasonalAnalysisPayload enforces seasonalAnalysis JSON contract and YoY consistency invariants", () => {
  const validMultiYear = validateSeasonalAnalysisPayload(validSeasonalAnalysisFixture(14));
  assert.equal(validMultiYear.valid, true);
  assert.equal(validMultiYear.monthsAvailable, 14);
  assert.equal(validMultiYear.yearsSpanned, 2);
  assert.equal(validMultiYear.sufficientForYoy, true);
  assert.equal(validMultiYear.matchedYoyMonthCount, 2);
  assert.equal(validMultiYear.monthlySeriesLength, 14);
  assert.equal(validMultiYear.yoyMonthComparisonsLength, 2);

  // Nascent 1-month deployment (insufficient for seasonal/YoY) must still validate cleanly
  const validNascent = validateSeasonalAnalysisPayload(validSeasonalAnalysisFixture(1));
  assert.equal(validNascent.valid, true);
  assert.equal(validNascent.sufficientForSeasonal, false);
  assert.equal(validNascent.sufficientForYoy, false);
  assert.equal(validNascent.matchedYoyMonthCount, 0);

  // Reject missing/invalid top-level fields
  assert.equal(validateSeasonalAnalysisPayload(null).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), timeZoneId: ""}).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), quietWindowLocal: null}).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), peakWindowLocal: 12}).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), monthsAvailable: -1}).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), yearsSpanned: 1.5}).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), peerMode: "UNKNOWN"}).valid, false);
  assert.equal(validateSeasonalAnalysisPayload({...validSeasonalAnalysisFixture(14), matchedYoyMonthCount: -2}).valid, false);

  // Reject inconsistent sufficientForYoy invariants
  assert.equal(
    validateSeasonalAnalysisPayload({
      ...validSeasonalAnalysisFixture(14),
      monthsAvailable: 11,
      sufficientForYoy: true,
    }).valid,
    false,
  );
  assert.equal(
    validateSeasonalAnalysisPayload({
      ...validSeasonalAnalysisFixture(14),
      matchedYoyMonthCount: 0,
      sufficientForYoy: true,
    }).valid,
    false,
  );
  assert.equal(
    validateSeasonalAnalysisPayload({
      ...validSeasonalAnalysisFixture(14),
      yoyMonthComparisons: [],
      sufficientForYoy: true,
    }).valid,
    false,
  );

  // Reject malformed monthlySeries & yoyMonthComparisons entries
  const badMonthSeries = validSeasonalAnalysisFixture(14);
  badMonthSeries.monthlySeries[0] = {...badMonthSeries.monthlySeries[0]!, month: "2025-13"};
  assert.equal(validateSeasonalAnalysisPayload(badMonthSeries).valid, false);

  const mismatchedMonthSeries = validSeasonalAnalysisFixture(14);
  mismatchedMonthSeries.monthlySeries[0] = {...mismatchedMonthSeries.monthlySeries[0]!, monthOfYear: 2};
  assert.equal(validateSeasonalAnalysisPayload(mismatchedMonthSeries).valid, false);

  const negCleanHours = validSeasonalAnalysisFixture(14);
  negCleanHours.monthlySeries[0] = {...negCleanHours.monthlySeries[0]!, cleanHours: -5};
  assert.equal(validateSeasonalAnalysisPayload(negCleanHours).valid, false);

  const badYoyRange = validSeasonalAnalysisFixture(14);
  badYoyRange.yoyMonthComparisons[0] = {...badYoyRange.yoyMonthComparisons[0]!, monthOfYear: 13};
  assert.equal(validateSeasonalAnalysisPayload(badYoyRange).valid, false);

  const reversedYoy = validSeasonalAnalysisFixture(14);
  reversedYoy.yoyMonthComparisons[0] = {
    ...reversedYoy.yoyMonthComparisons[0]!,
    latestMonth: "2025-01",
    priorMonth: "2026-01",
  };
  assert.equal(validateSeasonalAnalysisPayload(reversedYoy).valid, false);

  // Wired into validateLaneTrendsPayload: optional when undefined, strict when present
  const baseLaneTrends = {
    schemaVersion: 1,
    laneUid: "urn:osh:system:lane:lane-28",
    laneLabel: "Lane28",
    days: 30,
    peerMode: "SITE_MEDIAN",
    laneSeries: [],
    sitePeerRibbon: [],
    faultBarcodeTicks: [],
    serviceAnnotations: [],
    indicators: [],
  };
  assert.equal(validateLaneTrendsPayload(baseLaneTrends, "Lane28").valid, true);
  assert.equal(
    validateLaneTrendsPayload({...baseLaneTrends, seasonalAnalysis: validSeasonalAnalysisFixture(14)}, "Lane28").valid,
    true,
  );
  assert.equal(
    validateLaneTrendsPayload(
      {
        ...baseLaneTrends,
        seasonalAnalysis: {...validSeasonalAnalysisFixture(14), monthsAvailable: 6, sufficientForYoy: true},
      },
      "Lane28",
    ).valid,
    false,
  );
});

test("validateSeasonalRuleInCatalog checks oscar.builtin.gamma.seasonal-and-yoy DTC and all 6 required parameters", () => {
  const fullSeasonalRule = {
    ruleId: SEASONAL_ASSESSMENT_RULE_ID,
    version: "1.0.0",
    displayName: "Gamma Seasonal & Year-over-Year Stability",
    targetDtc: SEASONAL_ASSESSMENT_RULE_DTC,
    priority: 120,
    builtIn: true,
    enabled: true,
    supportedFamilies: ["*"],
    parameters: REQUIRED_SEASONAL_RULE_PARAMETERS.map((name) => ({
      name,
      type: name === "minMonthsForSeasonal" ? "INTEGER" : "DOUBLE",
      defaultValue: 1,
      effectiveValue: 1,
    })),
  };

  // Pre-v4.1.3 deployment where rule is absent -> gracefully valid with present=false
  const absentResult = validateSeasonalRuleInCatalog({generatedAt: "2026-12-04T00:00:00Z", rules: []});
  assert.equal(absentResult.valid, true);
  assert.equal(absentResult.present, false);
  assert.equal(
    validateSeasonalRuleInCatalog({generatedAt: "2026-12-04T00:00:00Z", rules: []}, {requirePresent: true}).valid,
    false,
  );

  // Full v4.1.3+ seasonal rule passes strictly
  const validResult = validateSeasonalRuleInCatalog({
    generatedAt: "2026-12-04T00:00:00Z",
    rules: [fullSeasonalRule],
  });
  assert.equal(validResult.valid, true);
  assert.equal(validResult.present, true);
  assert.equal(validResult.targetDtc, "DIAG-GAMMA-SEASONAL");
  assert.deepEqual(validResult.missingParameters, []);
  assert.equal(validResult.declaredParameters.length, 6);

  // Wrong targetDtc fails
  const wrongDtc = validateSeasonalRuleInCatalog({
    generatedAt: "2026-12-04T00:00:00Z",
    rules: [{...fullSeasonalRule, targetDtc: "DIAG-GAMMA-DRIFT"}],
  });
  assert.equal(wrongDtc.valid, false);
  assert.equal(wrongDtc.present, true);

  // Missing parameter fails and names the missing parameter
  const missingParam = validateSeasonalRuleInCatalog({
    generatedAt: "2026-12-04T00:00:00Z",
    rules: [
      {
        ...fullSeasonalRule,
        parameters: fullSeasonalRule.parameters.filter((p) => p.name !== "yoyFanoAbsoluteFloor"),
      },
    ],
  });
  assert.equal(missingParam.valid, false);
  assert.deepEqual(missingParam.missingParameters, ["yoyFanoAbsoluteFloor"]);
});

test("assessLaneViewIsa101Hmi verifies seasonal-yoy-analysis-card visibility when seasonalAnalysis is present", () => {
  const passWithSeasonal = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    seasonalAnalysisExpected: true,
    seasonalCardVisible: true,
  });
  assert.equal(passWithSeasonal.passed, true);
  assert.equal(passWithSeasonal.seasonalCardChecked, true);
  assert.equal(passWithSeasonal.seasonalCardOk, true);
  assert.match(passWithSeasonal.summary, /seasonalCard=true/);

  const failMissingSeasonal = assessLaneViewIsa101Hmi({
    ...nominalLaneViewIsa101Fixture(),
    seasonalAnalysisExpected: true,
    seasonalCardVisible: false,
  });
  assert.equal(failMissingSeasonal.passed, false);
  assert.equal(failMissingSeasonal.seasonalCardChecked, true);
  assert.equal(failMissingSeasonal.seasonalCardOk, false);
  assert.ok(failMissingSeasonal.failures.some((f) => f.includes("seasonal-yoy-analysis-card")));
});

test("v4.3.1 #225/#224 validateDiagnosticsLabelAndMetricIntegrity rejects raw URNs, stripped keys, and zero host rateMetric", () => {
  const clean = validateDiagnosticsLabelAndMetricIntegrity({
    indicators: [
      {
        indicatorId: "ind-1",
        dtcCode: "DIAG-HOST-STORAGE-THERMAL",
        state: "ACTIVE",
        targetLabel: "OSCAR Host Server",
        currentRateMetric: 85.9,
        metrics: {nvmeIssue: false, nvmeWearPct: 0.0, staleBackup: true, backupAgeHours: 85.9},
      },
      {
        indicatorId: "ind-2",
        dtcCode: "DIAG-GAMMA-DRIFT",
        state: "ACTIVE",
        targetLabel: "Lane09",
        currentRateMetric: 12.4,
        metrics: {shiftPct: 12.4},
      },
    ],
    fleetMatrix: {
      rows: [
        {targetUid: "urn:osh:system:lane:lane-09", label: "Lane09"},
        {targetUid: "host:server", label: "OSCAR Host Server"},
      ],
    },
    mobileUnits: [{deviceUid: "urn:osh:sensor:rs350:mobile-backpack-01", label: "mobile-backpack-01"}],
  });
  assert.equal(clean.valid, true);

  const dirty = validateDiagnosticsLabelAndMetricIntegrity({
    indicators: [
      {
        indicatorId: "ind-bad-host",
        dtcCode: "DIAG-HOST-STORAGE-THERMAL",
        state: "ACTIVE",
        targetLabel: "OSCAR Host Server",
        currentRateMetric: 0.0,
        metrics: {smartWear: false, nvmeIssue: false, staleBackup: true},
      },
      {
        indicatorId: "ind-bad-urn",
        dtcCode: "DIAG-GAMMA-DRIFT",
        state: "ACTIVE",
        targetLabel: "urn:osh:system:lane:lane-09",
        currentRateMetric: 9.8,
        metrics: {shiftPct: 9.8},
      },
    ],
    fleetMatrix: {
      rows: [{targetUid: "urn:osh:system:lane:lane-44", label: "urn:osh:system:lane:lane-44"}],
    },
    mobileUnits: [{deviceUid: "urn:osh:sensor:rs350:mobile-backpack-01", label: "urn:osh:sensor:rs350:mobile-backpack-01"}],
  });
  assert.equal(dirty.valid, false);
  assert.equal(dirty.violations.length, 5);
});

test("v4.3.1 #224 assessRenderedDiagnosticsTelemetryFidelity catches false SMART NVMe 0.0% and NIC 0-errors copy", () => {
  const payload = {
    indicators: [
      {
        indicatorId: "host-1",
        dtcCode: "DIAG-HOST-STORAGE-THERMAL",
        metrics: {nvmeIssue: false, nvmeWearPct: 0.0, staleBackup: true, backupAgeHours: 85.9},
      },
      {
        indicatorId: "net-1",
        dtcCode: "DIAG-NET-CORRELATED-DROP",
        metrics: {nicIssue: true, nicSpeedMbps: 1000, nicErrors24h: 0, nicDropped24h: 60000},
      },
    ],
  };

  const good = assessRenderedDiagnosticsTelemetryFidelity(payload, [
    {testId: "dtc-card-host-1", headlineText: "Host Storage", visibleText: "last verified backup is 85.9h old (>48h)."},
    {testId: "dtc-card-net-1", headlineText: "Network", visibleText: "host NIC issue (60,000 RX packet drops in 24h)."},
  ]);
  assert.equal(good.passed, true);

  const bad = assessRenderedDiagnosticsTelemetryFidelity(payload, [
    {testId: "dtc-card-host-1", headlineText: "Host Storage", visibleText: "SMART health warning: NVMe wear 0.0%, spare —%, 0 media errors; last verified backup is 85.9h old."},
    {testId: "dtc-card-net-1", headlineText: "Network", visibleText: "Shared network infrastructure anomaly: host NIC link 1000 Mbps with 0 errors in 24h."},
  ]);
  assert.equal(bad.passed, false);
  assert.equal(bad.violations.length, 2);
});

test("v4.3.1 #223 assessMobileLanguageSelectorObservation enforces 360px visibility, >=44px touch target, 0 overflow, and RTL switching", () => {
  const pass = assessMobileLanguageSelectorObservation({
    viewportWidth: 360,
    selectorVisible: true,
    selectorRect: {left: 196, right: 256, width: 60, height: 44},
    appBarScrollWidth: 360,
    appBarClientWidth: 360,
    menuOptionCount: 11,
    rtlDirAfterArabic: "rtl",
    rtlAppBarScrollWidth: 360,
    rtlAppBarClientWidth: 360,
    ltrDirAfterRestore: "ltr",
  });
  assert.equal(pass.passed, true);

  const fail = assessMobileLanguageSelectorObservation({
    viewportWidth: 360,
    selectorVisible: true,
    selectorRect: {left: 340, right: 476, width: 32, height: 32},
    appBarScrollWidth: 623,
    appBarClientWidth: 360,
    menuOptionCount: 4,
    rtlDirAfterArabic: "ltr",
    rtlAppBarScrollWidth: 500,
    rtlAppBarClientWidth: 360,
    ltrDirAfterRestore: "rtl",
  });
  assert.equal(fail.passed, false);
  assert.equal(fail.failures.length, 7);
});
