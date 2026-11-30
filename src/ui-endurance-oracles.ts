import {createHash, X509Certificate} from "node:crypto";
import {isIP} from "node:net";
import * as tls from "node:tls";
import {EXPANDED_VEHICLE_ID_POOL} from "./container-id-pool.js";
import {REQUIRED_OPERATIONAL_VIEW_KEYS, type LaneConfigOracle} from "./lane-config.js";

export const UI_ENDURANCE_PAGE_SIZE = 15;
export const MAX_BULK_ADJUDICATION_ROWS = 2;
export const DEFAULT_OPERATOR_RECYCLE_CYCLES = 12;

export const UI_ENDURANCE_WORKFLOWS = [
  "pwa-notification-detail",
  "scoped-quickview-inline",
  "event-log-filter-detail",
  "bounded-bulk-adjudication",
] as const;

export type UiEnduranceWorkflow = (typeof UI_ENDURANCE_WORKFLOWS)[number];

export const SECONDARY_INSPECTION_STATUSES = [
  "NONE",
  "REQUESTED",
  "COMPLETED",
] as const;

export type SecondaryInspectionStatus = (typeof SECONDARY_INSPECTION_STATUSES)[number];

export const INCIDENT_REPORT_FORMATS = ["PDF", "CSV", "JSON", "XLSX"] as const;

export type IncidentReportFormat = (typeof INCIDENT_REPORT_FORMATS)[number];

/**
 * Deterministic rotating fleet of 1,100 recurring vehicle identifiers (1,048 ISO 6346
 * checksum-valid containers from the container-video dataset plus 52 tractor fleet plates,
 * deliberately mixing uppercase/lowercase, spaces, and hyphens) so continuous endurance
 * cycles distribute vehicle passings uniformly across the fleet while periodically pairing
 * 2-pass confirmation re-scans without piling hundreds of passes onto a single ID.
 */
export const ENDURANCE_RECURRING_VEHICLE_IDS: readonly string[] = EXPANDED_VEHICLE_ID_POOL;

export function normalizeEnduranceVehicleId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-") return "";
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatSpacedVehicleQueryVariant(normalizedOrRaw: string): string {
  const norm = normalizeEnduranceVehicleId(normalizedOrRaw);
  if (/^[A-Z]{3}[UJZR][0-9]{7}$/.test(norm)) {
    return `${norm.slice(0, 4).toLowerCase()} ${norm.slice(4, 10)}-${norm.slice(10)}`;
  }
  if (norm.length >= 5) {
    return `${norm.slice(0, 2).toLowerCase()}-${norm.slice(2)}`;
  }
  return normalizedOrRaw.trim();
}

export type ResolvedEnduranceVehicleIdSource = "ocr-autofill" | "ocr-chip" | "none";

export function resolveEffectiveEnduranceVehicleId(
  autoFilledOcrValue: string,
  ocrSuggestionChipValue = "",
): {
  readonly vehicleId: string;
  readonly normalizedVehicleId: string;
  readonly preservedOcr: boolean;
  readonly source: ResolvedEnduranceVehicleIdSource;
} {
  const trimmedOcr = autoFilledOcrValue.trim();
  const normOcr = normalizeEnduranceVehicleId(trimmedOcr);
  if (normOcr.length >= 4) {
    return {
      vehicleId: trimmedOcr,
      normalizedVehicleId: normOcr,
      preservedOcr: true,
      source: "ocr-autofill",
    };
  }
  const trimmedChip = ocrSuggestionChipValue.trim();
  const normChip = normalizeEnduranceVehicleId(trimmedChip);
  if (normChip.length >= 4) {
    return {
      vehicleId: trimmedChip,
      normalizedVehicleId: normChip,
      preservedOcr: true,
      source: "ocr-chip",
    };
  }
  return {
    vehicleId: "",
    normalizedVehicleId: "",
    preservedOcr: false,
    source: "none",
  };
}

export interface IsotopeTestPlan {
  readonly mode: "single" | "multi" | "unknown-exclusivity";
  readonly preSelect: readonly string[];
  readonly finalExpected: readonly string[];
}

export const ISOTOPE_TEST_PLANS: readonly IsotopeTestPlan[] = [
  {
    mode: "multi",
    preSelect: ["Cesium137", "Cobalt60"],
    finalExpected: ["Cesium137", "Cobalt60"],
  },
  {
    mode: "unknown-exclusivity",
    preSelect: ["Americium", "Uranium235", "Unknown"],
    finalExpected: ["Unknown"],
  },
  {
    mode: "single",
    preSelect: ["Potassium"],
    finalExpected: ["Potassium"],
  },
] as const;

export interface CycleExecutionPlan {
  readonly cycleIndex: number;
  readonly workflow: UiEnduranceWorkflow;
  readonly scopedWatcherViewKey: string;
  readonly rotateScopedWatcher: boolean;
  readonly recycleOperatorTab: boolean;
  readonly operatorViewKey: string | null;
  readonly secondaryInspection: SecondaryInspectionStatus;
  readonly isotopePlan: IsotopeTestPlan;
  readonly qrClearMode: "delete-in-form" | "clear-all-in-dialog";
  readonly incidentReportFormat: IncidentReportFormat;
  readonly vehicleId: string;
  readonly normalizedVehicleId: string;
  readonly notes: string;
}

export interface AlarmEventSummary {
  readonly observationId: string;
  readonly laneId: string;
  readonly occupancyCount: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly status: string;
  readonly adjudicatedIdsCount: number;
}

export interface RenderedEventRow {
  readonly rowKey: string;
  readonly laneId: string;
  readonly occupancyCount: string;
  readonly status: string;
  readonly startTimeText: string;
}

