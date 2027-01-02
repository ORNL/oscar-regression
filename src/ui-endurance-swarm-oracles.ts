import type {LaneConfigOracle} from "./lane-config.js";
import {
  computeDurationPercentiles,
  DEFAULT_CONTINUOUS_WALLBOARD_RECYCLE_HOURS,
  type DurationLatencySummary,
} from "./ui-endurance-oracles.js";

/**
 * Default 5 disjoint gate operational views covering all 50 canonical lanes
 * (`Lane01..Lane50`, 10 lanes per station) with zero lane overlap. Paired with
 * a 6th read-only `command-wallboard` station, this models a realistic 6-station
 * port/border control room concurrently clearing alarms across the entire site.
 */
export const DEFAULT_SIX_STATION_OPERATOR_VIEWS = [
  "east-gate",
  "west-gate",
  "north-gate",
  "south-gate",
  "pedestrian",
] as const;

export const WALLBOARD_STATION_TOKEN = "wallboard";

export type SwarmPreset = "six-station" | "all-views";

export interface SwarmStationDefinitionInput {
  readonly token: string;
  readonly username?: string;
  readonly passwordEnv?: string;
}

export interface UiEnduranceSwarmCliOptions {
  readonly preset: SwarmPreset;
  readonly customStations?: readonly SwarmStationDefinitionInput[];
  readonly continuous: boolean;
  readonly maxCycles?: number;
  readonly durationSeconds?: number;
  readonly cycleIntervalMs: number;
  readonly busyIntervalMs: number;
  readonly staggerMs: number;
  readonly wallboardSettleMs: number;
  readonly operatorWallboardSettleMs: number;
  readonly operatorRecycleCycles: number;
  readonly wallboardRecycleHours?: number;
  readonly scopedHoldCycles: number;
  readonly includeReservedLane: boolean;
  readonly includeWallboardStation: boolean;
  readonly individualOnly: boolean;
  readonly restartOnCrash: boolean;
  readonly maxJsHeapGrowthMb?: number;
  readonly maxRendererRssMb?: number;
  readonly spectraDir?: string;
  readonly outputDir?: string;
}

export interface SwarmStationSpec {
  readonly stationId: string;
  readonly role: "operator" | "wallboard";
  readonly pinView?: string;
  readonly expectedLanes: readonly string[];
  readonly username?: string;
  readonly passwordEnv?: string;
  readonly childArgs: readonly string[];
}

export interface SwarmStationPlan {
  readonly stations: readonly SwarmStationSpec[];
  readonly overlappingOperatorLanes: readonly string[];
  readonly totalOperatorLanesCovered: number;
}

export interface StationSummarySnapshot {
  readonly stationId?: string;
  readonly pinView?: string;
  readonly readOnlyWallboard?: boolean;
  readonly status?: string;
  readonly startedAt?: string;
  readonly updatedAt?: string;
  readonly elapsedSeconds?: number;
  readonly wallboards?: {
    readonly totalSamples?: number;
    readonly failedSamples?: number;
    readonly unscopedMountPreservedAllCycles?: boolean;
    readonly scopedMountPreservedAllCycles?: boolean;
    readonly wallboardRecycleHours?: number;
    readonly unscopedWallboardRecycles?: number;
    readonly scopedWallboardRecycles?: number;
    readonly unscopedJsHeapLatestMb?: number;
    readonly scopedJsHeapLatestMb?: number;
    readonly topRendererRssFirstMb?: number;
    readonly topRendererRssLatestMb?: number;
    readonly topRendererRssPeakMb?: number;
    readonly browserTreeRssLatestMb?: number;
    readonly browserTreeRssPeakMb?: number;
    readonly memoryWatchdogBreached?: boolean;
    readonly memoryWatchdogReasons?: readonly string[];
  };
  readonly queueDepth?: {
    readonly latestInScopeTotal?: number;
    readonly maxInScopeTotal?: number;
    readonly latestUnscopedTotal?: number;
    readonly latestScopedTotal?: number;
  };
  readonly adjudications?: {
    readonly passed?: number;
    readonly failed?: number;
    readonly skipped?: number;
    readonly alarmsClearedTotal?: number;
    readonly latencyMs?: Partial<DurationLatencySummary>;
    readonly workflowsVerified?: readonly string[];
  };
  readonly errors?: {
    readonly errorCount?: number;
    readonly warningCount?: number;
  };
}

