import assert from "node:assert/strict";
import test from "node:test";
import {
  assessIndicatorLifecycleTransitions,
  assessInteractiveUiNetworkForDuckDbSafety,
  assessSubsystemDiagnosticsRbac,
  assessZeroInteractiveDuckDbOpens,
  buildAdversarialPrivacyAnnotation,
  countDuckDbOpenLogLines,
  DIAGNOSTIC_DTC_CODES,
  DIAGNOSTICS_ENDPOINTS,
  expectedBackfillUiTestId,
  extractAcknowledgedIndicator,
  extractBackfillStatus,
  extractDuckDbOpenCounter,
  extractExceptionStripCounts,
  findIndicatorById,
  hasNoStoreCacheControl,
  HEALTH_PAGE_TABS,
  isHealthIssuesDeepLink,
  pickActiveIndicatorForLifecycleTest,
  pickSafeBackfillControlSequence,
  REQUIRED_DIAGNOSTIC_ADVISOR_IDS,
  SYNTHETIC_PRIVACY_SENTINELS,
  VALID_BACKFILL_STATES,
  validateAdvisorsPayload,
  validateAssessmentRulesPayload,
  validateBackfillStatus,
  validateFleetExportPreviewPayload,
  validateHostTrendsPayload,
  validateLaneTrendsPayload,
  validateNationalSummaryPayload,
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