export interface ScopedViewIsolationAssessment {
  readonly passed: boolean;
  readonly viewKey: string;
  readonly expectedLanes: readonly string[];
  readonly missingCardLanes: readonly string[];
  readonly unexpectedCardLanes: readonly string[];
  readonly outOfScopeTableLanes: readonly string[];
  readonly outOfScopeNotificationLanes: readonly string[];
  readonly mismatchedNotificationViews: readonly string[];
  readonly reason: string;
}

export interface PageZeroVisibilityAssessment {
  readonly eligibleNewAlarms: readonly AlarmEventSummary[];
  readonly expectedOnPageZero: readonly AlarmEventSummary[];
  readonly missingFromDom: readonly AlarmEventSummary[];
  readonly matchedInDom: readonly AlarmEventSummary[];
  readonly passed: boolean;
  readonly reason: string;
}

export interface UiEnduranceCliOptions {
  readonly maxCycles?: number;
  readonly durationSeconds?: number;
  readonly cycleIntervalMs: number;
  readonly scopedHoldCycles: number;
  readonly operatorRecycleCycles: number;
  readonly wallboardSettleMs: number;
  readonly readOnlyWallboard: boolean;
  readonly spectraDir?: string;
}

const BENIGN_VIEWER_CONSOLE_FRAGMENTS = [
  "Failed to load resource: the server responded with a status of 404",
  "MUI X: useResizeContainer",
  "QR Scan Error: No QR code found",
  "Failed to fetch DRF values",
  "net::ERR_CONNECTION_RESET",
  "net::ERR_NAME_NOT_RESOLVED",
  "net::ERR_NETWORK_CHANGED",
] as const;

/**
 * Filters expected browser console noise (optional HLS/retained-media 404 probes,
 * QR frame misses prior to detection, and offline external Sandia WebID DRF lookups)
 * while preserving real application errors and Service Worker registration failures.
 */
export function isBenignViewerConsoleError(text: string): boolean {
  if (text.includes("Service Worker registration failed")) return false;
  return BENIGN_VIEWER_CONSOLE_FRAGMENTS.some((fragment) => text.includes(fragment));
}

const ALARM_PRIORITY_ORDER = ["Gamma & Neutron", "Neutron", "Gamma"] as const;

export function alarmPriorityRank(status: string): number {
  const index = ALARM_PRIORITY_ORDER.indexOf(status as (typeof ALARM_PRIORITY_ORDER)[number]);
  return index >= 0 ? index : ALARM_PRIORITY_ORDER.length;
}

/**
 * Mirrors oscar-viewer's `sortEventsByAlarmPriority` (`TableHelpers.ts`):
 * `Gamma & Neutron` -> `Neutron` -> `Gamma` -> others, tie-broken by newest `startTime`.
 */
export function compareAlarmsByViewerPriority(
  left: Pick<AlarmEventSummary, "status" | "startTime">,
  right: Pick<AlarmEventSummary, "status" | "startTime">,
): number {
  const priorityDiff = alarmPriorityRank(left.status) - alarmPriorityRank(right.status);
  if (priorityDiff !== 0) return priorityDiff;
  return new Date(right.startTime).getTime() - new Date(left.startTime).getTime();
}

export function deriveAlarmStatusFromResult(result: Record<string, unknown>): string {
  const rawCategory = typeof result.alarmCategoryCode === "string"
    ? result.alarmCategoryCode.trim()
    : "";
  if (rawCategory.length > 0) return rawCategory;
  const gammaAlarm = result.gammaAlarm === true;
  const neutronAlarm = result.neutronAlarm === true;
  if (gammaAlarm && neutronAlarm) return "Gamma & Neutron";
  if (gammaAlarm) return "Gamma";
  if (neutronAlarm) return "Neutron";
  return "None";
}

export function isUnadjudicatedAlarm(event: AlarmEventSummary): boolean {
  return event.status !== "None" && event.adjudicatedIdsCount === 0;
}

/**
 * Computes which newly arrived alarms MUST appear on Page 0 (`PAGE_SIZE = 15`) of a
 * never-reloaded `EventTable` (`tableMode="alarmtable"`), accounting for priority sorting
 * so lower-priority alarms legitimately sorted below 15 higher-priority rows do not trigger
 * false failures, while any dropped Page-0 alarm is caught deterministically.
 */
