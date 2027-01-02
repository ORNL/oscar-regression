import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import test from "node:test";
import {loadLaneConfigOracle, REQUIRED_OPERATIONAL_VIEW_KEYS} from "../src/lane-config.js";
import {
  assessEnduranceMemoryWatchdog,
  assessPageZeroAlarmVisibility,
  assessPageZeroRefillAfterAdjudication,
  assessPageZeroReturnCutoffPreservation,
  assessScopedViewIsolation,
  buildCycleExecutionPlan,
  buildEventRowCssSelector,
  collectConSysPaginatedItems,
  compareAlarmsByViewerPriority,
  DEFAULT_OPERATOR_RECYCLE_CYCLES,
  deriveAlarmStatusFromResult,
  ENDURANCE_RECURRING_VEHICLE_IDS,
  extractAdjudicationCommandOccupancyObsId,
  extractConSysNextPath,
  extractDurableObservationIdFromRowKey,
  filterOperatorViewsForAdjudicateLanes,
  formatSpacedVehicleQueryVariant,
  INCIDENT_REPORT_FORMATS,
  isAlarmGridHydrationSettled,
  isBenignViewerConsoleError,
  isEventTableTransitionSettled,
  isSameRenderedEventRow,
  isTransientRowSelectionError,
  MAX_BULK_ADJUDICATION_ROWS,
  normalizeEnduranceVehicleId,
  parseAdjudicateLanes,
  parseEventTimestampMs,
  parsePsTreeMemoryMb,
  parseUiEnduranceCliArgs,
  pruneResolvedIncomingAlarms,
  resolveAdjudicationLanes,
  resolveEffectiveEnduranceVehicleId,
  resolveHistoricalScopedViewLanes,
  SECONDARY_INSPECTION_STATUSES,
  selectAdjudicationCandidates,
  selectRecentInScopeVehicleSearchCandidate,
  selectBestObservationForLaneOccupancy,
  shouldEnableNewestFirstFallback,
  shouldPurgePriorScopedNotification,
  shouldRecycleWallboardTab,
  UI_ENDURANCE_WORKFLOWS,
  type AlarmEventSummary,
  type RenderedEventRow,
} from "../src/ui-endurance-oracles.js";

const canonicalOracle = loadLaneConfigOracle(resolve("fixtures/oscar-50-lane-config.csv"));

function makeAlarm(overrides: Partial<AlarmEventSummary> & {observationId: string}): AlarmEventSummary {
  return {
    observationId: overrides.observationId,
    laneId: overrides.laneId ?? "Lane01",
    occupancyCount: overrides.occupancyCount ?? "100",
    startTime: overrides.startTime ?? "2026-11-03T12:00:00.000Z",
    endTime: overrides.endTime ?? "2026-11-03T12:00:05.000Z",
    status: overrides.status ?? "Gamma",
    adjudicatedIdsCount: overrides.adjudicatedIdsCount ?? 0,
  };
}

function makeRow(laneId: string, occupancyCount: string, status = "Gamma"): RenderedEventRow {
  return {
    rowKey: `${laneId}:${occupancyCount}`,
    laneId,
    occupancyCount,
    status,
    startTimeText: "11/3/2026, 12:00:00 PM",
  };
}

test("compareAlarmsByViewerPriority orders Gamma & Neutron > Neutron > Gamma and newest first", () => {
  const alarms = [
    makeAlarm({observationId: "g-old", status: "Gamma", startTime: "2026-11-03T12:00:00.000Z"}),
    makeAlarm({observationId: "gn-old", status: "Gamma & Neutron", startTime: "2026-11-03T12:00:00.000Z"}),
    makeAlarm({observationId: "n-new", status: "Neutron", startTime: "2026-11-03T12:05:00.000Z"}),
    makeAlarm({observationId: "gn-new", status: "Gamma & Neutron", startTime: "2026-11-03T12:05:00.000Z"}),
    makeAlarm({observationId: "g-new", status: "Gamma", startTime: "2026-11-03T12:05:00.000Z"}),
  ];
  const sorted = [...alarms].sort(compareAlarmsByViewerPriority);
  assert.deepEqual(
    sorted.map((a) => a.observationId),
    ["gn-new", "gn-old", "n-new", "g-new", "g-old"],
  );
});

test("deriveAlarmStatusFromResult handles category codes and boolean flags", () => {
  assert.equal(deriveAlarmStatusFromResult({gammaAlarm: true, neutronAlarm: true}), "Gamma & Neutron");
  assert.equal(deriveAlarmStatusFromResult({gammaAlarm: true, neutronAlarm: false}), "Gamma");
  assert.equal(deriveAlarmStatusFromResult({gammaAlarm: false, neutronAlarm: true}), "Neutron");
  assert.equal(deriveAlarmStatusFromResult({gammaAlarm: false, neutronAlarm: false}), "None");
  assert.equal(
    deriveAlarmStatusFromResult({alarmCategoryCode: "Neutron", gammaAlarm: false, neutronAlarm: false}),
    "Neutron",
  );
});

test("assessPageZeroAlarmVisibility distinguishes expected lower-priority overflow from dropped Page-0 alarms", () => {
  const fifteenGn: AlarmEventSummary[] = Array.from({length: 15}, (_, idx) =>
    makeAlarm({
      observationId: `gn-${idx}`,
      laneId: "Lane01",
      occupancyCount: String(100 + idx),
      status: "Gamma & Neutron",
      startTime: new Date(Date.parse("2026-11-03T12:00:00.000Z") + idx * 1000).toISOString(),
    }),
  );
  const renderedFifteenGn = fifteenGn.map((a) => makeRow(a.laneId, a.occupancyCount, a.status));

  // A new Gamma-only alarm sorts at rank 15 behind 15 Gamma & Neutron alarms: not expected on Page 0
  const gammaOnlyNew = makeAlarm({
    observationId: "gamma-16",
    laneId: "Lane02",
    occupancyCount: "999",
    status: "Gamma",
    startTime: "2026-11-03T12:10:00.000Z",
  });
  const overflowResult = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: fifteenGn,
    newlyArrivedEvents: [gammaOnlyNew],
    renderedRows: renderedFifteenGn,
  });
  assert.equal(overflowResult.passed, true);
  assert.equal(overflowResult.expectedOnPageZero.length, 0);

  // A new Gamma & Neutron alarm has newest timestamp so it MUST enter Page 0 at rank 0
  const gnNew = makeAlarm({
    observationId: "gn-newest",
    laneId: "Lane03",
    occupancyCount: "1000",
    status: "Gamma & Neutron",
    startTime: "2026-11-03T12:10:00.000Z",
  });
  const missingResult = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: fifteenGn,
    newlyArrivedEvents: [gnNew],
    renderedRows: renderedFifteenGn,
  });
  assert.equal(missingResult.passed, false);
  assert.equal(missingResult.missingFromDom.length, 1);
  assert.equal(missingResult.missingFromDom[0]?.observationId, "gn-newest");

  const presentResult = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: fifteenGn,
    newlyArrivedEvents: [gnNew],
    renderedRows: [makeRow("Lane03", "1000", "Gamma & Neutron"), ...renderedFifteenGn.slice(0, 14)],
  });
  assert.equal(presentResult.passed, true);
  assert.equal(presentResult.matchedInDom.length, 1);

  // Even if ConSys snapshot is partial, 15 rendered Neutron rows in DOM prevent false Gamma failure
  const renderedFifteenNeutron = Array.from({length: 15}, (_, idx) =>
    makeRow("Lane10", String(200 + idx), "Neutron"),
  );
  const partialSnapshotResult = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: [],
    newlyArrivedEvents: [gammaOnlyNew],
    renderedRows: renderedFifteenNeutron,
  });
  assert.equal(partialSnapshotResult.passed, true);
  assert.equal(partialSnapshotResult.expectedOnPageZero.length, 0);

  // Same-second sub-second tie at row 15: DOM toLocaleString() drops milliseconds (.000s vs .620s)
  const sameSecondDomRows: RenderedEventRow[] = Array.from({length: 15}, (_, idx) => ({
    rowKey: `Lane20:${300 + idx}`,
    laneId: "Lane20",
    occupancyCount: String(300 + idx),
    status: "Gamma",
    startTimeText: "11/3/2026, 12:10:00 PM",
    startTimeMs: Date.parse("2026-11-03T12:10:00.000Z"),
  }));
  const sameSecondGammaArrival = makeAlarm({
    observationId: "gamma-same-second",
    laneId: "Lane21",
    occupancyCount: "901",
    status: "Gamma",
    startTime: "2026-11-03T12:10:00.620Z",
  });
  const sameSecondTieResult = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: [],
    newlyArrivedEvents: [sameSecondGammaArrival],
    renderedRows: sameSecondDomRows,
  });
  assert.equal(sameSecondTieResult.passed, true);
  assert.equal(sameSecondTieResult.expectedOnPageZero.length, 0);
});

