import {
  REQUIRED_OPERATIONAL_VIEW_KEYS,
  type LaneConfigOracle,
} from "./lane-config.js";
import type {CapabilityMode} from "./types.js";

export interface HttpCacheObservation {
  status: number;
  cacheControl: string;
}

export interface ViewerCacheAssessment {
  authenticatedAssetValid: boolean;
  serviceWorkerValid: boolean;
  unauthenticatedAssetProtected: boolean;
  unauthenticatedAssetNotCacheable: boolean;
  passed: boolean;
}

function cacheDirectives(value: string): string[] {
  return value.toLowerCase().split(",").map((directive) => directive.trim()).filter(Boolean);
}

function hasDirective(directives: readonly string[], name: string): boolean {
  return directives.some((directive) => directive === name || directive.startsWith(`${name}=`));
}

function positiveLifetime(directives: readonly string[]): boolean {
  return directives.some((directive) => {
    const match = /^(?:s-maxage|max-age)\s*=\s*"?(\d+)"?$/.exec(directive);
    return match ? Number(match[1]) > 0 : false;
  });
}

export function assessViewerCachePolicy(input: {
  authenticatedAsset: HttpCacheObservation;
  serviceWorker: HttpCacheObservation;
  unauthenticatedAsset: HttpCacheObservation;
}): ViewerCacheAssessment {
  const assetDirectives = cacheDirectives(input.authenticatedAsset.cacheControl);
  const serviceWorkerDirectives = cacheDirectives(input.serviceWorker.cacheControl);
  const unauthenticatedDirectives = cacheDirectives(input.unauthenticatedAsset.cacheControl);

  const authenticatedAssetValid = input.authenticatedAsset.status >= 200 &&
    input.authenticatedAsset.status < 300 &&
    hasDirective(assetDirectives, "private") &&
    assetDirectives.includes("max-age=31536000") &&
    hasDirective(assetDirectives, "immutable") &&
    !hasDirective(assetDirectives, "public");
  const serviceWorkerValid = input.serviceWorker.status >= 200 &&
    input.serviceWorker.status < 300 &&
    hasDirective(serviceWorkerDirectives, "no-cache") &&
    !hasDirective(serviceWorkerDirectives, "immutable") &&
    !positiveLifetime(serviceWorkerDirectives);
  const unauthenticatedAssetProtected = input.unauthenticatedAsset.status === 401 ||
    input.unauthenticatedAsset.status === 403;
  const unauthenticatedAssetNotCacheable =
    !hasDirective(unauthenticatedDirectives, "public") &&
    !hasDirective(unauthenticatedDirectives, "immutable") &&
    !positiveLifetime(unauthenticatedDirectives);

  return {
    authenticatedAssetValid,
    serviceWorkerValid,
    unauthenticatedAssetProtected,
    unauthenticatedAssetNotCacheable,
    passed: authenticatedAssetValid && serviceWorkerValid &&
      unauthenticatedAssetProtected && unauthenticatedAssetNotCacheable,
  };
}

export interface OperationalViewScopePair {
  assignedView: string;
  nonMemberView: string;
}

export function scopedUuidOperationalViewChecksEnabled(
  mode: CapabilityMode,
  runtimeCapabilityAvailable: boolean,
): boolean {
  return mode === "required" || (mode === "auto" && runtimeCapabilityAvailable);
}

export function operationalViewScopePair(
  oracle: LaneConfigOracle,
  laneName: string,
): OperationalViewScopePair {
  const lane = oracle.lanes.find((candidate) => candidate.name === laneName);
  if (!lane) throw new Error(`Lane membership oracle does not contain ${laneName}`);

  const assignedView = lane.operationalViews.find((view) =>
    oracle.lanesByView.get(view)?.includes(laneName));
  if (!assignedView) {
    throw new Error(`Lane membership oracle does not assign ${laneName} to a known operational view`);
  }

  const knownViews = [...new Set([
    ...REQUIRED_OPERATIONAL_VIEW_KEYS,
    ...[...oracle.lanesByView.keys()].sort(),
  ])];
  const nonMemberView = knownViews.find((view) => {
    const members = oracle.lanesByView.get(view);
    return Boolean(members?.length) && !members?.includes(laneName);
  });
  if (!nonMemberView) {
    throw new Error(`Lane membership oracle has no non-member operational view for ${laneName}`);
  }

  return {assignedView, nonMemberView};
}