export function assessPageZeroAlarmVisibility(params: {
  readonly currentPageZeroEvents: readonly AlarmEventSummary[];
  readonly newlyArrivedEvents: readonly AlarmEventSummary[];
  readonly renderedRows: readonly RenderedEventRow[];
  readonly allowedLanes?: ReadonlySet<string>;
  readonly pageSize?: number;
}): PageZeroVisibilityAssessment {
  const pageSize = params.pageSize ?? UI_ENDURANCE_PAGE_SIZE;
  const eligibleNewAlarms = params.newlyArrivedEvents
    .filter(isUnadjudicatedAlarm)
    .filter((event) => !params.allowedLanes || params.allowedLanes.has(event.laneId));

  if (eligibleNewAlarms.length === 0) {
    return {
      eligibleNewAlarms,
      expectedOnPageZero: [],
      missingFromDom: [],
      matchedInDom: [],
      passed: true,
      reason: "matched 0/0 Page-0 eligible alarms (0 total new in scope)",
    };
  }

  const incomingIdentities = new Set(
    eligibleNewAlarms.map((event) => `${event.laneId}:${String(event.occupancyCount).trim()}`),
  );
  const byKey = new Map<string, AlarmEventSummary>();
  for (const row of params.renderedRows) {
    if (alarmPriorityRank(row.status) >= ALARM_PRIORITY_ORDER.length) continue;
    if (params.allowedLanes && !params.allowedLanes.has(row.laneId)) continue;
    const identity = `${row.laneId}:${String(row.occupancyCount).trim()}`;
    if (incomingIdentities.has(identity)) continue;
    // EventTable formats startTime via `Date.prototype.toLocaleString()`, which has 1-second
    // resolution. Add +999 ms upper-bound tolerance for DOM-only rows (`dom:*`) so a concurrent
    // live MQTT row sharing the same displayed second at the Page-0 boundary (row 15) cannot
    // falsely sort behind a millisecond-precision incoming alarm that it legitimately displaced.
    const parsedDomStartMs = row.startTimeText ? Date.parse(row.startTimeText) : Number.NaN;
    const domStartIso = Number.isFinite(parsedDomStartMs)
      ? new Date(parsedDomStartMs + 999).toISOString()
      : "1970-01-01T00:00:00.000Z";
    byKey.set(`dom:${identity}`, {
      observationId: `dom:${identity}`,
      laneId: row.laneId,
      occupancyCount: String(row.occupancyCount).trim(),
      startTime: domStartIso,
      endTime: domStartIso,
      status: row.status,
      adjudicatedIdsCount: 0,
    });
  }
  for (const existing of params.currentPageZeroEvents) {
    if (!isUnadjudicatedAlarm(existing)) continue;
    if (params.allowedLanes && !params.allowedLanes.has(existing.laneId)) continue;
    const identity = `${existing.laneId}:${String(existing.occupancyCount).trim()}`;
    byKey.delete(`dom:${identity}`);
    byKey.set(`${identity}:${existing.startTime}`, existing);
  }
  for (const incoming of eligibleNewAlarms) {
    const identity = `${incoming.laneId}:${String(incoming.occupancyCount).trim()}`;
    byKey.delete(`dom:${identity}`);
    byKey.set(`${identity}:${incoming.startTime}`, incoming);
  }

  const projectedPageZero = [...byKey.values()]
    .sort(compareAlarmsByViewerPriority)
    .slice(0, pageSize);
  const projectedIds = new Set(projectedPageZero.map((event) => event.observationId));

  const expectedOnPageZero = eligibleNewAlarms.filter((event) => projectedIds.has(event.observationId));
  const matchedInDom: AlarmEventSummary[] = [];
  const missingFromDom: AlarmEventSummary[] = [];

  for (const expected of expectedOnPageZero) {
    const present = params.renderedRows.some((row) =>
      row.laneId === expected.laneId &&
      String(row.occupancyCount).trim() === String(expected.occupancyCount).trim(),
    );
    if (present) matchedInDom.push(expected);
    else missingFromDom.push(expected);
  }

  const passed = missingFromDom.length === 0;
  const reason = passed
    ? `matched ${matchedInDom.length}/${expectedOnPageZero.length} Page-0 eligible alarms (${eligibleNewAlarms.length} total new in scope)`
    : `missing ${missingFromDom.length}/${expectedOnPageZero.length} Page-0 alarms in DOM: ` +
      missingFromDom.map((item) => `${item.laneId}#${item.occupancyCount}(${item.status})`).join(", ");

  return {
    eligibleNewAlarms,
    expectedOnPageZero,
    missingFromDom,
    matchedInDom,
    passed,
    reason,
  };
}

/**
 * Returns true when a Service Worker notification carries a non-empty operational-view
 * `viewKey` from a prior scoped epoch (`viewKey !== activeScopedViewKey`), while keeping
 * unscoped notifications (`viewKey == null`) and active-epoch notifications intact.
 */
export function shouldPurgePriorScopedNotification(
  notificationViewKey: unknown,
  activeScopedViewKey: string,
): boolean {
  return (
    typeof notificationViewKey === "string" &&
    notificationViewKey.length > 0 &&
    notificationViewKey !== activeScopedViewKey
  );
}

/**
 * Evaluates strict fail-closed Operational View isolation across `LaneStatus` cards,
 * `EventTable` rows, and Service Worker `alarm-notification-*` payloads.
 */
