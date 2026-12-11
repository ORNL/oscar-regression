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

export class RegressionScenariosBase {

  originalRpmConfig: RpmConfig | undefined;

  originalRpmRunning: boolean | undefined;

  originalRpmStatus: RpmStatus | null | undefined;

  reservedLanePrepared = false;

  pendingCargoUffRestorePayload: Record<string, unknown> | undefined;

  pendingFederationCleanup: (() => Promise<void>) | undefined;

  alarmMediaBaselineCreated = false;

  alarmMediaProbe: StorageProbeClient | undefined;

  alarmCameraUids: string[] | undefined;

  alarmLaneUid: string | undefined;

  readonly generatedAlarmMedia = new Map<string, GeneratedAlarmMedia>();

  readonly resolvedAlarmEventIds = new Set<string>();

  cameraRecordingLogStartedAt: string | undefined;

  readonly retainedBackupExpectations = new Map<string, string>();

  retainedMediaProofDeferred = false;

  backupPreflightCompleted = false;

  storageHealthMediaMetadataVerified = false;

  lastRecognizedOcrContainer: string | undefined;

  stopRequested: () => boolean = () => false;

  activeScenario = "navigation";


  constructor(
    readonly config: SuiteConfig,
    readonly reporter: RunReporter,
    readonly browser: BrowserHarness,
    readonly emulator: RpmEmulatorClient,
    readonly metrics: MetricsSampler,
  ) {}


  setStopRequested(callback: () => boolean): void {
    this.stopRequested = callback;
  }


  selected(scenario: string): boolean {
    return this.config.scenarioFilter.size === 0 || this.config.scenarioFilter.has(scenario);
  }


  fullRunCanSelfSeedRetainedMedia(): boolean {
    return ["full", "3.9.2-release", "3.11.0-release"].includes(this.config.profile) &&
      this.selected("storage-lifecycle") &&
      ["rpm-alarms", "event-uuid", "adjudication", "eml-auto-adjudication", "vehicle-ocr", "cargo-uff"].some(scenario => this.selected(scenario));
  }


  async check<T>(metadata: CheckMetadata, probe: () => Promise<ProbeResult<T>>): Promise<T | undefined> {
    const started = Date.now();
    try {
      const result = await probe();
      const durationMs = Date.now() - started;
      this.reporter.outcome(
        metadata.scenario,
        metadata.category,
        metadata.action,
        metadata.target,
        metadata.expected,
        result.observed,
        result.passed ? "correct" : "incorrect",
        durationMs,
        result.evidence ?? "",
      );
      if (!result.passed) {
        const latest = this.reporter.functional.at(-1);
        const fClass = latest?.failureClass || "PRODUCT_DEFECT";
        const summary = (latest?.observed || "check failed").slice(0, 240);
        process.stdout.write(
          `[check] FAIL [${fClass}] ${metadata.scenario} / ${metadata.action} (${(durationMs / 1_000).toFixed(1)}s): ${summary}\n`,
        );
      }
      return result.value;
    } catch (error) {
      const durationMs = Date.now() - started;
      const errorText = describeError(error);
      this.reporter.outcome(
        metadata.scenario,
        metadata.category,
        metadata.action,
        metadata.target,
        metadata.expected,
        "operation failed",
        "incorrect",
        durationMs,
        "",
        errorText,
      );
      const latest = this.reporter.functional.at(-1);
      const fClass = latest?.failureClass || "PRODUCT_DEFECT";
      const summary = (latest?.error || "operation failed").slice(0, 240);
      process.stdout.write(
        `[check] FAIL [${fClass}] ${metadata.scenario} / ${metadata.action} (${(durationMs / 1_000).toFixed(1)}s): ${summary}\n`,
      );
      this.reporter.error(metadata.scenario, metadata.action, error);
      return undefined;
    }
  }


  skip(metadata: CheckMetadata, reason: string): void {
    this.reporter.outcome(
      metadata.scenario,
      metadata.category,
      metadata.action,
      metadata.target,
      metadata.expected,
      reason,
      "skipped",
      0,
    );
  }


