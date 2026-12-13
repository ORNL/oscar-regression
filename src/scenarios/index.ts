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
import {execFileAsync, scopedViewIndicatorLocator, ProbeResult, CheckMetadata, ReportCase, ExportedAlarmArtifacts, GeneratedAlarmMedia, MAX_RETAINED_CATALOG_BYTES, parseBoundedJson, parseBoundedEventApiJson, directJournalInventoryValid, DashboardConnectionKind, DashboardConnectionState, DashboardFaultKind, DASHBOARD_FAULT_KINDS, DASHBOARD_FAULT_LABELS, REGRESSION_MEDIA_RETENTION, REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS, REGRESSION_ARCHIVE_RESOURCES, PARQUET_PRIMARY_OUTPUT_NAMES_3_11, PARQUET_PRIMARY_OUTPUT_NAMES_3_12, PARQUET_PRIMARY_OUTPUT_NAMES_4_0, LIVE_ONLY_OUTPUT_NAMES_4_0, PARQUET_PRIMARY_OUTPUT_NAMES, isReleaseAtLeast40, isRelease312, isReleaseAtLeast312, expectedParquetPrimaryOutputNames, expectedLiveOnlyOutputNames, parquetPrimaryOutputNamesMatchRelease, REGRESSION_ARCHIVE_POLICY, SHIPPING_STORAGE_POLICY, isVisible, CargoUffSmbFallbackConfig, buildCargoUffRestorePayload, CargoUffInitialIndexingValidationResult, validateCargoUffInitialIndexingContract} from "./helpers.js";
import {RegressionScenariosBase} from "./context.js";
import {EXECUTION_PHASES, WINDOWS_ACCEPTANCE_SCENARIOS} from "./phases.js";
import {
  preflight as _preflight,
  viewerNavigation as _viewerNavigation,
  mapNationalServers as _mapNationalServers,
  sensorHubAdmin as _sensorHubAdmin,
  statusOfHealthBaseline as _statusOfHealthBaseline,
  dashboardHealthBaseline as _dashboardHealthBaseline,
} from "./navigation-and-health.js";
import {
  subsystemDiagnostics as _subsystemDiagnostics,
} from "./diagnostics.js";
import {
  laneVideo as _laneVideo,
  waitForEventObservationPage as _waitForEventObservationPage,
  advancedDateFilterApiOracle as _advancedDateFilterApiOracle,
  eventFiltering as _eventFiltering,
  operationalViews as _operationalViews,
  generateReport as _generateReport,
  reporting as _reporting,
  alarmTransferValidation as _alarmTransferValidation,
  alarmTransferCamera as _alarmTransferCamera,
} from "./events-and-reporting.js";
import {
  prepareReservedLane as _prepareReservedLane,
  restoreReservedLane as _restoreReservedLane,
  waitHealthText as _waitHealthText,
  waitHealthRpmConnection as _waitHealthRpmConnection,
  connectionFault as _connectionFault,
  faultFlag as _faultFlag,
  faultViaApi as _faultViaApi,
  tamperViaEmulatorGui as _tamperViaEmulatorGui,
  faults as _faults,
  alarmMediaRunKey as _alarmMediaRunKey,
  configuredAlarmCameraUids as _configuredAlarmCameraUids,
  configuredAlarmLaneUid as _configuredAlarmLaneUid,
  ensureAlarmMediaBaseline as _ensureAlarmMediaBaseline,
  resolveAlarmEventUuid as _resolveAlarmEventUuid,
  browserMp4Metadata as _browserMp4Metadata,
  captureAlarmMedia as _captureAlarmMedia,
  triggerAlarm as _triggerAlarm,
  findAlarmRow as _findAlarmRow,
  verifyDashboardAlarmDateFilter as _verifyDashboardAlarmDateFilter,
  alarms as _alarms,
  exportSelectedAlarm as _exportSelectedAlarm,
  eventUuidWorkflow as _eventUuidWorkflow,
  adjudicationAndAlarmTransfer as _adjudicationAndAlarmTransfer,
  verifyBoundedBulkAdjudicationOnDashboard as _verifyBoundedBulkAdjudicationOnDashboard,
  extendedOccupancy as _extendedOccupancy,
} from "./rpm-and-adjudication.js";
import {
  emlAutoAdjudication as _emlAutoAdjudication,
  vehicleOcr as _vehicleOcr,
} from "./eml-and-ocr.js";
import {
  verifyGeneratedAlarmRetention as _verifyGeneratedAlarmRetention,
  storageUnavailable as _storageUnavailable,
  verifyRetainedMediaGallery as _verifyRetainedMediaGallery,
  recordRetainedBackupExpectations as _recordRetainedBackupExpectations,
  proveConfiguredRetainedMediaEvent as _proveConfiguredRetainedMediaEvent,
  verifySingleModeBackupPreflight as _verifySingleModeBackupPreflight,
  storageHealth as _storageHealth,
  storageLifecycle as _storageLifecycle,
  storageRestoreDrill as _storageRestoreDrill,
  windowsStopQuiescence as _windowsStopQuiescence,
  measureConSysQueryLatencies as _measureConSysQueryLatencies,
} from "./storage.js";
import {
  runtimeExtensions as _runtimeExtensions,
  cargoUffAdjudication as _cargoUffAdjudication,
} from "./extensions-and-uff.js";
import {
  trainingSandbox as _trainingSandbox,
  resolveRunnerOutboundIp as _resolveRunnerOutboundIp,
  laneWebRelay as _laneWebRelay,
  clickSpaNavItem as _clickSpaNavItem,
  resolvePortalServerNodeName as _resolvePortalServerNodeName,
  ensurePortalNationalStatisticsObservation as _ensurePortalNationalStatisticsObservation,
  adjudicateRecentOccupancyViaApi as _adjudicateRecentOccupancyViaApi,
  multiNodeFederation as _multiNodeFederation,
} from "./sandbox-webrelay-federation.js";
import {
  academyMultiTenant as _academyMultiTenant,
} from "./academy-multi-tenant.js";
import {
  concurrencyStress as _concurrencyStress,
} from "./concurrency.js";
import {
  operatorJourneyWan as _operatorJourneyWan,
} from "./operator-journey-wan.js";
import {
  siteReferenceScenario as _siteReferenceScenario,
} from "./admin-and-site-reference.js";

