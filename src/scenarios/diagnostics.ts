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
import {isLocalSshTarget, sshMuxOptions} from "../ssh-mux.js";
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
  validateSeasonalAnalysisPayload,
  validateSeasonalRuleInCatalog,
  validateSubsystemsPayload,
  type DiagnosticsCardUiSample,
  type HealthPageTab,
  type InteractiveUiRequestRecord,
  type JsonHttpObservation,
  type LaneViewDiurnalProfileObservation,
  assessMobileLanguageSelectorObservation,
  assessRenderedDiagnosticsTelemetryFidelity,
  validateDiagnosticsLabelAndMetricIntegrity,
  type MaintenancePopoverItem,
  type TextHttpObservation,
} from "../subsystem-diagnostics.js";
import {
  assessOperatorAssessmentContract,
  OPERATOR_ASSESSMENT_CSRF_HEADER,
  OPERATOR_ASSESSMENT_ENDPOINTS,
  OPERATOR_ASSESSMENT_UI_TESTIDS,
} from "../operator-assessment.js";
import {
  assessFleetBenchmarkContract,
  assessHostAdminContract,
  assessOperationalAnalyticsContract,
  assessPostMaintenanceVerificationContract,
  buildAdversarialLeakingFleetExport,
  HOST_ADMIN_SECTION_TESTIDS,
  HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES,
  HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES,
  isV420Release,
  V420_ENDPOINTS,
  V420_UI_TESTIDS,
  validateHostAdminStatusPayload,
  type HostAdminLiveActionObservation,
  type HostAdminSecurityBoundaryProbeResult,
} from "../v420-analytics-and-admin.js";
import {isWindowsReleasePath} from "../config.js";
import {
  assessAirGapBrowserRequests,
  assessDataGridAndChartIntegrity,
  assessHostAdminExtendedRoundTrip,
  CRITICAL_NATIONAL_TABLE_FIELDS,
  extractArchiveHoldActiveIds,
  extractCreatedHoldId,
  type HostAdminActionRunObservation,
  type OperationalAnalyticsChartGeometry,
  type ViewportIntegritySample,
} from "../hardening-oracles.js";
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
import type {ScenarioRunnerHost} from "./index.js";



