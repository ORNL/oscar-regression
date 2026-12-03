import assert from "node:assert/strict";
import test from "node:test";
import {
  assessInteractiveUiNetworkForDuckDbSafety,
  assessSubsystemDiagnosticsRbac,
  assessZeroInteractiveDuckDbOpens,
  buildAdversarialPrivacyAnnotation,
  countDuckDbOpenLogLines,
  DIAGNOSTIC_DTC_CODES,
  extractDuckDbOpenCounter,
  hasNoStoreCacheControl,
  REQUIRED_DIAGNOSTIC_ADVISOR_IDS,
  SYNTHETIC_PRIVACY_SENTINELS,
  validateAdvisorsPayload,
  validateFleetExportPreviewPayload,
  validateHostTrendsPayload,
  validateLaneTrendsPayload,
  validateNationalSummaryPayload,
  validateSubsystemsPayload,
} from "../src/subsystem-diagnostics.js";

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

test("subsystem diagnostics catalog includes all 18 DTC codes and all 6 modular advisors", () => {
  assert.equal(DIAGNOSTIC_DTC_CODES.length, 18);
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

test("validateSubsystemsPayload enforces v4.1.0 schemaVersion 1 and evidence-first indicator fields", () => {
  const valid = validSubsystemsFixture();
  assert.deepEqual(validateSubsystemsPayload(valid), {valid: true});

  assert.equal(validateSubsystemsPayload({...valid, schemaVersion: 2}).valid, false);
  assert.equal(validateSubsystemsPayload({...valid, generatedAt: "not-a-date"}).valid, false);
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

test("assessSubsystemDiagnosticsRbac enforces unauth/viewer/operator/admin authorization matrix", () => {
  assert.equal(
    assessSubsystemDiagnosticsRbac({
      unauthGetSubsystemsStatus: 401,
      unauthPostAnnotationStatus: 401,
      unauthPostFleetExportStatus: 401,
      adminPostAnnotationStatus: 200,
      adminPostFleetExportStatus: 200,
      viewerChecksExecuted: true,
      viewerGetSubsystemsStatus: 200,
      viewerPostAnnotationStatus: 403,
      viewerPostFleetExportStatus: 403,
      operatorChecksExecuted: true,
      operatorPostAnnotationStatus: 200,
      operatorPostFleetExportStatus: 403,
    }).passed,
    true,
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