export * from "./helpers.js";
export * from "./phases.js";

export type ScenarioRunnerHost = RegressionScenarios;

export class RegressionScenarios extends RegressionScenariosBase {
  async preflight(): Promise<void> { return _preflight.call(this); }
  async viewerNavigation(): Promise<void> { return _viewerNavigation.call(this); }
  async mapNationalServers(): Promise<void> { return _mapNationalServers.call(this); }
  async sensorHubAdmin(): Promise<void> { return _sensorHubAdmin.call(this); }
  async siteReference(): Promise<void> { return _siteReferenceScenario.call(this); }
  async statusOfHealthBaseline(): Promise<void> { return _statusOfHealthBaseline.call(this); }
  async dashboardHealthBaseline(): Promise<void> { return _dashboardHealthBaseline.call(this); }
  async subsystemDiagnostics(): Promise<void> { return _subsystemDiagnostics.call(this); }
  async laneVideo(): Promise<void> { return _laneVideo.call(this); }
  waitForEventObservationPage(page: Page, expected: "event-log" | "dashboard-alarms"): Promise<Response> { return _waitForEventObservationPage.call(this, page, expected); }
  async advancedDateFilterApiOracle(page: Page, sourceResponse: Response, requireDashboardAlarmPredicate: boolean): Promise<ProbeResult> { return _advancedDateFilterApiOracle.call(this, page, sourceResponse, requireDashboardAlarmPredicate); }
  async eventFiltering(): Promise<void> { return _eventFiltering.call(this); }
  async operationalViews(): Promise<void> { return _operationalViews.call(this); }
  async generateReport(page: Page, reportCase: ReportCase): Promise<{src: string; saved: string; pages: number}> { return _generateReport.call(this, page, reportCase); }
  async reporting(cases: ReportCase[]): Promise<void> { return _reporting.call(this, cases); }
  async alarmTransferValidation(): Promise<void> { return _alarmTransferValidation.call(this); }
  async alarmTransferCamera(): Promise<void> { return _alarmTransferCamera.call(this); }
  async prepareReservedLane(): Promise<void> { return _prepareReservedLane.call(this); }
  async restoreReservedLane(): Promise<void> { return _restoreReservedLane.call(this); }
  async waitHealthText(page: Page, expected: string | RegExp, timeoutMs = 45_000): Promise<string> { return _waitHealthText.call(this, page, expected, timeoutMs); }
  async waitHealthRpmConnection(page: Page, state: "online" | "offline", timeoutMs = 45_000, requireTamperClear = false): Promise<string> { return _waitHealthRpmConnection.call(this, page, state, timeoutMs, requireTamperClear); }
  async connectionFault(): Promise<void> { return _connectionFault.call(this); }
  faultFlag(status: RpmStatus, type: "gh" | "gl" | "nh" | "tamper"): boolean { return _faultFlag.call(this, status, type); }
  async faultViaApi(page: Page, type: "gh" | "gl" | "nh", label: string, dashboardKind: "gamma-high" | "gamma-low" | "neutron-high"): Promise<void> { return _faultViaApi.call(this, page, type, label, dashboardKind); }
  async tamperViaEmulatorGui(page: Page): Promise<void> { return _tamperViaEmulatorGui.call(this, page); }
  async faults(): Promise<void> { return _faults.call(this); }
  alarmMediaRunKey(): string { return _alarmMediaRunKey.call(this); }
  async configuredAlarmCameraUids(): Promise<string[]> { return _configuredAlarmCameraUids.call(this); }
  async configuredAlarmLaneUid(): Promise<string> { return _configuredAlarmLaneUid.call(this); }
  async ensureAlarmMediaBaseline(scenario: string): Promise<void> { return _ensureAlarmMediaBaseline.call(this, scenario); }
  async resolveAlarmEventUuid(page: Page, row: Locator, type: "gamma" | "neutron", occupancyCount: number, scenario: string): Promise<string | undefined> { return _resolveAlarmEventUuid.call(this, page, row, type, occupancyCount, scenario); }
  async browserMp4Metadata(page: Page, paths: readonly string[]): Promise<Array<{path: string; loaded: boolean; duration: number; width: number; height: number}>> { return _browserMp4Metadata.call(this, page, paths); }
  async captureAlarmMedia(page: Page, eventId: string, type: "gamma" | "neutron", occupancyCount: number, scenario: string): Promise<void> { return _captureAlarmMedia.call(this, page, eventId, type, occupancyCount, scenario); }
  async triggerAlarm(type: "gamma" | "neutron", scenario = "rpm-alarms"): Promise<AlarmTriggerIdentity | undefined> { return _triggerAlarm.call(this, type, scenario); }
  async findAlarmRow(page: Page, statusText: RegExp, trigger: AlarmTriggerIdentity): Promise<Locator> { return _findAlarmRow.call(this, page, statusText, trigger); }
  async verifyDashboardAlarmDateFilter(page: Page): Promise<void> { return _verifyDashboardAlarmDateFilter.call(this, page); }
  async alarms(): Promise<void> { return _alarms.call(this); }
  async exportSelectedAlarm(page: Page, expectedEventUuid?: string): Promise<ExportedAlarmArtifacts> { return _exportSelectedAlarm.call(this, page, expectedEventUuid); }
  async eventUuidWorkflow(): Promise<void> { return _eventUuidWorkflow.call(this); }
  async adjudicationAndAlarmTransfer(): Promise<void> { return _adjudicationAndAlarmTransfer.call(this); }
  async verifyBoundedBulkAdjudicationOnDashboard(page: Page, readObservationAdjudicatedIds: (obsId: string) => Promise<{count: number; ids: string[]}>): Promise<void> { return _verifyBoundedBulkAdjudicationOnDashboard.call(this, page, readObservationAdjudicatedIds); }
  async extendedOccupancy(): Promise<void> { return _extendedOccupancy.call(this); }
  async emlAutoAdjudication(): Promise<void> { return _emlAutoAdjudication.call(this); }
  async vehicleOcr(): Promise<void> { return _vehicleOcr.call(this); }
  async verifyGeneratedAlarmRetention(probe: StorageProbeClient): Promise<void> { return _verifyGeneratedAlarmRetention.call(this, probe); }
  storageUnavailable(scenario: string): boolean { return _storageUnavailable.call(this, scenario); }
  async verifyRetainedMediaGallery(page: Page, eventId: string, scenario: "storage-health" | "storage-lifecycle", action: string, evidenceName: string): Promise<void> { return _verifyRetainedMediaGallery.call(this, page, eventId, scenario, action, evidenceName); }
  recordRetainedBackupExpectations(eventId: string, assessment: ReturnType<typeof assessRetainedMediaResponse>): void { return _recordRetainedBackupExpectations.call(this, eventId, assessment); }
  async proveConfiguredRetainedMediaEvent(eventId: string, scenario: "storage-health" | "storage-lifecycle"): Promise<boolean> { return _proveConfiguredRetainedMediaEvent.call(this, eventId, scenario); }
  async verifySingleModeBackupPreflight(scenario: "preflight" | "storage-health" | "storage-lifecycle", existingProbe?: StorageProbeClient): Promise<boolean> { return _verifySingleModeBackupPreflight.call(this, scenario, existingProbe); }
  async storageHealth(): Promise<void> { return _storageHealth.call(this); }
  async storageLifecycle(): Promise<void> { return _storageLifecycle.call(this); }
  async storageRestoreDrill(): Promise<void> { return _storageRestoreDrill.call(this); }
  async windowsStopQuiescence(): Promise<void> { return _windowsStopQuiescence.call(this); }
  async measureConSysQueryLatencies(page: Page): Promise<{
    allSucceeded: boolean;
    datastreamsListMs: number;
    latestNonArchivedMs: number;
    latestPhenomenonNonArchivedMs: number;
    latestArchivedMs: number;
    latestPhenomenonArchivedMs: number;
    unboundedWindowNonArchivedMs: number;
    fiftyLaneBurstMs: number;
  }> { return _measureConSysQueryLatencies.call(this, page); }
  async runtimeExtensions(): Promise<void> { return _runtimeExtensions.call(this); }
  async cargoUffAdjudication(): Promise<void> { return _cargoUffAdjudication.call(this); }
  async trainingSandbox(): Promise<void> { return _trainingSandbox.call(this); }
  async academyMultiTenant(): Promise<void> { return _academyMultiTenant.call(this); }
  async resolveRunnerOutboundIp(targetHost: string): Promise<string> { return _resolveRunnerOutboundIp.call(this, targetHost); }
  async laneWebRelay(): Promise<void> { return _laneWebRelay.call(this); }
  async clickSpaNavItem(page: Page, testId: string, expectedPathname: string): Promise<void> { return _clickSpaNavItem.call(this, page, testId, expectedPathname); }
  async resolvePortalServerNodeName(reqCtx: APIRequestContext, baseUrl: string): Promise<string> { return _resolvePortalServerNodeName.call(this, reqCtx, baseUrl); }
  async ensurePortalNationalStatisticsObservation(reqCtx: APIRequestContext, baseUrl: string): Promise<void> { return _ensurePortalNationalStatisticsObservation.call(this, reqCtx, baseUrl); }
  async adjudicateRecentOccupancyViaApi(options: {
    reqCtx: APIRequestContext;
    baseUrl: string;
    vehicleId: string;
    preferredLaneName?: string;
    allowReservedRpmTrigger?: boolean;
    windowStartIso: string;
  }): Promise<{laneName: string; occupancyObsId: string}> { return _adjudicateRecentOccupancyViaApi.call(this, options); }
  async multiNodeFederation(): Promise<void> { return _multiNodeFederation.call(this); }
  async concurrencyStress(): Promise<void> { return _concurrencyStress.call(this); }
  async operatorJourneyWan(): Promise<void> { return _operatorJourneyWan.call(this); }