export interface AlarmChartCanvasSnapshot {
  width: number;
  height: number;
  clientWidth: number;
  clientHeight: number;
  gammaPlotPixels: number;
  neutronPlotPixels: number;
  canvasDigest?: string;
}

export type AlarmChartSeries = "gamma" | "neutron";

export function importedAlarmChartsRendered(
  expectedSeries: readonly AlarmChartSeries[],
  snapshots: readonly AlarmChartCanvasSnapshot[],
): boolean {
  return expectedSeries.length > 0 && snapshots.length === expectedSeries.length && snapshots.every((snapshot, index) => {
    const visible = snapshot.width > 0 && snapshot.height > 0 &&
      snapshot.clientWidth > 0 && snapshot.clientHeight > 0;
    const series = expectedSeries[index];
    const seriesPixels = series === "gamma"
      ? snapshot.gammaPlotPixels
      : series === "neutron"
        ? snapshot.neutronPlotPixels
        : 0;
    return visible && seriesPixels > 0;
  });
}

/** Require both live Lane Details datasets to paint, not merely their canvases. */
export function liveLaneTelemetryChartsRendered(
  gamma: AlarmChartCanvasSnapshot,
  neutron: AlarmChartCanvasSnapshot,
): boolean {
  const visible = (snapshot: AlarmChartCanvasSnapshot) =>
    snapshot.width > 0 && snapshot.height > 0 &&
    snapshot.clientWidth > 0 && snapshot.clientHeight > 0;
  return visible(gamma) && visible(neutron) &&
    gamma.gammaPlotPixels > 0 && neutron.neutronPlotPixels > 0;
}

/**
 * Require both live Lane Details charts to actively redraw across 1 Hz ticks
 * rather than freezing after painting only their initial point.
 */
export function liveLaneTelemetryChartsAdvancing(
  initial: {gamma: AlarmChartCanvasSnapshot; neutron: AlarmChartCanvasSnapshot},
  subsequent: {gamma: AlarmChartCanvasSnapshot; neutron: AlarmChartCanvasSnapshot},
): boolean {
  if (!liveLaneTelemetryChartsRendered(initial.gamma, initial.neutron) ||
      !liveLaneTelemetryChartsRendered(subsequent.gamma, subsequent.neutron)) {
    return false;
  }
  const gammaAdvanced = Boolean(
    initial.gamma.canvasDigest &&
    subsequent.gamma.canvasDigest &&
    initial.gamma.canvasDigest !== subsequent.gamma.canvasDigest,
  );
  const neutronAdvanced = Boolean(
    initial.neutron.canvasDigest &&
    subsequent.neutron.canvasDigest &&
    initial.neutron.canvasDigest !== subsequent.neutron.canvasDigest,
  );
  return gammaAdvanced && neutronAdvanced;
}

/** Maximum cold-start latency (ms) for primary GOP-seeded LAN/local live HLS playback. */
export const LIVE_VIDEO_MAX_STARTUP_MS = 5_000;
/** Maximum startup latency (ms) for cold multi-camera switches and multi-lane online sweeps. */
export const LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS = 8_000;
/** Maximum cold-start latency (ms) for live HLS playback under WAN latency/bandwidth profiles. */
export const WAN_VIDEO_MAX_STARTUP_MS = 6_000;
/** Maximum transient HTTP 404 retries tolerated on `master.m3u8` before failing as a holdback regression. */
export const MAX_MASTER_PLAYLIST_404_RETRIES = 2;

export interface LiveVideoStartupObservation {
  readyState: number;
  width: number;
  height: number;
  paused: boolean;
  advanced: boolean;
  startupMs: number;
  master404Count?: number;
}

export function assessLiveVideoStartupAndAdvance(
  observation: LiveVideoStartupObservation,
  maxStartupMs = LIVE_VIDEO_MAX_STARTUP_MS,
  maxMaster404Retries = MAX_MASTER_PLAYLIST_404_RETRIES,
): boolean {
  const master404Ok = observation.master404Count === undefined || (
    Number.isFinite(observation.master404Count) &&
    observation.master404Count >= 0 &&
    observation.master404Count <= maxMaster404Retries
  );
  return observation.readyState >= 2 &&
    observation.width > 0 &&
    observation.height > 0 &&
    !observation.paused &&
    observation.advanced &&
    Number.isFinite(observation.startupMs) &&
    observation.startupMs >= 0 &&
    observation.startupMs <= maxStartupMs &&
    master404Ok;
}

