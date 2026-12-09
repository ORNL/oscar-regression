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
import {isWindowsReleasePath} from "../config.js";
import {buildWindowsEncodedDockerCommand} from "../metrics.js";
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
import type {ScenarioRunnerHost} from "./index.js";



export interface VaadinLocatorLike {
  filter(options: {hasText: RegExp}): VaadinLocatorLike;
  first(): VaadinLocatorLike;
  last?(): VaadinLocatorLike;
  count?(): Promise<number>;
  isVisible(): Promise<boolean>;
  click(options?: {timeout?: number}): Promise<void>;
  waitFor(options?: {state?: "visible" | "hidden" | "attached" | "detached"; timeout?: number}): Promise<void>;
}

export interface VaadinPageLike {
  locator(selector: string): VaadinLocatorLike;
}

export interface ClickVaadinSaveAndConfirmOptions {
  /** Per-attempt timeout waiting for the confirmation dialog's Yes button (default 5_000 ms). */
  confirmTimeoutMs?: number;
  /** Maximum number of Save click attempts (default 3). */
  maxAttempts?: number;
  /** Delay between notification dismissal / retries in ms (default 300 ms). */
  retryDelayMs?: number;
  /** Settling delay after clicking Yes in ms (default 500 ms). */
  postConfirmDelayMs?: number;
  /** Injectable wait helper for deterministic unit tests. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * Click Vaadin 8's Admin UI `Save` button and confirm its `Yes` modal dialog with
 * bounded retry resilience against transient `.v-Notification` overlays and post-`Apply Changes`
 * UI busy states.
 */
export async function clickVaadinSaveAndConfirm(
  page: VaadinPageLike,
  options: ClickVaadinSaveAndConfirmOptions = {},
): Promise<{clicked: boolean; attempts: number}> {
  const confirmTimeoutMs = options.confirmTimeoutMs ?? 5_000;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const retryDelayMs = options.retryDelayMs ?? 300;
  const postConfirmDelayMs = options.postConfirmDelayMs ?? 500;
  const wait = options.wait ?? sleep;

  const dismissNotifications = async (): Promise<void> => {
    const notif = page.locator(".v-Notification").first();
    for (let i = 0; i < 3; i++) {
      if (!(await notif.isVisible().catch(() => false))) break;
      await notif.click({timeout: 1_500}).catch(() => undefined);
      await wait(150);
    }
  };

  await dismissNotifications();

  const saveBtn = page.locator(".v-button").filter({hasText: /\bSave\b/i}).first();
  if (!(await saveBtn.isVisible().catch(() => false))) {
    return {clicked: false, attempts: 0};
  }

  const confirmButtons = page.locator(".v-window .v-button").filter({hasText: /\bYes\b/i});
  const confirmYes = typeof confirmButtons.last === "function"
    ? confirmButtons.last()
    : confirmButtons.first();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await dismissNotifications();
    const alreadyOpen = await confirmYes.isVisible().catch(() => false);
    if (!alreadyOpen) {
      await saveBtn.click({timeout: confirmTimeoutMs}).catch(() => undefined);
    }
    const confirmAppeared = await confirmYes
      .waitFor({state: "visible", timeout: confirmTimeoutMs})
      .then(() => true)
      .catch(() => false);
    if (confirmAppeared) {
      const stackedCount = typeof confirmButtons.count === "function"
        ? Math.min(3, Math.max(1, await confirmButtons.count().catch(() => 1)))
        : 1;
      await confirmYes.click({timeout: confirmTimeoutMs});
      // Drain any stacked Vaadin confirmation modals behind the topmost window.
      for (let extra = 1; extra < stackedCount; extra++) {
        await wait(200);
        if (!(await confirmYes.isVisible().catch(() => false))) break;
        await confirmYes.click({timeout: confirmTimeoutMs}).catch(() => undefined);
      }
      if (postConfirmDelayMs > 0) {
        await wait(postConfirmDelayMs);
      }
      return {clicked: true, attempts: attempt};
    }
    if (attempt < maxAttempts) {
      await dismissNotifications();
      await wait(retryDelayMs);
    }
  }

  throw new Error(
    `Vaadin Save confirmation dialog ("Yes") did not appear after ${maxAttempts} Save click attempt(s)`,
  );
}