export async function subsystemDiagnostics(this: ScenarioRunnerHost): Promise<void> {
  const capabilityMeta: CheckMetadata = {
    scenario: "subsystem-diagnostics",
    category: "subsystem-diagnostics",
    action: "detect OSCAR v4.1.0+ Predictive Subsystem Health API capability",
    target: DIAGNOSTICS_ENDPOINTS.subsystems,
    expected: "OSCAR v4.1.0+ exposes /sensorhub/oscar/diagnostics/subsystems with HTTP 200",
  };

  if (this.config.subsystemDiagnosticsWorkflow === "disabled") {
    this.skip(capabilityMeta, "SUBSYSTEM_DIAGNOSTICS_WORKFLOW=disabled");
    return;
  }

  const page = await this.browser.oscarPage();
  const airGapObservedUrls: string[] = [];
  const onAirGapRequest = (req: Request) => {
    airGapObservedUrls.push(req.url());
  };
  page.on("request", onAirGapRequest);
  const csrfHeaders = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Requested-With": "XMLHttpRequest",
  };
  const createdAnnotationIds: string[] = [];

  const readBackendLogsSince = async (sinceIso: string): Promise<string | null> => {
    if (!this.config.oscarSshTarget || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(sinceIso)) {
      return null;
    }
    const logCommand = `docker logs --since '${sinceIso}' oscar-oscar-1 2>&1 || docker logs --since '${sinceIso}' oscar 2>&1`;
    if (isLocalSshTarget(this.config.oscarSshTarget)) {
      try {
        const {stdout} = await execFileAsync("bash", ["-c", logCommand], {
          maxBuffer: 8 * 1024 * 1024, timeout: 15_000,
        });
        return stdout;
      } catch {
        return null;
      }
    }
    const sshArgs = [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=yes",
      "-o", "ConnectTimeout=10",
      ...sshMuxOptions(this.config.oscarSshTarget, this.config.sshIdentityFile),
      ...(this.config.sshIdentityFile
        ? ["-o", "IdentitiesOnly=yes", "-i", this.config.sshIdentityFile]
        : []),
      this.config.oscarSshTarget,
      logCommand,
    ];
    try {
      const {stdout} = await execFileAsync("ssh", sshArgs, {maxBuffer: 8 * 1024 * 1024, timeout: 15_000});
      return stdout;
    } catch {
      return null;
    }
  };

  const probeDuckDbCounter = async (): Promise<number | null> => {
    for (const path of [
      `${DIAGNOSTICS_ENDPOINTS.hostTrends}?days=1`,
      `${DIAGNOSTICS_ENDPOINTS.subsystems}?windowDays=1`,
    ]) {
      const res = await page.context().request.get(this.viewerUrl(path), {
        headers: {Accept: "application/json"},
      }).catch(() => null);
      if (!res) continue;
      try {
        if (!res.ok()) continue;
        const body: unknown = await res.json().catch(() => null);
        const counter = extractDuckDbOpenCounter(body);
        if (counter !== null) return counter;
      } finally {
        await res.dispose();
      }
    }
    return null;
  };

  try {
    const probeRes = await page.context().request.get(
      this.viewerUrl(DIAGNOSTICS_ENDPOINTS.subsystems),
      {headers: {Accept: "application/json"}},
    );
    const probeStatus = probeRes.status();
    const probeHeaders = probeRes.headers();
    const probeJson: unknown = probeStatus === 200 ? await probeRes.json().catch(() => null) : null;
    await probeRes.dispose();

    const requireV41 = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 0);
    if (probeStatus === 404) {
      if (this.config.subsystemDiagnosticsWorkflow === "auto" && !requireV41) {
        this.skip(
          capabilityMeta,
          `${DIAGNOSTICS_ENDPOINTS.subsystems} returned HTTP 404 on pre-4.1.0 build (${this.config.storageExpectedRelease}); auto-skipping`,
        );
      } else {
        this.reporter.outcome(
          capabilityMeta.scenario,
          capabilityMeta.category,
          capabilityMeta.action,
          capabilityMeta.target,
          capabilityMeta.expected,
          `HTTP 404 (workflow=${this.config.subsystemDiagnosticsWorkflow}, expectedRelease=${this.config.storageExpectedRelease})`,
          "incorrect",
          0,
        );
      }
      return;
    }

    let resolvedLaneUid = this.config.testLaneLabel;
    if (probeJson && typeof probeJson === "object" && !Array.isArray(probeJson)) {
      const fleetRows = (probeJson as {fleetMatrix?: {rows?: Array<{targetUid?: string; label?: string}>}})
        .fleetMatrix?.rows;
      const matchedRow = Array.isArray(fleetRows)
        ? fleetRows.find((r) => String(r.label ?? "").toLowerCase() === this.config.testLaneLabel.toLowerCase())
        : undefined;
      if (matchedRow?.targetUid) resolvedLaneUid = matchedRow.targetUid;
    }

    // 1. Core REST API contracts, backfill status contract, & registered modular advisors
    let hostTrendsPayload: unknown = null;
    let laneTrendsHasSeasonalAnalysis = false;
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "api-contract",
      action: "validate v4.1.0+ diagnostics REST contracts, seasonal/YoY rule & trends contract, historical backfill status, and all 6 modular advisors",
      target: "/sensorhub/oscar/diagnostics/{subsystems,national-summary,advisors,rules,host/trends,lanes/*/trends}",
      expected: "all endpoints return HTTP 200, Cache-Control: no-store, schemaVersion: 1, valid backfill status & contracts, all 6 modular advisors, and (when present on v4.1.3+) valid seasonal-and-yoy rule parameters and seasonalAnalysis payload",
    }, async () => {
      const subsCheck = validateSubsystemsPayload(probeJson);
      const subsNoStore = hasNoStoreCacheControl(probeHeaders);
      const initialBackfill = extractBackfillStatus(probeJson);
      const backfillSummary = initialBackfill
        ? `${initialBackfill.state}(${initialBackfill.monthsCompleted}/${initialBackfill.monthsTotal},${initialBackfill.percentComplete}%)`
        : "missing";

      const fetchJson = async (path: string) => {
        const res = await page.context().request.get(this.viewerUrl(path), {
          headers: {Accept: "application/json"},
        });
        const status = res.status();
        const headers = res.headers();
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore: hasNoStoreCacheControl(headers), body};
      };

      const [national, advisors, rules, hostTrends, laneTrends] = await Promise.all([
        fetchJson(DIAGNOSTICS_ENDPOINTS.nationalSummary),
        fetchJson(DIAGNOSTICS_ENDPOINTS.advisors),
        fetchJson(DIAGNOSTICS_ENDPOINTS.rules),
        fetchJson(`${DIAGNOSTICS_ENDPOINTS.hostTrends}?days=30`),
        fetchJson(`${DIAGNOSTICS_ENDPOINTS.laneTrends(resolvedLaneUid)}?days=30`),
      ]);
      hostTrendsPayload = hostTrends.body;

      const nationalCheck = validateNationalSummaryPayload(national.body);
      const advisorsCheck = validateAdvisorsPayload(advisors.body);
      const rulesCheck = validateAssessmentRulesPayload(rules.body);
      const seasonalRuleCheck = validateSeasonalRuleInCatalog(rules.body);
      const hostCheck = validateHostTrendsPayload(hostTrends.body);
      const laneCheck = validateLaneTrendsPayload(laneTrends.body, resolvedLaneUid);

      const rawSeasonalAnalysis =
        laneTrends.body && typeof laneTrends.body === "object" && !Array.isArray(laneTrends.body)
          ? (laneTrends.body as {seasonalAnalysis?: unknown}).seasonalAnalysis
          : undefined;
      laneTrendsHasSeasonalAnalysis = rawSeasonalAnalysis !== undefined && rawSeasonalAnalysis !== null;
      const seasonalCheck = laneTrendsHasSeasonalAnalysis
        ? validateSeasonalAnalysisPayload(rawSeasonalAnalysis)
        : null;
      let seasonalDepthOk = true;
      let seasonalDepthNote = "";
      if (seasonalCheck && seasonalCheck.valid && seasonalCheck.monthsAvailable >= 12) {
        if (seasonalCheck.monthlySeriesLength < 12) {
          seasonalDepthOk = false;
          seasonalDepthNote = `monthlySeries=${seasonalCheck.monthlySeriesLength}<12`;
        } else if (seasonalCheck.yoyMonthComparisonsLength < 1) {
          seasonalDepthOk = false;
          seasonalDepthNote = `yoyMonthComparisons=${seasonalCheck.yoyMonthComparisonsLength}<1`;
        }
      }

      const passed = probeStatus === 200 && subsNoStore && subsCheck.valid &&
        national.status === 200 && national.noStore && nationalCheck.valid &&
        advisors.status === 200 && advisors.noStore && advisorsCheck.valid &&
        rules.status === 200 && rules.noStore && rulesCheck.valid && seasonalRuleCheck.valid &&
        hostTrends.status === 200 && hostTrends.noStore && hostCheck.valid &&
        laneTrends.status === 200 && laneTrends.noStore && laneCheck.valid &&
        (seasonalCheck ? seasonalCheck.valid && seasonalDepthOk : true);

      return {
        passed,
        observed: [
          `subsystems=${probeStatus}/noStore=${subsNoStore}/valid=${subsCheck.valid}${subsCheck.reason ? `(${subsCheck.reason})` : ""}/backfill=${backfillSummary}`,
          `national=${national.status}/noStore=${national.noStore}/valid=${nationalCheck.valid}${nationalCheck.reason ? `(${nationalCheck.reason})` : ""}`,
          `advisors=${advisors.status}/noStore=${advisors.noStore}/valid=${advisorsCheck.valid}/ids=[${advisorsCheck.advisorIds.join(",")}]${advisorsCheck.missingRequired.length ? `/missing=[${advisorsCheck.missingRequired.join(",")}]` : ""}`,
          `rules=${rules.status}/noStore=${rules.noStore}/valid=${rulesCheck.valid}/builtIn=${rulesCheck.builtInCount}/plugin=${rulesCheck.pluginCount}${rulesCheck.reason ? `(${rulesCheck.reason})` : ""}`,
          `seasonalRule=${seasonalRuleCheck.present ? `present/valid=${seasonalRuleCheck.valid}/params=${seasonalRuleCheck.declaredParameters.length}${seasonalRuleCheck.reason ? `(${seasonalRuleCheck.reason})` : ""}` : "absent(pre-4.1.3)"}`,
          `hostTrends=${hostTrends.status}/noStore=${hostTrends.noStore}/valid=${hostCheck.valid}${hostCheck.reason ? `(${hostCheck.reason})` : ""}`,
          `laneTrends(${resolvedLaneUid})=${laneTrends.status}/noStore=${laneTrends.noStore}/valid=${laneCheck.valid}${laneCheck.reason ? `(${laneCheck.reason})` : ""}`,
          `seasonalAnalysis=${seasonalCheck ? `valid=${seasonalCheck.valid}/months=${seasonalCheck.monthsAvailable}/series=${seasonalCheck.monthlySeriesLength}/yoy=${seasonalCheck.yoyMonthComparisonsLength}/depthOk=${seasonalDepthOk}${seasonalCheck.reason ? `(${seasonalCheck.reason})` : seasonalDepthNote ? `(${seasonalDepthNote})` : ""}` : "absent(pre-4.1.3)"}`,
        ].join("; "),
      };
    });

    // 2. RBAC on write, export, and historical backfill control endpoints
    let adversarialSentinels: string[] = [];
    let adminPreviewPayload: unknown = null;
    let adminPreviewNoStore = false;
    let viewerHandoffRbacExecuted = false;
    let viewerPostHandoffImportStatus: number | undefined;
    const requireOperatorAssessment = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 2, 0);
    const requireV420 = isV420Release(this.config.storageExpectedRelease);
    const operatorAssessmentCsrfHeaders = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Requested-With": OPERATOR_ASSESSMENT_CSRF_HEADER,
    };
    let viewerOperatorAssessmentRbacExecuted = false;
    let viewerGetOperatorAssessmentStatus: number | undefined;
    let viewerPostOperatorAssessmentBackfillStatus: number | undefined;
    let operatorOperatorAssessmentRbacExecuted = false;
    let operatorGetOperatorAssessmentStatus: number | undefined;
    let operatorPostOperatorAssessmentBackfillStatus: number | undefined;
    let viewerV420RbacExecuted = false;
    let viewerPostFleetBenchmarkStatus: number | undefined;
    let viewerGetHostAdminStatus: number | undefined;
    let viewerPostHostAdminActionStatus: number | undefined;
    let operatorV420RbacExecuted = false;
    let operatorPostFleetBenchmarkStatus: number | undefined;
    let operatorGetHostAdminStatus: number | undefined;
    let operatorPostHostAdminActionStatus: number | undefined;

    await this.check({
      scenario: "subsystem-diagnostics",
      category: "security",
      action: "enforce RBAC on subsystem diagnostics write, bulk acknowledge, fleet export, and historical backfill control endpoints",
      target: "POST /service-annotations, POST /subsystems/acknowledge-batch, POST /fleet-export/preview, and POST /backfill",
      expected: "unauthenticated and viewer requests are rejected (401/403), operator may post annotations and acknowledge-batch (200 + no-store) but receives 403 on export and backfill control, and admin succeeds with HTTP 200 + Cache-Control: no-store",
    }, async () => {
      const exportReqBody = {
        windowDays: 90,
        pseudonymMode: "EPHEMERAL_PER_EXPORT",
        climateTags: ["HUMID_COASTAL"],
        dailyThroughputTier: "1K_TO_5K",
      };
      const batchRbacBody = {
        indicatorIds: ["reg-nonexistent-bulk-rbac-id"],
        action: "DEFER_FOR_MAINTENANCE",
      };
      const {payload: canaryAnnotation, sentinels} = buildAdversarialPrivacyAnnotation(
        resolvedLaneUid,
        this.config.testLaneLabel,
        this.reporter.runId,
      );
      adversarialSentinels = [...sentinels, this.config.targetHost];

      const [unauthGet, unauthAnn, unauthExport, unauthBackfill, unauthBatch] = await Promise.all([
        this.browser.unauthenticatedOscarGet(DIAGNOSTICS_ENDPOINTS.subsystems),
        this.browser.unauthenticatedOscarPost(DIAGNOSTICS_ENDPOINTS.serviceAnnotations, canaryAnnotation),
        this.browser.unauthenticatedOscarPost(DIAGNOSTICS_ENDPOINTS.fleetExportPreview, exportReqBody),
        this.browser.unauthenticatedOscarPost(DIAGNOSTICS_ENDPOINTS.backfill, {action: "pause"}),
        this.browser.unauthenticatedOscarPost(DIAGNOSTICS_ENDPOINTS.acknowledgeBatch, batchRbacBody),
      ]);

      const shortId = randomUUID().slice(0, 8);
      const ephemeralViewer = `regdiagv${shortId}`;
      const ephemeralOperator = `regdiago${shortId}`;
      const ephemeralPassword = `RegDiag!${randomUUID().replaceAll("-", "").slice(0, 14)}9A`;
      let viewerCreated = false;
      let operatorCreated = false;
      let viewerGetSubsystemsStatus: number | undefined;
      let viewerPostAnnotationStatus: number | undefined;
      let viewerPostFleetExportStatus: number | undefined;
      let viewerPostBackfillStatus: number | undefined;
      let viewerPostAcknowledgeBatchStatus: number | undefined;
      let operatorPostAnnotationStatus: number | undefined;
      let operatorPostFleetExportStatus: number | undefined;
      let operatorPostBackfillStatus: number | undefined;
      let operatorPostAcknowledgeBatchStatus: number | undefined;
      let operatorBatchNoStore = true;

      const createEphemeralUser = async (username: string, role: "viewer" | "operator"): Promise<boolean> => {
        const res = await page.context().request.post(
          this.viewerUrl("/sensorhub/session/admin/users"),
          {
            headers: csrfHeaders,
            data: {
              username,
              displayName: `Regression Diagnostics ${role}`,
              role,
              allowedViews: [],
              password: ephemeralPassword,
              mustChangePassword: false,
            },
          },
        ).catch(() => null);
        if (!res) return false;
        const ok = res.status() === 200 || res.status() === 201;
        await res.dispose();
        return ok;
      };

      const deleteEphemeralUser = async (username: string): Promise<void> => {
        await page.context().request.delete(
          this.viewerUrl(`/sensorhub/session/admin/users/${encodeURIComponent(username)}`),
          {headers: csrfHeaders, data: {}},
        ).then((r) => r.dispose()).catch(() => undefined);
      };

      try {
        viewerCreated = await createEphemeralUser(ephemeralViewer, "viewer");
        if (viewerCreated) {
          await this.browser.withAuthenticatedUserContext(ephemeralViewer, ephemeralPassword, async (ctx) => {
            const gRes = await ctx.request.get(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.subsystems), {
              headers: {Accept: "application/json"},
            });
            viewerGetSubsystemsStatus = gRes.status();
            await gRes.dispose();

            const aRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.serviceAnnotations), {
              headers: csrfHeaders,
              data: canaryAnnotation,
            });
            viewerPostAnnotationStatus = aRes.status();
            await aRes.dispose();

            const eRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.fleetExportPreview), {
              headers: csrfHeaders,
              data: exportReqBody,
            });
            viewerPostFleetExportStatus = eRes.status();
            await eRes.dispose();

            const bRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.backfill), {
              headers: csrfHeaders,
              data: {action: "pause"},
            });
            viewerPostBackfillStatus = bRes.status();
            await bRes.dispose();

            const batchRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.acknowledgeBatch), {
              headers: csrfHeaders,
              data: batchRbacBody,
            });
            viewerPostAcknowledgeBatchStatus = batchRes.status();
            await batchRes.dispose();

            const handoffImportRes = await ctx.request.post(
              this.viewerUrl(DIAGNOSTICS_ENDPOINTS.handoffImportReceipt),
              {
                headers: csrfHeaders,
                data: {
                  dryRun: true,
                  receipt: buildNonDestructiveCanaryServiceReceipt({
                    receiptId: `reg-rbac-${shortId}`,
                    targetUid: resolvedLaneUid,
                    targetLabel: this.config.testLaneLabel,
                  }),
                },
              },
            );
            viewerPostHandoffImportStatus = handoffImportRes.status();
            viewerHandoffRbacExecuted = true;
            await handoffImportRes.dispose();

            if (requireOperatorAssessment) {
              const oaGetRes = await ctx.request.get(
                this.viewerUrl(OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment),
                {headers: {Accept: "application/json"}},
              );
              viewerGetOperatorAssessmentStatus = oaGetRes.status();
              await oaGetRes.dispose();

              const oaBackfillRes = await ctx.request.post(
                this.viewerUrl(OPERATOR_ASSESSMENT_ENDPOINTS.backfill),
                {headers: operatorAssessmentCsrfHeaders, data: {}},
              );
              viewerPostOperatorAssessmentBackfillStatus = oaBackfillRes.status();
              await oaBackfillRes.dispose();
              viewerOperatorAssessmentRbacExecuted = true;
            }

            if (requireV420) {
              const fbRes = await ctx.request.post(
                this.viewerUrl(V420_ENDPOINTS.fleetBenchmarkAggregate),
                {headers: csrfHeaders, data: {exports: []}},
              );
              viewerPostFleetBenchmarkStatus = fbRes.status();
              await fbRes.dispose();

              const haStatusRes = await ctx.request.get(
                this.viewerUrl(V420_ENDPOINTS.hostAdminStatus),
                {headers: {Accept: "application/json"}},
              );
              viewerGetHostAdminStatus = haStatusRes.status();
              await haStatusRes.dispose();

              const haActionRes = await ctx.request.post(
                this.viewerUrl(V420_ENDPOINTS.hostAdminAction),
                {headers: csrfHeaders, data: {action: "ups-status", params: {}}},
              );
              viewerPostHostAdminActionStatus = haActionRes.status();
              await haActionRes.dispose();
              viewerV420RbacExecuted = true;
            }
          });
        }

        operatorCreated = await createEphemeralUser(ephemeralOperator, "operator");
        if (operatorCreated) {
          await this.browser.withAuthenticatedUserContext(ephemeralOperator, ephemeralPassword, async (ctx) => {
            const opAnnotation = {
              ...canaryAnnotation,
              summary: `[REGRESSION-RBAC-CHECK ${shortId}] Operator annotation check`,
            };
            const aRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.serviceAnnotations), {
              headers: csrfHeaders,
              data: opAnnotation,
            });
            operatorPostAnnotationStatus = aRes.status();
            if (aRes.ok()) {
              const body = (await aRes.json().catch(() => null)) as {
                annotationId?: string;
                serviceAnnotation?: {annotationId?: string};
              } | null;
              const id = body?.annotationId ?? body?.serviceAnnotation?.annotationId;
              if (id) createdAnnotationIds.push(id);
            }
            await aRes.dispose();

            const eRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.fleetExportPreview), {
              headers: csrfHeaders,
              data: exportReqBody,
            });
            operatorPostFleetExportStatus = eRes.status();
            await eRes.dispose();

            const bRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.backfill), {
              headers: csrfHeaders,
              data: {action: "pause"},
            });
            operatorPostBackfillStatus = bRes.status();
            await bRes.dispose();

            const batchRes = await ctx.request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.acknowledgeBatch), {
              headers: csrfHeaders,
              data: batchRbacBody,
            });
            operatorPostAcknowledgeBatchStatus = batchRes.status();
            operatorBatchNoStore = hasNoStoreCacheControl(batchRes.headers());
            await batchRes.dispose();

            if (requireOperatorAssessment) {
              const oaGetRes = await ctx.request.get(
                this.viewerUrl(OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment),
                {headers: {Accept: "application/json"}},
              );
              operatorGetOperatorAssessmentStatus = oaGetRes.status();
              await oaGetRes.dispose();

              const oaBackfillRes = await ctx.request.post(
                this.viewerUrl(OPERATOR_ASSESSMENT_ENDPOINTS.backfill),
                {headers: operatorAssessmentCsrfHeaders, data: {}},
              );
              operatorPostOperatorAssessmentBackfillStatus = oaBackfillRes.status();
              await oaBackfillRes.dispose();
              operatorOperatorAssessmentRbacExecuted = true;
            }

            if (requireV420) {
              const fbRes = await ctx.request.post(
                this.viewerUrl(V420_ENDPOINTS.fleetBenchmarkAggregate),
                {headers: csrfHeaders, data: {exports: []}},
              );
              operatorPostFleetBenchmarkStatus = fbRes.status();
              await fbRes.dispose();

              const haStatusRes = await ctx.request.get(
                this.viewerUrl(V420_ENDPOINTS.hostAdminStatus),
                {headers: {Accept: "application/json"}},
              );
              operatorGetHostAdminStatus = haStatusRes.status();
              await haStatusRes.dispose();

              const haActionRes = await ctx.request.post(
                this.viewerUrl(V420_ENDPOINTS.hostAdminAction),
                {headers: csrfHeaders, data: {action: "ups-status", params: {}}},
              );
              operatorPostHostAdminActionStatus = haActionRes.status();
              await haActionRes.dispose();
              operatorV420RbacExecuted = true;
            }
          });
        }
      } finally {
        if (viewerCreated) await deleteEphemeralUser(ephemeralViewer);
        if (operatorCreated) await deleteEphemeralUser(ephemeralOperator);
      }

      // Admin writes the adversarial canary service annotation, exercises acknowledge-batch,
      // previews fleet export, and exercises safe non-destructive historical backfill control actions
      const adminAnnRes = await page.context().request.post(
        this.viewerUrl(DIAGNOSTICS_ENDPOINTS.serviceAnnotations),
        {headers: csrfHeaders, data: canaryAnnotation},
      );
      const adminPostAnnotationStatus = adminAnnRes.status();
      const adminAnnNoStore = hasNoStoreCacheControl(adminAnnRes.headers());
      if (adminAnnRes.ok()) {
        const body = (await adminAnnRes.json().catch(() => null)) as {
          annotationId?: string;
          serviceAnnotation?: {annotationId?: string};
        } | null;
        const id = body?.annotationId ?? body?.serviceAnnotation?.annotationId;
        if (id) createdAnnotationIds.push(id);
      }
      await adminAnnRes.dispose();

      const adminBatchRes = await page.context().request.post(
        this.viewerUrl(DIAGNOSTICS_ENDPOINTS.acknowledgeBatch),
        {headers: csrfHeaders, data: batchRbacBody},
      );
      const adminPostAcknowledgeBatchStatus = adminBatchRes.status();
      const adminBatchNoStore = hasNoStoreCacheControl(adminBatchRes.headers());
      await adminBatchRes.dispose();

      const adminExportRes = await page.context().request.post(
        this.viewerUrl(DIAGNOSTICS_ENDPOINTS.fleetExportPreview),
        {headers: csrfHeaders, data: exportReqBody},
      );
      const adminPostFleetExportStatus = adminExportRes.status();
      adminPreviewNoStore = hasNoStoreCacheControl(adminExportRes.headers());
      adminPreviewPayload = adminPostFleetExportStatus === 200
        ? await adminExportRes.json().catch(() => null)
        : null;
      await adminExportRes.dispose();

      const initialBackfill = extractBackfillStatus(probeJson);
      const safeActions = initialBackfill
        ? pickSafeBackfillControlSequence(initialBackfill.state)
        : [];
      let adminPostBackfillStatus: number | undefined;
      let adminBackfillNoStore = true;
      let adminBackfillValid = true;
      const adminBackfillLog: string[] = [];

      for (const action of safeActions) {
        const bRes = await page.context().request.post(
          this.viewerUrl(DIAGNOSTICS_ENDPOINTS.backfill),
          {headers: csrfHeaders, data: {action}},
        );
        const status = bRes.status();
        const noStore = hasNoStoreCacheControl(bRes.headers());
        const body: unknown = status === 200 ? await bRes.json().catch(() => null) : null;
        await bRes.dispose();
        adminPostBackfillStatus = status;
        adminBackfillNoStore = adminBackfillNoStore && noStore;
        const check = status === 200 ? validateBackfillStatus(body) : {valid: false, reason: `HTTP ${status}`};
        adminBackfillValid = adminBackfillValid && check.valid;
        const nextState = extractBackfillStatus(body)?.state ?? "invalid";
        adminBackfillLog.push(`${action}->${status}/${nextState}`);
        if (status !== 200) break;
      }

      const rbac = assessSubsystemDiagnosticsRbac({
        unauthGetSubsystemsStatus: unauthGet.status,
        unauthPostAnnotationStatus: unauthAnn.status,
        unauthPostFleetExportStatus: unauthExport.status,
        unauthPostBackfillStatus: unauthBackfill.status,
        unauthPostAcknowledgeBatchStatus: unauthBatch.status,
        adminPostAnnotationStatus,
        adminPostFleetExportStatus,
        adminPostAcknowledgeBatchStatus,
        ...(adminPostBackfillStatus !== undefined ? {adminPostBackfillStatus} : {}),
        viewerChecksExecuted: viewerCreated,
        ...(viewerGetSubsystemsStatus !== undefined ? {viewerGetSubsystemsStatus} : {}),
        ...(viewerPostAnnotationStatus !== undefined ? {viewerPostAnnotationStatus} : {}),
        ...(viewerPostFleetExportStatus !== undefined ? {viewerPostFleetExportStatus} : {}),
        ...(viewerPostBackfillStatus !== undefined ? {viewerPostBackfillStatus} : {}),
        ...(viewerPostAcknowledgeBatchStatus !== undefined ? {viewerPostAcknowledgeBatchStatus} : {}),
        operatorChecksExecuted: operatorCreated,
        ...(operatorPostAnnotationStatus !== undefined ? {operatorPostAnnotationStatus} : {}),
        ...(operatorPostFleetExportStatus !== undefined ? {operatorPostFleetExportStatus} : {}),
        ...(operatorPostBackfillStatus !== undefined ? {operatorPostBackfillStatus} : {}),
        ...(operatorPostAcknowledgeBatchStatus !== undefined ? {operatorPostAcknowledgeBatchStatus} : {}),
      });

      return {
        passed: rbac.passed &&
          adminAnnNoStore &&
          adminBatchNoStore &&
          (!operatorCreated || operatorBatchNoStore) &&
          adminPreviewNoStore &&
          adminBackfillNoStore &&
          adminBackfillValid,
        observed: `${rbac.summary}; adminAnnNoStore=${adminAnnNoStore}; adminBatchNoStore=${adminBatchNoStore}; ` +
          `operatorBatchNoStore=${operatorCreated ? String(operatorBatchNoStore) : "skipped"}; adminPreviewNoStore=${adminPreviewNoStore}; ` +
          `backfillActions=[${adminBackfillLog.join(",") || "disabled"}]; backfillNoStore=${adminBackfillNoStore}; backfillValid=${adminBackfillValid}`,
      };
    });

    // 3. Adversarial Voluntary Fleet Reliability Export Privacy Checklist
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "privacy",
      action: "verify Voluntary Fleet Reliability Export privacy checklist and adversarial redaction",
      target: DIAGNOSTICS_ENDPOINTS.fleetExportPreview,
      expected: "privacyChecklist passes with 0 site names, 0 IPs/hostnames, 0 GPS, 0 vehicle/media IDs, 0 operator free text, and zero leakage of injected canary annotation sentinels",
    }, async () => {
      const privacy = validateFleetExportPreviewPayload(adminPreviewPayload, adversarialSentinels);
      return {
        passed: privacy.passed && adminPreviewNoStore,
        observed: `${privacy.checklistSummary}; noStore=${adminPreviewNoStore}; violations=${privacy.violations.join(" | ") || "none"}`,
      };
    });

    // 4. Fresh-storage Dashboard `/` collapsed-by-default exception strip + 1-click expand/restore
    //    + deep-link to `/health?tab=issues` AND capture network/DuckDB metrics across `/` and all 4 `/health` tabs
    const observedInteractiveRequests: InteractiveUiRequestRecord[] = [];
    const duckDbCounterBefore = await probeDuckDbCounter();
    const beforeUiLoadIso = new Date().toISOString();

    await this.check({
      scenario: "subsystem-diagnostics",
      category: "viewer",
      action: "verify Dashboard collapsed-by-default Lane Status exception strip, alarm title, 1-click expand/restore, and /health?tab=issues deep-link",
      target: "/",
      expected: "with fresh browser storage, collapsed-lane-exception-strip renders by default so Active Alarm Table (dashboard-alarm-table-title) is above the fold, collapsed-lane-expand-btn reveals Lane Status cards, collapsing restores cleanly, and exception strip links to /health?tab=issues",
    }, async () => {
      return this.browser.withAuthenticatedUserContext(
        this.config.oscarUsername,
        this.config.oscarPassword,
        async (freshCtx) => {
          const freshPage = await freshCtx.newPage();
          const recordRequest = (req: Request) => {
            observedInteractiveRequests.push({method: req.method(), url: req.url()});
          };
          freshPage.on("request", recordRequest);
          try {
            await freshPage.goto(this.viewerUrl("/"), {waitUntil: "domcontentloaded"});
            const strip = freshPage.getByTestId("collapsed-lane-exception-strip");
            const expandBtn = freshPage.getByTestId("collapsed-lane-expand-btn");
            const eventWidget = freshPage.getByTestId("dashboard-widget-eventTable");
            const alarmTableTitle = freshPage.getByTestId("dashboard-alarm-table-title");
            const cards = freshPage.locator('[data-testid^="lane-health-card-"]');

            const stripVisibleByDefault = await strip.waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
              .then(() => true)
              .catch(() => false);
            const cardsCollapsedInitially = (await cards.count()) === 0;
            await eventWidget.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}).catch(() => undefined);
            const alarmTableTitleVisible = await alarmTableTitle.waitFor({state: "visible", timeout: 10_000})
              .then(() => true)
              .catch(() => false);
            const eventBox = await eventWidget.boundingBox().catch(() => null);
            const viewportHeight = freshPage.viewportSize()?.height ?? 1000;
            const alarmTableAboveFold = Boolean(eventBox && eventBox.y < viewportHeight);

            let expandedCardsCount = 0;
            if (stripVisibleByDefault && await expandBtn.isVisible().catch(() => false)) {
              await expandBtn.click();
              await cards.first().waitFor({state: "visible", timeout: this.config.uiTimeoutMs}).catch(() => undefined);
              expandedCardsCount = await cards.count();
            }

            // Collapse/restore cleanly
            let restoredCollapsed = false;
            const toggleLaneBtn = freshPage.getByTestId("dashboard-widget-toggle-laneStatus");
            const resetBtn = freshPage.getByTestId("dashboard-widget-reset");
            if (await toggleLaneBtn.isVisible().catch(() => false)) {
              await toggleLaneBtn.click();
            } else if (await resetBtn.isVisible().catch(() => false)) {
              await resetBtn.click();
            }
            restoredCollapsed = await poll(
              async () => (await strip.isVisible().catch(() => false)) && (await cards.count()) === 0,
              Boolean,
              {timeoutMs: 10_000, intervalMs: 150, description: "collapsed-lane-exception-strip to restore"},
            ).catch(() => false);

            // Verify exception strip deep-link to `/health?tab=issues`, non-lane drilldown contract,
            // maintenance popover routing (never /lane-view for non-lane targets), and formatted timestamps
            const nonLaneContract = validateNonLaneDrilldownContract(probeJson);
            let deepLinkOk = true;
            let deepLinkDetail = "skipped(not-collapsed)";
            let popoverRoutingOk = true;
            let popoverRoutingDetail = "skipped(no-issue-pill)";
            if (restoredCollapsed) {
              const issuePillIds = [
                "exception-pill-maintenance",
                "exception-pill-cameras",
                "exception-pill-rpms",
                "exception-pill-tampers",
              ] as const;
              await poll(
                async () => {
                  if (await strip.getByTestId("exception-pill-nominal").isVisible().catch(() => false)) {
                    return true;
                  }
                  for (const pillId of issuePillIds) {
                    if (await strip.getByTestId(pillId).isVisible().catch(() => false)) {
                      return true;
                    }
                  }
                  return false;
                },
                Boolean,
                {timeoutMs: 8_000, intervalMs: 150, description: "collapsed-lane-exception-strip summary pills to hydrate"},
              ).catch(() => false);

              const directHealthLink = strip.locator('a[href*="/health"]').first();
              const hasDirectLink = (await directHealthLink.count()) > 0 &&
                (await directHealthLink.isVisible().catch(() => false));
              const directHref = hasDirectLink ? await directHealthLink.getAttribute("href").catch(() => null) : null;
              const directHrefOk = !hasDirectLink || isHealthIssuesDeepLink(directHref);

              let visibleIssuePill: Locator | null = null;
              for (const pillId of issuePillIds) {
                const candidate = strip.getByTestId(pillId);
                if (await candidate.isVisible().catch(() => false)) {
                  visibleIssuePill = candidate;
                  break;
                }
              }

              let popoverHref: string | null = null;
              let popoverHrefOk = true;
              let linkToClick: Locator | null = hasDirectLink ? directHealthLink : null;

              if (visibleIssuePill) {
                await visibleIssuePill.click();
                const popover = freshPage.getByTestId("collapsed-lane-exception-popover");
                const popoverLink = freshPage.getByTestId("exception-popover-health-link");
                const popoverLinkVisible = await popoverLink.waitFor({state: "visible", timeout: 5_000})
                  .then(() => true)
                  .catch(() => false);
                popoverHref = popoverLinkVisible
                  ? await popoverLink.getAttribute("href").catch(() => null)
                  : null;
                popoverHrefOk = popoverLinkVisible && isHealthIssuesDeepLink(popoverHref);
                if (popoverLinkVisible) {
                  const dialogCandidate = popover.locator('[role="dialog"]').first();
                  const popoverRoot = (await dialogCandidate.count()) > 0 ? dialogCandidate : popover;
                  const popoverText = await popoverRoot.innerText().catch(() => "");
                  const listItems = popoverRoot.locator("li");
                  const liCount = await listItems.count();
                  const popoverItems: MaintenancePopoverItem[] = [];
                  for (let i = 0; i < liCount; i++) {
                    const li = listItems.nth(i);
                    const primarySpan = li.locator(".MuiListItemText-primary span").first();
                    const labelText = (await primarySpan.count()) > 0
                      ? await primarySpan.innerText().catch(() => "")
                      : await li.innerText().catch(() => "");
                    const itemLink = li.locator('a[data-testid^="exception-popover-"]').first();
                    const hasItemLink = (await itemLink.count()) > 0;
                    const href = hasItemLink ? await itemLink.getAttribute("href").catch(() => null) : null;
                    const testId = hasItemLink ? await itemLink.getAttribute("data-testid").catch(() => null) : null;
                    popoverItems.push({labelText, href, testId});
                  }
                  const popoverAssessment = assessMaintenancePopoverRouting({
                    popoverText,
                    items: popoverItems,
                    nonLaneLabels: nonLaneContract.nonLaneLabels,
                  });
                  popoverRoutingOk = popoverAssessment.passed;
                  popoverRoutingDetail = popoverAssessment.summary;
                  linkToClick = popoverLink;
                } else {
                  popoverRoutingOk = false;
                  popoverRoutingDetail = "popover-not-visible";
                }
              }

              if (linkToClick && directHrefOk && popoverHrefOk) {
                await linkToClick.click();
                const navigatedToIssues = await freshPage.waitForURL(
                  (url) => normalizePathname(url.pathname) === "/health" && url.searchParams.get("tab") === "issues",
                  {timeout: this.config.uiTimeoutMs},
                ).then(() => true, () => false);
                const issuesTab = freshPage.getByTestId("health-tab-issues");
                const issuesTabVisible = navigatedToIssues && await issuesTab.waitFor({
                  state: "visible",
                  timeout: this.config.uiTimeoutMs,
                }).then(() => true, () => false);
                const issuesTabSelected = issuesTabVisible && await poll(
                  () => issuesTab.getAttribute("aria-selected", {timeout: 1_000}).catch(() => null),
                  (val) => val === "true",
                  {timeoutMs: 10_000, intervalMs: 150, description: "health-tab-issues selected via Dashboard deep-link"},
                ).then(() => true, () => false);
                deepLinkOk = navigatedToIssues && issuesTabSelected;
                deepLinkDetail = `href=${popoverHref ?? directHref ?? "none"},nav=${navigatedToIssues},tabSelected=${issuesTabSelected}`;
              } else if (!hasDirectLink && !visibleIssuePill) {
                deepLinkOk = true;
                deepLinkDetail = "nominal-no-issues";
              } else {
                deepLinkOk = false;
                deepLinkDetail = `invalid(directHref=${directHref ?? "none"},popoverHref=${popoverHref ?? "none"})`;
              }
            }

            const passed = stripVisibleByDefault &&
              cardsCollapsedInitially &&
              alarmTableTitleVisible &&
              alarmTableAboveFold &&
              expandedCardsCount > 0 &&
              restoredCollapsed &&
              deepLinkOk &&
              nonLaneContract.valid &&
              popoverRoutingOk;
            const evidence = passed ? "" : await this.screenshotOnFailure(freshPage, "subsystem-diagnostics-dashboard-strip");
            return {
              passed,
              observed: `stripDefault=${stripVisibleByDefault}; collapsedInitially=${cardsCollapsedInitially}; ` +
                `alarmTableTitle=${alarmTableTitleVisible}; ` +
                `alarmTableAboveFold=${alarmTableAboveFold}(y=${eventBox ? Math.round(eventBox.y) : "none"}); ` +
                `expandedCards=${expandedCardsCount}; restoredCollapsed=${restoredCollapsed}; deepLink=${deepLinkDetail}; ` +
                `nonLaneContract=${nonLaneContract.valid}(ind=${nonLaneContract.checkedIndicators},summary=${nonLaneContract.checkedSummaryItems}${nonLaneContract.violations.length ? `,violations=${nonLaneContract.violations.join(" | ")}` : ""}); ` +
                `popoverRouting=${popoverRoutingOk}(${popoverRoutingDetail})`,
              evidence,
            };
          } finally {
            freshPage.off("request", recordRequest);
            await freshPage.close().catch(() => undefined);
          }
        },
        {attachTelemetry: true},
      );
    });

    // 5. `/health` 4-Tab Progressive-Disclosure Console (?tab=live|issues|fleet|infrastructure),
    //    Diagnostics Console, Fleet Health Matrix, Assessment Rules, Backfill UI, & Export Preview Dialog
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "viewer",
      action: "verify /health 4-tab progressive-disclosure console (live, issues, fleet, infrastructure), FleetReliabilityExportDialog, rules panel, and backfill UI",
      target: "/health?tab=live|issues|fleet|infrastructure",
      expected: "Tab 1 (live) renders posture strip + lane table above the fold by default; Tab 2 (issues) renders diagnostics-console, domain tabs, and clean FleetReliabilityExportDialog; Tab 3 (fleet) renders fleet-health-matrix; Tab 4 (infrastructure) renders diagnostics-rules-panel and expected backfill UI; all 4 tabs sync ?tab= URL with 0 JS errors",
    }, async () => {
      const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
      const recordRequest = (req: Request) => {
        observedInteractiveRequests.push({method: req.method(), url: req.url()});
      };
      const isTabSelected = async (testId: string): Promise<boolean> => {
        const tab = page.getByTestId(testId);
        const visible = await tab.waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        if (!visible) return false;
        return poll(
          () => tab.getAttribute("aria-selected").catch(() => null),
          (val) => val === "true",
          {timeoutMs: 5_000, intervalMs: 100, description: `${testId} aria-selected=true`},
        ).then(() => true, () => false);
      };
      const waitForTabParam = async (expectedTab: HealthPageTab): Promise<boolean> =>
        page.waitForURL(
          (url) => normalizePathname(url.pathname) === "/health" && url.searchParams.get("tab") === expectedTab,
          {timeout: 10_000},
        ).then(() => true, () => false);

      page.on("request", recordRequest);
      // Clear any leftover requests (e.g. Dashboard map tiles) emitted while a prior scenario sat on '/'.
      airGapObservedUrls.length = 0;
      try {
        // Tab 1 (default): Live Lanes (`?tab=live`)
        await this.goto(page, "/health");
        const postureStripVisible = await page.getByTestId("health-posture-strip")
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        const pageTabsVisible = await page.getByTestId("health-page-tabs")
          .waitFor({state: "visible", timeout: 10_000})
          .then(() => true)
          .catch(() => false);
        const liveTabSelected = await isTabSelected("health-tab-live");
        const liveLaneRows = page.locator('tbody tr[data-testid^="health-lane-"]');
        const liveLanesVisible = await liveLaneRows.first()
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        const liveLaneCount = liveLanesVisible ? await liveLaneRows.count() : 0;
        const filterAllVisible = await page.getByTestId("health-filter-all")
          .waitFor({state: "visible", timeout: 10_000})
          .then(() => true)
          .catch(() => false);

        // Tab 2: Diagnostics & Issues (`?tab=issues`)
        const issuesTab = page.getByTestId("health-tab-issues");
        let issuesUrlSynced = false;
        let issuesTabSelected = false;
        if (await issuesTab.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false)) {
          await issuesTab.click();
          issuesUrlSynced = await waitForTabParam("issues");
          issuesTabSelected = await isTabSelected("health-tab-issues");
        }
        const consoleEl = page.getByTestId("diagnostics-console");
        const domainTabs = page.getByTestId("diagnostics-domain-tabs");
        const openExportBtn = page.getByTestId("diagnostics-open-fleet-export-btn");

        const consoleVisible = await consoleEl.waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        const domainTabsVisible = await domainTabs.waitFor({state: "visible", timeout: 10_000})
          .then(() => true)
          .catch(() => false);

        let exportDialogVisible = false;
        let checklistVisible = false;
        let previewJsonVisible = false;
        let previewJsonClean = false;

        if (await openExportBtn.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false)) {
          await openExportBtn.click();
          const dialog = page.getByTestId("fleet-reliability-export-dialog");
          exportDialogVisible = await dialog.waitFor({state: "visible", timeout: 10_000})
            .then(() => true)
            .catch(() => false);
          if (exportDialogVisible) {
            const checklistEl = dialog.getByTestId("fleet-export-privacy-checklist");
            const previewSummary = dialog.getByTestId("fleet-export-preview-summary");
            const previewEl = dialog.getByTestId("fleet-export-preview-json");
            checklistVisible = await checklistEl.waitFor({state: "visible", timeout: 15_000})
              .then(() => true)
              .catch(() => false);
            if (checklistVisible && !(await previewEl.isVisible().catch(() => false))) {
              await previewSummary.click().catch(() => undefined);
            }
            previewJsonVisible = await previewEl.waitFor({state: "visible", timeout: 15_000})
              .then(() => true)
              .catch(() => false);
            if (previewJsonVisible) {
              const previewText = (await previewEl.innerText().catch(() => "")).toLowerCase();
              previewJsonClean = previewText.includes("oscar_voluntary_fleet_reliability") &&
                !adversarialSentinels.some((s) => s.length >= 4 && previewText.includes(s.toLowerCase()));
            }
            await page.keyboard.press("Escape").catch(() => undefined);
            await dialog.waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
          }
        }

        // Tab 3: Fleet Health Matrix (`?tab=fleet`)
        const fleetTab = page.getByTestId("health-tab-fleet");
        let fleetUrlSynced = false;
        let fleetTabSelected = false;
        if (await fleetTab.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false)) {
          await fleetTab.click();
          fleetUrlSynced = await waitForTabParam("fleet");
          fleetTabSelected = await isTabSelected("health-tab-fleet");
        }
        const matrixVisible = await page.getByTestId("fleet-health-matrix")
          .waitFor({state: "visible", timeout: Math.max(10_000, this.config.uiTimeoutMs)})
          .then(() => true)
          .catch(() => false);

        // Tab 4: Infrastructure, Assessment Rules & Backfill UI (`?tab=infrastructure`)
        const infraTab = page.getByTestId("health-tab-infrastructure");
        let infraUrlSynced = false;
        let infraTabSelected = false;
        if (await infraTab.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false)) {
          await infraTab.click();
          infraUrlSynced = await waitForTabParam("infrastructure");
          infraTabSelected = await isTabSelected("health-tab-infrastructure");
        }
        const rulesPanelVisible = await page.getByTestId("diagnostics-rules-panel")
          .waitFor({state: "visible", timeout: Math.max(10_000, this.config.uiTimeoutMs)})
          .then(() => true)
          .catch(() => false);

        // Verify historical backfill progress banner (above tabs when RUNNING/PAUSED/FAILED)
        // or quiet completion footer (in Tab 4 when COMPLETED)
        const liveSubsRes = await page.context().request.get(
          this.viewerUrl(DIAGNOSTICS_ENDPOINTS.subsystems),
          {headers: {Accept: "application/json"}},
        ).catch(() => null);
        let liveBackfill = extractBackfillStatus(probeJson);
        if (liveSubsRes) {
          try {
            if (liveSubsRes.ok()) {
              const body: unknown = await liveSubsRes.json().catch(() => null);
              liveBackfill = extractBackfillStatus(body) ?? liveBackfill;
            }
          } finally {
            await liveSubsRes.dispose();
          }
        }
        const expectedBackfillTestId = expectedBackfillUiTestId(liveBackfill);
        let backfillUiOk = true;
        let backfillUiDetail = `state=${liveBackfill?.state ?? "none"}(expected=none)`;
        if (expectedBackfillTestId === "subsystem-health-backfill-banner") {
          const bannerVisible = await page.getByTestId("subsystem-health-backfill-banner")
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
          const completeVisible = bannerVisible
            ? false
            : await page.getByTestId("subsystem-health-backfill-complete")
              .waitFor({state: "visible", timeout: 8_000})
              .then(() => true)
              .catch(() => false);
          // Accept immediate transition from RUNNING -> COMPLETED during render without flaking
          backfillUiOk = bannerVisible || completeVisible;
          backfillUiDetail = `state=${liveBackfill?.state ?? "unknown"}(expected=${expectedBackfillTestId},banner=${bannerVisible},complete=${completeVisible})`;
        } else if (expectedBackfillTestId === "subsystem-health-backfill-complete") {
          const completeVisible = await page.getByTestId("subsystem-health-backfill-complete")
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
          backfillUiOk = completeVisible;
          backfillUiDetail = `state=${liveBackfill?.state ?? "unknown"}(expected=${expectedBackfillTestId},complete=${completeVisible})`;
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const zeroPageErrors = afterPageErrors === beforePageErrors;
        const passed = postureStripVisible &&
          pageTabsVisible &&
          liveTabSelected &&
          liveLanesVisible &&
          liveLaneCount > 0 &&
          filterAllVisible &&
          issuesUrlSynced &&
          issuesTabSelected &&
          consoleVisible &&
          domainTabsVisible &&
          exportDialogVisible &&
          checklistVisible &&
          previewJsonVisible &&
          previewJsonClean &&
          fleetUrlSynced &&
          fleetTabSelected &&
          matrixVisible &&
          infraUrlSynced &&
          infraTabSelected &&
          rulesPanelVisible &&
          backfillUiOk &&
          zeroPageErrors;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "subsystem-diagnostics-health-console");
        return {
          passed,
          observed: `postureStrip=${postureStripVisible}; pageTabs=${pageTabsVisible}; ` +
            `live(selected=${liveTabSelected},lanes=${liveLaneCount},filterAll=${filterAllVisible}); ` +
            `issues(url=${issuesUrlSynced},selected=${issuesTabSelected},console=${consoleVisible},domainTabs=${domainTabsVisible},` +
            `exportDialog=${exportDialogVisible},checklist=${checklistVisible},previewJson=${previewJsonVisible},previewClean=${previewJsonClean}); ` +
            `fleet(url=${fleetUrlSynced},selected=${fleetTabSelected},matrix=${matrixVisible}); ` +
            `infra(url=${infraUrlSynced},selected=${infraTabSelected},rules=${rulesPanelVisible},backfillUi=${backfillUiDetail}); ` +
            `newPageErrors=${afterPageErrors - beforePageErrors}`,
          evidence,
        };
      } finally {
        page.off("request", recordRequest);
      }
    });

    // 6. Zero interactive DuckDB opens across `/` and all 4 `/health` tabs
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "performance",
      action: "verify 0 interactive DuckDB session opens during / and all 4 /health tab loads",
      target: "/ and /health?tab=live|issues|fleet|infrastructure",
      expected: "loading Dashboard and all 4 Status of Health tabs opens 0 interactive DuckDB sessions",
    }, async () => {
      const duckDbCounterAfter = await probeDuckDbCounter();
      const backendLogs = await readBackendLogsSince(beforeUiLoadIso);
      const assessment = assessZeroInteractiveDuckDbOpens({
        requests: observedInteractiveRequests,
        expectedOrigin: this.config.oscarBaseUrl,
        counterBefore: duckDbCounterBefore,
        counterAfter: duckDbCounterAfter,
        logText: backendLogs,
      });
      return {
        passed: assessment.passed,
        observed: assessment.suspiciousRequests.length > 0
          ? `${assessment.observed}; suspicious=${assessment.suspiciousRequests.join(" | ")}`
          : assessment.observed,
      };
    });

    // 7. `/lane-view` Long-Term Health Section (+ v4.1.2 ISA-101 HMI refinements)
    const requireIsa101Hmi = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 2);
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "viewer",
      action: requireIsa101Hmi
        ? "verify /lane-view ISA-101 HMI layout (Events above Long-Term Health, Check Engine or collapsed-by-default toggle, 24h diurnal profile, Local/UTC toggle, and collapsed matrix details)"
        : "render /lane-view lane-long-term-health-section cleanly without JS errors",
      target: `/lane-view?name=${this.config.testLaneLabel}`,
      expected: requireIsa101Hmi
        ? "Lane Events/Faults table renders above lane-long-term-health-section; degraded lane shows lane-check-engine-banner above Events & auto-expands OR nominal lane starts collapsed (aria-expanded=false) and expands cleanly; diurnal profile (when rollup data exists) renders summary badge, 24h SVG chart, Local/UTC toggle, and closed-by-default <details> matrix with 0 new page errors"
        : "lane-long-term-health-section renders cleanly on /lane-view with 0 new page errors",
    }, async () => {
      const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
      await this.goto(page, `/lane-view?name=${encodeURIComponent(this.config.testLaneLabel)}`);
      const section = page.getByTestId("lane-long-term-health-section");
      let sectionVisible = await section.waitFor({state: "visible", timeout: 15_000})
        .then(() => true)
        .catch(() => false);
      if (!sectionVisible) {
        // Fallback: navigate from Dashboard card if direct query route requires hydrated lane context
        await this.openDashboard(page);
        await this.dashboardCard(page).getByRole("link").click();
        await page.waitForURL((url) => normalizePathname(url.pathname) === "/lane-view", {
          timeout: this.config.uiTimeoutMs,
        });
        sectionVisible = await section.waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
      }

      if (!requireIsa101Hmi) {
        let seasonalCardVisible = !laneTrendsHasSeasonalAnalysis;
        if (sectionVisible && laneTrendsHasSeasonalAnalysis) {
          const toggleBtn = page.getByTestId("lane-long-term-health-toggle");
          if (await toggleBtn.isVisible().catch(() => false)) {
            const expandedAttr = await toggleBtn.getAttribute("aria-expanded").catch(() => null);
            if (expandedAttr === "false") {
              await toggleBtn.click();
              await poll(
                () => toggleBtn.getAttribute("aria-expanded").catch(() => null),
                (val) => val === "true",
                {timeoutMs: 5_000, intervalMs: 100, description: "lane-long-term-health-toggle aria-expanded=true"},
              ).catch(() => null);
            }
          }
          seasonalCardVisible = await page.getByTestId("seasonal-yoy-analysis-card")
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
        }
        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const zeroPageErrors = afterPageErrors === beforePageErrors;
        const passed = sectionVisible && seasonalCardVisible && zeroPageErrors;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "subsystem-diagnostics-lane-view");
        return {
          passed,
          observed: `url=${page.url()}; laneLongTermHealthSection=${sectionVisible}; ` +
            `seasonalCard=${laneTrendsHasSeasonalAnalysis ? String(seasonalCardVisible) : "n/a"}; ` +
            `newPageErrors=${afterPageErrors - beforePageErrors}`,
          evidence,
        };
      }

      const toggle = page.getByTestId("lane-long-term-health-toggle");
      const toggleVisible = sectionVisible
        ? await toggle.waitFor({state: "visible", timeout: 5_000}).then(() => true).catch(() => false)
        : false;
      if (sectionVisible) {
        await page.locator('button[value="occupancy"], .MuiDataGrid-root:visible')
          .first()
          .waitFor({state: "visible", timeout: 5_000})
          .catch(() => undefined);
        // Allow post-trends useEffect commits (auto-expand + Check Engine banner propagation) to flush
        await page.evaluate(
          () => new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150)));
          }),
        ).catch(() => undefined);
      }

      // Capture vertical layout coordinates atomically before any toggle interaction scrolls the page.
      // Never declare named functions inside page.evaluate — tsx/esbuild keepNames injects `__name(...)`.
      const layout = await page.evaluate(() => {
        const healthEl = document.querySelector('[data-testid="lane-long-term-health-section"]');
        const bannerEl = document.querySelector('[data-testid="lane-check-engine-banner"]');
        const occBtn = document.querySelector('button[value="occupancy"]');
        let eventsEl: Element | null = occBtn?.closest(".MuiPaper-root") ?? occBtn ?? null;
        if (!eventsEl) {
          for (const candidate of Array.from(document.querySelectorAll(".MuiDataGrid-root"))) {
            const r = candidate.getBoundingClientRect();
            const s = window.getComputedStyle(candidate);
            if (r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden") {
              eventsEl = candidate;
              break;
            }
          }
        }
        let eventsTop: number | null = null;
        if (eventsEl) {
          const r = eventsEl.getBoundingClientRect();
          const s = window.getComputedStyle(eventsEl);
          if (r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden") {
            eventsTop = r.top;
          }
        }
        let healthSectionTop: number | null = null;
        if (healthEl) {
          const r = healthEl.getBoundingClientRect();
          const s = window.getComputedStyle(healthEl);
          if (r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden") {
            healthSectionTop = r.top;
          }
        }
        let checkEngineBannerTop: number | null = null;
        if (bannerEl) {
          const r = bannerEl.getBoundingClientRect();
          const s = window.getComputedStyle(bannerEl);
          if (r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden") {
            checkEngineBannerTop = r.top;
          }
        }
        return {
          eventsTop,
          healthSectionTop,
          checkEngineBannerTop,
          checkEngineBannerVisible: checkEngineBannerTop !== null,
        };
      }).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (/ReferenceError|TypeError|SyntaxError|__name/i.test(msg)) throw err;
        return {
          eventsTop: null as number | null,
          healthSectionTop: null as number | null,
          checkEngineBannerTop: null as number | null,
          checkEngineBannerVisible: false,
        };
      });

      const parseAriaExpanded = (val: string | null): boolean | null =>
        val === "true" ? true : val === "false" ? false : null;
      const initialExpanded = toggleVisible
        ? parseAriaExpanded(await toggle.getAttribute("aria-expanded").catch(() => null))
        : null;
      const nominalSummaryVisible = await page.getByTestId("lane-long-term-health-nominal-summary")
        .isVisible()
        .catch(() => false);

      let expandedAfterToggle: boolean | null = initialExpanded;
      if (toggleVisible && initialExpanded === false) {
        await toggle.click();
        await poll(
          () => toggle.getAttribute("aria-expanded").catch(() => null),
          (val) => val === "true",
          {timeoutMs: 5_000, intervalMs: 100, description: "lane-long-term-health-toggle aria-expanded=true"},
        ).catch(() => null);
        expandedAfterToggle = parseAriaExpanded(await toggle.getAttribute("aria-expanded").catch(() => null));
      }

      let diurnal: LaneViewDiurnalProfileObservation = {present: false};
      let seasonalCardVisible = false;
      if (sectionVisible && expandedAfterToggle === true) {
        await page.getByTestId("lane-trends-range-selector")
          .waitFor({state: "visible", timeout: 4_000})
          .catch(() => undefined);
        if (laneTrendsHasSeasonalAnalysis) {
          seasonalCardVisible = await page.getByTestId("seasonal-yoy-analysis-card")
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
        }
        const diurnalEl = page.getByTestId("lane-diurnal-heatmap");
        const diurnalPresent = await diurnalEl.waitFor({state: "visible", timeout: 4_000})
          .then(() => true)
          .catch(() => false);

        if (diurnalPresent) {
          const summaryBadge = diurnalEl.getByTestId("diurnal-summary-badge");
          const summaryBadgeVisible = await summaryBadge.waitFor({state: "visible", timeout: 3_000})
            .then(() => true)
            .catch(() => false);
          const summaryBadgeText = summaryBadgeVisible
            ? (await summaryBadge.innerText().catch(() => "")).trim()
            : "";

          const profileChartVisible = await diurnalEl.getByTestId("diurnal-profile-chart")
            .waitFor({state: "visible", timeout: 3_000})
            .then(() => true)
            .catch(() => false);

          const timezoneToggleVisible = await diurnalEl.getByTestId("diurnal-timezone-toggle")
            .waitFor({state: "visible", timeout: 3_000})
            .then(() => true)
            .catch(() => false);
          const tzLocalBtn = diurnalEl.getByTestId("diurnal-tz-local");
          const tzUtcBtn = diurnalEl.getByTestId("diurnal-tz-utc");
          const readPressed = async (loc: Locator): Promise<boolean> =>
            (await loc.getAttribute("aria-pressed").catch(() => null)) === "true";

          let defaultLocalPressed = false;
          let defaultUtcPressed = false;
          let afterUtcClickUtcPressed = false;
          let afterUtcClickLocalPressed = false;
          let afterLocalClickLocalPressed = false;
          let afterLocalClickUtcPressed = false;
          if (timezoneToggleVisible) {
            defaultLocalPressed = await readPressed(tzLocalBtn);
            defaultUtcPressed = await readPressed(tzUtcBtn);

            await tzUtcBtn.click();
            await poll(
              () => readPressed(tzUtcBtn),
              (pressed) => pressed,
              {timeoutMs: 5_000, intervalMs: 100, description: "diurnal-tz-utc aria-pressed=true"},
            ).catch(() => false);
            afterUtcClickUtcPressed = await readPressed(tzUtcBtn);
            afterUtcClickLocalPressed = await readPressed(tzLocalBtn);

            await tzLocalBtn.click();
            await poll(
              () => readPressed(tzLocalBtn),
              (pressed) => pressed,
              {timeoutMs: 5_000, intervalMs: 100, description: "diurnal-tz-local aria-pressed=true"},
            ).catch(() => false);
            afterLocalClickLocalPressed = await readPressed(tzLocalBtn);
            afterLocalClickUtcPressed = await readPressed(tzUtcBtn);
          }

          const advancedMatrix = diurnalEl.getByTestId("diurnal-advanced-matrix");
          const advancedMatrixVisible = await advancedMatrix.waitFor({state: "visible", timeout: 3_000})
            .then(() => true)
            .catch(() => false);
          const readDetailsOpen = async (): Promise<boolean | null> =>
            advancedMatrix
              .evaluate((el) => el.hasAttribute("open") && Boolean((el as HTMLDetailsElement).open))
              .catch(() => null);
          const advancedMatrixInitiallyOpen = advancedMatrixVisible ? await readDetailsOpen() : null;
          let advancedMatrixOpenAfterClick: boolean | null = null;
          let advancedMatrixOpenAfterSecondClick: boolean | null = null;
          if (advancedMatrixVisible && advancedMatrixInitiallyOpen === false) {
            const matrixSummary = advancedMatrix.locator("summary").first();
            await matrixSummary.click();
            await poll(
              readDetailsOpen,
              (isOpen) => isOpen === true,
              {timeoutMs: 3_000, intervalMs: 50, description: "diurnal-advanced-matrix <details> open"},
            ).catch(() => null);
            advancedMatrixOpenAfterClick = await readDetailsOpen();

            await matrixSummary.click();
            await poll(
              readDetailsOpen,
              (isOpen) => isOpen === false,
              {timeoutMs: 3_000, intervalMs: 50, description: "diurnal-advanced-matrix <details> closed"},
            ).catch(() => null);
            advancedMatrixOpenAfterSecondClick = await readDetailsOpen();
          }

          diurnal = {
            present: true,
            summaryBadgeVisible,
            summaryBadgeText,
            profileChartVisible,
            timezoneToggleVisible,
            defaultLocalPressed,
            defaultUtcPressed,
            afterUtcClickUtcPressed,
            afterUtcClickLocalPressed,
            afterLocalClickLocalPressed,
            afterLocalClickUtcPressed,
            advancedMatrixVisible,
            advancedMatrixInitiallyOpen,
            advancedMatrixOpenAfterClick,
            advancedMatrixOpenAfterSecondClick,
          };
        }
      }

      const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
      const assessment = assessLaneViewIsa101Hmi({
        sectionVisible,
        eventsTop: layout.eventsTop,
        healthSectionTop: layout.healthSectionTop,
        checkEngineBannerVisible: layout.checkEngineBannerVisible,
        checkEngineBannerTop: layout.checkEngineBannerTop,
        toggleVisible,
        initialExpanded,
        expandedAfterToggle,
        nominalSummaryVisible,
        diurnal,
        seasonalAnalysisExpected: laneTrendsHasSeasonalAnalysis,
        seasonalCardVisible,
        newPageErrors: afterPageErrors - beforePageErrors,
      });
      const evidence = assessment.passed
        ? ""
        : await this.screenshotOnFailure(page, "subsystem-diagnostics-lane-view");
      return {
        passed: assessment.passed,
        observed: `url=${page.url()}; ${assessment.summary}`,
        evidence,
      };
    });

    // 8. Non-destructive DEFER_FOR_MAINTENANCE -> RESOLVE -> REOPEN indicator lifecycle
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "api-contract",
      action: "verify non-destructive DEFER_FOR_MAINTENANCE, RESOLVE (post-resolvedAt cutoff), and REOPEN indicator lifecycle",
      target: "/sensorhub/oscar/diagnostics/subsystems/{indicatorId}/acknowledge",
      expected: "DEFER_FOR_MAINTENANCE keeps indicator visible on default GET /subsystems as DEFERRED_MAINTENANCE with updated exceptionStrip counts; RESOLVE sets resolvedAt and hides on default GET while visible on includeDismissed=true; REOPEN restores cleanly to ACTIVE (or passes cleanly with 0 active indicators on nominal site)",
    }, async () => {
      const fetchSubsystems = async (includeDismissed: boolean): Promise<JsonHttpObservation> => {
        const path = includeDismissed
          ? `${DIAGNOSTICS_ENDPOINTS.subsystems}?includeDismissed=true`
          : DIAGNOSTICS_ENDPOINTS.subsystems;
        const res = await page.context().request.get(this.viewerUrl(path), {
          headers: {Accept: "application/json"},
        });
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore, body};
      };

      const baseline = await fetchSubsystems(false);
      if (baseline.status !== 200) {
        return {
          passed: false,
          observed: `baseline GET /subsystems returned HTTP ${baseline.status}`,
        };
      }
      const picked = pickActiveIndicatorForLifecycleTest(baseline.body);
      if (!picked) {
        return {
          passed: true,
          observed: "0 active indicators on nominal site; defer/resolve/reopen lifecycle check passed cleanly",
        };
      }

      const {indicator: original, exceptionStrip: beforeStrip} = picked;
      const ackEndpoint = DIAGNOSTICS_ENDPOINTS.acknowledgeIndicator(original.indicatorId);
      const postAcknowledge = async (
        action: "DEFER_FOR_MAINTENANCE" | "RESOLVE" | "REOPEN",
        note: string,
      ): Promise<JsonHttpObservation> => {
        const res = await page.context().request.post(this.viewerUrl(ackEndpoint), {
          headers: csrfHeaders,
          data: {action, note},
        });
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore, body};
      };

      let deferPost: JsonHttpObservation = {status: 0, noStore: false, body: null};
      let afterDeferDefault: JsonHttpObservation = {status: 0, noStore: false, body: null};
      let resolvePost: JsonHttpObservation = {status: 0, noStore: false, body: null};
      let afterResolveDefault: JsonHttpObservation = {status: 0, noStore: false, body: null};
      let afterResolveIncluded: JsonHttpObservation = {status: 0, noStore: false, body: null};
      let reopenPost: JsonHttpObservation | null = null;
      let afterReopenDefault: JsonHttpObservation | null = null;

      try {
        deferPost = await postAcknowledge("DEFER_FOR_MAINTENANCE", "regression defer check");
        afterDeferDefault = await fetchSubsystems(false);

        resolvePost = await postAcknowledge("RESOLVE", "regression resolve check");
        afterResolveDefault = await fetchSubsystems(false);
        afterResolveIncluded = await fetchSubsystems(true);
      } finally {
        reopenPost = await postAcknowledge("REOPEN", "regression restore").catch(() => null);
        afterReopenDefault = await fetchSubsystems(false).catch(() => null);
      }

      const assessment = assessIndicatorLifecycleTransitions({
        original,
        beforeStrip,
        deferPost,
        afterDeferDefault,
        resolvePost,
        afterResolveDefault,
        afterResolveIncluded,
        reopenPost,
        afterReopenDefault,
      });
      return {
        passed: assessment.passed,
        observed: assessment.failures.length > 0
          ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
          : assessment.summary,
      };
    });

    // 9. Bulk Multi-Select Maintenance Issue Triage (`POST /subsystems/acknowledge-batch` & `/health?tab=issues` UI)
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "api-contract",
      action: "verify non-destructive bulk POST /subsystems/acknowledge-batch lifecycle and /health?tab=issues bulk selection bar",
      target: `${DIAGNOSTICS_ENDPOINTS.acknowledgeBatch} and /health?tab=issues`,
      expected: "POST /acknowledge-batch returns HTTP 200 + Cache-Control: no-store with exact updatedCount and synthetic notFoundIds, restores ACTIVE state cleanly in finally, and selecting a dtc-select-* checkbox reveals and clears diagnostics-bulk-action-bar",
    }, async () => {
      const fetchSubsystemsDefault = async (): Promise<JsonHttpObservation> => {
        const res = await page.context().request.get(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.subsystems), {
          headers: {Accept: "application/json"},
        });
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore, body};
      };

      const postAcknowledgeBatch = async (
        indicatorIds: readonly string[],
        action: "DEFER_FOR_MAINTENANCE" | "REOPEN",
        note: string,
      ): Promise<JsonHttpObservation> => {
        const res = await page.context().request.post(this.viewerUrl(DIAGNOSTICS_ENDPOINTS.acknowledgeBatch), {
          headers: csrfHeaders,
          data: {indicatorIds, action, note},
        });
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore, body};
      };

      const baseline = await fetchSubsystemsDefault();
      if (baseline.status !== 200) {
        return {
          passed: false,
          observed: `baseline GET /subsystems returned HTTP ${baseline.status}`,
        };
      }

      const pickedIndicators = pickActiveIndicatorsForBulkTest(baseline.body, 2);
      const pickedIds = pickedIndicators.map((ind) => ind.indicatorId);
      const syntheticNotFoundId = "reg-nonexistent-bulk-id";

      let deferPost: JsonHttpObservation = {status: 0, noStore: false, body: null};
      let afterDeferDefault: JsonHttpObservation | null = null;
      let reopenPost: JsonHttpObservation | null = null;
      let afterReopenDefault: JsonHttpObservation | null = null;

      try {
        deferPost = await postAcknowledgeBatch(
          [...pickedIds, syntheticNotFoundId],
          "DEFER_FOR_MAINTENANCE",
          "regression bulk defer check",
        );
        if (pickedIds.length > 0) {
          afterDeferDefault = await fetchSubsystemsDefault();
        }
      } finally {
        if (pickedIds.length > 0) {
          reopenPost = await postAcknowledgeBatch(pickedIds, "REOPEN", "regression bulk restore").catch(() => null);
          afterReopenDefault = await fetchSubsystemsDefault().catch(() => null);
        }
      }

      const apiAssessment = assessBulkAcknowledgeRoundTrip({
        pickedIds,
        syntheticNotFoundId,
        deferPost,
        afterDeferDefault,
        reopenPost,
        afterReopenDefault,
      });

      // UI check on /health?tab=issues after API state is restored cleanly to ACTIVE
      await this.goto(page, "/health?tab=issues");
      const consoleVisible = await page.getByTestId("diagnostics-console")
        .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
        .then(() => true)
        .catch(() => false);
      const checkboxes = page.locator('[data-testid^="dtc-select-"]');
      if (consoleVisible && pickedIds.length > 0) {
        await checkboxes.first().waitFor({state: "visible", timeout: 5_000}).catch(() => undefined);
      }
      const checkboxCount = consoleVisible ? await checkboxes.count() : 0;
      let firstVisibleCheckbox: Locator | null = null;
      for (let i = 0; i < checkboxCount; i++) {
        const candidate = checkboxes.nth(i);
        if (await candidate.isVisible().catch(() => false)) {
          firstVisibleCheckbox = candidate;
          break;
        }
      }

      let uiOk = consoleVisible;
      let uiDetail = "nominal(0-checkboxes)";
      if (firstVisibleCheckbox) {
        const bulkBar = page.getByTestId("diagnostics-bulk-action-bar");
        const clearBtn = page.getByTestId("diagnostics-bulk-clear-btn");
        let bulkBarVisible = false;
        let bulkBarCleared = false;
        try {
          await firstVisibleCheckbox.click();
          bulkBarVisible = await bulkBar.waitFor({state: "visible", timeout: 5_000})
            .then(() => true)
            .catch(() => false);
        } finally {
          if (await clearBtn.isVisible().catch(() => false)) {
            await clearBtn.click().catch(() => undefined);
          } else {
            const inputChecked = await firstVisibleCheckbox.locator('input[type="checkbox"]').isChecked().catch(() => false);
            if (inputChecked) {
              await firstVisibleCheckbox.click().catch(() => undefined);
            }
          }
          bulkBarCleared = await bulkBar.waitFor({state: "hidden", timeout: 5_000})
            .then(() => true)
            .catch(() => false);
        }
        uiOk = consoleVisible && bulkBarVisible && bulkBarCleared;
        uiDetail = `checkboxes=${checkboxCount},bulkBarVisible=${bulkBarVisible},cleared=${bulkBarCleared}`;
      } else if (pickedIds.length > 0) {
        uiOk = false;
        uiDetail = `expected >= 1 visible dtc-select-* checkbox for ${pickedIds.length} active indicator(s), found 0`;
      }

      const passed = apiAssessment.passed && uiOk;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "subsystem-diagnostics-bulk-triage");
      return {
        passed,
        observed: `api(${apiAssessment.summary}${apiAssessment.failures.length ? `; failures=${apiAssessment.failures.join(" | ")}` : ""}); ui=${uiOk}(${uiDetail})`,
        evidence,
      };
    });

    // 10. Universal 4-Language Diagnostics Localization & Structured `metrics` Contract (`#98`/`#85`)
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "i18n",
      action: "verify built-in indicator structured metrics contract and Greek (el) localization on /health?tab=issues",
      target: "/health?tab=issues (el -> en)",
      expected: "every built-in DIAG-* indicator carries a plain metrics object; switching Viewer to Greek (el) renders localized Greek diagnostics with non-bare-DTC card titles and 0 leaked ack enum literals; English (en) restores cleanly",
    }, async () => {
      const metricsContract = validateIndicatorMetricsContract(probeJson);
      await this.goto(page, "/health?tab=issues");
      const consoleEl = page.getByTestId("diagnostics-console");
      const langSelector = page.getByTestId("navbar-language-selector");
      await consoleEl.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await langSelector.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

      const selectViewerLanguage = async (locale: "el" | "en"): Promise<boolean> => {
        const selectTrigger = langSelector.locator(".MuiSelect-select").first();
        await selectTrigger.waitFor({state: "visible", timeout: 5_000});
        await selectTrigger.click();
        const option = page.locator(`.MuiList-root .MuiMenuItem-root[data-value="${locale}"]:visible`).first();
        const optionVisible = await option.waitFor({state: "visible", timeout: 5_000})
          .then(() => true)
          .catch(() => false);
        if (!optionVisible) {
          await page.keyboard.press("Escape").catch(() => undefined);
          return false;
        }
        await option.click();
        return poll(
          () => page.evaluate(() => document.documentElement.lang).catch(() => ""),
          (lang) => lang === locale,
          {timeoutMs: 6_000, intervalMs: 100, description: `document.documentElement.lang=${locale}`},
        ).then(() => true, () => false);
      };

      let switchedToGreek = false;
      let tabHeaderText = "";
      let consoleText = "";
      const cardSamples: DiagnosticsCardUiSample[] = [];
      let restoredEnglishOk = false;

      try {
        switchedToGreek = await selectViewerLanguage("el");
        await poll(
          async () => {
            const tabsTxt = await page.getByTestId("health-page-tabs").innerText().catch(() => "");
            const conTxt = await consoleEl.innerText().catch(() => "");
            return GREEK_LETTER_PATTERN.test(tabsTxt) || GREEK_LETTER_PATTERN.test(conTxt);
          },
          Boolean,
          {timeoutMs: 8_000, intervalMs: 150, description: "Greek diagnostics UI text to render"},
        ).catch(() => false);

        const tabsTxt = await page.getByTestId("health-page-tabs").innerText().catch(() => "");
        const postureTxt = await page.getByTestId("health-posture-strip").innerText().catch(() => "");
        tabHeaderText = `${tabsTxt}\n${postureTxt}`.trim();
        consoleText = await consoleEl.innerText().catch(() => "");

        const cardLocators = page.locator('[data-testid^="dtc-card-"]');
        const cardCount = await cardLocators.count();
        for (let i = 0; i < cardCount; i++) {
          const card = cardLocators.nth(i);
          if (!(await card.isVisible().catch(() => false))) continue;
          const testId = (await card.getAttribute("data-testid").catch(() => null)) ?? `dtc-card-${i}`;
          const titleLoc = card.getByTestId("dtc-issue-title");
          const headlineText = (await titleLoc.count()) > 0
            ? await titleLoc.first().innerText().catch(() => "")
            : await card.locator("summary").first().innerText().catch(() => "");
          const visibleText = await card.innerText().catch(() => "");
          cardSamples.push({testId, headlineText, visibleText});
        }
      } finally {
        let enSelected = await selectViewerLanguage("en").catch(() => false);
        if (!enSelected) {
          await page.evaluate(() => {
            window.localStorage.setItem("language", "en");
            document.cookie = "osh-language=en; Path=/; Max-Age=31536000; SameSite=Lax";
            document.documentElement.lang = "en";
          }).catch(() => undefined);
          await this.goto(page, "/health?tab=issues").catch(() => undefined);
          enSelected = (await page.evaluate(() => document.documentElement.lang).catch(() => "")) === "en";
        }
        const englishTabsRestored = await poll(
          async () => {
            const lang = await page.evaluate(() => document.documentElement.lang).catch(() => "");
            const tabsTxt = await page.getByTestId("health-page-tabs").innerText().catch(() => "");
            return lang === "en" && tabsTxt.trim().length > 0 && !GREEK_LETTER_PATTERN.test(tabsTxt);
          },
          Boolean,
          {timeoutMs: 8_000, intervalMs: 150, description: "English (en) UI restoration on /health?tab=issues"},
        ).then(() => true, () => false);
        restoredEnglishOk = enSelected && englishTabsRestored;
      }

      const uiAssessment = assessDiagnosticsGreekLocalizationUi({
        tabHeaderText,
        consoleText,
        cards: cardSamples,
        restoredEnglishOk,
      });

      const passed = metricsContract.valid && switchedToGreek && uiAssessment.passed;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "subsystem-diagnostics-greek-i18n");
      return {
        passed,
        observed: `metricsContract=${metricsContract.valid}(checked=${metricsContract.checkedCount}${metricsContract.violations.length ? `,violations=${metricsContract.violations.join(" | ")}` : ""}); switchedToEl=${switchedToGreek}; ${uiAssessment.summary}`,
        evidence,
      };
    });

    // 11. Disk Capacity Forecast 3-Day Minimum History Guard (`#98`)
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "api-contract",
      action: "verify 3-day (72h) minimum history guard on disk capacity forecast",
      target: `${DIAGNOSTICS_ENDPOINTS.hostTrends} and ${DIAGNOSTICS_ENDPOINTS.subsystems}`,
      expected: "when observed host telemetry span < 72h and diskUsedPct < 85%, projectedDaysTo85PctDisk is null and no disk-capacity forecast indicator fires; when >= 72h history or >= 85% disk, reports span and disk % cleanly",
    }, async () => {
      const forecastGuard = assessDiskCapacityForecastGuard({
        subsystemsPayload: probeJson,
        hostTrendsPayload,
      });
      return {
        passed: forecastGuard.passed,
        observed: forecastGuard.summary,
      };
    });

    // 12. NMT Maintenance Handoff & Closed-Loop Service Receipt E2E (v4.1.1)
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "api-contract",
      action: "verify NMT Maintenance Handoff Ed25519 public-key/JSON/CSV/QR export, QR decode parity, RBAC, non-destructive ANNOTATION_ONLY receipt dryRun/commit/replay, and /health?tab=issues dialog",
      target: `${DIAGNOSTICS_ENDPOINTS.handoffPublicKey}, ${DIAGNOSTICS_ENDPOINTS.handoffPackage}, ${DIAGNOSTICS_ENDPOINTS.handoffImportReceipt}, and /health?tab=issues`,
      expected: "public-key JSON+PEM match; JSON/CSV/QR packages verify under Ed25519 with exact OSCAR-MH:1: QR decode parity; unauthenticated (401) and viewer (403) POST /handoff/import-receipt are rejected; dryRun previews WILL_ANNOTATE_ONLY with 0 mutations; OSCAR-SR:1: QR commit applies ANNOTATION_ONLY with indicatorsUpdated=0; replay returns alreadyImported=true and appliedEntries=0; open-maintenance-handoff-btn opens and closes maintenance-handoff-dialog cleanly",
    }, async () => {
      const fetchJsonObs = async (path: string): Promise<JsonHttpObservation> => {
        const res = await page.context().request.get(this.viewerUrl(path), {
          headers: {Accept: "application/json"},
        });
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore, body};
      };

      const fetchTextObs = async (path: string, accept: string): Promise<TextHttpObservation> => {
        const res = await page.context().request.get(this.viewerUrl(path), {
          headers: {Accept: accept},
        });
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const contentType = res.headers()["content-type"] ?? "";
        const text = status === 200 ? await res.text().catch(() => "") : "";
        await res.dispose();
        return {status, noStore, text, contentType};
      };

      const postReceiptObs = async (payload: Record<string, unknown>): Promise<JsonHttpObservation> => {
        const res = await page.context().request.post(
          this.viewerUrl(DIAGNOSTICS_ENDPOINTS.handoffImportReceipt),
          {headers: csrfHeaders, data: payload},
        );
        const status = res.status();
        const noStore = hasNoStoreCacheControl(res.headers());
        const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
        await res.dispose();
        return {status, noStore, body};
      };

      const publicKeyJson = await fetchJsonObs(DIAGNOSTICS_ENDPOINTS.handoffPublicKey);
      const requireHandoff = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 1);
      if (publicKeyJson.status === 404 && !requireHandoff) {
        return {
          passed: true,
          observed: `pre-4.1.1 release (${this.config.storageExpectedRelease}) does not expose ${DIAGNOSTICS_ENDPOINTS.handoffPublicKey}; check not applicable`,
        };
      }

      const [publicKeyPem, jsonPackage, csvPackage, qrPackage] = await Promise.all([
        fetchTextObs(`${DIAGNOSTICS_ENDPOINTS.handoffPublicKey}?format=pem`, "application/x-pem-file, text/plain"),
        fetchJsonObs(`${DIAGNOSTICS_ENDPOINTS.handoffPackage}?format=json`),
        fetchTextObs(`${DIAGNOSTICS_ENDPOINTS.handoffPackage}?format=csv&download=false`, "text/csv"),
        fetchJsonObs(`${DIAGNOSTICS_ENDPOINTS.handoffPackage}?format=qr`),
      ]);

      const jsonPayloadObj = jsonPackage.body && typeof jsonPackage.body === "object" && !Array.isArray(jsonPackage.body)
        ? (jsonPackage.body as {payload?: {handoffId?: unknown}}).payload
        : null;
      const correlatedHandoffId = typeof jsonPayloadObj?.handoffId === "string" && jsonPayloadObj.handoffId.trim().length > 0
        ? jsonPayloadObj.handoffId.trim()
        : null;

      const receiptId = `reg-receipt-${Date.now()}-${randomUUID().slice(0, 8)}`;
      const canaryReceipt = buildNonDestructiveCanaryServiceReceipt({
        receiptId,
        handoffId: correlatedHandoffId,
        targetUid: resolvedLaneUid,
        targetLabel: this.config.testLaneLabel,
      });
      const receiptQrFrames = encodeServiceReceiptQrFrames(canaryReceipt);

      const [unauthPubKey, unauthPkg, unauthImport] = await Promise.all([
        this.browser.unauthenticatedOscarGet(DIAGNOSTICS_ENDPOINTS.handoffPublicKey),
        this.browser.unauthenticatedOscarGet(`${DIAGNOSTICS_ENDPOINTS.handoffPackage}?format=json`),
        this.browser.unauthenticatedOscarPost(
          DIAGNOSTICS_ENDPOINTS.handoffImportReceipt,
          {dryRun: true, receipt: canaryReceipt},
        ),
      ]);

      const dryRunImport = await postReceiptObs({dryRun: true, receipt: canaryReceipt});
      const realImport = await postReceiptObs({dryRun: false, qrFrames: receiptQrFrames});
      const replayImport = await postReceiptObs({dryRun: false, receipt: canaryReceipt});

      const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
      await this.goto(page, "/health?tab=issues");
      await page.getByTestId("diagnostics-console")
        .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
        .catch(() => undefined);

      const openBtn = page.getByTestId("open-maintenance-handoff-btn");
      const openBtnVisible = await openBtn
        .waitFor({state: "visible", timeout: 10_000})
        .then(() => true)
        .catch(() => false);
      let dialogVisible = false;
      let signedChipVisible = false;
      let qrImageVisible = false;
      let dialogClosed = false;

      if (openBtnVisible) {
        const dialog = page.getByTestId("maintenance-handoff-dialog");
        try {
          await openBtn.click();
          dialogVisible = await dialog
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true)
            .catch(() => false);
          if (dialogVisible) {
            signedChipVisible = await dialog.getByTestId("handoff-signed-chip")
              .waitFor({state: "visible", timeout: 15_000})
              .then(() => true)
              .catch(() => false);
            qrImageVisible = await dialog.getByTestId("handoff-qr-image")
              .waitFor({state: "visible", timeout: 15_000})
              .then(() => true)
              .catch(() => false);
          }
        } finally {
          const closeBtn = dialog.getByTestId("handoff-close-btn");
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click().catch(() => undefined);
          } else {
            await page.keyboard.press("Escape").catch(() => undefined);
          }
          dialogClosed = await dialog
            .waitFor({state: "hidden", timeout: 5_000})
            .then(() => true)
            .catch(() => false);
        }
      }
      const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;

      const assessment = assessMaintenanceHandoffRoundTrip({
        publicKeyJson,
        publicKeyPem,
        jsonPackage,
        csvPackage,
        qrPackage,
        unauthPostImportReceiptStatus: unauthImport.status,
        unauthGetPublicKeyStatus: unauthPubKey.status,
        unauthGetPackageStatus: unauthPkg.status,
        viewerChecksExecuted: viewerHandoffRbacExecuted,
        ...(viewerPostHandoffImportStatus !== undefined
          ? {viewerPostImportReceiptStatus: viewerPostHandoffImportStatus}
          : {}),
        receiptId,
        dryRunImport,
        realImport,
        replayImport,
        ui: {
          openBtnVisible,
          dialogVisible,
          signedChipVisible,
          qrImageVisible,
          dialogClosed,
          newPageErrors: afterPageErrors - beforePageErrors,
        },
      });

      if (assessment.createdAnnotationId) {
        createdAnnotationIds.push(assessment.createdAnnotationId);
      }

      const evidence = assessment.passed
        ? ""
        : await this.screenshotOnFailure(page, "subsystem-diagnostics-nmt-handoff");
      return {
        passed: assessment.passed,
        observed: assessment.failures.length > 0
          ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
          : assessment.summary,
        evidence,
      };
    });

    // 13. Operator Assessment & Bulk Provenance API, RBAC, Backfill & UI (v4.2.0+, ORNL/oscar#178)
    if (requireOperatorAssessment) {
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "api-contract",
        action: "verify OSCAR v4.2.0+ Operator Assessment REST contract, invariants, strict RBAC, backfill trigger, and /national-view + /users Operator Oversight tabs",
        target: `${OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment}, ${OPERATOR_ASSESSMENT_ENDPOINTS.backfill}, /national-view, and /users`,
        expected: "Admin GET /operator-assessment returns HTTP 200 with valid schemaVersion=1 & arithmetic invariants; includeBatches=false returns empty recentBulkBatches; Admin POST /backfill with X-Requested-With: OSCAR-Viewer returns HTTP 200; unauth, viewer, and operator requests are rejected; /national-view national-tab-operator-oversight and /users users-tab-operator-oversight render cleanly with 0 new page errors",
      }, async () => {
        const fetchOaJson = async (path: string) => {
          const res = await page.context().request.get(this.viewerUrl(path), {
            headers: {Accept: "application/json"},
          });
          const status = res.status();
          const noStore = hasNoStoreCacheControl(res.headers());
          const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
          await res.dispose();
          return {status, noStore, body};
        };

        const postOaBackfill = async () => {
          const res = await page.context().request.post(
            this.viewerUrl(OPERATOR_ASSESSMENT_ENDPOINTS.backfill),
            {headers: operatorAssessmentCsrfHeaders, data: {}},
          );
          const status = res.status();
          const noStore = hasNoStoreCacheControl(res.headers());
          const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
          await res.dispose();
          return {status, noStore, body};
        };

        const [adminGet, adminGetWithoutBatches, adminPostBackfill, unauthGet, unauthBackfill] = await Promise.all([
          fetchOaJson(OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment),
          fetchOaJson(`${OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment}?includeBatches=false`),
          postOaBackfill(),
          this.browser.unauthenticatedOscarGet(OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment),
          this.browser.unauthenticatedOscarPost(OPERATOR_ASSESSMENT_ENDPOINTS.backfill, {}),
        ]);

        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;

        const verifyOversightTab = async (route: string, tabTestId: string): Promise<{
          visible: boolean;
          clicked: boolean;
          rendered: boolean;
        }> => {
          await this.goto(page, route);
          const tab = page.getByTestId(tabTestId);
          let visible = await tab
            .waitFor({state: "visible", timeout: Math.min(this.config.uiTimeoutMs, 5_000)})
            .then(() => true)
            .catch(() => false);
          let overflowItemTestId: string | null = null;
          let moreBtnTestId: string | null = null;
          if (!visible && route === "/users" && tabTestId === OPERATOR_ASSESSMENT_UI_TESTIDS.usersTab) {
            moreBtnTestId = "users-tabs-more-btn";
            overflowItemTestId = "users-more-item-6";
          } else if (!visible && route === "/national-view" && tabTestId === OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab) {
            moreBtnTestId = "national-tabs-more-btn";
            overflowItemTestId = "national-more-item-oversight";
          }

          if (!visible && moreBtnTestId && overflowItemTestId) {
            const moreBtn = page.getByTestId(moreBtnTestId);
            if (await moreBtn.isVisible().catch(() => false)) {
              await moreBtn.click().catch(() => undefined);
              visible = await page
                .getByTestId(overflowItemTestId)
                .waitFor({state: "visible", timeout: 5_000})
                .then(() => true)
                .catch(() => false);
            }
          }
          if (!visible) return {visible: false, clicked: false, rendered: false};

          const oaResponsePromise = page
            .waitForResponse(
              (res) => res.url().includes(OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment),
              {timeout: 15_000},
            )
            .catch(() => null);
          if (overflowItemTestId) {
            await page.getByTestId(overflowItemTestId).click();
          } else {
            await tab.click();
          }
          const clicked = await poll(
            async () => {
              const selected = await tab.getAttribute("aria-selected").catch(() => null);
              if (selected === "true") return true;
              const pressed = await tab.getAttribute("aria-pressed").catch(() => null);
              return pressed === "true";
            },
            Boolean,
            {timeoutMs: 8_000, intervalMs: 100, description: `${tabTestId} active`},
          ).then(() => true, () => false);
          const oaRes = await oaResponsePromise;
          await page.evaluate(
            () => new Promise<void>((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150)));
            }),
          ).catch(() => undefined);
          const bodyText = (await page.locator("body").innerText().catch(() => "")).trim();
          const responseOk = oaRes === null || oaRes.ok();
          const rendered = clicked && responseOk && bodyText.length > 0;
          return {visible, clicked, rendered};
        };

        const nationalTab = await verifyOversightTab("/national-view", OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab);
        const usersTab = await verifyOversightTab("/users", OPERATOR_ASSESSMENT_UI_TESTIDS.usersTab);

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;

        const assessment = assessOperatorAssessmentContract({
          adminGet,
          adminGetWithoutBatches,
          adminPostBackfill,
          unauthGetStatus: unauthGet.status,
          unauthPostBackfillStatus: unauthBackfill.status,
          viewerChecksExecuted: viewerOperatorAssessmentRbacExecuted,
          ...(viewerGetOperatorAssessmentStatus !== undefined
            ? {viewerGetStatus: viewerGetOperatorAssessmentStatus}
            : {}),
          ...(viewerPostOperatorAssessmentBackfillStatus !== undefined
            ? {viewerPostBackfillStatus: viewerPostOperatorAssessmentBackfillStatus}
            : {}),
          operatorChecksExecuted: operatorOperatorAssessmentRbacExecuted,
          ...(operatorGetOperatorAssessmentStatus !== undefined
            ? {operatorGetStatus: operatorGetOperatorAssessmentStatus}
            : {}),
          ...(operatorPostOperatorAssessmentBackfillStatus !== undefined
            ? {operatorPostBackfillStatus: operatorPostOperatorAssessmentBackfillStatus}
            : {}),
          ui: {
            nationalViewChecked: true,
            nationalTabVisible: nationalTab.visible,
            nationalTabClicked: nationalTab.clicked,
            nationalPanelRendered: nationalTab.rendered,
            usersViewChecked: true,
            usersTabVisible: usersTab.visible,
            usersTabClicked: usersTab.clicked,
            usersPanelRendered: usersTab.rendered,
            newPageErrors: afterPageErrors - beforePageErrors,
          },
        });

        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "subsystem-diagnostics-operator-assessment");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });
    }

    // 14. Instant Multi-Year Operational Analytics API & /national-view UI (v4.2.0+, ORNL/oscar#159)
    if (requireV420) {
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "api-contract",
        action: "verify OSCAR v4.2.0+ Instant Multi-Year Operational Analytics API, sub-2s latency, speed >100 kph filtering, auth guard, and /national-view Operational Analytics tab",
        target: `${V420_ENDPOINTS.operationalAnalytics}?windowDays=3650&granularity=monthly and /national-view`,
        expected: "Admin GET returns HTTP 200 in <2000ms with valid siteSummary, series, 7x24 shiftHeatmap, speedDistribution (<=100 kph), and lane SLA percentages in [0,100]; unauth returns 401; /national-view national-tab-operational-analytics opens operational-analytics-panel with KPI cards, 24x7 heatmap, and 30d/1y/10y switches with 0 errors",
      }, async () => {
        const queryPath = `${V420_ENDPOINTS.operationalAnalytics}?windowDays=3650&granularity=monthly`;
        const t0 = performance.now();
        const adminRes = await page.context().request.get(this.viewerUrl(queryPath), {
          headers: {Accept: "application/json"},
        });
        const adminGetLatencyMs = performance.now() - t0;
        const adminGetStatus = adminRes.status();
        const adminGetNoStore = hasNoStoreCacheControl(adminRes.headers());
        const adminGetBody: unknown = adminGetStatus === 200 ? await adminRes.json().catch(() => null) : null;
        await adminRes.dispose();

        const unauthRes = await this.browser.unauthenticatedOscarGet(queryPath);

        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const beforeConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        await this.goto(page, "/national-view");
        const tab = page.getByTestId(V420_UI_TESTIDS.nationalTabOperationalAnalytics);
        const tabVisible = await tab
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        let tabClicked = false;
        let panelVisible = false;
        let kpiCardsVisible = false;
        let heatmapVisible = false;
        let horizon30dOk = false;
        let horizon1yOk = false;
        let horizon10yOk = false;

        if (tabVisible) {
          const initialApiPromise = page
            .waitForResponse(
              (res) => res.url().includes(V420_ENDPOINTS.operationalAnalytics),
              {timeout: 15_000},
            )
            .catch(() => null);
          await tab.click();
          tabClicked = await poll(
            async () => (await tab.getAttribute("aria-selected").catch(() => null)) === "true",
            Boolean,
            {timeoutMs: 8_000, intervalMs: 100, description: "operational-analytics tab active"},
          ).then(() => true, () => false);
          await initialApiPromise;

          const panel = page.getByTestId(V420_UI_TESTIDS.operationalAnalyticsPanel);
          panelVisible = await panel
            .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
            .then(() => true)
            .catch(() => false);

          if (panelVisible) {
            const kpiChecks = await Promise.all([
              panel.getByTestId(V420_UI_TESTIDS.analyticsKpiOccupancies)
                .waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false),
              panel.getByTestId(V420_UI_TESTIDS.analyticsKpiRpmUptime)
                .waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false),
              panel.getByTestId(V420_UI_TESTIDS.analyticsKpiCameraUptime)
                .waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false),
              panel.getByTestId(V420_UI_TESTIDS.analyticsKpiSpeedCompliance)
                .waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false),
            ]);
            kpiCardsVisible = kpiChecks.every(Boolean);

            heatmapVisible = await panel.getByTestId(V420_UI_TESTIDS.analyticsShiftHeatmap)
              .waitFor({state: "visible", timeout: 10_000})
              .then(() => true)
              .catch(() => false);

            const switchHorizon = async (btnTestId: string, expectedWindowDays: number): Promise<boolean> => {
              const btn = panel.getByTestId(btnTestId);
              if (!(await btn.isVisible().catch(() => false))) return false;
              const respPromise = page
                .waitForResponse(
                  (res) =>
                    res.url().includes(V420_ENDPOINTS.operationalAnalytics) &&
                    res.url().includes(`windowDays=${expectedWindowDays}`),
                  {timeout: 15_000},
                )
                .catch(() => null);
              await btn.click();
              const pressed = await poll(
                async () => (await btn.getAttribute("aria-pressed").catch(() => null)) === "true",
                Boolean,
                {timeoutMs: 8_000, intervalMs: 100, description: `${btnTestId} pressed`},
              ).then(() => true, () => false);
              const apiRes = await respPromise;
              return pressed && (apiRes === null || apiRes.ok());
            };

            horizon30dOk = await switchHorizon(V420_UI_TESTIDS.analyticsWindow30, 30);
            horizon1yOk = await switchHorizon(V420_UI_TESTIDS.analyticsWindow365, 365);
            horizon10yOk = await switchHorizon(V420_UI_TESTIDS.analyticsWindow3650, 3650);
          }
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const afterConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        const assessment = assessOperationalAnalyticsContract({
          adminGetStatus,
          adminGetNoStore,
          adminGetLatencyMs,
          adminGetBody,
          expectedGranularity: "monthly",
          unauthGetStatus: unauthRes.status,
          ui: {
            tabVisible,
            tabClicked,
            panelVisible,
            kpiCardsVisible,
            heatmapVisible,
            horizon30dOk,
            horizon1yOk,
            horizon10yOk,
            newPageErrors: afterPageErrors - beforePageErrors,
            newConsoleErrors: afterConsoleErrors - beforeConsoleErrors,
          },
        });

        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "subsystem-diagnostics-operational-analytics");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });

      // 15. Post-Maintenance Before/After Verification API (v4.2.0+, ORNL/oscar#160)
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "api-contract",
        action: "verify OSCAR v4.2.0+ Post-Maintenance Before/After Verification endpoint and /subsystems annotation attachments",
        target: `${V420_ENDPOINTS.serviceAnnotationVerifications} and ${V420_ENDPOINTS.subsystems}`,
        expected: "GET /service-annotations/verifications returns HTTP 200 with schemaVersion=1 and valid verifications[]; GET /subsystems attaches valid verification objects with valid status enum and evidence-first summary onto existing serviceAnnotations",
      }, async () => {
        const [verRes, subsRes] = await Promise.all([
          page.context().request.get(this.viewerUrl(V420_ENDPOINTS.serviceAnnotationVerifications), {
            headers: {Accept: "application/json"},
          }),
          page.context().request.get(this.viewerUrl(V420_ENDPOINTS.subsystems), {
            headers: {Accept: "application/json"},
          }),
        ]);
        const verificationsGetStatus = verRes.status();
        const verificationsGetNoStore = hasNoStoreCacheControl(verRes.headers());
        const verificationsBody: unknown = verificationsGetStatus === 200
          ? await verRes.json().catch(() => null)
          : null;
        await verRes.dispose();

        const subsystemsGetStatus = subsRes.status();
        const subsystemsBody: unknown = subsystemsGetStatus === 200
          ? await subsRes.json().catch(() => null)
          : null;
        await subsRes.dispose();

        const assessment = assessPostMaintenanceVerificationContract({
          verificationsGetStatus,
          verificationsGetNoStore,
          verificationsBody,
          subsystemsGetStatus,
          subsystemsBody,
        });

        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
        };
      });

      // 16. Cross-Site Equipment & Firmware Reliability Benchmarking API, Privacy Gate, RBAC/CSRF & UI (v4.2.0+, ORNL/oscar#161)
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "api-contract",
        action: "verify OSCAR v4.2.0+ extended /national-summary, /fleet-benchmark/aggregate 2-copy aggregation, adversarial privacy-gate rejection, RBAC/CSRF gating, and /national-view Fleet Benchmark tab",
        target: `${V420_ENDPOINTS.nationalSummary}, ${V420_ENDPOINTS.fleetBenchmarkAggregate}, and /national-view`,
        expected: "GET /national-summary includes laneCount/observedHours30d/rpmUptimePct30d/cameraUptimePct30d/topDtcTrends with zero PII; POST /fleet-benchmark/aggregate accepts 2 clean copies (200, exportsAccepted=2, privacyGatePassedAll=true), rejects synthetic IPv4+free-text leak (422/400), rejects unauth (401) & non-admin/missing-CSRF (403); /national-view national-tab-fleet-benchmark opens fleet-benchmark-panel with 0 errors",
      }, async () => {
        const nsRes = await page.context().request.get(this.viewerUrl(V420_ENDPOINTS.nationalSummary), {
          headers: {Accept: "application/json"},
        });
        const nationalSummaryStatus = nsRes.status();
        const nationalSummaryBody: unknown = nationalSummaryStatus === 200
          ? await nsRes.json().catch(() => null)
          : null;
        await nsRes.dispose();

        const previewRes = await page.context().request.post(
          this.viewerUrl(V420_ENDPOINTS.fleetExportPreview),
          {
            headers: csrfHeaders,
            data: {
              windowDays: 90,
              pseudonymMode: "EPHEMERAL_PER_EXPORT",
              climateTags: ["HUMID_COASTAL"],
              dailyThroughputTier: "1K_TO_5K",
            },
          },
        );
        const previewStatus = previewRes.status();
        const previewJson = previewStatus === 200
          ? (await previewRes.json().catch(() => null)) as {
              privacyChecklist?: {passed?: boolean};
              exportPayload?: Record<string, unknown>;
            } | null
          : null;
        await previewRes.dispose();

        const previewPassedPrivacyGate = previewJson?.privacyChecklist?.passed === true;
        const cleanExportPayload = previewJson?.exportPayload ?? null;

        let aggregateStatus = 0;
        let aggregateNoStore = false;
        let aggregateBody: unknown = null;
        let adversarialLeakStatus = 0;
        let missingCsrfStatus = 0;

        if (cleanExportPayload) {
          const aggRes = await page.context().request.post(
            this.viewerUrl(V420_ENDPOINTS.fleetBenchmarkAggregate),
            {
              headers: csrfHeaders,
              data: {exports: [cleanExportPayload, cleanExportPayload]},
            },
          );
          aggregateStatus = aggRes.status();
          aggregateNoStore = hasNoStoreCacheControl(aggRes.headers());
          aggregateBody = aggregateStatus === 200 ? await aggRes.json().catch(() => null) : null;
          await aggRes.dispose();

          const leakingCopy = buildAdversarialLeakingFleetExport(cleanExportPayload);
          const leakRes = await page.context().request.post(
            this.viewerUrl(V420_ENDPOINTS.fleetBenchmarkAggregate),
            {
              headers: csrfHeaders,
              data: {exports: [leakingCopy]},
            },
          );
          adversarialLeakStatus = leakRes.status();
          await leakRes.dispose();

          // Explicit missing-CSRF check (omit X-Requested-With and Origin headers)
          const noCsrfRes = await page.context().request.post(
            this.viewerUrl(V420_ENDPOINTS.fleetBenchmarkAggregate),
            {
              headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
              },
              data: {exports: [cleanExportPayload]},
            },
          );
          missingCsrfStatus = noCsrfRes.status();
          await noCsrfRes.dispose();
        }

        const unauthAgg = await this.browser.unauthenticatedOscarPost(
          V420_ENDPOINTS.fleetBenchmarkAggregate,
          {exports: cleanExportPayload ? [cleanExportPayload] : []},
        );

        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const beforeConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        await this.goto(page, "/national-view");
        const tab = page.getByTestId(V420_UI_TESTIDS.nationalTabFleetBenchmark);
        const tabVisible = await tab
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        let tabClicked = false;
        let panelVisible = false;
        if (tabVisible) {
          await tab.click();
          tabClicked = await poll(
            async () => (await tab.getAttribute("aria-selected").catch(() => null)) === "true",
            Boolean,
            {timeoutMs: 8_000, intervalMs: 100, description: "fleet-benchmark tab active"},
          ).then(() => true, () => false);
          panelVisible = await page.getByTestId(V420_UI_TESTIDS.fleetBenchmarkPanel)
            .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
            .then(() => true)
            .catch(() => false);
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const afterConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        const assessment = assessFleetBenchmarkContract({
          nationalSummaryStatus,
          nationalSummaryBody,
          sensitiveSentinels: adversarialSentinels,
          previewStatus,
          previewPassedPrivacyGate,
          aggregateStatus,
          aggregateNoStore,
          aggregateBody,
          expectedExportsAccepted: 2,
          adversarialLeakStatus,
          unauthAggregateStatus: unauthAgg.status,
          missingCsrfStatus,
          viewerChecksExecuted: viewerV420RbacExecuted,
          ...(viewerPostFleetBenchmarkStatus !== undefined
            ? {viewerAggregateStatus: viewerPostFleetBenchmarkStatus}
            : {}),
          operatorChecksExecuted: operatorV420RbacExecuted,
          ...(operatorPostFleetBenchmarkStatus !== undefined
            ? {operatorAggregateStatus: operatorPostFleetBenchmarkStatus}
            : {}),
          ui: {
            tabVisible,
            tabClicked,
            panelVisible,
            newPageErrors: afterPageErrors - beforePageErrors,
            newConsoleErrors: afterConsoleErrors - beforeConsoleErrors,
          },
        });

        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "subsystem-diagnostics-fleet-benchmark");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });

      // 17. Zero-SSH Host-Admin Bridge API, Security Boundaries, Safe Read-Only Action & /health?tab=infrastructure UI (v4.2.0+, ORNL/oscar#177)
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "security",
        action: "verify OSCAR v4.2.0+ HostAdminServlet RBAC/CSRF, 19-action allowlist, forbidden/out-of-bounds 400 rejections, safe read-only host-admin action, and /health?tab=infrastructure HostAdminConsole UI",
        target: `${V420_ENDPOINTS.hostAdminStatus}, ${V420_ENDPOINTS.hostAdminAction}, and /health?tab=infrastructure`,
        expected: "unauth returns 401; non-admin & missing-CSRF return 403; Admin GET /status exposes all 19 allowlisted actions and 0 forbidden actions; forbidden actions & out-of-bounds params return 400; safe read-only action succeeds when agent active (or records CLI fallback); /health?tab=infrastructure renders host-admin-console with all 6 sections, 1-click Root CA link, zero live-shutdown button, and 0 errors",
      }, async () => {
        const [unauthStatus, adminStatusRes, missingCsrfRes] = await Promise.all([
          this.browser.unauthenticatedOscarGet(V420_ENDPOINTS.hostAdminStatus),
          page.context().request.get(this.viewerUrl(V420_ENDPOINTS.hostAdminStatus), {
            headers: {Accept: "application/json"},
          }),
          page.context().request.post(this.viewerUrl(V420_ENDPOINTS.hostAdminAction), {
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            data: {action: "ups-status", params: {}},
          }),
        ]);

        const adminStatusCode = adminStatusRes.status();
        const adminStatusNoStore = hasNoStoreCacheControl(adminStatusRes.headers());
        const adminStatusBody: unknown = adminStatusCode === 200
          ? await adminStatusRes.json().catch(() => null)
          : null;
        await adminStatusRes.dispose();

        const missingCsrfActionCode = missingCsrfRes.status();
        await missingCsrfRes.dispose();

        const forbiddenActionProbes: HostAdminSecurityBoundaryProbeResult[] = [];
        for (const forbiddenAction of HOST_ADMIN_SECURITY_BOUNDARY_FORBIDDEN_PROBES) {
          const res = await page.context().request.post(
            this.viewerUrl(V420_ENDPOINTS.hostAdminAction),
            {
              headers: csrfHeaders,
              data: {action: forbiddenAction, params: {}},
            },
          );
          forbiddenActionProbes.push({label: forbiddenAction, status: res.status()});
          await res.dispose();
        }

        const outOfBoundsParamProbes: HostAdminSecurityBoundaryProbeResult[] = [];
        for (const probe of HOST_ADMIN_SECURITY_BOUNDARY_PARAM_PROBES) {
          const res = await page.context().request.post(
            this.viewerUrl(V420_ENDPOINTS.hostAdminAction),
            {
              headers: csrfHeaders,
              data: {action: probe.action, params: probe.params},
            },
          );
          outOfBoundsParamProbes.push({label: probe.label, status: res.status()});
          await res.dispose();
        }

        const statusCheck = validateHostAdminStatusPayload(adminStatusBody);
        let liveAction: HostAdminLiveActionObservation;
        if (adminStatusCode === 200 && statusCheck.agentActive && statusCheck.hostAdminEnabled && !statusCheck.busy) {
          const safeAction = "host-check";
          const submitRes = await page.context().request.post(
            this.viewerUrl(V420_ENDPOINTS.hostAdminAction),
            {
              headers: csrfHeaders,
              data: {action: safeAction, params: {}},
            },
          );
          const submitStatus = submitRes.status();
          const submitJson = (submitStatus === 200 || submitStatus === 202)
            ? (await submitRes.json().catch(() => null)) as {requestId?: string} | null
            : null;
          await submitRes.dispose();

          const requestId = typeof submitJson?.requestId === "string" ? submitJson.requestId.trim() : "";
          let resultStatus = 0;
          let resultBody: unknown = null;
          if (requestId) {
            const polled = await poll(
              async () => {
                const res = await page.context().request.get(
                  this.viewerUrl(`${V420_ENDPOINTS.hostAdminResultsPrefix}/${encodeURIComponent(requestId)}`),
                  {headers: {Accept: "application/json"}},
                );
                const st = res.status();
                const body: unknown = st === 200 ? await res.json().catch(() => null) : null;
                await res.dispose();
                if (st === 404) return null;
                if (st !== 200) return {status: st, body};
                const taskState = body && typeof body === "object" && "state" in body
                  ? String((body as {state?: unknown}).state ?? "")
                  : "";
                if (taskState === "SUCCEEDED" || taskState === "FAILED") {
                  return {status: st, body};
                }
                return null;
              },
              (v): v is {status: number; body: unknown} => v !== null,
              {timeoutMs: 60_000, intervalMs: 1_000, description: `host-admin ${safeAction} completion`},
            ).catch(() => null);
            if (polled) {
              resultStatus = polled.status;
              resultBody = polled.body;
            }
          }
          liveAction = {
            executed: true,
            action: safeAction,
            submitStatus,
            ...(requestId ? {requestId} : {}),
            resultStatus,
            resultBody,
          };
        } else {
          const reason = !statusCheck.agentActive
            ? "agentActive=false (CLI-only fallback)"
            : !statusCheck.hostAdminEnabled
              ? "hostAdminEnabled=false (CLI-only fallback)"
              : statusCheck.busy
                ? "host-admin busy"
                : `status=${adminStatusCode}`;
          liveAction = {executed: false, skippedReason: reason};
        }

        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const beforeConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        await this.goto(page, "/health?tab=infrastructure");
        const consoleEl = page.getByTestId(V420_UI_TESTIDS.hostAdminConsole);
        const consoleVisible = await consoleEl
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);

        const sectionsVisible: Record<string, boolean> = {};
        let rootCaDownloadLinkPresent = false;
        let liveShutdownButtonCount = 0;

        if (consoleVisible) {
          for (const sectionId of HOST_ADMIN_SECTION_TESTIDS) {
            sectionsVisible[sectionId] = await consoleEl
              .getByTestId(sectionId)
              .waitFor({state: "visible", timeout: 8_000})
              .then(() => true)
              .catch(() => false);
          }

          // Expand TLS section if collapsed to verify 1-click Root CA download link
          const tlsToggle = consoleEl.getByTestId(`${V420_UI_TESTIDS.hostAdminTlsSection}-toggle`);
          if (await tlsToggle.isVisible().catch(() => false)) {
            const expanded = await tlsToggle.getAttribute("aria-expanded").catch(() => null);
            if (expanded !== "true") {
              await tlsToggle.click().catch(() => undefined);
            }
          }
          const tlsSection = consoleEl.getByTestId(V420_UI_TESTIDS.hostAdminTlsSection);
          const caLink = tlsSection
            .locator('[data-testid="host-admin-tls-download-ca-btn"], a[href*="tls-certificate"]')
            .first();
          const caLinkVisible = await caLink
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
          if (caLinkVisible) {
            const href = await caLink.getAttribute("href").catch(() => null);
            rootCaDownloadLinkPresent = Boolean(href && href.includes("tls-certificate"));
          }

          // Expand UPS section if collapsed and confirm zero live-shutdown button exists
          const upsToggle = consoleEl.getByTestId(`${V420_UI_TESTIDS.hostAdminUpsSection}-toggle`);
          if (await upsToggle.isVisible().catch(() => false)) {
            const expanded = await upsToggle.getAttribute("aria-expanded").catch(() => null);
            if (expanded !== "true") {
              await upsToggle.click().catch(() => undefined);
            }
          }
          liveShutdownButtonCount = await consoleEl.evaluate((root) => {
            let count = 0;
            const buttons = root.querySelectorAll("button, [role='button']");
            for (const btn of buttons) {
              const testId = (btn.getAttribute("data-testid") ?? "").toLowerCase();
              const label = (btn.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
              if (
                testId.includes("ups-shutdown") ||
                testId.includes("live-shutdown") ||
                /^(?:live\s+)?(?:ups[- ])?shutdown(?:\s+now|\s+host)?$/.test(label) ||
                label === "power off host"
              ) {
                count++;
              }
            }
            return count;
          }).catch(() => 0);
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const afterConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        const assessment = assessHostAdminContract({
          unauthStatusCode: unauthStatus.status,
          viewerChecksExecuted: viewerV420RbacExecuted,
          ...(viewerGetHostAdminStatus !== undefined ? {viewerStatusCode: viewerGetHostAdminStatus} : {}),
          ...(viewerPostHostAdminActionStatus !== undefined ? {viewerActionCode: viewerPostHostAdminActionStatus} : {}),
          operatorChecksExecuted: operatorV420RbacExecuted,
          ...(operatorGetHostAdminStatus !== undefined ? {operatorStatusCode: operatorGetHostAdminStatus} : {}),
          ...(operatorPostHostAdminActionStatus !== undefined ? {operatorActionCode: operatorPostHostAdminActionStatus} : {}),
          missingCsrfActionCode,
          adminStatusCode,
          adminStatusNoStore,
          adminStatusBody,
          forbiddenActionProbes,
          outOfBoundsParamProbes,
          liveAction,
          ui: {
            consoleVisible,
            sectionsVisible,
            rootCaDownloadLinkPresent,
            liveShutdownButtonCount,
            newPageErrors: afterPageErrors - beforePageErrors,
            newConsoleErrors: afterConsoleErrors - beforeConsoleErrors,
          },
        });

        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "subsystem-diagnostics-host-admin");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });

      // 18. Detached Host-Admin Extended Round-Trip & Zero-docker.sock Isolation Proof (v4.2.0+, ORNL/oscar#177)
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "security",
        action: "verify detached Host-Admin extended actions (host-health-refresh, archive-status, archive-hold-list, reversible hold round-trip), UI recent-tasks history, and zero-docker.sock container isolation",
        target: `${V420_ENDPOINTS.hostAdminAction}, /health?tab=infrastructure, and oscar container mounts`,
        expected:
          "when host agent is active, host-health-refresh, archive-status, archive-hold-list (and reversible archive-hold-create/release when eligible generation exists) succeed with 0 unredacted secrets and appear in host-admin-recent-tasks UI; on Linux SSH targets, /var/run/docker.sock does not exist inside the oscar container",
      }, async () => {
        const sshOptsForLinux = (): string[] => [
          "-o", "BatchMode=yes",
          "-o", "StrictHostKeyChecking=yes",
          "-o", "ConnectTimeout=10",
          ...sshMuxOptions(this.config.oscarSshTarget ?? "", this.config.sshIdentityFile),
          ...(this.config.sshIdentityFile
            ? ["-o", "IdentitiesOnly=yes", "-i", this.config.sshIdentityFile]
            : []),
        ];
        const isLinuxSshTarget = Boolean(
          this.config.oscarSshTarget && !isWindowsReleasePath(this.config.oscarReleaseDirectory),
        );

        const waitHostAdminIdle = async (): Promise<{agentActive: boolean; hostAdminEnabled: boolean; busy: boolean}> => {
          let last = {agentActive: false, hostAdminEnabled: false, busy: false};
          await poll(
            async () => {
              const stRes = await page.context().request.get(this.viewerUrl(V420_ENDPOINTS.hostAdminStatus), {
                headers: {Accept: "application/json"},
              });
              const body: unknown = stRes.status() === 200 ? await stRes.json().catch(() => null) : null;
              await stRes.dispose();
              const parsed = validateHostAdminStatusPayload(body);
              last = {
                agentActive: parsed.agentActive,
                hostAdminEnabled: parsed.hostAdminEnabled,
                busy: parsed.busy,
              };
              return !parsed.agentActive || !parsed.hostAdminEnabled || !parsed.busy;
            },
            Boolean,
            {timeoutMs: 25_000, intervalMs: 1_000, description: "host-admin bridge idle before extended action"},
          ).catch(() => false);
          return last;
        };

        const runHostAdminAction = async (
          action: string,
          params: Record<string, unknown> = {},
        ): Promise<HostAdminActionRunObservation> => {
          await waitHostAdminIdle();
          const submitRes = await page.context().request.post(this.viewerUrl(V420_ENDPOINTS.hostAdminAction), {
            headers: csrfHeaders,
            data: {action, params},
          });
          const submitStatus = submitRes.status();
          const submitJson = (submitStatus === 200 || submitStatus === 202)
            ? (await submitRes.json().catch(() => null)) as {requestId?: string} | null
            : null;
          await submitRes.dispose();

          const requestId = typeof submitJson?.requestId === "string" ? submitJson.requestId.trim() : "";
          let resultStatus = 0;
          let resultBody: unknown = null;
          if (requestId) {
            const polled = await poll(
              async () => {
                const res = await page.context().request.get(
                  this.viewerUrl(`${V420_ENDPOINTS.hostAdminResultsPrefix}/${encodeURIComponent(requestId)}`),
                  {headers: {Accept: "application/json"}},
                );
                const st = res.status();
                const body: unknown = st === 200 ? await res.json().catch(() => null) : null;
                await res.dispose();
                if (st === 404) return null;
                if (st !== 200) return {status: st, body};
                const taskState = body && typeof body === "object" && "state" in body
                  ? String((body as {state?: unknown}).state ?? "")
                  : "";
                if (taskState === "SUCCEEDED" || taskState === "FAILED") {
                  return {status: st, body};
                }
                return null;
              },
              (v): v is {status: number; body: unknown} => v !== null,
              {
                timeoutMs: action === "archive-status" || action === "archive-verify" ? 180_000 : 60_000,
                intervalMs: 1_000,
                description: `host-admin ${action} completion`,
              },
            ).catch(() => null);
            if (polled) {
              resultStatus = polled.status;
              resultBody = polled.body;
            }
          }
          return {action, submitStatus, resultStatus, resultBody};
        };

        const bridgeState = await waitHostAdminIdle();
        const actions: HostAdminActionRunObservation[] = [];
        let holdRoundTripExecuted = false;
        let createdHoldId: string | null = null;
        let holdPresentAfterCreate = false;
        let holdReleasedAfterRelease = false;
        let uiRecentTasksVisible = false;
        let uiObservedActions: string[] = [];

        if (bridgeState.agentActive && bridgeState.hostAdminEnabled) {
          actions.push(await runHostAdminAction("host-health-refresh", {}));
          actions.push(await runHostAdminAction("archive-status", {}));
          actions.push(await runHostAdminAction("archive-hold-list", {}));

          // Attempt read-only discovery of a real sealed/active archive generation on Linux SSH targets
          // so archive-hold-create + guaranteed archive-hold-release can be verified reversibly.
          let eligibleGen: {storeKey: string; idScope: number; generation: string} | null = null;
          if (isLinuxSshTarget) {
            try {
              const discoverCmd = [
                "set -eu",
                "pg_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=postgres --format '{{.ID}}' | head -n 1)",
                "test -n \"$pg_cid\"",
                "docker exec \"$pg_cid\" sh -ceu 'psql -U \"${POSTGRES_USER:-oscar}\" -d \"${POSTGRES_DB:-oscar}\" -t -A -F \"|\" -c \"SELECT store_key, id_scope, id FROM oscar_archive_generation WHERE state IN ('\"'\"'SEALED'\"'\"','\"'\"'ACTIVE'\"'\"') ORDER BY (state='\"'\"'SEALED'\"'\"') DESC, id LIMIT 1;\"'",
              ].join("; ");
              const {stdout} = isLocalSshTarget(this.config.oscarSshTarget)
                ? await execFileAsync(
                  "sudo",
                  ["-n", "bash", "-ceu", discoverCmd],
                  {timeout: 15_000, maxBuffer: 256 * 1024, encoding: "utf8"},
                )
                : await execFileAsync(
                  "ssh",
                  [...sshOptsForLinux(), this.config.oscarSshTarget!, `sudo -n bash -ceu '${discoverCmd.replaceAll("'", "'\"'\"'")}'`],
                  {timeout: 15_000, maxBuffer: 256 * 1024, encoding: "utf8"},
                );
              const line = stdout.trim().split(/\r?\n/)[0]?.trim() ?? "";
              const parts = line.split("|");
              if (parts.length === 3) {
                const storeKey = parts[0]!.trim();
                const idScope = Number(parts[1]!.trim());
                const generation = parts[2]!.trim();
                if (storeKey && Number.isInteger(idScope) && idScope >= 0 && /^[0-9a-f-]{36}$/i.test(generation)) {
                  eligibleGen = {storeKey, idScope, generation};
                }
              }
            } catch {
              eligibleGen = null;
            }
          }

          if (eligibleGen) {
            holdRoundTripExecuted = true;
            const createRun = await runHostAdminAction("archive-hold-create", {
              storeKey: eligibleGen.storeKey,
              idScope: eligibleGen.idScope,
              generation: eligibleGen.generation,
              reason: "Regression reversible legal hold verification",
            });
            actions.push(createRun);
            createdHoldId = extractCreatedHoldId(createRun.resultBody);
            try {
              if (createdHoldId) {
                const listAfterCreate = await runHostAdminAction("archive-hold-list", {});
                actions.push(listAfterCreate);
                const parsedAfterCreate = extractArchiveHoldActiveIds(listAfterCreate.resultBody);
                holdPresentAfterCreate = parsedAfterCreate.activeHoldIds.includes(createdHoldId);
              }
            } finally {
              if (createdHoldId) {
                const releaseRun = await runHostAdminAction("archive-hold-release", {holdId: createdHoldId});
                actions.push(releaseRun);
                const listAfterRelease = await runHostAdminAction("archive-hold-list", {});
                actions.push(listAfterRelease);
                const parsedAfterRelease = extractArchiveHoldActiveIds(listAfterRelease.resultBody);
                holdReleasedAfterRelease = !parsedAfterRelease.activeHoldIds.includes(createdHoldId);
              }
            }
          } else {
            // Fallback when no sealed generation can be discovered (e.g. Windows without SSH or empty archive)
            actions.push(await runHostAdminAction("ups-status", {}));
          }

          // Verify /health?tab=infrastructure renders the completed task history in UI
          await this.goto(page, "/health?tab=infrastructure");
          const consoleEl = page.getByTestId(V420_UI_TESTIDS.hostAdminConsole);
          if (await consoleEl.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}).then(() => true, () => false)) {
            const recentStrip = consoleEl.getByTestId("host-admin-recent-tasks");
            uiRecentTasksVisible = await recentStrip.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false);
            if (uiRecentTasksVisible) {
              const toggle = recentStrip.getByTestId("host-admin-recent-tasks-toggle");
              if ((await toggle.getAttribute("aria-expanded").catch(() => null)) !== "true") {
                await toggle.click().catch(() => undefined);
              }
              await recentStrip.locator("tbody tr").first().waitFor({state: "visible", timeout: 10_000}).catch(() => undefined);
              uiObservedActions = await recentStrip.locator("tbody tr td:first-child").evaluateAll((cells) =>
                cells.map((c) => (c.textContent ?? "").trim()).filter(Boolean),
              ).catch(() => []);
            }
          }
        }

        // Hard security invariant (#177): zero /var/run/docker.sock inside the running oscar container
        let dockerSockCheckExecuted = false;
        let dockerSockPresentInContainer = false;
        let dockerSockMountPresent = false;
        if (isLinuxSshTarget) {
          dockerSockCheckExecuted = true;
          const sockScript = [
            "set -eu",
            "oscar_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=oscar --format '{{.ID}}' | head -n 1)",
            "test -n \"$oscar_cid\"",
            "in_container=$(docker exec \"$oscar_cid\" sh -c 'if [ -e /var/run/docker.sock ] || [ -L /var/run/docker.sock ]; then echo PRESENT; else echo ABSENT; fi')",
            "mounts=$(docker inspect --format '{{range .Mounts}}{{.Source}}->{{.Destination}};{{end}}' \"$oscar_cid\")",
            "printf 'IN_CONTAINER=%s\\nMOUNTS=%s\\n' \"$in_container\" \"$mounts\"",
          ].join("; ");
          const {stdout} = isLocalSshTarget(this.config.oscarSshTarget)
            ? await execFileAsync(
              "sudo",
              ["-n", "bash", "-ceu", sockScript],
              {timeout: 15_000, maxBuffer: 256 * 1024, encoding: "utf8"},
            )
            : await execFileAsync(
              "ssh",
              [...sshOptsForLinux(), this.config.oscarSshTarget!, `sudo -n bash -ceu '${sockScript.replaceAll("'", "'\"'\"'")}'`],
              {timeout: 15_000, maxBuffer: 256 * 1024, encoding: "utf8"},
            );
          const inContainerLine = stdout.split(/\r?\n/).find((l) => l.startsWith("IN_CONTAINER=")) ?? "";
          const mountsLine = stdout.split(/\r?\n/).find((l) => l.startsWith("MOUNTS=")) ?? "";
          dockerSockPresentInContainer = !inContainerLine.endsWith("=ABSENT");
          dockerSockMountPresent = /docker\.sock/i.test(mountsLine);
        }

        const assessment = assessHostAdminExtendedRoundTrip({
          agentActive: bridgeState.agentActive && bridgeState.hostAdminEnabled,
          actions,
          holdRoundTripExecuted,
          createdHoldId,
          holdPresentAfterCreate,
          holdReleasedAfterRelease,
          uiRecentTasksVisible,
          uiObservedActions,
          dockerSockCheckExecuted,
          dockerSockPresentInContainer,
          dockerSockMountPresent,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "subsystem-diagnostics-host-admin-extended");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });

      // 19. /national-view DataGrid & SVG Chart Visual Integrity at 1280x800 and 1920x1080 (v4.2.0+)
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "visual-integrity",
        action: "verify /national-view DataGrid column visibility, zero horizontal page overflow at 1280x800 & 1920x1080, and OperationalAnalyticsPanel SVG chart non-emptiness",
        target: "/national-view (NationalStatsTable, OperatorOversightPanel, OperationalAnalyticsPanel, FleetBenchmarkPanel)",
        expected:
          "critical NationalStatsTable data-field columns are visible with 0 horizontal page overflow at 1280x800 and 1920x1080 across all tabs, and OperationalAnalyticsPanel SVG renders >0 plotted geometries with 0 NaN attributes when totalOccupancies > 0",
      }, async () => {
        const originalViewport = page.viewportSize() ?? {width: 1600, height: 1000};
        const oaRes = await page.context().request.get(
          this.viewerUrl(`${V420_ENDPOINTS.operationalAnalytics}?windowDays=3650&granularity=monthly`),
          {headers: {Accept: "application/json"}},
        );
        const oaJson = oaRes.status() === 200 ? (await oaRes.json().catch(() => null)) as {
          siteSummary?: {totalOccupancies?: number};
        } | null : null;
        await oaRes.dispose();
        const totalOccupancies = Number(oaJson?.siteSummary?.totalOccupancies ?? 0) || 0;

        const viewportsToCheck: Array<{label: string; width: number; height: number}> = [
          {label: "1280x800", width: 1280, height: 800},
          {label: "1920x1080", width: 1920, height: 1080},
        ];
        const viewportSamples: ViewportIntegritySample[] = [];
        let chartGeometry: OperationalAnalyticsChartGeometry = {
          totalOccupancies,
          trendSvgFound: false,
          trendSvgWidth: 0,
          trendSvgHeight: 0,
          plottedElementCount: 0,
          nanAttributeCount: 0,
          nanAttributeSamples: [],
        };

        try {
          for (const vp of viewportsToCheck) {
            await page.setViewportSize({width: vp.width, height: vp.height});
            await this.goto(page, "/national-view");
            await page.locator(".MuiDataGrid-root").first().waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
            await sleep(300);

            const gridAudit = await page.evaluate((criticalFields) => {
              const scrollW = document.documentElement.scrollWidth;
              const innerW = window.innerWidth;
              const visibleFields: string[] = [];
              const headers = document.querySelectorAll('.MuiDataGrid-columnHeader[data-field]');
              for (let i = 0; i < headers.length; i++) {
                const el = headers[i] as HTMLElement;
                const field = el.getAttribute("data-field") ?? "";
                const rect = el.getBoundingClientRect();
                if (field && rect.width > 0 && rect.height > 0) {
                  visibleFields.push(field);
                }
              }
              const missing: string[] = [];
              for (let i = 0; i < criticalFields.length; i++) {
                if (!visibleFields.includes(criticalFields[i]!)) {
                  missing.push(criticalFields[i]!);
                }
              }
              return {scrollW, innerW, visibleFields, missing};
            }, [...CRITICAL_NATIONAL_TABLE_FIELDS]);

            const measureTabOverflow = async (tabTestId: string, panelTestId: string): Promise<number> => {
              const tabEl = page.getByTestId(tabTestId);
              if (!(await tabEl.isVisible().catch(() => false))) return 0;
              await tabEl.click();
              await page.getByTestId(panelTestId).waitFor({state: "visible", timeout: this.config.uiTimeoutMs}).catch(() => undefined);
              await sleep(250);
              return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
            };

            const operatorOversightOverflowPx = await measureTabOverflow(
              OPERATOR_ASSESSMENT_UI_TESTIDS.nationalTab,
              "operator-oversight-panel",
            );
            const fleetBenchmarkOverflowPx = await measureTabOverflow(
              V420_UI_TESTIDS.nationalTabFleetBenchmark,
              V420_UI_TESTIDS.fleetBenchmarkPanel,
            );
            const operationalAnalyticsOverflowPx = await measureTabOverflow(
              V420_UI_TESTIDS.nationalTabOperationalAnalytics,
              V420_UI_TESTIDS.operationalAnalyticsPanel,
            );

            // Switch to 10y horizon and inspect trend SVG chart geometry
            const btn10y = page.getByTestId(V420_UI_TESTIDS.analyticsWindow3650);
            if (await btn10y.isVisible().catch(() => false)) {
              await btn10y.click().catch(() => undefined);
              await sleep(400);
            }
            const svgAudit = await page.evaluate(() => {
              const svg = document.querySelector('[data-testid="analytics-trend-chart"] svg') as SVGSVGElement | null;
              if (!svg) {
                return {found: false, width: 0, height: 0, plottedCount: 0, nanCount: 0, nanSamples: [] as string[]};
              }
              const rect = svg.getBoundingClientRect();
              const shapes = svg.querySelectorAll("rect, path, polyline, circle");
              const attrsToCheck = ["x", "y", "width", "height", "cx", "cy", "r", "points", "d", "x1", "y1", "x2", "y2"];
              let nanCount = 0;
              const nanSamples: string[] = [];
              const allNodes = svg.querySelectorAll("*");
              for (let i = 0; i < allNodes.length; i++) {
                const node = allNodes[i]!;
                for (let j = 0; j < attrsToCheck.length; j++) {
                  const attr = attrsToCheck[j]!;
                  const val = node.getAttribute(attr);
                  if (val && /\bNaN\b/i.test(val)) {
                    nanCount++;
                    if (nanSamples.length < 5) {
                      nanSamples.push(`${node.tagName}.${attr}=${val.slice(0, 40)}`);
                    }
                  }
                }
              }
              return {
                found: true,
                width: rect.width,
                height: rect.height,
                plottedCount: shapes.length,
                nanCount,
                nanSamples,
              };
            });

            if (svgAudit.found || !chartGeometry.trendSvgFound) {
              chartGeometry = {
                totalOccupancies,
                trendSvgFound: svgAudit.found,
                trendSvgWidth: svgAudit.width,
                trendSvgHeight: svgAudit.height,
                plottedElementCount: svgAudit.plottedCount,
                nanAttributeCount: svgAudit.nanCount,
                nanAttributeSamples: svgAudit.nanSamples,
              };
            }

            viewportSamples.push({
              viewportLabel: vp.label,
              viewportWidth: gridAudit.innerW,
              documentScrollWidth: gridAudit.scrollW,
              nationalTableFieldsVisible: gridAudit.visibleFields,
              missingCriticalFields: gridAudit.missing,
              operatorOversightOverflowPx,
              fleetBenchmarkOverflowPx,
              operationalAnalyticsOverflowPx,
            });
          }
        } finally {
          await page.setViewportSize(originalViewport).catch(() => undefined);
        }

        const assessment = assessDataGridAndChartIntegrity({
          viewports: viewportSamples,
          chartGeometry,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "national-view-datagrid-chart-integrity");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });
    }

    // v4.3.1+ Diagnostics Label/Metric Integrity, Rendered Telemetry Fidelity & Handheld Mobile Language Selector (#223, #224, #225)
    if (isReleaseAtLeast(this.config.storageExpectedRelease, 4, 3, 1)) {
      await this.check({
        scenario: "subsystem-diagnostics",
        category: "api-contract",
        action: "verify v4.3.1+ friendly offline/historical lane labels, zero stripped REST metric keys, positive active host rateMetric, and rendered /health telemetry fidelity",
        target: `${DIAGNOSTICS_ENDPOINTS.subsystems} and /health?tab=issues`,
        expected: "0 raw urn: labels across indicators/fleetMatrix/mobileUnits, 0 stripped internal metric keys, positive currentRateMetric on active DIAG-HOST-STORAGE-THERMAL, and 0 contradicted SMART/NIC rendered strings",
      }, async () => {
        const integrity = validateDiagnosticsLabelAndMetricIntegrity(probeJson);
        await this.goto(page, "/health?tab=issues");
        const consoleEl = page.getByTestId("diagnostics-console");
        await consoleEl.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        const cardLocators = page.locator('[data-testid^="dtc-card-"]');
        const cardCount = await cardLocators.count();
        const englishCards: DiagnosticsCardUiSample[] = [];
        for (let i = 0; i < cardCount; i++) {
          const card = cardLocators.nth(i);
          if (!(await card.isVisible().catch(() => false))) continue;
          const testId = (await card.getAttribute("data-testid").catch(() => null)) ?? `dtc-card-${i}`;
          const titleLoc = card.getByTestId("dtc-issue-title");
          const headlineText = (await titleLoc.count()) > 0
            ? await titleLoc.first().innerText().catch(() => "")
            : await card.locator("summary").first().innerText().catch(() => "");
          const visibleText = await card.innerText().catch(() => "");
          englishCards.push({testId, headlineText, visibleText});
        }
        const fidelity = assessRenderedDiagnosticsTelemetryFidelity(probeJson, englishCards);
        const passed = integrity.valid && fidelity.passed;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "subsystem-diagnostics-v431-fidelity");
        return {
          passed,
          observed: `integrity(${integrity.summary}); fidelity(${fidelity.summary})`,
          evidence,
        };
      });

      await this.check({
        scenario: "subsystem-diagnostics",
        category: "i18n",
        action: "verify handheld mobile Android viewport (360x800) LanguageSelector visibility, >=44x44 touch target, zero AppBar overflow, and LTR/RTL switching",
        target: "/health?tab=issues @ 360x800 (en -> ar -> en)",
        expected: "navbar-language-selector is visible within 360px viewport with >=44x44px touch target, lists >=11 locales, switches cleanly to Arabic RTL (dir=rtl) with 0 AppBar overflow, and restores English LTR",
      }, async () => {
        const originalViewport = page.viewportSize() ?? {width: 1280, height: 720};
        let obs = {
          viewportWidth: 360,
          selectorVisible: false,
          selectorRect: null as {left: number; right: number; width: number; height: number} | null,
          appBarScrollWidth: 0,
          appBarClientWidth: 0,
          menuOptionCount: 0,
          rtlDirAfterArabic: "",
          rtlAppBarScrollWidth: 0,
          rtlAppBarClientWidth: 0,
          ltrDirAfterRestore: "",
        };

        const measureAppBar = () => page.evaluate(() => {
          const header = document.querySelector("header.MuiAppBar-root") as HTMLElement | null;
          if (!header) return {scrollWidth: 0, clientWidth: 0};
          return {scrollWidth: header.scrollWidth, clientWidth: header.clientWidth};
        });

        try {
          await page.setViewportSize({width: 360, height: 800});
          await this.goto(page, "/health?tab=issues");
          const trigger = page.getByTestId("navbar-language-selector");
          await trigger.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          obs.selectorVisible = await trigger.isVisible();
          const box = await trigger.boundingBox();
          if (box) {
            obs.selectorRect = {
              left: box.x,
              right: box.x + box.width,
              width: box.width,
              height: box.height,
            };
          }
          const ltrBar = await measureAppBar();
          obs.appBarScrollWidth = ltrBar.scrollWidth;
          obs.appBarClientWidth = ltrBar.clientWidth;

          await trigger.click();
          const arOption = page.getByTestId("language-option-ar");
          await arOption.waitFor({state: "visible", timeout: 5_000});
          obs.menuOptionCount = await page.locator('[data-testid^="language-option-"]').count();
          await arOption.click();

          await poll(
            () => page.evaluate(() => document.documentElement.dir).catch(() => ""),
            (dir) => dir === "rtl",
            {timeoutMs: 6_000, intervalMs: 100, description: "mobile RTL dir=rtl after selecting Arabic"},
          ).catch(() => undefined);
          obs.rtlDirAfterArabic = await page.evaluate(() => document.documentElement.dir).catch(() => "");
          const rtlBar = await measureAppBar();
          obs.rtlAppBarScrollWidth = rtlBar.scrollWidth;
          obs.rtlAppBarClientWidth = rtlBar.clientWidth;

          await trigger.click();
          const enOption = page.getByTestId("language-option-en");
          await enOption.waitFor({state: "visible", timeout: 5_000});
          await enOption.click();
          await poll(
            () => page.evaluate(() => document.documentElement.dir).catch(() => ""),
            (dir) => dir === "ltr",
            {timeoutMs: 6_000, intervalMs: 100, description: "mobile LTR dir=ltr after restoring English"},
          ).catch(() => undefined);
          obs.ltrDirAfterRestore = await page.evaluate(() => document.documentElement.dir).catch(() => "");
        } finally {
          await page.evaluate(() => {
            window.localStorage.setItem("language", "en");
            document.cookie = "osh-language=en; Path=/; Max-Age=31536000; SameSite=Lax";
            document.documentElement.lang = "en";
            document.documentElement.dir = "ltr";
          }).catch(() => undefined);
          await page.setViewportSize(originalViewport).catch(() => undefined);
        }

        const mobileCheck = assessMobileLanguageSelectorObservation(obs);
        const evidence = mobileCheck.passed
          ? ""
          : await this.screenshotOnFailure(page, "mobile-language-selector-360px");
        return {
          passed: mobileCheck.passed,
          observed: mobileCheck.summary,
          evidence,
        };
      });
    }

    // Air-Gap Zero-External-Request Guard across all subsystem-diagnostics browser visits
    await this.check({
      scenario: "subsystem-diagnostics",
      category: "air-gap",
      action: "verify zero external internet requests during subsystem-diagnostics UI navigation",
      target: this.config.oscarBaseUrl,
      expected: "all browser requests stay within OSCAR_BASE_URL, loopback, inline schemes, or configured federated peer",
    }, async () => {
      const airGap = assessAirGapBrowserRequests(airGapObservedUrls, {
        baseUrl: this.config.oscarBaseUrl,
        allowedOrigins: this.config.oscarFederatedPeerBaseUrl ? [this.config.oscarFederatedPeerBaseUrl] : [],
        allowMapTileHosts: false,
      });
      return {passed: airGap.passed, observed: airGap.summary};
    });
  } finally {
    page.off("request", onAirGapRequest);
    for (const annotationId of createdAnnotationIds) {
      await page.context().request.delete(
        this.viewerUrl(`${DIAGNOSTICS_ENDPOINTS.serviceAnnotations}/${encodeURIComponent(annotationId)}`),
        {headers: csrfHeaders, data: {}},
      ).then((r) => r.dispose()).catch(() => undefined);
    }
    await page.close();
  }
}