export interface MultiCameraFeedObservation {
  index: number;
  m3u8Url: string;
  readyState: number;
  width: number;
  height: number;
  advanced: boolean;
}

export function assessMultiCameraFeedCycle(
  expectedLaneCameras: number,
  feeds: readonly MultiCameraFeedObservation[],
): boolean {
  if (expectedLaneCameras < 2 || feeds.length !== expectedLaneCameras) {
    return false;
  }
  const urls = new Set<string>();
  for (let idx = 0; idx < feeds.length; idx++) {
    const feed = feeds[idx];
    if (!feed || feed.index !== idx) return false;
    const url = feed.m3u8Url.trim();
    if (!url || !/\.m3u8(?:\?|$)/i.test(url)) return false;
    if (urls.has(url)) return false;
    urls.add(url);
    if (feed.readyState < 2 || feed.width <= 0 || feed.height <= 0 || !feed.advanced) {
      return false;
    }
  }
  return urls.size === expectedLaneCameras;
}

export interface DashboardWidgetCustomizationObservation {
  initialAllVisible: boolean;
  /** True on OSCAR v4.1.0+ where Lane Status defaults to collapsed behind CollapsedLaneExceptionStrip. */
  defaultLaneStatusCollapsed?: boolean;
  collapsedStripVisibleInitially?: boolean;
  expandedAfterClick?: boolean;
  collapsedStripVisibleAfterReset?: boolean;
  laneStatusHiddenInDom: boolean;
  storedWhenLaneStatusHidden: {
    laneStatus?: boolean;
    eventTable?: boolean;
    quickView?: boolean;
  } | null;
  allHiddenResetPromptVisible: boolean;
  restoredAfterResetInDom: boolean;
  storedAfterReset: {
    laneStatus?: boolean;
    eventTable?: boolean;
    quickView?: boolean;
  } | null;
}

export function assessDashboardWidgetCustomization(
  obs: DashboardWidgetCustomizationObservation,
): boolean {
  const hiddenStoredValid = obs.storedWhenLaneStatusHidden?.laneStatus === false &&
    obs.storedWhenLaneStatusHidden?.eventTable === true &&
    obs.storedWhenLaneStatusHidden?.quickView === true;
  if (obs.defaultLaneStatusCollapsed) {
    const resetStoredValid = obs.storedAfterReset?.laneStatus === false &&
      obs.storedAfterReset?.eventTable === true &&
      obs.storedAfterReset?.quickView === true;
    return Boolean(obs.collapsedStripVisibleInitially) &&
      Boolean(obs.expandedAfterClick) &&
      obs.laneStatusHiddenInDom &&
      hiddenStoredValid &&
      obs.allHiddenResetPromptVisible &&
      obs.restoredAfterResetInDom &&
      Boolean(obs.collapsedStripVisibleAfterReset) &&
      resetStoredValid;
  }
  const resetStoredValid = obs.storedAfterReset?.laneStatus === true &&
    obs.storedAfterReset?.eventTable === true &&
    obs.storedAfterReset?.quickView === true;
  return obs.initialAllVisible &&
    obs.laneStatusHiddenInDom &&
    hiddenStoredValid &&
    obs.allHiddenResetPromptVisible &&
    obs.restoredAfterResetInDom &&
    resetStoredValid;
}

export interface LaneStatusTableFaultRow {
  status: string;
  timestamp: string;
}

export function assessLaneViewStatusTableFaults(
  rows: readonly LaneStatusTableFaultRow[],
  expectedStatuses: readonly string[],
): boolean {
  if (!expectedStatuses.length || !rows.length) return false;
  const normalizeStatus = (value: string) =>
    value.trim().replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ").toLowerCase();
  const validRows = rows.filter((row) => {
    const status = row.status.trim();
    const ts = row.timestamp.trim();
    if (!status || !ts || /invalid date/i.test(ts)) return false;
    return Number.isFinite(Date.parse(ts));
  });
  if (validRows.length !== rows.length) return false;
  return expectedStatuses.every((expected) =>
    validRows.some((row) => normalizeStatus(row.status) === normalizeStatus(expected)),
  );
}

