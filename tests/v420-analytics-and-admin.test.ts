import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {
  assessFleetBenchmarkContract,
  assessHostAdminContract,
  assessOperationalAnalyticsContract,
  assessOperationalAnalyticsReports,
  assessPostMaintenanceVerificationContract,
  assessVisualRuleEditorUi,
  buildAdversarialLeakingFleetExport,
  HOST_ADMIN_ALLOWED_ACTIONS,
  HOST_ADMIN_FORBIDDEN_ACTIONS,
  HOST_ADMIN_SECTION_TESTIDS,
  HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES,
  HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES,
  isV420Release,
  POST_MAINTENANCE_VERIFICATION_STATUSES,
  V420_REPORT_FORMATS,
  validateFleetBenchmarkAggregatePayload,
  validateHostAdminStatusPayload,
  validateHostAdminTaskResultPayload,
  validateNationalSummaryV420Payload,
  validateOperationalAnalyticsPayload,
  validateOperationalAnalyticsReportArtifact,
  validatePostMaintenanceVerificationItem,
  validateServiceAnnotationVerificationsPayload,
  validateSubsystemHealthReportPostMaintenanceJson,
  validateSubsystemsAnnotationVerifications,
  type HostAdminContractObservation,
  type V420ReportFormatObservation,
} from "../src/v420-analytics-and-admin.js";

function buildValidOperationalAnalyticsPayload() {
  const zeros7x24 = () => Array.from({length: 7}, () => Array.from({length: 24}, () => 0));
  const occGrid = zeros7x24();
  occGrid[1]![14] = 42;
  const alarmGrid = zeros7x24();
  alarmGrid[1]![14] = 2;
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-05T15:00:00.000Z",
    windowStartUtc: "2016-12-05T15:00:00.000Z",
    windowEndUtc: "2026-12-05T15:00:00.000Z",
    windowDays: 3650,
    granularity: "monthly",
    monthsCovered: 120,
    laneCount: 2,
    siteSummary: {
      totalOccupancies: 12000,
      gammaAlarms: 90,
      neutronAlarms: 15,
      gammaNeutronAlarms: 5,
      totalAlarms: 110,
      alarmRatePct: 0.917,
      gammaAlarmRatePct: 0.792,
      neutronAlarmRatePct: 0.167,
      rpmUptimePct: 99.875,
      cameraUptimePct: 99.412,
      rpmDisconnects: 4,
      cameraDisconnects: 11,
      observedLaneHours: 175200,
      speedSamplesValid: 11850,
      speedArtifactsExcludedGt100: 14,
      speedMissingOrZero: 136,
      speedAbove8KphCount: 592,
      speedAbove8KphPct: 5.0,
      speedComplianceMethod: "EXACT_SAMPLE_COUNT",
      modalSpeedKph: 6,
    },
    series: [
      {
        bucketKey: "2026-11",
        bucketStartUtc: "2026-11-01T00:00:00.000Z",
        occupancies: 6000,
        gammaAlarms: 45,
        neutronAlarms: 8,
        gammaNeutronAlarms: 2,
        totalAlarms: 55,
        alarmRatePct: 0.917,
        rpmUptimePct: 99.9,
        cameraUptimePct: 99.5,
        speedAbove8KphPct: 4.8,
        modalSpeedKph: 6,
      },
      {
        bucketKey: "2026-12",
        bucketStartUtc: "2026-12-01T00:00:00.000Z",
        occupancies: 6000,
        gammaAlarms: 45,
        neutronAlarms: 7,
        gammaNeutronAlarms: 3,
        totalAlarms: 55,
        alarmRatePct: 0.917,
        rpmUptimePct: 99.85,
        cameraUptimePct: 99.324,
        speedAbove8KphPct: 5.2,
        modalSpeedKph: 6,
      },
    ],
    shiftHeatmap: {
      timezone: "UTC",
      days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"],
      occupanciesByDayHour: occGrid,
      alarmsByDayHour: alarmGrid,
      peakDay: "TUE",
      peakHour: 14,
      peakHourOccupancies: 42,
    },
    speedDistribution: [
      {speedKph: 5, sampleCount: 4100},
      {speedKph: 6, sampleCount: 6200},
      {speedKph: 9, sampleCount: 592},
      {speedKph: 100, sampleCount: 1},
    ],
    lanes: [
      {
        laneUid: "lane-01",
        laneLabel: "Lane 1",
        equipmentFamily: "RAPISCAN_RPM",
        observedHours: 87600,
        occupancies: 6200,
        gammaAlarms: 50,
        neutronAlarms: 8,
        gammaNeutronAlarms: 2,
        alarmRatePct: 0.968,
        rpmUptimePct: 99.91,
        cameraUptimePct: 99.45,
        rpmOfflineSeconds: 2800,
        cameraOfflineSeconds: 17300,
        rpmDisconnects: 2,
        cameraDisconnects: 6,
        speedSamplesValid: 6100,
        speedAbove8KphPct: 4.9,
        speedArtifactsExcludedGt100: 7,
        modalSpeedKph: 6,
      },
      {
        laneUid: "lane-02",
        laneLabel: "Lane 2",
        equipmentFamily: "RAPISCAN_RPM",
        observedHours: 87600,
        occupancies: 5800,
        gammaAlarms: 40,
        neutronAlarms: 7,
        gammaNeutronAlarms: 3,
        alarmRatePct: 0.862,
        rpmUptimePct: 99.84,
        cameraUptimePct: 99.374,
        rpmOfflineSeconds: 5000,
        cameraOfflineSeconds: 19700,
        rpmDisconnects: 2,
        cameraDisconnects: 5,
        speedSamplesValid: 5750,
        speedAbove8KphPct: 5.1,
        speedArtifactsExcludedGt100: 7,
        modalSpeedKph: 6,
      },
    ],
  };
}