  createStorageProbe(): StorageProbeClient {
    return new StorageProbeClient(this.config, this.reporter.runId, (action, state, durationMs, detail) => {
      this.reporter.setSubstep(this.activeScenario, action, state, durationMs, detail);
      if (state === "started") {
        process.stdout.write(`[substep] ${this.activeScenario} / ${action} started\n`);
      } else if (state === "progress") {
        const secs = typeof durationMs === "number" ? ` (+${(durationMs / 1_000).toFixed(0)}s)` : "";
        process.stdout.write(`[phase] ${this.activeScenario} / ${action}${secs}: ${detail ?? ""}\n`);
      } else if (state === "heartbeat") {
        const mins = typeof durationMs === "number" ? `${(durationMs / 60_000).toFixed(1)}m` : "";
        process.stdout.write(`[still-running] ${this.activeScenario} / ${action} (${mins} elapsed; ${detail ?? "running"})\n`);
      } else {
        const secs = typeof durationMs === "number" ? ` (${(durationMs / 1_000).toFixed(1)}s)` : "";
        process.stdout.write(`[substep] ${this.activeScenario} / ${action} ${state}${secs}\n`);
      }
    });
  }


  async scenario(name: string, operation: () => Promise<void>, force = false): Promise<void> {
    if (!force && !this.selected(name)) return;
    if (this.stopRequested()) return;
    const started = Date.now();
    process.stdout.write(`[scenario] ${name} started\n`);
    this.activeScenario = name;
    this.browser.setScenario(name);
    this.metrics.setPhase(name);
    this.reporter.beginScenario(name);
    try {
      await operation();
    } catch (error) {
      this.reporter.error(name, "scenario", error);
      this.reporter.outcome(
        name,
        "harness",
        "complete scenario",
        name,
        "scenario completes without an unhandled error",
        "unhandled scenario error",
        "incorrect",
        0,
        "",
        describeError(error),
      );
    } finally {
      const durationMs = Date.now() - started;
      const summary = this.reporter.endScenario(name, durationMs);
      process.stdout.write(
        `[scenario] ${name} completed (${summary.correct} correct, ${summary.incorrect} incorrect, ${summary.skipped} skipped, ${summary.durationSeconds.toFixed(1)}s)\n`,
      );
    }
  }


  viewerUrl(path: string): string {
    return new URL(path, `${this.config.oscarBaseUrl}/`).toString();
  }


  healthRow(page: Page): Locator {
    return page.getByTestId(`health-lane-${this.config.testLaneLabel}`);
  }


  dashboardCard(page: Page, laneLabel = this.config.testLaneLabel): Locator {
    return page.getByTestId(`lane-health-card-${laneLabel}`);
  }


  dashboardConnection(
    page: Page,
    kind: DashboardConnectionKind,
    laneLabel = this.config.testLaneLabel,
  ): Locator {
    return page.getByTestId(`lane-health-${laneLabel}-${kind}`);
  }


  dashboardFault(
    page: Page,
    kind: DashboardFaultKind,
    laneLabel = this.config.testLaneLabel,
  ): Locator {
    return page.getByTestId(`lane-health-${laneLabel}-${kind}`);
  }


  async dashboardCameraConnectionTarget(
    page: Page,
    requestedHealthStreamIds: ReadonlySet<string>,
    laneLabel = this.config.testLaneLabel,
  ): Promise<{componentId: string; streamId: string}> {
    const camera = this.dashboardConnection(page, "camera", laneLabel).first();
    const componentId = await camera.getAttribute("data-component-id");
    if (!componentId) {
      throw new Error(`${laneLabel} has no camera component identity`);
    }

    const response = await page.context().request.get(this.viewerUrl(
      `/sensorhub/api/systems/${encodeURIComponent(componentId)}/datastreams?validTime=latest&limit=100`,
    ));
    try {
      if (!response.ok()) {
        throw new Error(`Camera datastream discovery returned HTTP ${response.status()}`);
      }
      const candidates = connectionDataStreamIds(await response.json())
        .filter((streamId) => requestedHealthStreamIds.has(streamId));
      if (candidates.length !== 1) {
        throw new Error(
          `Expected exactly one requested connection datastream for the selected camera (${laneLabel}); found ${candidates.length}`,
        );
      }
      return {componentId, streamId: candidates[0] ?? ""};
    } finally {
      await response.dispose();
    }
  }