export function assessScopedViewIsolation(params: {
  readonly viewKey: string;
  readonly oracle: LaneConfigOracle;
  readonly renderedCardLanes: readonly string[];
  readonly renderedTableRows: readonly RenderedEventRow[];
  readonly notifications: readonly {
    readonly tag: string;
    readonly laneId?: string;
    readonly viewKey?: string | null;
  }[];
}): ScopedViewIsolationAssessment {
  const configured = params.oracle.lanesByView.get(params.viewKey);
  if (!configured || configured.length === 0) {
    return {
      passed: false,
      viewKey: params.viewKey,
      expectedLanes: [],
      missingCardLanes: [],
      unexpectedCardLanes: [...params.renderedCardLanes],
      outOfScopeTableLanes: params.renderedTableRows.map((row) => row.laneId),
      outOfScopeNotificationLanes: [],
      mismatchedNotificationViews: [],
      reason: `operational view ${params.viewKey} has no lanes in oracle`,
    };
  }

  const expectedSet = new Set(configured);
  const actualCardSet = new Set(params.renderedCardLanes);

  const missingCardLanes = configured.filter((lane) => !actualCardSet.has(lane));
  const unexpectedCardLanes = [...actualCardSet].filter((lane) => !expectedSet.has(lane)).sort();
  const outOfScopeTableLanes = [
    ...new Set(
      params.renderedTableRows
        .map((row) => row.laneId)
        .filter((lane) => Boolean(lane) && !expectedSet.has(lane)),
    ),
  ].sort();

  const outOfScopeNotificationLanes: string[] = [];
  const mismatchedNotificationViews: string[] = [];
  for (const notification of params.notifications) {
    if (!notification.tag.startsWith("alarm-notification-")) continue;
    if ((notification.viewKey ?? null) !== params.viewKey) {
      mismatchedNotificationViews.push(`${notification.tag}:${String(notification.viewKey ?? "null")}`);
    }
    if (notification.laneId && !expectedSet.has(notification.laneId)) {
      outOfScopeNotificationLanes.push(notification.laneId);
    }
  }

  const passed =
    missingCardLanes.length === 0 &&
    unexpectedCardLanes.length === 0 &&
    outOfScopeTableLanes.length === 0 &&
    outOfScopeNotificationLanes.length === 0 &&
    mismatchedNotificationViews.length === 0;

  const issues: string[] = [];
  if (missingCardLanes.length > 0) issues.push(`missing cards=${missingCardLanes.join(",")}`);
  if (unexpectedCardLanes.length > 0) issues.push(`unexpected cards=${unexpectedCardLanes.join(",")}`);
  if (outOfScopeTableLanes.length > 0) issues.push(`leaked table lanes=${outOfScopeTableLanes.join(",")}`);
  if (outOfScopeNotificationLanes.length > 0) {
    issues.push(`leaked notification lanes=${[...new Set(outOfScopeNotificationLanes)].join(",")}`);
  }
  if (mismatchedNotificationViews.length > 0) {
    issues.push(`mismatched notification views=${mismatchedNotificationViews.join(",")}`);
  }

  return {
    passed,
    viewKey: params.viewKey,
    expectedLanes: [...configured],
    missingCardLanes,
    unexpectedCardLanes,
    outOfScopeTableLanes,
    outOfScopeNotificationLanes: [...new Set(outOfScopeNotificationLanes)].sort(),
    mismatchedNotificationViews,
    reason: passed
      ? `view=${params.viewKey} isolated cleanly (${configured.length} cards, ${params.renderedTableRows.length} rows)`
      : issues.join("; "),
  };
}

/**
 * Selects non-reserved unadjudicated alarm candidates for operator adjudication,
 * strictly excluding `reservedLaneLabel` (`Lane50`) and bounding bulk selection to `<= 2`.
 */
export function selectAdjudicationCandidates<T extends {laneId: string; occupancyCount: string}>(params: {
  readonly rows: readonly T[];
  readonly reservedLaneLabel: string;
  readonly allowedLanes?: ReadonlySet<string>;
  readonly recentlyAdjudicatedKeys?: ReadonlySet<string>;
  readonly count: number;
}): T[] {
  if (!Number.isSafeInteger(params.count) || params.count < 1 || params.count > MAX_BULK_ADJUDICATION_ROWS) {
    throw new Error(`Adjudication candidate count must be between 1 and ${MAX_BULK_ADJUDICATION_ROWS}`);
  }
  const reserved = params.reservedLaneLabel.trim();
  const selected: T[] = [];
  const seenKeys = new Set<string>();

  for (const row of params.rows) {
    const lane = row.laneId.trim();
    if (!lane || lane === reserved) continue;
    if (params.allowedLanes && !params.allowedLanes.has(lane)) continue;
    const identity = `${lane}#${String(row.occupancyCount).trim()}`;
    if (seenKeys.has(identity)) continue;
    if (params.recentlyAdjudicatedKeys?.has(identity)) continue;
    seenKeys.add(identity);
    selected.push(row);
    if (selected.length === params.count) break;
  }
  return selected;
}

/**
 * Builds the deterministic cycle execution plan so continuous runs exercise every
 * adjudication workflow, every operational view, every secondary inspection state,
 * single/multi/Unknown-exclusive isotope rules, file WebID UI controls, and QR camera scan modes.
 */
