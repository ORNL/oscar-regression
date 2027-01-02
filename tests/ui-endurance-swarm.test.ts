import assert from "node:assert/strict";
import {resolve} from "node:path";
import test from "node:test";
import {loadLaneConfigOracle} from "../src/lane-config.js";
import {
  buildCycleExecutionPlan,
  computeDurationPercentiles,
  isTransientRowSelectionError,
  parseUiEnduranceCliArgs,
  resolveAdaptiveCycleSleepMs,
  UI_ENDURANCE_INDIVIDUAL_WORKFLOWS,
} from "../src/ui-endurance-oracles.js";
import {
  aggregateSwarmSummary,
  buildSwarmStationPlan,
  DEFAULT_SIX_STATION_OPERATOR_VIEWS,
  parseStationTokenSpec,
  parseUiEnduranceSwarmCliArgs,
  renderSwarmSummaryMarkdown,
  type SwarmStationRuntimeState,
} from "../src/ui-endurance-swarm-oracles.js";

const canonicalOracle = loadLaneConfigOracle(resolve("fixtures/oscar-50-lane-config.csv"));

test("parseUiEnduranceCliArgs supports multi-station pinned-view, adaptive drain, and credential flags", () => {
  const opts = parseUiEnduranceCliArgs([
    "--continuous",
    "--pin-view", "east-gate",
    "--skip-unscoped-wallboard",
    "--station-id", "station-1-east-gate",
    "--busy-interval-ms", "2000",
    "--interval-ms", "15000",
    "--output-dir", "/tmp/oscar-station-1",
    "--username", "op-east",
    "--password-env", "OSCAR_OP_EAST_PASS",
    "--include-reserved-lane",
  ], {});
  assert.equal(opts.pinView, "east-gate");
  assert.equal(opts.skipUnscopedWallboard, true);
  assert.equal(opts.stationId, "station-1-east-gate");
  assert.equal(opts.busyIntervalMs, 2000);
  assert.equal(opts.cycleIntervalMs, 15000);
  assert.equal(opts.outputDir, "/tmp/oscar-station-1");
  assert.equal(opts.username, "op-east");
  assert.equal(opts.passwordEnv, "OSCAR_OP_EAST_PASS");
  assert.equal(opts.includeReservedLane, true);

  assert.throws(
    () => parseUiEnduranceCliArgs(["--skip-unscoped-wallboard"], {}),
    /--skip-unscoped-wallboard requires --pin-view/,
  );
  assert.throws(
    () => parseUiEnduranceCliArgs(["--pin-view", "Bad View!"], {}),
    /Invalid pinView/,
  );
  assert.throws(
    () => parseUiEnduranceCliArgs(["--password-env", "123BAD"], {}),
    /Invalid passwordEnv/,
  );
});

test("buildCycleExecutionPlan locks all 4 workflows strictly to pinView when pinned", () => {
  for (let cycleIndex = 0; cycleIndex < 12; cycleIndex++) {
    const plan = buildCycleExecutionPlan({
      cycleIndex,
      runTag: "SWARM1",
      configuredViews: ["east-gate", "west-gate"],
      scopedHoldCycles: 4,
      pinView: "north-gate",
      stationId: "station-3-north-gate",
    });
    assert.equal(plan.scopedWatcherViewKey, "north-gate");
    assert.equal(plan.operatorViewKey, "north-gate");
    assert.equal(plan.rotateScopedWatcher, cycleIndex === 0);
    assert.match(plan.notes, /station=station-3-north-gate/);
    assert.match(plan.notes, /view=north-gate/);
  }
});