function buildValidVerification(
  annotationId = "ann-001",
  status: (typeof POST_MAINTENANCE_VERIFICATION_STATUSES)[number] = "VERIFIED_IMPROVED",
) {
  const improved = status === "VERIFIED_IMPROVED";
  const escalateRecommended = status === "UNCHANGED_ESCALATE" || status === "WORSENED_ESCALATE";
  return {
    annotationId,
    status,
    preWindowHours: 168,
    postWindowHours: status === "PENDING_POST_WINDOW" ? 12 : 168,
    daysElapsedSinceService: status === "PENDING_POST_WINDOW" ? 0.5 : 8.2,
    primaryMetricKey: "gammaDiurnalSwingPct",
    primaryMetricLabel: "Gamma Diurnal Swing",
    preValue: 26.4,
    postValue: improved ? 7.1 : 26.8,
    deltaPct: improved ? -73.1 : 1.5,
    unit: "%",
    improved,
    escalateRecommended,
    summary: improved
      ? "Gamma diurnal swing dropped from 26.4% to 7.1% (-73.1%) over 168h post-service window."
      : "Post-service metric did not improve; escalate for hardware inspection.",
    metricDeltas: [
      {
        metricKey: "gammaDiurnalSwingPct",
        label: "Gamma Diurnal Swing",
        unit: "%",
        higherIsBetter: false,
        preValue: 26.4,
        postValue: improved ? 7.1 : 26.8,
        deltaAbsolute: improved ? -19.3 : 0.4,
        deltaPct: improved ? -73.1 : 1.5,
        outcome: improved ? "IMPROVED" : "UNCHANGED",
      },
    ],
  };
}

function buildValidNationalSummaryV420() {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-05T15:00:00.000Z",
    activeMaintenanceCount: 2,
    criticalMaintenanceCount: 0,
    advisoryCount: 1,
    offlineSubsystemsCount: 0,
    camerasDown: 0,
    rpmsOffline: 0,
    tampersActive: 0,
    mobileWarningsCount: 0,
    hostWarningsCount: 0,
    topDtcCodes: ["DIAG-GAMMA-DIURNAL"],
    laneCount: 50,
    observedHours30d: 36000,
    rpmUptimePct30d: 99.94,
    cameraUptimePct30d: 99.62,
    dtcRatePer1000LaneHours: 0.06,
    topDtcTrends: [
      {
        dtcCode: "DIAG-GAMMA-DIURNAL",
        activeCount: 2,
        ratePer1000Hours: 0.06,
        trendDirection: "STABLE",
      },
    ],
    equipmentFamilyCounts: {
      RAPISCAN_RPM: 50,
    },
  };
}

function buildCleanFleetExportPayload() {
  return {
    exportType: "OSCAR_VOLUNTARY_FLEET_RELIABILITY",
    schemaVersion: 1,
    generatedAt: "2026-12-05T15:00:00.000Z",
    oscarVersion: "4.2.0",
    siteProfile: {
      sitePseudonym: "site-anon-9f8e7d6c",
      laneCountBucket: "25_TO_50",
      dailyThroughputTier: "1K_TO_5K",
      climateTags: ["HUMID_COASTAL"],
    },
    portalModels: [
      {
        equipmentFamily: "RAPISCAN_RPM",
        driverModel: "RAPISCAN_SERIES_8",
        unitCount: 50,
        operatingHours: 36000,
        rpmUptimePct: 99.94,
        cameraUptimePct: 99.62,
        dtcCountsByCode: {"DIAG-GAMMA-DIURNAL": 2},
      },
    ],
    mobileModels: [],
  };
}

