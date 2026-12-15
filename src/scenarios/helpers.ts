import {execFile} from "node:child_process";
import {createSocket} from "node:dgram";
import {readFileSync, writeFileSync} from "node:fs";
import {createHash, randomUUID} from "node:crypto";
import {createServer as createHttpServer, type IncomingMessage, type ServerResponse} from "node:http";
import {basename, join} from "node:path";
import {promisify} from "node:util";
import {request as playwrightRequest, type APIRequestContext, type Locator, type Page, type Request, type Response} from "playwright";
import {PDFParse} from "pdf-parse";
import {BrowserHarness} from "../browser.js";
import {boundedFetch, type BoundedFetchResult} from "../bounded-fetch.js";
import {sshMuxOptions} from "../ssh-mux.js";
import {
  discoverSpectroscopicCatalog,
  resolveOperatorDispositionFromSelectedIsotopes,
} from "../spectroscopic-catalog.js";
import {
  alarmMediaForensicsPassed,
  assertAlarmVideoAssociationUnique,
  assessAlarmMediaForensics,
  assessAlarmVideoObservation,
  cameraUidsForSystemComponents,
  laneUidForSystemName,
  type AlarmVideoAssociation,
} from "../alarm-media-oracles.js";
import {
  assessDashboardConnectionResolution,
  assessDashboardKnownClearTamper,
  assessHealthObservationBatches,
  connectionDataStreamIds,
  DASHBOARD_HEALTH_FIXTURE_ROUTE_TIMEOUT_MS,
  DASHBOARD_HEALTH_MAX_BATCH_STREAMS,
  DASHBOARD_HEALTH_MAX_IN_FLIGHT,
  expectedDashboardConnectionIds,
  healthRowHasRpmConnectionState,
  forceConnectionObservationsOffline,
  forceSingleConnectionObservationOffline,
  guardDashboardHealthFixtureRoute,
  parseHealthObservationBatch,
} from "../dashboard-health.js";
import {
  ADVANCED_DATE_FILTER_MAX_BYTES,
  assessAdvancedDateFilterResponses,
  buildAdvancedDateFilterProbeUrls,
  deriveExclusiveDateCutoff,
  eventObservationStartTimes,
  hasDashboardAlarmPredicate,
  isEventObservationPageUrl,
} from "../event-filter-oracle.js";
import {
  assessDashboardLoadAndNextPageLatency,
  assessDashboardWidgetCustomization,
  assessEventLogBackwardPaginationAndScaling,
  assessEventLogOnDemandUpSet,
  assessLaneViewStatusTableFaults,
  assessLiveVideoStartupAndAdvance,
  assessMultiCameraFeedCycle,
  assessViewerCachePolicy,
  canonicalAlarmTransferDocumentJson,
  DASHBOARD_COUNT_QUERY_MAX_MS,
  DASHBOARD_DATASTREAMS_COLLECTION_MAX_MS,
  DASHBOARD_INITIAL_FIRST_ROW_MAX_MS,
  DASHBOARD_NEXT_PAGE_MAX_MS,
  EVENT_LOG_BACKWARD_10X_MAX_MS,
  EVENT_LOG_BACKWARD_10X_MAX_PAGE_QUERIES,
  EVENT_LOG_DEEP_OFFSET_MAX_MS,
  EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS,
  EVENT_LOG_MAX_DUPLICATE_OFFSET_REQUESTS,
  EVENT_LOG_UPSET_EXPAND_MAX_MS,
  importedAlarmChartsRendered,
  LIVE_VIDEO_MAX_STARTUP_MS,
  liveLaneTelemetryChartsAdvancing,
  liveLaneTelemetryChartsRendered,
  operationalViewScopePair,
  scopedUuidOperationalViewChecksEnabled,
  type AlarmChartCanvasSnapshot,
  type AlarmChartSeries,
  type EventLogBackwardSortModeObservation,
  type EventLogDeepOffsetProbeObservation,
  type MultiCameraFeedObservation,
} from "../coverage-oracles.js";
import {
  assessDiagnosticsRuntimeExtension,
  buildInvalidOutOfBoundsDiagnosticsPack,
  buildValidDiagnosticsTuningPack,
  DIAGNOSTICS_CANARY_OVERRIDE_VALUE,
  DIAGNOSTICS_CANARY_PARAM_NAME,
  DIAGNOSTICS_CANARY_RULE_ID,
  DIAGNOSTICS_EXTENSION_ENDPOINTS,
  extractDiagnosticsStatus,
  type DiagnosticsExtHttpObservation,
} from "../diagnostics-extension.js";
import {assessKnownClearTamperBaseline, RpmEmulatorClient} from "../emulator.js";
import {REQUIRED_OPERATIONAL_VIEW_KEYS} from "../lane-config.js";
import {MetricsSampler} from "../metrics.js";
import {navigateWithBoundedRetry} from "../navigation.js";
import {RunReporter} from "../reporter.js";
import {StorageProbeClient} from "../storage-probe.js";
import {
  assessBulkAcknowledgeRoundTrip,
  assessDiagnosticsGreekLocalizationUi,
  assessDiskCapacityForecastGuard,
  assessGlobalActiveAlarmBanner,
  assessIndicatorLifecycleTransitions,
  assessLaneViewIsa101Hmi,
  assessMaintenanceHandoffRoundTrip,
  assessMaintenancePopoverRouting,
  assessSubsystemDiagnosticsRbac,
  assessZeroInteractiveDuckDbOpens,
  buildAdversarialPrivacyAnnotation,
  buildNonDestructiveCanaryServiceReceipt,
  DIAGNOSTICS_ENDPOINTS,
  encodeServiceReceiptQrFrames,
  expectedBackfillUiTestId,
  extractBackfillStatus,
  extractDuckDbOpenCounter,
  GREEK_LETTER_PATTERN,
  hasNoStoreCacheControl,
  isHealthIssuesDeepLink,
  pickActiveIndicatorForLifecycleTest,
  pickActiveIndicatorsForBulkTest,
  pickSafeBackfillControlSequence,
  validateAdvisorsPayload,
  validateAssessmentRulesPayload,
  validateBackfillStatus,
  validateFleetExportPreviewPayload,
  validateHostTrendsPayload,
  validateIndicatorMetricsContract,
  validateLaneTrendsPayload,
  validateNationalSummaryPayload,
  validateNonLaneDrilldownContract,
  validateSubsystemsPayload,
  type DiagnosticsCardUiSample,
  type HealthPageTab,
  type InteractiveUiRequestRecord,
  type JsonHttpObservation,
  type LaneViewDiurnalProfileObservation,
  type MaintenancePopoverItem,
  type TextHttpObservation,
} from "../subsystem-diagnostics.js";
import {
  archiveScratchRestartIsSafe,
  archiveScratchIsSafe,
  assessArchiveHealth,
  assessArchiveScratchRestart,
  assessArchiveScratch,
  assessCompactionHealth,
  assessFoundation40Health,
  assessImmutableStageHealth,
  assessJpeg,
  assessMediaMetadataHealth,
  assessNodeFormHttpsState,
  assessRetainedMediaResponse,
  assessRetentionRuntimeHealth,
  assessStoragePlatform,
  compactionHealthIsSafe,
  encodeOshBigId,
  foundation40HealthIsSafe,
  immutableStageHealthIsSafe,
  isOsc40PlusRelease,
  isReleaseAtLeast,
  MAX_RETAINED_FRAME_BYTES,
  mediaMetadataHealthIsSafe,
  OSCAR_STORAGE_SCHEMA_CHECKSUM,
  OSCAR_STORAGE_SCHEMA_VERSION,
  parseCollectionIds,
  selectTopOcrContainerCandidate,
  retentionRuntimeReady,
  sandboxRuntimeLayoutIsSafe40Plus,
  storagePlatformHasExactReleaseIdentity,
  storageMetricFromProbe,
  validateUpsStatusPayload,
} from "../storage-oracles.js";
import {isPublicObservationId} from "../public-observation-id.js";
import {alarmRowMatchesTrigger, type AlarmTriggerIdentity} from "../alarm-trigger.js";
import {
  assessDailyJournalStatus,
  directJournalRestartPreserved,
  type DailyJournalStatus,
  type DirectJournalLaneState,
} from "../daily-journal-oracle.js";
import type {RpmConfig, RpmStatus, StorageExpectedRelease, SuiteConfig} from "../types.js";
import {describeError, normalizePathname, poll, safeName, sleep} from "../util.js";
import {
  assertNationalRefreshCompletedControl,
  assertFreshNationalStatisticsObservation,
  assertNationalRefreshPendingControl,
  assessExactNationalStatisticsObservation,
  assessLatestNationalStatisticsObservation,
  assessNationalStatisticsCommandStatus,
  assessNationalStatisticsCommandSubmission,
  classifyNationalStatisticsViewerObservationResponse,
  isNationalRefreshCompletedControl,
  NATIONAL_REFRESH_CONTROL_SELECTOR,
  NATIONAL_STATISTICS_COMPLETION_TIMEOUT_MS,
  NATIONAL_STATISTICS_FIELDS,
  NATIONAL_STATISTICS_OBSERVED_PROPERTY,
  nationalStatisticsEqual,
  parseRenderedNationalStatistics,
  type NationalStatisticsCommandProgress,
  type NationalStatisticsField,
  type NationalStatisticsObservation,
  type NationalRefreshControlState,
} from "../national-statistics.js";
import {
  assessPageZeroRefillAfterAdjudication,
  isEventTableTransitionSettled,
  UI_ENDURANCE_PAGE_SIZE,
} from "../ui-endurance-oracles.js";
import {
  PRESERVE_PRE_INDEXED_CARGO_UFF_MIN_COUNT,
  runTenYearScaleScenario,
  shouldPreservePreIndexedCargoUff,
} from "../ten-year-scale.js";


