import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {ALL_SCENARIOS, loadConfig} from "../src/config.js";
import {
  ADJUDICATION_PROVENANCE_SENTINEL,
  assessAdversarialVehicleSearchResponse,
  assessAirGapBrowserRequests,
  assessBulkProvenanceDelta,
  assessColdBootStorm,
  assessConcurrencyStressRun,
  assessConcurrentVehicleSearchBurst,
  assessDataGridAndChartIntegrity,
  assessHostAdminExtendedRoundTrip,
  assessScopedLaneOnlineHealth,
  assessVisualRuleEditorRoundTrip,
  BULK_PROVENANCE_NOTE,
  classifyBrowserRequestOrigin,
  computePercentile,
  computeSafeNumericParameterEdit,
  CRITICAL_NATIONAL_TABLE_FIELDS,
  extractArchiveHoldActiveIds,
  extractBulkProvenanceSnapshot,
  extractCreatedHoldId,
  extractNormalizedPassVehicleIds,
  findUnexpectedSkips,
  isMapBearingViewerRoute,
  normalizeVehicleIdForOracle,
  parseExpectedOnlineLanes,
  passMatchesVehicleSearchQuery,
  type ColdBootStormObservation,
  type ConcurrencyWorkerMetrics,
} from "../src/hardening-oracles.js";
import {RunReporter} from "../src/reporter.js";
import {EXECUTION_PHASES, WINDOWS_ACCEPTANCE_SCENARIOS} from "../src/scenarios/phases.js";
import {REQUIRED_DIAGNOSTIC_ADVISOR_IDS} from "../src/subsystem-diagnostics.js";
import type {FunctionalResult, RunMetadata} from "../src/types.js";
import {HOST_ADMIN_ALLOWED_ACTIONS} from "../src/v420-analytics-and-admin.js";

