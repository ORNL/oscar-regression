import {createHash, X509Certificate} from "node:crypto";
import {isIP} from "node:net";
import * as tls from "node:tls";
import {EXPANDED_VEHICLE_ID_POOL} from "./container-id-pool.js";
import {REQUIRED_OPERATIONAL_VIEW_KEYS, type LaneConfigOracle} from "./lane-config.js";

export const UI_ENDURANCE_PAGE_SIZE = 15;
export const MAX_BULK_ADJUDICATION_ROWS = 2;
export const DEFAULT_OPERATOR_RECYCLE_CYCLES = 12;
export const DEFAULT_CONTINUOUS_WALLBOARD_RECYCLE_HOURS = 12;

export const UI_ENDURANCE_INDIVIDUAL_WORKFLOWS = [
  "pwa-notification-detail",
  "scoped-quickview-inline",
  "event-log-filter-detail",
] as const;

export const UI_ENDURANCE_WORKFLOWS = [
  ...UI_ENDURANCE_INDIVIDUAL_WORKFLOWS,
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
  readonly busyIntervalMs?: number;
  readonly scopedHoldCycles: number;
  readonly operatorRecycleCycles: number;
  readonly wallboardRecycleHours?: number;
  readonly wallboardSettleMs: number;
  readonly readOnlyWallboard: boolean;
  readonly includeReservedLane: boolean;
  readonly skipUnscopedWallboard: boolean;
  readonly individualOnly: boolean;
  readonly pinView?: string;
  readonly stationId?: string;
  readonly outputDir?: string;
  readonly username?: string;
  readonly passwordEnv?: string;
  readonly spectraDir?: string;
  readonly adjudicateLanes?: ReadonlySet<string>;
  readonly maxJsHeapGrowthMb?: number;
  readonly maxRendererRssMb?: number;
}

export function shouldRecycleWallboardTab(params: {
  readonly openedAtMs: number;
  readonly nowMs: number;
  readonly recycleHours?: number | undefined;
}): boolean {
  if (
    params.recycleHours === undefined ||
    !Number.isFinite(params.recycleHours) ||
    params.recycleHours <= 0 ||
    !Number.isFinite(params.openedAtMs) ||
    params.openedAtMs <= 0 ||
    !Number.isFinite(params.nowMs)
  ) {
    return false;
  }
  return params.nowMs - params.openedAtMs >= params.recycleHours * 3_600_000;
}

export interface BrowserTreeMemorySnapshot {
  readonly rendererCount: number;
  readonly topRendererRssMb: number;
  readonly browserTreeRssMb: number;
}

export interface EnduranceMemoryWatchdogAssessment {
  readonly elapsedHours: number;
  readonly jsHeapGrowthMb: number;
  readonly jsHeapSlopeMbPerHour: number | null;
  readonly topRendererRssMb: number;
  readonly browserTreeRssMb: number;
  readonly breached: boolean;
  readonly reasons: readonly string[];
}

export function parsePsTreeMemoryMb(
  psOutput: string,
  rootPid: number,
  options?: {readonly excludeRootPid?: boolean},
): BrowserTreeMemorySnapshot {
  if (!Number.isSafeInteger(rootPid) || rootPid <= 0) {
    return {rendererCount: 0, topRendererRssMb: 0, browserTreeRssMb: 0};
  }
  const excludeRoot = options?.excludeRootPid === true;
  const rows: Array<{pid: number; ppid: number; rssKb: number; args: string}> = [];
  for (const rawLine of psOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      rssKb: Number(match[3]),
      args: match[4] ?? "",
    });
  }
  const childrenByParent = new Map<number, number[]>();
  const rowByPid = new Map<number, {pid: number; ppid: number; rssKb: number; args: string}>();
  for (const row of rows) {
    rowByPid.set(row.pid, row);
    const list = childrenByParent.get(row.ppid);
    if (list) list.push(row.pid);
    else childrenByParent.set(row.ppid, [row.pid]);
  }
  const visited = new Set<number>();
  const stack = [rootPid];
  let totalRssKb = 0;
  let topRendererRssKb = 0;
  let rendererCount = 0;
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (visited.has(pid)) continue;
    visited.add(pid);
    const row = rowByPid.get(pid);
    if (row && (!excludeRoot || pid !== rootPid) && !/\bps\s+-eo\b/.test(row.args)) {
      totalRssKb += row.rssKb;
      if (row.args.includes("--type=renderer")) {
        rendererCount += 1;
        if (row.rssKb > topRendererRssKb) {
          topRendererRssKb = row.rssKb;
        }
      }
    }
    const kids = childrenByParent.get(pid);
    if (kids) {
      for (const kid of kids) {
        if (!visited.has(kid)) stack.push(kid);
      }
    }
  }
  return {
    rendererCount,
    topRendererRssMb: Math.round((topRendererRssKb / 1024) * 100) / 100,
    browserTreeRssMb: Math.round((totalRssKb / 1024) * 100) / 100,
  };
}

