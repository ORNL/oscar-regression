import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {
  assessOperatorAssessmentContract,
  assessOperatorAssessmentReports,
  isOperatorAssessmentRelease,
  OPERATOR_ASSESSMENT_CSRF_HEADER,
  OPERATOR_ASSESSMENT_ENDPOINTS,
  OPERATOR_ASSESSMENT_REPORT_FORMATS,
  OPERATOR_ASSESSMENT_UI_TESTIDS,
  prepareBulkAdjudicationDialogForSubmit,
  validateOperatorAssessmentPayload,
  validateOperatorAssessmentReportArtifact,
  type BulkAdjudicationDialogLike,
  type OperatorAssessmentContractObservation,
  type OperatorAssessmentReportFormatObservation,
} from "../src/operator-assessment.js";
import {isReleaseAtLeast} from "../src/storage-oracles.js";

function buildValidOperatorAssessmentPayload() {
  return {
    schemaVersion: 1,
    generatedAt: "2026-12-05T14:00:00.000Z",
    siteName: "portal.example.test",
    windowStart: "2026-11-05T14:00:00.000Z",
    windowEnd: "2026-12-05T14:00:00.000Z",
    backfill: {
      state: "COMPLETED",
      enabled: true,
      newestFirst: true,
      monthsCompleted: 12,
      monthsTotal: 12,
      percentComplete: 100,
      observationsScanned: 4820,
      rollupsWritten: 18,
      startedAt: "2026-12-04T01:00:00.000Z",
      updatedAt: "2026-12-04T01:02:15.000Z",
      completedAt: "2026-12-04T01:02:15.000Z",
      lastError: null,
    },
    // Multi-actor re-adjudications: 18 total actions across 12 unique alarms
    // (sum of per-operator uniqueAlarmsTouched = 8 + 5 + 2 + 1 = 16 > 12 site unique alarms)
    summary: {
      totalAdjudicationActions: 18,
      uniqueAlarmsTouched: 12,
      initialTriageCount: 12,
      reAdjudicationCount: 6,
      dispositionRevisionCount: 3,
      bulkUiActionCount: 9,
      bulkBatchCount: 2,
      neutronBulkActionCount: 2,
      rapidBurstClusterCount: 1,
      bulkRatioPct: 50.0,
      medianInitialLatencySec: 42.5,
      p90InitialLatencySec: 188.0,
    },
    operators: [
      {
        username: "op.active",
        accountStatus: "ACTIVE",
        totalActions: 10,
        uniqueAlarmsTouched: 8,
        initialTriageCount: 6,
        reAdjudicationCount: 4,
        dispositionRevisionCount: 2,
        overturnedByLaterReviewerCount: 1,
        bulkUiCount: 7,
        neutronBulkCount: 2,
        observedMeanDwellSec: 28.4,
        observedDwellSamples: 6,
        attentionFlags: ["HIGH_BULK_RATIO", "NEUTRON_BULK_ADJUDICATION"],
      },
      {
        username: "op.departed.2024",
        accountStatus: "INACTIVE_HISTORICAL",
        totalActions: 5,
        uniqueAlarmsTouched: 5,
        initialTriageCount: 3,
        reAdjudicationCount: 2,
        dispositionRevisionCount: 1,
        overturnedByLaterReviewerCount: 1,
        bulkUiCount: 2,
        neutronBulkCount: 0,
        observedMeanDwellSec: null,
        observedDwellSamples: 0,
        attentionFlags: [
          {
            code: "HISTORICAL_BULK_BATCH",
            severity: "ADVISORY",
            message: "Former account retained for longitudinal provenance.",
          },
        ],
      },
      {
        username: "eml-auto-adjudicator",
        accountStatus: "AUTOMATED",
        totalActions: 2,
        uniqueAlarmsTouched: 2,
        initialTriageCount: 2,
        reAdjudicationCount: 0,
        dispositionRevisionCount: 0,
        overturnedByLaterReviewerCount: 0,
        bulkUiCount: 0,
        neutronBulkCount: 0,
        observedMeanDwellSec: null,
        observedDwellSamples: 0,
        attentionFlags: [],
      },
      {
        username: "unattributed",
        accountStatus: "UNATTRIBUTED",
        totalActions: 1,
        uniqueAlarmsTouched: 1,
        initialTriageCount: 1,
        reAdjudicationCount: 0,
        dispositionRevisionCount: 0,
        overturnedByLaterReviewerCount: 0,
        bulkUiCount: 0,
        neutronBulkCount: 0,
        observedMeanDwellSec: null,
        observedDwellSamples: 0,
        attentionFlags: [],
      },
    ],
    recentBulkBatches: [
      {
        batchId: "batch-2026-12-05-001",
        username: "op.active",
        actionCount: 7,
        neutronCount: 2,
        adjudicationCode: 9,
        startedAt: "2026-12-05T11:10:00.000Z",
        endedAt: "2026-12-05T11:10:08.000Z",
        feedback: "Verified maintenance test convoy on Lane50 during detector fault check",
        lanes: ["Lane50"],
        hasFaultContext: true,
        concurrentFaultCount: 1,
        activeDiagnosticCodes: ["DIAG-GAMMA-DRIFT"],
      },
      {
        batchId: "batch-2026-12-04-002",
        username: "op.departed.2024",
        actionCount: 2,
        neutronCount: 0,
        adjudicationCode: 4,
        submittedAt: "2026-12-04T09:15:00.000Z",
        feedback: "Heavy rainstorm washout background elevation cleared after confirmation",
        hasWeatherContext: true,
        weatherContext: {
          rainfallAlert: true,
          code: "DIAG-WEATHER-RAINFALL",
        },
      },
    ],
  };
}