  private phaseFailedGate(phaseLabel: string, nextPhaseLabel: string, failureCountBeforePhase: number): boolean {
    if (!this.config.failFastPhase) return false;
    if (!this.hasFailureSince(failureCountBeforePhase)) return false;
    this.skip(
      {
        scenario: "harness",
        category: "phase-gate",
        action: `skip ${nextPhaseLabel} phase due to --fail-fast-phase`,
        target: this.config.targetHost,
        expected: `earlier ${phaseLabel} phase passes before entering ${nextPhaseLabel}`,
      },
      `${phaseLabel} recorded incorrect check(s); skipped ${nextPhaseLabel} because --fail-fast-phase is enabled`,
    );
    return true;
  }

  /** Phase 1 (Read-Only): non-mutating UI, API, diagnostics, extensions, 10-year scale & single-pass storage-health. */
  async runReadOnly(): Promise<void> {
    await this.scenario("preflight", () => this.preflight());
    await this.scenario("viewer-navigation", () => this.viewerNavigation());
    await this.scenario("map-national-servers", () => this.mapNationalServers());
    await this.scenario("sensorhub-admin", () => this.sensorHubAdmin());
    await this.scenario("site-reference", () => this.siteReference());
    await this.scenario("status-of-health", () => this.statusOfHealthBaseline());
    await this.scenario("dashboard-health", () => this.dashboardHealthBaseline());
    await this.scenario("subsystem-diagnostics", () => this.subsystemDiagnostics());
    await this.scenario("lane-video", () => this.laneVideo());
    await this.scenario("event-filtering", () => this.eventFiltering());
    await this.scenario("operational-views", () => this.operationalViews());
    await this.scenario("reporting", () => this.reporting([
      {reportType: "RDS_SITE"},
      {reportType: "EVENT", eventType: "ALARMS"},
      {reportType: "EVENT", eventType: "ALARMS_OCCUPANCIES"},
      {reportType: "EVENT", eventType: "SOH"},
      {reportType: "LANE"},
      {
        reportType: "VEHICLE_INCIDENT",
        vehicleId: this.config.expectedVehicleOcrContainer === "ANY"
          ? "EGHU3972694"
          : this.config.expectedVehicleOcrContainer,
      },
    ]));
    await this.scenario("alarm-transfer", () => this.alarmTransferValidation());
    await this.scenario("alarm-transfer-camera", () => this.alarmTransferCamera());
    await this.scenario("runtime-extensions", () => this.runtimeExtensions());
    await this.scenario("storage-health", () => this.storageHealth());
    await this.scenario("ten-year-scale", () => this.tenYearScale());
    await this.scenario("concurrency-stress", () => this.concurrencyStress());
    await this.scenario("operator-journey-wan", () => this.operatorJourneyWan());
    if (this.config.profile === "smoke" && this.config.scenarioFilter.has("academy-multi-tenant")) {
      await this.scenario("academy-multi-tenant", () => this.academyMultiTenant());
    }
    if (this.config.profile === "smoke" && this.config.scenarioFilter.has("windows-stop-quiescence")) {
      await this.scenario("windows-stop-quiescence", () => this.windowsStopQuiescence());
    }
  }