export function assessEnduranceMemoryWatchdog(params: {
  readonly baselineJsHeapMb: number;
  readonly latestJsHeapMb: number;
  readonly elapsedSeconds: number;
  readonly topRendererRssMb: number;
  readonly browserTreeRssMb: number;
  readonly maxJsHeapGrowthMb?: number | undefined;
  readonly maxRendererRssMb?: number | undefined;
}): EnduranceMemoryWatchdogAssessment {
  const elapsedHours = Math.max(0, params.elapsedSeconds / 3600);
  const jsHeapGrowthMb = Math.round((params.latestJsHeapMb - params.baselineJsHeapMb) * 100) / 100;
  const jsHeapSlopeMbPerHour = elapsedHours >= 0.25
    ? Math.round((jsHeapGrowthMb / elapsedHours) * 100) / 100
    : null;
  const reasons: string[] = [];
  if (
    params.maxJsHeapGrowthMb !== undefined &&
    params.baselineJsHeapMb > 0 &&
    jsHeapGrowthMb > params.maxJsHeapGrowthMb
  ) {
    reasons.push(
      `JS heap grew by +${jsHeapGrowthMb} MB (${params.baselineJsHeapMb} MB -> ${params.latestJsHeapMb} MB), exceeding cap +${params.maxJsHeapGrowthMb} MB`,
    );
  }
  if (
    params.maxRendererRssMb !== undefined &&
    params.topRendererRssMb > params.maxRendererRssMb
  ) {
    reasons.push(
      `Top Chromium renderer RSS reached ${params.topRendererRssMb} MB (tree=${params.browserTreeRssMb} MB), exceeding cap ${params.maxRendererRssMb} MB`,
    );
  }
  return {
    elapsedHours: Math.round(elapsedHours * 100) / 100,
    jsHeapGrowthMb,
    jsHeapSlopeMbPerHour,
    topRendererRssMb: params.topRendererRssMb,
    browserTreeRssMb: params.browserTreeRssMb,
    breached: reasons.length > 0,
    reasons,
  };
}

export interface DurationLatencySummary {
  readonly count: number;
  readonly avgMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export function computeDurationPercentiles(durationsMs: readonly number[]): DurationLatencySummary {
  const valid = durationsMs
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (valid.length === 0) {
    return {count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0};
  }
  const sum = valid.reduce((acc, value) => acc + value, 0);
  const percentile = (p: number): number => {
    const idx = Math.min(valid.length - 1, Math.max(0, Math.ceil((p / 100) * valid.length) - 1));
    return Math.round(valid[idx]!);
  };
  return {
    count: valid.length,
    avgMs: Math.round(sum / valid.length),
    p50Ms: percentile(50),
    p95Ms: percentile(95),
    maxMs: Math.round(valid[valid.length - 1]!),
  };
}

export function resolveAdaptiveCycleSleepMs(params: {
  readonly remainingUnadjudicated: number;
  readonly yieldedToSuiteLock: boolean;
  readonly idleIntervalMs: number;
  readonly busyIntervalMs?: number | undefined;
}): number {
  if (
    params.busyIntervalMs !== undefined &&
    !params.yieldedToSuiteLock &&
    params.remainingUnadjudicated > 0
  ) {
    return Math.min(params.idleIntervalMs, params.busyIntervalMs);
  }
  return params.idleIntervalMs;
}

export interface ObservationDisambiguators {
  readonly expectedStartTime?: string | undefined;
  readonly expectedStatus?: string | undefined;
  readonly preferUnadjudicated?: boolean | undefined;
}

function normalizeTimestampText(raw: string): string {
  return raw
    .replace(/[\u202f\u00a0]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses ISO-8601, US locale (`M/D/YYYY, h:mm:ss AM`), and compact two-span EventTable
 * timestamps (for example `3:45:12 PM11/21/2026` or `15:45:12 11/21/2026`) into epoch ms.
 */
export function parseEventTimestampMs(raw: string | undefined): number {
  if (!raw) return Number.NaN;
  const normalized = normalizeTimestampText(raw);
  if (!normalized) return Number.NaN;

  // EventTable's renderCompactTimestamp stacks time span above date span without whitespace.
  const twelveHourCompact = normalized.match(
    /^(\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M)\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})$/i,
  );
  if (twelveHourCompact) {
    const parsedCompact = Date.parse(`${twelveHourCompact[2]}, ${twelveHourCompact[1]}`);
    if (Number.isFinite(parsedCompact)) return parsedCompact;
  }

  const twentyFourHourCompact = normalized.match(
    /^(\d{1,2}:\d{2}:\d{2})\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})$/,
  );
  if (twentyFourHourCompact) {
    const parsedCompact = Date.parse(`${twentyFourHourCompact[2]}, ${twentyFourHourCompact[1]}`);
    if (Number.isFinite(parsedCompact)) return parsedCompact;
  }

  return Date.parse(normalized);
}