function buildValidFleetBenchmarkAggregate(exportsAccepted = 2) {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-05T15:00:00.000Z",
    exportsAccepted,
    privacyGatePassedAll: true,
    totalOperatingLaneHours: 72000,
    totalOperatingMobileHours: 0,
    climateBandsRepresented: ["HUMID_COASTAL"],
    byPortalModel: [
      {
        equipmentFamily: "RAPISCAN_RPM",
        driverModel: "RAPISCAN_SERIES_8",
        siteCount: exportsAccepted,
        unitCount: 100,
        operatingHours: 72000,
        totalDtcRatePer1000Hours: 0.06,
        estimatedMtbfHours: 18000,
        diurnalSwingP50Pct: 6.2,
        rpmUptimePct: 99.94,
        cameraUptimePct: 99.62,
        topDtcRatesPer1000Hours: {"DIAG-GAMMA-DIURNAL": 0.06},
      },
    ],
    byMobileModelFirmware: [],
    byClimateTag: [
      {
        climateTag: "HUMID_COASTAL",
        siteCount: exportsAccepted,
        operatingHours: 72000,
        totalDtcRatePer1000Hours: 0.06,
        rpmUptimePct: 99.94,
        cameraUptimePct: 99.62,
        topDtcRatesPer1000Hours: {"DIAG-GAMMA-DIURNAL": 0.06},
      },
    ],
    siteComparisons: Array.from({length: exportsAccepted}, (_, idx) => ({
      sitePseudonym: `site-anon-${idx + 1}`,
      laneCountBucket: "25_TO_50",
      dailyThroughputTier: "1K_TO_5K",
      climateTags: ["HUMID_COASTAL"],
      oscarVersion: "4.2.0",
      operatingHours: 36000,
      totalDtcRatePer1000Hours: 0.06,
      rpmUptimePct: 99.94,
      cameraUptimePct: 99.62,
    })),
  };
}

function buildValidHostAdminStatus(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    agentActive: true,
    hostOs: "linux",
    hostArch: "amd64",
    oscarVersion: "4.2.0",
    lastHeartbeatUtc: "2026-12-05T14:59:50Z",
    staleHeartbeat: false,
    sandboxMode: false,
    hostAdminEnabled: true,
    busy: false,
    activeRequestId: null,
    activeAction: null,
    supportedActions: [...HOST_ADMIN_ALLOWED_ACTIONS],
    recentTasks: [],
    latestByAction: {},
    ...overrides,
  };
}