  async goto(page: Page, path: string): Promise<number> {
    const url = this.viewerUrl(path);
    return navigateWithBoundedRetry({
      navigate: async () => {
        const response = await page.goto(url, {waitUntil: "domcontentloaded"});
        return response?.status() ?? 0;
      },
      verifyTarget: async () => {
        const request = page.context().request;
        const healthResponse = await request.get(this.viewerUrl("/healthz"));
        try {
          if (healthResponse.status() !== 200) {
            throw new Error(`Viewer health probe returned HTTP ${healthResponse.status()}`);
          }
        } finally {
          await healthResponse.dispose();
        }

        const sessionResponse = await request.get(this.viewerUrl("/session"));
        try {
          if (!sessionResponse.ok()) {
            throw new Error(`Authenticated Viewer session probe returned HTTP ${sessionResponse.status()}`);
          }
          const session = await sessionResponse.json() as {username?: unknown};
          if (session.username !== this.config.oscarUsername) {
            throw new Error("Authenticated Viewer session probe returned the wrong user");
          }
        } finally {
          await sessionResponse.dispose();
        }
      },
      onFirstFailure: (error) => this.reporter.error(
        this.activeScenario,
        "viewer-navigation-retry",
        `GET ${url}: ${describeError(error)}; target probes must pass before one bounded retry`,
        "",
        "warning",
      ),
      wait: sleep,
    });
  }


  async screenshotOnFailure(page: Page, name: string): Promise<string> {
    try { return await this.browser.screenshot(page, name); } catch { return ""; }
  }


  chartCanvasSnapshot(canvas: Locator): Promise<AlarmChartCanvasSnapshot> {
    return canvas.evaluate((element): AlarmChartCanvasSnapshot => {
      const chart = element as HTMLCanvasElement;
      const context = chart.getContext("2d");
      let gammaPlotPixels = 0;
      let neutronPlotPixels = 0;
      let digestHash = 2166136261;
      if (context && chart.width > 0 && chart.height > 0) {
        const pixels = context.getImageData(0, 0, chart.width, chart.height).data;
        // Exclude the title and bottom legend so a colored legend swatch cannot
        // make an empty dataset look live. The remaining band is Chart.js's plot.
        const firstPlotRow = Math.floor(chart.height * 0.15);
        const lastPlotRow = Math.ceil(chart.height * 0.82);
        const lastDigestRow = Math.ceil(chart.height * 0.92);
        const firstPlotColumn = Math.floor(chart.width * 0.05);
        const lastPlotColumn = Math.ceil(chart.width * 0.95);
        for (let y = firstPlotRow; y < lastDigestRow; y++) {
          for (let x = firstPlotColumn; x < lastPlotColumn; x++) {
            const index = (y * chart.width + x) * 4;
            const red = pixels[index] ?? 0;
            const green = pixels[index + 1] ?? 0;
            const blue = pixels[index + 2] ?? 0;
            const alpha = pixels[index + 3] ?? 0;
            if (alpha === 0) continue;
            digestHash = Math.imul(digestHash ^ red, 16777619) >>> 0;
            digestHash = Math.imul(digestHash ^ green, 16777619) >>> 0;
            digestHash = Math.imul(digestHash ^ blue, 16777619) >>> 0;
            if (y < lastPlotRow) {
              if (Math.abs(red - 244) <= 24 && Math.abs(green - 67) <= 24 &&
                Math.abs(blue - 54) <= 24) gammaPlotPixels++;
              if (Math.abs(red - 41) <= 24 && Math.abs(green - 182) <= 24 &&
                Math.abs(blue - 246) <= 24) neutronPlotPixels++;
            }
          }
        }
      }
      const bounds = chart.getBoundingClientRect();
      return {
        width: chart.width,
        height: chart.height,
        clientWidth: bounds.width,
        clientHeight: bounds.height,
        gammaPlotPixels,
        neutronPlotPixels,
        canvasDigest: digestHash.toString(16).padStart(8, "0"),
      };
    });
  }


  async runPendingFederationCleanup(): Promise<void> {
    const cleanup = this.pendingFederationCleanup;
    if (!cleanup) return;
    this.pendingFederationCleanup = undefined;
    try {
      await cleanup();
    } catch (err) {
      this.reporter.error("multi-node-federation", "emergency-federation-cleanup", err);
    }
  }