export const execFileAsync = promisify(execFile);


export function scopedViewIndicatorLocator(page: Page, viewKey: string): Locator {
  return page
    .locator('[data-testid="navbar-scoped-view-select"]', {hasText: viewKey})
    .or(page.getByText(`View: ${viewKey}`, {exact: true}))
    .first();
}


export interface ProbeResult<T = undefined> {
  passed: boolean;
  observed: string;
  value?: T;
  evidence?: string;
}


export interface CheckMetadata {
  scenario: string;
  category: string;
  action: string;
  target: string;
  expected: string;
}


export interface ReportCase {
  reportType:
    | "RDS_SITE"
    | "LANE"
    | "EVENT"
    | "ADJUDICATION"
    | "VEHICLE_INCIDENT"
    | "OPERATOR_ASSESSMENT"
    | "OPERATIONAL_ANALYTICS"
    | "SUBSYSTEM_HEALTH";
  eventType?: "ALARMS" | "ALARMS_OCCUPANCIES" | "SOH";
  vehicleId?: string;
}


export interface ExportedAlarmArtifacts {
  alarmFile: string;
  qrImage: string;
}


export interface GeneratedAlarmMedia {
  alarmType: "gamma" | "neutron";
  occupancyCount: number;
  association: AlarmVideoAssociation;
}