function buildValidHostAdminContractObs(
  overrides: Partial<HostAdminContractObservation> = {},
): HostAdminContractObservation {
  const sectionsVisible: Record<string, boolean> = {};
  for (const id of HOST_ADMIN_SECTION_TESTIDS) {
    sectionsVisible[id] = true;
  }
  return {
    unauthStatusCode: 401,
    viewerChecksExecuted: true,
    viewerStatusCode: 403,
    viewerActionCode: 403,
    operatorChecksExecuted: true,
    operatorStatusCode: 403,
    operatorActionCode: 403,
    missingCsrfActionCode: 403,
    adminStatusCode: 200,
    adminStatusNoStore: true,
    adminStatusBody: buildValidHostAdminStatus(),
    forbiddenActionProbes: HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES.map((action) => ({
      label: action,
      status: 400,
    })),
    outOfBoundsParamProbes: HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES.map((probe) => ({
      label: probe.label,
      status: 400,
    })),
    liveAction: {
      executed: true,
      action: "host-check",
      submitStatus: 202,
      requestId: "11111111-2222-4333-8444-555555555555",
      resultStatus: 200,
      resultBody: {
        schemaVersion: 1,
        requestId: "11111111-2222-4333-8444-555555555555",
        action: "host-check",
        state: "SUCCEEDED",
        exitCode: 0,
        redactedOutput: "[PASS] Docker daemon reachable\n[PASS] /dev/shm >= 256MB\n",
      },
    },
    ui: {
      consoleVisible: true,
      sectionsVisible,
      rootCaDownloadLinkPresent: true,
      liveShutdownButtonCount: 0,
      newPageErrors: 0,
      newConsoleErrors: 0,
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Version gating (>= 4.2.0 skips cleanly on <= 4.1.x)
// ---------------------------------------------------------------------------
test("isV420Release strictly gates at >= 4.2.0 and skips 4.1.3 and older releases", () => {
  assert.equal(isV420Release("3.11.14"), false);
  assert.equal(isV420Release("3.12.0"), false);
  assert.equal(isV420Release("4.0.0"), false);
  assert.equal(isV420Release("4.1.0"), false);
  assert.equal(isV420Release("4.1.3"), false);
  assert.equal(isV420Release("4.1.9"), false);

  assert.equal(isV420Release("4.2.0"), true);
  assert.equal(isV420Release("4.2.0-rc1"), true);
  assert.equal(isV420Release("4.2.1"), true);
  assert.equal(isV420Release("4.3.0"), true);
  assert.equal(isV420Release("5.0.0"), true);
});

test("scenario wiring files gate all v4.2.0 runtime checks behind isV420Release", () => {
  const root = resolve(import.meta.dirname, "..");
  const diagnosticsSrc = readFileSync(resolve(root, "src/scenarios/diagnostics.ts"), "utf8");
  const reportingSrc = readFileSync(resolve(root, "src/scenarios/events-and-reporting.ts"), "utf8");
  const extensionsSrc = readFileSync(resolve(root, "src/scenarios/extensions-and-uff.ts"), "utf8");

  assert.match(diagnosticsSrc, /isV420Release\(this\.config\.storageExpectedRelease\)/);
  assert.match(diagnosticsSrc, /if \(requireV420\)/);
  assert.match(reportingSrc, /isV420Release\(this\.config\.storageExpectedRelease\)/);
  assert.match(extensionsSrc, /isV420Release\(this\.config\.storageExpectedRelease\)/);
});

// ---------------------------------------------------------------------------
// 2. #159 Operational Analytics payload, latency, reports & UI
// ---------------------------------------------------------------------------
test("#159 validateOperationalAnalyticsPayload accepts valid 10-year monthly snapshot", () => {
  const res = validateOperationalAnalyticsPayload(buildValidOperationalAnalyticsPayload(), {
    expectedGranularity: "monthly",
  });
  assert.equal(res.valid, true, res.violations.join(" | "));
  assert.equal(res.granularity, "monthly");
  assert.equal(res.laneCount, 2);
  assert.equal(res.seriesCount, 2);
  assert.equal(res.speedMaxKph, 100);
});

test("#159 validateOperationalAnalyticsPayload rejects >100 kph speed artifacts, bad heatmap shape, and out-of-range SLA", () => {
  const overSpeed = buildValidOperationalAnalyticsPayload();
  overSpeed.speedDistribution.push({speedKph: 101, sampleCount: 3});
  const overSpeedRes = validateOperationalAnalyticsPayload(overSpeed);
  assert.equal(overSpeedRes.valid, false);
  assert.match(overSpeedRes.violations.join(" "), /<= 100 kph/);

  const badHeatmap = buildValidOperationalAnalyticsPayload();
  badHeatmap.shiftHeatmap.occupanciesByDayHour.pop();
  const badHeatmapRes = validateOperationalAnalyticsPayload(badHeatmap);
  assert.equal(badHeatmapRes.valid, false);
  assert.match(badHeatmapRes.violations.join(" "), /7x24/);

  const badSla = buildValidOperationalAnalyticsPayload();
  badSla.lanes[0]!.rpmUptimePct = 101.2;
  badSla.lanes[1]!.speedAbove8KphPct = -0.5;
  const badSlaRes = validateOperationalAnalyticsPayload(badSla);
  assert.equal(badSlaRes.valid, false);
  assert.match(badSlaRes.violations.join(" "), /rpmUptimePct/);
  assert.match(badSlaRes.violations.join(" "), /speedAbove8KphPct/);

  const badAlarms = buildValidOperationalAnalyticsPayload();
  badAlarms.siteSummary.totalAlarms = 999;
  const badAlarmsRes = validateOperationalAnalyticsPayload(badAlarms);
  assert.equal(badAlarmsRes.valid, false);
  assert.match(badAlarmsRes.violations.join(" "), /exclusive alarm sum/);
});

test("#159 assessOperationalAnalyticsContract enforces <2000ms latency, 401 unauth, and clean UI", () => {
  const payload = buildValidOperationalAnalyticsPayload();
  const pass = assessOperationalAnalyticsContract({
    adminGetStatus: 200,
    adminGetNoStore: true,
    adminGetLatencyMs: 145,
    adminGetBody: payload,
    expectedGranularity: "monthly",
    unauthGetStatus: 401,
    ui: {
      tabVisible: true,
      tabClicked: true,
      panelVisible: true,
      kpiCardsVisible: true,
      heatmapVisible: true,
      horizon30dOk: true,
      horizon1yOk: true,
      horizon10yOk: true,
      newPageErrors: 0,
      newConsoleErrors: 0,
    },
  });
  assert.equal(pass.passed, true, pass.failures.join(" | "));

  const slowAndUnauthFail = assessOperationalAnalyticsContract({
    adminGetStatus: 200,
    adminGetLatencyMs: 2450,
    adminGetBody: payload,
    unauthGetStatus: 200,
    ui: {
      tabVisible: true,
      tabClicked: true,
      panelVisible: true,
      kpiCardsVisible: true,
      heatmapVisible: false,
      horizon30dOk: true,
      horizon1yOk: false,
      horizon10yOk: true,
      newPageErrors: 1,
    },
  });
  assert.equal(slowAndUnauthFail.passed, false);
  assert.equal(slowAndUnauthFail.latencyOk, false);
  assert.equal(slowAndUnauthFail.authOk, false);
  assert.equal(slowAndUnauthFail.uiOk, false);
});

test("#159 validateOperationalAnalyticsReportArtifact & assessOperationalAnalyticsReports validate PDF/CSV/JSON/XLSX", () => {
  const validJson = buildValidOperationalAnalyticsPayload();
  const pdfBytes = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "ascii");
  const csvBytes = Buffer.from("section,period,occupancies\nSITE_SUMMARY,ALL,12000\n", "utf8");
  const jsonBytes = Buffer.from(JSON.stringify({reportType: "OPERATIONAL_ANALYTICS", ...validJson}), "utf8");
  const xlsxBytes = Buffer.alloc(128, 0);
  xlsxBytes[0] = 0x50;
  xlsxBytes[1] = 0x4b;
  xlsxBytes[2] = 0x03;
  xlsxBytes[3] = 0x04;

  const pdfCheck = validateOperationalAnalyticsReportArtifact("PDF", pdfBytes);
  const csvCheck = validateOperationalAnalyticsReportArtifact("CSV", csvBytes);
  const jsonCheck = validateOperationalAnalyticsReportArtifact("JSON", jsonBytes);
  const xlsxCheck = validateOperationalAnalyticsReportArtifact("XLSX", xlsxBytes);
  assert.equal(pdfCheck.valid, true);
  assert.equal(csvCheck.valid, true);
  assert.equal(jsonCheck.valid, true);
  assert.equal(xlsxCheck.valid, true);

  const observations: V420ReportFormatObservation[] = [
    {format: "PDF", status: 200, byteLength: pdfBytes.length, formatValid: true},
    {format: "CSV", status: 200, byteLength: csvBytes.length, formatValid: true},
    {format: "JSON", status: 200, byteLength: jsonBytes.length, formatValid: true, parsedJson: jsonCheck.parsedJson},
    {format: "XLSX", status: 200, byteLength: xlsxBytes.length, formatValid: true},
  ];
  const assessment = assessOperationalAnalyticsReports({executed: true, formats: observations});
  assert.equal(assessment.passed, true);
  assert.deepEqual(assessment.verifiedFormats, [...V420_REPORT_FORMATS]);

  const badJson = validateOperationalAnalyticsReportArtifact(
    "JSON",
    Buffer.from(JSON.stringify({reportType: "OPERATIONAL_ANALYTICS"}), "utf8"),
  );
  assert.equal(badJson.valid, false);
  assert.match(badJson.reason ?? "", /siteSummary, series, or lanes/);
});

// ---------------------------------------------------------------------------
// 3. #160 Post-Maintenance Before/After Verification
// ---------------------------------------------------------------------------
test("#160 validates all 5 verification statuses, /subsystems attachment, and SUBSYSTEM_HEALTH JSON report", () => {
  const allFive = POST_MAINTENANCE_VERIFICATION_STATUSES.map((st, idx) =>
    buildValidVerification(`ann-${idx + 1}`, st),
  );
  const verPayloadRes = validateServiceAnnotationVerificationsPayload({
    schemaVersion: 1,
    generatedAt: "2026-12-05T15:00:00.000Z",
    verifications: allFive,
  });
  assert.equal(verPayloadRes.valid, true, verPayloadRes.violations.join(" | "));
  assert.equal(verPayloadRes.verificationCount, 5);

  const subsystemsPayload = {
    serviceAnnotations: [
      {annotationId: "ann-1", summary: "Recalibrated PMT", verification: allFive[0]},
      {annotationId: "ann-2", summary: "Replaced fan", verification: allFive[1]},
    ],
    indicators: [
      {indicatorId: "ind-1", postMaintenanceVerification: allFive[0]},
    ],
  };
  const subCheck = validateSubsystemsAnnotationVerifications(subsystemsPayload);
  assert.equal(subCheck.valid, true, subCheck.violations.join(" | "));
  assert.equal(subCheck.verifiedAnnotationCount, 2);
  assert.equal(subCheck.indicatorVerificationCount, 1);

  const reportCheck = validateSubsystemHealthReportPostMaintenanceJson({
    serviceAnnotations: subsystemsPayload.serviceAnnotations,
    postMaintenanceVerifications: [allFive[0], allFive[1]],
  });
  assert.equal(reportCheck.valid, true, reportCheck.violations.join(" | "));

  const contract = assessPostMaintenanceVerificationContract({
    verificationsGetStatus: 200,
    verificationsGetNoStore: true,
    verificationsBody: {schemaVersion: 1, generatedAt: "2026-12-05T15:00:00.000Z", verifications: allFive},
    subsystemsGetStatus: 200,
    subsystemsBody: subsystemsPayload,
    subsystemHealthReportJson: {
      serviceAnnotations: subsystemsPayload.serviceAnnotations,
      postMaintenanceVerifications: [allFive[0], allFive[1]],
    },
  });
  assert.equal(contract.passed, true, contract.failures.join(" | "));
});

test("#160 rejects invalid verification enum, flag contradiction, missing /subsystems attachment, and missing report section", () => {
  const badEnum = validatePostMaintenanceVerificationItem({
    ...buildValidVerification("ann-bad", "VERIFIED_IMPROVED"),
    status: "MYSTERY_STATUS",
  });
  assert.ok(badEnum.length > 0);

  const badFlags = validatePostMaintenanceVerificationItem({
    ...buildValidVerification("ann-flag", "WORSENED_ESCALATE"),
    escalateRecommended: false,
  });
  assert.ok(badFlags.some((v) => v.includes("escalateRecommended=true")));

  const missingAttachment = validateSubsystemsAnnotationVerifications({
    serviceAnnotations: [{annotationId: "ann-missing", summary: "No verification attached"}],
  });
  assert.equal(missingAttachment.valid, false);

  const missingReportSection = validateSubsystemHealthReportPostMaintenanceJson({
    serviceAnnotations: [{annotationId: "ann-1"}],
  });
  assert.equal(missingReportSection.valid, false);
  assert.match(missingReportSection.violations.join(" "), /postMaintenanceVerifications/);
});

// ---------------------------------------------------------------------------
// 4. #161 Cross-Site Equipment & Firmware Reliability Benchmarking
// ---------------------------------------------------------------------------
test("#161 validates extended /national-summary and detects IPv4 / URN / sentinel leaks", () => {
  const ok = validateNationalSummaryV420Payload(buildValidNationalSummaryV420(), ["portal.example.test"]);
  assert.equal(ok.valid, true, ok.violations.join(" | "));
  assert.equal(ok.laneCount, 50);

  const leakyIp = {
    ...buildValidNationalSummaryV420(),
    topDtcCodes: ["DIAG-198.51.100.22"],
  };
  const leakyIpRes = validateNationalSummaryV420Payload(leakyIp);
  assert.equal(leakyIpRes.valid, false);
  assert.match(leakyIpRes.violations.join(" "), /IPv4/);

  const leakyUrn = {
    ...buildValidNationalSummaryV420(),
    equipmentFamilyCounts: {"urn:osh:system:lane1": 1},
  };
  assert.equal(validateNationalSummaryV420Payload(leakyUrn).valid, false);
});

test("#161 buildAdversarialLeakingFleetExport injects IPv4 + free text without mutating clean payload", () => {
  const clean = buildCleanFleetExportPayload();
  const leaking = buildAdversarialLeakingFleetExport(clean);
  assert.equal(JSON.stringify(clean).includes("198.51.100.42"), false);
  assert.equal(JSON.stringify(leaking).includes("198.51.100.42"), true);
  assert.equal(JSON.stringify(leaking).includes("operatorNotes"), true);
});

test("#161 assessFleetBenchmarkContract passes on 2-copy aggregate + 422 leak rejection and fails if leak returns 200", () => {
  const validAgg = buildValidFleetBenchmarkAggregate(2);
  assert.equal(validateFleetBenchmarkAggregatePayload(validAgg, {expectedExportsAccepted: 2}).valid, true);

  const pass = assessFleetBenchmarkContract({
    nationalSummaryStatus: 200,
    nationalSummaryBody: buildValidNationalSummaryV420(),
    previewStatus: 200,
    previewPassedPrivacyGate: true,
    aggregateStatus: 200,
    aggregateNoStore: true,
    aggregateBody: validAgg,
    expectedExportsAccepted: 2,
    adversarialLeakStatus: 422,
    unauthAggregateStatus: 401,
    missingCsrfStatus: 403,
    viewerChecksExecuted: true,
    viewerAggregateStatus: 403,
    operatorChecksExecuted: true,
    operatorAggregateStatus: 403,
    ui: {
      tabVisible: true,
      tabClicked: true,
      panelVisible: true,
      newPageErrors: 0,
      newConsoleErrors: 0,
    },
  });
  assert.equal(pass.passed, true, pass.failures.join(" | "));

  const leakBypass = assessFleetBenchmarkContract({
    nationalSummaryStatus: 200,
    nationalSummaryBody: buildValidNationalSummaryV420(),
    previewStatus: 200,
    previewPassedPrivacyGate: true,
    aggregateStatus: 200,
    aggregateBody: validAgg,
    adversarialLeakStatus: 200,
    unauthAggregateStatus: 401,
    missingCsrfStatus: 200,
    operatorChecksExecuted: true,
    operatorAggregateStatus: 200,
  });
  assert.equal(leakBypass.passed, false);
  assert.equal(leakBypass.privacyGateRejectionOk, false);
  assert.equal(leakBypass.rbacAndCsrfOk, false);
});

// ---------------------------------------------------------------------------
// 5. #177 Visual 20-Rule Editor & Zero-SSH Host-Admin Bridge
// ---------------------------------------------------------------------------
test("#177 validateHostAdminStatusPayload verifies exact 19 allowlisted actions and zero forbidden actions", () => {
  assert.equal(HOST_ADMIN_ALLOWED_ACTIONS.length, 19);
  for (const forbidden of HOST_ADMIN_FORBIDDEN_ACTIONS) {
    assert.equal(
      (HOST_ADMIN_ALLOWED_ACTIONS as readonly string[]).includes(forbidden),
      false,
      `forbidden action ${forbidden} must never be allowlisted`,
    );
  }

  const ok = validateHostAdminStatusPayload(buildValidHostAdminStatus());
  assert.equal(ok.valid, true, ok.violations.join(" | "));
  assert.equal(ok.supportedActionCount, 19);

  const missingOne = validateHostAdminStatusPayload(
    buildValidHostAdminStatus({supportedActions: HOST_ADMIN_ALLOWED_ACTIONS.slice(0, 18)}),
  );
  assert.equal(missingOne.valid, false);
  assert.equal(missingOne.missingAllowedActions.length, 1);

  const withForbidden = validateHostAdminStatusPayload(
    buildValidHostAdminStatus({supportedActions: [...HOST_ADMIN_ALLOWED_ACTIONS, "archive-purge"]}),
  );
  assert.equal(withForbidden.valid, false);
  assert.deepEqual(withForbidden.forbiddenActionsPresent, ["archive-purge"]);
});

test("#177 validateHostAdminTaskResultPayload verifies SUCCEEDED state and rejects unredacted secrets", () => {
  const ok = validateHostAdminTaskResultPayload(
    {
      requestId: "11111111-2222-4333-8444-555555555555",
      action: "host-check",
      state: "SUCCEEDED",
      exitCode: 0,
      redactedOutput: "[PASS] Host check completed\nAuthorization: Bearer [REDACTED]\n",
    },
    {expectedRequestId: "11111111-2222-4333-8444-555555555555", expectedAction: "host-check"},
  );
  assert.equal(ok.valid, true, ok.violations.join(" | "));

  const leakedSecret = validateHostAdminTaskResultPayload({
    requestId: "11111111-2222-4333-8444-555555555555",
    action: "container-logs",
    state: "SUCCEEDED",
    exitCode: 0,
    redactedOutput: "-----BEGIN PRIVATE KEY-----\nMIIEv...\n-----END PRIVATE KEY-----",
  });
  assert.equal(leakedSecret.valid, false);
  assert.match(leakedSecret.violations.join(" "), /unredacted secret/);
});

test("#177 assessHostAdminContract passes with live action OR CLI fallback and fails on any security boundary bypass", () => {
  const livePass = assessHostAdminContract(buildValidHostAdminContractObs());
  assert.equal(livePass.passed, true, livePass.failures.join(" | "));

  const cliFallbackPass = assessHostAdminContract(
    buildValidHostAdminContractObs({
      adminStatusBody: buildValidHostAdminStatus({agentActive: false}),
      liveAction: {executed: false, skippedReason: "agentActive=false (CLI-only fallback)"},
    }),
  );
  assert.equal(cliFallbackPass.passed, true, cliFallbackPass.failures.join(" | "));
  assert.match(cliFallbackPass.summary, /cli-fallback/);

  const boundaryBypass = assessHostAdminContract(
    buildValidHostAdminContractObs({
      unauthStatusCode: 200,
      missingCsrfActionCode: 202,
      forbiddenActionProbes: HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES.map((action) => ({
        label: action,
        status: action === "ups-shutdown" ? 202 : 400,
      })),
      outOfBoundsParamProbes: HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES.map((probe) => ({
        label: probe.label,
        status: probe.label.includes("tail=999") ? 202 : 400,
      })),
      ui: {
        consoleVisible: true,
        sectionsVisible: {
          "host-admin-ups-section": true,
          "host-admin-tls-section": true,
          "host-admin-archive-section": true,
          "host-admin-host-section": true,
          "host-admin-discover-section": false,
          "host-admin-remote-section": true,
        },
        rootCaDownloadLinkPresent: false,
        liveShutdownButtonCount: 1,
        newPageErrors: 0,
      },
    }),
  );
  assert.equal(boundaryBypass.passed, false);
  assert.equal(boundaryBypass.rbacAndCsrfOk, false);
  assert.equal(boundaryBypass.securityBoundariesOk, false);
  assert.equal(boundaryBypass.uiOk, false);
});

test("#177 assessVisualRuleEditorUi validates 20 rules, switches, bounded numeric inputs, and 0 errors", () => {
  const pass = assessVisualRuleEditorUi({
    editorVisible: true,
    renderedRuleCount: 20,
    toggleSwitchCount: 20,
    boundedNumericInputCount: 38,
    newPageErrors: 0,
    newConsoleErrors: 0,
  });
  assert.equal(pass.passed, true, pass.failures.join(" | "));

  const fail = assessVisualRuleEditorUi({
    editorVisible: true,
    renderedRuleCount: 18,
    toggleSwitchCount: 18,
    boundedNumericInputCount: 0,
    newPageErrors: 1,
  });
  assert.equal(fail.passed, false);
  assert.equal(fail.failures.length, 4);
});

test("#271 validateHostAdminStatusPayload allows wsl-vhdx-compact only on Windows hosts", () => {
  const basePayload = {
    schemaVersion: 1,
    agentActive: true,
    busy: false,
    supportedActions: [...HOST_ADMIN_ALLOWED_ACTIONS, "wsl-vhdx-compact"],
    recentTasks: [],
    latestByAction: {},
  };
  const winRes = validateHostAdminStatusPayload({...basePayload, hostOs: "windows"});
  assert.equal(winRes.valid, true, winRes.violations.join(" | "));
  assert.equal(winRes.supportedActionCount, HOST_ADMIN_ALLOWED_ACTIONS.length + 1);

  const linuxRes = validateHostAdminStatusPayload({...basePayload, hostOs: "linux"});
  assert.equal(linuxRes.valid, false);
  assert.ok(linuxRes.violations.some((v) => v.includes("wsl-vhdx-compact") && v.includes("linux")));
});

test("v4.5.17+ validateHostAdminStatusPayload allows Linux-only os-patch actions only on Linux hosts", () => {
  const basePayload = {
    schemaVersion: 1,
    agentActive: true,
    busy: false,
    supportedActions: [
      ...HOST_ADMIN_ALLOWED_ACTIONS,
      "os-patch-check",
      "os-patch-apply",
      "os-patch-export-manifest",
    ],
    recentTasks: [],
    latestByAction: {},
  };
  const linuxRes = validateHostAdminStatusPayload({...basePayload, hostOs: "linux"});
  assert.equal(linuxRes.valid, true, linuxRes.violations.join(" | "));
  assert.equal(linuxRes.supportedActionCount, HOST_ADMIN_ALLOWED_ACTIONS.length + 3);

  const winRes = validateHostAdminStatusPayload({...basePayload, hostOs: "windows"});
  assert.equal(winRes.valid, false);
  assert.ok(winRes.violations.some((v) => v.includes("os-patch-check") && v.includes("windows")));
});