test("computeDurationPercentiles and resolveAdaptiveCycleSleepMs handle empty, busy, idle, and yielded states", () => {
  assert.deepEqual(computeDurationPercentiles([]), {count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0});
  const stats = computeDurationPercentiles([5000, 10000, 15000, 20000, 50000]);
  assert.equal(stats.count, 5);
  assert.equal(stats.avgMs, 20000);
  assert.equal(stats.p50Ms, 15000);
  assert.equal(stats.p95Ms, 50000);
  assert.equal(stats.maxMs, 50000);

  assert.equal(
    resolveAdaptiveCycleSleepMs({
      remainingUnadjudicated: 4,
      yieldedToSuiteLock: false,
      idleIntervalMs: 15_000,
      busyIntervalMs: 2_000,
    }),
    2_000,
  );
  assert.equal(
    resolveAdaptiveCycleSleepMs({
      remainingUnadjudicated: 0,
      yieldedToSuiteLock: false,
      idleIntervalMs: 15_000,
      busyIntervalMs: 2_000,
    }),
    15_000,
  );
  assert.equal(
    resolveAdaptiveCycleSleepMs({
      remainingUnadjudicated: 8,
      yieldedToSuiteLock: true,
      idleIntervalMs: 15_000,
      busyIntervalMs: 2_000,
    }),
    15_000,
  );
});

test("isTransientRowSelectionError recognizes MUI DataGrid checkbox state race", () => {
  assert.equal(
    isTransientRowSelectionError("Error: locator.check: Clicking the checkbox did not change its state"),
    true,
  );
});

test("buildSwarmStationPlan six-station preset partitions all 50 canonical lanes with zero overlap", () => {
  const opts = parseUiEnduranceSwarmCliArgs(
    ["--preset", "six-station", "--continuous", "--include-reserved-lane"],
    {},
  );
  const plan = buildSwarmStationPlan(opts, canonicalOracle);
  assert.equal(plan.stations.length, 6);
  assert.deepEqual(plan.overlappingOperatorLanes, []);
  assert.equal(plan.totalOperatorLanesCovered, 50);

  const operators = plan.stations.filter((s) => s.role === "operator");
  const wallboards = plan.stations.filter((s) => s.role === "wallboard");
  assert.equal(operators.length, 5);
  assert.equal(wallboards.length, 1);
  assert.deepEqual(
    operators.map((s) => s.pinView),
    [...DEFAULT_SIX_STATION_OPERATOR_VIEWS],
  );
  assert.equal(opts.preset, "six-station");
  assert.equal(opts.individualOnly, true);
  assert.equal(opts.busyIntervalMs, 500);
  assert.equal(opts.operatorWallboardSettleMs, 1500);
  assert.equal(opts.wallboardSettleMs, 5000);
  for (const op of operators) {
    assert.equal(op.expectedLanes.length, 10);
    assert.ok(op.childArgs.includes("--pin-view"));
    assert.ok(op.childArgs.includes("--skip-unscoped-wallboard"));
    assert.ok(op.childArgs.includes("--busy-interval-ms"));
    assert.ok(op.childArgs.includes("--individual-only"));
    assert.ok(op.childArgs.includes("--include-reserved-lane"));
    assert.equal(op.childArgs[op.childArgs.indexOf("--wallboard-settle-ms") + 1], "1500");
  }
  const wb = wallboards[0]!;
  assert.equal(wb.expectedLanes.length, 50);
  assert.ok(wb.childArgs.includes("--read-only-wallboard"));
  assert.ok(!wb.childArgs.includes("--skip-unscoped-wallboard"));
  assert.ok(!wb.childArgs.includes("--individual-only"));
  assert.equal(wb.childArgs[wb.childArgs.indexOf("--wallboard-settle-ms") + 1], "5000");
});

test("individual-only endurance mode rotates strictly across individual workflows and excludes bulk bursts", () => {
  const cliOpts = parseUiEnduranceCliArgs(["--individual-only"], {});
  assert.equal(cliOpts.individualOnly, true);

  const seen = new Set<string>();
  for (let cycleIndex = 0; cycleIndex < 24; cycleIndex++) {
    const plan = buildCycleExecutionPlan({
      cycleIndex,
      runTag: "INDIV1",
      configuredViews: ["east-gate"],
      scopedHoldCycles: 4,
      pinView: "east-gate",
      stationId: "station-1-east-gate",
      individualOnly: true,
    });
    assert.notEqual(plan.workflow, "bounded-bulk-adjudication");
    assert.ok((UI_ENDURANCE_INDIVIDUAL_WORKFLOWS as readonly string[]).includes(plan.workflow));
    seen.add(plan.workflow);
  }
  assert.equal(seen.size, UI_ENDURANCE_INDIVIDUAL_WORKFLOWS.length);

  const bulkOpts = parseUiEnduranceSwarmCliArgs(["--include-bulk"], {});
  assert.equal(bulkOpts.individualOnly, false);
  assert.throws(
    () => parseUiEnduranceSwarmCliArgs(["--individual-only", "--include-bulk"], {}),
    /Cannot combine --individual-only and --include-bulk/,
  );
});