  /** Windows 11 + WSL 2 acceptance profile: cross-platform UI, API, diagnostics, extensions, Cargo UFF, 10-year scale, concurrency & optional live adjudication parity. */
  async runWindowsAcceptance(): Promise<void> {
    const runIfWindowsSelected = async (name: string, operation: () => Promise<void>) => {
      if (this.config.scenarioFilter.size === 0 && !WINDOWS_ACCEPTANCE_SCENARIOS.has(name)) return;
      await this.scenario(name, operation);
    };
    await runIfWindowsSelected("preflight", () => this.preflight());
    await runIfWindowsSelected("viewer-navigation", () => this.viewerNavigation());
    await runIfWindowsSelected("map-national-servers", () => this.mapNationalServers());
    await runIfWindowsSelected("sensorhub-admin", () => this.sensorHubAdmin());
    await runIfWindowsSelected("site-reference", () => this.siteReference());
    await runIfWindowsSelected("status-of-health", () => this.statusOfHealthBaseline());
    await runIfWindowsSelected("dashboard-health", () => this.dashboardHealthBaseline());
    await runIfWindowsSelected("subsystem-diagnostics", () => this.subsystemDiagnostics());
    await runIfWindowsSelected("lane-video", () => this.laneVideo());
    await runIfWindowsSelected("event-filtering", () => this.eventFiltering());
    await runIfWindowsSelected("operational-views", () => this.operationalViews());
    await runIfWindowsSelected("reporting", () => this.reporting([
      {reportType: "RDS_SITE"},
      {reportType: "EVENT", eventType: "ALARMS"},
      {reportType: "EVENT", eventType: "SOH"},
      {reportType: "LANE"},
    ]));
    await runIfWindowsSelected("alarm-transfer", () => this.alarmTransferValidation());
    await runIfWindowsSelected("alarm-transfer-camera", () => this.alarmTransferCamera());
    await runIfWindowsSelected("runtime-extensions", () => this.runtimeExtensions());
    await runIfWindowsSelected("cargo-uff", () => this.cargoUffAdjudication());
    await runIfWindowsSelected("ten-year-scale", () => this.tenYearScale());
    await runIfWindowsSelected("concurrency-stress", () => this.concurrencyStress());
    await runIfWindowsSelected("operator-journey-wan", () => this.operatorJourneyWan());

    const wantsWindowsAdjudication =
      this.config.scenarioFilter.size === 0
        ? WINDOWS_ACCEPTANCE_SCENARIOS.has("adjudication")
        : this.config.scenarioFilter.has("adjudication");
    if (wantsWindowsAdjudication) {
      const emulatorAckReady =
        Boolean(this.config.rpmEmulatorHost) &&
        this.config.rpmEmulatorAcknowledgement === this.config.rpmEmulatorHost &&
        this.config.rpmLaneMappingAcknowledgement ===
          `${this.config.testRpmId}:${this.config.testLaneLabel}`;
      if (emulatorAckReady || this.config.scenarioFilter.has("adjudication")) {
        try {
          await this.hardMutationPreflight();
          await this.prepareReservedLane();
          await runIfWindowsSelected("adjudication", () => this.adjudicationAndAlarmTransfer());
        } finally {
          try {
            await this.restoreReservedLane();
          } finally {
            await this.alarmMediaProbe?.cleanup();
            this.alarmMediaProbe = undefined;
          }
        }
      } else {
        process.stdout.write(
          "[scenario] adjudication omitted in read-only windows-acceptance (set RPM_EMULATOR_TARGET_ACK and RPM_LANE_MAPPING_ACK to enable reserved-lane bulk adjudication on Windows)\n",
        );
      }
    }

    if (this.config.windowsStopQuiescenceWorkflow !== "disabled" ||
        this.config.scenarioFilter.has("windows-stop-quiescence")) {
      await this.scenario("windows-stop-quiescence", () => this.windowsStopQuiescence());
    }
  }