export interface SwarmStationRuntimeState {
  readonly spec: SwarmStationSpec;
  readonly state: "pending" | "running" | "passed" | "failed" | "stopped" | "crashed";
  readonly pid?: number;
  readonly restarts: number;
  readonly exitCode?: number | null;
  readonly outputDir: string;
  readonly summary?: StationSummarySnapshot;
}

export interface AggregatedSwarmSummary {
  readonly runId: string;
  readonly status: "running" | "passed" | "failed" | "stopped";
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly elapsedSeconds: number;
  readonly targetUrl: string;
  readonly outputDir: string;
  readonly stationCount: number;
  readonly operatorStationCount: number;
  readonly wallboardStationCount: number;
  readonly overlappingOperatorLanes: readonly string[];
  readonly totals: {
    readonly adjudicationsPassed: number;
    readonly adjudicationsFailed: number;
    readonly adjudicationsSkipped: number;
    readonly alarmsClearedTotal: number;
    readonly alarmsClearedPerHour: number;
    readonly wallboardSamplesPassed: number;
    readonly wallboardSamplesTotal: number;
    readonly totalWallboardRecycles: number;
    readonly totalErrors: number;
    readonly totalRestarts: number;
    readonly combinedLatencyMs: DurationLatencySummary;
    readonly peakHeapMb: number;
    readonly peakRendererRssMb: number;
    readonly peakBrowserTreeRssMb: number;
    readonly memoryWatchdogBreachedCount: number;
    readonly siteBacklogTotal: number;
    readonly operatorSumBacklogTotal: number;
    readonly backlogVerdict: "CLEAR" | "ACTIVE_DRAINING" | "ELEVATED_BACKLOG";
  };
  readonly stations: readonly {
    readonly stationId: string;
    readonly role: "operator" | "wallboard";
    readonly scope: string;
    readonly state: string;
    readonly pid: number | null;
    readonly restarts: number;
    readonly adjudicationsPassed: number;
    readonly adjudicationsFailed: number;
    readonly adjudicationsSkipped: number;
    readonly alarmsCleared: number;
    readonly p50Ms: number;
    readonly p95Ms: number;
    readonly maxMs: number;
    readonly wallboardPassed: number;
    readonly wallboardTotal: number;
    readonly wallboardRecycles: number;
    readonly queueDepth: number;
    readonly peakQueueDepth: number;
    readonly heapMb: number;
    readonly scopedJsHeapLatestMb: number | null;
    readonly topRendererRssMb: number;
    readonly topRendererRssPeakMb: number;
    readonly browserTreeRssMb: number;
    readonly memoryWatchdogBreached: boolean;
    readonly errors: number;
    readonly outputDir: string;
  }[];
}

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function parseStationTokenSpec(rawEntry: string): SwarmStationDefinitionInput {
  const parts = rawEntry.split(":").map((part) => part.trim());
  if (parts.length < 1 || parts.length > 3 || !parts[0]) {
    throw new Error(
      `Invalid station entry "${rawEntry}"; expected <viewKey|wallboard>[:<username>[:<PASSWORD_ENV>]]`,
    );
  }
  const token = parts[0].toLowerCase();
  if (token !== WALLBOARD_STATION_TOKEN && !SLUG_PATTERN.test(token)) {
    throw new Error(`Invalid station view/role "${parts[0]}"; expected operational view slug or "wallboard"`);
  }
  const username = parts[1] || undefined;
  const passwordEnv = parts[2] || undefined;
  if (passwordEnv && !ENV_NAME_PATTERN.test(passwordEnv)) {
    throw new Error(`Invalid password env var "${passwordEnv}" in station entry "${rawEntry}"`);
  }
  return {
    token,
    ...(username ? {username} : {}),
    ...(passwordEnv ? {passwordEnv} : {}),
  };
}

