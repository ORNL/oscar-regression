import assert from "node:assert/strict";
import test from "node:test";
import {
  assessBulkAcknowledgeRoundTrip,
  assessDiagnosticsGreekLocalizationUi,
  assessDiskCapacityForecastGuard,
  assessIndicatorLifecycleTransitions,
  assessInteractiveUiNetworkForDuckDbSafety,
  assessMaintenancePopoverRouting,
  assessSubsystemDiagnosticsRbac,
  assessZeroInteractiveDuckDbOpens,
  buildAdversarialPrivacyAnnotation,
  computeHostTelemetrySpanHours,
  countDuckDbOpenLogLines,
  DIAGNOSTIC_DTC_CODES,
  DIAGNOSTICS_ENDPOINTS,
  expectedBackfillUiTestId,
  extractAcknowledgedIndicator,
  extractBackfillStatus,
  extractDuckDbOpenCounter,
  extractExceptionStripCounts,
  findIndicatorById,
  findUntranslatedAckEnumLiterals,
  hasNoStoreCacheControl,
  HEALTH_PAGE_TABS,
  isAllowedNonLaneHealthHref,
  isBareDtcCodeText,
  isHealthIssuesDeepLink,
  isLaneViewHref,
  isNonLaneDiagnosticTarget,
  pickActiveIndicatorForLifecycleTest,
  pickActiveIndicatorsForBulkTest,
  pickSafeBackfillControlSequence,
  REQUIRED_DIAGNOSTIC_ADVISOR_IDS,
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
  validateSubsystemsPayload,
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

test("subsystem diagnostics catalog includes all 19 DTC codes, backfill endpoint, and all 6 modular advisors", () => {
  assert.equal(DIAGNOSTIC_DTC_CODES.length, 19);
  assert.ok(DIAGNOSTIC_DTC_CODES.includes("DIAG-CONFIG-OR-REBOOT"));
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