export function buildCycleExecutionPlan(params: {
  readonly cycleIndex: number;
  readonly runTag: string;
  readonly configuredViews?: readonly string[];
  readonly scopedHoldCycles: number;
  readonly operatorRecycleCycles?: number;
}): CycleExecutionPlan {
  if (!Number.isSafeInteger(params.cycleIndex) || params.cycleIndex < 0) {
    throw new Error("cycleIndex must be a non-negative safe integer");
  }
  const holdCycles = Math.max(1, params.scopedHoldCycles);
  const recycleCycles = Math.max(1, params.operatorRecycleCycles ?? DEFAULT_OPERATOR_RECYCLE_CYCLES);
  const views = params.configuredViews && params.configuredViews.length > 0
    ? params.configuredViews
    : REQUIRED_OPERATIONAL_VIEW_KEYS;

  const workflow = UI_ENDURANCE_WORKFLOWS[params.cycleIndex % UI_ENDURANCE_WORKFLOWS.length]!;
  const viewEpoch = Math.floor(params.cycleIndex / holdCycles);
  const scopedWatcherViewKey = views[viewEpoch % views.length]!;
  const rotateScopedWatcher = params.cycleIndex === 0 || params.cycleIndex % holdCycles === 0;
  const recycleOperatorTab = params.cycleIndex > 0 && params.cycleIndex % recycleCycles === 0;

  // Alternate operator workflows across scoped and unscoped surfaces so every
  // adjudication workflow is exercised under operational-view scoping and unscoped mode.
  let operatorViewKey: string | null = null;
  if (workflow === "scoped-quickview-inline") {
    operatorViewKey = views[params.cycleIndex % views.length]!;
  } else if (workflow === "pwa-notification-detail") {
    operatorViewKey = params.cycleIndex % 8 >= 4 ? scopedWatcherViewKey : null;
  } else if (workflow === "event-log-filter-detail") {
    operatorViewKey = params.cycleIndex % 8 >= 4 ? views[(params.cycleIndex + 1) % views.length]! : null;
  } else if (workflow === "bounded-bulk-adjudication") {
    operatorViewKey = params.cycleIndex % 8 >= 4 ? views[(params.cycleIndex + 2) % views.length]! : null;
  }

  const secondaryInspection =
    SECONDARY_INSPECTION_STATUSES[params.cycleIndex % SECONDARY_INSPECTION_STATUSES.length]!;
  const isotopePlan = ISOTOPE_TEST_PLANS[params.cycleIndex % ISOTOPE_TEST_PLANS.length]!;
  const qrClearMode = Math.floor(params.cycleIndex / 2) % 2 === 0
    ? "clear-all-in-dialog"
    : "delete-in-form";
  const incidentReportFormat =
    INCIDENT_REPORT_FORMATS[params.cycleIndex % INCIDENT_REPORT_FORMATS.length]!;
  const seq = String(params.cycleIndex + 1).padStart(5, "0");
  const safeTag = params.runTag.replace(/[^A-Za-z0-9-]/g, "").slice(-10) || "ENDURANCE";
  // Never assign synthetic/random Vehicle IDs: adjudication workflows populate Vehicle ID
  // exclusively when an OCR auto-fill or OCR suggestion chip is present for the occupancy.
  const vehicleId = "";
  const normalizedVehicleId = "";
  const scopeLabel = operatorViewKey ? `view=${operatorViewKey}` : "view=unscoped";
  const notes = `OSCAR automated UI endurance (${workflow}, ${scopeLabel}, run=${safeTag}, cycle=${seq})`;

  return {
    cycleIndex: params.cycleIndex,
    workflow,
    scopedWatcherViewKey,
    rotateScopedWatcher,
    recycleOperatorTab,
    operatorViewKey,
    secondaryInspection,
    isotopePlan,
    qrClearMode,
    incidentReportFormat,
    vehicleId,
    normalizedVehicleId,
    notes,
  };
}

export function parseUiEnduranceCliArgs(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): UiEnduranceCliOptions {
  const values = new Map<string, string>();
  const booleanFlags = new Set<string>();
  const valueFlags = new Set([
    "--max-cycles",
    "--duration-seconds",
    "--interval-ms",
    "--scoped-hold-cycles",
    "--operator-recycle-cycles",
    "--wallboard-settle-ms",
    "--spectra-dir",
  ]);
  const switchFlags = new Set(["--continuous", "--read-only-wallboard"]);

  for (let index = 0; index < args.length; index++) {
    const token = args[index] ?? "";
    if (switchFlags.has(token)) {
      if (booleanFlags.has(token)) throw new Error(`Duplicate argument ${token}`);
      booleanFlags.add(token);
      continue;
    }
    if (!valueFlags.has(token)) {
      throw new Error(`Unknown ui-endurance argument ${token}`);
    }
    if (values.has(token)) throw new Error(`Duplicate argument ${token}`);
    const next = args[index + 1];
    if (next === undefined || next.startsWith("-") || !next.trim()) {
      throw new Error(`${token} requires a non-empty value`);
    }
    values.set(token, next.trim());
    index++;
  }

  const parsePositiveInt = (raw: string | undefined, name: string, minimum: number, maximum: number): number | undefined => {
    if (raw === undefined || raw === "") return undefined;
    if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be a whole-number integer`);
    const parsed = Number(raw.trim());
    if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
      throw new Error(`${name} must be between ${minimum} and ${maximum}`);
    }
    return parsed;
  };

  const maxCycles = parsePositiveInt(
    values.get("--max-cycles") ?? env.UI_ENDURANCE_MAX_CYCLES,
    "maxCycles",
    1,
    1_000_000,
  );
  const durationSeconds = parsePositiveInt(
    values.get("--duration-seconds") ?? env.UI_ENDURANCE_DURATION_SECONDS,
    "durationSeconds",
    10,
    31_536_000,
  );
  const cycleIntervalMs = parsePositiveInt(
    values.get("--interval-ms") ?? env.UI_ENDURANCE_INTERVAL_MS,
    "cycleIntervalMs",
    2_000,
    3_600_000,
  ) ?? 20_000;
  const continuous = booleanFlags.has("--continuous") ||
    ["1", "true", "yes", "on"].includes((env.UI_ENDURANCE_CONTINUOUS ?? "").trim().toLowerCase());
  const readOnlyWallboard = booleanFlags.has("--read-only-wallboard") ||
    ["1", "true", "yes", "on"].includes((env.UI_ENDURANCE_READ_ONLY ?? "").trim().toLowerCase());

  const effectiveMaxCycles = !continuous && maxCycles === undefined && durationSeconds === undefined
    ? 4
    : maxCycles;
  const scopedHoldCycles = parsePositiveInt(
    values.get("--scoped-hold-cycles") ?? env.UI_ENDURANCE_SCOPED_HOLD_CYCLES,
    "scopedHoldCycles",
    1,
    10_000,
  ) ?? (effectiveMaxCycles !== undefined && effectiveMaxCycles <= 8 ? 1 : 4);
  const operatorRecycleCycles = parsePositiveInt(
    values.get("--operator-recycle-cycles") ?? env.UI_ENDURANCE_OPERATOR_RECYCLE_CYCLES,
    "operatorRecycleCycles",
    1,
    10_000,
  ) ?? DEFAULT_OPERATOR_RECYCLE_CYCLES;
  const wallboardSettleMs = parsePositiveInt(
    values.get("--wallboard-settle-ms") ?? env.UI_ENDURANCE_WALLBOARD_SETTLE_MS,
    "wallboardSettleMs",
    1_000,
    120_000,
  ) ?? 6_000;
  const rawSpectraDir = (values.get("--spectra-dir") ?? env.OSCAR_SPECTRA_DIR ?? "").trim();

  return {
    ...(effectiveMaxCycles === undefined ? {} : {maxCycles: effectiveMaxCycles}),
    ...(durationSeconds === undefined ? {} : {durationSeconds}),
    cycleIntervalMs,
    scopedHoldCycles,
    operatorRecycleCycles,
    wallboardSettleMs,
    readOnlyWallboard,
    ...(rawSpectraDir ? {spectraDir: rawSpectraDir} : {}),
  };
}

export function spkiSha256Base64FromCertDer(rawDer: Buffer): string {
  const cert = new X509Certificate(rawDer);
  const spkiDer = cert.publicKey.export({type: "spki", format: "der"});
  return createHash("sha256").update(spkiDer).digest("base64");
}

/**
 * Extracts SHA-256 SPKI hashes from the HTTPS endpoint's TLS certificate chain so
 * headless Chromium can pin `--ignore-certificate-errors-spki-list` and activate
 * `/sw.js` cleanly on self-signed test deployments without mutating host trust stores.
 */
export async function discoverTlsSpkiHashes(oscarBaseUrl: string, timeoutMs = 10_000): Promise<string[]> {
  const parsed = new URL(oscarBaseUrl);
  if (parsed.protocol !== "https:") return [];
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  const port = parsed.port ? Number(parsed.port) : 443;

  return new Promise<string[]>((resolve, reject) => {
    const socket = tls.connect({
      host: hostname,
      port,
      rejectUnauthorized: false,
      ...(isIP(hostname) === 0 ? {servername: hostname} : {}),
    });

    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Timed out discovering TLS SPKI hashes from ${hostname}:${port}`));
    }, timeoutMs);

    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    socket.once("secureConnect", () => {
      clearTimeout(timer);
      try {
        const hashes = new Set<string>();
        let current: tls.DetailedPeerCertificate | undefined = socket.getPeerCertificate(true);
        const visited = new Set<string>();
        while (current && current.raw && current.raw.length > 0) {
          const fingerprint = current.fingerprint256 || current.raw.toString("hex");
          if (visited.has(fingerprint)) break;
          visited.add(fingerprint);
          hashes.add(spkiSha256Base64FromCertDer(current.raw));
          if (!current.issuerCertificate || current.issuerCertificate === current) break;
          current = current.issuerCertificate;
        }
        socket.end();
        resolve([...hashes]);
      } catch (error) {
        socket.destroy();
        reject(error);
      }
    });
  });
}