test("assessScopedViewIsolation passes exact membership and flags leaked cards, rows, and notifications", () => {
  const eastLanes = canonicalOracle.lanesByView.get("east-gate") ?? [];
  assert.equal(eastLanes.length, 10);

  const clean = assessScopedViewIsolation({
    viewKey: "east-gate",
    oracle: canonicalOracle,
    renderedCardLanes: eastLanes,
    renderedTableRows: [makeRow("Lane01", "501"), makeRow("Lane10", "502")],
    notifications: [
      {tag: "alarm-notification-node-1", laneId: "Lane02", viewKey: "east-gate"},
    ],
  });
  assert.equal(clean.passed, true);

  const leaked = assessScopedViewIsolation({
    viewKey: "east-gate",
    oracle: canonicalOracle,
    renderedCardLanes: [...eastLanes.slice(0, 9), "Lane25"],
    renderedTableRows: [makeRow("Lane01", "501"), makeRow("Lane42", "509")],
    notifications: [
      {tag: "alarm-notification-node-2", laneId: "Lane33", viewKey: "west-gate"},
    ],
  });
  assert.equal(leaked.passed, false);
  assert.deepEqual(leaked.missingCardLanes, ["Lane10"]);
  assert.deepEqual(leaked.unexpectedCardLanes, ["Lane25"]);
  assert.deepEqual(leaked.outOfScopeTableLanes, ["Lane42"]);
  assert.deepEqual(leaked.outOfScopeNotificationLanes, ["Lane33"]);
  assert.equal(leaked.mismatchedNotificationViews.length, 1);
});

test("selectAdjudicationCandidates excludes reserved lane, out-of-scope lanes, and caps bulk count at 2", () => {
  const rows = [
    makeRow("Lane50", "101"),
    makeRow("Lane15", "102"),
    makeRow("Lane02", "103"),
    makeRow("Lane02", "103"),
    makeRow("Lane05", "104"),
    makeRow("Lane07", "105"),
  ];
  const eastAllowed = new Set(canonicalOracle.lanesByView.get("east-gate") ?? []);
  const selected = selectAdjudicationCandidates({
    rows,
    reservedLaneLabel: "Lane50",
    allowedLanes: eastAllowed,
    recentlyAdjudicatedKeys: new Set(["Lane02#103"]),
    count: 1,
  });
  assert.equal(selected.length, 1);
  assert.equal(selected[0]?.laneId, "Lane05");

  const bulkPair = selectAdjudicationCandidates({
    rows,
    reservedLaneLabel: "Lane50",
    count: MAX_BULK_ADJUDICATION_ROWS,
  });
  assert.equal(bulkPair.length, 2);
  assert.deepEqual(
    bulkPair.map((r) => `${r.laneId}#${r.occupancyCount}`),
    ["Lane15#102", "Lane02#103"],
  );

  assert.throws(() =>
    selectAdjudicationCandidates({
      rows,
      reservedLaneLabel: "Lane50",
      count: 3,
    }),
  );
});

test("buildCycleExecutionPlan rotates across all workflows, operational views, inspections, and isotope modes", () => {
  const workflows = new Set<string>();
  const scopedViews = new Set<string>();
  const inspections = new Set<string>();
  const isotopeModes = new Set<string>();
  const detailQrModes = new Set<string>();

  for (let i = 0; i < 28; i++) {
    const plan = buildCycleExecutionPlan({
      cycleIndex: i,
      runTag: "TEST01",
      configuredViews: REQUIRED_OPERATIONAL_VIEW_KEYS,
      scopedHoldCycles: 4,
    });
    workflows.add(plan.workflow);
    scopedViews.add(plan.scopedWatcherViewKey);
    inspections.add(plan.secondaryInspection);
    isotopeModes.add(plan.isotopePlan.mode);
    if (plan.workflow === "pwa-notification-detail" || plan.workflow === "event-log-filter-detail") {
      detailQrModes.add(plan.qrClearMode);
    }
    assert.equal(plan.vehicleId, "");
    assert.equal(plan.normalizedVehicleId, "");
    assert.ok((INCIDENT_REPORT_FORMATS as readonly string[]).includes(plan.incidentReportFormat));
    assert.match(plan.notes, /run=TEST01, cycle=\d{5}\)$/);
  }

  assert.deepEqual([...workflows].sort(), [...UI_ENDURANCE_WORKFLOWS].sort());
  assert.deepEqual([...scopedViews].sort(), [...REQUIRED_OPERATIONAL_VIEW_KEYS].sort());
  assert.deepEqual([...inspections].sort(), [...SECONDARY_INSPECTION_STATUSES].sort());
  assert.deepEqual([...isotopeModes].sort(), ["multi", "single", "unknown-exclusivity"]);
  assert.deepEqual([...detailQrModes].sort(), ["clear-all-in-dialog", "delete-in-form"]);
});

test("resolveEffectiveEnduranceVehicleId uses OCR auto-fill or OCR chip only and never assigns synthetic fleet IDs", () => {
  const fromOcr = resolveEffectiveEnduranceVehicleId("EGHU 967470 0");
  assert.deepEqual(fromOcr, {
    vehicleId: "EGHU 967470 0",
    normalizedVehicleId: "EGHU9674700",
    preservedOcr: true,
    source: "ocr-autofill",
  });

  const fromChip = resolveEffectiveEnduranceVehicleId("", "csqu 305438-3");
  assert.deepEqual(fromChip, {
    vehicleId: "csqu 305438-3",
    normalizedVehicleId: "CSQU3054383",
    preservedOcr: true,
    source: "ocr-chip",
  });

  const noOcr = resolveEffectiveEnduranceVehicleId("", "");
  assert.deepEqual(noOcr, {
    vehicleId: "",
    normalizedVehicleId: "",
    preservedOcr: false,
    source: "none",
  });

  assert.equal(formatSpacedVehicleQueryVariant("CSQU3054383"), "csqu 305438-3");
  assert.equal(formatSpacedVehicleQueryVariant("TN8842B"), "tn-8842B");
  assert.ok(ENDURANCE_RECURRING_VEHICLE_IDS.length >= 1000);
});

test("parseUiEnduranceCliArgs defaults to 4 bounded cycles and supports continuous daemon flags", () => {
  const boundedDefault = parseUiEnduranceCliArgs([], {});
  assert.equal(boundedDefault.maxCycles, 4);
  assert.equal(boundedDefault.scopedHoldCycles, 1);
  assert.equal(boundedDefault.operatorRecycleCycles, DEFAULT_OPERATOR_RECYCLE_CYCLES);
  assert.equal(boundedDefault.readOnlyWallboard, false);
  assert.equal(boundedDefault.includeReservedLane, false);

  const daemon = parseUiEnduranceCliArgs(
    [
      "--continuous",
      "--interval-ms",
      "15000",
      "--scoped-hold-cycles",
      "6",
      "--operator-recycle-cycles",
      "10",
    ],
    {},
  );
  assert.equal(daemon.maxCycles, undefined);
  assert.equal(daemon.durationSeconds, undefined);
  assert.equal(daemon.cycleIntervalMs, 15_000);
  assert.equal(daemon.scopedHoldCycles, 6);
  assert.equal(daemon.operatorRecycleCycles, 10);

  assert.throws(() => parseUiEnduranceCliArgs(["--unknown-flag"], {}));
  assert.throws(() => parseUiEnduranceCliArgs(["--max-cycles", "0"], {}));
});