export const MAX_RETAINED_CATALOG_BYTES = 4 * 1024 * 1024;


export function parseBoundedJson(response: BoundedFetchResult, context: string): unknown {
  if (!response.ok) throw new Error(`${context} returned HTTP ${response.status}`);
  if (response.contentType !== "application/json") {
    throw new Error(`${context} returned ${response.contentType || "no content type"}, not application/json`);
  }
  const bytes = Buffer.from(response.bodyBase64, "base64");
  if (bytes.length !== response.byteCount) throw new Error(`${context} base64 length mismatch`);
  try {
    return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
  } catch (error) {
    throw new Error(`${context} returned invalid bounded JSON`, {cause: error});
  }
}


export function parseBoundedEventApiJson(response: BoundedFetchResult, context: string): unknown {
  if (!response.ok) throw new Error(`${context} returned HTTP ${response.status}`);
  if (response.contentType !== "application/json" && response.contentType !== "application/om+json") {
    throw new Error(`${context} returned ${response.contentType || "no content type"}, not an OSCAR JSON media type`);
  }
  const bytes = Buffer.from(response.bodyBase64, "base64");
  if (bytes.length !== response.byteCount) throw new Error(`${context} base64 length mismatch`);
  try {
    return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
  } catch (error) {
    throw new Error(`${context} returned invalid bounded JSON`, {cause: error});
  }
}


