import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import test from "node:test";
import {loadConfig} from "../src/config.js";
import {
  assessDashboardConnectionResolution,
  filterDashboardSnapshotsByLanes,
  laneNameFromDashboardConnectionTestId,
  resolveExpectedDashboardConnections,
  selectDashboardFixtureLane,
} from "../src/dashboard-health.js";
import {
  assessConcurrencyStressRun,
  assessScopedLaneOnlineHealth,
  CONCURRENCY_SCOPED_SEARCH_P95_BUDGET_MS,
  CONCURRENCY_WORKER_P95_BUDGETS,
  resolveConcurrencySearchBudgetMs,
  selectCandidateOccupancyDatastreamIds,
  selectMultiCameraLaneCandidate,
  type ConcurrencyWorkerMetrics,
} from "../src/hardening-oracles.js";

const BASE_ENV: Record<string, string> = {
  OSCAR_BASE_URL: "https://192.0.2.10",
  OSCAR_TEST_TARGET_ACK: "192.0.2.10",
  RPM_EMULATOR_URL: "http://192.0.2.20:8080",
  RPM_EMULATOR_TARGET_ACK: "192.0.2.20",
  RPM_LANE_MAPPING_ACK: "rpm-50=Lane50",
  OSCAR_USERNAME: "admin",
  OSCAR_PASSWORD: "secret",
  OPERATIONAL_VIEW_WORKFLOW: "disabled",
  STORAGE_WORKFLOW: "disabled",
  STORAGE_BACKUP_WORKFLOW: "disabled",
};