/**
 * Extracts the durable ConSys `occupancyObsId` from an EventTable `data-id` rowKey
 * (`${parentNode}\u001f${occupancyObsId}`), returning `""` for pre-resolution 4-segment
 * MQTT rowKeys (`${parentNode}\u001f${laneId}\u001f${startTime}\u001f${endTime}`).
 */
export function extractDurableObservationIdFromRowKey(rowKey: string | undefined): string {
  if (!rowKey) return "";
  const parts = rowKey.split("\u001f");
  if (parts.length !== 2) return "";
  return (parts[1] ?? "").trim();
}

/**
 * Returns true when `row` represents the same EventTable occupancy as `target`, preventing
 * a colliding historical `(laneId, occupancyCount)` row on Page 0 from masking live removal
 * of the adjudicated observation.
 */
export function isSameRenderedEventRow(
  row: RenderedEventRow,
  target: RenderedEventRow,
  observationId?: string,
): boolean {
  const rowObsId = extractDurableObservationIdFromRowKey(row.rowKey);
  const targetObsId = (observationId ?? "").trim() || extractDurableObservationIdFromRowKey(target.rowKey);
  if (rowObsId && targetObsId) {
    return rowObsId === targetObsId;
  }
  if (row.rowKey && target.rowKey && row.rowKey === target.rowKey) {
    return true;
  }
  if (
    row.laneId.trim() !== target.laneId.trim() ||
    String(row.occupancyCount).trim() !== String(target.occupancyCount).trim()
  ) {
    return false;
  }
  if (row.startTimeText && target.startTimeText) {
    const rowMs = parseEventTimestampMs(row.startTimeText);
    const targetMs = parseEventTimestampMs(target.startTimeText);
    if (Number.isFinite(rowMs) && Number.isFinite(targetMs)) {
      if (Math.abs(rowMs - targetMs) > 2_000) return false;
    } else if (normalizeTimestampText(row.startTimeText) !== normalizeTimestampText(target.startTimeText)) {
      return false;
    }
  }
  if (row.status && target.status && row.status.trim().toLowerCase() !== target.status.trim().toLowerCase()) {
    return false;
  }
  return true;
}

/**
 * Extracts the authoritative `parameters.occupancyObsId` from a QuickView or Detail
 * `POST /sensorhub/api/controlstreams/<id>/commands` adjudication submission payload.
 */