export function directJournalInventoryValid(state: DirectJournalLaneState): boolean {
  if (!Array.isArray(state.segments) || state.segments.length !== state.files ||
      state.segments.length > 10_000) return false;
  const paths = new Set<string>();
  let bytes = 0;
  let open = 0;
  let sealed = 0;
  for (const segment of state.segments) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}\/[0-9]{6}\.(?:open|seg)$/.test(segment.path) ||
        !["open", "seg"].includes(segment.kind) ||
        !Number.isSafeInteger(segment.bytes) || segment.bytes < 0 ||
        !/^[0-9a-f]{64}$/.test(segment.sha256) || paths.has(segment.path) ||
        !segment.path.endsWith(`.${segment.kind}`)) return false;
    paths.add(segment.path);
    bytes += segment.bytes;
    if (!Number.isSafeInteger(bytes)) return false;
    if (segment.kind === "open") open++;
    else sealed++;
  }
  return bytes === state.bytes && open === state.openSegments && sealed === state.sealedSegments;
}


export type DashboardConnectionKind = "rpm" | "camera";

export type DashboardConnectionState = "online" | "offline" | "unknown";

export type DashboardFaultKind = "gamma-high" | "gamma-low" | "neutron-high" | "tamper" | "extended-occupancy";


export const DASHBOARD_FAULT_KINDS: DashboardFaultKind[] = [
  "gamma-high",
  "gamma-low",
  "neutron-high",
  "tamper",
  "extended-occupancy",
];


export const DASHBOARD_FAULT_LABELS: Record<DashboardFaultKind, string> = {
  "gamma-high": "Gamma high",
  "gamma-low": "Gamma low",
  "neutron-high": "Neutron high",
  tamper: "Tamper",
  "extended-occupancy": "Extended occupancy",
};


export const REGRESSION_MEDIA_RETENTION = {
  enabled: true,
  timeToRetentionDays: 0,
  queryPeriodMinutes: 1,
  maximumCatchUpHours: 6,
  lateArrivalOverlapHours: 24,
  lateArrivalScanPeriodMinutes: 360,
  lateArrivalCatchUpHours: 2,
  reconciliationCatchUpHours: 24,
  reconciliationPeriodHours: 24,
  occupancyStreamRefreshMinutes: 15,
  frameCount: 5,
  jpegQuality: 85,
  sourceRollbackGraceHours: 24,
  metadataReclamationWorkLimit: 200,
  maintenanceWorkLimit: 200,
} as const;


export const REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS = 180;


export const REGRESSION_ARCHIVE_RESOURCES = {
  memoryLimitMegabytes: 256,
  threads: 2,
  maximumTemporaryMegabytes: 4096,
  maximumConcurrentSessions: 2,
  sessionAcquireTimeoutSeconds: 30,
  temporaryDirectory: "/var/lib/oscar/duckdb-tmp",
} as const;


export const PARQUET_PRIMARY_OUTPUT_NAMES_3_11 = [
  "gammaCounts",
  "gammaThreshold",
  "neutronCounts",
  "setupGamma",
  "setupNeutron",
  "speed",
  "backgroundReport",
  "foregroundReport",
  "status",
  "emlContextual",
  "emlScanContextual",
  "emlAnalysis",
  "dailyFile",
  "connectionStatus",
  "occupancyStatus",
  "tamper",
  "occupancy",
  "adjudication",
  "report",
  "siteStatistics",
  "nationalSummary",
  "vehicleOcr",
] as const;


export const PARQUET_PRIMARY_OUTPUT_NAMES_3_12 = [
  ...PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
  "location",
  "alarm",
  "KromekDetectorRadiometricsV1Report",
  "KromekSerialRadiometricStatusReport",
] as const;


export const PARQUET_PRIMARY_OUTPUT_NAMES_4_0 = PARQUET_PRIMARY_OUTPUT_NAMES_3_12.filter(
  (name): name is Exclude<(typeof PARQUET_PRIMARY_OUTPUT_NAMES_3_12)[number], "dailyFile"> =>
    name !== "dailyFile",
);


export const LIVE_ONLY_OUTPUT_NAMES_4_0 = ["dailyFile"] as const;


export const PARQUET_PRIMARY_OUTPUT_NAMES = PARQUET_PRIMARY_OUTPUT_NAMES_3_12;