test("buildCycleExecutionPlan schedules periodic operator tab recycling without recycling cycle 0", () => {
  const c0 = buildCycleExecutionPlan({
    cycleIndex: 0,
    runTag: "MEM01",
    scopedHoldCycles: 4,
    operatorRecycleCycles: 12,
  });
  const c11 = buildCycleExecutionPlan({
    cycleIndex: 11,
    runTag: "MEM01",
    scopedHoldCycles: 4,
    operatorRecycleCycles: 12,
  });
  const c12 = buildCycleExecutionPlan({
    cycleIndex: 12,
    runTag: "MEM01",
    scopedHoldCycles: 4,
    operatorRecycleCycles: 12,
  });
  assert.equal(c0.recycleOperatorTab, false);
  assert.equal(c11.recycleOperatorTab, false);
  assert.equal(c12.recycleOperatorTab, true);
});

test("isBenignViewerConsoleError filters offline WebID DRF noise while keeping Service Worker errors fatal", () => {
  assert.equal(
    isBenignViewerConsoleError("Failed to fetch DRF values: TypeError: Failed to fetch"),
    true,
  );
  assert.equal(
    isBenignViewerConsoleError("Failed to load resource: net::ERR_CONNECTION_RESET"),
    true,
  );
  assert.equal(
    isBenignViewerConsoleError("Service Worker registration failed: SecurityError"),
    false,
  );
  assert.equal(
    isBenignViewerConsoleError("Uncaught TypeError: Cannot read properties of undefined"),
    false,
  );
});

test("shouldPurgePriorScopedNotification purges prior scoped views while preserving unscoped and active views", () => {
  assert.equal(shouldPurgePriorScopedNotification("exit", "east-gate"), true);
  assert.equal(shouldPurgePriorScopedNotification("west-gate", "east-gate"), true);
  assert.equal(shouldPurgePriorScopedNotification("east-gate", "east-gate"), false);
  assert.equal(shouldPurgePriorScopedNotification(null, "east-gate"), false);
  assert.equal(shouldPurgePriorScopedNotification(undefined, "east-gate"), false);
  assert.equal(shouldPurgePriorScopedNotification("", "east-gate"), false);
});

test("isAlarmGridHydrationSettled prevents premature return during cold 7th-view tab recycle discovery", () => {
  // Early observation probe finished >800ms ago, but scoped LaneStatus cards are still hydrating (0/10): must NOT settle.
  assert.equal(
    isAlarmGridHydrationSettled({
      seenObsRequests: 1,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_000,
      nowMs: 2_500,
      renderedCardCount: 0,
      expectedCardCount: 10,
      cardsReadyAtMs: null,
      gridLoadingIndicators: 0,
    }),
    false,
  );

  // Cards just finished hydrating (10/10 at t=2_400), quiet window since cardsReadyAtMs not yet elapsed: must NOT settle.
  assert.equal(
    isAlarmGridHydrationSettled({
      seenObsRequests: 2,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_500,
      nowMs: 2_900,
      renderedCardCount: 10,
      expectedCardCount: 10,
      cardsReadyAtMs: 2_400,
      gridLoadingIndicators: 0,
    }),
    false,
  );

  // DataGrid spinner still visible even after quiet window: must NOT settle.
  assert.equal(
    isAlarmGridHydrationSettled({
      seenObsRequests: 4,
      inFlightObsRequests: 0,
      lastObsEventMs: 2_500,
      nowMs: 3_500,
      renderedCardCount: 10,
      expectedCardCount: 10,
      cardsReadyAtMs: 2_400,
      gridLoadingIndicators: 1,
    }),
    false,
  );

  // Cards hydrated, zero in-flight requests, zero grid spinners, and >=800ms elapsed after both cardsReadyAtMs and lastObsEventMs: settled.
  assert.equal(
    isAlarmGridHydrationSettled({
      seenObsRequests: 4,
      inFlightObsRequests: 0,
      lastObsEventMs: 2_600,
      nowMs: 3_450,
      renderedCardCount: 10,
      expectedCardCount: 10,
      cardsReadyAtMs: 2_400,
      gridLoadingIndicators: 0,
    }),
    true,
  );
});

test("buildEventRowCssSelector matches both upgraded durable observationId rowKey and pre-resolution MQTT rowKey", () => {
  const mqttRowKey = "Local Node\u001fLane21\u001f2026-11-04T13:49:01.183Z\u001f2026-11-04T13:49:07.216Z";
  assert.equal(
    buildEventRowCssSelector(mqttRowKey, "0jmb179t"),
    '.MuiDataGrid-row[data-id="Local Node\u001f0jmb179t"], .MuiDataGrid-row[data-id="Local Node\u001fLane21\u001f2026-11-04T13:49:01.183Z\u001f2026-11-04T13:49:07.216Z"]',
  );

  // Already-durable REST rowKey does not duplicate the selector
  assert.equal(
    buildEventRowCssSelector("Local Node\u001f0jmb179t", "0jmb179t"),
    '.MuiDataGrid-row[data-id="Local Node\u001f0jmb179t"]',
  );
});

test("extractConSysNextPath rewrites upstream proxy origins onto relative /sensorhub/api/ paths and rejects off-API links", () => {
  assert.equal(
    extractConSysNextPath([
      {rel: "self", href: "http://192.0.2.57:8282/sensorhub/api/datastreams?limit=1000"},
      {rel: "next", href: "http://192.0.2.57:8282/sensorhub/api/datastreams?limit=1000&offset=1000"},
    ]),
    "/sensorhub/api/datastreams?limit=1000&offset=1000",
  );
  assert.equal(
    extractConSysNextPath([{rel: "next", href: "/sensorhub/api/systems?limit=500&offset=500"}]),
    "/sensorhub/api/systems?limit=500&offset=500",
  );
  assert.equal(
    extractConSysNextPath([{rel: "next", href: "https://example.invalid/other/path?offset=1000"}]),
    null,
  );
  assert.equal(extractConSysNextPath([{rel: "prev", href: "/sensorhub/api/datastreams?offset=0"}]), null);
  assert.equal(extractConSysNextPath(undefined), null);
});

test("collectConSysPaginatedItems gathers all datastream pages across >1000-stream 50-lane + multi-camera topologies", async () => {
  const seenPaths: string[] = [];
  const items = await collectConSysPaginatedItems<{id: string; lane: string}>(
    "/sensorhub/api/datastreams?limit=1000",
    async (path) => {
      seenPaths.push(path);
      if (path === "/sensorhub/api/datastreams?limit=1000") {
        return {
          items: [
            {id: "ds-lane01", lane: "Lane01"},
            {id: "ds-lane47", lane: "Lane47"},
          ],
          links: [{rel: "next", href: "http://192.0.2.57:8282/sensorhub/api/datastreams?limit=1000&offset=1000"}],
        };
      }
      if (path === "/sensorhub/api/datastreams?limit=1000&offset=1000") {
        return {
          items: [
            {id: "ds-lane13", lane: "Lane13"},
            {id: "ds-lane18", lane: "Lane18"},
            {id: "ds-lane28", lane: "Lane28"},
          ],
        };
      }
      throw new Error(`Unexpected path ${path}`);
    },
  );

  assert.deepEqual(seenPaths, [
    "/sensorhub/api/datastreams?limit=1000",
    "/sensorhub/api/datastreams?limit=1000&offset=1000",
  ]);
  assert.deepEqual(
    items.map((item) => item.lane),
    ["Lane01", "Lane47", "Lane13", "Lane18", "Lane28"],
  );
});

test("collectConSysPaginatedItems stops on duplicate next links and fails closed when maxPages is exceeded", async () => {
  const loopItems = await collectConSysPaginatedItems<number>(
    "/sensorhub/api/datastreams?limit=10",
    async () => ({
      items: [1],
      links: [{rel: "next", href: "/sensorhub/api/datastreams?limit=10"}],
    }),
  );
  assert.deepEqual(loopItems, [1]);

  await assert.rejects(
    () =>
      collectConSysPaginatedItems<number>(
        "/sensorhub/api/datastreams?limit=1&offset=0",
        async (path) => {
          const offset = Number(new URL(path, "https://oscar.invalid").searchParams.get("offset") ?? "0");
          return {
            items: [offset],
            links: [{rel: "next", href: `/sensorhub/api/datastreams?limit=1&offset=${offset + 1}`}],
          };
        },
        3,
      ),
    /exceeded maxPages=3/,
  );
});