export interface AlarmGridHydrationState {
  readonly seenObsRequests: number;
  readonly inFlightObsRequests: number;
  readonly lastObsEventMs: number;
  readonly nowMs: number;
  readonly renderedCardCount?: number | undefined;
  readonly expectedCardCount?: number | undefined;
  readonly cardsReadyAtMs?: number | null | undefined;
  readonly gridLoadingIndicators?: number | undefined;
  readonly quietWindowMs?: number | undefined;
}

/**
 * Determines whether a newly navigated or recycled wallboard page has finished both
 * lane discovery (`renderedCardCount >= expectedCardCount`) and all post-discovery
 * EventTable priority-tier observation requests. Waiting for `cardsReadyAtMs` prevents
 * premature return on cold `about:blank` tab recycles where an early health probe
 * finishes >600ms before `DataSourceContext` completes `/systems` + `/datastreams`
 * discovery and starts `EventTable.fetchPage(0)`.
 */
export function isAlarmGridHydrationSettled(state: AlarmGridHydrationState): boolean {
  const quietWindowMs = state.quietWindowMs ?? 800;
  if (state.seenObsRequests < 1 || state.inFlightObsRequests > 0) {
    return false;
  }
  if ((state.gridLoadingIndicators ?? 0) > 0) {
    return false;
  }
  if (state.expectedCardCount !== undefined) {
    if ((state.renderedCardCount ?? 0) < state.expectedCardCount) {
      return false;
    }
    if (state.cardsReadyAtMs === null || state.cardsReadyAtMs === undefined) {
      return false;
    }
  }
  const anchorMs = state.cardsReadyAtMs != null
    ? Math.max(state.lastObsEventMs, state.cardsReadyAtMs)
    : state.lastObsEventMs;
  return state.nowMs - anchorMs >= quietWindowMs;
}