export function isReleaseAtLeast40(release: StorageExpectedRelease): boolean {
  return /^4\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(release);
}


export function isRelease312(release: StorageExpectedRelease): boolean {
  return release.startsWith("3.12.");
}


export function isReleaseAtLeast312(release: StorageExpectedRelease): boolean {
  return isRelease312(release) || isReleaseAtLeast40(release);
}


export function expectedParquetPrimaryOutputNames(
  release: StorageExpectedRelease,
): readonly string[] {
  if (isReleaseAtLeast40(release)) return PARQUET_PRIMARY_OUTPUT_NAMES_4_0;
  if (isRelease312(release)) return PARQUET_PRIMARY_OUTPUT_NAMES_3_12;
  return PARQUET_PRIMARY_OUTPUT_NAMES_3_11;
}


export function expectedLiveOnlyOutputNames(
  release: StorageExpectedRelease,
): readonly string[] {
  return isReleaseAtLeast40(release) ? LIVE_ONLY_OUTPUT_NAMES_4_0 : [];
}


export function parquetPrimaryOutputNamesMatchRelease(
  actual: readonly string[],
  release: StorageExpectedRelease,
  packagedDefaults?: readonly string[],
  actualLiveOnly?: readonly string[],
  packagedLiveOnlyDefaults?: readonly string[],
): boolean {
  const actualJson = JSON.stringify(actual);
  const v311Json = JSON.stringify(PARQUET_PRIMARY_OUTPUT_NAMES_3_11);
  const v312Json = JSON.stringify(PARQUET_PRIMARY_OUTPUT_NAMES_3_12);
  const v40Json = JSON.stringify(PARQUET_PRIMARY_OUTPUT_NAMES_4_0);
  const live40Json = JSON.stringify(LIVE_ONLY_OUTPUT_NAMES_4_0);
  const emptyJson = "[]";
  if (isReleaseAtLeast40(release)) {
    if (packagedDefaults !== undefined && JSON.stringify(packagedDefaults) !== v40Json) {
      return false;
    }
    if (
      packagedLiveOnlyDefaults !== undefined &&
      JSON.stringify(packagedLiveOnlyDefaults) !== live40Json
    ) {
      return false;
    }
    if (actualLiveOnly === undefined) {
      return actualJson === v40Json;
    }
    const actualLiveJson = JSON.stringify(actualLiveOnly);
    return (
      (actualJson === v40Json && actualLiveJson === live40Json) ||
      (actualJson === v312Json && actualLiveJson === emptyJson)
    );
  }
  if (actualLiveOnly !== undefined && JSON.stringify(actualLiveOnly) !== emptyJson) {
    return false;
  }
  if (
    packagedLiveOnlyDefaults !== undefined &&
    JSON.stringify(packagedLiveOnlyDefaults) !== emptyJson
  ) {
    return false;
  }
  if (isRelease312(release)) {
    return actualJson === v312Json &&
      (packagedDefaults === undefined || JSON.stringify(packagedDefaults) === v312Json);
  }
  void PARQUET_PRIMARY_OUTPUT_NAMES;
  const matchesEither = actualJson === v311Json || actualJson === v312Json;
  if (!matchesEither) return false;
  if (packagedDefaults === undefined) return true;
  const packagedJson = JSON.stringify(packagedDefaults);
  return packagedJson === v311Json || packagedJson === v312Json;
}


export const REGRESSION_ARCHIVE_POLICY = {
  storageMode: "PARQUET_PRIMARY",
  parquetPrimaryArchiveDelayMinutes: 5,
  immutableStageWindowMinutes: 30,
  maximumFuturePhenomenonSkewMinutes: 5,
  parquetPrimaryIntervalMinutes: 1,
  maximumStagePartitionsPerCycle: 8,
  maximumGenerationsPerCycle: 2,
  maximumVerificationsPerCycle: 2,
  maximumDeletionsPerCycle: 2,
} as const;