test("assessPageZeroRefillAfterAdjudication requires Page 0 to refill from Page 1+ when totalCount > pageSize", () => {
  // 40 total alarms, 2 bulk-adjudicated -> Page 0 must refill back to 15 rows (not shrink to 13)
  const refilled = assessPageZeroRefillAfterAdjudication({
    totalCountBefore: 40,
    adjudicatedCount: 2,
    visibleRowsAfter: 15,
  });
  assert.equal(refilled.passed, true);
  assert.equal(refilled.expectedVisibleOnPageZero, 15);

  const drained = assessPageZeroRefillAfterAdjudication({
    totalCountBefore: 40,
    adjudicatedCount: 2,
    visibleRowsAfter: 13,
  });
  assert.equal(drained.passed, false);

  // When only 8 total alarms exist and 1 is adjudicated, 7 visible rows is expected
  const smallTable = assessPageZeroRefillAfterAdjudication({
    totalCountBefore: 8,
    adjudicatedCount: 1,
    visibleRowsAfter: 7,
  });
  assert.equal(smallTable.passed, true);
  assert.equal(smallTable.expectedVisibleOnPageZero, 7);
});

test("assessPageZeroReturnCutoffPreservation verifies cutoff advancement and new alarm visibility after Page 1 -> Page 0 return", () => {
  const initialCutoff = "2026-11-08T12:00:00.000Z";
  const arrivalTime = "2026-11-08T12:05:00.000Z";
  const advancedCutoff = "2026-11-08T12:05:02.000Z";

  const preserved = assessPageZeroReturnCutoffPreservation({
    initialCutoffIso: initialCutoff,
    liveArrivalTimeIso: arrivalTime,
    returnedPageZeroQueryUrls: [
      `https://oscar.invalid/sensorhub/api/observations?resultTime=..%2F${encodeURIComponent(advancedCutoff)}&offset=0&limit=15`,
    ],
    renderedRowsOnReturn: [makeRow("Lane03", "777", "Neutron"), makeRow("Lane01", "100", "Gamma")],
    expectedArrival: {laneId: "Lane03", occupancyCount: "777"},
  });
  assert.equal(preserved.passed, true);
  assert.equal(preserved.cutoffAdvanced, true);
  assert.equal(preserved.arrivalVisibleOnPageZero, true);

  // Stale mount-time cutoff fails
  const stale = assessPageZeroReturnCutoffPreservation({
    initialCutoffIso: initialCutoff,
    liveArrivalTimeIso: arrivalTime,
    returnedPageZeroQueryUrls: [
      `https://oscar.invalid/sensorhub/api/observations?resultTime=..%2F${encodeURIComponent(initialCutoff)}&offset=0&limit=15`,
    ],
    renderedRowsOnReturn: [makeRow("Lane01", "100", "Gamma")],
    expectedArrival: {laneId: "Lane03", occupancyCount: "777"},
  });
  assert.equal(stale.passed, false);
  assert.equal(stale.cutoffAdvanced, false);
  assert.equal(stale.arrivalVisibleOnPageZero, false);
});

test("isEventTableTransitionSettled blocks premature reads while Page 1 -> Page 0 fetch is in flight and allows prefetch cache hits", () => {
  // Synchronously after clicking Previous Page: pagination text already shows 1–15 of 133,
  // but React has not yet committed new rows or finished fetchPage(0) -> must NOT settle.
  assert.equal(
    isEventTableTransitionSettled({
      displayedRowsText: "1–15 of 133",
      expectedDisplayedRows: /^1[–-]/,
      seenObsRequests: 0,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_000,
      actionCompletedAtMs: 1_000,
      nowMs: 1_050,
      gridLoadingIndicators: 0,
      rowsChanged: false,
    }),
    false,
  );

  // fetchPage(0) is in flight or loading overlay is visible -> must NOT settle.
  assert.equal(
    isEventTableTransitionSettled({
      displayedRowsText: "1–15 of 133",
      expectedDisplayedRows: /^1[–-]/,
      seenObsRequests: 1,
      inFlightObsRequests: 1,
      lastObsEventMs: 1_100,
      actionCompletedAtMs: 1_000,
      nowMs: 1_900,
      gridLoadingIndicators: 1,
      rowsChanged: false,
    }),
    false,
  );

  // fetchPage(0) just completed, quiet window (< 350ms) not yet elapsed -> must NOT settle.
  assert.equal(
    isEventTableTransitionSettled({
      displayedRowsText: "1–15 of 133",
      expectedDisplayedRows: /^1[–-]/,
      seenObsRequests: 1,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_400,
      actionCompletedAtMs: 1_000,
      nowMs: 1_650,
      gridLoadingIndicators: 0,
      rowsChanged: true,
    }),
    false,
  );

  // fetchPage(0) completed, zero overlays/spinners, quiet window >= 350ms -> settled.
  assert.equal(
    isEventTableTransitionSettled({
      displayedRowsText: "1–15 of 133",
      expectedDisplayedRows: /^1[–-]/,
      seenObsRequests: 1,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_400,
      actionCompletedAtMs: 1_000,
      nowMs: 1_800,
      gridLoadingIndicators: 0,
      rowsChanged: true,
    }),
    true,
  );

  // PrefetchNextPage memory hit on Page 0 -> Page 1: zero network requests, rows changed, >= 250ms -> settled.
  assert.equal(
    isEventTableTransitionSettled({
      displayedRowsText: "16–30 of 133",
      expectedDisplayedRows: /^16[–-]/,
      seenObsRequests: 0,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_000,
      actionCompletedAtMs: 1_000,
      nowMs: 1_300,
      gridLoadingIndicators: 0,
      rowsChanged: true,
    }),
    true,
  );

  // Wrong pagination text never settles even when idle.
  assert.equal(
    isEventTableTransitionSettled({
      displayedRowsText: "16–30 of 133",
      expectedDisplayedRows: /^1[–-]/,
      seenObsRequests: 1,
      inFlightObsRequests: 0,
      lastObsEventMs: 1_000,
      actionCompletedAtMs: 1_000,
      nowMs: 2_500,
      gridLoadingIndicators: 0,
      rowsChanged: true,
    }),
    false,
  );
});

test("shouldEnableNewestFirstFallback triggers only when reserved-lane rows crowd Page 0 while later pages exist", () => {
  const fifteenLane50 = Array.from({length: 15}, (_, idx) => makeRow("Lane50", String(idx + 1), "Neutron"));
  const fourteenLane50OneLane48 = [...fifteenLane50.slice(0, 14), makeRow("Lane48", "901", "Gamma")];
  const twoNonReserved = [
    makeRow("Lane47", "896", "Gamma"),
    makeRow("Lane46", "834", "Gamma"),
    ...fifteenLane50.slice(0, 13),
  ];

  // Page 0 completely filled by reserved Lane50 while totalRowCount=185 > 15 -> toggle Newest first.
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: fifteenLane50,
      reservedLaneLabel: "Lane50",
      requiredCount: 2,
      totalRowCount: 185,
      newestFirstActive: false,
    }),
    true,
  );

  // Only 1 non-reserved row on Page 0 when bulk needs 2 -> toggle Newest first.
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: fourteenLane50OneLane48,
      reservedLaneLabel: "Lane50",
      requiredCount: 2,
      totalRowCount: 133,
      newestFirstActive: false,
    }),
    true,
  );

  // Already have >= 2 non-reserved rows on Page 0 -> stay in default priority sort.
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: twoNonReserved,
      reservedLaneLabel: "Lane50",
      requiredCount: 2,
      totalRowCount: 185,
      newestFirstActive: false,
    }),
    false,
  );

  // Already in Newest first mode -> do not toggle back off.
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: fifteenLane50,
      reservedLaneLabel: "Lane50",
      requiredCount: 2,
      totalRowCount: 185,
      newestFirstActive: true,
    }),
    false,
  );

  // No later pages beyond Page 0 (totalRowCount === 15) -> toggling cannot surface more rows.
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: fifteenLane50,
      reservedLaneLabel: "Lane50",
      requiredCount: 2,
      totalRowCount: 15,
      newestFirstActive: false,
    }),
    false,
  );
});