export function extractAdjudicationCommandOccupancyObsId(
  url: string,
  method: string,
  postData: string | null | undefined,
): string | null {
  if (method.trim().toUpperCase() !== "POST" || !postData) return null;
  try {
    const parsedUrl = new URL(url, "https://oscar.invalid");
    if (!/\/sensorhub\/api\/controlstreams\/[^/]+\/commands$/.test(parsedUrl.pathname)) {
      return null;
    }
    const payload = JSON.parse(postData) as {parameters?: {occupancyObsId?: unknown}} | null;
    const rawObsId = payload?.parameters?.occupancyObsId;
    if (typeof rawObsId !== "string") return null;
    const trimmed = rawObsId.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Disambiguates colliding `(laneId, occupancyCount)` observations across multi-year
 * archives by scoring candidates against the rendered row's `startTime` (exact formatted
 * match or within `startTimeToleranceMs`, default `60s`), alarm `status`, and unadjudicated
 * state (`adjudicatedIdsCount === 0`) before falling back to newest.
 */
export function selectBestObservationForLaneOccupancy(params: {
  readonly candidates: readonly AlarmEventSummary[];
  readonly laneId?: string | undefined;
  readonly occupancyCount: string;
  readonly expectedStartTime?: string | undefined;
  readonly expectedStatus?: string | undefined;
  readonly preferUnadjudicated?: boolean | undefined;
  readonly startTimeToleranceMs?: number | undefined;
}): AlarmEventSummary | null {
  const targetCount = String(params.occupancyCount).trim();
  const targetLane = params.laneId?.trim();
  const matching = params.candidates.filter((candidate) => {
    if (String(candidate.occupancyCount).trim() !== targetCount) return false;
    if (targetLane && candidate.laneId.trim() !== targetLane) return false;
    return true;
  });
  if (matching.length === 0) return null;
  if (matching.length === 1) return matching[0]!;

  const toleranceMs = params.startTimeToleranceMs ?? 60_000;
  const expectedStartNorm = params.expectedStartTime ? normalizeTimestampText(params.expectedStartTime) : "";
  const expectedMs = parseEventTimestampMs(params.expectedStartTime);
  const expectedStatusNorm = params.expectedStatus?.trim().toLowerCase() ?? "";
  const preferUnadjudicated = params.preferUnadjudicated ?? true;

  const scored = matching.map((candidate, index) => {
    let score = 0;
    const candidateMs = parseEventTimestampMs(candidate.startTime);
    let timeDiffMs = Number.POSITIVE_INFINITY;

    if (expectedStartNorm.length > 0) {
      const candidateRawNorm = normalizeTimestampText(candidate.startTime);
      let exactFormattedMatch = candidateRawNorm === expectedStartNorm;
      if (!exactFormattedMatch && Number.isFinite(candidateMs)) {
        const date = new Date(candidateMs);
        const localeCombined = normalizeTimestampText(date.toLocaleString("en-US"));
        const localeDateThenTime = normalizeTimestampText(
          `${date.toLocaleDateString("en-US")}, ${date.toLocaleTimeString("en-US")}`,
        );
        const localeTimeThenDate = normalizeTimestampText(
          `${date.toLocaleTimeString("en-US")} ${date.toLocaleDateString("en-US")}`,
        );
        exactFormattedMatch =
          expectedStartNorm === localeCombined ||
          expectedStartNorm === localeDateThenTime ||
          expectedStartNorm === localeTimeThenDate;
      }
      if (Number.isFinite(expectedMs) && Number.isFinite(candidateMs)) {
        timeDiffMs = Math.abs(candidateMs - expectedMs);
      }
      if (exactFormattedMatch || timeDiffMs <= 2_000) {
        score += 1_000;
      } else if (timeDiffMs <= toleranceMs) {
        score += 800;
      }
    }

    if (expectedStatusNorm.length > 0 && candidate.status.trim().toLowerCase() === expectedStatusNorm) {
      score += 300;
    }

    if (preferUnadjudicated && candidate.adjudicatedIdsCount === 0) {
      score += 100;
    }

    return {
      candidate,
      index,
      score,
      timeDiffMs,
      candidateMs: Number.isFinite(candidateMs) ? candidateMs : Number.NEGATIVE_INFINITY,
    };
  });

  scored.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    const leftHasCloseTime = left.timeDiffMs <= toleranceMs;
    const rightHasCloseTime = right.timeDiffMs <= toleranceMs;
    if (leftHasCloseTime && rightHasCloseTime && left.timeDiffMs !== right.timeDiffMs) {
      return left.timeDiffMs - right.timeDiffMs;
    }
    if (right.candidateMs !== left.candidateMs) {
      return right.candidateMs - left.candidateMs;
    }
    return left.index - right.index;
  });

  return scored[0]?.candidate ?? null;
}

/**
 * Parses a comma-separated list of active lanes eligible for operator adjudication
 * (`OSCAR_UI_ENDURANCE_ADJUDICATE_LANES` / `--adjudicate-lanes`), returning `undefined`
 * when unset or empty so full-fleet deployments remain unrestricted.
 */
export function parseAdjudicateLanes(raw: string | undefined): Set<string> | undefined {
  if (!raw) return undefined;
  const lanes = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return lanes.length > 0 ? new Set(lanes) : undefined;
}

/**
 * Intersects an operational view's lane set (`viewLanes`) with optional active
 * `adjudicateLanes` so mixed live + historical deployments only target lanes with active
 * `LaneSystem` modules for adjudication while preserving full-fleet wallboard checks.
 */