export const SHIPPING_STORAGE_POLICY = {
  archiveEnabled: true,
  storageMode: "PARQUET_PRIMARY",
  parquetPrimaryArchiveDelayMinutes: 5,
  immutableStageWindowMinutes: 30,
  maximumFuturePhenomenonSkewMinutes: 5,
  parquetPrimaryIntervalMinutes: 1,
  maximumStagePartitionsPerCycle: 8,
  archiveIntervalMinutes: 60,
  hotRetentionDays: 2,
  rollbackGraceDays: 3,
  maximumGenerationsPerCycle: 2,
  maximumVerificationsPerCycle: 2,
  maximumDeletionsPerCycle: 2,
  deleteHotAfterArchive: true,
  videoRetentionDays: 0,
  videoQueryPeriodMinutes: 1,
  maximumCatchUpHours: 6,
  lateArrivalOverlapHours: 24,
  lateArrivalScanPeriodMinutes: 360,
  lateArrivalCatchUpHours: 2,
  reconciliationCatchUpHours: 24,
  reconciliationPeriodHours: 24,
  occupancyStreamRefreshMinutes: 15,
  retainedFrameCount: 5,
  jpegQuality: 85,
  sourceRollbackGraceHours: 24,
  metadataReclamationWorkLimit: 200,
  maintenanceWorkLimit: 200,
  frameRetentionEnabled: true,
} as const;


export function isVisible(locator: Locator): Promise<boolean> {
  return locator.isVisible().catch(() => false);
}


export interface CargoUffSmbFallbackConfig {
  cargoUffSmbShare?: string;
  cargoUffSmbSubPath?: string;
  cargoUffSmbDomain?: string;
  cargoUffSmbUsername?: string;
  cargoUffSmbPassword?: string;
}


export function buildCargoUffRestorePayload(
  preUffStatus: Record<string, unknown> | undefined,
  smbFallback: CargoUffSmbFallbackConfig,
): Record<string, unknown> | undefined {
  if (!preUffStatus || preUffStatus.enabled !== true) {
    return undefined;
  }
  const sourceType = String(preUffStatus.sourceType || (smbFallback.cargoUffSmbShare ? "smb" : "local")).trim();
  const correlationWindowMinutes = Number(preUffStatus.correlationWindowMinutes ?? 60);
  const allowFuzzyOcrMatch = preUffStatus.allowFuzzyOcrMatch !== false;

  if (sourceType === "local") {
    const localPath = String(preUffStatus.localPath ?? "").trim();
    if (!localPath) {
      return undefined;
    }
    return {
      action: "save-config",
      enabled: true,
      sourceType: "local",
      localPath,
      correlationWindowMinutes,
      allowFuzzyOcrMatch,
    };
  }

  const shareUrl = String(preUffStatus.shareUrl || smbFallback.cargoUffSmbShare || "").trim();
  if (!shareUrl) {
    return undefined;
  }
  const subPath = String(preUffStatus.subPath ?? smbFallback.cargoUffSmbSubPath ?? "");
  const domain = String(preUffStatus.domain ?? smbFallback.cargoUffSmbDomain ?? "WORKGROUP");
  const username = String(preUffStatus.username ?? smbFallback.cargoUffSmbUsername ?? "");
  return {
    action: "save-config",
    enabled: true,
    sourceType: "smb",
    shareUrl,
    subPath,
    domain,
    username,
    ...(smbFallback.cargoUffSmbPassword ? {password: smbFallback.cargoUffSmbPassword} : {}),
    correlationWindowMinutes,
    allowFuzzyOcrMatch,
  };
}


export interface CargoUffInitialIndexingValidationResult {
  valid: boolean;
  enabled: boolean;
  indexedCount: number;
  indexing: boolean;
  initialIndexing: boolean | null;
  reason?: string;
}


/**
 * Validate Cargo UFF status payloads from `/sensorhub/oscar/extensions/status` (`uff`)
 * or `/sensorhub/oscar/extensions/uff/active` for the v4.1.0 adaptive-refresh
 * `initialIndexing` contract: boolean `initialIndexing` alongside `indexing` and
 * `indexedCount`, and whenever `indexedCount > 0`, `initialIndexing === false`.
 */