function buildValidReportFormatObservations(
  payload: unknown = buildValidOperatorAssessmentPayload(),
): OperatorAssessmentReportFormatObservation[] {
  return [
    {format: "PDF", status: 200, byteLength: 14_820, formatValid: true},
    {format: "CSV", status: 200, byteLength: 2_310, formatValid: true},
    {format: "JSON", status: 200, byteLength: 5_120, formatValid: true, parsedJson: payload},
    {format: "XLSX", status: 200, byteLength: 9_440, formatValid: true},
  ];
}

function buildHappyContractObservation(
  overrides: Partial<OperatorAssessmentContractObservation> = {},
): OperatorAssessmentContractObservation {
  const payload = buildValidOperatorAssessmentPayload();
  const payloadNoBatches = {...payload, recentBulkBatches: []};
  return {
    adminGet: {status: 200, noStore: true, body: payload},
    adminGetWithoutBatches: {status: 200, noStore: true, body: payloadNoBatches},
    adminPostBackfill: {status: 200, noStore: true, body: payload.backfill},
    unauthGetStatus: 401,
    unauthPostBackfillStatus: 401,
    viewerChecksExecuted: true,
    viewerGetStatus: 403,
    viewerPostBackfillStatus: 403,
    operatorChecksExecuted: true,
    operatorGetStatus: 403,
    operatorPostBackfillStatus: 403,
    federationTokenGetStatus: 200,
    ui: {
      nationalViewChecked: true,
      nationalTabVisible: true,
      nationalTabClicked: true,
      nationalPanelRendered: true,
      usersViewChecked: true,
      usersTabVisible: true,
      usersTabClicked: true,
      usersPanelRendered: true,
      newPageErrors: 0,
    },
    reports: {
      executed: true,
      formats: buildValidReportFormatObservations(payload),
    },
    ...overrides,
  };
}

test("validateOperatorAssessmentPayload accepts valid multi-actor payload with INACTIVE_HISTORICAL, null dwell, and fault/weather context batches", () => {
  const payload = buildValidOperatorAssessmentPayload();
  const res = validateOperatorAssessmentPayload(payload);
  assert.equal(res.valid, true, `unexpected violations: ${res.violations.join(" | ")}`);
  assert.equal(res.schemaVersion, 1);
  assert.equal(res.siteName, "portal.example.test");
  assert.equal(res.backfillState, "COMPLETED");
  assert.equal(res.totalAdjudicationActions, 18);
  assert.equal(res.uniqueAlarmsTouched, 12);
  assert.equal(res.operatorCount, 4);
  assert.equal(res.recentBulkBatchCount, 2);
  assert.equal(res.inactiveHistoricalOperatorCount, 1);
  assert.equal(res.multiActorReAdjudicationPresent, true);
  assert.equal(res.faultOrWeatherContextBatchCount, 2);

  // includeBatches=false mode requires empty recentBulkBatches
  assert.equal(
    validateOperatorAssessmentPayload({...payload, recentBulkBatches: []}, {expectBatchesExcluded: true}).valid,
    true,
  );
  const nonEmptyExcluded = validateOperatorAssessmentPayload(payload, {expectBatchesExcluded: true});
  assert.equal(nonEmptyExcluded.valid, false);
  assert.match(nonEmptyExcluded.reason ?? "", /includeBatches=false/);
});

test("validateOperatorAssessmentPayload accepts valid zero-activity baseline payload", () => {
  const zeroPayload = {
    schemaVersion: 1,
    generatedAt: "2026-12-05T14:00:00.000Z",
    siteName: "portal.example.test",
    windowStart: "2026-12-04T14:00:00.000Z",
    windowEnd: "2026-12-05T14:00:00.000Z",
    backfill: {state: "IDLE", monthsCompleted: 0, monthsTotal: 0, percentComplete: 0},
    summary: {
      totalAdjudicationActions: 0,
      uniqueAlarmsTouched: 0,
      initialTriageCount: 0,
      reAdjudicationCount: 0,
      dispositionRevisionCount: 0,
      bulkUiActionCount: 0,
      bulkBatchCount: 0,
      neutronBulkActionCount: 0,
      rapidBurstClusterCount: 0,
      bulkRatioPct: 0,
      medianInitialLatencySec: null,
      p90InitialLatencySec: null,
    },
    operators: [],
    recentBulkBatches: [],
  };
  const res = validateOperatorAssessmentPayload(zeroPayload);
  assert.equal(res.valid, true, `unexpected violations: ${res.violations.join(" | ")}`);
  assert.equal(res.multiActorReAdjudicationPresent, false);
});