export function parseUiEnduranceSwarmCliArgs(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): UiEnduranceSwarmCliOptions {
  const values = new Map<string, string>();
  const booleanFlags = new Set<string>();
  const valueFlags = new Set([
    "--preset",
    "--stations",
    "--max-cycles",
    "--duration-seconds",
    "--interval-ms",
    "--busy-interval-ms",
    "--stagger-ms",
    "--wallboard-settle-ms",
    "--operator-wallboard-settle-ms",
    "--operator-recycle-cycles",
    "--wallboard-recycle-hours",
    "--scoped-hold-cycles",
    "--max-js-heap-growth-mb",
    "--max-renderer-rss-mb",
    "--spectra-dir",
    "--output-dir",
  ]);
  const switchFlags = new Set([
    "--continuous",
    "--include-reserved-lane",
    "--no-wallboard-station",
    "--individual-only",
    "--include-bulk",
    "--restart-on-crash",
    "--no-restart-on-crash",
  ]);

  for (let index = 0; index < args.length; index++) {
    const token = args[index] ?? "";
    if (switchFlags.has(token)) {
      if (booleanFlags.has(token)) throw new Error(`Duplicate argument ${token}`);
      booleanFlags.add(token);
      continue;
    }
    if (!valueFlags.has(token)) {
      throw new Error(`Unknown ui-endurance-swarm argument ${token}`);
    }
    if (values.has(token)) throw new Error(`Duplicate argument ${token}`);
    const next = args[index + 1];
    if (next === undefined || next.startsWith("-") || !next.trim()) {
      throw new Error(`${token} requires a non-empty value`);
    }
    values.set(token, next.trim());
    index++;
  }

  const parsePositiveInt = (
    raw: string | undefined,
    name: string,
    minimum: number,
    maximum: number,
  ): number | undefined => {
    if (raw === undefined || raw === "") return undefined;
    if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be a whole-number integer`);
    const parsed = Number(raw.trim());
    if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
      throw new Error(`${name} must be between ${minimum} and ${maximum}`);
    }
    return parsed;
  };

  const rawPreset = (values.get("--preset") ?? env.OSCAR_UI_ENDURANCE_SWARM_PRESET ?? "six-station")
    .trim()
    .toLowerCase();
  if (rawPreset !== "six-station" && rawPreset !== "all-views") {
    throw new Error(`Unknown swarm preset "${rawPreset}"; expected "six-station" or "all-views"`);
  }

  const rawStations = (values.get("--stations") ?? env.OSCAR_UI_ENDURANCE_SWARM_STATIONS ?? "").trim();
  const customStations = rawStations
    ? rawStations
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map(parseStationTokenSpec)
    : undefined;
  if (rawStations && (!customStations || customStations.length === 0)) {
    throw new Error("--stations must specify at least one station");
  }

  const maxCycles = parsePositiveInt(
    values.get("--max-cycles") ?? env.OSCAR_UI_ENDURANCE_SWARM_MAX_CYCLES,
    "maxCycles",
    1,
    1_000_000,
  );
  const durationSeconds = parsePositiveInt(
    values.get("--duration-seconds") ?? env.OSCAR_UI_ENDURANCE_SWARM_DURATION_SECONDS,
    "durationSeconds",
    15,
    31_536_000,
  );
  const continuous =
    booleanFlags.has("--continuous") ||
    ["1", "true", "yes", "on"].includes((env.OSCAR_UI_ENDURANCE_SWARM_CONTINUOUS ?? "").trim().toLowerCase());
  const effectiveMaxCycles =
    !continuous && maxCycles === undefined && durationSeconds === undefined ? 4 : maxCycles;

  const cycleIntervalMs =
    parsePositiveInt(
      values.get("--interval-ms") ?? env.OSCAR_UI_ENDURANCE_SWARM_INTERVAL_MS,
      "cycleIntervalMs",
      2_000,
      3_600_000,
    ) ?? 15_000;
  const busyIntervalMs =
    parsePositiveInt(
      values.get("--busy-interval-ms") ?? env.OSCAR_UI_ENDURANCE_SWARM_BUSY_INTERVAL_MS,
      "busyIntervalMs",
      500,
      3_600_000,
    ) ?? 500;
  const staggerMs =
    parsePositiveInt(
      values.get("--stagger-ms") ?? env.OSCAR_UI_ENDURANCE_SWARM_STAGGER_MS,
      "staggerMs",
      0,
      60_000,
    ) ?? 3_000;
  const explicitWallboardSettleMs = parsePositiveInt(
    values.get("--wallboard-settle-ms") ?? env.OSCAR_UI_ENDURANCE_SWARM_WALLBOARD_SETTLE_MS,
    "wallboardSettleMs",
    1_000,
    120_000,
  );
  const wallboardSettleMs = explicitWallboardSettleMs ?? 5_000;
  const operatorWallboardSettleMs =
    parsePositiveInt(
      values.get("--operator-wallboard-settle-ms") ?? env.OSCAR_UI_ENDURANCE_SWARM_OPERATOR_WALLBOARD_SETTLE_MS,
      "operatorWallboardSettleMs",
      1_000,
      120_000,
    ) ?? explicitWallboardSettleMs ?? 1_500;
  const operatorRecycleCycles =
    parsePositiveInt(
      values.get("--operator-recycle-cycles") ?? env.OSCAR_UI_ENDURANCE_SWARM_OPERATOR_RECYCLE_CYCLES,
      "operatorRecycleCycles",
      1,
      10_000,
    ) ?? 12;
  const rawWallboardRecycleHours =
    values.get("--wallboard-recycle-hours") ??
    env.OSCAR_UI_ENDURANCE_SWARM_WALLBOARD_RECYCLE_HOURS ??
    env.OSCAR_UI_ENDURANCE_WALLBOARD_RECYCLE_HOURS;
  const wallboardRecycleHours =
    rawWallboardRecycleHours !== undefined && rawWallboardRecycleHours.trim() === "0"
      ? undefined
      : (parsePositiveInt(rawWallboardRecycleHours, "wallboardRecycleHours", 1, 168) ??
        (continuous ? DEFAULT_CONTINUOUS_WALLBOARD_RECYCLE_HOURS : undefined));
  const scopedHoldCycles =
    parsePositiveInt(
      values.get("--scoped-hold-cycles") ?? env.OSCAR_UI_ENDURANCE_SWARM_SCOPED_HOLD_CYCLES,
      "scopedHoldCycles",
      1,
      10_000,
    ) ?? 4;

  const includeReservedLane =
    booleanFlags.has("--include-reserved-lane") ||
    ["1", "true", "yes", "on"].includes(
      (env.OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE ?? "").trim().toLowerCase(),
    );
  const includeWallboardStation = !booleanFlags.has("--no-wallboard-station");
  if (booleanFlags.has("--individual-only") && booleanFlags.has("--include-bulk")) {
    throw new Error("Cannot combine --individual-only and --include-bulk");
  }
  const envIncludeBulk = ["1", "true", "yes", "on"].includes(
    (env.OSCAR_UI_ENDURANCE_SWARM_INCLUDE_BULK ?? "").trim().toLowerCase(),
  );
  const individualOnly = booleanFlags.has("--include-bulk")
    ? false
    : booleanFlags.has("--individual-only") || !envIncludeBulk;
  if (booleanFlags.has("--restart-on-crash") && booleanFlags.has("--no-restart-on-crash")) {
    throw new Error("Cannot combine --restart-on-crash and --no-restart-on-crash");
  }
  const restartOnCrash = booleanFlags.has("--no-restart-on-crash")
    ? false
    : booleanFlags.has("--restart-on-crash") || continuous;

  // Default opt-out JS heap growth watchdog (256 MB; pass 0 to disable) catches V8 leaks
  // while keeping Playwright renderer RSS watchdog opt-in (undefined by default) so
  // Playwright's internal NetworkResourcesData metadata never trips false hard errors.
  const rawMaxJsHeapGrowth =
    values.get("--max-js-heap-growth-mb") ??
    env.OSCAR_UI_ENDURANCE_SWARM_MAX_JS_HEAP_GROWTH_MB ??
    env.OSCAR_UI_ENDURANCE_MAX_JS_HEAP_GROWTH_MB;
  const maxJsHeapGrowthMb =
    rawMaxJsHeapGrowth !== undefined && rawMaxJsHeapGrowth.trim() === "0"
      ? undefined
      : (parsePositiveInt(rawMaxJsHeapGrowth, "maxJsHeapGrowthMb", 10, 4_096) ?? 256);

  const rawMaxRendererRss =
    values.get("--max-renderer-rss-mb") ??
    env.OSCAR_UI_ENDURANCE_SWARM_MAX_RENDERER_RSS_MB ??
    env.OSCAR_UI_ENDURANCE_MAX_RENDERER_RSS_MB;
  const maxRendererRssMb =
    rawMaxRendererRss !== undefined && rawMaxRendererRss.trim() === "0"
      ? undefined
      : parsePositiveInt(rawMaxRendererRss, "maxRendererRssMb", 128, 16_384);

  const spectraDir = (values.get("--spectra-dir") ?? env.OSCAR_SPECTRA_DIR ?? "").trim() || undefined;
  const outputDir = (values.get("--output-dir") ?? env.OSCAR_UI_ENDURANCE_SWARM_OUTPUT_DIR ?? "").trim() || undefined;

  return {
    preset: rawPreset,
    ...(customStations ? {customStations} : {}),
    continuous,
    ...(effectiveMaxCycles === undefined ? {} : {maxCycles: effectiveMaxCycles}),
    ...(durationSeconds === undefined ? {} : {durationSeconds}),
    cycleIntervalMs,
    busyIntervalMs,
    staggerMs,
    wallboardSettleMs,
    operatorWallboardSettleMs,
    operatorRecycleCycles,
    ...(wallboardRecycleHours === undefined ? {} : {wallboardRecycleHours}),
    scopedHoldCycles,
    includeReservedLane,
    includeWallboardStation,
    individualOnly,
    restartOnCrash,
    ...(maxJsHeapGrowthMb === undefined ? {} : {maxJsHeapGrowthMb}),
    ...(maxRendererRssMb === undefined ? {} : {maxRendererRssMb}),
    ...(spectraDir ? {spectraDir} : {}),
    ...(outputDir ? {outputDir} : {}),
  };
}

export function buildSwarmStationPlan(
  options: UiEnduranceSwarmCliOptions,
  oracle?: LaneConfigOracle,
): SwarmStationPlan {
  let definitions: SwarmStationDefinitionInput[];
  if (options.customStations && options.customStations.length > 0) {
    definitions = [...options.customStations];
  } else {
    const oracleViews = oracle
      ? [...oracle.lanesByView.entries()]
          .filter(([, lanes]) => lanes.length > 0)
          .map(([viewKey]) => viewKey)
      : [];
    const primaryViews =
      options.preset === "all-views" && oracleViews.length > 0
        ? oracleViews
        : DEFAULT_SIX_STATION_OPERATOR_VIEWS.filter(
            (viewKey) => !oracle || (oracle.lanesByView.get(viewKey)?.length ?? 0) > 0,
          );
    const chosenViews = primaryViews.length > 0 ? primaryViews : [...DEFAULT_SIX_STATION_OPERATOR_VIEWS];
    definitions = chosenViews.map((token) => ({token}));
    if (options.includeWallboardStation) {
      definitions.push({token: WALLBOARD_STATION_TOKEN});
    }
  }

  const seenIds = new Set<string>();
  const laneOwners = new Map<string, string[]>();
  const stations: SwarmStationSpec[] = [];

  definitions.forEach((def, idx) => {
    const num = idx + 1;
    const isWallboard = def.token === WALLBOARD_STATION_TOKEN;
    const baseId = isWallboard ? `station-${num}-command-wallboard` : `station-${num}-${def.token}`;
    if (seenIds.has(baseId)) {
      throw new Error(`Duplicate station ID "${baseId}"`);
    }
    seenIds.add(baseId);

    const expectedLanes = isWallboard
      ? [...(oracle?.lanes.map((lane) => lane.name) ?? [])]
      : [...(oracle?.lanesByView.get(def.token) ?? [])];

    if (!isWallboard && oracle && expectedLanes.length === 0) {
      throw new Error(
        `Swarm station "${baseId}" references operational view "${def.token}" which has 0 configured lanes`,
      );
    }

    if (!isWallboard) {
      for (const lane of expectedLanes) {
        laneOwners.set(lane, [...(laneOwners.get(lane) ?? []), baseId]);
      }
    }

    const childArgs: string[] = [
      "--station-id", baseId,
      "--interval-ms", String(options.cycleIntervalMs),
      "--wallboard-settle-ms", String(isWallboard ? options.wallboardSettleMs : options.operatorWallboardSettleMs),
      "--operator-recycle-cycles", String(options.operatorRecycleCycles),
      "--scoped-hold-cycles", String(options.scopedHoldCycles),
    ];
    if (options.continuous) childArgs.push("--continuous");
    if (options.wallboardRecycleHours !== undefined) {
      childArgs.push("--wallboard-recycle-hours", String(options.wallboardRecycleHours));
    } else if (options.continuous) {
      childArgs.push("--wallboard-recycle-hours", "0");
    }
    if (options.maxCycles !== undefined) childArgs.push("--max-cycles", String(options.maxCycles));
    if (options.durationSeconds !== undefined) {
      childArgs.push("--duration-seconds", String(options.durationSeconds));
    }
    if (options.includeReservedLane) childArgs.push("--include-reserved-lane");
    if (options.maxJsHeapGrowthMb !== undefined) {
      childArgs.push("--max-js-heap-growth-mb", String(options.maxJsHeapGrowthMb));
    }
    if (options.maxRendererRssMb !== undefined) {
      childArgs.push("--max-renderer-rss-mb", String(options.maxRendererRssMb));
    }
    if (options.spectraDir) childArgs.push("--spectra-dir", options.spectraDir);
    if (def.username) childArgs.push("--username", def.username);
    if (def.passwordEnv) childArgs.push("--password-env", def.passwordEnv);

    if (isWallboard) {
      childArgs.push("--read-only-wallboard");
    } else {
      childArgs.push(
        "--pin-view", def.token,
        "--skip-unscoped-wallboard",
        "--busy-interval-ms", String(options.busyIntervalMs),
      );
      if (options.individualOnly) {
        childArgs.push("--individual-only");
      }
    }

    stations.push({
      stationId: baseId,
      role: isWallboard ? "wallboard" : "operator",
      ...(isWallboard ? {} : {pinView: def.token}),
      expectedLanes,
      ...(def.username ? {username: def.username} : {}),
      ...(def.passwordEnv ? {passwordEnv: def.passwordEnv} : {}),
      childArgs,
    });
  });

  const overlappingOperatorLanes = [...laneOwners.entries()]
    .filter(([, owners]) => owners.length > 1)
    .map(([lane]) => lane)
    .sort();

  return {
    stations,
    overlappingOperatorLanes,
    totalOperatorLanesCovered: laneOwners.size,
  };
}

export function aggregateSwarmSummary(params: {
  readonly runId: string;
  readonly status: "running" | "passed" | "failed" | "stopped";
  readonly startedAtIso: string;
  readonly nowIso?: string;
  readonly targetUrl: string;
  readonly outputDir: string;
  readonly plan: SwarmStationPlan;
  readonly states: readonly SwarmStationRuntimeState[];
}): AggregatedSwarmSummary {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const elapsedSeconds = Math.max(
    0,
    Math.round((Date.parse(nowIso) - Date.parse(params.startedAtIso)) / 1000),
  );

  let adjudicationsPassed = 0;
  let adjudicationsFailed = 0;
  let adjudicationsSkipped = 0;
  let alarmsClearedTotal = 0;
  let wallboardSamplesPassed = 0;
  let wallboardSamplesTotal = 0;
  let totalWallboardRecycles = 0;
  let totalErrors = 0;
  let totalRestarts = 0;
  let peakHeapMb = 0;
  let peakRendererRssMb = 0;
  let peakBrowserTreeRssMb = 0;
  let memoryWatchdogBreachedCount = 0;
  let wallboardSiteBacklog: number | undefined;
  let operatorSumBacklogTotal = 0;
  const representativeLatencies: number[] = [];

  const stationRows = params.states.map((st) => {
    const s = st.summary;
    const passed = s?.adjudications?.passed ?? 0;
    const failed = s?.adjudications?.failed ?? 0;
    const skipped = s?.adjudications?.skipped ?? 0;
    const cleared = s?.adjudications?.alarmsClearedTotal ?? passed;
    const wbTotal = s?.wallboards?.totalSamples ?? 0;
    const wbFailed = s?.wallboards?.failedSamples ?? 0;
    const wbPassed = Math.max(0, wbTotal - wbFailed);
    const wbRecycles =
      (s?.wallboards?.unscopedWallboardRecycles ?? 0) +
      (s?.wallboards?.scopedWallboardRecycles ?? 0);
    const errors = s?.errors?.errorCount ?? 0;
    const heapMb =
      st.spec.role === "wallboard"
        ? (s?.wallboards?.unscopedJsHeapLatestMb ?? s?.wallboards?.scopedJsHeapLatestMb ?? 0)
        : (s?.wallboards?.scopedJsHeapLatestMb ?? s?.wallboards?.unscopedJsHeapLatestMb ?? 0);
    const scopedJsHeapLatestMb =
      typeof s?.wallboards?.scopedJsHeapLatestMb === "number"
        ? Math.round(s.wallboards.scopedJsHeapLatestMb * 100) / 100
        : null;
    const topRendererRssMb = s?.wallboards?.topRendererRssLatestMb ?? 0;
    const topRendererRssPeakMb = s?.wallboards?.topRendererRssPeakMb ?? topRendererRssMb;
    const browserTreeRssMb = s?.wallboards?.browserTreeRssLatestMb ?? 0;
    const browserTreeRssPeakMb = s?.wallboards?.browserTreeRssPeakMb ?? browserTreeRssMb;
    const memoryWatchdogBreached = Boolean(s?.wallboards?.memoryWatchdogBreached);
    const queueDepth = s?.queueDepth?.latestInScopeTotal ?? 0;
    const peakQueueDepth = s?.queueDepth?.maxInScopeTotal ?? 0;
    const p50Ms = s?.adjudications?.latencyMs?.p50Ms ?? 0;
    const p95Ms = s?.adjudications?.latencyMs?.p95Ms ?? 0;
    const maxMs = s?.adjudications?.latencyMs?.maxMs ?? 0;

    adjudicationsPassed += passed;
    adjudicationsFailed += failed;
    adjudicationsSkipped += skipped;
    alarmsClearedTotal += cleared;
    wallboardSamplesPassed += wbPassed;
    wallboardSamplesTotal += wbTotal;
    totalWallboardRecycles += wbRecycles;
    totalErrors += errors;
    totalRestarts += st.restarts;
    peakHeapMb = Math.max(peakHeapMb, heapMb);
    peakRendererRssMb = Math.max(peakRendererRssMb, topRendererRssPeakMb);
    peakBrowserTreeRssMb = Math.max(peakBrowserTreeRssMb, browserTreeRssPeakMb);
    if (memoryWatchdogBreached) memoryWatchdogBreachedCount += 1;

    if (st.spec.role === "wallboard") {
      if (s?.queueDepth?.latestUnscopedTotal !== undefined) {
        wallboardSiteBacklog = s.queueDepth.latestUnscopedTotal;
      }
    } else {
      operatorSumBacklogTotal += queueDepth;
      if (p50Ms > 0) representativeLatencies.push(p50Ms);
      if (p95Ms > 0) representativeLatencies.push(p95Ms);
      if (maxMs > 0) representativeLatencies.push(maxMs);
    }

    return {
      stationId: st.spec.stationId,
      role: st.spec.role,
      scope: st.spec.pinView ?? "all(50-lanes)",
      state: st.state,
      pid: st.pid ?? null,
      restarts: st.restarts,
      adjudicationsPassed: passed,
      adjudicationsFailed: failed,
      adjudicationsSkipped: skipped,
      alarmsCleared: cleared,
      p50Ms,
      p95Ms,
      maxMs,
      wallboardPassed: wbPassed,
      wallboardTotal: wbTotal,
      wallboardRecycles: wbRecycles,
      queueDepth,
      peakQueueDepth,
      heapMb: Math.round(heapMb * 100) / 100,
      scopedJsHeapLatestMb,
      topRendererRssMb: Math.round(topRendererRssMb * 100) / 100,
      topRendererRssPeakMb: Math.round(topRendererRssPeakMb * 100) / 100,
      browserTreeRssMb: Math.round(browserTreeRssMb * 100) / 100,
      memoryWatchdogBreached,
      errors,
      outputDir: st.outputDir,
    };
  });

  const siteBacklogTotal = wallboardSiteBacklog ?? operatorSumBacklogTotal;
  const alarmsClearedPerHour =
    elapsedSeconds >= 10
      ? Math.round((alarmsClearedTotal / elapsedSeconds) * 3600 * 10) / 10
      : 0;
  const backlogVerdict: "CLEAR" | "ACTIVE_DRAINING" | "ELEVATED_BACKLOG" =
    siteBacklogTotal === 0
      ? "CLEAR"
      : siteBacklogTotal <= 25
        ? "ACTIVE_DRAINING"
        : "ELEVATED_BACKLOG";

  return {
    runId: params.runId,
    status: params.status,
    startedAt: params.startedAtIso,
    updatedAt: nowIso,
    elapsedSeconds,
    targetUrl: params.targetUrl,
    outputDir: params.outputDir,
    stationCount: params.states.length,
    operatorStationCount: params.states.filter((st) => st.spec.role === "operator").length,
    wallboardStationCount: params.states.filter((st) => st.spec.role === "wallboard").length,
    overlappingOperatorLanes: params.plan.overlappingOperatorLanes,
    totals: {
      adjudicationsPassed,
      adjudicationsFailed,
      adjudicationsSkipped,
      alarmsClearedTotal,
      alarmsClearedPerHour,
      wallboardSamplesPassed,
      wallboardSamplesTotal,
      totalWallboardRecycles,
      totalErrors,
      totalRestarts,
      combinedLatencyMs: computeDurationPercentiles(representativeLatencies),
      peakHeapMb: Math.round(peakHeapMb * 100) / 100,
      peakRendererRssMb: Math.round(peakRendererRssMb * 100) / 100,
      peakBrowserTreeRssMb: Math.round(peakBrowserTreeRssMb * 100) / 100,
      memoryWatchdogBreachedCount,
      siteBacklogTotal,
      operatorSumBacklogTotal,
      backlogVerdict,
    },
    stations: stationRows,
  };
}

export function renderSwarmSummaryMarkdown(summary: AggregatedSwarmSummary): string {
  const lines = [
    `# OSCAR Multi-Station Full-Workflow UI Endurance Swarm Report`,
    ``,
    `- **Run ID:** \`${summary.runId}\``,
    `- **Status:** \`${summary.status.toUpperCase()}\``,
    `- **Target:** \`${summary.targetUrl}\``,
    `- **Started:** \`${summary.startedAt}\` (elapsed \`${summary.elapsedSeconds}s\`, updated \`${summary.updatedAt}\`)`,
    `- **Stations:** \`${summary.stationCount}\` independent Chromium processes (\`${summary.operatorStationCount}\` scoped gate operator stations + \`${summary.wallboardStationCount}\` command-center wallboard; overlapping operator lanes: \`${summary.overlappingOperatorLanes.length}\`)`,
    `- **Combined Adjudications:** \`${summary.totals.adjudicationsPassed} passed\` (\`${summary.totals.alarmsClearedTotal}\` alarms cleared, \`${summary.totals.alarmsClearedPerHour}/hr\`), \`${summary.totals.adjudicationsFailed} failed\`, \`${summary.totals.adjudicationsSkipped} skipped\``,
    `- **Site Queue Backlog:** \`${summary.totals.siteBacklogTotal}\` unadjudicated site-wide (sum across gate stations: \`${summary.totals.operatorSumBacklogTotal}\`, verdict: \`${summary.totals.backlogVerdict}\`)`,
    `- **Wallboards & Errors:** \`${summary.totals.wallboardSamplesPassed}/${summary.totals.wallboardSamplesTotal} PASS\`, peak station JS heap \`${summary.totals.peakHeapMb} MB\`, peak renderer RSS \`${summary.totals.peakRendererRssMb} MB\`, peak browser tree RSS \`${summary.totals.peakBrowserTreeRssMb} MB\`, memory watchdogs breached \`${summary.totals.memoryWatchdogBreachedCount}\`, errors \`${summary.totals.totalErrors}\`, station restarts \`${summary.totals.totalRestarts}\``,
    ``,
    `## Per-Station Live Status`,
    ``,
    `| Station | Role | Scope | State | Cleared | Pass / Fail / Skip | p50 / p95 / max (ms) | Wallboards | Queue (Peak) | Heap (MB) | Renderer RSS (Peak MB) | Tree RSS (MB) | Watchdog | Errors | Restarts |`,
    `| :--- | :--- | :--- | :---: | ---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: | :---: | ---: | ---: |`,
    ...summary.stations.map(
      (s) =>
        `| \`${s.stationId}\` | \`${s.role}\` | \`${s.scope}\` | \`${s.state.toUpperCase()}\` | ${s.alarmsCleared} | ${s.adjudicationsPassed}/${s.adjudicationsFailed}/${s.adjudicationsSkipped} | ${s.p50Ms}/${s.p95Ms}/${s.maxMs} | ${s.wallboardPassed}/${s.wallboardTotal} | ${s.queueDepth} (${s.peakQueueDepth}) | ${s.heapMb} | ${s.topRendererRssMb} (${s.topRendererRssPeakMb}) | ${s.browserTreeRssMb} | ${s.memoryWatchdogBreached ? "BREACH" : "OK"} | ${s.errors} | ${s.restarts} |`,
    ),
    ``,
  ];
  return lines.join("\n");
}