export function canonicalAlarmTransferDocumentJson(value: unknown): string {
  if (!value || typeof value !== "object") {
    throw new Error("Alarm transfer document must be an object");
  }
  const document = value as Record<string, unknown>;
  if (!document.payload || typeof document.payload !== "object" ||
    !document.integrity || typeof document.integrity !== "object" ||
    typeof document.transport !== "string") {
    throw new Error("Alarm transfer document is missing payload, integrity, or transport");
  }
  return JSON.stringify({
    payload: document.payload,
    integrity: document.integrity,
    transport: document.transport,
  });
}

export const DASHBOARD_INITIAL_FIRST_ROW_MAX_MS = 4_500;
export const DASHBOARD_DATASTREAMS_COLLECTION_MAX_MS = 1_500;
export const DASHBOARD_COUNT_QUERY_MAX_MS = 3_500;
export const DASHBOARD_NEXT_PAGE_MAX_MS = 1_500;
export const EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS = 4_500;
export const EVENT_LOG_UPSET_EXPAND_MAX_MS = 6_000;

export interface DashboardLatencyObservation {
  hasAlarms: boolean;
  firstRowMs: number | null;
  datastreamsCollectionCalls: number;
  maxDatastreamsCollectionMs: number;
  maxCountQueryMs: number;
  nextPageAvailable: boolean;
  nextPageRenderMs: number | null;
  nextPageCountRequests: number;
  page2DistinctFromPage1: boolean;
  obs5xxCount: number;
}

export interface DashboardLatencyAssessment {
  passed: boolean;
  firstRowValid: boolean;
  datastreamsDiscoveryValid: boolean;
  countQueriesValid: boolean;
  nextPageValid: boolean;
  no5xx: boolean;
}

export function assessDashboardLoadAndNextPageLatency(
  obs: DashboardLatencyObservation,
  maxNodes = 1,
): DashboardLatencyAssessment {
  const firstRowValid = !obs.hasAlarms || (
    obs.firstRowMs !== null &&
    Number.isFinite(obs.firstRowMs) &&
    obs.firstRowMs >= 0 &&
    obs.firstRowMs <= DASHBOARD_INITIAL_FIRST_ROW_MAX_MS
  );
  const datastreamsDiscoveryValid =
    obs.datastreamsCollectionCalls >= 0 &&
    obs.datastreamsCollectionCalls <= Math.max(1, maxNodes) &&
    Number.isFinite(obs.maxDatastreamsCollectionMs) &&
    obs.maxDatastreamsCollectionMs >= 0 &&
    obs.maxDatastreamsCollectionMs <= DASHBOARD_DATASTREAMS_COLLECTION_MAX_MS;
  const countQueriesValid =
    Number.isFinite(obs.maxCountQueryMs) &&
    obs.maxCountQueryMs >= 0 &&
    obs.maxCountQueryMs <= DASHBOARD_COUNT_QUERY_MAX_MS;
  const nextPageValid = !obs.nextPageAvailable || (
    obs.nextPageRenderMs !== null &&
    Number.isFinite(obs.nextPageRenderMs) &&
    obs.nextPageRenderMs >= 0 &&
    obs.nextPageRenderMs <= DASHBOARD_NEXT_PAGE_MAX_MS &&
    obs.nextPageCountRequests === 0 &&
    obs.page2DistinctFromPage1
  );
  const no5xx = obs.obs5xxCount === 0;
  return {
    passed: firstRowValid && datastreamsDiscoveryValid && countQueriesValid && nextPageValid && no5xx,
    firstRowValid,
    datastreamsDiscoveryValid,
    countQueriesValid,
    nextPageValid,
    no5xx,
  };
}

export interface EventLogOnDemandUpSetObservation {
  hasEvents: boolean;
  firstRowMs: number | null;
  sectionPresentOnLoad: boolean;
  collapsedByDefault: boolean;
  plotMountedOnLoad: boolean;
  upSetBatchRequestsOnLoad: number;
  totalAlarmCount: number;
  expandRenderMs: number | null;
  plotVisibleAfterExpand: boolean;
  summarizedOccupancies: number;
}

export interface EventLogOnDemandUpSetAssessment {
  passed: boolean;
  firstRowValid: boolean;
  collapsedZeroCostValid: boolean;
  expandLatencyValid: boolean;
  fullFilterSummaryValid: boolean;
}