test("validateOperatorAssessmentPayload rejects schema violations and broken arithmetic/dwell/flag/batch invariants", () => {
  assert.equal(validateOperatorAssessmentPayload(null).valid, false);
  assert.equal(validateOperatorAssessmentPayload([]).valid, false);

  // Wrong schemaVersion
  const badVersion = {...buildValidOperatorAssessmentPayload(), schemaVersion: 2};
  assert.equal(validateOperatorAssessmentPayload(badVersion).valid, false);

  // windowStart > windowEnd
  const badWindow = {
    ...buildValidOperatorAssessmentPayload(),
    windowStart: "2026-12-06T00:00:00.000Z",
    windowEnd: "2026-12-05T00:00:00.000Z",
  };
  assert.equal(validateOperatorAssessmentPayload(badWindow).valid, false);

  // Invalid backfill state
  const badBackfill = buildValidOperatorAssessmentPayload();
  badBackfill.backfill.state = "BOGUS";
  assert.equal(validateOperatorAssessmentPayload(badBackfill).valid, false);

  // totalAdjudicationActions < uniqueAlarmsTouched
  const moreUniqueThanActions = buildValidOperatorAssessmentPayload();
  moreUniqueThanActions.summary.uniqueAlarmsTouched = 20;
  const r1 = validateOperatorAssessmentPayload(moreUniqueThanActions);
  assert.equal(r1.valid, false);
  assert.match(r1.violations.join(" | "), /totalAdjudicationActions.*uniqueAlarmsTouched/);

  // initialTriageCount + reAdjudicationCount !== totalAdjudicationActions
  const brokenSplit = buildValidOperatorAssessmentPayload();
  brokenSplit.summary.reAdjudicationCount = 5;
  const r2 = validateOperatorAssessmentPayload(brokenSplit);
  assert.equal(r2.valid, false);
  assert.match(r2.violations.join(" | "), /initialTriageCount.*reAdjudicationCount/);

  // p90InitialLatencySec < medianInitialLatencySec
  const invertedLatency = buildValidOperatorAssessmentPayload();
  invertedLatency.summary.p90InitialLatencySec = 10;
  assert.equal(validateOperatorAssessmentPayload(invertedLatency).valid, false);

  // Invalid accountStatus
  const badStatus = buildValidOperatorAssessmentPayload();
  badStatus.operators[0]!.accountStatus = "DELETED";
  const r3 = validateOperatorAssessmentPayload(badStatus);
  assert.equal(r3.valid, false);
  assert.match(r3.violations.join(" | "), /accountStatus/);

  // observedDwellSamples === 0 with non-null observedMeanDwellSec
  const dwellLeak = buildValidOperatorAssessmentPayload();
  (dwellLeak.operators[1] as {observedMeanDwellSec: number | null}).observedMeanDwellSec = 14.2;
  const r4 = validateOperatorAssessmentPayload(dwellLeak);
  assert.equal(r4.valid, false);
  assert.match(r4.violations.join(" | "), /observedMeanDwellSec must be null when observedDwellSamples === 0/);

  // observedDwellSamples > 0 with null observedMeanDwellSec
  const missingDwell = buildValidOperatorAssessmentPayload();
  (missingDwell.operators[0] as {observedMeanDwellSec: number | null}).observedMeanDwellSec = null;
  assert.equal(validateOperatorAssessmentPayload(missingDwell).valid, false);

  // Invalid attentionFlags (blank string, duplicate flag, bad object)
  const blankFlag = buildValidOperatorAssessmentPayload();
  blankFlag.operators[0]!.attentionFlags = ["   "];
  assert.equal(validateOperatorAssessmentPayload(blankFlag).valid, false);

  const dupFlag = buildValidOperatorAssessmentPayload();
  dupFlag.operators[0]!.attentionFlags = ["HIGH_BULK_RATIO", "HIGH_BULK_RATIO"];
  assert.equal(validateOperatorAssessmentPayload(dupFlag).valid, false);

  const badObjFlag = buildValidOperatorAssessmentPayload();
  badObjFlag.operators[1]!.attentionFlags = [{severity: "HIGH"} as unknown as {code: string; severity: string; message: string}];
  assert.equal(validateOperatorAssessmentPayload(badObjFlag).valid, false);

  // Invalid recentBulkBatches (neutronCount > actionCount, duplicate batchId, zero actionCount)
  const badNeutronBatch = buildValidOperatorAssessmentPayload();
  badNeutronBatch.recentBulkBatches[0]!.neutronCount = 99;
  const r5 = validateOperatorAssessmentPayload(badNeutronBatch);
  assert.equal(r5.valid, false);
  assert.match(r5.violations.join(" | "), /exceeds batch size/);

  const dupBatchId = buildValidOperatorAssessmentPayload();
  dupBatchId.recentBulkBatches[1]!.batchId = dupBatchId.recentBulkBatches[0]!.batchId;
  assert.equal(validateOperatorAssessmentPayload(dupBatchId).valid, false);

  // Cross-operator totalActions mismatch against summary
  const sumMismatch = buildValidOperatorAssessmentPayload();
  sumMismatch.operators[3]!.totalActions = 2;
  sumMismatch.operators[3]!.initialTriageCount = 2;
  const r6 = validateOperatorAssessmentPayload(sumMismatch);
  assert.equal(r6.valid, false);
  assert.match(r6.violations.join(" | "), /sum\(operators\.totalActions\)/);
});