function withTempEnv<T>(overrides: Record<string, string | undefined>, fn: () => T): T {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const BASE_ENV: Record<string, string | undefined> = {
  OSCAR_BASE_URL: "https://192.0.2.10",
  OSCAR_USERNAME: "admin",
  OSCAR_PASSWORD: "SyntheticPassword123!",
  OSCAR_TEST_TARGET_ACK: "192.0.2.10",
  RPM_EMULATOR_URL: "http://192.0.2.20:8080",
  RPM_EMULATOR_TARGET_ACK: "192.0.2.20",
  RPM_LANE_MAPPING_ACK: "rpm-50:Lane50",
  OPERATIONAL_VIEW_WORKFLOW: "disabled",
  STORAGE_WORKFLOW: "disabled",
  OSCAR_FAIL_ON_SKIP: undefined,
  EXPECTED_ONLINE_LANES: undefined,
};

// ============================================================================
// Gate 1: Adversarial 10-Year `vehicle-search`
// ============================================================================

test("Gate 1: assessAdversarialVehicleSearchResponse validates prefix, substring, truncation, latency, and rejects false positives", () => {
  assert.equal(normalizeVehicleIdForOracle("oolu-012 3456"), "OOLU0123456");

  const validStartsWith = assessAdversarialVehicleSearchResponse(
    200,
    {
      totalMatched: 500,
      truncated: true,
      passes: Array.from({length: 200}, (_, i) => ({
        occupancyObsId: `obs-${i}`,
        vehicleId: `OOLU0${100000 + i}`,
        normalizedVehicleId: `OOLU0${100000 + i}`,
      })),
    },
    {
      query: "OOLU",
      matchMode: "startsWith",
      expectedLimit: 200,
      durationMs: 1_250,
      requireNonEmpty: true,
    },
  );
  assert.equal(validStartsWith.passed, true, validStartsWith.summary);
  assert.equal(validStartsWith.falsePositiveCount, 0);

  // Reject JSON-key colliding false positive for OLU0 contains query
  const falsePositiveContains = assessAdversarialVehicleSearchResponse(
    200,
    {
      totalMatched: 2,
      truncated: false,
      passes: [
        {occupancyObsId: "obs-1", vehicleId: "OOLU0123456"},
        {occupancyObsId: "obs-2", vehicleId: "EGHU3972694"},
      ],
    },
    {
      query: "OLU0",
      matchMode: "contains",
      expectedLimit: 200,
      durationMs: 400,
      requireNonEmpty: true,
    },
  );
  assert.equal(falsePositiveContains.passed, false);
  assert.equal(falsePositiveContains.falsePositiveCount, 1);
  assert.deepEqual(falsePositiveContains.falsePositiveSamples, ["EGHU3972694"]);

  // Reject inconsistent truncation metadata and latency breach
  const badTruncationAndSlow = assessAdversarialVehicleSearchResponse(
    200,
    {
      totalMatched: 250,
      truncated: false,
      passes: Array.from({length: 200}, (_, i) => ({vehicleId: `OOLU0${100000 + i}`})),
    },
    {
      query: "OOLU",
      matchMode: "startsWith",
      expectedLimit: 200,
      durationMs: 16_000,
      requireNonEmpty: true,
    },
  );
  assert.equal(badTruncationAndSlow.passed, false);
  assert.ok(badTruncationAndSlow.failures.some((f) => f.includes("truncated===true")));
  assert.ok(badTruncationAndSlow.failures.some((f) => f.includes("exceeds 15000ms")));
});

test("Gate 1: vehicle-search oracle honors OCR and historical adjudication vehicle IDs while still failing true false positives", () => {
  const ocrMatchedPass = {
    occupancyObsId: "obs-ocr-both",
    vehicleId: "CAIU 363617-4",
    normalizedVehicleId: "CAIU3636174",
    vehicleIdSource: "both",
    ocr: {
      value: "OOLU 067028-9",
      normalizedValue: "OOLU0670289",
    },
    adjudications: [{vehicleId: "CAIU 363617-4"}],
  };
  const historicalAdjMatchedPass = {
    occupancyObsId: "obs-readjudicated",
    vehicleId: "EITU 061004-9",
    normalizedVehicleId: "EITU0610049",
    vehicleIdSource: "adjudicated",
    adjudications: [
      {vehicleId: "OOLU2161439"},
      {vehicleId: "EITU 061004-9"},
    ],
  };
  const trueFalsePositivePass = {
    occupancyObsId: "obs-unrelated",
    vehicleId: "MSCU 528572-5",
    normalizedVehicleId: "MSCU5285725",
    ocr: {
      value: "CMAU 123456-7",
      normalizedValue: "CMAU1234567",
    },
    adjudications: [
      {vehicleId: "HLXU 987654-3"},
      {vehicleId: "MSCU 528572-5"},
    ],
  };

  assert.deepEqual(extractNormalizedPassVehicleIds(ocrMatchedPass), ["CAIU3636174", "OOLU0670289"]);
  assert.deepEqual(extractNormalizedPassVehicleIds(historicalAdjMatchedPass), ["EITU0610049", "OOLU2161439"]);

  // Valid OCR + historical adjudication matches pass startsWith, contains, equals, and isNotEmpty
  assert.equal(passMatchesVehicleSearchQuery(ocrMatchedPass, "OOLU", "startsWith"), true);
  assert.equal(passMatchesVehicleSearchQuery(ocrMatchedPass, "OLU0", "contains"), true);
  assert.equal(passMatchesVehicleSearchQuery(ocrMatchedPass, "OOLU0670289", "equals"), true);
  assert.equal(passMatchesVehicleSearchQuery(historicalAdjMatchedPass, "OOLU", "startsWith"), true);
  assert.equal(passMatchesVehicleSearchQuery(historicalAdjMatchedPass, "OLU2", "contains"), true);
  assert.equal(passMatchesVehicleSearchQuery(historicalAdjMatchedPass, "OOLU2161439", "equals"), true);
  assert.equal(passMatchesVehicleSearchQuery({ocr: {value: "OOLU0123456"}}, "", "isNotEmpty"), true);
  assert.equal(passMatchesVehicleSearchQuery({adjudications: [{vehicleId: "OOLU0123456"}]}, "", "isNotEmpty"), true);
  assert.equal(passMatchesVehicleSearchQuery({ocr: {}, adjudications: [{}]}, "", "isNotEmpty"), false);

  const validMixed = assessAdversarialVehicleSearchResponse(
    200,
    {
      totalMatched: 2,
      truncated: false,
      passes: [ocrMatchedPass, historicalAdjMatchedPass],
    },
    {
      query: "OOLU",
      matchMode: "startsWith",
      expectedLimit: 200,
      durationMs: 320,
      requireNonEmpty: true,
    },
  );
  assert.equal(validMixed.passed, true, validMixed.summary);
  assert.equal(validMixed.falsePositiveCount, 0);

  // True false positive where NONE of top-level / ocr / adjudications match MUST still fail hard
  const withFalsePositive = assessAdversarialVehicleSearchResponse(
    200,
    {
      totalMatched: 3,
      truncated: false,
      passes: [ocrMatchedPass, historicalAdjMatchedPass, trueFalsePositivePass],
    },
    {
      query: "OOLU",
      matchMode: "startsWith",
      expectedLimit: 200,
      durationMs: 350,
      requireNonEmpty: true,
    },
  );
  assert.equal(withFalsePositive.passed, false);
  assert.equal(withFalsePositive.falsePositiveCount, 1);
  assert.deepEqual(withFalsePositive.falsePositiveSamples, ["MSCU5285725"]);

  const withContainsFalsePositive = assessAdversarialVehicleSearchResponse(
    200,
    {
      totalMatched: 2,
      truncated: false,
      passes: [ocrMatchedPass, trueFalsePositivePass],
    },
    {
      query: "OLU0",
      matchMode: "contains",
      expectedLimit: 200,
      durationMs: 280,
      requireNonEmpty: true,
    },
  );
  assert.equal(withContainsFalsePositive.passed, false);
  assert.equal(withContainsFalsePositive.falsePositiveCount, 1);
  assert.deepEqual(withContainsFalsePositive.falsePositiveSamples, ["MSCU5285725"]);
});

test("Gate 1: assessConcurrentVehicleSearchBurst validates 3-way burst and rejects 503/wall-time breaches", () => {
  const mkOk = (label: string, query: string, mode: "startsWith" | "contains" | "isNotEmpty") =>
    assessAdversarialVehicleSearchResponse(
      200,
      {
        totalMatched: 10,
        truncated: false,
        passes: [{vehicleId: "OOLU0123456"}],
      },
      {label, query, matchMode: mode, expectedLimit: 50, durationMs: 600, requireNonEmpty: true},
    );

  const goodBurst = assessConcurrentVehicleSearchBurst(
    [
      mkOk("q1", "OOLU", "startsWith"),
      mkOk("q2", "OLU0", "contains"),
      mkOk("q3", "", "isNotEmpty"),
    ],
    1_900,
  );
  assert.equal(goodBurst.passed, true, goodBurst.summary);

  const bad503 = assessAdversarialVehicleSearchResponse(503, null, {
    label: "q3",
    query: "",
    matchMode: "isNotEmpty",
    expectedLimit: 50,
    durationMs: 100,
  });
  const failedBurst = assessConcurrentVehicleSearchBurst(
    [mkOk("q1", "OOLU", "startsWith"), mkOk("q2", "OLU0", "contains"), bad503],
    26_500,
  );
  assert.equal(failedBurst.passed, false);
  assert.equal(failedBurst.http5xxCount, 1);
  assert.ok(failedBurst.failures.some((f) => f.includes("wall time")));
});

// ============================================================================
// Gate 2: Cold-Boot Contention / Post-Restart Storm
// ============================================================================

function buildValidColdBootStorm(): ColdBootStormObservation {
  const zeros7x24 = () => Array.from({length: 7}, () => Array.from({length: 24}, () => 0));
  const occGrid = zeros7x24();
  occGrid[1]![14] = 42;
  const alarmGrid = zeros7x24();
  alarmGrid[1]![14] = 2;
  return {
    operationalAnalytics: {
      status: 200,
      durationMs: 420,
      body: {
        schemaVersion: 1,
        generatedAt: "2026-12-05T15:00:00.000Z",
        windowStartUtc: "2016-12-05T15:00:00.000Z",
        windowEndUtc: "2026-12-05T15:00:00.000Z",
        windowDays: 3650,
        granularity: "monthly",
        monthsCovered: 120,
        laneCount: 1,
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
          observedLaneHours: 87600,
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
            bucketKey: "2026-12",
            bucketStartUtc: "2026-12-01T00:00:00.000Z",
            occupancies: 12000,
            gammaAlarms: 90,
            neutronAlarms: 15,
            gammaNeutronAlarms: 5,
            totalAlarms: 110,
            alarmRatePct: 0.917,
            rpmUptimePct: 99.875,
            cameraUptimePct: 99.412,
            speedAbove8KphPct: 5.0,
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
        speedDistribution: [{speedKph: 6, sampleCount: 11850}],
        lanes: [
          {
            laneUid: "lane-01",
            laneLabel: "Lane 1",
            equipmentFamily: "RAPISCAN_RPM",
            observedHours: 87600,
            occupancies: 12000,
            gammaAlarms: 90,
            neutronAlarms: 15,
            gammaNeutronAlarms: 5,
            alarmRatePct: 0.917,
            rpmUptimePct: 99.875,
            cameraUptimePct: 99.412,
            rpmOfflineSeconds: 2800,
            cameraOfflineSeconds: 17300,
            rpmDisconnects: 4,
            cameraDisconnects: 11,
            speedSamplesValid: 11850,
            speedAbove8KphPct: 5.0,
            speedArtifactsExcludedGt100: 14,
            modalSpeedKph: 6,
          },
        ],
      },
    },
    operatorAssessment: {
      status: 200,
      durationMs: 380,
      body: {
        schemaVersion: 1,
        generatedAt: "2026-12-05T14:00:00.000Z",
        siteName: "portal.example.test",
        windowStart: "2026-11-05T14:00:00.000Z",
        windowEnd: "2026-12-05T14:00:00.000Z",
        backfill: {
          state: "COMPLETED",
          processedMonths: 120,
          totalMonthsDiscovered: 120,
          processedRecords: 4820,
          startedAt: "2026-12-04T01:00:00.000Z",
          completedAt: "2026-12-04T01:02:15.000Z",
          currentMonth: null,
          lastError: null,
        },
        summary: {
          totalActions: 20,
          uniqueAlarmsTouched: 20,
          totalInitialTriages: 20,
          totalReAdjudications: 0,
          totalDispositionRevisions: 0,
          totalBulkActions: 2,
          totalBulkBatches: 1,
          totalNeutronBulkCount: 1,
          rapidBurstClusterCount: 0,
          siteBulkRatioPct: 10.0,
          latencyP50Sec: 12.0,
          latencyP90Sec: 45.0,
          observedDwellSamples: 20,
          avgDwellSec: 8.5,
          modeCounts: {SINGLE_UI: 18, BULK_UI: 2},
          attentionFlagCounts: {},
        },
        operators: [
          {
            username: "admin",
            accountStatus: "ACTIVE",
            totalActions: 20,
            uniqueAlarmsTouched: 20,
            initialTriageCount: 20,
            reAdjudicationCount: 0,
            dispositionRevisionCount: 0,
            overturnedByLaterReviewerCount: 0,
            bulkUiCount: 2,
            neutronBulkCount: 1,
            observedMeanDwellSec: 8.5,
            observedDwellSamples: 20,
            attentionFlags: [],
          },
        ],
        recentBulkBatches: [],
      },
    },
    subsystems: {
      status: 200,
      durationMs: 250,
      body: {
        schemaVersion: 1,
        generatedAt: "2026-12-05T15:00:00.000Z",
        windowDays: 30,
        activeWeatherNotice: null,
        exceptionStrip: {
          camerasDown: 0,
          rpmsOffline: 0,
          tampersActive: 0,
          activeMaintenanceCount: 0,
          criticalMaintenanceCount: 0,
          deferredMaintenanceCount: 0,
          advisoryCount: 0,
          mobileWarningsCount: 0,
          hostWarningsCount: 0,
          affectedSummary: [],
        },
        fleetMatrix: {
          days: ["2026-12-05"],
          rows: [],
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
        indicators: [],
        serviceAnnotations: [],
        advisors: REQUIRED_DIAGNOSTIC_ADVISOR_IDS.map((advisorId) => ({
          advisorId,
          displayName: `${advisorId} Advisor`,
          supportedFamilies: ["GENERIC"],
        })),
        backfill: {
          state: "COMPLETED",
          enabled: true,
          newestFirst: true,
          currentMonth: null,
          oldestArchiveMonth: "2016-12",
          newestArchiveMonth: "2026-12",
          monthsCompleted: 120,
          monthsTotal: 120,
          percentComplete: 100,
          observationsScanned: 4820,
          rollupsWritten: 180,
          startedAt: "2026-12-04T01:00:00Z",
          updatedAt: "2026-12-04T01:02:15Z",
          completedAt: "2026-12-04T01:02:15Z",
          lastError: null,
        },
      },
    },
    vehicleSearch: {
      status: 200,
      durationMs: 1_100,
      body: {
        totalMatched: 10,
        truncated: false,
        passes: [{vehicleId: "OOLU0123456"}],
      },
    },
    hostAdminStatus: {
      status: 200,
      durationMs: 180,
      body: {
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
      },
    },
  };
}

test("Gate 2: assessColdBootStorm validates 5-probe storm and catches backfill monotonicity, latency, and 5xx regressions", () => {
  const ok = assessColdBootStorm(buildValidColdBootStorm());
  assert.equal(ok.passed, true, `${ok.summary} | ${ok.failures.join("; ")}`);
  assert.equal(ok.http5xxOrTimeoutCount, 0);
  assert.equal(ok.backfillProgressMonotonicOk, true);

  // Backfill processedMonths > totalMonthsDiscovered fails closed
  const badBackfill = buildValidColdBootStorm();
  const oaBody = badBackfill.operatorAssessment.body as {backfill: Record<string, unknown>};
  oaBody.backfill = {
    ...oaBody.backfill,
    processedMonths: 121,
    totalMonthsDiscovered: 120,
  };
  const badBackfillRes = assessColdBootStorm(badBackfill);
  assert.equal(badBackfillRes.passed, false);
  assert.equal(badBackfillRes.backfillProgressMonotonicOk, false);
  assert.ok(badBackfillRes.failures.some((f) => f.includes("processedMonths (121)")));

  // Cold diagnostics > 5000ms and 503 failure
  const badSlowAnd503 = buildValidColdBootStorm();
  badSlowAnd503.operationalAnalytics.durationMs = 5_800;
  badSlowAnd503.subsystems.status = 503;
  const badSlowRes = assessColdBootStorm(badSlowAnd503);
  assert.equal(badSlowRes.passed, false);
  assert.equal(badSlowRes.http5xxOrTimeoutCount, 1);
  assert.ok(badSlowRes.failures.some((f) => f.includes("exceeds 5000ms")));
});

// ============================================================================
// Gate 3: Live `BULK_UI` Provenance & Neutron Guardrail Delta Oracle
// ============================================================================

test("Gate 3: assessBulkProvenanceDelta validates live BULK_UI deltas, Neutron guardrail, and sentinel non-leak", () => {
  const beforePayload = {
    summary: {
      modeCounts: {SINGLE_UI: 10, BULK_UI: 0},
      totalBulkActions: 0,
      totalBulkBatches: 0,
      totalNeutronBulkCount: 0,
      observedDwellSamples: 4,
      avgDwellSec: 6.2,
      attentionFlagCounts: {},
    },
    operators: [{username: "admin", attentionFlags: []}],
    recentBulkBatches: [],
  };
  const afterPayload = {
    summary: {
      modeCounts: {SINGLE_UI: 10, BULK_UI: 2},
      totalBulkActions: 2,
      totalBulkBatches: 1,
      totalNeutronBulkCount: 1,
      observedDwellSamples: 6,
      avgDwellSec: 5.9,
      attentionFlagCounts: {NEUTRON_BULK_CLEARANCE: 1},
    },
    operators: [{username: "admin", attentionFlags: ["NEUTRON_BULK_CLEARANCE"]}],
    recentBulkBatches: [
      {
        batchId: "batch-uuid-001",
        username: "admin",
        submissionMode: "BULK_UI",
        eventCount: 2,
        neutronAlarmCount: 1,
        gammaAlarmCount: 1,
        observedDwellSamples: 2,
        avgDwellSec: 5.2,
      },
    ],
  };

  const before = extractBulkProvenanceSnapshot(beforePayload, "admin");
  const ok = assessBulkProvenanceDelta({
    before,
    afterPayload,
    username: "admin",
    guardrailBlockedBeforeConfirm: true,
    neutronConfirmChecked: true,
    eventDetailsVisibleText: `Feedback: Code 9 - ${BULK_PROVENANCE_NOTE}`,
  });
  assert.equal(ok.passed, true, `${ok.summary} | ${ok.failures.join("; ")}`);
  assert.equal(ok.deltaBulkUi, 2);
  assert.equal(ok.deltaNeutronBulk, 1);
  assert.equal(ok.matchedBatchId, "batch-uuid-001");
  assert.equal(ok.sentinelNonLeakPassed, true);

  // Fails closed if OSCAR_ADJ_META: sentinel leaks OR Neutron guardrail didn't block submit
  const leaked = assessBulkProvenanceDelta({
    before,
    afterPayload,
    username: "admin",
    guardrailBlockedBeforeConfirm: false,
    neutronConfirmChecked: true,
    eventDetailsVisibleText: `${BULK_PROVENANCE_NOTE} ${ADJUDICATION_PROVENANCE_SENTINEL}{"v":1}`,
  });
  assert.equal(leaked.passed, false);
  assert.equal(leaked.sentinelNonLeakPassed, false);
  assert.ok(leaked.failures.some((f) => f.includes("did not block submit")));
  assert.ok(leaked.failures.some((f) => f.includes(ADJUDICATION_PROVENANCE_SENTINEL)));
});

// ============================================================================
// Gate 4: Visual 20-Rule Threshold Editor Live Persist & Restore
// ============================================================================

test("Gate 4: computeSafeNumericParameterEdit and assessVisualRuleEditorRoundTrip enforce bounds, persistence, and restore", () => {
  assert.equal(computeSafeNumericParameterEdit(10, 1, 100, "INT"), 11);
  assert.equal(computeSafeNumericParameterEdit(100, 1, 100, "INT"), 99);
  assert.equal(computeSafeNumericParameterEdit(1, 1, 100, "INT"), 2);
  assert.equal(computeSafeNumericParameterEdit(0.5, 0, 1, "DOUBLE"), 0.25);
  assert.throws(() => computeSafeNumericParameterEdit(5, 5, 5, "INT"));

  const ok = assessVisualRuleEditorRoundTrip({
    ruleId: "gamma-baseline-drift",
    paramName: "warningSigma",
    initialValue: 3,
    editedValue: 4,
    saveStatus: 200,
    reloadedUiValue: 4,
    exportedValueAfterReload: 4,
    subsystemsStatusAfterEdit: 200,
    restoreStatus: 200,
    restoredValueAfterCleanup: 3,
    newPageErrors: 0,
  });
  assert.equal(ok.passed, true, ok.summary);

  const failed = assessVisualRuleEditorRoundTrip({
    ruleId: "gamma-baseline-drift",
    paramName: "warningSigma",
    initialValue: 3,
    editedValue: 4,
    saveStatus: 200,
    reloadedUiValue: 3, // failed to persist across reload
    exportedValueAfterReload: 3,
    subsystemsStatusAfterEdit: 500,
    restoreStatus: 200,
    restoredValueAfterCleanup: 4, // failed to restore
    newPageErrors: 1,
  });
  assert.equal(failed.passed, false);
  assert.ok(failed.failures.length >= 4);
});

// ============================================================================
// Gate 5: Detached Host-Admin Extended Round-Trip & Zero-`docker.sock`
// ============================================================================

test("Gate 5: extractCreatedHoldId, extractArchiveHoldActiveIds, and assessHostAdminExtendedRoundTrip validate hold lifecycle and docker.sock isolation", () => {
  const holdUuid = "11111111-2222-4333-8444-555555555555";
  const otherUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  assert.equal(
    extractCreatedHoldId({redactedOutput: `Retention hold created: ${holdUuid}\n`}),
    holdUuid,
  );
  assert.equal(
    extractCreatedHoldId({data: {holdId: holdUuid}}),
    holdUuid,
  );

  const psqlListActive = {
    redactedOutput: [
      "                  id                  | store_key | id_scope | subject_type | subject_id | resolution_mode | reason | created_by | created_at | released_at | released_by",
      "--------------------------------------+-----------+----------+--------------+------------+-----------------+--------+------------+------------+-------------+------------",
      ` ${holdUuid} | oscar | primary | generation | gen-1 | MANUAL | regression | host-admin | 2026-04-15 12:00:00+00 | | `,
      ` ${otherUuid} | oscar | primary | generation | gen-0 | MANUAL | old | host-admin | 2026-04-14 12:00:00+00 | 2026-04-15 10:00:00+00 | host-admin`,
    ].join("\n"),
  };
  const parsedActive = extractArchiveHoldActiveIds(psqlListActive);
  assert.deepEqual(parsedActive.activeHoldIds, [holdUuid]);
  assert.deepEqual(parsedActive.releasedHoldIds, [otherUuid]);

  const validResultBody = (action: string) => ({
    schemaVersion: 1,
    requestId: `req-${action}`,
    action,
    state: "SUCCEEDED",
    exitCode: 0,
    completedAt: "2026-04-15T12:00:01Z",
    redactedOutput: "ok",
  });

  const ok = assessHostAdminExtendedRoundTrip({
    agentActive: true,
    actions: [
      {action: "host-health-refresh", submitStatus: 202, resultStatus: 200, resultBody: validResultBody("host-health-refresh")},
      {action: "archive-status", submitStatus: 202, resultStatus: 200, resultBody: validResultBody("archive-status")},
      {action: "archive-hold-list", submitStatus: 202, resultStatus: 200, resultBody: validResultBody("archive-hold-list")},
    ],
    holdRoundTripExecuted: true,
    createdHoldId: holdUuid,
    holdPresentAfterCreate: true,
    holdReleasedAfterRelease: true,
    uiRecentTasksVisible: true,
    uiObservedActions: ["host-health-refresh", "archive-status", "archive-hold-list"],
    dockerSockCheckExecuted: true,
    dockerSockPresentInContainer: false,
    dockerSockMountPresent: false,
  });
  assert.equal(ok.passed, true, `${ok.summary} | ${ok.failures.join("; ")}`);

  // Security violation: docker.sock mounted inside container MUST fail closed
  const sockViolation = assessHostAdminExtendedRoundTrip({
    agentActive: true,
    actions: [
      {action: "host-health-refresh", submitStatus: 202, resultStatus: 200, resultBody: validResultBody("host-health-refresh")},
      {action: "archive-status", submitStatus: 202, resultStatus: 200, resultBody: validResultBody("archive-status")},
      {action: "archive-hold-list", submitStatus: 202, resultStatus: 200, resultBody: validResultBody("archive-hold-list")},
    ],
    holdRoundTripExecuted: false,
    uiRecentTasksVisible: true,
    uiObservedActions: ["host-health-refresh"],
    dockerSockCheckExecuted: true,
    dockerSockPresentInContainer: true,
    dockerSockMountPresent: true,
  });
  assert.equal(sockViolation.passed, false);
  assert.ok(sockViolation.failures.some((f) => f.includes("docker.sock")));
});

// ============================================================================
// Gate 6: 4-Operator Concurrent Contention Gate (`concurrency-stress`)
// ============================================================================

test("Gate 6: computePercentile and assessConcurrencyStressRun validate 4 parallel workers and fail on 503, p95 breach, or unclosed HLS lease", () => {
  assert.equal(computePercentile([], 95), null);
  assert.equal(computePercentile([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], 95), 1000);
  assert.equal(computePercentile([500, 100, 300, 200, 400], 50), 300);

  const mkWorker = (
    workerId: ConcurrencyWorkerMetrics["workerId"],
    overrides: Partial<ConcurrencyWorkerMetrics> = {},
  ): ConcurrencyWorkerMetrics => ({
    workerId,
    iterations: 6,
    latenciesMs: [200, 350, 400, 520, 610, 700],
    http5xxCount: 0,
    duckDb503Count: 0,
    pageErrorCount: 0,
    unhandledRejectionCount: 0,
    workerErrors: [],
    ...overrides,
  });

  const ok = assessConcurrencyStressRun({
    elapsedMs: 26_200,
    workers: [
      mkWorker("worker1-dashboard-health"),
      mkWorker("worker2-eventlog-search"),
      mkWorker("worker3-diagnostics-api"),
      mkWorker("worker4-national-hls"),
    ],
    hlsLeaseVerified: true,
    hlsLeaseClosedCleanly: true,
  });
  assert.equal(ok.passed, true, ok.summary);
  assert.equal(ok.totalIterations, 24);

  const failed = assessConcurrencyStressRun({
    elapsedMs: 26_000,
    workers: [
      mkWorker("worker1-dashboard-health", {unhandledRejectionCount: 1}),
      mkWorker("worker2-eventlog-search", {http5xxCount: 1, duckDb503Count: 1}),
      mkWorker("worker3-diagnostics-api", {latenciesMs: [100, 200, 6_500]}),
      mkWorker("worker4-national-hls"),
    ],
    hlsLeaseVerified: true,
    hlsLeaseClosedCleanly: false,
  });
  assert.equal(failed.passed, false);
  assert.equal(failed.totalDuckDb503, 1);
  assert.ok(failed.failures.some((f) => f.includes("DuckDB 503")));
  assert.ok(failed.failures.some((f) => f.includes("p95 latency")));
  assert.ok(failed.failures.some((f) => f.includes("unhandled promise rejection")));
  assert.ok(failed.failures.some((f) => f.includes("cleanly release Lane50 HLS")));
});

// ============================================================================
// Gate 7A: Air-Gap Zero-External-Request Guard
// ============================================================================

test("Gate 7A: classifyBrowserRequestOrigin and assessAirGapBrowserRequests enforce air-gap with explicit /map online tile allowlist", () => {
  const baseUrl = "https://192.0.2.10";
  assert.equal(classifyBrowserRequestOrigin("https://192.0.2.10/health", {baseUrl}).allowed, true);
  assert.equal(classifyBrowserRequestOrigin("wss://192.0.2.10/sensorhub/api/observations", {baseUrl}).allowed, true);
  assert.equal(classifyBrowserRequestOrigin("data:image/png;base64,abc", {baseUrl}).allowed, true);
  assert.equal(classifyBrowserRequestOrigin("blob:https://192.0.2.10/1234", {baseUrl}).allowed, true);
  assert.equal(
    classifyBrowserRequestOrigin("https://198.51.100.10/api", {baseUrl, allowedOrigins: ["https://198.51.100.10"]}).allowed,
    true,
  );

  // Tile hosts blocked outside /map or when offline .pmtiles basemap is active
  const tileBlocked = classifyBrowserRequestOrigin("https://tile.openstreetmap.org/5/10/12.png", {
    baseUrl,
    allowMapTileHosts: false,
  });
  assert.equal(tileBlocked.allowed, false);
  assert.equal(tileBlocked.category, "external");

  // Tile hosts allowed ONLY when explicitly allowlisted on /map without offline .pmtiles default
  const tileAllowed = classifyBrowserRequestOrigin("https://tile.openstreetmap.org/5/10/12.png", {
    baseUrl,
    allowMapTileHosts: true,
  });
  assert.equal(tileAllowed.allowed, true);
  assert.equal(tileAllowed.category, "map-tile");

  // External fonts/CDNs ALWAYS rejected even on /map
  const audit = assessAirGapBrowserRequests(
    [
      "https://192.0.2.10/map",
      "https://tile.openstreetmap.org/5/10/12.png",
      "https://fonts.googleapis.com/css2?family=Inter",
      "https://cdn.jsdelivr.net/npm/chart.js",
    ],
    {baseUrl, allowMapTileHosts: true},
  );
  assert.equal(audit.passed, false);
  assert.equal(audit.externalRequests.length, 2);
});

test("Gate 7A: isMapBearingViewerRoute allows online basemap tiles only on map-bearing routes and viewerNavigation enforces strict non-map policy", () => {
  for (const mapRoute of [
    "/",
    "/map",
    "/dashboards",
    "/quick-view",
    "https://192.0.2.10/",
    "https://192.0.2.10/map?zoom=8",
    "https://192.0.2.10/dashboards/",
    "https://192.0.2.10/quick-view#lane",
  ]) {
    assert.equal(isMapBearingViewerRoute(mapRoute), true, `expected map-bearing route: ${mapRoute}`);
  }
  for (const nonMapRoute of [
    "/event-log",
    "/health",
    "/report",
    "/alarm-transfer",
    "/national-view",
    "/users",
    "/usb-backups",
    "/extensions",
    "/servers",
    "/lane-view",
    "/event-details?eventId=abc",
    "https://192.0.2.10/event-log",
    "https://192.0.2.10/health",
    "https://192.0.2.10/lane-view?name=Lane50",
  ]) {
    assert.equal(isMapBearingViewerRoute(nonMapRoute), false, `expected non-map route: ${nonMapRoute}`);
  }

  const navSource = readFileSync(resolve("src/scenarios/navigation-and-health.ts"), "utf8");
  assert.ok(navSource.includes("isMapBearingViewerRoute(page.url())"));
  assert.ok(navSource.includes("airGapOnMapRoute = isMapBearingViewerRoute(path)"));
  assert.ok(navSource.includes("allowMapTileHosts: false"));
  assert.ok(navSource.includes("allowMapTileHosts: !offlinePmTilesDefault"));
});

// ============================================================================
// Gate 7B: DataGrid & SVG Chart Visual Integrity Oracle
// ============================================================================

test("Gate 7B: assessDataGridAndChartIntegrity validates 1280x800 & 1920x1080 zero-overflow, DataGrid columns, and non-empty SVG geometry", () => {
  const ok = assessDataGridAndChartIntegrity({
    viewports: [
      {
        viewportLabel: "1280x800",
        viewportWidth: 1280,
        documentScrollWidth: 1280,
        nationalTableFieldsVisible: CRITICAL_NATIONAL_TABLE_FIELDS,
        missingCriticalFields: [],
        operatorOversightOverflowPx: 0,
        fleetBenchmarkOverflowPx: 0,
        operationalAnalyticsOverflowPx: 0,
      },
      {
        viewportLabel: "1920x1080",
        viewportWidth: 1920,
        documentScrollWidth: 1920,
        nationalTableFieldsVisible: CRITICAL_NATIONAL_TABLE_FIELDS,
        missingCriticalFields: [],
        operatorOversightOverflowPx: 0,
        fleetBenchmarkOverflowPx: 0,
        operationalAnalyticsOverflowPx: 0,
      },
    ],
    chartGeometry: {
      totalOccupancies: 25_000,
      trendSvgFound: true,
      trendSvgWidth: 920,
      trendSvgHeight: 280,
      plottedElementCount: 48,
      nanAttributeCount: 0,
      nanAttributeSamples: [],
    },
  });
  assert.equal(ok.passed, true, ok.summary);

  const failed = assessDataGridAndChartIntegrity({
    viewports: [
      {
        viewportLabel: "1280x800",
        viewportWidth: 1280,
        documentScrollWidth: 1360,
        nationalTableFieldsVisible: ["site"],
        missingCriticalFields: ["numGammaAlarms", "numNeutronAlarms"],
        operatorOversightOverflowPx: 40,
        fleetBenchmarkOverflowPx: 0,
        operationalAnalyticsOverflowPx: 0,
      },
      {
        viewportLabel: "1920x1080",
        viewportWidth: 1920,
        documentScrollWidth: 1920,
        nationalTableFieldsVisible: CRITICAL_NATIONAL_TABLE_FIELDS,
        missingCriticalFields: [],
        operatorOversightOverflowPx: 0,
        fleetBenchmarkOverflowPx: 0,
        operationalAnalyticsOverflowPx: 0,
      },
    ],
    chartGeometry: {
      totalOccupancies: 25_000,
      trendSvgFound: true,
      trendSvgWidth: 920,
      trendSvgHeight: 280,
      plottedElementCount: 0,
      nanAttributeCount: 2,
      nanAttributeSamples: ["rect[height]=NaN", "path[d]=MNaN,0"],
    },
  });
  assert.equal(failed.passed, false);
  assert.ok(failed.failures.some((f) => f.includes("horizontal page overflow")));
  assert.ok(failed.failures.some((f) => f.includes("missing visible data-field")));
  assert.ok(failed.failures.some((f) => f.includes("0 plotted data geometries")));
  assert.ok(failed.failures.some((f) => f.includes("2 NaN attribute")));
});

// ============================================================================
// Gate 7C: `--fail-on-skip` Classifier & RunReporter Integration
// ============================================================================

test("Gate 7C: findUnexpectedSkips allowlists only pre-lifecycle exact-five JPEG deferral in full runs and fails any other skip", () => {
  const mkResult = (scenario: string, action: string, status: FunctionalResult["status"]): FunctionalResult => ({
    runId: "r1",
    timestamp: "2026-04-15T12:00:00Z",
    scenario,
    category: "storage",
    action,
    target: "test",
    expected: "exp",
    observed: status === "skipped" ? "deferred" : "ok",
    status,
    failureClass: "",
    durationMs: 10,
    evidence: "",
    error: "",
  });

  // Allowed when full + storage-lifecycle executed
  const allowedInFull = findUnexpectedSkips(
    [
      mkResult("storage-health", "verify exact-five JPEG API and gallery", "skipped"),
      mkResult("storage-lifecycle", "verify retention archive", "correct"),
    ],
    {profile: "full"},
  );
  assert.equal(allowedInFull.passed, true);
  assert.equal(allowedInFull.allowedSkipped.length, 1);
  assert.equal(allowedInFull.unexpectedSkipped.length, 0);

  // Rejected when profile is smoke (no storage-lifecycle)
  const rejectedInSmoke = findUnexpectedSkips(
    [mkResult("storage-health", "verify exact-five JPEG API and gallery", "skipped")],
    {profile: "smoke"},
  );
  assert.equal(rejectedInSmoke.passed, false);
  assert.equal(rejectedInSmoke.unexpectedSkipped.length, 1);

  // Rejected for any arbitrary skip even in full
  const rejectedArbitrary = findUnexpectedSkips(
    [
      mkResult("storage-lifecycle", "verify retention archive", "correct"),
      mkResult("subsystem-diagnostics", "verify host-admin extended round-trip", "skipped"),
    ],
    {profile: "full"},
  );
  assert.equal(rejectedArbitrary.passed, false);
  assert.equal(rejectedArbitrary.unexpectedSkipped.length, 1);
});

test("Gate 7C: RunReporter.finalize enforces --fail-on-skip exitCode=1 on unexpected skips and exitCode=0 on allowlisted deferral", () => {
  const root = mkdtempSync(join(tmpdir(), "oscar-fail-on-skip-test-"));
  try {
    const baseMeta = (profile: RunMetadata["profile"], failOnSkip: boolean): RunMetadata => ({
      suiteVersion: "1.1.0",
      suiteGitCommit: "deadbeef",
      profile,
      scenarioFilter: [],
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
      browser: "chromium",
      oscarBaseUrl: "https://192.0.2.10",
      oscarBuildLabel: "4.2.0",
      rpmEmulatorUrl: "http://192.0.2.20:8080",
      emulatorBuildLabel: "test",
      testRpmId: "rpm-50",
      testLaneLabel: "Lane50",
      expectedLaneCount: 50,
      expectedCameraCount: 50,
      expectedOnlineLanes: [],
      failOnSkip,
      operationalViewWorkflow: "disabled",
      oscarLaneConfigPath: "fixtures/oscar-50-lane-config.csv",
      eventUuidWorkflow: "auto",
      alarmTransferCameraWorkflow: "auto",
      storageWorkflow: "disabled",
      storageExpectedRelease: "4.2.0",
      storageBackupWorkflow: "disabled",
      storageBackupMode: "disabled",
      storageProbeTimeoutMs: 1_800_000,
      storageRestoreProbeTimeoutMs: 7_200_000,
      remoteMetricsExpected: false,
    });

    // 1. Unexpected skip with failOnSkip=true -> exitCode=1
    const rFail = new RunReporter("fail-run", root, [], baseMeta("smoke", true));
    rFail.outcome("preflight", "nav", "check target", "host", "ok", "ok", "correct", 10);
    rFail.outcome("runtime-extensions", "ext", "some skipped check", "ext", "ok", "skipped unexpectedly", "skipped", 0);
    const finFail = rFail.finalize(new Date());
    assert.equal(finFail.exitCode, 1);
    assert.ok(
      rFail.functional.some(
        (item) =>
          item.scenario === "harness" &&
          item.action === "reject unexpected skipped checks (--fail-on-skip)" &&
          item.status === "incorrect",
      ),
    );

    // 2. Allowlisted deferral skip in full + storage-lifecycle -> exitCode=0
    const rPass = new RunReporter("pass-run", root, [], baseMeta("full", true));
    rPass.outcome("storage-health", "storage", "verify exact-five JPEG API and gallery", "host", "ok", "deferred to lifecycle", "skipped", 0);
    rPass.outcome("storage-lifecycle", "storage", "verify retention archive", "host", "ok", "ok", "correct", 20);
    const finPass = rPass.finalize(new Date());
    assert.equal(finPass.exitCode, 0);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

// ============================================================================
// Gate 8 & Config/CLI: EXPECTED_ONLINE_LANES, --fail-on-skip, concurrency-stress
// ============================================================================

test("Gate 8: parseExpectedOnlineLanes and assessScopedLaneOnlineHealth enforce active-lane parity without false-failing idle lanes", () => {
  assert.deepEqual(parseExpectedOnlineLanes(undefined), []);
  assert.deepEqual(parseExpectedOnlineLanes("  "), []);
  assert.deepEqual(parseExpectedOnlineLanes("Lane01, Lane02, Lane50, Lane01"), ["Lane01", "Lane02", "Lane50"]);
  assert.throws(() => parseExpectedOnlineLanes("Lane01,,Lane50"));
  assert.throws(() => parseExpectedOnlineLanes("Lane01\nLane50"));
  assert.throws(() => parseExpectedOnlineLanes("Lane01;rm -rf /"));

  const rows = [
    {laneId: "Lane01", chips: ["RPM · Online", "Camera · Online"]},
    {laneId: "Lane02", chips: ["RPM · Online", "Camera · Online"]},
    {laneId: "Lane03", chips: ["RPM · Waiting", "Camera · Waiting"]},
    {laneId: "Lane50", chips: ["RPM · Online", "Camera · Online"]},
  ];

  // Scoped mode: passes when Lane01, Lane02, Lane50 are Online even though Lane03 is Waiting
  const scopedOk = assessScopedLaneOnlineHealth(rows, {
    expectedLaneCount: 4,
    expectedCameraCount: 4,
    expectedOnlineLanes: ["Lane01", "Lane02", "Lane50"],
  });
  assert.equal(scopedOk.passed, true, scopedOk.summary);
  assert.equal(scopedOk.scopedMode, true);
  assert.equal(scopedOk.checkedLaneCount, 3);
  assert.equal(scopedOk.onlineCount, 6);

  // Scoped mode: fails closed if an expected active lane is Offline or missing
  const scopedFail = assessScopedLaneOnlineHealth(
    [
      {laneId: "Lane01", chips: ["RPM · Online", "Camera · Offline"]},
      {laneId: "Lane50", chips: ["RPM · Online", "Camera · Online"]},
    ],
    {
      expectedLaneCount: 4,
      expectedCameraCount: 4,
      expectedOnlineLanes: ["Lane01", "Lane02", "Lane50"],
    },
  );
  assert.equal(scopedFail.passed, false);
  assert.deepEqual(scopedFail.missingExpectedLanes, ["Lane02"]);
  assert.equal(scopedFail.offlineCount, 1);

  // Unscoped mode: fails closed because Lane03 is Waiting
  const unscopedFail = assessScopedLaneOnlineHealth(rows, {
    expectedLaneCount: 4,
    expectedCameraCount: 4,
    expectedOnlineLanes: [],
  });
  assert.equal(unscopedFail.passed, false);
  assert.equal(unscopedFail.waitingCount, 2);
});

test("Config/CLI: --fail-on-skip, OSCAR_FAIL_ON_SKIP, EXPECTED_ONLINE_LANES, concurrency-stress, and windows-acceptance parity", () => {
  assert.ok(ALL_SCENARIOS.includes("concurrency-stress"));
  assert.ok(WINDOWS_ACCEPTANCE_SCENARIOS.has("concurrency-stress"));
  assert.ok(WINDOWS_ACCEPTANCE_SCENARIOS.has("adjudication"));
  const phase1 = EXECUTION_PHASES.find((p) => p.phase === "read-only");
  assert.ok(phase1?.scenarios.includes("concurrency-stress"));

  withTempEnv(BASE_ENV, () => {
    const cliFlag = loadConfig(["--profile", "smoke", "--fail-on-skip", "--scenario", "concurrency-stress"]);
    assert.equal(cliFlag.failOnSkip, true);
    assert.deepEqual([...cliFlag.scenarioFilter], ["concurrency-stress"]);
    assert.deepEqual(cliFlag.expectedOnlineLanes, []);
  });

  withTempEnv(
    {
      ...BASE_ENV,
      OSCAR_FAIL_ON_SKIP: "1",
      EXPECTED_ONLINE_LANES: "Lane01,Lane02,Lane50",
    },
    () => {
      const envCfg = loadConfig(["--profile", "windows-acceptance"]);
      assert.equal(envCfg.failOnSkip, true);
      assert.deepEqual(envCfg.expectedOnlineLanes, ["Lane01", "Lane02", "Lane50"]);
    },
  );
});