export function assessEventLogOnDemandUpSet(
  obs: EventLogOnDemandUpSetObservation,
): EventLogOnDemandUpSetAssessment {
  const firstRowValid = !obs.hasEvents || (
    obs.firstRowMs !== null &&
    Number.isFinite(obs.firstRowMs) &&
    obs.firstRowMs >= 0 &&
    obs.firstRowMs <= EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS
  );
  const collapsedZeroCostValid =
    obs.sectionPresentOnLoad &&
    obs.collapsedByDefault &&
    !obs.plotMountedOnLoad &&
    obs.upSetBatchRequestsOnLoad === 0;
  const hasAlarms = obs.totalAlarmCount > 0;
  const expandLatencyValid = !hasAlarms || (
    obs.plotVisibleAfterExpand &&
    obs.expandRenderMs !== null &&
    Number.isFinite(obs.expandRenderMs) &&
    obs.expandRenderMs >= 0 &&
    obs.expandRenderMs <= EVENT_LOG_UPSET_EXPAND_MAX_MS
  );
  const fullFilterSummaryValid = !hasAlarms || (
    obs.summarizedOccupancies > 0 &&
    (obs.totalAlarmCount <= 15 || obs.summarizedOccupancies > 15)
  );
  return {
    passed: firstRowValid && collapsedZeroCostValid && expandLatencyValid && fullFilterSummaryValid,
    firstRowValid,
    collapsedZeroCostValid,
    expandLatencyValid,
    fullFilterSummaryValid,
  };
}

export const EVENT_LOG_BACKWARD_10X_MAX_MS = 2_500;
export const EVENT_LOG_BACKWARD_10X_MAX_PAGE_QUERIES = 6;
export const EVENT_LOG_DEEP_OFFSET_MAX_MS = 2_500;
export const EVENT_LOG_MAX_DUPLICATE_OFFSET_REQUESTS = 3;

export interface EventLogBackwardSortModeObservation {
  pagesStepped: number;
  backwardBurstMs: number | null;
  visitedBackwardServerRowQueries: number;
  settledBackAtPageZero: boolean;
}

export interface EventLogDeepOffsetProbeObservation {
  offset: number;
  status: number;
  itemCount: number;
  durationMs: number;
}

export interface EventLogBackwardPaginationObservation {
  totalRows: number;
  prioritySort: EventLogBackwardSortModeObservation;
  newestFirstSort: EventLogBackwardSortModeObservation;
  deepOffsetProbes: readonly EventLogDeepOffsetProbeObservation[];
  obs5xxCount: number;
  unboundedStartEndLookups: number;
  maxDuplicateOffsetRequests: number;
  errorBannerShown: boolean;
  noResultsShown: boolean;
}

export interface EventLogBackwardPaginationAssessment {
  passed: boolean;
  priorityBackwardValid: boolean;
  newestBackwardValid: boolean;
  deepOffsetsValid: boolean;
  no5xx: boolean;
  noUnboundedLookups: boolean;
  noPrefetchStorm: boolean;
  noUiErrors: boolean;
}

function backwardModeValid(
  totalRows: number,
  mode: EventLogBackwardSortModeObservation,
): boolean {
  if (totalRows <= 15 || mode.pagesStepped === 0) {
    return mode.pagesStepped === 0;
  }
  return mode.settledBackAtPageZero &&
    mode.backwardBurstMs !== null &&
    Number.isFinite(mode.backwardBurstMs) &&
    mode.backwardBurstMs >= 0 &&
    mode.backwardBurstMs <= EVENT_LOG_BACKWARD_10X_MAX_MS &&
    mode.visitedBackwardServerRowQueries >= 0 &&
    mode.visitedBackwardServerRowQueries <= EVENT_LOG_BACKWARD_10X_MAX_PAGE_QUERIES;
}