test("validateOperatorAssessmentPayload accepts exact OperatorAssessmentModels.java toMap() wire payload and catches alias/dwell violations", () => {
  const backendPayload = {
    schemaVersion: 1,
    generatedAt: "2026-12-05T14:00:00.000Z",
    nodeId: "oscar-node-01",
    siteName: "portal.example.test",
    windowStart: "2026-11-05T14:00:00.000Z",
    windowEnd: "2026-12-05T14:00:00.000Z",
    laneUidFilter: [],
    backfill: {
      state: "COMPLETED",
      startedAt: "2026-12-04T01:00:00.000Z",
      completedAt: "2026-12-04T01:01:30.000Z",
      processedRecords: 2450,
      processedMonths: 6,
      totalMonthsDiscovered: 6,
      currentMonth: null,
      lastError: null,
    },
    summary: {
      operatorCount: 2,
      humanOperatorCount: 2,
      inactiveHistoricalOperatorCount: 1,
      automatedActorCount: 0,
      unattributedActorCount: 0,
      totalActions: 9,
      uniqueAlarmsTouched: 6,
      totalInitialTriages: 6,
      totalReAdjudications: 3,
      totalSecondaryRequested: 2,
      totalSecondaryCompleted: 1,
      totalDispositionRevisions: 2,
      totalOverturnedInitials: 1,
      siteOverturnRatePct: 16.7,
      modeCounts: {BULK_UI: 5, EVENT_DETAILS: 4},
      totalBulkActions: 5,
      totalBulkBatches: 1,
      siteBulkRatioPct: 55.6,
      totalNeutronActions: 2,
      totalNeutronBulkCount: 2,
      faultOrWeatherContextBulkCount: 5,
      rapidBurstClusterCount: 0,
      initialLatencySamples: 6,
      latencyP50Sec: 21.5,
      latencyP90Sec: 94.0,
      latencyMaxSec: 120.0,
      observedDwellSamples: 4,
      avgDwellSec: 18.2,
      flaggedOperatorCount: 1,
      attentionFlagCounts: {NEUTRON_BULK_CLEARANCE: 1},
    },
    operators: [
      {
        username: "op.active",
        accountStatus: "ACTIVE",
        activeDays: 4,
        lanesTouched: ["Lane50"],
        totalActions: 6,
        uniqueAlarmsTouched: 5,
        initialTriageCount: 4,
        reAdjudicationCount: 2,
        secondaryRequestedCount: 2,
        secondaryCompletedCount: 1,
        dispositionRevisionCount: 1,
        overturnedByLaterReviewerCount: 0,
        overturnRatePct: 0.0,
        bulkActionCount: 5,
        bulkBatchCount: 1,
        bulkRatioPct: 83.3,
        neutronActionCount: 2,
        neutronBulkCount: 2,
        gammaActionCount: 4,
        faultOrWeatherContextBulkCount: 5,
        rapidBurstClusterCount: 0,
        rapidBurstActionCount: 0,
        observedDwellSamples: 4,
        avgDwellSec: 18.2,
        attentionFlags: ["NEUTRON_BULK_CLEARANCE"],
        attentionFlagDetails: [
          {
            code: "NEUTRON_BULK_CLEARANCE",
            severity: "HIGH",
            summary: "2 neutron alarms cleared in bulk UI",
            overlappingFaultOrWeatherContext: true,
          },
        ],
      },
      {
        username: "op.former",
        accountStatus: "INACTIVE_HISTORICAL",
        activeDays: 2,
        lanesTouched: ["Lane50"],
        totalActions: 3,
        uniqueAlarmsTouched: 3,
        initialTriageCount: 2,
        reAdjudicationCount: 1,
        secondaryRequestedCount: 0,
        secondaryCompletedCount: 0,
        dispositionRevisionCount: 1,
        overturnedByLaterReviewerCount: 1,
        overturnRatePct: 50.0,
        bulkActionCount: 0,
        bulkBatchCount: 0,
        bulkRatioPct: 0.0,
        neutronActionCount: 0,
        neutronBulkCount: 0,
        gammaActionCount: 3,
        faultOrWeatherContextBulkCount: 0,
        rapidBurstClusterCount: 0,
        rapidBurstActionCount: 0,
        observedDwellSamples: 0,
        avgDwellSec: null,
        attentionFlags: [],
        attentionFlagDetails: [],
      },
    ],
    recentBulkBatches: [
      {
        batchId: "bulk-2026-12-05-abc",
        username: "op.active",
        accountStatus: "ACTIVE",
        submissionMode: "BULK_UI",
        rapidBurstDetected: false,
        startedAt: "2026-12-05T10:00:00.000Z",
        endedAt: "2026-12-05T10:00:04.000Z",
        durationSec: 4.0,
        eventCount: 5,
        declaredBatchSize: 5,
        primaryCode: 9,
        codeCounts: {"9": 5},
        laneUids: ["urn:osh:system:lane:lane-50"],
        laneNames: ["Lane50"],
        neutronAlarmCount: 2,
        gammaAlarmCount: 3,
        observedDwellSamples: 0,
        avgDwellSec: null,
        overlappingFaultOrWeatherContext: true,
        overlappingContextCodes: ["DIAG-WEATHER-RAINFALL"],
        overlappingContextSummary: "Active rainfall notice during bulk clearance",
      },
    ],
  };

  const ok = validateOperatorAssessmentPayload(backendPayload);
  assert.equal(ok.valid, true, `unexpected violations: ${ok.violations.join(" | ")}`);
  assert.equal(ok.inactiveHistoricalOperatorCount, 1);
  assert.equal(ok.multiActorReAdjudicationPresent, true);
  assert.equal(ok.faultOrWeatherContextBatchCount, 1);

  // Batch observedDwellSamples === 0 with non-null avgDwellSec must fail
  const badBatchDwell = structuredClone(backendPayload);
  (badBatchDwell.recentBulkBatches[0] as {avgDwellSec: number | null}).avgDwellSec = 9.5;
  assert.equal(validateOperatorAssessmentPayload(badBatchDwell).valid, false);

  // Disagreeing aliases on summary must fail
  const disagreeingAliases = {
    ...backendPayload,
    summary: {
      ...backendPayload.summary,
      totalAdjudicationActions: 99,
    },
  };
  assert.equal(validateOperatorAssessmentPayload(disagreeingAliases).valid, false);
});