export async function emlAutoAdjudication(this: ScenarioRunnerHost): Promise<void> {
  if (!this.originalRpmConfig) throw new Error("Original RPM configuration is unavailable");
  const detectMeta: CheckMetadata = {
    scenario: "eml-auto-adjudication",
    category: "eml",
    action: "verify or upload external EML runtime plugin in SensorHub Admin",
    target: "/sensorhub/admin",
    expected: "Services -> OSCAR Service -> EML Plugin Path reports Active EML runtime and never exposes the JAR over HTTP buckets",
  };
  if (this.config.emlWorkflow === "disabled") {
    this.skip(detectMeta, "EML_WORKFLOW=disabled");
    return;
  }

  const quiet = this.emulator.quietConfig(this.originalRpmConfig);
  const page = await this.browser.oscarPage();
  try {
    await this.ensureAlarmMediaBaseline("eml-auto-adjudication");

    await this.goto(page, "/sensorhub/admin");
    const servicesHeader = page.locator(".v-accordion-item-caption").filter({hasText: /Services/i}).first();
    await servicesHeader.waitFor({timeout: this.config.uiTimeoutMs});
    await servicesHeader.click();
    const oscarServiceItem = page.locator(".v-table-cell-wrapper").filter({hasText: /OSCAR Service/i}).first();
    await oscarServiceItem.waitFor({timeout: this.config.uiTimeoutMs});
    await oscarServiceItem.click();

    const emlRow = page.locator("tr.v-formlayout-row").filter({hasText: /EML Plugin Path/i}).first();
    const emlRowPresent = await emlRow.waitFor({timeout: this.config.uiTimeoutMs})
      .then(() => true)
      .catch(() => false);
    if (!emlRowPresent) {
      if (this.config.emlWorkflow === "auto") {
        this.skip(detectMeta, "EML Plugin Path control is not present on this build (auto detection)");
      } else {
        this.reporter.outcome(
          detectMeta.scenario, detectMeta.category, detectMeta.action, detectMeta.target,
          detectMeta.expected, "EML Plugin Path form row is absent", "incorrect", 0,
          await this.screenshotOnFailure(page, "eml-admin-row-missing"),
        );
      }
      return;
    }

    const initialRowText = (await emlRow.innerText()).replace(/\s+/g, " ").trim();
    const alreadyActive = /Active:\s*\S+/i.test(initialRowText);
    if (!this.config.emlPluginPath && !alreadyActive) {
      if (this.config.emlWorkflow === "auto") {
        this.skip(detectMeta, "OSCAR_EML_PLUGIN_PATH is unset and no EML plugin is currently loaded on target");
      } else {
        this.reporter.outcome(
          detectMeta.scenario, detectMeta.category, detectMeta.action, detectMeta.target,
          detectMeta.expected, `OSCAR_EML_PLUGIN_PATH is unset and row shows: ${initialRowText}`, "incorrect", 0,
        );
      }
      return;
    }

    const pluginReady = await this.check({
      ...detectMeta,
    }, async () => {
      if (this.config.emlPluginPath) {
        const expectedFileName = basename(this.config.emlPluginPath);
        const fileInput = emlRow.locator('input[type="file"]').first();
        await fileInput.setInputFiles(this.config.emlPluginPath);
        const uploadBtn = emlRow.locator(".v-upload .v-button").first();
        await uploadBtn.click();
        await poll(
          async () => (await emlRow.innerText()).replace(/\s+/g, " ").trim(),
          text => text.includes(`Active: ${expectedFileName}`) || /Active:\s*\S+/i.test(text),
          {timeoutMs: 30_000, intervalMs: 500, description: "EML plugin upload to activate runtime"},
        );
        // Dismiss any transient Vaadin notification banner if present before clicking Apply Changes / Save.
        const notif = page.locator(".v-Notification").first();
        if (await notif.isVisible().catch(() => false)) {
          await notif.click().catch(() => undefined);
        }
        const applyBtn = page.locator(".v-button").filter({hasText: /Apply Changes/i}).first();
        if (await applyBtn.isVisible().catch(() => false)) {
          await applyBtn.click();
          await sleep(500);
        }
        await clickVaadinSaveAndConfirm(page, {postConfirmDelayMs: 500});
      }

      const updatedRowText = (await emlRow.innerText()).replace(/\s+/g, " ").trim();
      const activeMatched = /Active:\s*\S+/i.test(updatedRowText);

      // Verify private storage isolation: neither /sensorhub/buckets nor /sensorhub/buckets/eml-plugin exposes the JAR.
      const request = page.context().request;
      const [bucketsRoot, emlBucketProbe] = await Promise.all([
        request.get(this.viewerUrl("/sensorhub/buckets")),
        request.get(this.viewerUrl("/sensorhub/buckets/eml-plugin")),
      ]);
      const bucketsRootBody = await bucketsRoot.text().catch(() => "");
      const emlBucketStatus = emlBucketProbe.status();
      await Promise.all([bucketsRoot.dispose(), emlBucketProbe.dispose()]);

      const bucketUnexposed = !/eml-plugin|eml-vm250/i.test(bucketsRootBody) &&
        (emlBucketStatus === 400 || emlBucketStatus === 403 || emlBucketStatus === 404);
      const passed = activeMatched && bucketUnexposed;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "eml-admin-upload-status");
      return {
        passed,
        value: passed,
        observed: `status="${updatedRowText}"; bucketsListingClean=${!/eml-plugin|eml-vm250/i.test(bucketsRootBody)}; emlBucketHTTP=${emlBucketStatus}`,
        evidence,
      };
    });
    if (!pluginReady) return;

    // 1. Distributed NORM alarm -> EML RELEASE -> automatic Code 9999 EML Non-Threat adjudication & Dashboard suppression.
    // NSDDSiteSim's POST /trigger endpoint hardcodes point-source geometry (occ_is_distributed=False),
    // whereas scheduled unique_alarm_probability=1 occupancies honor is_distributed=true and
    // distributed_source_sigma, producing an authentic distributed NORM scan for EML RELEASE.
    await this.ensureAlarmMediaBaseline("eml-auto-adjudication");
    const normWindowStartIso = new Date(Date.now() - 1_000).toISOString();
    await this.emulator.replaceConfig(
      this.config.testRpmId,
      this.emulator.distributedNormAlarmConfig(this.originalRpmConfig),
    );
    await this.waitHealthRpmConnection(page, "online", 60_000);

    let releaseTrigger: AlarmTriggerIdentity | undefined;
    let releaseEventId: string | undefined;
    let releaseHasMarker = false;
    let releaseAdjCommandId = "";

    for (let attempt = 1; attempt <= 3 && !releaseHasMarker; attempt++) {
      const beforeIdle = await this.emulator.waitForStatus(
        this.config.testRpmId,
        status => status.connected_clients >= 1 && status.state === "IDLE",
        "distributed NORM RPM connected and idle before occupancy",
        45_000,
      );
      const initiatedAtEpochMs = Date.now() - 2_000;
      const activeNorm = await this.emulator.waitForStatus(
        this.config.testRpmId,
        status => status.state === "OCCUPIED" &&
          status.occupancy_count > beforeIdle.occupancy_count &&
          status.is_gamma_alarm,
        "distributed NORM gamma alarm occupancy to latch",
        45_000,
      );
      await this.emulator.waitForIdle(this.config.testRpmId, this.config.eventTimeoutMs);
      releaseTrigger = {occupancyCount: activeNorm.occupancy_count, initiatedAtEpochMs};

      // Check if this occupancy evaluated as EML RELEASE (eml-non-threat marker + Code 9999 command ID).
      // If attempt 1 fired before 5s of post-connect GB/NB background accumulated, OSCAR stays connected
      // and attempt 2 immediately captures a full background-primed distributed NORM occupancy.
      const releaseRow = await this.findAlarmRow(page, /Gamma/i, releaseTrigger);
      releaseEventId = await this.resolveAlarmEventUuid(
        page,
        releaseRow,
        "gamma",
        releaseTrigger.occupancyCount,
        "eml-auto-adjudication",
      );
      if (!releaseEventId) throw new Error("Failed to resolve occupancy UUID for distributed NORM gamma alarm");

      const isSyntheticAdjudicationMarker = (id: string): boolean =>
        id === "eml-non-threat" || id === "bulk-adjudicated" || id.startsWith("code:");

      const polledAdjIds = await poll(async () => {
        const obsRes = await page.context().request.get(
          this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(releaseEventId!)}`),
          {headers: {Accept: "application/om+json"}},
        );
        try {
          if (!obsRes.ok()) return [] as string[];
          const obsJson = await obsRes.json() as {
            result?: {adjudicatedIds?: unknown[]};
            properties?: {result?: {adjudicatedIds?: unknown[]}};
          };
          const raw = obsJson.result?.adjudicatedIds ?? obsJson.properties?.result?.adjudicatedIds ?? [];
          return Array.isArray(raw) ? raw.map(v => String(v ?? "").trim()).filter(Boolean) : [];
        } finally {
          await obsRes.dispose();
        }
      }, ids =>
        ids.includes("eml-non-threat") &&
        ids.includes("code:9999") &&
        ids.some(id => !isSyntheticAdjudicationMarker(id)), {
        timeoutMs: 8_000,
        intervalMs: 500,
        description: "EML Non-Threat marker, code:9999 marker, and Code 9999 adjudication command ID on occupancy",
      }).catch(async () => {
        const obsRes = await page.context().request.get(
          this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(releaseEventId!)}`),
          {headers: {Accept: "application/om+json"}},
        );
        try {
          if (!obsRes.ok()) return [] as string[];
          const obsJson = await obsRes.json() as {
            result?: {adjudicatedIds?: unknown[]};
            properties?: {result?: {adjudicatedIds?: unknown[]}};
          };
          const raw = obsJson.result?.adjudicatedIds ?? obsJson.properties?.result?.adjudicatedIds ?? [];
          return Array.isArray(raw) ? raw.map(v => String(v ?? "").trim()).filter(Boolean) : [];
        } finally {
          await obsRes.dispose();
        }
      });

      releaseHasMarker = polledAdjIds.includes("eml-non-threat") && polledAdjIds.includes("code:9999");
      releaseAdjCommandId = polledAdjIds.find(id => !isSyntheticAdjudicationMarker(id)) ?? "";
      if (releaseHasMarker) {
        this.reporter.outcome(
          "eml-auto-adjudication",
          "emulator-control",
          "trigger distributed NORM gamma alarm",
          this.config.testRpmId,
          "distributed NORM occupancy latches gamma alarm and evaluates via EML",
          `attempt=${attempt}; occupancy=${releaseTrigger.occupancyCount}; eventId=${releaseEventId}; adjudicatedIds=${polledAdjIds.join(",")}`,
          "correct",
          0,
        );
        break;
      }
    }

    // Let any already-started scheduled occupancy finish cleanly before stopping the RPM, then
    // return the reserved RPM to quiet mode so no extra scheduled occupancies fire.
    const preQuietStatus = await this.emulator.statusOrNull(this.config.testRpmId);
    if (preQuietStatus?.state === "OCCUPIED") {
      await this.emulator.waitForIdle(this.config.testRpmId, this.config.eventTimeoutMs);
    }
    await this.emulator.replaceConfig(this.config.testRpmId, {
      ...quiet,
      eml_enabled: true,
      eml_collimated: true,
      lane_width: 4.82,
    });
    await this.waitHealthRpmConnection(page, "online", 60_000);

    if (!releaseTrigger || !releaseEventId) {
      throw new Error("Distributed NORM EML test did not produce an occupancy event");
    }
    const confirmedReleaseTrigger = releaseTrigger;
    const confirmedReleaseEventId = releaseEventId;

    // Register every alarm occupancy emitted on the reserved lane during the distributed NORM window
    // (including any scheduled occupancy that fired during initial RPM reconnect or multi-attempt warmup)
    // so the storage-lifecycle orphan-media oracle accounts for every generated MP4 clip.
    const normWindowAlarms = new Map<string, {type: "gamma" | "neutron"; occupancyCount: number}>();
    const releaseObsRes = await page.context().request.get(
      this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(confirmedReleaseEventId)}`),
      {headers: {Accept: "application/om+json"}},
    );
    let occupancyDatastreamId = "";
    try {
      if (releaseObsRes.ok()) {
        const releaseObsJson = await releaseObsRes.json() as {"datastream@id"?: unknown};
        occupancyDatastreamId = String(releaseObsJson["datastream@id"] ?? "").trim();
      }
    } finally {
      await releaseObsRes.dispose();
    }
    if (occupancyDatastreamId) {
      const normWindowEndIso = new Date(Date.now() + 2_000).toISOString();
      const windowObsRes = await page.context().request.get(
        this.viewerUrl(
          `/sensorhub/api/datastreams/${encodeURIComponent(occupancyDatastreamId)}/observations` +
          `?phenomenonTime=${encodeURIComponent(`${normWindowStartIso}/${normWindowEndIso}`)}&limit=50`,
        ),
        {headers: {Accept: "application/om+json"}},
      );
      try {
        if (windowObsRes.ok()) {
          const windowObsJson = await windowObsRes.json() as {
            items?: Array<{
              id?: unknown;
              result?: {occupancyCount?: unknown; gammaAlarm?: unknown; neutronAlarm?: unknown};
            }>;
          };
          for (const item of windowObsJson.items ?? []) {
            const id = String(item.id ?? "").trim();
            const gammaAlarm = Boolean(item.result?.gammaAlarm);
            const neutronAlarm = Boolean(item.result?.neutronAlarm);
            if (!id || (!gammaAlarm && !neutronAlarm)) continue;
            const occCount = Number(item.result?.occupancyCount ?? 0);
            normWindowAlarms.set(id, {
              type: gammaAlarm ? "gamma" : "neutron",
              occupancyCount: Number.isFinite(occCount) ? occCount : 0,
            });
          }
        }
      } finally {
        await windowObsRes.dispose();
      }
    }
    if (!normWindowAlarms.has(confirmedReleaseEventId)) {
      normWindowAlarms.set(confirmedReleaseEventId, {
        type: "gamma",
        occupancyCount: confirmedReleaseTrigger.occupancyCount,
      });
    }
    for (const [alarmId, alarmMeta] of normWindowAlarms) {
      if (this.generatedAlarmMedia.has(alarmId)) continue;
      this.resolvedAlarmEventIds.add(alarmId);
      await this.captureAlarmMedia(
        page,
        alarmId,
        alarmMeta.type,
        alarmMeta.occupancyCount,
        "eml-auto-adjudication",
      );
    }

    await this.check({
      scenario: "eml-auto-adjudication",
      category: "eml",
      action: "auto-adjudicate EML RELEASE alarm with Code 9999 metadata",
      target: confirmedReleaseEventId,
      expected: "occupancy carries adjudicatedIds=['eml-non-threat', <cmdId>], Event Details renders EML Analysis RELEASE + Auto: EML Non-Threat + Code 9999, and ConSys adjudication command status persists EML_METADATA JSON",
    }, async () => {
      await this.goto(page, `/event-details?eventId=${encodeURIComponent(confirmedReleaseEventId)}`);
      const card = page.getByTestId("eml-analysis-card");
      await card.waitFor({timeout: this.config.uiTimeoutMs});
      const decisionText = (await page.getByTestId("eml-decision-chip").innerText()).trim();
      const autoChipVisible = await page.getByTestId("eml-auto-adjudicated-chip").isVisible().catch(() => false);
      const loggedText = await poll(
        () => page.locator("body").innerText(),
        text => /9999/.test(text) && /EML Non-Threat/i.test(text),
        {timeoutMs: 20_000, intervalMs: 500, description: "Logged Adjudications to render Code 9999 EML Non-Threat"},
      ).catch(() => page.locator("body").innerText());

      // Inspect persisted adjudication command status on the lane's adjudicationControl stream for exact EML_METADATA JSON.
      let metadataValid = false;
      let adjObserved = `cmdId=${releaseAdjCommandId || "none"}; status=unmatched`;
      const csRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/api/controlstreams?limit=500"),
      );
      try {
        if (csRes.ok() && releaseAdjCommandId) {
          const csPayload = await csRes.json() as {
            items?: Array<{id?: string; name?: string; inputName?: string}>;
          };
          const allAdjStreams = (csPayload.items ?? []).filter(
            cs => cs.inputName === "adjudicationControl" && cs.id,
          );
          const laneMatched = allAdjStreams.filter(cs =>
            (cs.name ?? "").toLowerCase().startsWith(this.config.testLaneLabel.toLowerCase()),
          );
          const candidateStreams = laneMatched.length > 0 ? laneMatched : allAdjStreams;
          for (const cs of candidateStreams) {
            const statusRes = await page.context().request.get(
              this.viewerUrl(
                `/sensorhub/api/controlstreams/${encodeURIComponent(cs.id!)}` +
                `/commands/${encodeURIComponent(releaseAdjCommandId)}/status` +
                "?statusCode=COMPLETED&format=application/json&offset=0&limit=100",
              ),
            );
            try {
              if (!statusRes.ok()) continue;
              const statusPayload = await statusRes.json() as {
                items?: Array<{results?: Array<{data?: Record<string, unknown>}>}>;
              };
              for (const item of statusPayload.items ?? []) {
                const res = item.results?.[0]?.data;
                if (!res) continue;
                if (res.occupancyObsId === confirmedReleaseEventId) {
                  const code = Number(res.adjudicationCode);
                  const username = String(res.username ?? "");
                  const feedback = String(res.feedback ?? "");
                  const markerIdx = feedback.indexOf("EML_METADATA:");
                  if (markerIdx >= 0) {
                    const parsedMeta = JSON.parse(feedback.slice(markerIdx + "EML_METADATA:".length).trim()) as Record<string, unknown>;
                    metadataValid = code === 9999 &&
                      username === "EML" &&
                      String(res.secondaryInspectionStatus ?? "") === "NONE" &&
                      parsedMeta.disposition === "EML Non-Threat" &&
                      parsedMeta.result === "RELEASE" &&
                      typeof parsedMeta.releaseProbability === "number" &&
                      Number.isFinite(parsedMeta.releaseProbability) &&
                      typeof parsedMeta.investigateProbability === "number" &&
                      Number.isFinite(parsedMeta.investigateProbability) &&
                      typeof parsedMeta.primaryThreshold === "number" &&
                      Number.isFinite(parsedMeta.primaryThreshold) &&
                      typeof parsedMeta.modelId === "string" &&
                      parsedMeta.modelId.length > 0;
                    adjObserved = `cmdId=${releaseAdjCommandId}; user=${username}; code=${code}; secondary=${String(res.secondaryInspectionStatus)}; metaDisposition=${String(parsedMeta.disposition)}; metaResult=${String(parsedMeta.result)}; model=${String(parsedMeta.modelId)}`;
                    if (metadataValid) break;
                  }
                }
              }
            } finally {
              await statusRes.dispose();
            }
            if (metadataValid) break;
          }
        }
      } finally {
        await csRes.dispose();
      }

      const passed = releaseHasMarker && Boolean(releaseAdjCommandId) && decisionText === "RELEASE" &&
        autoChipVisible && /9999/.test(loggedText) && /EML Non-Threat/i.test(loggedText) && metadataValid;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "eml-release-event-details");
      return {
        passed,
        observed: `hasMarker=${releaseHasMarker}; chip=${decisionText}; autoBadge=${autoChipVisible}; ` +
          `loggedCode9999=${/9999/.test(loggedText)}; loggedNonThreat=${/EML Non-Threat/i.test(loggedText)}; ${adjObserved}`,
        evidence,
      };
    });

    await this.check({
      scenario: "eml-auto-adjudication",
      category: "eml",
      action: "suppress EML Non-Threat alarm from Dashboard unadjudicated queue",
      target: `${this.config.testLaneLabel}:${confirmedReleaseTrigger.occupancyCount}`,
      expected: "Dashboard unadjudicated alarm table excludes the auto-adjudicated EML Non-Threat occupancy",
    }, async () => {
      await this.openDashboard(page);
      await this.applyLaneEventFilter(page, "Gamma");
      await page.waitForTimeout(1_500);
      const rows = page.locator(".MuiDataGrid-row").filter({hasText: this.config.testLaneLabel});
      const rowCount = await rows.count();
      let leaked = false;
      for (let i = 0; i < rowCount; i++) {
        const candidate = rows.nth(i);
        const occupancyCount = await candidate.locator('[data-field="occupancyCount"]').innerText().catch(() => "");
        const startTime = await candidate.locator('[data-field="startTime"]').innerText().catch(() => "");
        const text = await candidate.innerText().catch(() => "");
        if (alarmRowMatchesTrigger({occupancyCount, startTime, text}, /Gamma/i, confirmedReleaseTrigger)) {
          leaked = true;
          break;
        }
      }
      const evidence = !leaked ? "" : await this.screenshotOnFailure(page, "eml-dashboard-suppression-leak");
      return {
        passed: !leaked,
        observed: `reservedLaneDashboardRows=${rowCount}; occupancy ${confirmedReleaseTrigger.occupancyCount} leaked=${leaked}`,
        evidence,
      };
    });

    await this.check({
      scenario: "eml-auto-adjudication",
      category: "eml",
      action: "query EML Non-Threat alarms via Event Log Advanced Filters",
      target: "Event Log (Adjudicated = EML Non-Threat)",
      expected: "filtering Lane ID + Adjudicated = EML Non-Threat returns the auto-adjudicated occupancy",
    }, async () => {
      await this.goto(page, "/event-log");
      await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
      await page.getByRole("button", {name: /advanced filters/i}).first().click();
      const dialog = page.getByRole("dialog", {name: /advanced filters/i});
      await dialog.waitFor({timeout: this.config.uiTimeoutMs});
      await dialog.getByRole("button", {name: /clear all/i}).click();

      // Condition 1: Lane ID = testLaneLabel
      await dialog.getByRole("button", {name: /add condition/i}).click();
      const boxes = dialog.getByRole("combobox");
      await boxes.nth(1).click();
      await page.getByRole("option", {name: "Lane ID", exact: true}).click();
      await boxes.nth(3).click();
      await page.getByRole("option", {name: this.config.testLaneLabel, exact: true}).click();

      // Condition 2: Adjudicated = EML Non-Threat
      await dialog.getByRole("button", {name: /add condition/i}).click();
      await boxes.nth(4).click();
      await page.getByRole("option", {name: "Adjudicated", exact: true}).click();
      await boxes.nth(6).click();
      await page.getByRole("option", {name: "EML Non-Threat", exact: true}).click();

      await dialog.getByRole("button", {name: /apply filters/i}).click();
      await dialog.waitFor({state: "hidden"});

      const matchedOccupancies = await poll(async () => {
        const rows = page.locator(".MuiDataGrid-row");
        const count = await rows.count();
        const occs: string[] = [];
        for (let i = 0; i < count; i++) {
          occs.push((await rows.nth(i).locator('[data-field="occupancyCount"]').innerText().catch(() => "")).trim());
        }
        return occs;
      }, occs => occs.includes(String(confirmedReleaseTrigger.occupancyCount)), {
        timeoutMs: 30_000,
        intervalMs: 500,
        description: `Event Log EML Non-Threat filter to return occupancy ${confirmedReleaseTrigger.occupancyCount}`,
      }).catch(() => [] as string[]);

      const passed = matchedOccupancies.includes(String(confirmedReleaseTrigger.occupancyCount));
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "eml-event-log-filter-failed");
      return {
        passed,
        observed: `matchedOccupancies=${matchedOccupancies.join(",") || "none"}`,
        evidence,
      };
    });

    await this.check({
      scenario: "eml-auto-adjudication",
      category: "eml",
      action: "query EML Non-Threat alarms via Event Log Adjudication Code = Code 9999",
      target: "Event Log (Adjudication Code = Code 9999: EML Non-Threat)",
      expected: "filtering Lane ID + Adjudication Code = Code 9999: EML Non-Threat returns the auto-adjudicated occupancy",
    }, async () => {
      await page.getByRole("button", {name: /advanced filters/i}).first().click();
      const dialog = page.getByRole("dialog", {name: /advanced filters/i});
      await dialog.waitFor({timeout: this.config.uiTimeoutMs});
      await dialog.getByRole("button", {name: /clear all/i}).click();

      await dialog.getByRole("button", {name: /add condition/i}).click();
      const boxes = dialog.getByRole("combobox");
      await boxes.nth(1).click();
      await page.getByRole("option", {name: "Lane ID", exact: true}).click();
      await boxes.nth(3).click();
      await page.getByRole("option", {name: this.config.testLaneLabel, exact: true}).click();

      await dialog.getByRole("button", {name: /add condition/i}).click();
      await boxes.nth(4).click();
      await page.getByRole("option", {name: "Adjudication Code", exact: true}).click();
      await boxes.nth(6).click();
      await page.getByRole("option", {name: "Code 9999: EML Non-Threat", exact: true}).click();

      await dialog.getByRole("button", {name: /apply filters/i}).click();
      await dialog.waitFor({state: "hidden"});

      const matchedOccupancies = await poll(async () => {
        const rows = page.locator(".MuiDataGrid-row");
        const count = await rows.count();
        const occs: string[] = [];
        for (let i = 0; i < count; i++) {
          occs.push((await rows.nth(i).locator('[data-field="occupancyCount"]').innerText().catch(() => "")).trim());
        }
        return occs;
      }, occs => occs.includes(String(confirmedReleaseTrigger.occupancyCount)), {
        timeoutMs: 30_000,
        intervalMs: 500,
        description: `Event Log Adjudication Code = Code 9999 filter to return occupancy ${confirmedReleaseTrigger.occupancyCount}`,
      }).catch(() => [] as string[]);

      const passed = matchedOccupancies.includes(String(confirmedReleaseTrigger.occupancyCount));
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "eml-adjudication-code-9999-filter-failed");
      return {
        passed,
        observed: `matchedOccupancies=${matchedOccupancies.join(",") || "none"}`,
        evidence,
      };
    });

    // 2. Localized point-source Threat alarm -> EML INVESTIGATE -> remains unadjudicated and surfaces on Dashboard.
    await this.emulator.replaceConfig(
      this.config.testRpmId,
      this.emulator.localizedThreatAlarmConfig(this.originalRpmConfig),
    );
    await this.waitHealthRpmConnection(page, "online", 60_000);
    await sleep(7_500);

    const investigateTrigger = await this.triggerAlarm("gamma", "eml-auto-adjudication");
    if (!investigateTrigger) throw new Error("Localized threat gamma trigger returned no occupancy identity");
    const investigateRow = await this.findAlarmRow(page, /Gamma/i, investigateTrigger);
    const investigateEventId = await this.resolveAlarmEventUuid(
      page,
      investigateRow,
      "gamma",
      investigateTrigger.occupancyCount,
      "eml-auto-adjudication",
    );
    if (!investigateEventId) throw new Error("Failed to resolve occupancy UUID for localized threat gamma alarm");
    await this.captureAlarmMedia(page, investigateEventId, "gamma", investigateTrigger.occupancyCount, "eml-auto-adjudication");

    await this.check({
      scenario: "eml-auto-adjudication",
      category: "eml",
      action: "keep EML INVESTIGATE alarm unadjudicated and visible on Dashboard",
      target: investigateEventId,
      expected: "EML INVESTIGATE leaves adjudicatedIds empty, renders INVESTIGATE on Event Details without Auto badge, and appears on Dashboard",
    }, async () => {
      const obsRes = await page.context().request.get(
        this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(investigateEventId)}`),
        {headers: {Accept: "application/om+json"}},
      );
      let unadjudicated = false;
      try {
        if (obsRes.ok()) {
          const obsJson = await obsRes.json() as {
            result?: {adjudicatedIds?: unknown[]};
            properties?: {result?: {adjudicatedIds?: unknown[]}};
          };
          const adjIds = obsJson.result?.adjudicatedIds ?? obsJson.properties?.result?.adjudicatedIds ?? [];
          unadjudicated = Array.isArray(adjIds) && adjIds.length === 0;
        }
      } finally {
        await obsRes.dispose();
      }

      await this.goto(page, `/event-details?eventId=${encodeURIComponent(investigateEventId)}`);
      const card = page.getByTestId("eml-analysis-card");
      const cardVisible = await card.waitFor({timeout: this.config.uiTimeoutMs}).then(() => true).catch(() => false);
      const decisionText = cardVisible
        ? (await page.getByTestId("eml-decision-chip").innerText().catch(() => "")).trim()
        : "";
      const autoChipVisible = await page.getByTestId("eml-auto-adjudicated-chip").isVisible().catch(() => false);

      await this.openDashboard(page);
      await this.applyLaneEventFilter(page, "Gamma");
      const visibleOnDashboard = await poll(async () => {
        const rows = page.locator(".MuiDataGrid-row").filter({hasText: this.config.testLaneLabel});
        const count = await rows.count();
        for (let i = 0; i < count; i++) {
          const candidate = rows.nth(i);
          const occupancyCount = await candidate.locator('[data-field="occupancyCount"]').innerText().catch(() => "");
          const startTime = await candidate.locator('[data-field="startTime"]').innerText().catch(() => "");
          const text = await candidate.innerText().catch(() => "");
          if (alarmRowMatchesTrigger({occupancyCount, startTime, text}, /Gamma/i, investigateTrigger)) return true;
        }
        return false;
      }, found => found, {
        timeoutMs: 30_000,
        intervalMs: 1_000,
        description: `EML INVESTIGATE occupancy ${investigateTrigger.occupancyCount} to appear on Dashboard`,
      }).catch(() => false);

      const passed = unadjudicated && cardVisible && decisionText === "INVESTIGATE" && !autoChipVisible && visibleOnDashboard;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "eml-investigate-dashboard");
      return {
        passed,
        observed: `unadjudicated=${unadjudicated}; cardVisible=${cardVisible}; chip=${decisionText}; autoBadge=${autoChipVisible}; onDashboard=${visibleOnDashboard}`,
        evidence,
      };
    });
  } finally {
    await this.emulator.replaceConfig(this.config.testRpmId, quiet).catch(error =>
      this.reporter.error("eml-auto-adjudication", "restore-quiet-config", error));
    await page.close();
  }
}