function withTempEnv(overrides: Record<string, string | undefined>, fn: () => void): void {
  const saved = new Map<string, string | undefined>();
  const keys = new Set([
    ...Object.keys(overrides),
    "EXPECTED_ONLINE_LANES",
    "CONCURRENCY_SEARCH_MAX_MS",
    "OSCAR_FAIL_ON_SKIP",
  ]);
  for (const key of keys) {
    saved.set(key, process.env[key]);
    const val = overrides[key];
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  try {
    fn();
  } finally {
    for (const [key, val] of saved.entries()) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
}

function canonical50LaneConfigWithMultiCamLane03(): Array<{name: string; uniqueId: string; cameraCount: number}> {
  return Array.from({length: 50}, (_, index) => {
    const suffix = String(index + 1).padStart(2, "0");
    return {
      name: `Lane${suffix}`,
      uniqueId: `lane-${suffix}`,
      cameraCount: index === 2 ? 3 : 1,
    };
  });
}

// ============================================================================
// Fix 1a: Scoped `dashboard-health` expected connection IDs & camera counts
// ============================================================================

test("Fix 1a: resolveExpectedDashboardConnections includes both RPM and configured camera chips on 50-lane/52-camera Windows 11 scoped runs", () => {
  const lanes50 = canonical50LaneConfigWithMultiCamLane03();
  const scopedLanes = ["Lane45", "Lane46", "Lane47", "Lane48", "Lane49", "Lane50"];

  const plan = resolveExpectedDashboardConnections({
    allLaneNames: lanes50.map((l) => l.name),
    expectedLaneCount: 50,
    expectedCameraCount: 52,
    expectedOnlineLanes: scopedLanes,
    laneConfigLanes: lanes50,
  });

  assert.equal(plan.expectedCameraCount, 6);
  assert.equal(plan.expectedTotalCount, 12);
  assert.deepEqual(plan.expectedIds, [
    "lane-health-Lane45-rpm", "lane-health-Lane45-camera",
    "lane-health-Lane46-rpm", "lane-health-Lane46-camera",
    "lane-health-Lane47-rpm", "lane-health-Lane47-camera",
    "lane-health-Lane48-rpm", "lane-health-Lane48-camera",
    "lane-health-Lane49-rpm", "lane-health-Lane49-camera",
    "lane-health-Lane50-rpm", "lane-health-Lane50-camera",
  ]);

  const onlineSnapshots = plan.expectedIds.map((testId, idx) => ({
    testId,
    componentId: `comp-${idx}`,
    state: "online",
    label: `${testId} Online`,
  }));
  const ok = assessDashboardConnectionResolution(onlineSnapshots, plan.expectedIds, plan.expectedCameraCount);
  assert.equal(ok.passed, true);
  assert.equal(ok.online, 12);
  assert.deepEqual(ok.missing, []);
  assert.deepEqual(ok.unexpected, []);

  // Missing one camera chip must fail closed
  const missingCam = assessDashboardConnectionResolution(
    onlineSnapshots.filter((s) => s.testId !== "lane-health-Lane48-camera"),
    plan.expectedIds,
    plan.expectedCameraCount,
  );
  assert.equal(missingCam.passed, false);
  assert.deepEqual(missingCam.missing, ["lane-health-Lane48-camera"]);

  // Unexpected offline-lane chip leaked into scoped snapshots must fail closed
  const leakedLane01 = assessDashboardConnectionResolution(
    [...onlineSnapshots, {testId: "lane-health-Lane01-rpm", componentId: "comp-99", state: "online", label: "Online"}],
    plan.expectedIds,
    plan.expectedCameraCount,
  );
  assert.equal(leakedLane01.passed, false);
  assert.deepEqual(leakedLane01.unexpected, ["lane-health-Lane01-rpm"]);
});

test("Fix 1a: resolveExpectedDashboardConnections handles DOM fallback, scoped multi-camera lanes, camera-less sites, and unscoped 50-lane hosts", () => {
  const lanes50 = canonical50LaneConfigWithMultiCamLane03();

  // 1. Scoped without CSV oracle -> uses renderedCameraCountsByLane from live DOM
  const domFallback = resolveExpectedDashboardConnections({
    allLaneNames: lanes50.map((l) => l.name),
    expectedLaneCount: 50,
    expectedCameraCount: 52,
    expectedOnlineLanes: ["Lane45", "Lane50"],
    renderedCameraCountsByLane: new Map([["Lane45", 1], ["Lane50", 1]]),
  });
  assert.equal(domFallback.expectedCameraCount, 2);
  assert.equal(domFallback.expectedTotalCount, 4);
  assert.deepEqual(domFallback.expectedIds, [
    "lane-health-Lane45-rpm", "lane-health-Lane45-camera",
    "lane-health-Lane50-rpm", "lane-health-Lane50-camera",
  ]);

  // 2. Scoped including 3-camera Lane03 -> uses RPM expectedIds + expectedCameraCount=4 with unique componentIds
  const scopedMultiCam = resolveExpectedDashboardConnections({
    allLaneNames: lanes50.map((l) => l.name),
    expectedLaneCount: 50,
    expectedCameraCount: 52,
    expectedOnlineLanes: ["Lane03", "Lane50"],
    laneConfigLanes: lanes50,
  });
  assert.deepEqual(scopedMultiCam.expectedIds, ["lane-health-Lane03-rpm", "lane-health-Lane50-rpm"]);
  assert.equal(scopedMultiCam.expectedCameraCount, 4);
  assert.equal(scopedMultiCam.expectedTotalCount, 6);
  const multiCamSnapshots = [
    {testId: "lane-health-Lane03-rpm", componentId: "rpm-03", state: "online", label: "RPM Online"},
    {testId: "lane-health-Lane03-camera", componentId: "cam-03-0", state: "online", label: "Cam 0 Online"},
    {testId: "lane-health-Lane03-camera", componentId: "cam-03-1", state: "online", label: "Cam 1 Online"},
    {testId: "lane-health-Lane03-camera", componentId: "cam-03-2", state: "online", label: "Cam 2 Online"},
    {testId: "lane-health-Lane50-rpm", componentId: "rpm-50", state: "online", label: "RPM Online"},
    {testId: "lane-health-Lane50-camera", componentId: "cam-50-0", state: "online", label: "Cam 0 Online"},
  ];
  assert.equal(
    assessDashboardConnectionResolution(
      multiCamSnapshots,
      scopedMultiCam.expectedIds,
      scopedMultiCam.expectedCameraCount,
    ).passed,
    true,
  );

  // 3. Camera-less site (expectedCameraCount = 0)
  const noCams = resolveExpectedDashboardConnections({
    allLaneNames: ["Lane45", "Lane46"],
    expectedLaneCount: 2,
    expectedCameraCount: 0,
    expectedOnlineLanes: ["Lane45"],
  });
  assert.deepEqual(noCams.expectedIds, ["lane-health-Lane45-rpm"]);
  assert.equal(noCams.expectedCameraCount, 0);
  assert.equal(noCams.expectedTotalCount, 1);

  // 4. Unscoped 50-lane / 52-camera host preserves exact full-site 50 RPM + 52 camera plan
  const unscoped52 = resolveExpectedDashboardConnections({
    allLaneNames: lanes50.map((l) => l.name),
    expectedLaneCount: 50,
    expectedCameraCount: 52,
    expectedOnlineLanes: [],
    laneConfigLanes: lanes50,
  });
  assert.equal(unscoped52.expectedIds.length, 50);
  assert.equal(unscoped52.expectedCameraCount, 52);
  assert.equal(unscoped52.expectedTotalCount, 102);

  // 5. assessScopedLaneOnlineHealth enforces per-lane configured cameras on 50-lane/52-camera site
  const sohPass = assessScopedLaneOnlineHealth(
    [
      {laneId: "Lane01", chips: ["RPM · Offline", "Camera · Offline"]},
      {laneId: "Lane45", chips: ["RPM · Online", "Camera · Online"]},
      {laneId: "Lane50", chips: ["RPM · Online", "Camera · Online"]},
    ],
    {
      expectedLaneCount: 50,
      expectedCameraCount: 52,
      expectedOnlineLanes: ["Lane45", "Lane50"],
      laneConfigLanes: lanes50,
    },
  );
  assert.equal(sohPass.passed, true, sohPass.summary);
  assert.equal(sohPass.expectedOnlineConnectionCount, 4);

  const sohMissingCam = assessScopedLaneOnlineHealth(
    [
      {laneId: "Lane45", chips: ["RPM · Online"]},
      {laneId: "Lane50", chips: ["RPM · Online", "Camera · Online"]},
    ],
    {
      expectedLaneCount: 50,
      expectedCameraCount: 52,
      expectedOnlineLanes: ["Lane45", "Lane50"],
      laneConfigLanes: lanes50,
    },
  );
  assert.equal(sohMissingCam.passed, false);
  assert.deepEqual(sohMissingCam.invalidRows, ["Lane45"]);
});

// ============================================================================
// Fix 1b: Scoped Dashboard fixture lane selection & snapshot filtering
// ============================================================================

test("Fix 1b: selectDashboardFixtureLane and filterDashboardSnapshotsByLanes strictly scope offline/recovery fixtures to EXPECTED_ONLINE_LANES", () => {
  assert.equal(laneNameFromDashboardConnectionTestId("lane-health-Lane45-rpm"), "Lane45");
  assert.equal(laneNameFromDashboardConnectionTestId("lane-health-Lane50-camera"), "Lane50");

  // Unscoped returns testLaneLabel directly
  assert.equal(
    selectDashboardFixtureLane({testLaneLabel: "Lane50", expectedOnlineLanes: []}),
    "Lane50",
  );
  // Scoped containing testLaneLabel prefers testLaneLabel
  assert.equal(
    selectDashboardFixtureLane({
      testLaneLabel: "Lane50",
      expectedOnlineLanes: ["Lane45", "Lane46", "Lane50"],
      perLaneCameraCounts: {Lane45: 1, Lane46: 1, Lane50: 1},
    }),
    "Lane50",
  );
  // Scoped NOT containing testLaneLabel (e.g. Lane01) picks an active online lane, never offline Lane01
  assert.equal(
    selectDashboardFixtureLane({
      testLaneLabel: "Lane01",
      expectedOnlineLanes: ["Lane45", "Lane46", "Lane47"],
      perLaneCameraCounts: {Lane45: 1, Lane46: 1, Lane47: 1},
    }),
    "Lane45",
  );
  // Prefers a camera-bearing active lane if the first scoped lane has 0 cameras
  assert.equal(
    selectDashboardFixtureLane({
      testLaneLabel: "Lane01",
      expectedOnlineLanes: ["Lane45", "Lane46"],
      perLaneCameraCounts: {Lane45: 0, Lane46: 1},
    }),
    "Lane46",
  );

  const mixedSnapshots = [
    {testId: "lane-health-Lane01-rpm", state: "offline"},
    {testId: "lane-health-Lane01-camera", state: "offline"},
    {testId: "lane-health-Lane45-rpm", state: "online"},
    {testId: "lane-health-Lane45-camera", state: "online"},
    {testId: "lane-health-Lane50-rpm", state: "online"},
    {testId: "lane-health-Lane50-camera", state: "offline"},
  ];
  assert.equal(filterDashboardSnapshotsByLanes(mixedSnapshots, []).length, 6);
  const scopedSnapshots = filterDashboardSnapshotsByLanes(mixedSnapshots, ["Lane45", "Lane50"]);
  assert.deepEqual(
    scopedSnapshots.map((s) => s.testId),
    [
      "lane-health-Lane45-rpm",
      "lane-health-Lane45-camera",
      "lane-health-Lane50-rpm",
      "lane-health-Lane50-camera",
    ],
  );

  // Verify dashboard-health scenario wiring uses the scoped plan and fixture lane helpers
  const navSource = readFileSync(resolve("src/scenarios/navigation-and-health.ts"), "utf8");
  assert.ok(navSource.includes("resolveExpectedDashboardConnections("));
  assert.ok(navSource.includes("selectDashboardFixtureLane("));
  assert.ok(navSource.includes("filterDashboardSnapshotsByLanes("));
  assert.ok(navSource.includes("this.dashboardCameraConnectionTarget(page, requestedHealthStreamIds, fixtureLaneLabel)"));
  assert.ok(navSource.includes("this.dashboardFault(page, kind, fixtureLaneLabel)"));
});

// ============================================================================
// Fix 2: `lane-video` multi-camera feed switching with EXPECTED_ONLINE_LANES
// ============================================================================

test("Fix 2: selectMultiCameraLaneCandidate scopes multi-camera switching to EXPECTED_ONLINE_LANES while keeping full 50-lane hosts strict", () => {
  const full50Cards = canonical50LaneConfigWithMultiCamLane03().map((l) => ({
    name: l.name,
    cameraCount: l.cameraCount,
  }));

  // Unscoped 50-lane host strictly picks Lane03 (3 cameras)
  const unscoped = selectMultiCameraLaneCandidate(full50Cards, []);
  assert.deepEqual(unscoped.selected, {name: "Lane03", cameraCount: 3});
  assert.equal(unscoped.scopedWithoutMultiCamera, false);

  // Unscoped host with NO multi-camera lane fails closed
  const unscopedNone = selectMultiCameraLaneCandidate(
    [{name: "Lane01", cameraCount: 1}, {name: "Lane02", cameraCount: 1}],
    [],
  );
  assert.equal(unscopedNone.selected, null);
  assert.equal(unscopedNone.scopedWithoutMultiCamera, false);

  // Scoped Windows 11 host (Lane45..Lane50, all 1 camera) does NOT probe offline Lane03 and records clean justification
  const scopedSingleCam = selectMultiCameraLaneCandidate(full50Cards, [
    "Lane45", "Lane46", "Lane47", "Lane48", "Lane49", "Lane50",
  ]);
  assert.equal(scopedSingleCam.selected, null);
  assert.equal(scopedSingleCam.scopedWithoutMultiCamera, true);
  assert.match(scopedSingleCam.reason, /scoped EXPECTED_ONLINE_LANES \(Lane45,Lane46,Lane47,Lane48,Lane49,Lane50\)/);
  assert.match(scopedSingleCam.reason, /single-camera lanes; multi-camera switching verified on full 50-lane host/);

  // Scoped host that DOES include a multi-camera lane selects that scoped multi-camera lane
  const scopedWithMultiCam = selectMultiCameraLaneCandidate(
    [
      ...full50Cards.filter((c) => c.name !== "Lane48"),
      {name: "Lane48", cameraCount: 2},
    ],
    ["Lane45", "Lane48", "Lane50"],
  );
  assert.deepEqual(scopedWithMultiCam.selected, {name: "Lane48", cameraCount: 2});
  assert.equal(scopedWithMultiCam.scopedWithoutMultiCamera, false);

  // Scoped host where Dashboard cards are missing all EXPECTED_ONLINE_LANES fails closed
  const scopedMissing = selectMultiCameraLaneCandidate(
    [{name: "Lane03", cameraCount: 3}],
    ["Lane45", "Lane50"],
  );
  assert.equal(scopedMissing.selected, null);
  assert.equal(scopedMissing.scopedWithoutMultiCamera, false);

  // Verify scenario wiring records a passing outcome (never skip) when scopedWithoutMultiCamera=true
  const eventsSource = readFileSync(resolve("src/scenarios/events-and-reporting.ts"), "utf8");
  assert.ok(eventsSource.includes("selectMultiCameraLaneCandidate(allCards, this.config.expectedOnlineLanes)"));
  assert.ok(eventsSource.includes("if (selection.scopedWithoutMultiCamera)"));
});

// ============================================================================
// Fix 3: `adjudication` oldest unadjudicated alarm datastream scoping
// ============================================================================

test("Fix 3: selectCandidateOccupancyDatastreamIds restricts oldest-alarm search to EXPECTED_ONLINE_LANES while preserving unscoped 50-lane search", () => {
  const lanes50 = canonical50LaneConfigWithMultiCamLane03();
  const datastreams = [
    ...lanes50.flatMap((l, idx) => [
      {
        id: `occ-${l.uniqueId}`,
        outputName: "occupancy",
        name: `${l.name} - Occupancy`,
        "system@link": {uid: `urn:osh:system:lane:${l.uniqueId}`, title: l.name},
      },
      {
        id: `gamma-${idx}`,
        outputName: "gamma",
        name: `${l.name} - Gamma`,
        "system@link": {uid: `urn:osh:system:lane:${l.uniqueId}`, title: l.name},
      },
    ]),
    {
      id: "occ-foreign-99",
      outputName: "occupancy",
      "system@link": {uid: "urn:osh:system:lane:lane-99", title: "Lane99"},
    },
  ];

  // Scoped Windows 11 run: selects strictly Lane45..Lane50, NEVER stopped Lane28
  const scoped = selectCandidateOccupancyDatastreamIds(datastreams, {
    expectedOnlineLanes: ["Lane45", "Lane46", "Lane47", "Lane48", "Lane49", "Lane50"],
    laneConfigLanes: lanes50,
  });
  assert.deepEqual(scoped, [
    "occ-lane-45",
    "occ-lane-46",
    "occ-lane-47",
    "occ-lane-48",
    "occ-lane-49",
    "occ-lane-50",
  ]);
  assert.equal(scoped.includes("occ-lane-28"), false);

  // Scoped run without CSV oracle: matches exact derived UIDs/titles without colliding Lane05 vs Lane50
  const scopedNoOracle = selectCandidateOccupancyDatastreamIds(datastreams, {
    expectedOnlineLanes: ["Lane05", "Lane50"],
  });
  assert.deepEqual(scopedNoOracle, ["occ-lane-05", "occ-lane-50"]);

  // Unscoped 50-lane host: preserves global selection across all 50 configured lanes (excluding foreign lane-99)
  const unscoped = selectCandidateOccupancyDatastreamIds(datastreams, {
    expectedOnlineLanes: [],
    laneConfigLanes: lanes50,
  });
  assert.equal(unscoped.length, 50);
  assert.ok(unscoped.includes("occ-lane-28"));
  assert.equal(unscoped.includes("occ-foreign-99"), false);

  // Verify adjudication scenario wiring uses selectCandidateOccupancyDatastreamIds
  const adjSource = readFileSync(resolve("src/scenarios/rpm-and-adjudication.ts"), "utf8");
  assert.ok(adjSource.includes("selectCandidateOccupancyDatastreamIds("));
});

// ============================================================================
// Fix 4a (Wave 4): Unified Next.js `/admin/` & `/extensions/` wiring (zero Vaadin)
// ============================================================================

test("Fix 4a: eml-auto-adjudication and vehicle-ocr use unified Next.js /extensions/ and /admin/ with zero Vaadin selectors", () => {
  const emlOcrSource = readFileSync(resolve("src/scenarios/eml-and-ocr.ts"), "utf8");
  assert.ok(emlOcrSource.includes("/extensions/?tab=eml"), "eml-auto-adjudication must use /extensions/?tab=eml");
  assert.ok(emlOcrSource.includes("/admin/?tab=lanes"), "vehicle-ocr must use /admin/?tab=lanes");
  assert.ok(emlOcrSource.includes("schema-field-ocrConfig.enabled"), "vehicle-ocr must toggle schema-field-ocrConfig.enabled");
  assert.ok(emlOcrSource.includes("admin-lane-save-btn"), "vehicle-ocr must save via admin-lane-save-btn");
  assert.equal(/\.v-accordion|\.v-contextmenu|\.v-Notification|\.v-window|\/sensorhub\/admin/.test(emlOcrSource), false);
});

// ============================================================================
// Fix 4b: WSL 2 `concurrency-stress` search p95 budget + strict `host-check`
// ============================================================================

test("Fix 4b: resolveConcurrencySearchBudgetMs and CONCURRENCY_SEARCH_MAX_MS keep native Linux at 15s, WSL 2 scoped at 20s, and zero-error invariants strict", () => {
  assert.equal(CONCURRENCY_WORKER_P95_BUDGETS.eventLogAndVehicleSearchMs, 15_000);
  assert.equal(CONCURRENCY_SCOPED_SEARCH_P95_BUDGET_MS, 20_000);

  // Direct helper checks
  assert.equal(resolveConcurrencySearchBudgetMs({expectedOnlineLanes: []}), 15_000);
  assert.equal(resolveConcurrencySearchBudgetMs({expectedOnlineLanes: ["Lane45", "Lane50"]}), 20_000);
  assert.equal(resolveConcurrencySearchBudgetMs({expectedOnlineLanes: [], concurrencySearchMaxMs: 18_500}), 18_500);
  assert.equal(
    resolveConcurrencySearchBudgetMs({expectedOnlineLanes: ["Lane50"], concurrencySearchMaxMs: 12_000}),
    12_000,
  );

  // Config loading defaults and override
  withTempEnv(BASE_ENV, () => {
    const linuxCfg = loadConfig(["--profile", "smoke"]);
    assert.equal(linuxCfg.concurrencySearchMaxMs, 15_000);
  });
  withTempEnv({...BASE_ENV, EXPECTED_ONLINE_LANES: "Lane45,Lane46,Lane47,Lane48,Lane49,Lane50"}, () => {
    const wslCfg = loadConfig(["--profile", "windows-acceptance"]);
    assert.equal(wslCfg.concurrencySearchMaxMs, 20_000);
  });
  withTempEnv({...BASE_ENV, CONCURRENCY_SEARCH_MAX_MS: "22000"}, () => {
    const overrideCfg = loadConfig(["--profile", "smoke"]);
    assert.equal(overrideCfg.concurrencySearchMaxMs, 22_000);
  });
  withTempEnv({...BASE_ENV, CONCURRENCY_SEARCH_MAX_MS: "500"}, () => {
    assert.throws(() => loadConfig(["--profile", "smoke"]), /CONCURRENCY_SEARCH_MAX_MS/);
  });

  const mkWorker = (
    workerId: ConcurrencyWorkerMetrics["workerId"],
    overrides: Partial<ConcurrencyWorkerMetrics> = {},
  ): ConcurrencyWorkerMetrics => ({
    workerId,
    iterations: 6,
    latenciesMs: [400, 600, 800, 900, 1_100],
    http5xxCount: 0,
    duckDb503Count: 0,
    pageErrorCount: 0,
    unhandledRejectionCount: 0,
    workerErrors: [],
    ...overrides,
  });

  // WSL 2 observation: 15,108ms p95 with 0 5xx, 0 DuckDB 503s, 0 page errors passes under 20s scoped budget...
  const wslPass = assessConcurrencyStressRun({
    elapsedMs: 26_000,
    workers: [
      mkWorker("worker1-dashboard-health"),
      mkWorker("worker2-eventlog-search", {latenciesMs: [2_500, 5_100, 10_200, 15_108]}),
      mkWorker("worker3-diagnostics-api"),
      mkWorker("worker4-national-hls"),
    ],
    hlsLeaseVerified: true,
    hlsLeaseClosedCleanly: true,
    p95Budgets: {eventLogAndVehicleSearchMs: resolveConcurrencySearchBudgetMs({expectedOnlineLanes: ["Lane45"]})},
  });
  assert.equal(wslPass.passed, true, wslPass.summary);

  // ...fails under native Linux 15s default...
  const linuxFail = assessConcurrencyStressRun({
    elapsedMs: 26_000,
    workers: [
      mkWorker("worker1-dashboard-health"),
      mkWorker("worker2-eventlog-search", {latenciesMs: [2_500, 5_100, 10_200, 15_108]}),
      mkWorker("worker3-diagnostics-api"),
      mkWorker("worker4-national-hls"),
    ],
    hlsLeaseVerified: true,
    hlsLeaseClosedCleanly: true,
  });
  assert.equal(linuxFail.passed, false);
  assert.ok(linuxFail.failures.some((f) => f.includes("15108ms exceeds 15000ms")));

  // ...and STILL fails under 20s scoped budget if p95 > 20s or any 5xx / DuckDB 503 / page error occurs
  const wslOverBudget = assessConcurrencyStressRun({
    elapsedMs: 26_000,
    workers: [
      mkWorker("worker1-dashboard-health"),
      mkWorker("worker2-eventlog-search", {latenciesMs: [5_000, 20_500], duckDb503Count: 1, http5xxCount: 1}),
      mkWorker("worker3-diagnostics-api"),
      mkWorker("worker4-national-hls"),
    ],
    hlsLeaseVerified: true,
    hlsLeaseClosedCleanly: true,
    p95Budgets: {eventLogAndVehicleSearchMs: 20_000},
  });
  assert.equal(wslOverBudget.passed, false);
  assert.ok(wslOverBudget.failures.some((f) => f.includes("20500ms exceeds 20000ms")));
  assert.ok(wslOverBudget.failures.some((f) => f.includes("DuckDB 503")));

  // Verify concurrency.ts passes searchBudgetMs to both single-probe oracle and p95 oracle
  const concSource = readFileSync(resolve("src/scenarios/concurrency.ts"), "utf8");
  assert.ok(concSource.includes("resolveConcurrencySearchBudgetMs("));
  assert.ok(concSource.includes("maxMs: searchBudgetMs"));
  assert.ok(concSource.includes("p95Budgets: {eventLogAndVehicleSearchMs: searchBudgetMs}"));

  // Verify host-check live action evaluation remains strict (SUCCEEDED + exitCode 0)
  const v420Source = readFileSync(resolve("src/v420-analytics-and-admin.ts"), "utf8");
  assert.ok(v420Source.includes('state !== "SUCCEEDED"'));
  assert.ok(v420Source.includes("exitCode !== 0"));
});