test("validateOperatorAssessmentPayload accepts rapid-burst neutron clearances when bulkUiCount is 0", () => {
  const buildRapidBurstPayload = (opts: {
    totalActions: number;
    bulkUiCount: number;
    rapidBurstActionCount: number;
    neutronBulkCount: number;
    summaryRapidBurstActionCount?: number;
  }) => ({
    schemaVersion: 1,
    generatedAt: "2026-12-05T14:00:00.000Z",
    siteName: "portal.example.test",
    windowStart: "2026-11-05T14:00:00.000Z",
    windowEnd: "2026-12-05T14:00:00.000Z",
    backfill: {
      state: "COMPLETED",
      monthsCompleted: 120,
      monthsTotal: 120,
      percentComplete: 100,
    },
    summary: {
      totalAdjudicationActions: opts.totalActions,
      uniqueAlarmsTouched: opts.totalActions,
      initialTriageCount: opts.totalActions,
      reAdjudicationCount: 0,
      dispositionRevisionCount: 0,
      bulkUiActionCount: opts.bulkUiCount,
      bulkBatchCount: opts.bulkUiCount > 0 ? 1 : 0,
      neutronBulkActionCount: opts.neutronBulkCount,
      rapidBurstClusterCount: opts.rapidBurstActionCount > 0 ? 15 : 0,
      ...(opts.summaryRapidBurstActionCount !== undefined
        ? {rapidBurstActionCount: opts.summaryRapidBurstActionCount}
        : {}),
      bulkRatioPct: opts.totalActions > 0 ? Number(((opts.bulkUiCount / opts.totalActions) * 100).toFixed(1)) : 0,
      medianInitialLatencySec: 18.0,
      p90InitialLatencySec: 75.0,
    },
    operators: [
      {
        username: "op.legacy",
        accountStatus: "ACTIVE",
        totalActions: opts.totalActions,
        uniqueAlarmsTouched: opts.totalActions,
        initialTriageCount: opts.totalActions,
        reAdjudicationCount: 0,
        dispositionRevisionCount: 0,
        overturnedByLaterReviewerCount: 0,
        bulkUiCount: opts.bulkUiCount,
        rapidBurstActionCount: opts.rapidBurstActionCount,
        neutronBulkCount: opts.neutronBulkCount,
        observedMeanDwellSec: null,
        observedDwellSamples: 0,
        attentionFlags: [
          {
            code: "NEUTRON_BULK_CLEARANCE",
            severity: "CRITICAL",
            summary: `${opts.neutronBulkCount} neutron alarm(s) cleared in bulk or rapid burst`,
          },
        ],
      },
    ],
    recentBulkBatches: [],
  });

  // Exact boundary: bulkUiCount=0, rapidBurstActionCount=127, neutronBulkCount=127 -> must PASS
  const exactBoundary = buildRapidBurstPayload({
    totalActions: 200,
    bulkUiCount: 0,
    rapidBurstActionCount: 127,
    neutronBulkCount: 127,
  });
  const resExact = validateOperatorAssessmentPayload(exactBoundary);
  assert.equal(resExact.valid, true, `unexpected violations: ${resExact.violations.join(" | ")}`);

  // Realistic legacy pre-4.2.0 rapid-burst workload: bulkUiCount=0, rapidBurstActionCount=8998, neutronBulkCount=127 -> must PASS
  const legacyBurst = buildRapidBurstPayload({
    totalActions: 10_000,
    bulkUiCount: 0,
    rapidBurstActionCount: 8_998,
    neutronBulkCount: 127,
  });
  const resLegacy = validateOperatorAssessmentPayload(legacyBurst);
  assert.equal(resLegacy.valid, true, `unexpected violations: ${resLegacy.violations.join(" | ")}`);

  // Combined BULK_UI + rapidBurst with explicit summary.rapidBurstActionCount -> must PASS
  const combined = buildRapidBurstPayload({
    totalActions: 200,
    bulkUiCount: 27,
    rapidBurstActionCount: 100,
    neutronBulkCount: 127,
    summaryRapidBurstActionCount: 100,
  });
  const resCombined = validateOperatorAssessmentPayload(combined);
  assert.equal(resCombined.valid, true, `unexpected violations: ${resCombined.violations.join(" | ")}`);
});