test("isTransientRowSelectionError recognizes DataGrid detachment, overlay interception, and row-id timeout errors", () => {
  assert.equal(
    isTransientRowSelectionError("TimeoutError: locator.check: element was detached from the DOM, retrying"),
    true,
  );
  assert.equal(
    isTransientRowSelectionError("<div class=\"MuiDataGrid-overlay\"> intercepts pointer events"),
    true,
  );
  assert.equal(
    isTransientRowSelectionError("waiting for element to be visible, enabled and stable\n- element is not stable"),
    true,
  );
  assert.equal(
    isTransientRowSelectionError(
      "TimeoutError: locator.check: Timeout 10000ms exceeded.\nwaiting for locator('.MuiDataGrid-row[data-id=\"Local Node\\u001f0jhaspo\"]')",
    ),
    true,
  );
  assert.equal(
    isTransientRowSelectionError("Bulk Adjudicate 2 button should start disabled before selecting code"),
    false,
  );
});

test("full regression adjudication scenario exercises Dashboard bounded 2-row bulk adjudication with settled pagination and alarm-media tracking", () => {
  const scenarios = readFileSync(resolve("src/scenarios/rpm-and-adjudication.ts"), "utf8");
  const adjStart = scenarios.indexOf("export async function adjudicationAndAlarmTransfer");
  const bulkStart = scenarios.indexOf("export async function verifyBoundedBulkAdjudicationOnDashboard", adjStart);
  const nextMethod = scenarios.indexOf("export async function extendedOccupancy", bulkStart);
  assert.ok(adjStart >= 0 && bulkStart > adjStart && nextMethod > bulkStart);

  const adjBody = scenarios.slice(adjStart, bulkStart);
  assert.match(adjBody, /await this\.verifyBoundedBulkAdjudicationOnDashboard\(page, readObservationAdjudicatedIds\)/);

  const helpersSource = readFileSync(new URL("../src/scenarios/helpers.ts", import.meta.url), "utf8");
  assert.match(helpersSource, /export function createSettledDataGridHelper/);
  assert.match(helpersSource, /isEventTableTransitionSettled/);

  const bulkBody = scenarios.slice(bulkStart, nextMethod);
  assert.match(bulkBody, /triggerAlarm\("neutron", "adjudication"\)/);
  assert.match(bulkBody, /captureAlarmMedia\(page, eventId, "neutron"/);
  assert.match(bulkBody, /createSettledDataGridHelper/);
  assert.match(bulkBody, /toolbar-sort-time-only/);
  assert.match(bulkBody, /Adjudicate 2 selected/);
  assert.match(bulkBody, /clear selection/i);
  assert.match(bulkBody, /This will adjudicate the 2 individually selected events\./);
  assert.match(bulkBody, /2 succeeded; 0 failed\./);
  assert.match(bulkBody, /assessPageZeroRefillAfterAdjudication/);
  assert.match(bulkBody, /state\.ids\.includes\("code:9"\)/);

  const provenanceStart = scenarios.indexOf("async function verifyLiveBulkProvenanceAndNeutronGuardrail(");
  assert.ok(provenanceStart > bulkStart);
  const provenanceBody = scenarios.slice(provenanceStart);
  assert.match(provenanceBody, /createSettledDataGridHelper\(page,\s*"\/event-log"\)/);
  assert.match(provenanceBody, /grid\.runSettledGridAction/);
  assert.match(provenanceBody, /grid\.checkTargetRow/);
});

test("parseEventTimestampMs parses ISO-8601, US locale, and compact two-span EventTable timestamps", () => {
  const iso = "2026-11-21T14:32:10.456Z";
  assert.equal(parseEventTimestampMs(iso), Date.parse(iso));

  const localDate = new Date(2026, 10, 21, 9, 32, 10).getTime();
  assert.equal(parseEventTimestampMs("11/21/2026, 9:32:10 AM"), localDate);
  assert.equal(parseEventTimestampMs("11/21/2026, 9:32:10\u202fAM"), localDate);
  assert.equal(parseEventTimestampMs("9:32:10 AM11/21/2026"), localDate);
  assert.equal(parseEventTimestampMs("9:32:10\u202fAM11/21/2026"), localDate);
  assert.equal(parseEventTimestampMs("9:32:10 AM 11/21/2026"), localDate);
  assert.equal(parseEventTimestampMs("09:32:1011/21/2026"), localDate);
  assert.equal(Number.isNaN(parseEventTimestampMs("")), true);
  assert.equal(Number.isNaN(parseEventTimestampMs("not-a-date")), true);
});

test("selectBestObservationForLaneOccupancy disambiguates 10-year duplicate (laneId, occupancyCount) rows by startTime, status, and unadjudicated state", () => {
  // Real Ubuntu 10-year soak Cycle 5 collision: Lane37#46 has a newer Gamma (2026-11-23) returned
  // first by order=desc and an older Neutron (2026-11-21) rendered first by priority sort on Page 0.
  const newerGamma = makeAlarm({
    observationId: "0is9hhthec",
    laneId: "Lane37",
    occupancyCount: "46",
    startTime: "2026-11-23T18:10:05.250Z",
    status: "Gamma",
    adjudicatedIdsCount: 0,
  });
  const olderNeutron = makeAlarm({
    observationId: "0itsped9ec",
    laneId: "Lane37",
    occupancyCount: "46",
    startTime: "2026-11-21T14:32:10.456Z",
    status: "Neutron",
    adjudicatedIdsCount: 0,
  });
  const year2021Gamma = makeAlarm({
    observationId: "0old2021gm",
    laneId: "Lane37",
    occupancyCount: "46",
    startTime: "2021-06-15T10:00:00.000Z",
    status: "Gamma",
    adjudicatedIdsCount: 1,
  });

  // 1. Rendered local startTime + Neutron status selects 0itsped9ec instead of newest 0is9hhthec.
  const localNeutronDate = new Date(olderNeutron.startTime);
  const renderedLocalStart = `${localNeutronDate.toLocaleDateString("en-US")}, ${localNeutronDate.toLocaleTimeString("en-US")}`;
  const matchedByLocaleAndStatus = selectBestObservationForLaneOccupancy({
    candidates: [newerGamma, olderNeutron, year2021Gamma],
    laneId: "Lane37",
    occupancyCount: "46",
    expectedStartTime: renderedLocalStart,
    expectedStatus: "Neutron",
    preferUnadjudicated: true,
  });
  assert.equal(matchedByLocaleAndStatus?.observationId, "0itsped9ec");

  // 2. Compact two-span timestamp text (no whitespace between time and date) also selects 0itsped9ec.
  const compactStart = `${localNeutronDate.toLocaleTimeString("en-US")}${localNeutronDate.toLocaleDateString("en-US")}`;
  const matchedByCompactStart = selectBestObservationForLaneOccupancy({
    candidates: [newerGamma, olderNeutron, year2021Gamma],
    laneId: "Lane37",
    occupancyCount: "46",
    expectedStartTime: compactStart,
    expectedStatus: "Neutron",
  });
  assert.equal(matchedByCompactStart?.observationId, "0itsped9ec");

  // 3. Even without startTime, expectedStatus="Neutron" disambiguates against newer Gamma.
  const matchedByStatusOnly = selectBestObservationForLaneOccupancy({
    candidates: [newerGamma, olderNeutron, year2021Gamma],
    laneId: "Lane37",
    occupancyCount: "46",
    expectedStatus: "Neutron",
  });
  assert.equal(matchedByStatusOnly?.observationId, "0itsped9ec");

  // 4. Same status ("Gamma") across different years (2021 vs 2026): tight startTime tolerance wins
  // even when the 2021 row is already adjudicated and the 2026 row is unadjudicated.
  const matchedHistoricalYear = selectBestObservationForLaneOccupancy({
    candidates: [newerGamma, olderNeutron, year2021Gamma],
    laneId: "Lane37",
    occupancyCount: "46",
    expectedStartTime: "2021-06-15T10:00:25.000Z",
    expectedStatus: "Gamma",
    preferUnadjudicated: true,
  });
  assert.equal(matchedHistoricalYear?.observationId, "0old2021gm");

  // 5. Same status & no startTime: preferUnadjudicated=true prefers open alarm over newer adjudicated alarm.
  const newerAdjudicatedGamma = makeAlarm({
    observationId: "0newestadj",
    laneId: "Lane37",
    occupancyCount: "46",
    startTime: "2026-11-25T12:00:00.000Z",
    status: "Gamma",
    adjudicatedIdsCount: 1,
  });
  const matchedUnadjudicated = selectBestObservationForLaneOccupancy({
    candidates: [newerAdjudicatedGamma, newerGamma],
    laneId: "Lane37",
    occupancyCount: "46",
    expectedStatus: "Gamma",
    preferUnadjudicated: true,
  });
  assert.equal(matchedUnadjudicated?.observationId, "0is9hhthec");

  // 6. When preferUnadjudicated=false and no startTime is given, falls back to newest.
  const fallbackNewest = selectBestObservationForLaneOccupancy({
    candidates: [newerAdjudicatedGamma, newerGamma],
    laneId: "Lane37",
    occupancyCount: "46",
    expectedStatus: "Gamma",
    preferUnadjudicated: false,
  });
  assert.equal(fallbackNewest?.observationId, "0newestadj");
});

test("extractAdjudicationCommandOccupancyObsId and row identity helpers handle QuickView POST commands and colliding counts", () => {
  const cmdUrl = "https://portal.example.test/sensorhub/api/controlstreams/cs-lane37-adj/commands";
  const body = JSON.stringify({
    parameters: {
      feedback: "Code 9 note",
      adjudicationCode: 9,
      occupancyObsId: "0itsped9ec",
      vehicleId: "",
    },
  });
  assert.equal(extractAdjudicationCommandOccupancyObsId(cmdUrl, "POST", body), "0itsped9ec");
  assert.equal(extractAdjudicationCommandOccupancyObsId(cmdUrl, "GET", body), null);
  assert.equal(
    extractAdjudicationCommandOccupancyObsId("https://portal.example.test/sensorhub/api/observations", "POST", body),
    null,
  );
  assert.equal(
    extractAdjudicationCommandOccupancyObsId(cmdUrl, "POST", JSON.stringify({parameters: {occupancyObsId: ""}})),
    null,
  );
  assert.equal(extractAdjudicationCommandOccupancyObsId(cmdUrl, "POST", "not-json"), null);

  assert.equal(extractDurableObservationIdFromRowKey("Local Node\u001f0itsped9ec"), "0itsped9ec");
  assert.equal(
    extractDurableObservationIdFromRowKey("Local Node\u001fLane37\u001f2026-11-21T14:32:10Z\u001f2026-11-21T14:32:16Z"),
    "",
  );

  const rowNeutron: RenderedEventRow = {
    rowKey: "Local Node\u001f0itsped9ec",
    laneId: "Lane37",
    occupancyCount: "46",
    status: "Neutron",
    startTimeText: "11/21/2026, 9:32:10 AM",
  };
  const rowGamma: RenderedEventRow = {
    rowKey: "Local Node\u001f0is9hhthec",
    laneId: "Lane37",
    occupancyCount: "46",
    status: "Gamma",
    startTimeText: "11/23/2026, 1:10:05 PM",
  };
  assert.equal(isSameRenderedEventRow(rowNeutron, rowNeutron, "0itsped9ec"), true);
  assert.equal(isSameRenderedEventRow(rowGamma, rowNeutron, "0itsped9ec"), false);

  // Authoritative obs:<id> exclusion skips 0itsped9ec while keeping colliding Lane37#46 0is9hhthec eligible.
  const remaining = selectAdjudicationCandidates({
    rows: [rowNeutron, rowGamma],
    reservedLaneLabel: "Lane50",
    recentlyAdjudicatedKeys: new Set(["obs:0itsped9ec"]),
    count: 1,
  });
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0]?.rowKey, "Local Node\u001f0is9hhthec");
});