export function validateCargoUffInitialIndexingContract(
  payload: unknown,
  options?: {requireFieldsWhenDisabled?: boolean},
): CargoUffInitialIndexingValidationResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      valid: false,
      enabled: false,
      indexedCount: 0,
      indexing: false,
      initialIndexing: null,
      reason: "Cargo UFF status payload must be an object",
    };
  }
  const raw = payload as Record<string, unknown>;
  const uff = raw.uff && typeof raw.uff === "object" && !Array.isArray(raw.uff)
    ? (raw.uff as Record<string, unknown>)
    : raw;

  const enabled = uff.enabled === true;
  if (
    !enabled &&
    !options?.requireFieldsWhenDisabled &&
    uff.indexing === undefined &&
    uff.indexedCount === undefined &&
    uff.initialIndexing === undefined
  ) {
    return {
      valid: true,
      enabled: false,
      indexedCount: 0,
      indexing: false,
      initialIndexing: null,
    };
  }

  const indexing = uff.indexing;
  const indexedCount = uff.indexedCount;
  const initialIndexing = uff.initialIndexing;

  if (typeof indexing !== "boolean") {
    return {
      valid: false,
      enabled,
      indexedCount: typeof indexedCount === "number" && Number.isFinite(indexedCount) ? indexedCount : 0,
      indexing: false,
      initialIndexing: typeof initialIndexing === "boolean" ? initialIndexing : null,
      reason: `indexing must be a boolean (got ${typeof indexing})`,
    };
  }
  if (typeof indexedCount !== "number" || !Number.isFinite(indexedCount) || !Number.isInteger(indexedCount) || indexedCount < 0) {
    return {
      valid: false,
      enabled,
      indexedCount: 0,
      indexing,
      initialIndexing: typeof initialIndexing === "boolean" ? initialIndexing : null,
      reason: `indexedCount must be a non-negative integer (got ${String(indexedCount)})`,
    };
  }
  if (typeof initialIndexing !== "boolean") {
    return {
      valid: false,
      enabled,
      indexedCount,
      indexing,
      initialIndexing: null,
      reason: `initialIndexing must be a boolean (got ${typeof initialIndexing})`,
    };
  }
  if (indexedCount > 0 && initialIndexing !== false) {
    return {
      valid: false,
      enabled,
      indexedCount,
      indexing,
      initialIndexing,
      reason: `initialIndexing must be false when indexedCount=${indexedCount} (> 0)`,
    };
  }
  const expectedInitial = indexing && indexedCount === 0;
  if (initialIndexing !== expectedInitial) {
    return {
      valid: false,
      enabled,
      indexedCount,
      indexing,
      initialIndexing,
      reason: `initialIndexing=${String(initialIndexing)} inconsistent with indexing=${String(indexing)} and indexedCount=${indexedCount}`,
    };
  }
  return {
    valid: true,
    enabled,
    indexedCount,
    indexing,
    initialIndexing,
  };
}

export interface SettledDataGridHelper {
  countGridLoadingIndicators: () => Promise<number>;
  hasInFlightObsRequests: () => boolean;
  readMountedRowSignature: () => Promise<string>;
  readTotalRowCount: () => Promise<number>;
  runSettledGridAction: (
    action: () => Promise<void>,
    options: {expectedDisplayedRows?: RegExp; description: string; timeoutMs?: number},
  ) => Promise<void>;
  locateTargetRow: (obsId: string) => Locator;
  checkTargetRow: (obsId: string) => Promise<void>;
  dispose: () => void;
}