function escapeCssAttr(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

/**
 * Builds a Playwright CSS selector for an EventTable DataGrid row that remains resilient
 * when `EventTable.tsx` upgrades a live MQTT event's `data-id` via `replaceRealtimeEventIdentity`:
 * - Fresh live MQTT rows initially carry `${parentNode}\u001f${laneId}\u001f${startTime}\u001f${endTime}`
 * - Once `resolveRealtimeEventForNotification` resolves `occupancyObsId`, `eventSelectionKey`
 *   upgrades the mounted row's `data-id` in-place to `${parentNode}\u001f${observationId}`.
 */
export function buildEventRowCssSelector(rowKey: string, observationId?: string): string {
  const selectors: string[] = [];
  const trimmedObsId = observationId?.trim() ?? "";
  if (trimmedObsId.length > 0) {
    const separatorIndex = rowKey.indexOf("\u001f");
    const parentNode = separatorIndex > 0 ? rowKey.slice(0, separatorIndex) : "Local Node";
    const resolvedKey = `${parentNode}\u001f${trimmedObsId}`;
    selectors.push(`.MuiDataGrid-row[data-id="${escapeCssAttr(resolvedKey)}"]`);
    if (resolvedKey !== rowKey && rowKey.length > 0) {
      selectors.push(`.MuiDataGrid-row[data-id="${escapeCssAttr(rowKey)}"]`);
    }
  } else if (rowKey.length > 0) {
    selectors.push(`.MuiDataGrid-row[data-id="${escapeCssAttr(rowKey)}"]`);
  }
  return selectors.join(", ");
}

/**
 * Extracts a safe relative `/sensorhub/api/...` path + query string from a ConSys
 * collection `links` array (`rel === "next"`). Rewrites upstream container origins
 * (for example `http://<host>:8282/sensorhub/api/...` behind Caddy) onto a pure
 * relative path so requests stay on the configured HTTPS `OSCAR_BASE_URL`, and
 * rejects any off-API path.
 */
export function extractConSysNextPath(links: unknown): string | null {
  if (!Array.isArray(links)) return null;
  for (const entry of links) {
    if (!entry || typeof entry !== "object") continue;
    const link = entry as {rel?: unknown; href?: unknown};
    if (link.rel !== "next" || typeof link.href !== "string") continue;
    const rawHref = link.href.trim();
    if (!rawHref) continue;
    try {
      const parsed = new URL(rawHref, "https://oscar.invalid");
      if (!parsed.pathname.startsWith("/sensorhub/api/")) {
        return null;
      }
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      return null;
    }
  }
  return null;
}

export interface ConSysPaginatedResponse<T> {
  readonly items?: readonly T[] | undefined;
  readonly links?: unknown;
}

/**
 * Follows ConSys `rel="next"` pagination links across all pages of a collection endpoint
 * (such as `/sensorhub/api/datastreams?limit=1000` on 50-lane + multi-camera topologies
 * with >1,000 datastreams), guarding against duplicate-link loops and unbounded page counts.
 */
export async function collectConSysPaginatedItems<T>(
  initialPath: string,
  fetchPage: (path: string) => Promise<ConSysPaginatedResponse<T>>,
  maxPages = 50,
): Promise<T[]> {
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new Error(`maxPages must be a positive integer (received ${maxPages})`);
  }
  const collected: T[] = [];
  const visited = new Set<string>();
  let nextPath: string | null = initialPath;

  while (nextPath !== null) {
    if (visited.has(nextPath)) {
      break;
    }
    if (visited.size >= maxPages) {
      throw new Error(`ConSys pagination exceeded maxPages=${maxPages} starting from ${initialPath}`);
    }
    visited.add(nextPath);
    const page = await fetchPage(nextPath);
    if (Array.isArray(page.items)) {
      collected.push(...page.items);
    }
    nextPath = extractConSysNextPath(page.links);
  }

  return collected;
}

export interface PageZeroRefillAssessment {
  readonly expectedRemainingTotal: number;
  readonly expectedVisibleOnPageZero: number;
  readonly visibleRowsAfter: number;
  readonly passed: boolean;
}

/**
 * Verifies that adjudicating `adjudicatedCount` row(s) on Page 0 (`tableMode="alarmtable"`)
 * automatically refills Page 0 from Page 1+ whenever `totalCountBefore - adjudicatedCount`
 * still has rows beyond the remaining Page 0 items, preventing Page 0 from draining to 0 rows
 * during 24/7/365 operation.
 */
export function assessPageZeroRefillAfterAdjudication(params: {
  readonly totalCountBefore: number;
  readonly adjudicatedCount: number;
  readonly visibleRowsAfter: number;
  readonly pageSize?: number;
}): PageZeroRefillAssessment {
  const pageSize = params.pageSize ?? UI_ENDURANCE_PAGE_SIZE;
  const expectedRemainingTotal = Math.max(0, params.totalCountBefore - params.adjudicatedCount);
  const expectedVisibleOnPageZero = Math.min(pageSize, expectedRemainingTotal);
  return {
    expectedRemainingTotal,
    expectedVisibleOnPageZero,
    visibleRowsAfter: params.visibleRowsAfter,
    passed: params.visibleRowsAfter >= expectedVisibleOnPageZero,
  };
}

export interface PageZeroReturnCutoffAssessment {
  readonly cutoffAdvanced: boolean;
  readonly observedCutoffs: readonly string[];
  readonly arrivalVisibleOnPageZero: boolean;
  readonly passed: boolean;
}

/**
 * Verifies that navigating Page 0 -> Page 1 -> Page 0 after a live alarm arrives advances
 * the `resultTime=../<cutoff>` query parameter (`latestCutoffRef` + `previousPageRef`) and
 * preserves the newly arrived alarm on Page 0 rather than reverting to the mount-time snapshot.
 */
export function assessPageZeroReturnCutoffPreservation(params: {
  readonly initialCutoffIso: string;
  readonly liveArrivalTimeIso: string;
  readonly returnedPageZeroQueryUrls: readonly string[];
  readonly renderedRowsOnReturn: readonly RenderedEventRow[];
  readonly expectedArrival: {readonly laneId: string; readonly occupancyCount: string};
}): PageZeroReturnCutoffAssessment {
  const initialMs = Date.parse(params.initialCutoffIso);
  const arrivalMs = Date.parse(params.liveArrivalTimeIso);
  const observedCutoffs: string[] = [];
  for (const rawUrl of params.returnedPageZeroQueryUrls) {
    try {
      const parsed = new URL(rawUrl, "https://oscar.invalid");
      if (parsed.searchParams.get("offset") !== "0") continue;
      const resultTime = parsed.searchParams.get("resultTime") ?? "";
      const cutoff = resultTime.startsWith("../") ? resultTime.slice(3).trim() : "";
      if (cutoff) observedCutoffs.push(cutoff);
    } catch {
      // ignore malformed URLs
    }
  }
  const cutoffAdvanced = Number.isFinite(initialMs) &&
    Number.isFinite(arrivalMs) &&
    observedCutoffs.some((cutoff) => {
      const cutoffMs = Date.parse(cutoff);
      return Number.isFinite(cutoffMs) && cutoffMs > initialMs && cutoffMs >= arrivalMs;
    });
  const arrivalVisibleOnPageZero = params.renderedRowsOnReturn.some(
    (row) =>
      row.laneId === params.expectedArrival.laneId &&
      String(row.occupancyCount).trim() === String(params.expectedArrival.occupancyCount).trim(),
  );
  return {
    cutoffAdvanced,
    observedCutoffs,
    arrivalVisibleOnPageZero,
    passed: cutoffAdvanced && arrivalVisibleOnPageZero,
  };
}