export function resolveAdjudicationLanes(
  viewLanes: ReadonlySet<string> | undefined,
  adjudicateLanes: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined {
  if (!adjudicateLanes || adjudicateLanes.size === 0) {
    return viewLanes;
  }
  if (!viewLanes) {
    return adjudicateLanes;
  }
  const intersected = new Set<string>();
  for (const lane of viewLanes) {
    if (adjudicateLanes.has(lane)) {
      intersected.add(lane);
    }
  }
  return intersected;
}

/**
 * Selects operational views whose lanes intersect `adjudicateLanes` (preferring views with
 * at least one non-reserved active lane) so operator workflows never rotate onto historical-only
 * views with zero active lanes while `scopedWatcherViewKey` continues rotating across all views.
 */
export function filterOperatorViewsForAdjudicateLanes(params: {
  readonly configuredViews: readonly string[];
  readonly lanesByView?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly adjudicateLanes?: ReadonlySet<string> | undefined;
  readonly reservedLaneLabel?: string | undefined;
}): string[] {
  if (!params.adjudicateLanes || params.adjudicateLanes.size === 0 || !params.lanesByView) {
    return [...params.configuredViews];
  }
  const reserved = params.reservedLaneLabel?.trim() ?? "";
  const nonReservedActive = params.configuredViews.filter((viewKey) => {
    const lanes = params.lanesByView!.get(viewKey) ?? [];
    return lanes.some((lane) => params.adjudicateLanes!.has(lane) && (!reserved || lane !== reserved));
  });
  if (nonReservedActive.length > 0) {
    return nonReservedActive;
  }
  const anyActive = params.configuredViews.filter((viewKey) => {
    const lanes = params.lanesByView!.get(viewKey) ?? [];
    return lanes.some((lane) => params.adjudicateLanes!.has(lane));
  });
  return anyActive.length > 0 ? anyActive : [...params.configuredViews];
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
    const parsedDomStartMs = parseEventTimestampMs(row.startTimeText);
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
 * Selects unadjudicated alarm candidates for operator adjudication, excluding
 * `reservedLaneLabel` when non-empty (default `Lane50`; pass `""` to include all lanes)
 * and bounding bulk selection to `<= 2`.
 */
export function selectAdjudicationCandidates<
  T extends {laneId: string; occupancyCount: string; observationId?: string; rowKey?: string},
>(params: {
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
    if (!lane || (reserved.length > 0 && lane === reserved)) continue;
    if (params.allowedLanes && !params.allowedLanes.has(lane)) continue;
    const laneOccKey = `${lane}#${String(row.occupancyCount).trim()}`;
    const obsId = (row.observationId ?? "").trim() || extractDurableObservationIdFromRowKey(row.rowKey);
    const dedupKey = obsId ? `obs:${obsId}` : laneOccKey;
    if (seenKeys.has(dedupKey)) continue;
    if (
      params.recentlyAdjudicatedKeys?.has(laneOccKey) ||
      (obsId.length > 0 &&
        (params.recentlyAdjudicatedKeys?.has(`obs:${obsId}`) ||
          params.recentlyAdjudicatedKeys?.has(obsId)))
    ) {
      continue;
    }
    seenKeys.add(dedupKey);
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
  readonly configuredViews?: readonly string[] | undefined;
  readonly operatorViews?: readonly string[] | undefined;
  readonly scopedHoldCycles: number;
  readonly operatorRecycleCycles?: number | undefined;
  readonly pinView?: string | undefined;
  readonly stationId?: string | undefined;
  readonly individualOnly?: boolean | undefined;
}): CycleExecutionPlan {
  if (!Number.isSafeInteger(params.cycleIndex) || params.cycleIndex < 0) {
    throw new Error("cycleIndex must be a non-negative safe integer");
  }
  const holdCycles = Math.max(1, params.scopedHoldCycles);
  const recycleCycles = Math.max(1, params.operatorRecycleCycles ?? DEFAULT_OPERATOR_RECYCLE_CYCLES);
  const pinnedView = params.pinView?.trim() || undefined;
  const views = pinnedView
    ? [pinnedView]
    : params.configuredViews && params.configuredViews.length > 0
      ? params.configuredViews
      : REQUIRED_OPERATIONAL_VIEW_KEYS;
  const opViews = pinnedView
    ? [pinnedView]
    : params.operatorViews && params.operatorViews.length > 0
      ? params.operatorViews
      : views;

  const workflowPool = params.individualOnly
    ? UI_ENDURANCE_INDIVIDUAL_WORKFLOWS
    : UI_ENDURANCE_WORKFLOWS;
  const workflow = workflowPool[params.cycleIndex % workflowPool.length]!;
  const viewEpoch = Math.floor(params.cycleIndex / holdCycles);
  const scopedWatcherViewKey = pinnedView ?? views[viewEpoch % views.length]!;
  const rotateScopedWatcher = pinnedView
    ? params.cycleIndex === 0
    : params.cycleIndex === 0 || params.cycleIndex % holdCycles === 0;
  const recycleOperatorTab = params.cycleIndex > 0 && params.cycleIndex % recycleCycles === 0;

  // Alternate operator workflows across scoped and unscoped surfaces unless pinned to a
  // single operational view (multi-station mode keeps each operator station strictly inside
  // its assigned gate view so sibling stations never contend on the same lanes).
  let operatorViewKey: string | null = null;
  if (pinnedView) {
    operatorViewKey = pinnedView;
  } else if (workflow === "scoped-quickview-inline") {
    operatorViewKey = opViews[params.cycleIndex % opViews.length]!;
  } else if (workflow === "pwa-notification-detail") {
    operatorViewKey = params.cycleIndex % 8 >= 4
      ? (opViews.includes(scopedWatcherViewKey)
          ? scopedWatcherViewKey
          : opViews[params.cycleIndex % opViews.length]!)
      : null;
  } else if (workflow === "event-log-filter-detail") {
    operatorViewKey = params.cycleIndex % 8 >= 4 ? opViews[(params.cycleIndex + 1) % opViews.length]! : null;
  } else if (workflow === "bounded-bulk-adjudication") {
    operatorViewKey = params.cycleIndex % 8 >= 4 ? opViews[(params.cycleIndex + 2) % opViews.length]! : null;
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
  const stationLabel = params.stationId?.trim() ? `, station=${params.stationId.trim()}` : "";
  const notes = `OSCAR automated UI endurance (${workflow}, ${scopeLabel}${stationLabel}, run=${safeTag}, cycle=${seq})`;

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
    "--busy-interval-ms",
    "--scoped-hold-cycles",
    "--operator-recycle-cycles",
    "--wallboard-recycle-hours",
    "--wallboard-settle-ms",
    "--spectra-dir",
    "--adjudicate-lanes",
    "--pin-view",
    "--station-id",
    "--output-dir",
    "--username",
    "--password-env",
    "--max-js-heap-growth-mb",
    "--max-renderer-rss-mb",
  ]);
  const switchFlags = new Set([
    "--continuous",
    "--read-only-wallboard",
    "--include-reserved-lane",
    "--skip-unscoped-wallboard",
    "--individual-only",
  ]);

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
  const busyIntervalMs = parsePositiveInt(
    values.get("--busy-interval-ms") ??
      env.OSCAR_UI_ENDURANCE_BUSY_INTERVAL_MS ??
      env.UI_ENDURANCE_BUSY_INTERVAL_MS,
    "busyIntervalMs",
    500,
    3_600_000,
  );
  const continuous = booleanFlags.has("--continuous") ||
    ["1", "true", "yes", "on"].includes((env.UI_ENDURANCE_CONTINUOUS ?? "").trim().toLowerCase());
  const readOnlyWallboard = booleanFlags.has("--read-only-wallboard") ||
    ["1", "true", "yes", "on"].includes((env.UI_ENDURANCE_READ_ONLY ?? "").trim().toLowerCase());
  const includeReservedLane = booleanFlags.has("--include-reserved-lane") ||
    ["1", "true", "yes", "on"].includes(
      (env.OSCAR_UI_ENDURANCE_INCLUDE_RESERVED_LANE ?? env.UI_ENDURANCE_INCLUDE_RESERVED_LANE ?? "")
        .trim()
        .toLowerCase(),
    );
  const skipUnscopedWallboard = booleanFlags.has("--skip-unscoped-wallboard") ||
    ["1", "true", "yes", "on"].includes(
      (env.OSCAR_UI_ENDURANCE_SKIP_UNSCOPED_WALLBOARD ?? env.UI_ENDURANCE_SKIP_UNSCOPED_WALLBOARD ?? "")
        .trim()
        .toLowerCase(),
    );
  const individualOnly = booleanFlags.has("--individual-only") ||
    ["1", "true", "yes", "on"].includes(
      (env.OSCAR_UI_ENDURANCE_INDIVIDUAL_ONLY ?? env.UI_ENDURANCE_INDIVIDUAL_ONLY ?? "")
        .trim()
        .toLowerCase(),
    );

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
  const rawWallboardRecycleHours =
    values.get("--wallboard-recycle-hours") ??
    env.OSCAR_UI_ENDURANCE_WALLBOARD_RECYCLE_HOURS ??
    env.UI_ENDURANCE_WALLBOARD_RECYCLE_HOURS;
  const wallboardRecycleHours =
    rawWallboardRecycleHours !== undefined && rawWallboardRecycleHours.trim() === "0"
      ? undefined
      : (parsePositiveInt(rawWallboardRecycleHours, "wallboardRecycleHours", 1, 168) ??
        (continuous ? DEFAULT_CONTINUOUS_WALLBOARD_RECYCLE_HOURS : undefined));
  const wallboardSettleMs = parsePositiveInt(
    values.get("--wallboard-settle-ms") ?? env.UI_ENDURANCE_WALLBOARD_SETTLE_MS,
    "wallboardSettleMs",
    1_000,
    120_000,
  ) ?? 6_000;
  const rawSpectraDir = (values.get("--spectra-dir") ?? env.OSCAR_SPECTRA_DIR ?? "").trim();
  const adjudicateLanes = parseAdjudicateLanes(
    values.get("--adjudicate-lanes") ??
      env.OSCAR_UI_ENDURANCE_ADJUDICATE_LANES ??
      env.UI_ENDURANCE_ADJUDICATE_LANES,
  );
  const pinView = (
    values.get("--pin-view") ??
    env.OSCAR_UI_ENDURANCE_PIN_VIEW ??
    env.UI_ENDURANCE_PIN_VIEW ??
    ""
  ).trim();
  if (pinView && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(pinView)) {
    throw new Error(`Invalid pinView "${pinView}"; expected lowercase operational view slug`);
  }
  const stationId = (
    values.get("--station-id") ??
    env.OSCAR_UI_ENDURANCE_STATION_ID ??
    env.UI_ENDURANCE_STATION_ID ??
    ""
  ).trim();
  if (stationId && !/^[A-Za-z0-9._-]{1,48}$/.test(stationId)) {
    throw new Error(`Invalid stationId "${stationId}"; expected 1-48 [A-Za-z0-9._-] characters`);
  }
  const outputDir = (
    values.get("--output-dir") ??
    env.OSCAR_UI_ENDURANCE_OUTPUT_DIR ??
    env.UI_ENDURANCE_OUTPUT_DIR ??
    ""
  ).trim();
  const username = (
    values.get("--username") ??
    env.OSCAR_UI_ENDURANCE_USERNAME ??
    ""
  ).trim();
  const passwordEnv = (
    values.get("--password-env") ??
    env.OSCAR_UI_ENDURANCE_PASSWORD_ENV ??
    ""
  ).trim();
  if (passwordEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(passwordEnv)) {
    throw new Error(`Invalid passwordEnv "${passwordEnv}"; expected environment variable name`);
  }
  const rawMaxJsHeapGrowth =
    values.get("--max-js-heap-growth-mb") ??
    env.OSCAR_UI_ENDURANCE_MAX_JS_HEAP_GROWTH_MB ??
    env.UI_ENDURANCE_MAX_JS_HEAP_GROWTH_MB;
  const maxJsHeapGrowthMb =
    rawMaxJsHeapGrowth !== undefined && rawMaxJsHeapGrowth.trim() === "0"
      ? undefined
      : parsePositiveInt(rawMaxJsHeapGrowth, "maxJsHeapGrowthMb", 10, 4_096);
  const rawMaxRendererRss =
    values.get("--max-renderer-rss-mb") ??
    env.OSCAR_UI_ENDURANCE_MAX_RENDERER_RSS_MB ??
    env.UI_ENDURANCE_MAX_RENDERER_RSS_MB;
  const maxRendererRssMb =
    rawMaxRendererRss !== undefined && rawMaxRendererRss.trim() === "0"
      ? undefined
      : parsePositiveInt(rawMaxRendererRss, "maxRendererRssMb", 128, 16_384);
  if (skipUnscopedWallboard && !pinView) {
    throw new Error("--skip-unscoped-wallboard requires --pin-view <viewKey>");
  }

  return {
    ...(effectiveMaxCycles === undefined ? {} : {maxCycles: effectiveMaxCycles}),
    ...(durationSeconds === undefined ? {} : {durationSeconds}),
    cycleIntervalMs,
    ...(busyIntervalMs === undefined ? {} : {busyIntervalMs}),
    scopedHoldCycles,
    operatorRecycleCycles,
    ...(wallboardRecycleHours === undefined ? {} : {wallboardRecycleHours}),
    wallboardSettleMs,
    readOnlyWallboard,
    includeReservedLane,
    skipUnscopedWallboard,
    individualOnly,
    ...(pinView ? {pinView} : {}),
    ...(stationId ? {stationId} : {}),
    ...(outputDir ? {outputDir} : {}),
    ...(username ? {username} : {}),
    ...(passwordEnv ? {passwordEnv} : {}),
    ...(rawSpectraDir ? {spectraDir: rawSpectraDir} : {}),
    ...(adjudicateLanes ? {adjudicateLanes} : {}),
    ...(maxJsHeapGrowthMb === undefined ? {} : {maxJsHeapGrowthMb}),
    ...(maxRendererRssMb === undefined ? {} : {maxRendererRssMb}),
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
 * Returns true when an operator adjudication workflow cannot find enough eligible candidates
 * on priority-sorted Page 0 because accumulated reserved-lane alarms (for example `Lane50`
 * `Neutron` alarms) or historical-only lanes outside `allowedLanes` crowd Page 0 while
 * additional alarms exist on later pages, so switching the Alarm Table to `Newest first`
 * (`toolbar-sort-time-only`) will surface recent eligible alarms onto Page 0.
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
  const hasCrowdingRowsOnPage = params.rows.some((row) => {
    const lane = row.laneId.trim();
    if (reserved.length > 0 && lane === reserved) return true;
    if (params.allowedLanes && !params.allowedLanes.has(lane)) return true;
    return false;
  });
  return hasCrowdingRowsOnPage && params.totalRowCount > params.rows.length;
}

const TRANSIENT_ROW_SELECTION_PATTERNS = [
  /element was detached from the DOM/i,
  /element is not stable/i,
  /MuiDataGrid-overlay/i,
  /intercepts pointer events/i,
  /Clicking the checkbox did not change its state/i,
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

export interface VehicleSearchCatalogPassLike {
  readonly laneName?: unknown;
  readonly vehicleId?: unknown;
  readonly normalizedVehicleId?: unknown;
  readonly startTime?: unknown;
  readonly endTime?: unknown;
  readonly timestamp?: unknown;
  readonly isAlarm?: unknown;
  readonly gammaAlarm?: unknown;
  readonly neutronAlarm?: unknown;
}

/**
 * Resolves the full set of lane labels permitted on historical `/event-log?view=<key>` views.
 * OSCAR >= 4.5.5 hides retired lanes from live operational views (Dashboard/Map/Health) while
 * intentionally retaining 100% of retired-lane historical events under their configured view.
 */
export function resolveHistoricalScopedViewLanes(params: {
  readonly viewKey?: string | null | undefined;
  readonly activeLanesByView?: ReadonlyMap<string, readonly string[]> | undefined;
  readonly fullLanesByView?: ReadonlyMap<string, readonly string[]> | undefined;
}): Set<string> | undefined {
  if (!params.viewKey) return undefined;
  const combined = new Set<string>();
  for (const lane of params.activeLanesByView?.get(params.viewKey) ?? []) {
    if (lane.trim()) combined.add(lane.trim());
  }
  for (const lane of params.fullLanesByView?.get(params.viewKey) ?? []) {
    if (lane.trim()) combined.add(lane.trim());
  }
  return combined;
}

/**
 * Selects a vehicle-search catalog candidate that is guaranteed to match the Event Log UI's
 * active 30-day search window and scoped-view lane set, preventing stale >30-day fixture IDs
 * (e.g., `REG-OLD-*`) or out-of-scope passes from causing false UI search timeouts.
 */
export function selectRecentInScopeVehicleSearchCandidate(params: {
  readonly passes: readonly VehicleSearchCatalogPassLike[];
  readonly allowedLanes?: ReadonlySet<string> | undefined;
  readonly minTimestampMs: number;
}): { readonly vehicleId: string; readonly hasAlarmPass: boolean } | undefined {
  for (const pass of params.passes) {
    const lane = String(pass.laneName ?? "").trim();
    if (params.allowedLanes && !params.allowedLanes.has(lane)) continue;
    const vid = String(pass.vehicleId ?? pass.normalizedVehicleId ?? "").trim();
    if (normalizeEnduranceVehicleId(vid).length < 4) continue;
    const rawTs = pass.startTime ?? pass.endTime ?? pass.timestamp;
    if (typeof rawTs === "string" && rawTs.trim().length > 0) {
      const parsedMs = Date.parse(rawTs.trim());
      if (Number.isFinite(parsedMs) && parsedMs < params.minTimestampMs) continue;
    }
    return {
      vehicleId: vid,
      hasAlarmPass: Boolean(pass.isAlarm || pass.gammaAlarm || pass.neutronAlarm),
    };
  }
  return undefined;
}

/**
 * Removes incoming alarms that were concurrently adjudicated (or EML-resolved) on the server
 * between initial discovery and Page-0 wallboard DOM inspection. Prevents false-positive
 * "missing Page-0 alarms in DOM" errors when multi-station or EML adjudication + live sync
 * legitimately removes a freshly cleared alarm row during the wallboard poll window.
 */
export function pruneResolvedIncomingAlarms(
  incoming: readonly AlarmEventSummary[],
  resolvedObservationIds: ReadonlySet<string>,
): AlarmEventSummary[] {
  if (resolvedObservationIds.size === 0) return [...incoming];
  return incoming.filter((event) => !resolvedObservationIds.has(event.observationId));
}