export function assessEventLogBackwardPaginationAndScaling(
  obs: EventLogBackwardPaginationObservation,
): EventLogBackwardPaginationAssessment {
  const priorityBackwardValid = backwardModeValid(obs.totalRows, obs.prioritySort);
  const newestBackwardValid = backwardModeValid(obs.totalRows, obs.newestFirstSort);
  const deepOffsetsValid = obs.deepOffsetProbes.every((probe) =>
    probe.status === 200 &&
    probe.itemCount > 0 &&
    Number.isFinite(probe.durationMs) &&
    probe.durationMs >= 0 &&
    probe.durationMs <= EVENT_LOG_DEEP_OFFSET_MAX_MS,
  );
  const no5xx = obs.obs5xxCount === 0;
  const noUnboundedLookups = obs.unboundedStartEndLookups === 0;
  const noPrefetchStorm =
    obs.maxDuplicateOffsetRequests >= 0 &&
    obs.maxDuplicateOffsetRequests <= EVENT_LOG_MAX_DUPLICATE_OFFSET_REQUESTS;
  const noUiErrors = !obs.errorBannerShown && (obs.totalRows === 0 || !obs.noResultsShown);

  return {
    passed: priorityBackwardValid &&
      newestBackwardValid &&
      deepOffsetsValid &&
      no5xx &&
      noUnboundedLookups &&
      noPrefetchStorm &&
      noUiErrors,
    priorityBackwardValid,
    newestBackwardValid,
    deepOffsetsValid,
    no5xx,
    noUnboundedLookups,
    noPrefetchStorm,
    noUiErrors,
  };
}

export const LIVE_HLS_MIN_PLAYLIST_SEGMENTS = 3;

export function parseLiveHlsManifestSegments(manifestBody: string): string[] {
  const lines = manifestBody.split(/\r?\n/).map((line) => line.trim());
  const segments: string[] = [];
  let expectSegmentUri = false;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      expectSegmentUri = true;
      continue;
    }
    if (line.startsWith("#")) continue;
    if (expectSegmentUri) {
      segments.push(line);
      expectSegmentUri = false;
    }
  }
  return segments;
}

/** Extracts variant playlist URIs following `#EXT-X-STREAM-INF:` in an RFC 8216 multivariant master playlist. */
export function parseLiveHlsMasterVariants(manifestBody: string): string[] {
  const lines = manifestBody.split(/\r?\n/).map((line) => line.trim());
  const variants: string[] = [];
  let expectVariantUri = false;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      expectVariantUri = true;
      continue;
    }
    if (line.startsWith("#")) continue;
    if (expectVariantUri) {
      variants.push(line);
      expectVariantUri = false;
    }
  }
  return variants;
}

/**
 * Normalizes an HLS playlist URL (`.../streams/<uid>/master.m3u8`, `live.m3u8`, or `low.m3u8`)
 * to its stream directory key so sibling ABR variants of the same camera are never treated as
 * distinct cameras.
 */
export function normalizeHlsStreamKey(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const dirPath = parsed.pathname.replace(/\/[^/]+\.m3u8$/i, "/");
    return `${parsed.origin}${dirPath}`;
  } catch {
    return trimmed.split("?")[0]?.replace(/\/[^/]+\.m3u8$/i, "/") ?? trimmed;
  }
}

export interface LiveHlsWanResilienceObservation {
  manifestStatus: number;
  manifestCacheControl: string;
  segmentUris: readonly string[];
  segmentStatus: number;
  segmentCacheControl: string;
  minPlaylistDepth?: number;
}

export function assessLiveHlsWanResilience(obs: LiveHlsWanResilienceObservation): boolean {
  const minDepth = obs.minPlaylistDepth ?? LIVE_HLS_MIN_PLAYLIST_SEGMENTS;
  return obs.manifestStatus === 200 &&
    /no-store/i.test(obs.manifestCacheControl) &&
    obs.segmentUris.length >= minDepth &&
    obs.segmentStatus === 200 &&
    /no-store/i.test(obs.segmentCacheControl);
}

export interface MapPopupLaneNavigationObservation {
  clickedHref: string | null;
  clickedLaneName: string | null;
  finalUrl: string;
}

export function assessMapPopupLaneNavigation(obs: MapPopupLaneNavigationObservation): boolean {
  if (!obs.clickedHref || !obs.clickedHref.startsWith("/") || obs.clickedHref.startsWith("//")) {
    return false;
  }
  try {
    const parsed = new URL(obs.finalUrl);
    const normalizedPath = parsed.pathname.replace(/\/+$/, "");
    if (!normalizedPath.endsWith("/lane-view")) {
      return false;
    }
    if (obs.clickedLaneName && obs.clickedLaneName.trim().length > 0) {
      return parsed.searchParams.get("name") === obs.clickedLaneName.trim();
    }
    return true;
  } catch {
    return false;
  }
}