test("OSCAR_UI_ENDURANCE_ADJUDICATE_LANES filters adjudication candidates, triggers Newest first fallback, and narrows operator views without narrowing wallboard views", () => {
  const parsed = parseUiEnduranceCliArgs([], {
    OSCAR_UI_ENDURANCE_ADJUDICATE_LANES: "Lane45, Lane46 , Lane47,Lane48,Lane49,Lane50",
  });
  assert.deepEqual(
    [...(parsed.adjudicateLanes ?? [])],
    ["Lane45", "Lane46", "Lane47", "Lane48", "Lane49", "Lane50"],
  );
  assert.equal(parseAdjudicateLanes(" ,  , "), undefined);

  // CLI flag overrides env var
  const cliOverride = parseUiEnduranceCliArgs(["--adjudicate-lanes", "Lane48,Lane49"], {
    OSCAR_UI_ENDURANCE_ADJUDICATE_LANES: "Lane45,Lane46",
  });
  assert.deepEqual([...(cliOverride.adjudicateLanes ?? [])], ["Lane48", "Lane49"]);

  // Intersecting view lanes with active adjudicateLanes
  const adjudicateLanes = parsed.adjudicateLanes!;
  const entranceLanes = new Set(canonicalOracle.lanesByView.get("entrance") ?? []);
  const eastLanes = new Set(canonicalOracle.lanesByView.get("east-gate") ?? []);
  assert.deepEqual([...(resolveAdjudicationLanes(entranceLanes, adjudicateLanes) ?? [])], ["Lane45"]);
  assert.deepEqual([...(resolveAdjudicationLanes(eastLanes, adjudicateLanes) ?? [])], []);
  assert.deepEqual([...(resolveAdjudicationLanes(undefined, adjudicateLanes) ?? [])], [...adjudicateLanes]);

  // Active operator views for Lane45..Lane50 on 50-lane topology exclude historical-only gate views.
  const activeOperatorViews = filterOperatorViewsForAdjudicateLanes({
    configuredViews: REQUIRED_OPERATIONAL_VIEW_KEYS,
    lanesByView: canonicalOracle.lanesByView,
    adjudicateLanes,
    reservedLaneLabel: "Lane50",
  });
  assert.deepEqual(activeOperatorViews, ["pedestrian", "entrance", "exit"]);

  // Views containing ONLY the reserved lane (Lane50) are excluded when non-reserved active views exist.
  const onlyLane45And50 = new Set(["Lane45", "Lane50"]);
  const activeWithoutReservedOnlyView = filterOperatorViewsForAdjudicateLanes({
    configuredViews: REQUIRED_OPERATIONAL_VIEW_KEYS,
    lanesByView: canonicalOracle.lanesByView,
    adjudicateLanes: onlyLane45And50,
    reservedLaneLabel: "Lane50",
  });
  assert.deepEqual(activeWithoutReservedOnlyView, ["pedestrian", "entrance"]);

  // buildCycleExecutionPlan keeps scopedWatcherViewKey rotating through ALL 7 views while
  // operatorViewKey rotates strictly through active views (or null on unscoped cycles).
  const watcherViews = new Set<string>();
  const operatorViewsSeen = new Set<string>();
  for (let i = 0; i < 28; i++) {
    const plan = buildCycleExecutionPlan({
      cycleIndex: i,
      runTag: "MIX10Y",
      configuredViews: REQUIRED_OPERATIONAL_VIEW_KEYS,
      operatorViews: activeOperatorViews,
      scopedHoldCycles: 4,
    });
    watcherViews.add(plan.scopedWatcherViewKey);
    if (plan.operatorViewKey !== null) {
      assert.ok(
        activeOperatorViews.includes(plan.operatorViewKey),
        `Cycle ${i} (${plan.workflow}) selected historical-only operatorViewKey=${plan.operatorViewKey}`,
      );
      operatorViewsSeen.add(plan.operatorViewKey);
    }
  }
  assert.deepEqual([...watcherViews].sort(), [...REQUIRED_OPERATIONAL_VIEW_KEYS].sort());
  assert.deepEqual([...operatorViewsSeen].sort(), [...activeOperatorViews].sort());

  // Historical-only rows crowding Page 0 trigger Newest first fallback when allowedLanes is narrowed
  // to active lanes, even when zero reserved Lane50 rows appear on Page 0.
  const fifteenHistoricalRows = Array.from({length: 15}, (_, idx) =>
    makeRow(`Lane${String((idx % 35) + 1).padStart(2, "0")}`, String(500 + idx), "Neutron"),
  );
  assert.equal(
    selectAdjudicationCandidates({
      rows: fifteenHistoricalRows,
      reservedLaneLabel: "Lane50",
      allowedLanes: adjudicateLanes,
      count: 1,
    }).length,
    0,
  );
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: fifteenHistoricalRows,
      reservedLaneLabel: "Lane50",
      allowedLanes: adjudicateLanes,
      requiredCount: 1,
      totalRowCount: 500,
      newestFirstActive: false,
    }),
    true,
  );
});