test("parseStationTokenSpec and custom overlapping stations report overlapping lanes and credentials", () => {
  assert.deepEqual(parseStationTokenSpec("east-gate:op_east:OSCAR_EAST_PASS"), {
    token: "east-gate",
    username: "op_east",
    passwordEnv: "OSCAR_EAST_PASS",
  });
  const opts = parseUiEnduranceSwarmCliArgs(
    ["--stations", "east-gate:op1:PASS1,entrance:op2:PASS2,wallboard", "--max-cycles", "2"],
    {},
  );
  const plan = buildSwarmStationPlan(opts, canonicalOracle);
  assert.equal(plan.stations.length, 3);
  // east-gate (Lane01..Lane10) overlaps entrance (Lane01..Lane05) on 5 lanes
  assert.deepEqual(plan.overlappingOperatorLanes, ["Lane01", "Lane02", "Lane03", "Lane04", "Lane05"]);
  assert.ok(plan.stations[0]!.childArgs.includes("--username"));
  assert.ok(plan.stations[0]!.childArgs.includes("op1"));
  assert.ok(plan.stations[0]!.childArgs.includes("--password-env"));
  assert.ok(plan.stations[0]!.childArgs.includes("PASS1"));
});

test("aggregateSwarmSummary and renderSwarmSummaryMarkdown compute combined throughput, latencies, and backlog verdict", () => {
  const opts = parseUiEnduranceSwarmCliArgs(["--preset", "six-station", "--continuous"], {});
  const plan = buildSwarmStationPlan(opts, canonicalOracle);
  const states: SwarmStationRuntimeState[] = plan.stations.map((spec, idx) => ({
    spec,
    state: "running",
    pid: 10000 + idx,
    restarts: idx === 0 ? 1 : 0,
    outputDir: `/tmp/swarm/stations/${spec.stationId}`,
    summary: spec.role === "wallboard"
      ? {
          wallboards: {
            totalSamples: 20,
            failedSamples: 0,
            unscopedWallboardRecycles: 2,
            scopedWallboardRecycles: 1,
            unscopedJsHeapLatestMb: 120.5,
            topRendererRssLatestMb: 412.25,
            topRendererRssPeakMb: 438.5,
            browserTreeRssLatestMb: 620.0,
            browserTreeRssPeakMb: 645.5,
            memoryWatchdogBreached: false,
          },
          queueDepth: {latestInScopeTotal: 4, maxInScopeTotal: 11, latestUnscopedTotal: 4},
          errors: {errorCount: 0},
        }
      : {
          wallboards: {
            totalSamples: 10,
            failedSamples: 0,
            scopedJsHeapLatestMb: 88.25 + idx,
            topRendererRssLatestMb: 310 + idx * 10,
            topRendererRssPeakMb: 340 + idx * 10,
            browserTreeRssLatestMb: 500 + idx * 10,
            browserTreeRssPeakMb: 520 + idx * 10,
            memoryWatchdogBreached: idx === 1,
          },
          queueDepth: {latestInScopeTotal: idx === 0 ? 2 : 0, maxInScopeTotal: 5},
          adjudications: {
            passed: 6,
            failed: 0,
            skipped: 1,
            alarmsClearedTotal: 8,
            latencyMs: {count: 6, avgMs: 15_000, p50Ms: 12_000 + idx * 500, p95Ms: 25_000, maxMs: 42_000},
          },
          errors: {errorCount: 0},
        },
  }));

  const aggregated = aggregateSwarmSummary({
    runId: "20261212T183000Z-swarm-test",
    status: "running",
    startedAtIso: "2026-12-12T18:00:00.000Z",
    nowIso: "2026-12-12T18:30:00.000Z",
    targetUrl: "https://example.invalid",
    outputDir: "/tmp/swarm",
    plan,
    states,
  });

  assert.equal(aggregated.stationCount, 6);
  assert.equal(aggregated.totals.adjudicationsPassed, 30);
  assert.equal(aggregated.totals.alarmsClearedTotal, 40);
  assert.equal(aggregated.totals.alarmsClearedPerHour, 80);
  assert.equal(aggregated.totals.siteBacklogTotal, 4);
  assert.equal(aggregated.totals.backlogVerdict, "ACTIVE_DRAINING");
  assert.equal(aggregated.totals.totalRestarts, 1);
  assert.equal(aggregated.totals.totalWallboardRecycles, 3);
  assert.equal(aggregated.stations[5]!.wallboardRecycles, 3);
  assert.equal(aggregated.totals.totalErrors, 0);
  assert.equal(aggregated.totals.peakHeapMb, 120.5);
  assert.equal(aggregated.totals.peakRendererRssMb, 438.5);
  assert.equal(aggregated.totals.peakBrowserTreeRssMb, 645.5);
  assert.equal(aggregated.totals.memoryWatchdogBreachedCount, 1);
  assert.equal(aggregated.stations[0]!.scopedJsHeapLatestMb, 88.25);
  assert.equal(aggregated.stations[1]!.memoryWatchdogBreached, true);
  assert.equal(aggregated.stations[5]!.topRendererRssPeakMb, 438.5);

  // Verify default opt-out JS heap watchdog forwarded while RSS watchdog stays opt-in unless set
  assert.equal(opts.maxJsHeapGrowthMb, 256);
  assert.equal(opts.maxRendererRssMb, undefined);
  assert.ok(plan.stations[0]!.childArgs.includes("--max-js-heap-growth-mb"));
  assert.ok(!plan.stations[0]!.childArgs.includes("--max-renderer-rss-mb"));

  const explicitCaps = parseUiEnduranceSwarmCliArgs(
    ["--max-js-heap-growth-mb", "0", "--max-renderer-rss-mb", "1536"],
    {},
  );
  assert.equal(explicitCaps.maxJsHeapGrowthMb, undefined);
  assert.equal(explicitCaps.maxRendererRssMb, 1536);
  assert.equal(explicitCaps.wallboardRecycleHours, undefined);
  const explicitPlan = buildSwarmStationPlan(explicitCaps, canonicalOracle);
  assert.ok(!explicitPlan.stations[0]!.childArgs.includes("--max-js-heap-growth-mb"));
  assert.ok(explicitPlan.stations[0]!.childArgs.includes("--max-renderer-rss-mb"));
  assert.ok(!explicitPlan.stations[0]!.childArgs.includes("--wallboard-recycle-hours"));

  const continuousRecycleDefault = parseUiEnduranceSwarmCliArgs(["--continuous"], {});
  assert.equal(continuousRecycleDefault.wallboardRecycleHours, 12);
  const continuousPlan = buildSwarmStationPlan(continuousRecycleDefault, canonicalOracle);
  const recycleFlagIdx = continuousPlan.stations[0]!.childArgs.indexOf("--wallboard-recycle-hours");
  assert.ok(recycleFlagIdx >= 0 && continuousPlan.stations[0]!.childArgs[recycleFlagIdx + 1] === "12");

  const continuousRecycleDisabled = parseUiEnduranceSwarmCliArgs(
    ["--continuous", "--wallboard-recycle-hours", "0"],
    {},
  );
  assert.equal(continuousRecycleDisabled.wallboardRecycleHours, undefined);
  const disabledRecyclePlan = buildSwarmStationPlan(continuousRecycleDisabled, canonicalOracle);
  const disabledFlagIdx = disabledRecyclePlan.stations[0]!.childArgs.indexOf("--wallboard-recycle-hours");
  assert.ok(disabledFlagIdx >= 0 && disabledRecyclePlan.stations[0]!.childArgs[disabledFlagIdx + 1] === "0");

  const md = renderSwarmSummaryMarkdown(aggregated);
  assert.match(md, /OSCAR Multi-Station Full-Workflow UI Endurance Swarm Report/);
  assert.match(md, /station-1-east-gate/);
  assert.match(md, /station-6-command-wallboard/);
  assert.match(md, /ACTIVE_DRAINING/);
  assert.match(md, /peak renderer RSS `438\.5 MB`/);
  assert.match(md, /BREACH/);
});