  async restorePendingCargoUff(): Promise<void> {
    const payload = this.pendingCargoUffRestorePayload;
    if (!payload) return;
    this.pendingCargoUffRestorePayload = undefined;
    let page: Page | undefined;
    try {
      page = await this.browser.oscarPage();
      const res = await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/uff/action"), {
        headers: {"X-Requested-With": "OSCAR-Viewer", "Content-Type": "application/json"},
        data: payload,
      });
      await res.dispose();
    } catch (err) {
      this.reporter.error("cargo-uff", "restore-pre-test-uff-config", err);
    } finally {
      await page?.close().catch(() => {});
    }
  }


  async hardMutationPreflight(): Promise<void> {
    const started = Date.now();
    const page = await this.browser.oscarPage();
    try {
      const rpm = await this.emulator.get(this.config.testRpmId);
      if (!rpm.running) throw new Error(`${this.config.testRpmId} is not running`);
      const status = await this.emulator.status(this.config.testRpmId);
      if (status.connected_clients < 1) {
        throw new Error(`${this.config.testRpmId} has no connected OSCAR client`);
      }
      if (await this.browser.sessionUsername() !== this.config.oscarUsername) {
        throw new Error("OSCAR session identity changed before mutation");
      }
      await this.goto(page, "/health");
      const row = this.healthRow(page);
      await row.waitFor({timeout: this.config.uiTimeoutMs});
      const rowText = await row.innerText();
      if (!/RPM/i.test(rowText) || !/Camera/i.test(rowText)) {
        throw new Error(`${this.config.testLaneLabel} does not expose the expected RPM/camera mapping`);
      }
      this.reporter.outcome(
        "mutation-preflight", "safety", "verify reserved RPM-to-lane mapping",
        `${this.config.testRpmId}:${this.config.testLaneLabel}`,
        "acknowledged emulator RPM exists, is connected, and its Viewer health row exposes RPM/camera telemetry",
        `rpm=${rpm.name}; clients=${status.connected_clients}; health row mapped=true`,
        "correct", Date.now() - started,
      );
    } catch (error) {
      this.reporter.outcome(
        "mutation-preflight", "safety", "verify reserved RPM-to-lane mapping",
        `${this.config.testRpmId}:${this.config.testLaneLabel}`,
        "all mutation safety checks pass", "mutation blocked", "incorrect",
        Date.now() - started, "", describeError(error),
      );
      throw error;
    } finally {
      await page.close();
    }
  }


  /**
   * Ensure Dashboard Lane Status cards are expanded on `/` across both
   * pre-4.1.0 (expanded by default) and 4.1.0+ (collapsed by default behind
   * `collapsed-lane-exception-strip` with 1-click `collapsed-lane-expand-btn`).
   */
  async ensureDashboardLaneStatusExpanded(page: Page): Promise<boolean> {
    const expandBtn = page.getByTestId("collapsed-lane-expand-btn");
    const firstCard = page.locator('[data-testid^="lane-health-card-"]').first();
    const state = await poll(
      async () => {
        if (await firstCard.isVisible().catch(() => false)) return "expanded" as const;
        if (await expandBtn.isVisible().catch(() => false)) return "collapsed" as const;
        return "loading" as const;
      },
      (value) => value !== "loading",
      {
        timeoutMs: this.config.uiTimeoutMs,
        intervalMs: 150,
        description: "Dashboard Lane Status cards or collapsed exception strip to render",
      },
    );
    if (state === "collapsed") {
      await expandBtn.click();
      await firstCard.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      return true;
    }
    return false;
  }


  async openDashboard(page: Page): Promise<Locator> {
    await this.goto(page, "/");
    await this.ensureDashboardLaneStatusExpanded(page);
    const card = this.dashboardCard(page);
    await card.waitFor({timeout: this.config.uiTimeoutMs});
    return card;
  }


  async waitDashboardConnectionState(
    page: Page,
    kind: DashboardConnectionKind,
    state: DashboardConnectionState,
    timeoutMs = 60_000,
  ): Promise<number> {
    await this.openDashboard(page);
    const indicators = this.dashboardConnection(page, kind);
    return poll(
      async () => {
        const count = await indicators.count();
        const states = await Promise.all(Array.from(
          {length: count},
          (_, index) => indicators.nth(index).getAttribute("data-state"),
        ));
        return {count, states};
      },
      (value) => value.count > 0 && value.states.every((valueState) => valueState === state),
      {
        timeoutMs,
        intervalMs: 1_000,
        description: `${this.config.testLaneLabel} dashboard ${kind} indicators to become ${state}`,
      },
    ).then((value) => value.count);
  }


  async waitDashboardFaultState(
    page: Page,
    kind: DashboardFaultKind,
    state: "active" | "unknown" | "clear",
    timeoutMs = 60_000,
  ): Promise<number> {
    await this.openDashboard(page);
    const indicator = this.dashboardFault(page, kind);
    if (state === "clear") {
      return poll(
        () => indicator.count(),
        (count) => count === 0,
        {
          timeoutMs,
          intervalMs: 1_000,
          description: `${this.config.testLaneLabel} dashboard ${kind} indicator to clear`,
        },
      );
    }

    return poll(
      async () => ({count: await indicator.count(), state: await indicator.first().getAttribute("data-state").catch(() => null)}),
      (value) => value.count > 0 && value.state === state,
      {
        timeoutMs,
        intervalMs: 1_000,
        description: `${this.config.testLaneLabel} dashboard ${kind} indicator to become ${state}`,
      },
    ).then((value) => value.count);
  }


  async waitForLiveVideoReady(page: Page, description: string, timeoutMs = 90_000): Promise<void> {
    const video = page.locator("video").first();
    await video.waitFor({timeout: Math.min(timeoutMs, 60_000)});
    let retriedStreamError = false;
    await poll(async () => {
      const errorRetryButton = page.getByTestId("live-video-error").getByRole("button");
      if (!retriedStreamError && await errorRetryButton.isVisible().catch(() => false)) {
        retriedStreamError = true;
        await errorRetryButton.click().catch(() => undefined);
        return false;
      }
      const playButton = page.getByTestId("live-video-preparing").getByRole("button");
      if (await playButton.isVisible().catch(() => false)) {
        await playButton.click().catch(() => undefined);
      }
      return video.evaluate((element: HTMLVideoElement) =>
        element.readyState >= 2 && element.videoWidth > 0 && element.videoHeight > 0,
      ).catch(() => false);
    }, ready => ready, {
      timeoutMs,
      intervalMs: 500,
      description,
    });
  }


  async applyLaneEventFilter(
    page: Page,
    statusOption?: "Gamma" | "Neutron" | "Gamma & Neutron",
    laneLabel: string = this.config.testLaneLabel,
  ): Promise<void> {
    await page.getByRole("button", {name: /advanced filters/i}).first().click();
    const dialog = page.getByRole("dialog", {name: /advanced filters/i});
    await dialog.waitFor();
    await dialog.getByRole("button", {name: /clear all/i}).click();
    await dialog.getByRole("button", {name: /add condition/i}).click();
    const boxes = dialog.getByRole("combobox");
    await boxes.nth(1).click();
    await page.getByRole("option", {name: "Lane ID", exact: true}).click();
    await poll(
      () => boxes.nth(1).innerText(),
      (value) => value.trim() === "Lane ID",
      {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "lane filter field selection"},
    );
    await boxes.nth(3).click();
    await page.getByRole("option", {name: laneLabel, exact: true}).click();
    await poll(
      () => boxes.nth(3).innerText(),
      (value) => value.trim() === laneLabel,
      {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "lane filter value selection"},
    );
    if (statusOption) {
      await dialog.getByRole("button", {name: /add condition/i}).click();
      await boxes.nth(4).click();
      await page.getByRole("option", {name: "Status", exact: true}).click();
      await poll(
        () => boxes.nth(4).innerText(),
        (value) => value.trim() === "Status",
        {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "status filter field selection"},
      );
      await boxes.nth(6).click();
      await page.getByRole("option", {name: statusOption, exact: true}).click();
      // Status defaults to the multi-select "is any of" operator, whose listbox stays open
      // (keeping the underlying dialog aria-hidden) until Escape closes the menu popover.
      if (await page.getByRole("listbox").isVisible().catch(() => false)) {
        await page.keyboard.press("Escape");
      }
      await poll(
        () => boxes.nth(6).innerText(),
        (value) => value.trim() === statusOption,
        {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "status filter value selection"},
      );
    }
    await dialog.getByRole("button", {name: /apply filters/i}).click();
    await dialog.waitFor({state: "hidden"});
  }


  async selectMui(root: Page | Locator, label: string, value?: string): Promise<void> {
    const page = "page" in root ? root.page() : root;
    const labelLocator = root.locator("label").filter({hasText: label}).first();
    await labelLocator.waitFor();
    await labelLocator.locator("xpath=..").locator(".MuiSelect-select").click();
    const options = page.locator(".MuiList-root .MuiMenuItem-root:visible");
    await options.first().waitFor();
    if (value) {
      const exact = page.locator(`.MuiList-root .MuiMenuItem-root[data-value="${value}"]:visible`);
      if (await exact.count()) await exact.first().click();
      else await options.filter({hasText: value}).first().click();
    } else {
      await options.filter({hasNot: page.locator('[data-value="all"]')}).first().click();
    }
  }

  /** Returns true when at least one non-performance check recorded an incorrect outcome. */
  hasFailureSince(previousFailureCount: number): boolean {
    const current = this.reporter.functional.filter((item) => item.status === "incorrect").length;
    return current > previousFailureCount;
  }
}