test("ten-year seeder EventAndBucketsGenerator emits yellowLightMessage between vehicleLength and sourceCount in emlAnalysis JSON", () => {
  const generatorSource = readFileSync(
    resolve("tools/ten-year-seeder/src/org/ornl/oscar/seeder/EventAndBucketsGenerator.java"),
    "utf8",
  );
  assert.match(
    generatorSource,
    /\\"vehicleLength\\":%\.2f," \+\s*\n\s*"\\"yellowLightMessage\\":\\"\\",\\"sourceCount\\":0,\\"sources\\":\[\],/,
  );
});

test("includeReservedLane CLI flag and OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE opt-in enable all-lanes adjudication safely", () => {
  // Default remains false so reserved-lane exclusion safety is unchanged
  assert.equal(parseUiEnduranceCliArgs([], {}).includeReservedLane, false);
  assert.equal(
    parseUiEnduranceCliArgs([], {OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE: "false"}).includeReservedLane,
    false,
  );
  assert.equal(
    parseUiEnduranceCliArgs([], {OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE: "0"}).includeReservedLane,
    false,
  );
  assert.equal(
    parseUiEnduranceCliArgs([], {OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE: ""}).includeReservedLane,
    false,
  );

  // Explicit CLI switch enables includeReservedLane and rejects duplicates
  assert.equal(parseUiEnduranceCliArgs(["--include-reserved-lane"], {}).includeReservedLane, true);
  assert.throws(
    () => parseUiEnduranceCliArgs(["--include-reserved-lane", "--include-reserved-lane"], {}),
    /Duplicate argument --include-reserved-lane/,
  );

  // Environment variable accepts 1/true/yes/on (case-insensitive)
  for (const truthy of ["1", "true", "TRUE", "yes", "Yes", "on"]) {
    assert.equal(
      parseUiEnduranceCliArgs([], {OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE: truthy}).includeReservedLane,
      true,
      `Expected OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE=${truthy} to enable includeReservedLane`,
    );
  }
  assert.equal(
    parseUiEnduranceCliArgs([], {UI_ENDURANCE_INCLUDE_RESERVED_LANE: "yes"}).includeReservedLane,
    true,
  );
  assert.equal(
    parseUiEnduranceCliArgs([], {
      OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE: "false",
      UI_ENDURANCE_INCLUDE_RESERVED_LANE: "true",
    }).includeReservedLane,
    false,
  );

  // selectAdjudicationCandidates with reservedLaneLabel: "" includes Lane50 for single and bulk selection
  const rowsWithLane50First = [
    makeRow("Lane50", "501"),
    makeRow("Lane50", "502"),
    makeRow("Lane48", "481"),
  ];
  const singleAllLanes = selectAdjudicationCandidates({
    rows: rowsWithLane50First,
    reservedLaneLabel: "",
    count: 1,
  });
  assert.equal(singleAllLanes.length, 1);
  assert.equal(singleAllLanes[0]?.laneId, "Lane50");
  assert.equal(singleAllLanes[0]?.occupancyCount, "501");

  const bulkAllLanes = selectAdjudicationCandidates({
    rows: rowsWithLane50First,
    reservedLaneLabel: "",
    count: MAX_BULK_ADJUDICATION_ROWS,
  });
  assert.deepEqual(
    bulkAllLanes.map((r) => `${r.laneId}#${r.occupancyCount}`),
    ["Lane50#501", "Lane50#502"],
  );

  // Default reservedLaneLabel: "Lane50" still strictly excludes Lane50
  const singleExcluded = selectAdjudicationCandidates({
    rows: rowsWithLane50First,
    reservedLaneLabel: "Lane50",
    count: 1,
  });
  assert.deepEqual(
    singleExcluded.map((r) => `${r.laneId}#${r.occupancyCount}`),
    ["Lane48#481"],
  );
  const bulkExcluded = selectAdjudicationCandidates({
    rows: rowsWithLane50First,
    reservedLaneLabel: "Lane50",
    count: MAX_BULK_ADJUDICATION_ROWS,
  });
  assert.deepEqual(
    bulkExcluded.map((r) => `${r.laneId}#${r.occupancyCount}`),
    ["Lane48#481"],
  );

  // shouldEnableNewestFirstFallback treats Lane50 as eligible when reservedLaneLabel is ""
  const fifteenLane50 = Array.from({length: 15}, (_, idx) => makeRow("Lane50", String(idx + 1), "Neutron"));
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: fifteenLane50,
      reservedLaneLabel: "",
      requiredCount: 2,
      totalRowCount: 185,
      newestFirstActive: false,
    }),
    false,
  );
  // Empty laneId rows do not falsely count as reserved-lane crowding when reservedLaneLabel is ""
  assert.equal(
    shouldEnableNewestFirstFallback({
      rows: [makeRow("", "1", "Gamma")],
      reservedLaneLabel: "",
      requiredCount: 1,
      totalRowCount: 50,
      newestFirstActive: false,
    }),
    false,
  );

  // filterOperatorViewsForAdjudicateLanes keeps Lane50-only views when reservedLaneLabel is ""
  const onlyLane45And50 = new Set(["Lane45", "Lane50"]);
  const allActiveViews = filterOperatorViewsForAdjudicateLanes({
    configuredViews: REQUIRED_OPERATIONAL_VIEW_KEYS,
    lanesByView: canonicalOracle.lanesByView,
    adjudicateLanes: onlyLane45And50,
    reservedLaneLabel: "",
  });
  assert.deepEqual(allActiveViews, ["pedestrian", "entrance", "exit"]);

  // Static wiring guard: ui-endurance.ts routes every reserved-lane check through getEffectiveReservedLaneLabel()
  const runnerSrc = readFileSync(resolve("src/ui-endurance.ts"), "utf8");
  assert.match(runnerSrc, /getEffectiveReservedLaneLabel\(\)/);
  assert.doesNotMatch(runnerSrc, /reservedLaneLabel:\s*this\.config\.testLaneLabel/);
  assert.doesNotMatch(runnerSrc, /!==\s*this\.config\.testLaneLabel/);
  assert.match(runnerSrc, /reservedLaneExcluded:\s*effectiveReservedLaneLabel \|\| "none"/);
  assert.match(runnerSrc, /all lanes enabled \(including \\`\$\{this\.config\.testLaneLabel\}\\`\)/);
});