test("validateOperatorAssessmentPayload rejects neutronBulkCount exceeding bulkUiCount + rapidBurstActionCount or totalActions", () => {
  const basePayload = {
    schemaVersion: 1,
    generatedAt: "2026-12-05T14:00:00.000Z",
    siteName: "portal.example.test",
    windowStart: "2026-11-05T14:00:00.000Z",
    windowEnd: "2026-12-05T14:00:00.000Z",
    backfill: {state: "COMPLETED", monthsCompleted: 12, monthsTotal: 12, percentComplete: 100},
    summary: {
      totalAdjudicationActions: 200,
      uniqueAlarmsTouched: 200,
      initialTriageCount: 200,
      reAdjudicationCount: 0,
      dispositionRevisionCount: 0,
      bulkUiActionCount: 0,
      bulkBatchCount: 0,
      neutronBulkActionCount: 128,
      rapidBurstClusterCount: 15,
      bulkRatioPct: 0,
      medianInitialLatencySec: 18.0,
      p90InitialLatencySec: 75.0,
    },
    operators: [
      {
        username: "op.legacy",
        accountStatus: "ACTIVE",
        totalActions: 200,
        uniqueAlarmsTouched: 200,
        initialTriageCount: 200,
        reAdjudicationCount: 0,
        dispositionRevisionCount: 0,
        overturnedByLaterReviewerCount: 0,
        bulkUiCount: 0,
        rapidBurstActionCount: 127,
        neutronBulkCount: 128,
        observedMeanDwellSec: null,
        observedDwellSamples: 0,
        attentionFlags: [],
      },
    ],
    recentBulkBatches: [],
  };

  // neutronBulkCount (128) > bulkUiCount (0) + rapidBurstActionCount (127) -> must FAIL
  const exceedsBurst = validateOperatorAssessmentPayload(basePayload);
  assert.equal(exceedsBurst.valid, false);
  assert.match(
    exceedsBurst.violations.join(" | "),
    /operators\[0\]\.neutronBulkCount \(128\) > bulkUiCount \(0\) \+ rapidBurstActionCount \(127\)/,
  );
  assert.match(
    exceedsBurst.violations.join(" | "),
    /summary\.neutronBulkActionCount \(128\) > bulkUiActionCount \(0\) \+ sum\(operators\.rapidBurstActionCount\) \(127\)/,
  );

  // Combined bulk + burst exceeded: bulkUiCount (10) + rapidBurstActionCount (20) < neutronBulkCount (31)
  const exceedsCombined = structuredClone(basePayload);
  exceedsCombined.summary.bulkUiActionCount = 10;
  exceedsCombined.summary.bulkBatchCount = 1;
  exceedsCombined.summary.bulkRatioPct = 5.0;
  exceedsCombined.summary.neutronBulkActionCount = 31;
  exceedsCombined.operators[0]!.bulkUiCount = 10;
  exceedsCombined.operators[0]!.rapidBurstActionCount = 20;
  exceedsCombined.operators[0]!.neutronBulkCount = 31;
  const rCombined = validateOperatorAssessmentPayload(exceedsCombined);
  assert.equal(rCombined.valid, false);
  assert.match(
    rCombined.violations.join(" | "),
    /operators\[0\]\.neutronBulkCount \(31\) > bulkUiCount \(10\) \+ rapidBurstActionCount \(20\)/,
  );

  // neutronBulkCount exceeding totalActions must FAIL even if rapidBurstActionCount is large
  const exceedsTotal = structuredClone(basePayload);
  exceedsTotal.summary.totalAdjudicationActions = 100;
  exceedsTotal.summary.uniqueAlarmsTouched = 100;
  exceedsTotal.summary.initialTriageCount = 100;
  exceedsTotal.summary.neutronBulkActionCount = 101;
  exceedsTotal.operators[0]!.totalActions = 100;
  exceedsTotal.operators[0]!.uniqueAlarmsTouched = 100;
  exceedsTotal.operators[0]!.initialTriageCount = 100;
  exceedsTotal.operators[0]!.rapidBurstActionCount = 150;
  exceedsTotal.operators[0]!.neutronBulkCount = 101;
  const rTotal = validateOperatorAssessmentPayload(exceedsTotal);
  assert.equal(rTotal.valid, false);
  assert.match(rTotal.violations.join(" | "), /summary\.neutronBulkActionCount \(101\) > totalAdjudicationActions \(100\)/);
  assert.match(rTotal.violations.join(" | "), /operators\[0\]\.neutronBulkCount \(101\) > totalActions \(100\)/);

  // Malformed negative rapidBurstActionCount must FAIL
  const badBurstType = structuredClone(basePayload);
  badBurstType.summary.neutronBulkActionCount = 0;
  badBurstType.operators[0]!.neutronBulkCount = 0;
  badBurstType.operators[0]!.rapidBurstActionCount = -1;
  const rBadType = validateOperatorAssessmentPayload(badBurstType);
  assert.equal(rBadType.valid, false);
  assert.match(rBadType.violations.join(" | "), /operators\[0\]\.rapidBurstActionCount must be a non-negative integer/);

  // Explicit summary.rapidBurstActionCount disagreeing with sum(operators.rapidBurstActionCount) must FAIL
  const badSummaryBurst = {
    ...structuredClone(basePayload),
    summary: {
      ...basePayload.summary,
      neutronBulkActionCount: 100,
      rapidBurstActionCount: 200,
    },
    operators: [
      {
        ...basePayload.operators[0]!,
        neutronBulkCount: 100,
        rapidBurstActionCount: 127,
      },
    ],
  };
  const rBadSummary = validateOperatorAssessmentPayload(badSummaryBurst);
  assert.equal(rBadSummary.valid, false);
  assert.match(
    rBadSummary.violations.join(" | "),
    /sum\(operators\.rapidBurstActionCount\) \(127\) !== summary\.rapidBurstActionCount \(200\)/,
  );
});

test("assessOperatorAssessmentContract passes on full valid API, RBAC, UI, and 4-format report contract", () => {
  const res = assessOperatorAssessmentContract(buildHappyContractObservation());
  assert.equal(res.passed, true, `unexpected failures: ${res.failures.join(" | ")}`);
  assert.equal(res.payloadOk, true);
  assert.equal(res.rbacOk, true);
  assert.equal(res.uiOk, true);
  assert.equal(res.reportsOk, true);
  assert.match(res.summary, /adminGet=200/);
  assert.match(res.summary, /rbac=ok/);
  assert.match(res.summary, /ui=ok/);
  assert.match(res.summary, /reports=ok\(verified=\[PDF,CSV,JSON,XLSX\]\)/);
});

test("assessOperatorAssessmentContract detects RBAC bypasses for unauth, viewer, operator, and federation tokens", () => {
  const unauthBypass = assessOperatorAssessmentContract(buildHappyContractObservation({unauthGetStatus: 200}));
  assert.equal(unauthBypass.passed, false);
  assert.equal(unauthBypass.rbacOk, false);
  assert.match(unauthBypass.failures.join(" | "), /unauthenticated GET/);

  const unauthBackfillBypass = assessOperatorAssessmentContract(
    buildHappyContractObservation({unauthPostBackfillStatus: 200}),
  );
  assert.equal(unauthBackfillBypass.passed, false);
  assert.equal(unauthBackfillBypass.rbacOk, false);
  assert.match(unauthBackfillBypass.failures.join(" | "), /unauthenticated POST/);

  const viewerBypass = assessOperatorAssessmentContract(buildHappyContractObservation({viewerGetStatus: 200}));
  assert.equal(viewerBypass.passed, false);
  assert.equal(viewerBypass.rbacOk, false);
  assert.match(viewerBypass.failures.join(" | "), /local viewer GET/);

  const viewerBackfillBypass = assessOperatorAssessmentContract(
    buildHappyContractObservation({viewerPostBackfillStatus: 200}),
  );
  assert.equal(viewerBackfillBypass.passed, false);
  assert.equal(viewerBackfillBypass.rbacOk, false);
  assert.match(viewerBackfillBypass.failures.join(" | "), /local viewer POST/);

  const operatorBypass = assessOperatorAssessmentContract(buildHappyContractObservation({operatorGetStatus: 200}));
  assert.equal(operatorBypass.passed, false);
  assert.equal(operatorBypass.rbacOk, false);
  assert.match(operatorBypass.failures.join(" | "), /local operator GET/);

  const operatorBackfillBypass = assessOperatorAssessmentContract(
    buildHappyContractObservation({operatorPostBackfillStatus: 200}),
  );
  assert.equal(operatorBackfillBypass.passed, false);
  assert.equal(operatorBackfillBypass.rbacOk, false);
  assert.match(operatorBackfillBypass.failures.join(" | "), /local operator POST/);

  const fedDenied = assessOperatorAssessmentContract(buildHappyContractObservation({federationTokenGetStatus: 403}));
  assert.equal(fedDenied.passed, false);
  assert.equal(fedDenied.rbacOk, false);
  assert.match(fedDenied.failures.join(" | "), /federation svc-fed-\*/);

  // Unauthenticated 302 redirect and 403 are both valid unauthenticated rejections
  assert.equal(assessOperatorAssessmentContract(buildHappyContractObservation({unauthGetStatus: 302})).passed, true);
  assert.equal(assessOperatorAssessmentContract(buildHappyContractObservation({unauthGetStatus: 403})).passed, true);
});