export function createSettledDataGridHelper(page: Page, tableLabel: string): SettledDataGridHelper {
  let seenObsRequests = 0;
  let inFlightObsRequests = 0;
  let lastObsEventMs = Date.now();
  const isObsRequest = (reqUrl: string): boolean =>
    reqUrl.includes("/sensorhub/api/observations") ||
    (reqUrl.includes("/datastreams/") && reqUrl.includes("/observations"));

  const onRequest = (req: Request) => {
    if (isObsRequest(req.url())) {
      seenObsRequests += 1;
      inFlightObsRequests += 1;
      lastObsEventMs = Date.now();
    }
  };
  const onDone = (req: Request) => {
    if (isObsRequest(req.url())) {
      inFlightObsRequests = Math.max(0, inFlightObsRequests - 1);
      lastObsEventMs = Date.now();
    }
  };

  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);

  const countGridLoadingIndicators = async (): Promise<number> =>
    page
      .locator(
        '.MuiDataGrid-root .MuiCircularProgress-root, .MuiDataGrid-root .MuiLinearProgress-root, .MuiDataGrid-root [role="progressbar"]',
      )
      .count()
      .catch(() => 0);

  const readMountedRowSignature = async (): Promise<string> =>
    page
      .locator(".MuiDataGrid-row")
      .evaluateAll((rows) =>
        rows
          .map((el) => {
            const id = el.getAttribute("data-id") ?? "";
            const lane = (el.querySelector('[data-field="laneId"]')?.textContent ?? "").trim();
            const occ = (el.querySelector('[data-field="occupancyCount"]')?.textContent ?? "").trim();
            return id || `${lane}#${occ}`;
          })
          .join("|"),
      )
      .catch(() => "");

  const readTotalRowCount = async (): Promise<number> => {
    const text = await page
      .locator(".MuiTablePagination-displayedRows")
      .first()
      .innerText()
      .catch(() => "");
    const match = text.match(/of\s+([\d,]+)/i);
    if (!match?.[1]) return 0;
    return Number(match[1].replaceAll(",", "")) || 0;
  };

  const runSettledGridAction = async (
    action: () => Promise<void>,
    options: {expectedDisplayedRows?: RegExp; description: string; timeoutMs?: number},
  ): Promise<void> => {
    const beforeSig = await readMountedRowSignature();
    const baselineObsRequests = seenObsRequests;
    await action();
    const actionCompletedAtMs = Date.now();
    await poll(
      async () => {
        const displayedRowsText = await page
          .locator(".MuiTablePagination-displayedRows")
          .first()
          .innerText()
          .catch(() => "");
        const gridLoadingIndicators = await countGridLoadingIndicators();
        const afterSig = await readMountedRowSignature();
        return isEventTableTransitionSettled({
          displayedRowsText,
          expectedDisplayedRows: options.expectedDisplayedRows,
          seenObsRequests: seenObsRequests - baselineObsRequests,
          inFlightObsRequests,
          lastObsEventMs,
          actionCompletedAtMs,
          nowMs: Date.now(),
          gridLoadingIndicators,
          rowsChanged: afterSig !== beforeSig,
        });
      },
      Boolean,
      {
        timeoutMs: options.timeoutMs ?? 20_000,
        intervalMs: 150,
        description: options.description,
      },
    );
  };

  const locateTargetRow = (obsId: string): Locator => {
    const escapedObsId = obsId.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    return page.locator(`.MuiDataGrid-row[data-id$="\u001f${escapedObsId}"]`).first();
  };

  const checkTargetRow = async (obsId: string): Promise<void> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await poll(
        async () => (await countGridLoadingIndicators()) === 0 && inFlightObsRequests === 0,
        Boolean,
        {timeoutMs: 10_000, intervalMs: 150, description: `${tableLabel} settled before checkbox selection (${obsId})`},
      );
      const row = locateTargetRow(obsId);
      const checkbox = row.locator('[data-field="__check__"] input[type="checkbox"]').first();
      await checkbox.waitFor({state: "visible", timeout: 10_000});
      await checkbox.scrollIntoViewIfNeeded({timeout: 5_000});
      if (await checkbox.isChecked().catch(() => false)) {
        return;
      }
      try {
        await checkbox.click({timeout: 5_000});
        const settled = await poll(
          () => checkbox.isChecked().catch(() => false),
          Boolean,
          {timeoutMs: 2_500, intervalMs: 100, description: `${tableLabel} checkbox checked for ${obsId} (attempt ${attempt})`},
        ).then(() => true, () => false);
        if (settled) {
          return;
        }
        lastError = new Error(`Checkbox for ${obsId} did not remain checked after click (attempt ${attempt})`);
      } catch (err) {
        lastError = err;
      }
      await sleep(250);
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to select ${tableLabel} target row ${obsId}: ${String(lastError)}`);
  };

  return {
    countGridLoadingIndicators,
    hasInFlightObsRequests: () => inFlightObsRequests > 0,
    readMountedRowSignature,
    readTotalRowCount,
    runSettledGridAction,
    locateTargetRow,
    checkTargetRow,
    dispose: () => {
      page.off("request", onRequest);
      page.off("requestfinished", onDone);
      page.off("requestfailed", onDone);
    },
  };
}