  /** Phases 2 + 3 (Candidate-Fast pre-tag gate): all non-restarting mutations + ephemeral sandbox (no storage-lifecycle unless explicitly filtered). */
  async runCandidateFast(): Promise<void> {
    await this.runPhasedMutations({includeStorageLifecycle: this.config.scenarioFilter.has("storage-lifecycle")});
  }

  /** Phases 2 + 3 + 4 (Full certification): non-restarting mutations -> ephemeral sandbox -> storage-lifecycle. */
  async runFull(): Promise<void> {
    await this.runPhasedMutations({includeStorageLifecycle: true});
  }

  private async runPhasedMutations(options: {includeStorageLifecycle: boolean}): Promise<void> {
    if (this.phaseFailedGate("read-only", "mutating-no-restart", 0)) {
      return;
    }
    const beforePhase2 = this.reporter.functional.filter((item) => item.status === "incorrect").length;
    try {
      try {
        await this.hardMutationPreflight();
        await this.prepareReservedLane();
        // Phase 2: controlled reserved-lane & API mutations (zero container restarts)
        await this.scenario("rpm-connection", () => this.connectionFault());
        await this.scenario("rpm-faults", () => this.faults());
        await this.scenario("rpm-alarms", () => this.alarms());
        await this.scenario("event-uuid", () => this.eventUuidWorkflow());
        await this.scenario("adjudication", () => this.adjudicationAndAlarmTransfer());
        await this.scenario("eml-auto-adjudication", () => this.emlAutoAdjudication());
        await this.scenario("vehicle-ocr", () => this.vehicleOcr());
        await this.scenario("cargo-uff", () => this.cargoUffAdjudication());
        await this.scenario("lane-webrelay", () => this.laneWebRelay());
        if (this.config.scenarioFilter.size > 0 ||
            this.config.federationWorkflow !== "auto" ||
            Boolean(this.config.oscarFederatedPeerBaseUrl)) {
          await this.scenario("multi-node-federation", () => this.multiNodeFederation());
        }
        await this.scenario("extended-occupancy", () => this.extendedOccupancy());
        await this.scenario("adjudication-report", () => this.reporting([
          {reportType: "ADJUDICATION"},
          {
            reportType: "VEHICLE_INCIDENT",
            vehicleId: this.config.expectedVehicleOcrContainer === "ANY"
              ? (this.lastRecognizedOcrContainer ?? "EGHU3972694")
              : this.config.expectedVehicleOcrContainer,
          },
        ]));

        // Phase 3: isolated ephemeral Training Sandbox (:8444) and opt-in Multi-Tenant Academy
        const beforePhase3 = this.reporter.functional.filter((item) => item.status === "incorrect").length;
        if (!this.phaseFailedGate("mutating-no-restart", "ephemeral-sandbox", beforePhase2)) {
          await this.scenario("training-sandbox", () => this.trainingSandbox());
          if (this.config.academyWorkflow === "enabled" ||
              this.config.scenarioFilter.has("academy-multi-tenant")) {
            await this.scenario("academy-multi-tenant", () => this.academyMultiTenant());
          }
        }

        // Phase 4: whole-deployment restart & storage lifecycle (always last)
        if (options.includeStorageLifecycle) {
          if (!this.phaseFailedGate("mutating-no-restart/ephemeral-sandbox", "storage-lifecycle", beforePhase2) &&
              !this.phaseFailedGate("ephemeral-sandbox", "storage-lifecycle", beforePhase3)) {
            // Keep the reserved RPM's automatic occupancy/alarm generation disabled until the
            // scoped media baseline has been reconciled. Restoring its original random workload
            // earlier could create legitimate, unrelated clips in the same camera directories and
            // make an orphan check nondeterministic.
            await this.scenario("storage-lifecycle", () => this.storageLifecycle());
          }
        }
        if (this.config.windowsStopQuiescenceWorkflow !== "disabled" ||
            this.config.scenarioFilter.has("windows-stop-quiescence")) {
          await this.scenario("windows-stop-quiescence", () => this.windowsStopQuiescence());
        }
      } finally {
        await this.restoreReservedLane();
      }
    } finally {
      await this.alarmMediaProbe?.cleanup();
      this.alarmMediaProbe = undefined;
    }
  }