test("assessOperatorAssessmentContract enforces UI page error and tab visibility requirements", () => {
  const jsError = assessOperatorAssessmentContract(
    buildHappyContractObservation({
      ui: {
        nationalViewChecked: true,
        nationalTabVisible: true,
        nationalTabClicked: true,
        nationalPanelRendered: true,
        usersViewChecked: true,
        usersTabVisible: true,
        usersTabClicked: true,
        usersPanelRendered: true,
        newPageErrors: 1,
      },
    }),
  );
  assert.equal(jsError.passed, false);
  assert.equal(jsError.uiOk, false);
  assert.match(jsError.failures.join(" | "), /1 new viewer-page error/);

  const missingNationalTab = assessOperatorAssessmentContract(
    buildHappyContractObservation({
      ui: {
        nationalViewChecked: true,
        nationalTabVisible: false,
        nationalTabClicked: false,
        nationalPanelRendered: false,
        newPageErrors: 0,
      },
    }),
  );
  assert.equal(missingNationalTab.passed, false);
  assert.equal(missingNationalTab.uiOk, false);
  assert.match(missingNationalTab.failures.join(" | "), /national-tab-operator-oversight/);

  const missingUsersTab = assessOperatorAssessmentContract(
    buildHappyContractObservation({
      ui: {
        nationalViewChecked: true,
        nationalTabVisible: true,
        nationalTabClicked: true,
        nationalPanelRendered: true,
        usersViewChecked: true,
        usersTabVisible: false,
        usersTabClicked: false,
        usersPanelRendered: false,
        newPageErrors: 0,
      },
    }),
  );
  assert.equal(missingUsersTab.passed, false);
  assert.equal(missingUsersTab.uiOk, false);
  assert.match(missingUsersTab.failures.join(" | "), /users-tab-operator-oversight/);
});

test("validateOperatorAssessmentReportArtifact and assessOperatorAssessmentReports validate PDF, CSV, JSON, and XLSX", () => {
  const payload = buildValidOperatorAssessmentPayload();
  const pdfBytes = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "ascii");
  const csvBytes = Buffer.from("Username,Account Status,Total Actions,Bulk UI Count\nop.active,ACTIVE,10,7\n", "utf8");
  const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
  const xlsxBytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(128, 0x41)]);

  assert.equal(validateOperatorAssessmentReportArtifact("PDF", pdfBytes).valid, true);
  assert.equal(validateOperatorAssessmentReportArtifact("CSV", csvBytes).valid, true);
  assert.equal(validateOperatorAssessmentReportArtifact("JSON", jsonBytes).valid, true);
  assert.equal(validateOperatorAssessmentReportArtifact("XLSX", xlsxBytes).valid, true);

  // Reject malformed artifacts
  assert.equal(validateOperatorAssessmentReportArtifact("PDF", Buffer.from("NOTPDF", "ascii")).valid, false);
  assert.equal(validateOperatorAssessmentReportArtifact("XLSX", Buffer.from("NOTZIP", "ascii")).valid, false);
  assert.equal(validateOperatorAssessmentReportArtifact("CSV", Buffer.from("SingleColumnOnly\n", "utf8")).valid, false);
  assert.equal(validateOperatorAssessmentReportArtifact("JSON", Buffer.from("{not-json", "utf8")).valid, false);
  assert.equal(validateOperatorAssessmentReportArtifact("PDF", Buffer.alloc(0)).valid, false);

  // Reject missing required format (XLSX omitted)
  const missingXlsx = assessOperatorAssessmentReports({
    executed: true,
    formats: buildValidReportFormatObservations(payload).filter((f) => f.format !== "XLSX"),
  });
  assert.equal(missingXlsx.passed, false);
  assert.deepEqual(missingXlsx.missingFormats, ["XLSX"]);

  // Reject non-200 or invalid format
  const brokenCsv = assessOperatorAssessmentReports({
    executed: true,
    formats: buildValidReportFormatObservations(payload).map((f) =>
      f.format === "CSV" ? {...f, status: 500, formatValid: false} : f,
    ),
  });
  assert.equal(brokenCsv.passed, false);
  assert.match(brokenCsv.failures.join(" | "), /report\[CSV\]/);
});

test("isReleaseAtLeast(..., 4, 2, 0) and isOperatorAssessmentRelease gate v4.2.0+ strictly while staying compatible with v4.1.x", () => {
  for (const pre42 of ["3.11.15", "3.12.0", "4.0.4", "4.1.0", "4.1.2", "4.1.3", "4.1.99", "dev", ""]) {
    assert.equal(isReleaseAtLeast(pre42, 4, 2, 0), false, `expected ${pre42} < 4.2.0`);
    assert.equal(isOperatorAssessmentRelease(pre42), false, `expected ${pre42} gated off`);
  }
  for (const v42Plus of ["4.2.0", "4.2.0-rc.1", "4.2.1", "4.3.0", "5.0.0"]) {
    assert.equal(isReleaseAtLeast(v42Plus, 4, 2, 0), true, `expected ${v42Plus} >= 4.2.0`);
    assert.equal(isOperatorAssessmentRelease(v42Plus), true, `expected ${v42Plus} enabled`);
  }
});