test("historical Event Log scoped-view lanes include retired view members and vehicle-search uses startTime within 29d window", () => {
  const activeMap = new Map<string, readonly string[]>([["entrance", ["Lane45"]]]);
  const fullMap = new Map<string, readonly string[]>([
    ["entrance", ["Lane03", "Lane05", "Lane12", "Lane25", "Lane35", "Lane44", "Lane45"]],
    ["exit", ["Lane46", "Lane47"]],
  ]);
  const allowed = resolveHistoricalScopedViewLanes({
    viewKey: "entrance",
    activeLanesByView: activeMap,
    fullLanesByView: fullMap,
  });
  assert.ok(allowed);
  assert.equal(allowed.has("Lane45"), true);
  assert.equal(allowed.has("Lane44"), true);
  assert.equal(allowed.has("Lane03"), true);
  assert.equal(allowed.has("Lane46"), false);

  const nowMs = Date.parse("2026-12-17T10:00:00.000Z");
  const minTs = nowMs - 29 * 24 * 60 * 60 * 1000;
  const westGate = new Set(["Lane14", "Lane20"]);
  const picked = selectRecentInScopeVehicleSearchCandidate({
    passes: [
      // Stale >30-day regression fixture pass on an in-scope lane MUST be skipped
      {laneName: "Lane14", vehicleId: "REG-OLD-ok-pro-local", startTime: "2026-10-01T00:00:00.000Z", isAlarm: true},
      // Recent pass on an out-of-scope lane MUST be skipped
      {laneName: "Lane50", vehicleId: "MSCU1234567", startTime: "2026-12-16T22:00:00.000Z", isAlarm: true},
      // Recent in-scope pass MUST be selected
      {laneName: "Lane20", vehicleId: "3473X", startTime: "2026-12-17T04:00:00.000Z", isAlarm: false},
    ],
    allowedLanes: westGate,
    minTimestampMs: minTs,
  });
  assert.deepEqual(picked, {vehicleId: "3473X", hasAlarmPass: false});

  // Static guard: ui-endurance.ts must query vehicle-search with `startTime=`, never `startDateTime=`
  const runnerSrc = readFileSync(resolve("src/ui-endurance.ts"), "utf8");
  assert.doesNotMatch(runnerSrc, /vehicle-search\?[^`]*startDateTime=/);
  assert.match(runnerSrc, /vehicle-search\?limit=50&startTime=/);
});

test("pruneResolvedIncomingAlarms drops concurrently adjudicated alarms while preserving genuinely missing ones", () => {
  const clearedGamma = makeAlarm({
    observationId: "obs-cleared-1",
    laneId: "Lane41",
    occupancyCount: "369",
    startTime: "2026-12-17T10:41:50.000Z",
    status: "Gamma",
    adjudicatedIdsCount: 0,
  });
  const stillOpenNeutron = makeAlarm({
    observationId: "obs-open-2",
    laneId: "Lane20",
    occupancyCount: "684",
    startTime: "2026-12-17T10:41:52.000Z",
    status: "Neutron",
    adjudicatedIdsCount: 0,
  });

  // 1. Prunes only server-confirmed resolved observation IDs
  const remaining = pruneResolvedIncomingAlarms(
    [clearedGamma, stillOpenNeutron],
    new Set(["obs-cleared-1"]),
  );
  assert.deepEqual(remaining.map((e) => e.observationId), ["obs-open-2"]);

  // 2. After pruning clearedGamma, Page-0 visibility passes when stillOpenNeutron is rendered in DOM
  const visibilityAfterPrune = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: [stillOpenNeutron],
    newlyArrivedEvents: remaining,
    renderedRows: [makeRow("Lane20", "684", "Neutron")],
  });
  assert.equal(visibilityAfterPrune.passed, true);

  // 3. A genuinely missing unadjudicated alarm still fails loudly
  const visibilityStillMissing = assessPageZeroAlarmVisibility({
    currentPageZeroEvents: [stillOpenNeutron],
    newlyArrivedEvents: remaining,
    renderedRows: [],
  });
  assert.equal(visibilityStillMissing.passed, false);
  assert.match(visibilityStillMissing.reason, /Lane20#684\(Neutron\)/);

  // 4. Static wiring guard: ui-endurance.ts refreshes server adjudication status before failing wallboard checks
  const runnerSrc = readFileSync(resolve("src/ui-endurance.ts"), "utf8");
  assert.match(runnerSrc, /findConcurrentlyResolvedObservationIds\(/);
  assert.match(runnerSrc, /pruneResolvedIncomingAlarms\(/);
});

test("v4.6.8 endurance memory watchdog, ps tree parser, and runner process/session guards", () => {
  const parsed = parseUiEnduranceCliArgs([
    "--pin-view",
    "east-gate",
    "--max-js-heap-growth-mb",
    "120",
    "--max-renderer-rss-mb",
    "1536",
  ]);
  assert.equal(parsed.maxJsHeapGrowthMb, 120);
  assert.equal(parsed.maxRendererRssMb, 1536);

  const psFixture = [
    "  100     1  92160 /usr/bin/chrome --headless",
    "  101   100  61440 /usr/bin/chrome --type=gpu-process",
    "  102   100 102400 /usr/bin/chrome --type=zygote",
    "  103   102 262144 /usr/bin/chrome --type=renderer --origin=wallboard",
    "  104   102 409600 /usr/bin/chrome --type=renderer --origin=scoped",
    "  999     1 999999 /usr/bin/chrome --type=renderer --unrelated-browser",
  ].join("\n");
  const mem = parsePsTreeMemoryMb(psFixture, 100);
  assert.equal(mem.rendererCount, 2);
  assert.equal(mem.topRendererRssMb, 400);
  assert.equal(mem.browserTreeRssMb, 906);

  const clean = assessEnduranceMemoryWatchdog({
    baselineJsHeapMb: 42,
    latestJsHeapMb: 54,
    elapsedSeconds: 7200,
    topRendererRssMb: 380,
    browserTreeRssMb: 920,
    maxJsHeapGrowthMb: 120,
    maxRendererRssMb: 1536,
  });
  assert.equal(clean.breached, false);
  assert.equal(clean.jsHeapGrowthMb, 12);
  assert.equal(clean.jsHeapSlopeMbPerHour, 6);

  const breached = assessEnduranceMemoryWatchdog({
    baselineJsHeapMb: 42,
    latestJsHeapMb: 210,
    elapsedSeconds: 3600,
    topRendererRssMb: 2048,
    browserTreeRssMb: 2900,
    maxJsHeapGrowthMb: 120,
    maxRendererRssMb: 1536,
  });
  assert.equal(breached.breached, true);
  assert.equal(breached.reasons.length, 2);

  // Static guards: no renderer co-location cap, always check /session + OSCAR_SESSION cookie before /login,
  // zero httpCredentials (disables Playwright Fetch.enable + Network.setCacheDisabled), pinned SW cleanup,
  // and QuickView first-click retry warning logging.
  const runnerSrc = readFileSync(resolve("src/ui-endurance.ts"), "utf8");
  assert.doesNotMatch(runnerSrc, /--renderer-process-limit=6/);
  assert.doesNotMatch(runnerSrc, /PROACTIVE_SESSION_REFRESH_MS/);
  assert.doesNotMatch(runnerSrc, /httpCredentials\s*:/);
  assert.match(runnerSrc, /hasValidSessionCookie\(/);
  assert.match(runnerSrc, /OSCAR_SESSION/);
  assert.match(runnerSrc, /operator-scoped-quickview-retry/);
  assert.match(runnerSrc, /pruneExcessPinnedNotifications\(/);
  assert.match(runnerSrc, /assessEnduranceMemoryWatchdog\(/);

  // Opt-out 0 disables watchdog caps cleanly
  const disabledCaps = parseUiEnduranceCliArgs([
    "--max-js-heap-growth-mb",
    "0",
    "--max-renderer-rss-mb",
    "0",
  ]);
  assert.equal(disabledCaps.maxJsHeapGrowthMb, undefined);
  assert.equal(disabledCaps.maxRendererRssMb, undefined);
  assert.equal(disabledCaps.wallboardRecycleHours, undefined);

  // Continuous runs default to 12h wallboard tab recycling; 0 disables; explicit hours honored.
  const contDefaults = parseUiEnduranceCliArgs(["--continuous"], {});
  assert.equal(contDefaults.wallboardRecycleHours, 12);
  const contDisabled = parseUiEnduranceCliArgs(["--continuous", "--wallboard-recycle-hours", "0"], {});
  assert.equal(contDisabled.wallboardRecycleHours, undefined);
  const explicitRecycle = parseUiEnduranceCliArgs(["--wallboard-recycle-hours", "4"], {});
  assert.equal(explicitRecycle.wallboardRecycleHours, 4);
  assert.equal(shouldRecycleWallboardTab({openedAtMs: 1_000, nowMs: 1_000 + 12 * 3_600_000 - 1, recycleHours: 12}), false);
  assert.equal(shouldRecycleWallboardTab({openedAtMs: 1_000, nowMs: 1_000 + 12 * 3_600_000, recycleHours: 12}), true);
  assert.equal(shouldRecycleWallboardTab({openedAtMs: 1_000, nowMs: 1_000 + 12 * 3_600_000, recycleHours: 0}), false);
  assert.equal(shouldRecycleWallboardTab({openedAtMs: 0, nowMs: 12 * 3_600_000, recycleHours: 12}), false);
  assert.match(runnerSrc, /shouldRecycleWallboardTab\(/);
});