export interface EventTableTransitionState {
  readonly displayedRowsText: string;
  readonly expectedDisplayedRows?: RegExp | undefined;
  readonly seenObsRequests: number;
  readonly inFlightObsRequests: number;
  readonly lastObsEventMs: number;
  readonly actionCompletedAtMs: number;
  readonly nowMs: number;
  readonly gridLoadingIndicators: number;
  readonly rowsChanged: boolean;
  readonly quietWindowMs?: number | undefined;
  readonly changedRowsSettleMs?: number | undefined;
  readonly cacheSettleMs?: number | undefined;
}

/**
 * Determines whether an `EventTable` pagination or sort transition (`Page 0 -> Page 1 -> Page 0`
 * or `Newest first` toggle) has actually finished loading and committing its rows to the DOM.
 *
 * MUI `DataGrid` (`paginationMode="server"`) updates `.MuiTablePagination-displayedRows`
 * synchronously when `paginationModel` changes while keeping the previous page's rows mounted
 * beneath the loading overlay until `fetchPage()` resolves. Waiting for zero loading indicators,
 * zero in-flight observation requests, and a post-fetch quiet window (or bounded cache-hit settle
 * window when `prefetchNextPage` serves a page from memory) guarantees callers never scrape
 * stale Page-1 rows while `fetchPage(0)` is still in flight.
 */
export function isEventTableTransitionSettled(state: EventTableTransitionState): boolean {
  if (
    state.expectedDisplayedRows &&
    !state.expectedDisplayedRows.test(state.displayedRowsText.trim())
  ) {
    return false;
  }
  if (state.gridLoadingIndicators > 0 || state.inFlightObsRequests > 0) {
    return false;
  }
  const quietWindowMs = state.quietWindowMs ?? 350;
  if (state.seenObsRequests > 0) {
    return state.nowMs - state.lastObsEventMs >= quietWindowMs;
  }
  const changedRowsSettleMs = state.changedRowsSettleMs ?? 250;
  const cacheSettleMs = state.cacheSettleMs ?? 600;
  const elapsedSinceAction = state.nowMs - state.actionCompletedAtMs;
  if (state.rowsChanged) {
    return elapsedSinceAction >= changedRowsSettleMs;
  }
  return elapsedSinceAction >= cacheSettleMs;
}

/**
 * Returns true when an operator adjudication workflow cannot find enough non-reserved candidates
 * on priority-sorted Page 0 because accumulated reserved-lane alarms (for example `Lane50`
 * `Neutron` alarms on a compact topology) crowd Page 0 while additional alarms exist on later
 * pages, so switching the Alarm Table to `Newest first` (`toolbar-sort-time-only`) will surface
 * recent non-reserved alarms onto Page 0.
 */
export function shouldEnableNewestFirstFallback(params: {
  readonly rows: readonly RenderedEventRow[];
  readonly reservedLaneLabel: string;
  readonly allowedLanes?: ReadonlySet<string>;
  readonly recentlyAdjudicatedKeys?: ReadonlySet<string>;
  readonly requiredCount: number;
  readonly totalRowCount: number;
  readonly newestFirstActive: boolean;
}): boolean {
  if (params.newestFirstActive) return false;
  const available = selectAdjudicationCandidates({
    rows: params.rows,
    reservedLaneLabel: params.reservedLaneLabel,
    ...(params.allowedLanes ? {allowedLanes: params.allowedLanes} : {}),
    ...(params.recentlyAdjudicatedKeys
      ? {recentlyAdjudicatedKeys: params.recentlyAdjudicatedKeys}
      : {}),
    count: params.requiredCount,
  });
  if (available.length >= params.requiredCount) return false;
  const reserved = params.reservedLaneLabel.trim();
  const hasReservedRowsOnPage = params.rows.some((row) => row.laneId.trim() === reserved);
  return hasReservedRowsOnPage && params.totalRowCount > params.rows.length;
}

const TRANSIENT_ROW_SELECTION_PATTERNS = [
  /element was detached from the DOM/i,
  /element is not stable/i,
  /MuiDataGrid-overlay/i,
  /intercepts pointer events/i,
  /Timeout \d+ms exceeded[\s\S]*\.MuiDataGrid-row\[data-id=/i,
] as const;

/**
 * Classifies transient Playwright DOM-detachment / overlay / displacement errors that can occur
 * when a live MQTT alarm arrival or async table refresh shifts a chosen row off Page 0 between
 * candidate selection and checkbox interaction, allowing bounded fresh-candidate retries.
 */
export function isTransientRowSelectionError(errorMessage: string): boolean {
  return TRANSIENT_ROW_SELECTION_PATTERNS.some((pattern) => pattern.test(errorMessage));
}