test("prepareBulkAdjudicationDialogForSubmit handles v4.2.0 Neutron confirmation + justification notes and no-ops on v4.1.x / narrow mocks", async () => {
  // v4.2.0 dialog with Neutron confirmation checkbox and empty Notes
  let notesValue = "";
  let neutronChecked = false;
  const v42Dialog: BulkAdjudicationDialogLike = {
    getByLabel: () => ({
      first: () => ({
        isVisible: async () => true,
        inputValue: async () => notesValue,
        fill: async (val: string) => {
          notesValue = val;
        },
      }),
    }),
    locator: (selector: string) => {
      const matches = selector.includes("neutron") ? 1 : 0;
      return {
        count: async () => matches,
        nth: () => ({
          isVisible: async () => true,
          isChecked: async () => neutronChecked,
          check: async () => {
            neutronChecked = true;
          },
          click: async () => {
            neutronChecked = true;
          },
        }),
      };
    },
  };
  const submitBtn = {
    isDisabled: async () => !neutronChecked || notesValue.trim().length === 0,
  };

  const prep42 = await prepareBulkAdjudicationDialogForSubmit(v42Dialog, {
    notes: "Authorized bulk verification on test neutron alarms",
    submitButton: submitBtn,
  });
  assert.equal(prep42.notesFilled, true);
  assert.equal(prep42.neutronConfirmationFound, true);
  assert.equal(prep42.neutronConfirmationChecked, true);
  assert.equal(prep42.submitDisabledBeforeNeutronAck, true);
  assert.equal(await submitBtn.isDisabled(), false);

  // v4.1.x dialog with no checkboxes and pre-filled notes -> clean no-op
  let existingNotes = "Already filled notes";
  const v41Dialog: BulkAdjudicationDialogLike = {
    getByLabel: () => ({
      first: () => ({
        isVisible: async () => true,
        inputValue: async () => existingNotes,
        fill: async (val: string) => {
          existingNotes = val;
        },
      }),
    }),
    locator: () => ({
      count: async () => 0,
      nth: () => {
        throw new Error("should not access nth when count is 0");
      },
    }),
  };
  const prep41 = await prepareBulkAdjudicationDialogForSubmit(v41Dialog, {
    notes: "Replacement notes should not overwrite",
  });
  assert.equal(prep41.notesFilled, false);
  assert.equal(existingNotes, "Already filled notes");
  assert.equal(prep41.neutronConfirmationFound, false);
  assert.equal(prep41.neutronConfirmationChecked, false);

  // Narrow unit-test mock without locator or getByLabel -> clean no-op
  const prepNarrow = await prepareBulkAdjudicationDialogForSubmit({}, {notes: "ignored"});
  assert.deepEqual(prepNarrow, {
    notesFilled: false,
    neutronConfirmationFound: false,
    neutronConfirmationChecked: false,
    submitDisabledBeforeNeutronAck: null,
  });
});

test("scenario wiring enforces v4.2.0 release gate, Operator Oversight UI/report checks, and BulkAdjudicationDialog compatibility", () => {
  assert.equal(OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment, "/sensorhub/oscar/diagnostics/operator-assessment");
  assert.equal(OPERATOR_ASSESSMENT_ENDPOINTS.backfill, "/sensorhub/oscar/diagnostics/operator-assessment/backfill");
  assert.equal(OPERATOR_ASSESSMENT_CSRF_HEADER, "OSCAR-Viewer");
  assert.equal(OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab, "national-tab-operator-oversight");
  assert.equal(OPERATOR_ASSESSMENT_UI_TESTIDS.usersTab, "users-tab-operator-oversight");
  assert.deepEqual([...OPERATOR_ASSESSMENT_REPORT_FORMATS], ["PDF", "CSV", "JSON", "XLSX"]);

  const diagSrc = readFileSync(resolve("src/scenarios/diagnostics.ts"), "utf8");
  assert.match(diagSrc, /isReleaseAtLeast\(this\.config\.storageExpectedRelease,\s*4,\s*2,\s*0\)/);
  assert.match(diagSrc, /assessOperatorAssessmentContract/);
  assert.match(diagSrc, /OPERATOR_ASSESSMENT_ENDPOINTS\.operatorAssessment/);
  assert.match(diagSrc, /OPERATOR_ASSESSMENT_ENDPOINTS\.backfill/);
  assert.match(diagSrc, /OPERATOR_ASSESSMENT_UI_TESTIDS\.nationalTab/);
  assert.match(diagSrc, /OPERATOR_ASSESSMENT_UI_TESTIDS\.usersTab/);

  const repSrc = readFileSync(resolve("src/scenarios/events-and-reporting.ts"), "utf8");
  assert.match(repSrc, /isReleaseAtLeast\(this\.config\.storageExpectedRelease,\s*4,\s*2,\s*0\)/);
  assert.match(repSrc, /OPERATOR_ASSESSMENT_REPORT_TYPE/);
  assert.match(repSrc, /OPERATOR_ASSESSMENT_REPORT_FORMATS/);
  assert.match(repSrc, /assessOperatorAssessmentReports/);

  const rpmSrc = readFileSync(resolve("src/scenarios/rpm-and-adjudication.ts"), "utf8");
  assert.match(rpmSrc, /prepareBulkAdjudicationDialogForSubmit/);

  const endSrc = readFileSync(resolve("src/ui-endurance.ts"), "utf8");
  assert.match(endSrc, /prepareBulkAdjudicationDialogForSubmit/);

  const tenYrSrc = readFileSync(resolve("src/ten-year-scale.ts"), "utf8");
  assert.match(tenYrSrc, /prepareBulkAdjudicationDialogForSubmit/);
});