  async runRestoreDrill(): Promise<void> {
    await this.scenario("storage-restore-drill", () => this.storageRestoreDrill());
  }

  async emergencyCleanup(): Promise<void> {
    try {
      await this.restoreReservedLane();
    } finally {
      try {
        await this.restorePendingCargoUff();
      } finally {
        try {
          await this.runPendingFederationCleanup();
        } finally {
          await this.alarmMediaProbe?.cleanup();
          this.alarmMediaProbe = undefined;
        }
      }
    }
  }

  async tenYearScale(): Promise<void> {
    await runTenYearScaleScenario({
      config: this.config,
      browser: this.browser,
      viewerUrl: (path) => this.viewerUrl(path),
      goto: (page, path) => this.goto(page, path),
      screenshotOnFailure: (page, name) => this.screenshotOnFailure(page, name),
      applyLaneEventFilter: (page, statusOption, laneLabel) =>
        this.applyLaneEventFilter(page, statusOption, laneLabel),
      selectMui: (root, label, value) => this.selectMui(root, label, value),
      check: (metadata, probe) => this.check(metadata, probe),
      skip: (metadata, reason) => this.skip(metadata, reason),
      recordOutcome: (metadata, observed, status, durationMs = 0, evidence = "", error = "") => {
        this.reporter.outcome(
          metadata.scenario,
          metadata.category,
          metadata.action,
          metadata.target,
          metadata.expected,
          observed,
          status,
          durationMs,
          evidence,
          error,
        );
      },
    });
  }

  static readonly PHASES = EXECUTION_PHASES;
}