export async function vehicleOcr(this: ScenarioRunnerHost): Promise<void> {
  if (!this.originalRpmConfig) throw new Error("Original RPM configuration is unavailable");
  const adminMeta: CheckMetadata = {
    scenario: "vehicle-ocr",
    category: "ocr",
    action: "enable per-lane Vehicle OCR on reserved lane in SensorHub Admin",
    target: `${this.config.testLaneLabel} (/sensorhub/admin)`,
    expected: "disabled lanes register zero active vehicleOcr datastreams by default; enabling Vehicle OCR on the reserved lane exposes the vehicleOcr datastream",
  };
  if (this.config.vehicleOcrWorkflow === "disabled") {
    this.skip(adminMeta, "VEHICLE_OCR_WORKFLOW=disabled");
    return;
  }

  const quiet = this.emulator.quietConfig(this.originalRpmConfig);
  const page = await this.browser.oscarPage();
  let ocrEnabledByScenario = false;
  let restoreInitialReservedOcrEnabled = false;

  const readConfiguredLiveOcrLaneNames = async (): Promise<Set<string> | null> => {
    const sshTarget = this.config.oscarSshTarget?.trim() ?? "";
    if (!sshTarget || !/^(?:[A-Za-z0-9_.-]+@)?(?:[A-Za-z0-9_.-]+|\[[0-9A-Fa-f:]+\])$/.test(sshTarget)) {
      return null;
    }
    try {
      const linuxReadCmd =
        "docker exec oscar-oscar-1 sh -c 'cat /var/lib/oscar/config.json 2>/dev/null || cat /var/lib/oscar/config/config.json'";
      const remoteReadCmd = isWindowsReleasePath(this.config.oscarReleaseDirectory)
        ? buildWindowsEncodedDockerCommand([
          "docker exec oscar-oscar-1 sh -c 'cat /var/lib/oscar/config.json 2>/dev/null || cat /var/lib/oscar/config/config.json'",
        ])
        : linuxReadCmd;
      const {stdout} = isLocalSshTarget(sshTarget)
        ? await execFileAsync("bash", ["-c", linuxReadCmd], {maxBuffer: 16 * 1024 * 1024, timeout: 15_000})
        : await execFileAsync("ssh", [
          "-o", "BatchMode=yes",
          "-o", "StrictHostKeyChecking=yes",
          "-o", "ConnectTimeout=10",
          ...sshMuxOptions(sshTarget, this.config.sshIdentityFile),
          ...(this.config.sshIdentityFile
            ? ["-o", "IdentitiesOnly=yes", "-i", this.config.sshIdentityFile]
            : []),
          sshTarget,
          remoteReadCmd,
        ], {maxBuffer: 16 * 1024 * 1024, timeout: 15_000});
      const parsed = JSON.parse(stdout) as Array<{
        moduleClass?: unknown;
        name?: unknown;
        ocrConfig?: {enabled?: unknown};
        configuration?: {ocrConfig?: {enabled?: unknown}};
      }>;
      const enabledNames = new Set<string>();
      for (const mod of Array.isArray(parsed) ? parsed : []) {
        if (!String(mod?.moduleClass ?? "").includes("LaneSystem")) continue;
        const isEnabled = Boolean(mod?.ocrConfig?.enabled ?? mod?.configuration?.ocrConfig?.enabled);
        const lowerName = String(mod?.name ?? "").trim().toLowerCase();
        if (isEnabled && lowerName) {
          enabledNames.add(lowerName);
          enabledNames.add(lowerName.replace(/^lane(\d+)$/, "lane-$1"));
        }
      }
      return enabledNames;
    } catch {
      return null;
    }
  };

  const findLaneSystems = async (liveOcrLaneNames: Set<string> | null): Promise<{
    reserved: {systemId: string; uid: string} | null;
    untouchedBaseline: {systemId: string; uid: string} | null;
    liveOcrSystemIds: Set<string>;
  }> => {
    const res = await page.context().request.get(
      this.viewerUrl("/sensorhub/api/systems?searchMembers=true&validTime=latest&limit=500"),
      {headers: {Accept: "application/geo+json, application/json"}},
    );
    try {
      if (!res.ok()) return {reserved: null, untouchedBaseline: null, liveOcrSystemIds: new Set()};
      const json = await res.json() as {
        items?: Array<{
          id?: unknown;
          properties?: {uid?: unknown; name?: unknown};
        }>;
      };
      const expectedLower = this.config.testLaneLabel.toLowerCase();
      let reserved: {systemId: string; uid: string} | null = null;
      let untouchedBaseline: {systemId: string; uid: string} | null = null;
      const liveOcrSystemIds = new Set<string>();
      for (const item of json.items ?? []) {
        const id = String(item.id ?? "").trim();
        const uid = String(item.properties?.uid ?? "").trim();
        const name = String(item.properties?.name ?? "").trim();
        if (!id || !uid.includes(":lane:")) continue;
        const lowerName = name.toLowerCase();
        const lowerUid = uid.toLowerCase();
        const uidTail = lowerUid.split(":").pop() ?? "";
        const isLiveOcr = liveOcrLaneNames
          ? (liveOcrLaneNames.has(lowerName) || liveOcrLaneNames.has(uidTail))
          : /:lane-4[1-9]$/i.test(lowerUid);
        if (isLiveOcr) {
          liveOcrSystemIds.add(id);
        }
        if (lowerName === expectedLower || lowerUid.endsWith(`:${expectedLower}`)) {
          reserved = {systemId: id, uid};
        } else if (!untouchedBaseline && !isLiveOcr && (liveOcrLaneNames ? true : (lowerName === "lane01" || lowerUid.endsWith(":lane-01")))) {
          untouchedBaseline = {systemId: id, uid};
        }
      }
      return {reserved, untouchedBaseline, liveOcrSystemIds};
    } finally {
      await res.dispose();
    }
  };

  const listLaneOcrDatastreams = async (
    systemId: string,
    validTime: "now" | "latest",
  ): Promise<Array<{id: string; outputName: string}>> => {
    const res = await page.context().request.get(
      this.viewerUrl(
        `/sensorhub/api/systems/${encodeURIComponent(systemId)}/datastreams?validTime=${validTime}&limit=100`,
      ),
      {headers: {Accept: "application/json"}},
    );
    try {
      if (!res.ok()) return [];
      const json = await res.json() as {items?: Array<{id?: unknown; outputName?: unknown}>};
      return (json.items ?? [])
        .map(item => ({
          id: String(item.id ?? "").trim(),
          outputName: String(item.outputName ?? "").trim(),
        }))
        .filter(item => item.id.length > 0 && item.outputName === "vehicleOcr");
    } finally {
      await res.dispose();
    }
  };

  const selectReservedLaneOcrTab = async (restartAdminApp = false): Promise<Locator | null> => {
    await this.goto(page, restartAdminApp ? "/sensorhub/admin?restartApplication" : "/sensorhub/admin");
    const sensorsHeader = page.locator(".v-accordion-item-caption").filter({hasText: /\bSensors\b/i}).first();
    await sensorsHeader.waitFor({timeout: this.config.uiTimeoutMs});
    const openAccordion = page.locator(".v-accordion-item-open").filter({hasText: /\bSensors\b/i});
    if ((await openAccordion.count()) === 0) {
      await sensorsHeader.click();
    }
    const tableBody = page.locator(".v-accordion-item-open .v-table-body").first();
    await tableBody.waitFor({timeout: this.config.uiTimeoutMs});
    await tableBody.evaluate((el) => { el.scrollTop = 0; });
    await sleep(250);

    const escapedLane = this.config.testLaneLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const laneCell = page.locator(".v-accordion-item-open .v-table-cell-wrapper")
      .filter({hasText: new RegExp(`^\\s*${escapedLane}\\s*$`, "i")})
      .first();
    const laneHeaderLabel = page.locator(".v-label")
      .filter({hasText: new RegExp(`^\\s*${escapedLane}\\s*$`, "i")})
      .first();

    let selectedLane = false;
    for (let step = 0; step < 36; step++) {
      const bodyBox = await tableBody.boundingBox().catch(() => null);
      const cellBox = (await laneCell.count()) > 0
        ? await laneCell.boundingBox().catch(() => null)
        : null;
      if (bodyBox && cellBox && cellBox.height > 0 && cellBox.width > 0) {
        const topInside = cellBox.y >= bodyBox.y + 4;
        const bottomInside = cellBox.y + cellBox.height <= bodyBox.y + bodyBox.height - 4;
        if (topInside && bottomInside) {
          await page.mouse.click(
            cellBox.x + Math.min(40, cellBox.width / 2),
            cellBox.y + cellBox.height / 2,
          );
          const opened = await laneHeaderLabel.waitFor({timeout: 2_500}).then(() => true).catch(() => false);
          if (opened) {
            selectedLane = true;
            break;
          }
          await sleep(200);
          continue;
        }
        const deltaY = !bottomInside
          ? Math.max(80, (cellBox.y + cellBox.height) - (bodyBox.y + bodyBox.height) + 48)
          : Math.min(-80, cellBox.y - bodyBox.y - 48);
        await tableBody.evaluate((el, dy) => {
          el.scrollTop = Math.max(0, el.scrollTop + dy);
        }, deltaY);
        await sleep(250);
        continue;
      }
      const reachedBottom = await tableBody.evaluate((el) => {
        const prev = el.scrollTop;
        el.scrollTop = prev + 420;
        return el.scrollTop === prev;
      });
      await sleep(250);
      if (reachedBottom && (await laneCell.count()) === 0) {
        break;
      }
    }
    if (!selectedLane) {
      throw new Error(`Could not locate and select ${this.config.testLaneLabel} in SensorHub Admin Sensors list`);
    }
    const ocrTab = page.locator(".v-tabsheet-tabitem").filter({hasText: /Vehicle OCR/i}).first();
    const tabVisible = await ocrTab.waitFor({timeout: 10_000}).then(() => true).catch(() => false);
    if (!tabVisible) return null;

    const enableCheckbox = page.locator(".v-tabsheet-content .v-checkbox")
      .filter({hasText: /Enable Vehicle OCR/i})
      .first();
    for (let attempt = 0; attempt < 5; attempt++) {
      const notif = page.locator(".v-Notification").first();
      if (await notif.isVisible().catch(() => false)) {
        await notif.click().catch(() => undefined);
        await sleep(150);
      }
      const caption = ocrTab.locator(".v-caption").first();
      if ((await caption.count()) > 0 && await caption.isVisible().catch(() => false)) {
        await caption.click({timeout: 5_000}).catch(() => undefined);
      } else {
        const tabBox = await ocrTab.boundingBox();
        if (tabBox) {
          await page.mouse.click(tabBox.x + tabBox.width / 2, tabBox.y + tabBox.height / 2);
        }
      }
      const checkboxVisible = await enableCheckbox.waitFor({timeout: 3_000}).then(() => true).catch(() => false);
      if (checkboxVisible) {
        return enableCheckbox;
      }
      await sleep(300);
    }
    return null;
  };

  const setLaneVehicleOcrEnabled = async (
    systemId: string,
    enabled: boolean,
  ): Promise<{supported: boolean; initiallyChecked: boolean | null; checkedAfterSave: boolean | null; streamId: string}> => {
    const enableCheckbox = await selectReservedLaneOcrTab(true);
    if (!enableCheckbox) {
      return {supported: false, initiallyChecked: null, checkedAfterSave: null, streamId: ""};
    }
    const input = enableCheckbox.locator('input[type="checkbox"]').first();
    const initiallyChecked = await input.isChecked();
    if (initiallyChecked !== enabled) {
      await enableCheckbox.locator("label").first().click();
      await poll(
        () => input.isChecked(),
        checked => checked === enabled,
        {timeoutMs: 5_000, intervalMs: 100, description: `Enable Vehicle OCR checkbox=${enabled}`},
      );
    }
    if (enabled) {
      const alarmsOnlyBox = page.locator(".v-tabsheet-content .v-checkbox")
        .filter({hasText: /Alarms Only/i})
        .first();
      if ((await alarmsOnlyBox.count()) > 0) {
        const alarmsOnlyInput = alarmsOnlyBox.locator('input[type="checkbox"]').first();
        if (!(await alarmsOnlyInput.isChecked())) {
          await alarmsOnlyBox.locator("label").first().click();
        }
      }
    }

    const notifBefore = page.locator(".v-Notification").first();
    if (await notifBefore.isVisible().catch(() => false)) {
      await notifBefore.click().catch(() => undefined);
    }

    const applyBtn = page.locator(".v-button").filter({hasText: /Apply Changes/i}).first();
    await applyBtn.waitFor({timeout: this.config.uiTimeoutMs});
    if (enabled) {
      ocrEnabledByScenario = true;
    }
    await applyBtn.click();

    let streamId = "";
    if (enabled) {
      const streams = await poll(
        () => listLaneOcrDatastreams(systemId, "latest"),
        items => items.length > 0,
        {timeoutMs: 30_000, intervalMs: 500, description: `${this.config.testLaneLabel} vehicleOcr datastream registration`},
      );
      streamId = streams[0]?.id ?? "";
    } else {
      await sleep(3_000);
    }

    await clickVaadinSaveAndConfirm(page, {postConfirmDelayMs: 1_000});

    let checkedAfterSave: boolean | null = null;
    const ocrReloadDeadline = Date.now() + 20_000;
    while (Date.now() < ocrReloadDeadline) {
      const reloadedCheckbox = await selectReservedLaneOcrTab(true);
      if (reloadedCheckbox) {
        const reloadedInput = reloadedCheckbox.locator('input[type="checkbox"]').first();
        const isReady = await reloadedInput.isEnabled().catch(() => false);
        checkedAfterSave = await reloadedInput.isChecked().catch(() => null);
        if (isReady && checkedAfterSave === enabled) {
          break;
        }
      }
      await sleep(500);
    }
    return {supported: true, initiallyChecked, checkedAfterSave, streamId};
  };

  let laneSystem: {systemId: string; uid: string} | null = null;
  try {
    await this.ensureAlarmMediaBaseline("vehicle-ocr");
    const liveOcrLaneNames = await readConfiguredLiveOcrLaneNames();
    const discoveredLanes = await findLaneSystems(liveOcrLaneNames);
    laneSystem = discoveredLanes.reserved;
    if (!laneSystem) {
      throw new Error(`Unable to resolve ConSys system ID for ${this.config.testLaneLabel}`);
    }
    const targetLaneSystem = laneSystem;

    // Untouched lanes never register a vehicleOcr datastream; previously tested lanes retain historical
    // datastream metadata for archived observations while publishing zero new observations when disabled.
    let untouchedLaneOcrStreams = 0;
    if (discoveredLanes.untouchedBaseline) {
      const baselineStreams = await listLaneOcrDatastreams(discoveredLanes.untouchedBaseline.systemId, "latest");
      for (const bs of baselineStreams) {
        const histRes = await page.context().request.get(
          this.viewerUrl(`/sensorhub/api/datastreams/${encodeURIComponent(bs.id)}/observations?limit=1`),
          {headers: {Accept: "application/om+json, application/json"}},
        );
        try {
          if (histRes.ok()) {
            const histJson = await histRes.json() as {items?: unknown[]};
            if ((histJson.items ?? []).length === 0) {
              untouchedLaneOcrStreams += 1;
            }
          }
        } finally {
          await histRes.dispose();
        }
      }
    }
    const nonReservedOcrStreamIds: string[] = [];
    const allDsRes = await page.context().request.get(
      this.viewerUrl("/sensorhub/api/datastreams?validTime=latest&limit=2000"),
      {headers: {Accept: "application/json"}},
    );
    try {
      if (allDsRes.ok()) {
        const allDsJson = await allDsRes.json() as {
          items?: Array<{
            id?: unknown;
            outputName?: unknown;
            "system@id"?: unknown;
            "system@link"?: {uid?: unknown};
            system?: {id?: unknown; uid?: unknown};
          }>;
        };
        for (const ds of allDsJson.items ?? []) {
          if (String(ds.outputName ?? "").trim() !== "vehicleOcr") continue;
          const dsId = String(ds.id ?? "").trim();
          const sysId = String(ds["system@id"] ?? ds.system?.id ?? "").trim();
          const sysUid = String(ds["system@link"]?.uid ?? ds.system?.uid ?? "").trim();
          const isActiveBackgroundOcrLane = liveOcrLaneNames
            ? discoveredLanes.liveOcrSystemIds.has(sysId)
            : /:lane-4[1-9]$/i.test(sysUid);
          if (dsId && sysId && sysId !== targetLaneSystem.systemId && !isActiveBackgroundOcrLane) {
            nonReservedOcrStreamIds.push(dsId);
          }
        }
      }
    } finally {
      await allDsRes.dispose();
    }

    let enableOutcome = await setLaneVehicleOcrEnabled(targetLaneSystem.systemId, true);
    if (!enableOutcome.supported) {
      if (this.config.vehicleOcrWorkflow === "auto") {
        this.skip(adminMeta, "Vehicle OCR tab is not present on this build (auto detection)");
      } else {
        this.reporter.outcome(
          adminMeta.scenario, adminMeta.category, adminMeta.action, adminMeta.target,
          adminMeta.expected, "Vehicle OCR configuration tab is absent in SensorHub Admin", "incorrect", 0,
          await this.screenshotOnFailure(page, "vehicle-ocr-tab-missing"),
        );
      }
      return;
    }
    if (enableOutcome.initiallyChecked === true) {
      // Host pre-enables Vehicle OCR on the reserved lane (e.g. 50-lane continuous OCR endurance topology):
      // cycle false -> true to verify the full disable-to-enable transition and restore true on exit.
      restoreInitialReservedOcrEnabled = true;
      await setLaneVehicleOcrEnabled(targetLaneSystem.systemId, false);
      enableOutcome = await setLaneVehicleOcrEnabled(targetLaneSystem.systemId, true);
    }
    ocrEnabledByScenario = true;

    const enabledCheck = await this.check(adminMeta, async () => {
      const passed = untouchedLaneOcrStreams === 0 &&
        enableOutcome.initiallyChecked === false &&
        enableOutcome.checkedAfterSave === true &&
        enableOutcome.streamId.length > 0;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "vehicle-ocr-enable-failed");
      return {
        passed,
        value: enableOutcome.streamId,
        observed: `untouchedLaneOcrStreams=${untouchedLaneOcrStreams}; ` +
          `initiallyChecked=${enableOutcome.initiallyChecked}; ` +
          `checkedAfterSave=${enableOutcome.checkedAfterSave}; vehicleOcrStreamId=${enableOutcome.streamId || "none"}`,
        evidence,
      };
    });
    if (!enabledCheck) return;

    // Ensure the lane's RPM and camera reconnect cleanly after the LaneSystem config update, then configure a
    // 12-second alarm window so cam_50 captures container transits across multi-scene compilation loops.
    await this.emulator.replaceConfig(
      this.config.testRpmId,
      this.emulator.shortAlarmConfig(this.originalRpmConfig, 12),
    );
    await this.waitHealthRpmConnection(page, "online", 60_000);
    await sleep(2_500);

    const triggerWindowStartIso = new Date(Date.now() - 5_000).toISOString();
    let trigger = await this.triggerAlarm("gamma", "vehicle-ocr");
    if (!trigger) throw new Error("Container-transit gamma alarm trigger returned no occupancy identity");

    const alarmRow = await this.findAlarmRow(page, /Gamma/i, trigger);
    const initialEventId = await this.resolveAlarmEventUuid(
      page,
      alarmRow,
      "gamma",
      trigger.occupancyCount,
      "vehicle-ocr",
    );
    if (!initialEventId) throw new Error("Failed to resolve occupancy UUID for container-transit gamma alarm");
    let eventId: string = initialEventId;
    const triggeredEventIds = new Set<string>([initialEventId]);
    await this.captureAlarmMedia(page, eventId, "gamma", trigger.occupancyCount, "vehicle-ocr");

    const expectedContainer = this.config.expectedVehicleOcrContainer;
    const matchesExpectedContainer = (normalizedValue: string): boolean => {
      const clean = normalizedValue.replace(/[^A-Z0-9]/gi, "").toUpperCase();
      if (expectedContainer === "ANY") {
        return /^[A-Z]{3}[UJZR][0-9]{7}$/.test(clean);
      }
      return clean === expectedContainer;
    };

    interface OcrObservationRecord {
      id: string;
      occupancyObsId: string;
      idType: string;
      value: string;
      normalizedValue: string;
      checksumValid: boolean;
      confidence: number;
      readCount: number;
      cameraUid: string;
      evidenceImagePath: string;
    }

    const fetchMatchingOcrObservationsFor = async (targetEventIds: ReadonlySet<string>): Promise<OcrObservationRecord[]> => {
      const windowEndIso = new Date(Date.now() + 60_000).toISOString();
      const params = new URLSearchParams({
        resultTime: `${triggerWindowStartIso}/${windowEndIso}`,
        limit: "50",
      });
      const res = await page.context().request.get(
        this.viewerUrl(
          `/sensorhub/api/datastreams/${encodeURIComponent(enabledCheck)}/observations?${params}`,
        ),
        {headers: {Accept: "application/om+json, application/json"}},
      );
      try {
        if (!res.ok()) return [];
        const json = await res.json() as {
          items?: Array<{
            id?: unknown;
            result?: Record<string, unknown>;
            properties?: {result?: Record<string, unknown>};
          }>;
        };
        const matched: OcrObservationRecord[] = [];
        for (const item of json.items ?? []) {
          const r = item.result ?? item.properties?.result ?? {};
          const obsId = String(r.occupancyObsId ?? "").trim();
          if (!targetEventIds.has(obsId)) continue;
          matched.push({
            id: String(item.id ?? "").trim(),
            occupancyObsId: obsId,
            idType: String(r.idType ?? "").trim(),
            value: String(r.value ?? "").trim(),
            normalizedValue: String(r.normalizedValue ?? "").trim(),
            checksumValid: Boolean(r.checksumValid),
            confidence: Number(r.confidence ?? 0),
            readCount: Number(r.readCount ?? 0),
            cameraUid: String(r.cameraUid ?? "").trim(),
            evidenceImagePath: String(r.evidenceImagePath ?? "").trim(),
          });
        }
        return matched;
      } finally {
        await res.dispose();
      }
    };

    const ocrCandidate = await this.check({
      scenario: "vehicle-ocr",
      category: "ocr",
      action: "recognize ISO 6346 container ID and store JPEG evidence crop on alarm clip",
      target: `${this.config.testLaneLabel}:${trigger.occupancyCount}`,
      expected: `vehicleOcr publishes checksum-valid container candidate (${expectedContainer}) correlated to occupancy with a valid JPEG crop in /sensorhub/buckets/ocr/crops`,
    }, async () => {
      let candidates: OcrObservationRecord[] = [];
      let best: OcrObservationRecord | undefined;
      // Multi-scene container-transit RTSP loops can contain >3-minute non-box-container/plate
      // segments between ISO 6346 container passes; allow up to 10 phase-shifted alarm triggers
      // (exiting immediately on the first valid container match).
      for (let passAttempt = 0; passAttempt < 10; passAttempt++) {
        if (passAttempt > 0) {
          await sleep(3_500);
          const nextTrigger = await this.triggerAlarm("gamma", "vehicle-ocr");
          if (!nextTrigger) break;
          const nextRow = await this.findAlarmRow(page, /Gamma/i, nextTrigger);
          const nextEventId = await this.resolveAlarmEventUuid(
            page,
            nextRow,
            "gamma",
            nextTrigger.occupancyCount,
            "vehicle-ocr",
          );
          if (!nextEventId) break;
          await this.captureAlarmMedia(page, nextEventId, "gamma", nextTrigger.occupancyCount, "vehicle-ocr");
          trigger = nextTrigger;
          eventId = nextEventId;
          triggeredEventIds.add(nextEventId);
        }
        candidates = await poll(
          () => fetchMatchingOcrObservationsFor(triggeredEventIds),
          items => items.some(c => c.idType === "container" && c.checksumValid && matchesExpectedContainer(c.normalizedValue)),
          {
            timeoutMs: passAttempt < 9 ? 20_000 : Math.max(this.config.eventTimeoutMs, 45_000),
            intervalMs: 1_000,
            description: `vehicleOcr ISO 6346 container observation (${expectedContainer}) for occupancies [${[...triggeredEventIds].join(",")}]`,
          },
        ).catch(() => fetchMatchingOcrObservationsFor(triggeredEventIds));

        const validContainer = selectTopOcrContainerCandidate(candidates, matchesExpectedContainer);
        if (validContainer) {
          best = validContainer;
          eventId = validContainer.occupancyObsId;
          break;
        }
        if (candidates[0]) {
          best = candidates[0];
          eventId = candidates[0].occupancyObsId;
        }
      }

      if (!best) {
        return {
          passed: false,
          observed: `0 vehicleOcr observations correlated to occupancyObsId=${eventId}`,
        };
      }

      let nonReservedNewOcrObs = 0;
      const verifyEndIso = new Date(Date.now() + 60_000).toISOString();
      for (const dsId of nonReservedOcrStreamIds) {
        const checkRes = await page.context().request.get(
          this.viewerUrl(
            `/sensorhub/api/datastreams/${encodeURIComponent(dsId)}/observations?resultTime=${encodeURIComponent(`${triggerWindowStartIso}/${verifyEndIso}`)}&limit=5`,
          ),
          {headers: {Accept: "application/om+json, application/json"}},
        );
        try {
          if (checkRes.ok()) {
            const checkJson = await checkRes.json() as {items?: unknown[]};
            nonReservedNewOcrObs += (checkJson.items ?? []).length;
          }
        } finally {
          await checkRes.dispose();
        }
      }

      let cropHttpStatus = 0;
      let cropContentType = "";
      let cropBytes = 0;
      let cropJpegMagic = false;
      if (best.evidenceImagePath) {
        const encodedPath = best.evidenceImagePath
          .split("/")
          .filter(Boolean)
          .map(seg => encodeURIComponent(seg))
          .join("/");
        const cropRes = await page.context().request.get(
          this.viewerUrl(`/sensorhub/buckets/${encodedPath}`),
          {headers: {Accept: "image/jpeg"}},
        );
        try {
          cropHttpStatus = cropRes.status();
          cropContentType = (cropRes.headers()["content-type"] ?? "").toLowerCase();
          if (cropRes.ok()) {
            const buf = await cropRes.body();
            cropBytes = buf.length;
            cropJpegMagic = buf.length >= 4 &&
              buf[0] === 0xff &&
              buf[1] === 0xd8 &&
              buf[buf.length - 2] === 0xff &&
              buf[buf.length - 1] === 0xd9;
          }
        } finally {
          await cropRes.dispose();
        }
      }

      const cropValid = best.evidenceImagePath.startsWith("ocr/crops/") &&
        cropHttpStatus === 200 &&
        cropContentType.includes("image/jpeg") &&
        cropBytes > 500 &&
        cropBytes <= 2 * 1024 * 1024 &&
        cropJpegMagic;

      const passed = best.idType === "container" &&
        best.checksumValid &&
        matchesExpectedContainer(best.normalizedValue) &&
        best.confidence >= 0.5 &&
        best.readCount >= 1 &&
        nonReservedNewOcrObs === 0 &&
        cropValid;

      return {
        passed,
        value: best,
        observed: `normalizedValue=${best.normalizedValue}; idType=${best.idType}; checksumValid=${best.checksumValid}; ` +
          `confidence=${best.confidence.toFixed(3)}; readCount=${best.readCount}; nonReservedNewOcrObs=${nonReservedNewOcrObs}; ` +
          `crop=${best.evidenceImagePath || "none"} ` +
          `(HTTP ${cropHttpStatus}, ${cropContentType || "no-type"}, ${cropBytes} bytes, jpegMagic=${cropJpegMagic})`,
      };
    });

    if (ocrCandidate) {
      let canonicalExpected = ocrCandidate.normalizedValue.replace(/[^A-Z0-9]/gi, "").toUpperCase();
      this.lastRecognizedOcrContainer = canonicalExpected;
      const ocrNotes = `Container OCR regression ${this.reporter.runId.slice(-12)}`;

      await this.check({
        scenario: "vehicle-ocr",
        category: "ocr",
        action: "auto-fill Vehicle ID from OCR chip and submit adjudication on Event Details",
        target: `/event-details?eventId=${eventId}`,
        expected: `Event Details renders OCR suggestion chip (${canonicalExpected}), auto-fills Vehicle ID without manual typing, and persists ${canonicalExpected} in Logged Adjudications`,
      }, async () => {
        await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}`);
        await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});

        const suggestionsBox = page.getByTestId("vehicle-id-ocr-suggestions");
        await suggestionsBox.waitFor({timeout: this.config.uiTimeoutMs});
        const chip = page.getByTestId(`ocr-chip-${canonicalExpected}`);
        const chipVisible = await chip.waitFor({timeout: this.config.uiTimeoutMs}).then(() => true).catch(() => false);

        const vehicleInput = page.getByRole("textbox", {name: "Vehicle ID", exact: true});
        const autoFilledValue = await poll(
          async () => (await vehicleInput.inputValue()).replace(/[^A-Z0-9]/gi, "").toUpperCase(),
          val => val === canonicalExpected || (val.length >= 10 && matchesExpectedContainer(val)),
          {timeoutMs: 15_000, intervalMs: 250, description: `Vehicle ID auto-fill to equal ${canonicalExpected} or a correlated container chip`},
        ).catch(async () => (await vehicleInput.inputValue()).replace(/[^A-Z0-9]/gi, "").toUpperCase());

        let effectiveExpected = canonicalExpected;
        let autoFilledChipVisible = chipVisible;
        if (autoFilledValue && autoFilledValue !== canonicalExpected && matchesExpectedContainer(autoFilledValue)) {
          const altChipVisible = await page.getByTestId(`ocr-chip-${autoFilledValue}`)
            .isVisible()
            .catch(() => false);
          if (altChipVisible) {
            effectiveExpected = autoFilledValue;
            canonicalExpected = autoFilledValue;
            this.lastRecognizedOcrContainer = autoFilledValue;
            autoFilledChipVisible = true;
          }
        }

        const evidenceShot = await this.browser.screenshot(page, "vehicle-ocr-event-details-autofill");

        await this.selectMui(page, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
        await this.selectMui(page, "Secondary Inspection", "NONE");
        await page.getByLabel("Notes").fill(ocrNotes);
        await page.getByRole("button", {name: "Submit", exact: true}).click();
        const confirm = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
        await confirm.waitFor({timeout: this.config.uiTimeoutMs});
        await confirm.getByRole("button", {name: /Confirm & Submit/i}).click();
        await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});

        await page.reload({waitUntil: "domcontentloaded"});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});
        const reloadedBody = await poll(
          () => page.locator("body").innerText(),
          text => text.includes(effectiveExpected) && text.includes(ocrNotes),
          {timeoutMs: 30_000, intervalMs: 500, description: "OCR-adjudicated Vehicle ID and notes after reload"},
        ).catch(() => page.locator("body").innerText());

        const persisted = reloadedBody.includes(effectiveExpected) &&
          reloadedBody.includes(ocrNotes) &&
          /Code 9/i.test(reloadedBody);
        const passed = chipVisible && autoFilledChipVisible && autoFilledValue === effectiveExpected && persisted;
        return {
          passed,
          observed: `chipVisible=${chipVisible}; autoFilled=${autoFilledValue}; expected=${effectiveExpected}; persisted=${persisted}`,
          evidence: evidenceShot,
        };
      });

      // Confirmation re-scan SOP: send the same container back through the lane a second time,
      // verify normalized vehicle-search correlates adjudicated Pass #1 + open OCR Pass #2 with
      // radiation profile traces, open VehiclePassComparisonDialog from Pass #2's related-passes
      // banner, batch-adjudicate open Pass #2, and export consolidated VEHICLE_INCIDENT reports
      // across PDF, CSV, JSON, and XLSX.
      // Use a neutron alarm on confirmation re-scans so EML never auto-releases Pass #2 as EML Non-Threat
      // before VehiclePassComparisonDialog exercises open-alarm batch adjudication.
      let basePassEventId = eventId;
      let rescanWindowStartIso = new Date(Date.now() - 5_000).toISOString();
      const trigger2 = await this.triggerAlarm("neutron", "vehicle-ocr");
      if (!trigger2) throw new Error("Confirmation re-scan neutron alarm trigger returned no occupancy identity");
      const alarmRow2 = await this.findAlarmRow(page, /Neutron/i, trigger2);
      let eventId2 = await this.resolveAlarmEventUuid(
        page,
        alarmRow2,
        "neutron",
        trigger2.occupancyCount,
        "vehicle-ocr",
      );
      if (!eventId2) throw new Error("Failed to resolve occupancy UUID for confirmation re-scan neutron alarm");
      await this.captureAlarmMedia(page, eventId2, "neutron", trigger2.occupancyCount, "vehicle-ocr");

      const fetchOcrForObsId = async (targetObsId: string, winStartIso: string): Promise<OcrObservationRecord[]> => {
        const windowEndIso = new Date(Date.now() + 60_000).toISOString();
        const params = new URLSearchParams({
          resultTime: `${winStartIso}/${windowEndIso}`,
          limit: "50",
        });
        const res = await page.context().request.get(
          this.viewerUrl(
            `/sensorhub/api/datastreams/${encodeURIComponent(enabledCheck)}/observations?${params}`,
          ),
          {headers: {Accept: "application/om+json, application/json"}},
        );
        try {
          if (!res.ok()) return [];
          const json = await res.json() as {
            items?: Array<{
              id?: unknown;
              result?: Record<string, unknown>;
              properties?: {result?: Record<string, unknown>};
            }>;
          };
          const matched: OcrObservationRecord[] = [];
          for (const item of json.items ?? []) {
            const r = item.result ?? item.properties?.result ?? {};
            const obsId = String(r.occupancyObsId ?? "").trim();
            if (obsId !== targetObsId) continue;
            matched.push({
              id: String(item.id ?? "").trim(),
              occupancyObsId: obsId,
              idType: String(r.idType ?? "").trim(),
              value: String(r.value ?? "").trim(),
              normalizedValue: String(r.normalizedValue ?? "").trim(),
              checksumValid: Boolean(r.checksumValid),
              confidence: Number(r.confidence ?? 0),
              readCount: Number(r.readCount ?? 0),
              cameraUid: String(r.cameraUid ?? "").trim(),
              evidenceImagePath: String(r.evidenceImagePath ?? "").trim(),
            });
          }
          return matched;
        } finally {
          await res.dispose();
        }
      };

      await this.check({
        scenario: "vehicle-ocr",
        category: "ocr",
        action: "correlate confirmation re-scan pass, batch-adjudicate in VehiclePassComparisonDialog, and export consolidated VEHICLE_INCIDENT reports",
        target: `${canonicalExpected} (${basePassEventId} -> ${eventId2})`,
        expected: "Confirmation re-scan correlates adjudicated Pass #1 + open OCR Pass #2 with non-zero radiation profile traces, renders related-passes banner + keyboard-focusable comparison dialog, batch-adjudicates Pass #2, and exports valid PDF/CSV/JSON/XLSX VEHICLE_INCIDENT reports",
      }, async () => {
        const pollOrRetriggerRescan = async (
          predicate: (c: OcrObservationRecord) => boolean,
          label: string,
        ): Promise<OcrObservationRecord[]> => {
          for (let attempt = 0; attempt < 6; attempt++) {
            if (attempt > 0) {
              await sleep(3_500);
              rescanWindowStartIso = new Date(Date.now() - 5_000).toISOString();
              const retryTrigger = await this.triggerAlarm("neutron", "vehicle-ocr");
              if (!retryTrigger) break;
              const retryRow = await this.findAlarmRow(page, /Neutron/i, retryTrigger);
              const retryEventId = await this.resolveAlarmEventUuid(
                page,
                retryRow,
                "neutron",
                retryTrigger.occupancyCount,
                "vehicle-ocr",
              );
              if (!retryEventId) break;
              await this.captureAlarmMedia(page, retryEventId, "neutron", retryTrigger.occupancyCount, "vehicle-ocr");
              eventId2 = retryEventId;
            }
            const currentId = eventId2!;
            const found = await poll(
              () => fetchOcrForObsId(currentId, rescanWindowStartIso),
              items => items.some(predicate),
              {
                timeoutMs: attempt < 5 ? 20_000 : Math.max(this.config.eventTimeoutMs, 45_000),
                intervalMs: 1_000,
                description: `${label} for occupancy ${currentId}`,
              },
            ).catch(() => fetchOcrForObsId(currentId, rescanWindowStartIso));
            if (found.some(predicate)) return found;
          }
          return fetchOcrForObsId(eventId2!, rescanWindowStartIso);
        };

        // Track adjudicated base passes by normalized ISO 6346 container ID across rotating multi-clip
        // RTSP playlists so the first container seen twice yields an exact adjudicated Pass #1 + open Pass #2 pair.
        const adjudicatedByContainer = new Map<string, string>([[canonicalExpected, basePassEventId]]);
        let matchedRescanPair = false;
        for (let playlistStep = 0; playlistStep < 6; playlistStep++) {
          const rescanObs = await pollOrRetriggerRescan(
            c => c.idType === "container" &&
              c.checksumValid &&
              matchesExpectedContainer(c.normalizedValue),
            `confirmation re-scan vehicleOcr (${expectedContainer})`,
          );
          const validRescanContainers = rescanObs.filter(
            c => c.idType === "container" && c.checksumValid && matchesExpectedContainer(c.normalizedValue),
          );
          const repeated = validRescanContainers.find(
            c => adjudicatedByContainer.has(c.normalizedValue.replace(/[^A-Z0-9]/gi, "").toUpperCase()),
          );
          if (repeated) {
            const repeatedNorm = repeated.normalizedValue.replace(/[^A-Z0-9]/gi, "").toUpperCase();
            canonicalExpected = repeatedNorm;
            basePassEventId = adjudicatedByContainer.get(repeatedNorm)!;
            this.lastRecognizedOcrContainer = canonicalExpected;
            matchedRescanPair = true;
            break;
          }
          const candidateBest = validRescanContainers[0];
          const candidateNorm = candidateBest
            ? candidateBest.normalizedValue.replace(/[^A-Z0-9]/gi, "").toUpperCase()
            : "";
          if (expectedContainer !== "ANY") {
            throw new Error(`Confirmation re-scan recognized ${candidateNorm || "none"} instead of ${canonicalExpected}`);
          }
          if (candidateNorm && playlistStep < 5) {
            await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId2!)}`);
            await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});
            await page.getByTestId("vehicle-id-ocr-suggestions")
              .waitFor({state: "visible", timeout: Math.min(this.config.uiTimeoutMs, 15_000)})
              .catch(() => {});
            const candChip = page.getByTestId(`ocr-chip-${candidateNorm}`);
            const candChipVisible = await candChip
              .waitFor({state: "visible", timeout: Math.min(this.config.uiTimeoutMs, 10_000)})
              .then(() => true)
              .catch(() => false);
            if (candChipVisible) {
              await candChip.click();
            }
            const vInput = page.getByRole("textbox", {name: "Vehicle ID", exact: true});
            await poll(
              async () => (await vInput.inputValue()).replace(/[^A-Z0-9]/gi, "").toUpperCase(),
              val => val === candidateNorm,
              {timeoutMs: 15_000, intervalMs: 250, description: `Vehicle ID auto-fill to equal ${candidateNorm}`},
            );
            await this.selectMui(page, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
            await this.selectMui(page, "Secondary Inspection", "NONE");
            await page.getByLabel("Notes").fill(ocrNotes);
            await page.getByRole("button", {name: "Submit", exact: true}).click();
            const confirmNext = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
            await confirmNext.waitFor({timeout: this.config.uiTimeoutMs});
            await confirmNext.getByRole("button", {name: /Confirm & Submit/i}).click();
            await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
            adjudicatedByContainer.set(candidateNorm, eventId2!);
          }

          if (playlistStep < 5) {
            rescanWindowStartIso = new Date(Date.now() - 5_000).toISOString();
            const nextRescanTrigger = await this.triggerAlarm("neutron", "vehicle-ocr");
            if (!nextRescanTrigger) throw new Error("Playlist-follow-up confirmation neutron alarm trigger returned no occupancy identity");
            const nextAlarmRow = await this.findAlarmRow(page, /Neutron/i, nextRescanTrigger);
            const nextEventId = await this.resolveAlarmEventUuid(
              page,
              nextAlarmRow,
              "neutron",
              nextRescanTrigger.occupancyCount,
              "vehicle-ocr",
            );
            if (!nextEventId) throw new Error("Failed to resolve occupancy UUID for playlist-follow-up confirmation alarm");
            await this.captureAlarmMedia(page, nextEventId, "neutron", nextRescanTrigger.occupancyCount, "vehicle-ocr");
            eventId2 = nextEventId;
          }
        }
        if (!matchedRescanPair) {
          throw new Error(`Did not observe a repeated checksum-valid container across confirmation re-scan passes (seen: ${[...adjudicatedByContainer.keys()].join(", ")})`);
        }

        const spacedQuery = `${canonicalExpected.slice(0, 4).toLowerCase()} ${canonicalExpected.slice(4, 10)}-${canonicalExpected.slice(10)}`;
        const apiRes = await page.context().request.get(
          this.viewerUrl(
            `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(spacedQuery)}&matchMode=equals&includeProfiles=true&limit=100`,
          ),
          {headers: {Accept: "application/json"}},
        );
        let apiCorrelated = false;
        let profileCount = 0;
        let maxProfileGamma = 0;
        try {
          if (apiRes.ok()) {
            const apiJson = await apiRes.json() as {
              normalizedVehicleId?: unknown;
              passes?: Array<{
                occupancyObsId?: unknown;
                adjudications?: unknown[];
                radiationProfile?: Array<{gammaCounts?: unknown}>;
              }>;
            };
            const passes = Array.isArray(apiJson.passes) ? apiJson.passes : [];
            const p1 = passes.find(p => String(p.occupancyObsId ?? "").trim() === basePassEventId);
            const p2 = passes.find(p => String(p.occupancyObsId ?? "").trim() === eventId2);
            for (const p of passes) {
              if (Array.isArray(p.radiationProfile)) {
                profileCount += p.radiationProfile.length;
                for (const sample of p.radiationProfile) {
                  const g = Number(sample?.gammaCounts ?? 0);
                  if (g > maxProfileGamma) maxProfileGamma = g;
                }
              }
            }
            apiCorrelated =
              String(apiJson.normalizedVehicleId ?? "").trim() === canonicalExpected &&
              Boolean(p1 && Array.isArray(p1.adjudications) && p1.adjudications.length >= 1) &&
              Boolean(p2 && Array.isArray(p2.adjudications) && p2.adjudications.length === 0) &&
              profileCount > 0 &&
              maxProfileGamma > 0;
          }
        } finally {
          await apiRes.dispose();
        }

        await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId2!)}`);
        await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});
        const rescanChip = page.getByTestId(`ocr-chip-${canonicalExpected}`);
        if (await rescanChip.waitFor({timeout: 15_000}).then(() => true).catch(() => false)) {
          await rescanChip.click().catch(() => {});
        }
        const banner = page.getByTestId("vehicle-related-passes-banner");
        await banner.waitFor({state: "visible", timeout: 25_000});
        await page.getByTestId("open-vehicle-pass-comparison").click();

        const compDialog = page.getByTestId("vehicle-pass-comparison-dialog");
        await compDialog.waitFor({state: "visible", timeout: 15_000});
        const tableRegion = compDialog.getByTestId("vehicle-pass-table-region");
        await tableRegion.waitFor({state: "visible", timeout: 15_000});
        const tableFocusable = (await tableRegion.getAttribute("tabindex")) === "0";
        const filmstripVisible = await compDialog.getByTestId("vehicle-visual-filmstrip")
          .waitFor({state: "visible", timeout: 15_000})
          .then(() => true)
          .catch(() => false);

        // Load radiation traces inside comparison dialog and verify non-flatline SVG waveform
        const loadTracesBtn = compDialog.getByTestId("vehicle-load-profiles-btn");
        const profileChart = compDialog.getByTestId("vehicle-profile-chart");
        await loadTracesBtn.or(profileChart).first().waitFor({state: "visible", timeout: 15_000}).catch(() => {});
        if (await loadTracesBtn.isVisible().catch(() => false)) {
          await loadTracesBtn.scrollIntoViewIfNeeded().catch(() => {});
          await loadTracesBtn.click();
          // If an initial-result refresh absorbed the first click before loading began, click once more.
          await sleep(500);
          if (
            !(await profileChart.isVisible().catch(() => false)) &&
            await loadTracesBtn.isVisible().catch(() => false) &&
            await loadTracesBtn.isEnabled().catch(() => false)
          ) {
            await loadTracesBtn.click().catch(() => {});
          }
        }
        let chartDiag = "";
        const chartVisible = await profileChart
          .waitFor({state: "visible", timeout: Math.max(30_000, this.config.eventTimeoutMs)})
          .then(async () => {
            const matched = await poll(
              async () => {
                const polylines = profileChart.locator("svg polyline");
                const polyCount = await polylines.count();
                const circleCount = await profileChart.locator("svg circle").count();
                chartDiag = `poly=${polyCount},circle=${circleCount}`;
                if (polyCount === 0) {
                  return circleCount > 0;
                }
                for (let idx = 0; idx < polyCount; idx += 1) {
                  const ptsAttr = (await polylines.nth(idx).getAttribute("points").catch(() => null)) ?? "";
                  const ys = ptsAttr
                    .trim()
                    .split(/\s+/)
                    .map(pair => Number(pair.split(",")[1]))
                    .filter(v => Number.isFinite(v));
                  if (ys.length > 0 && Math.min(...ys) < 145) {
                    return true;
                  }
                }
                return false;
              },
              ok => ok,
              {timeoutMs: 15_000, intervalMs: 250, description: "non-flatline radiation profile SVG polyline"},
            ).catch(() => false);
            return Boolean(matched);
          })
          .catch((err) => {
            chartDiag = `waitErr=${err instanceof Error ? err.message : String(err)}`;
            return false;
          });

        // Linked/Batch Adjudicate reserved-lane open Pass #2 directly from VehiclePassComparisonDialog
        // while leaving any concurrent continuous-OCR open passes on non-reserved lanes untouched.
        const batchPanel = compDialog.getByTestId("vehicle-batch-adjudication-panel");
        await batchPanel.waitFor({state: "visible", timeout: 15_000});
        const passRows = tableRegion.locator("tbody tr");
        const passRowCount = await passRows.count();
        const reservedLaneRegex = new RegExp(`\\b${this.config.testLaneLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
        for (let rIdx = 0; rIdx < passRowCount; rIdx += 1) {
          const tr = passRows.nth(rIdx);
          const cb = tr.locator('input[type="checkbox"]').first();
          if ((await cb.count()) === 0) continue;
          const rowTxt = await tr.innerText().catch(() => "");
          const isReservedRow = reservedLaneRegex.test(rowTxt);
          const checked = await cb.isChecked().catch(() => false);
          if (!isReservedRow && checked) {
            await cb.click();
          } else if (isReservedRow && !checked) {
            await cb.click();
          }
        }
        const batchAdjLabel = batchPanel.locator("label").filter({hasText: /^Adjudicate$/i}).first();
        await batchAdjLabel.locator("xpath=..").locator(".MuiSelect-select").click();
        const code9Opt = page.locator(".MuiList-root .MuiMenuItem-root:visible")
          .filter({hasText: /Code 9: Authorized Test/i}).first();
        await code9Opt.waitFor({timeout: 10_000});
        await code9Opt.click();
        const batchNotes = `${ocrNotes} (linked re-scan)`;
        await compDialog.getByTestId("vehicle-batch-notes-input").fill(batchNotes);
        await compDialog.getByTestId("vehicle-batch-submit-btn").click();
        await poll(
          async () => {
            const verifyRes = await page.context().request.get(
              this.viewerUrl(
                `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(canonicalExpected)}&matchMode=equals&limit=100`,
              ),
              {headers: {Accept: "application/json"}},
            );
            try {
              if (!verifyRes.ok()) return false;
              const verifyJson = await verifyRes.json() as {
                passes?: Array<{occupancyObsId?: unknown; adjudications?: unknown[]}>;
              };
              const targetPass = (verifyJson.passes ?? []).find(
                p => String(p.occupancyObsId ?? "").trim() === eventId2,
              );
              if (!targetPass || !Array.isArray(targetPass.adjudications) || targetPass.adjudications.length < 1) {
                return false;
              }
            } finally {
              await verifyRes.dispose();
            }
            const panelStillVisible = await batchPanel.isVisible().catch(() => false);
            if (!panelStillVisible) return true;
            const alertVisible = await batchPanel.locator('[role="alert"]').isVisible().catch(() => false);
            return alertVisible;
          },
          ok => ok,
          {timeoutMs: 30_000, intervalMs: 750, description: `batch adjudication completion for ${eventId2}`},
        );

        // Verify 1-click VEHICLE_INCIDENT exports across PDF, CSV, JSON, and XLSX
        const exportSizes: Record<string, number> = {};
        let allFormatsValid = true;
        for (const fmt of ["PDF", "CSV", "JSON", "XLSX"] as const) {
          await compDialog.getByTestId(`vehicle-export-${fmt.toLowerCase()}-btn`).click();
          const links = compDialog.getByTestId("vehicle-exported-report-links");
          await poll(
            async () => (await links.innerText().catch(() => "")),
            txt => txt.includes(`(${fmt})`),
            {timeoutMs: this.config.eventTimeoutMs, intervalMs: 400, description: `VEHICLE_INCIDENT ${fmt} link`},
          );
          const dlHref = await links.locator("a[download]").first().getAttribute("href");
          if (!dlHref) {
            allFormatsValid = false;
            break;
          }
          const dlRes = await page.context().request.get(new URL(dlHref, this.config.oscarBaseUrl).toString());
          try {
            if (!dlRes.ok()) {
              allFormatsValid = false;
              break;
            }
            const buf = await dlRes.body();
            exportSizes[fmt] = buf.length;
            if (fmt === "PDF") {
              if (buf.subarray(0, 4).toString() !== "%PDF") {
                allFormatsValid = false;
              } else {
                const pdfParser = new PDFParse({data: buf});
                try {
                  const pdfParsed = await pdfParser.getText();
                  const pdfTxt = pdfParsed.text.replaceAll(/\s+/g, " ");
                  if (!pdfTxt.includes("Vehicle Incident Report") || /urn:osh:system:/i.test(pdfTxt)) {
                    allFormatsValid = false;
                  }
                } finally {
                  await pdfParser.destroy();
                }
              }
            }
            if (fmt === "XLSX" && (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b)) allFormatsValid = false;
            if (fmt === "CSV") {
              const csvTxt = buf.toString("utf8");
              if (!csvTxt.includes("Pass #") || !csvTxt.includes(canonicalExpected)) allFormatsValid = false;
            }
            if (fmt === "JSON") {
              const parsedJson = JSON.parse(buf.toString("utf8")) as {
                reportType?: unknown;
                passes?: unknown[];
              };
              if (parsedJson.reportType !== "VEHICLE_INCIDENT" || !Array.isArray(parsedJson.passes) || parsedJson.passes.length < 2) {
                allFormatsValid = false;
              }
            }
          } finally {
            await dlRes.dispose();
          }
        }

        const comparisonShot = await this.browser.screenshot(page, "vehicle-ocr-multipass-comparison");
        await compDialog.getByRole("button", {name: /^close$/i}).last().click();
        await compDialog.waitFor({state: "hidden", timeout: 10_000});

        const passed = apiCorrelated && tableFocusable && filmstripVisible && chartVisible && allFormatsValid;
        return {
          passed,
          observed: `apiCorrelated=${apiCorrelated} (profileSamples=${profileCount}); tableTabIndex0=${tableFocusable}; ` +
            `filmstrip=${filmstripVisible}; profileChart=${chartVisible} (${chartDiag}); exports=${JSON.stringify(exportSizes)}`,
          evidence: comparisonShot,
        };
      });
    }

    // Restore Enable Vehicle OCR = false on the reserved lane and record explicit verification.
    const disableOutcome = await this.check({
      scenario: "vehicle-ocr",
      category: "ocr",
      action: "restore reserved lane Vehicle OCR to default disabled state",
      target: `${this.config.testLaneLabel} (/sensorhub/admin)`,
      expected: "Enable Vehicle OCR is saved back to false and reserved lane RPM reconnects online",
    }, async () => {
      const res = await setLaneVehicleOcrEnabled(targetLaneSystem.systemId, false);
      ocrEnabledByScenario = false;
      await this.emulator.replaceConfig(this.config.testRpmId, quiet);
      await this.waitHealthRpmConnection(page, "online", 60_000);
      const passed = res.supported && res.checkedAfterSave === false;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "vehicle-ocr-disable-failed");
      return {
        passed,
        observed: `supported=${res.supported}; checkedAfterSave=${res.checkedAfterSave}; rpmOnline=true`,
        evidence,
      };
    });
    void disableOutcome;
  } finally {
    if (ocrEnabledByScenario && laneSystem) {
      await setLaneVehicleOcrEnabled(laneSystem.systemId, false).catch(error =>
        this.reporter.error("vehicle-ocr", "restore-lane-ocr-disabled", error));
    }
    if (restoreInitialReservedOcrEnabled && laneSystem) {
      await setLaneVehicleOcrEnabled(laneSystem.systemId, true)
        .then(() => this.waitHealthRpmConnection(page, "online", 60_000))
        .catch(error => this.reporter.error("vehicle-ocr", "restore-initial-lane-ocr-enabled", error));
    }
    await this.emulator.replaceConfig(this.config.testRpmId, quiet).catch(error =>
      this.reporter.error("vehicle-ocr", "restore-quiet-config", error));
    await page.close();
  }
}
