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
  assessLiveHlsWanResilience,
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
  LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS,
  LIVE_VIDEO_MAX_STARTUP_MS,
  liveLaneTelemetryChartsAdvancing,
  liveLaneTelemetryChartsRendered,
  MAX_MASTER_PLAYLIST_404_RETRIES,
  normalizeHlsStreamKey,
  operationalViewScopePair,
  parseLiveHlsManifestSegments,
  parseLiveHlsMasterVariants,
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
  assessOperatorAssessmentReports,
  OPERATOR_ASSESSMENT_REPORT_FORMATS,
  OPERATOR_ASSESSMENT_REPORT_TYPE,
  validateOperatorAssessmentReportArtifact,
  type OperatorAssessmentReportFormatObservation,
} from "../operator-assessment.js";
import {
  assessOperationalAnalyticsReports,
  isV420Release,
  OPERATIONAL_ANALYTICS_REPORT_TYPE,
  SUBSYSTEM_HEALTH_REPORT_TYPE,
  V420_REPORT_FORMATS,
  validateOperationalAnalyticsReportArtifact,
  validateSubsystemHealthReportPostMaintenanceJson,
  type V420ReportFormatObservation,
} from "../v420-analytics-and-admin.js";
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
import {selectMultiCameraLaneCandidate} from "../hardening-oracles.js";
import {
  assessShardedBucketAndMediaV2DualRead,
  isV440Release,
  isYearMonthShardedKey,
  stripYearMonthPrefix,
} from "../scada-runtime-oracles.js";
import {execFileAsync, scopedViewIndicatorLocator, ProbeResult, CheckMetadata, ReportCase, ExportedAlarmArtifacts, GeneratedAlarmMedia, MAX_RETAINED_CATALOG_BYTES, parseBoundedJson, parseBoundedEventApiJson, directJournalInventoryValid, DashboardConnectionKind, DashboardConnectionState, DashboardFaultKind, DASHBOARD_FAULT_KINDS, DASHBOARD_FAULT_LABELS, REGRESSION_MEDIA_RETENTION, REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS, REGRESSION_ARCHIVE_RESOURCES, PARQUET_PRIMARY_OUTPUT_NAMES_3_11, PARQUET_PRIMARY_OUTPUT_NAMES_3_12, PARQUET_PRIMARY_OUTPUT_NAMES_4_0, LIVE_ONLY_OUTPUT_NAMES_4_0, PARQUET_PRIMARY_OUTPUT_NAMES, isReleaseAtLeast40, isRelease312, isReleaseAtLeast312, expectedParquetPrimaryOutputNames, expectedLiveOnlyOutputNames, parquetPrimaryOutputNamesMatchRelease, REGRESSION_ARCHIVE_POLICY, SHIPPING_STORAGE_POLICY, isVisible, CargoUffSmbFallbackConfig, buildCargoUffRestorePayload, CargoUffInitialIndexingValidationResult, validateCargoUffInitialIndexingContract} from "./helpers.js";
import type {ScenarioRunnerHost} from "./index.js";



export async function laneVideo(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  let observedM3u8Url = "";
  let primaryMaster404Count = 0;
  const captureM3u8 = (response: Response) => {
    const url = response.url();
    const status = response.status();
    if (status === 404 && /(?:^|\/)master\.m3u8(?:\?|$)/i.test(url)) {
      primaryMaster404Count++;
    }
    if (status === 200 && /\.m3u8(?:\?|$)/i.test(url)) {
      observedM3u8Url = url;
    }
  };
  page.on("response", captureM3u8);
  try {
    await this.goto(page, "/");
    await this.ensureDashboardLaneStatusExpanded(page);
    const laneSection = page.getByTestId("dashboard-widget-laneStatus");
    const laneLabel = laneSection.getByText(this.config.testLaneLabel, {exact: true});
    await laneLabel.first().waitFor({timeout: this.config.uiTimeoutMs});
    if (await laneLabel.count() !== 1) {
      throw new Error(`Expected exactly one dashboard card for ${this.config.testLaneLabel}`);
    }
    primaryMaster404Count = 0;
    await laneLabel.click();
    await page.waitForURL(/\/lane-view/);
    await this.check({
      scenario: "lane-video", category: "telemetry", action: "render lane detail telemetry",
      target: this.config.testLaneLabel, expected: "lane heading, gamma chart, neutron chart, and event table visible",
    }, async () => {
      const heading = await page.getByText(`Lane ID: ${this.config.testLaneLabel}`, {exact: true})
        .isVisible().catch(() => false);
      const gamma = await isVisible(page.locator("#chart-view-gamma"));
      const neutron = await isVisible(page.locator("#chart-view-neutron"));
      const table = await page.locator(".MuiDataGrid-root").count() > 0;
      const passed = heading && gamma && neutron && table;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "lane-detail-components");
      return {passed, observed: `heading=${heading}; gamma=${gamma}; neutron=${neutron}; table=${table}`, evidence};
    });
    await this.check({
      scenario: "lane-video",
      category: "telemetry",
      action: "paint live gamma and neutron datasets after Dashboard navigation",
      target: this.config.testLaneLabel,
      expected: "the Gamma dataset paints red plot pixels and the Neutron dataset paints blue plot pixels, excluding legends",
    }, async () => {
      const gammaCanvas = page.locator("#chart-view-gamma canvas").first();
      const neutronCanvas = page.locator("#chart-view-neutron canvas").first();
      await Promise.all([
        gammaCanvas.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}),
        neutronCanvas.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}),
      ]);
      const readCharts = async () => ({
        gamma: await this.chartCanvasSnapshot(gammaCanvas),
        neutron: await this.chartCanvasSnapshot(neutronCanvas),
      });
      const snapshots = await poll(
        readCharts,
        ({gamma, neutron}) => liveLaneTelemetryChartsRendered(gamma, neutron),
        {
          timeoutMs: 45_000,
          intervalMs: 500,
          description: "live Gamma and Neutron Lane Details datasets to paint",
        },
      ).catch(() => readCharts());
      const passed = liveLaneTelemetryChartsRendered(snapshots.gamma, snapshots.neutron);
      const evidence = passed
        ? ""
        : await this.screenshotOnFailure(page, "lane-detail-live-telemetry");
      return {
        passed,
        observed: `gamma canvas=${snapshots.gamma.width}x${snapshots.gamma.height}; ` +
          `gamma plot pixels=${snapshots.gamma.gammaPlotPixels}; ` +
          `neutron canvas=${snapshots.neutron.width}x${snapshots.neutron.height}; ` +
          `neutron plot pixels=${snapshots.neutron.neutronPlotPixels}`,
        evidence,
      };
    });
    await this.check({
      scenario: "lane-video",
      category: "telemetry",
      action: "advance live gamma and neutron telemetry charts in real time",
      target: this.config.testLaneLabel,
      expected: "both Gamma and Neutron Chart.js canvases actively redraw across 1 Hz telemetry ticks without freezing",
    }, async () => {
      const gammaCanvas = page.locator("#chart-view-gamma canvas").first();
      const neutronCanvas = page.locator("#chart-view-neutron canvas").first();
      const readCharts = async () => ({
        gamma: await this.chartCanvasSnapshot(gammaCanvas),
        neutron: await this.chartCanvasSnapshot(neutronCanvas),
      });
      const initial = await readCharts();
      const subsequent = await poll(
        readCharts,
        (candidate) => liveLaneTelemetryChartsAdvancing(initial, candidate),
        {
          timeoutMs: 15_000,
          intervalMs: 500,
          description: "live Gamma and Neutron charts to advance across 1 Hz telemetry ticks",
        },
      ).catch(() => readCharts());
      const passed = liveLaneTelemetryChartsAdvancing(initial, subsequent);
      const evidence = passed
        ? ""
        : await this.screenshotOnFailure(page, "lane-detail-live-telemetry-frozen");
      return {
        passed,
        observed: `gamma digest=${initial.gamma.canvasDigest}->${subsequent.gamma.canvasDigest}; ` +
          `neutron digest=${initial.neutron.canvasDigest}->${subsequent.neutron.canvasDigest}`,
        evidence,
      };
    });
    await this.check({
      scenario: "lane-video", category: "video", action: "play live camera video",
      target: this.config.testLaneLabel,
      expected: `video reaches readyState >= 2 with non-zero dimensions within ${LIVE_VIDEO_MAX_STARTUP_MS / 1000} seconds with <= ${MAX_MASTER_PLAYLIST_404_RETRIES} master.m3u8 404 retries and advances playback`,
    }, async () => {
      const video = page.locator("video").first();
      const waitStartedAt = Date.now();
      await this.waitForLiveVideoReady(
        page,
        `${this.config.testLaneLabel} live camera video`,
        Math.max(LIVE_VIDEO_MAX_STARTUP_MS, 15_000),
      );
      const startupMs = Date.now() - waitStartedAt;
      const state = await video.evaluate((element: HTMLVideoElement) => ({
        readyState: element.readyState,
        width: element.videoWidth,
        height: element.videoHeight,
        paused: element.paused,
        currentTime: element.currentTime,
      }));
      const laterTime = await poll(
        () => video.evaluate((element: HTMLVideoElement) => element.currentTime),
        (t) => t > state.currentTime,
        {timeoutMs: 3_000, intervalMs: 200, description: `${this.config.testLaneLabel} video currentTime advance`},
      ).catch(() => video.evaluate((element: HTMLVideoElement) => element.currentTime));
      const advanced = laterTime > state.currentTime;
      const passed = assessLiveVideoStartupAndAdvance({
        readyState: state.readyState,
        width: state.width,
        height: state.height,
        paused: state.paused,
        advanced,
        startupMs,
        master404Count: primaryMaster404Count,
      });
      return {
        passed,
        observed: `startupMs=${startupMs}; master404=${primaryMaster404Count}; readyState=${state.readyState}; ${state.width}x${state.height}; paused=${state.paused}; advanced=${advanced}`,
      };
    });
    await this.check({
      scenario: "lane-video",
      category: "video",
      action: "verify multi-viewer HLS lease sharing",
      target: this.config.testLaneLabel,
      expected: "concurrent X-OSCAR-HLS-Viewer leases both serve #EXTM3U with Cache-Control: no-store, heartbeat returns 204, and closing one viewer leaves the second viewer streaming",
    }, async () => {
      if (!observedM3u8Url) {
        throw new Error("No live .m3u8 manifest URL was observed during lane video playback");
      }
      const request = page.context().request;
      const viewerA = `reg-hls-a-${randomUUID().slice(0, 12)}`;
      const viewerB = `reg-hls-b-${randomUUID().slice(0, 12)}`;
      try {
        const [resA, resB] = await Promise.all([
          request.get(observedM3u8Url, {headers: {"X-OSCAR-HLS-Viewer": viewerA}}),
          request.get(observedM3u8Url, {headers: {"X-OSCAR-HLS-Viewer": viewerB}}),
        ]);
        const [bodyA, bodyB] = await Promise.all([resA.text(), resB.text()]);
        const cacheA = resA.headers()["cache-control"] ?? "";
        await Promise.all([resA.dispose(), resB.dispose()]);

        const heartbeatB = await request.get(observedM3u8Url, {
          headers: {"X-OSCAR-HLS-Viewer": viewerB, "X-OSCAR-HLS-Viewer-State": "heartbeat"},
        });
        const heartbeatStatus = heartbeatB.status();
        await heartbeatB.dispose();

        const closeA = await request.get(observedM3u8Url, {
          headers: {"X-OSCAR-HLS-Viewer": viewerA, "X-OSCAR-HLS-Viewer-State": "closing"},
        });
        const closeAStatus = closeA.status();
        await closeA.dispose();

        const postCloseB = await request.get(observedM3u8Url, {
          headers: {"X-OSCAR-HLS-Viewer": viewerB},
        });
        const postCloseBodyB = await postCloseB.text();
        const postCloseStatusB = postCloseB.status();
        await postCloseB.dispose();

        const passed = resA.status() === 200 && resB.status() === 200 &&
          bodyA.includes("#EXTM3U") && bodyB.includes("#EXTM3U") &&
          /no-store/i.test(cacheA) &&
          heartbeatStatus === 204 && closeAStatus === 204 &&
          postCloseStatusB === 200 && postCloseBodyB.includes("#EXTM3U");
        return {
          passed,
          observed: `A=${resA.status()}; B=${resB.status()}; cache=${cacheA || "missing"}; ` +
            `heartbeat=${heartbeatStatus}; closeA=${closeAStatus}; postCloseB=${postCloseStatusB}`,
        };
      } finally {
        await request.get(observedM3u8Url, {
          headers: {"X-OSCAR-HLS-Viewer": viewerA, "X-OSCAR-HLS-Viewer-State": "closing"},
        }).then(r => r.dispose()).catch(() => undefined);
        await request.get(observedM3u8Url, {
          headers: {"X-OSCAR-HLS-Viewer": viewerB, "X-OSCAR-HLS-Viewer-State": "closing"},
        }).then(r => r.dispose()).catch(() => undefined);
      }
    });
    await this.check({
      scenario: "lane-video",
      category: "video",
      action: "verify live HLS playlist depth and non-cacheable segments",
      target: this.config.testLaneLabel,
      expected: "live.m3u8 serves >= 3 #EXTINF segments (RFC 8216) and .ts media segments return HTTP 200 with Cache-Control: no-store",
    }, async () => {
      if (!observedM3u8Url) {
        throw new Error("No live .m3u8 manifest URL was observed during lane video playback");
      }
      const request = page.context().request;
      const probeViewer = `reg-hls-wan-${randomUUID().slice(0, 12)}`;
      try {
        let manifestStatus = 0;
        let manifestCacheControl = "";
        let mediaPlaylistUrl = observedM3u8Url;
        let masterVariants: string[] = [];
        let segmentUris: string[] = [];
        const deadline = Date.now() + 8_000;
        while (Date.now() <= deadline) {
          const manifestRes = await request.get(observedM3u8Url, {
            headers: {"X-OSCAR-HLS-Viewer": probeViewer},
          });
          manifestStatus = manifestRes.status();
          manifestCacheControl = manifestRes.headers()["cache-control"] ?? "";
          const manifestBody = await manifestRes.text();
          await manifestRes.dispose();
          const variants = parseLiveHlsMasterVariants(manifestBody);
          if (manifestStatus === 200 && variants.length > 0) {
            masterVariants = variants;
            const preferredVariant = variants.find((uri) => /(?:^|\/)live\.m3u8(?:\?|$)/i.test(uri)) ?? variants[0]!;
            mediaPlaylistUrl = new URL(preferredVariant, observedM3u8Url).toString();
            const variantRes = await request.get(mediaPlaylistUrl, {
              headers: {"X-OSCAR-HLS-Viewer": probeViewer},
            });
            const variantStatus = variantRes.status();
            const variantCache = variantRes.headers()["cache-control"] ?? "";
            const variantBody = await variantRes.text();
            await variantRes.dispose();
            if (variantStatus !== 200 || !/no-store/i.test(variantCache)) {
              manifestStatus = variantStatus;
              manifestCacheControl = variantCache;
              segmentUris = [];
            } else {
              segmentUris = parseLiveHlsManifestSegments(variantBody);
            }
          } else {
            mediaPlaylistUrl = observedM3u8Url;
            segmentUris = parseLiveHlsManifestSegments(manifestBody);
          }
          if (manifestStatus === 200 && segmentUris.length >= 3) {
            break;
          }
          await page.waitForTimeout(1_000);
        }
        let segmentStatus = 0;
        let segmentCacheControl = "";
        let probedSegment = "";
        if (segmentUris.length > 0) {
          probedSegment = segmentUris[segmentUris.length - 1]!;
          const segmentUrl = new URL(probedSegment, mediaPlaylistUrl).toString();
          const segmentRes = await request.get(segmentUrl, {
            headers: {"X-OSCAR-HLS-Viewer": probeViewer},
          });
          segmentStatus = segmentRes.status();
          segmentCacheControl = segmentRes.headers()["cache-control"] ?? "";
          await segmentRes.dispose();
        }
        const passed = assessLiveHlsWanResilience({
          manifestStatus,
          manifestCacheControl,
          segmentUris,
          segmentStatus,
          segmentCacheControl,
        });
        return {
          passed,
          observed: `manifest=${manifestStatus} (cache=${manifestCacheControl || "missing"}); ` +
            (masterVariants.length ? `variants=${masterVariants.join(",")}; ` : "") +
            `segments=${segmentUris.length}; probed=${probedSegment || "none"}; ` +
            `tsStatus=${segmentStatus} (tsCache=${segmentCacheControl || "missing"})`,
        };
      } finally {
        await request.get(observedM3u8Url, {
          headers: {"X-OSCAR-HLS-Viewer": probeViewer, "X-OSCAR-HLS-Viewer-State": "closing"},
        }).then(r => r.dispose()).catch(() => undefined);
      }
    });
    if (this.config.expectedCameraCount > this.config.expectedLaneCount) {
      await this.check({
        scenario: "lane-video",
        category: "video",
        action: "switch live camera feeds on multi-camera lane",
        target: "multi-camera lane",
        expected: "all configured cameras on the multi-camera lane serve distinct live .m3u8 manifests and decode advancing video frames",
      }, async () => {
        await this.goto(page, "/");
        await this.ensureDashboardLaneStatusExpanded(page);
        const cards = page.locator('[data-testid^="lane-health-card-"]');
        await cards.first().waitFor({timeout: this.config.uiTimeoutMs});
        const allCards = await cards.evaluateAll((nodes) =>
          nodes.map((node) => ({
            name: (node.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""),
            cameraCount: node.querySelectorAll('[data-testid$="-camera"]').length,
          })),
        );
        const selection = selectMultiCameraLaneCandidate(allCards, this.config.expectedOnlineLanes);
        if (selection.scopedWithoutMultiCamera) {
          return {passed: true, observed: selection.reason};
        }
        const multiLane = selection.selected;
        if (!multiLane || multiLane.cameraCount < 2) {
          return {passed: false, observed: selection.reason};
        }
        observedM3u8Url = "";
        await page.getByTestId(`lane-health-card-${multiLane.name}`).getByRole("link").click();
        await page.waitForURL(/\/lane-view/);
        const video = page.locator("video").first();
        const nextCameraButton = page.locator(
          "[data-testid='next-camera-btn'], button:has([data-testid='NavigateNextIcon']), button[aria-label*='Next camera' i]",
        ).first();
        const seenStreamKeys = new Set<string>();
        const feeds: MultiCameraFeedObservation[] = [];

        for (let index = 0; index < multiLane.cameraCount; index++) {
          if (index > 0) {
            observedM3u8Url = "";
            await nextCameraButton.click();
          }
          await poll(
            async () => observedM3u8Url,
            (url) => url.length > 0 && !seenStreamKeys.has(normalizeHlsStreamKey(url)),
            {
              timeoutMs: 30_000,
              intervalMs: 250,
              description: `${multiLane.name} Camera ${index} distinct .m3u8 manifest`,
            },
          );
          const m3u8Url = observedM3u8Url;
          seenStreamKeys.add(normalizeHlsStreamKey(m3u8Url));
          await this.waitForLiveVideoReady(
            page,
            `${multiLane.name} Camera ${index} live video frames`,
            LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS,
          );
          const start = await video.evaluate((el: HTMLVideoElement) => ({
            readyState: el.readyState,
            width: el.videoWidth,
            height: el.videoHeight,
            currentTime: el.currentTime,
          }));
          const later = await poll(
            () => video.evaluate((el: HTMLVideoElement) => el.currentTime),
            (t) => t > start.currentTime,
            {timeoutMs: 3_000, intervalMs: 200, description: `${multiLane.name} Camera ${index} currentTime advance`},
          ).catch(() => video.evaluate((el: HTMLVideoElement) => el.currentTime));
          feeds.push({
            index,
            m3u8Url,
            readyState: start.readyState,
            width: start.width,
            height: start.height,
            advanced: later > start.currentTime,
          });
        }

        const passed = assessMultiCameraFeedCycle(multiLane.cameraCount, feeds);
        const evidence = passed ? "" : await this.screenshotOnFailure(page, `lane-video-multi-camera-${multiLane.name}`);
        return {
          passed,
          observed: `lane=${multiLane.name}; cameras=${multiLane.cameraCount}; ` +
            feeds.map((f) => `cam${f.index}=${f.width}x${f.height}(adv=${f.advanced})`).join("; ") +
            `; distinctM3u8=${seenStreamKeys.size === multiLane.cameraCount}`,
          evidence,
        };
      });
    }
    const extraOnlineLanes = this.config.expectedOnlineLanes.filter(
      (laneName) => laneName !== this.config.testLaneLabel,
    );
    if (extraOnlineLanes.length > 0) {
      await this.check({
        scenario: "lane-video",
        category: "video",
        action: "verify live telemetry and HLS playback across all EXPECTED_ONLINE_LANES",
        target: extraOnlineLanes.join(", "),
        expected: "every additional active lane in EXPECTED_ONLINE_LANES paints live Gamma/Neutron waveforms and decodes advancing live HLS video",
      }, async () => {
        const summaries: string[] = [];
        const failures: string[] = [];
        let evidence = "";
        for (const laneName of extraOnlineLanes) {
          await this.goto(page, "/");
          await this.ensureDashboardLaneStatusExpanded(page);
          const laneCard = page.getByTestId(`lane-health-card-${laneName}`);
          const hasCard = await laneCard.count() > 0;
          if (hasCard) {
            await laneCard.getByRole("link").first().click();
          } else {
            const laneSection = page.getByTestId("dashboard-widget-laneStatus");
            const laneText = laneSection.getByText(laneName, {exact: true});
            if (await laneText.count() === 0) {
              failures.push(`${laneName}: Dashboard card not found`);
              summaries.push(`${laneName}=missing`);
              continue;
            }
            await laneText.first().click();
          }
          await page.waitForURL(/\/lane-view/);
          const gammaCanvas = page.locator("#chart-view-gamma canvas").first();
          const neutronCanvas = page.locator("#chart-view-neutron canvas").first();
          await Promise.all([
            gammaCanvas.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}),
            neutronCanvas.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}),
          ]);
          const snapshots = await poll(
            async () => ({
              gamma: await this.chartCanvasSnapshot(gammaCanvas),
              neutron: await this.chartCanvasSnapshot(neutronCanvas),
            }),
            ({gamma, neutron}) => liveLaneTelemetryChartsRendered(gamma, neutron),
            {
              timeoutMs: 30_000,
              intervalMs: 500,
              description: `${laneName} live Gamma and Neutron telemetry charts`,
            },
          ).catch(async () => ({
            gamma: await this.chartCanvasSnapshot(gammaCanvas),
            neutron: await this.chartCanvasSnapshot(neutronCanvas),
          }));
          const chartsOk = liveLaneTelemetryChartsRendered(snapshots.gamma, snapshots.neutron);
          let videoOk = false;
          let videoDesc = "not-ready";
          try {
            const video = page.locator("video").first();
            const startedAt = Date.now();
            await this.waitForLiveVideoReady(
              page,
              `${laneName} live camera video`,
              Math.max(LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS, 15_000),
            );
            const startupMs = Date.now() - startedAt;
            const state = await video.evaluate((el: HTMLVideoElement) => ({
              readyState: el.readyState,
              width: el.videoWidth,
              height: el.videoHeight,
              paused: el.paused,
              currentTime: el.currentTime,
            }));
            const later = await poll(
              () => video.evaluate((el: HTMLVideoElement) => el.currentTime),
              (t) => t > state.currentTime,
              {timeoutMs: 2_500, intervalMs: 200, description: `${laneName} video currentTime advance`},
            ).catch(() => video.evaluate((el: HTMLVideoElement) => el.currentTime));
            const advanced = later > state.currentTime;
            videoOk = assessLiveVideoStartupAndAdvance(
              {
                readyState: state.readyState,
                width: state.width,
                height: state.height,
                paused: state.paused,
                advanced,
                startupMs,
              },
              LIVE_VIDEO_COLD_SWITCH_MAX_STARTUP_MS,
            );
            videoDesc = `${state.width}x${state.height}(rs=${state.readyState},adv=${advanced},${startupMs}ms)`;
          } catch (err) {
            videoDesc = `err(${describeError(err)})`;
          }
          if (!chartsOk) {
            failures.push(
              `${laneName}: charts(gamma=${snapshots.gamma.gammaPlotPixels}px,neutron=${snapshots.neutron.neutronPlotPixels}px)`,
            );
          }
          if (!videoOk) {
            failures.push(`${laneName}: video=${videoDesc}`);
          }
          if ((!chartsOk || !videoOk) && !evidence) {
            evidence = await this.screenshotOnFailure(page, `lane-video-expected-online-${safeName(laneName)}`);
          }
          summaries.push(`${laneName}(charts=${chartsOk},video=${videoDesc})`);
        }
        return {
          passed: failures.length === 0,
          observed: `${summaries.join("; ")}${failures.length ? ` | failures: ${failures.join("; ")}` : ""}`,
          evidence,
        };
      });
    }
  } finally {
    page.off("response", captureM3u8);
    await page.close();
  }
}



export function waitForEventObservationPage(this: ScenarioRunnerHost, page: Page, expected: "event-log" | "dashboard-alarms"): Promise<Response> {
  return page.waitForResponse(async response => {
    if (response.request().method() !== "GET" || response.status() < 200 || response.status() >= 300 ||
        !isEventObservationPageUrl(response.url(), this.config.oscarBaseUrl)) return false;
    const isDashboardAlarmQuery = hasDashboardAlarmPredicate(response.url());
    if ((expected === "dashboard-alarms") !== isDashboardAlarmQuery) return false;
    try {
      const payload = await response.json();
      return eventObservationStartTimes(payload).length > 0;
    } catch {
      return false;
    }
  }, {timeout: this.config.eventTimeoutMs});
}



export async function advancedDateFilterApiOracle(this: ScenarioRunnerHost, page: Page, sourceResponse: Response, requireDashboardAlarmPredicate: boolean): Promise<ProbeResult> {
  const sourcePayload = await sourceResponse.json();
  const cutoff = deriveExclusiveDateCutoff(sourcePayload);
  const urls = buildAdvancedDateFilterProbeUrls(
    sourceResponse.url(),
    this.config.oscarBaseUrl,
    cutoff,
  );
  if (requireDashboardAlarmPredicate && !hasDashboardAlarmPredicate(sourceResponse.url())) {
    throw new Error("Dashboard date-filter source omitted its unadjudicated alarm predicate");
  }

  const [countResponse, pageResponse] = await Promise.all([
    page.evaluate(boundedFetch, {
      url: urls.countUrl,
      maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES,
      decodeImage: false,
    }),
    page.evaluate(boundedFetch, {
      url: urls.pageUrl,
      maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES,
      decodeImage: false,
    }),
  ]);
  const countPayload = countResponse.ok
    ? parseBoundedEventApiJson(countResponse, "advanced date-filter count")
    : null;
  const pagePayload = pageResponse.ok
    ? parseBoundedEventApiJson(pageResponse, "advanced date-filter page")
    : null;
  const assessment = assessAdvancedDateFilterResponses(
    countResponse.status,
    countPayload,
    pageResponse.status,
    pagePayload,
    urls.cutoff,
  );
  return {
    passed: assessment.passed,
    observed: `count HTTP=${countResponse.status}; page HTTP=${pageResponse.status}; ` +
      `count=${assessment.count ?? "invalid"}; page items=${assessment.pageItems}; ` +
      `before cutoff=${assessment.beforeCutoff}/${assessment.validStartTimes}; ` +
      `datastreams=${urls.datastreamCount}; cutoff=${urls.cutoff}; ` +
      `source predicate=${urls.sourceFilter ? "present" : "none"}; ` +
      `reason=${assessment.reason || "none"}`,
  };
}



export async function eventFiltering(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/event-log");
    await page.locator(".MuiDataGrid-root").waitFor();
    await this.check({
      scenario: "event-filtering", category: "events", action: "load paginated event data",
      target: "Event Log", expected: "at least one event row loads",
    }, async () => {
      const rows = page.locator(".MuiDataGrid-row");
      await rows.first().waitFor({timeout: this.config.eventTimeoutMs});
      const count = await rows.count();
      return {passed: count > 0, observed: `${count} visible rows`};
    });
    await this.check({
      scenario: "event-filtering", category: "events", action: "apply read-only start-time filter",
      target: "Event Log authenticated observations API",
      expected: "a known nonempty occupancy page yields HTTP 200 for count and page, a positive count, and only start times before the exclusive cutoff",
    }, async () => {
      const sourcePromise = this.waitForEventObservationPage(page, "event-log");
      await this.goto(page, "/event-log");
      const sourceResponse = await sourcePromise;
      return this.advancedDateFilterApiOracle(page, sourceResponse, false);
    });
    await this.check({
      scenario: "event-filtering", category: "events", action: "apply full-database lane filter",
      target: "Event Log Advanced filters", expected: "server-side filter returns only rows matching the selected populated lane",
    }, async () => {
      // Select the reserved test lane when it already has baseline rows, otherwise fall back
      // to the first visible populated lane so fresh quiet-reserved-lane baselines still exercise
      // full-database server-side lane filtering accurately.
      const visibleLanes = (
        await page.locator('.MuiDataGrid-row [data-field="laneId"] .alarm-cell-primary').allInnerTexts()
      ).map((lane) => lane.trim()).filter(Boolean);
      const targetLane = visibleLanes.includes(this.config.testLaneLabel)
        ? this.config.testLaneLabel
        : (visibleLanes[0] ?? this.config.testLaneLabel);
      await this.applyLaneEventFilter(page, undefined, targetLane);
      let texts: string[];
      try {
        texts = await poll(
          () => page.locator(".MuiDataGrid-row").allInnerTexts(),
          (values) => values.length > 0 && values.every((value) => value.includes(targetLane)),
          {timeoutMs: 30_000, intervalMs: 500, description: `filtered rows for ${targetLane}`},
        );
      } catch (error) {
        const evidence = await this.screenshotOnFailure(page, "event-filter-lane-mismatch");
        this.reporter.error("event-filtering", "apply full-database lane filter", error, evidence);
        return {
          passed: false,
          observed: `filter did not converge: ${describeError(error)}`,
          evidence,
        };
      }
      return {
        passed: texts.length > 0 && texts.every((text) => text.includes(targetLane)),
        observed: `lane=${targetLane}; ${texts.length} visible rows; all match lane=${texts.every((text) => text.includes(targetLane))}`,
      };
    });
    await this.check({
      scenario: "event-filtering",
      category: "events",
      action: "verify CQL array-membership filter for EML Non-Threat",
      target: "Event Log authenticated observations API",
      expected: "adjudicatedIds='eml-non-threat' and adjudicatedIds!='eml-non-threat' both return HTTP 200 with exact array-membership semantics",
    }, async () => {
      const sourcePromise = this.waitForEventObservationPage(page, "event-log");
      await this.goto(page, "/event-log");
      const sourceResponse = await sourcePromise;
      const baseObsUrl = new URL(sourceResponse.url());
      baseObsUrl.searchParams.delete("offset");
      baseObsUrl.searchParams.set("limit", "25");

      const eqUrl = new URL(baseObsUrl.toString());
      eqUrl.searchParams.set("filter", "adjudicatedIds='eml-non-threat'");
      const neUrl = new URL(baseObsUrl.toString());
      neUrl.searchParams.set("filter", "adjudicatedIds!='eml-non-threat'");

      const [eqRes, neRes] = await Promise.all([
        page.evaluate(boundedFetch, {url: eqUrl.toString(), maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES, decodeImage: false}),
        page.evaluate(boundedFetch, {url: neUrl.toString(), maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES, decodeImage: false}),
      ]);
      const eqPayload = eqRes.ok ? (parseBoundedEventApiJson(eqRes, "CQL adjudicatedIds equals") as {items?: unknown[]}) : null;
      const nePayload = neRes.ok ? (parseBoundedEventApiJson(neRes, "CQL adjudicatedIds notEquals") as {items?: unknown[]}) : null;
      const eqItems = Array.isArray(eqPayload?.items) ? eqPayload.items : [];
      const neItems = Array.isArray(nePayload?.items) ? nePayload.items : [];

      const itemHasMarker = (item: unknown): boolean => {
        const rec = item as {result?: {adjudicatedIds?: unknown[]}; properties?: {result?: {adjudicatedIds?: unknown[]}}};
        const ids = rec?.result?.adjudicatedIds ?? rec?.properties?.result?.adjudicatedIds;
        return Array.isArray(ids) && ids.some(v => String(v ?? "").trim() === "eml-non-threat");
      };

      const eqExact = eqItems.every(itemHasMarker);
      const neExact = neItems.every(item => !itemHasMarker(item));
      const passed = eqRes.status === 200 && neRes.status === 200 &&
        Array.isArray(eqPayload?.items) && Array.isArray(nePayload?.items) &&
        eqExact && neExact;
      return {
        passed,
        observed: `eq HTTP=${eqRes.status} (items=${eqItems.length}, exact=${eqExact}); ` +
          `ne HTTP=${neRes.status} (items=${neItems.length}, exact=${neExact})`,
      };
    });

    await this.check({
      scenario: "event-filtering",
      category: "events",
      action: "verify CQL adjudication code filter semantics",
      target: "Event Log authenticated observations API",
      expected: "adjudicatedIdsCount>0 AND adjudicatedIds='code:9' and (adjudicatedIdsCount=0 OR adjudicatedIds!='code:9') both return HTTP 200 with partition-exact semantics",
    }, async () => {
      const sourcePromise = this.waitForEventObservationPage(page, "event-log");
      await this.goto(page, "/event-log");
      const sourceResponse = await sourcePromise;
      const baseObsUrl = new URL(sourceResponse.url());
      baseObsUrl.searchParams.delete("offset");
      baseObsUrl.searchParams.set("limit", "25");

      const eqUrl = new URL(baseObsUrl.toString());
      eqUrl.searchParams.set("filter", "adjudicatedIdsCount>0 AND adjudicatedIds='code:9'");
      const neUrl = new URL(baseObsUrl.toString());
      neUrl.searchParams.set("filter", "(adjudicatedIdsCount=0 OR adjudicatedIds!='code:9')");

      const [eqRes, neRes] = await Promise.all([
        page.evaluate(boundedFetch, {url: eqUrl.toString(), maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES, decodeImage: false}),
        page.evaluate(boundedFetch, {url: neUrl.toString(), maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES, decodeImage: false}),
      ]);
      const eqPayload = eqRes.ok ? (parseBoundedEventApiJson(eqRes, "CQL adjudicationCode equals") as {items?: unknown[]}) : null;
      const nePayload = neRes.ok ? (parseBoundedEventApiJson(neRes, "CQL adjudicationCode notEquals") as {items?: unknown[]}) : null;
      const eqItems = Array.isArray(eqPayload?.items) ? eqPayload.items : [];
      const neItems = Array.isArray(nePayload?.items) ? nePayload.items : [];

      const itemHasCode9 = (item: unknown): boolean => {
        const rec = item as {result?: {adjudicatedIds?: unknown[]}; properties?: {result?: {adjudicatedIds?: unknown[]}}};
        const ids = rec?.result?.adjudicatedIds ?? rec?.properties?.result?.adjudicatedIds;
        return Array.isArray(ids) && ids.some(v => String(v ?? "").trim() === "code:9");
      };

      const eqExact = eqItems.every(itemHasCode9);
      const neExact = neItems.every(item => !itemHasCode9(item));
      const passed = eqRes.status === 200 && neRes.status === 200 &&
        Array.isArray(eqPayload?.items) && Array.isArray(nePayload?.items) &&
        eqExact && neExact;
      return {
        passed,
        observed: `code:9 eq HTTP=${eqRes.status} (items=${eqItems.length}, exact=${eqExact}); ` +
          `ne HTTP=${neRes.status} (items=${neItems.length}, exact=${neExact})`,
      };
    });

    await this.check({
      scenario: "event-filtering",
      category: "events",
      action: "verify Vehicle ID <search> landmark, normalized vehicle-search API, and accumulated multi-pass comparison",
      target: "Event Log Vehicle ID search bar and /sensorhub/buckets/adjudication/vehicle-search",
      expected: "Event Log exposes a <search> landmark with non-prose identifier attributes, /buckets/adjudication/vehicle-search returns HTTP 200, and any accumulated multi-pass vehicle ID resolves via normalized spaced/lowercase search into VehiclePassComparisonDialog",
    }, async () => {
      await this.goto(page, "/event-log");
      await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.uiTimeoutMs});

      const searchLandmark = page.locator('search[data-testid="vehicle-id-search-bar"]');
      const landmarkVisible = await searchLandmark.waitFor({state: "visible", timeout: 10_000})
        .then(() => true)
        .catch(() => false);
      const searchInput = page.getByTestId("vehicle-id-search-input");
      const autoCorrect = await searchInput.getAttribute("autocorrect").catch(() => null);
      const autoCap = await searchInput.getAttribute("autocapitalize").catch(() => null);
      const spellCheck = await searchInput.getAttribute("spellcheck").catch(() => null);
      const attrsOk = landmarkVisible &&
        autoCorrect === "off" &&
        autoCap === "none" &&
        spellCheck === "false";

      const catalogRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/buckets/adjudication/vehicle-search?matchMode=isNotEmpty&limit=200"),
        {headers: {Accept: "application/json"}},
      );
      const catalogHttp = catalogRes.status();
      let catalogPasses: Array<{normalizedVehicleId?: unknown; vehicleId?: unknown; occupancyObsId?: unknown}> = [];
      try {
        if (catalogRes.ok()) {
          const parsed = await catalogRes.json() as {passes?: Array<{normalizedVehicleId?: unknown; vehicleId?: unknown; occupancyObsId?: unknown}>};
          if (Array.isArray(parsed.passes)) {
            catalogPasses = parsed.passes;
          }
        }
      } finally {
        await catalogRes.dispose();
      }

      if (catalogHttp !== 200 || !attrsOk) {
        return {
          passed: false,
          observed: `catalogHttp=${catalogHttp}; landmarkVisible=${landmarkVisible}; autocorrect=${autoCorrect}; autocapitalize=${autoCap}; spellcheck=${spellCheck}`,
          evidence: await this.screenshotOnFailure(page, "vehicle-search-landmark-or-api-failed"),
        };
      }

      // Prefer a normalized Vehicle ID that has accumulated >= 2 passes (from continuous OCR or endurance adjudication).
      const countsByNorm = new Map<string, number>();
      for (const p of catalogPasses) {
        const norm = String(p.normalizedVehicleId ?? "").trim();
        if (!norm) continue;
        countsByNorm.set(norm, (countsByNorm.get(norm) ?? 0) + 1);
      }
      let chosenNorm = "";
      let chosenCount = 0;
      for (const [norm, count] of countsByNorm.entries()) {
        if (count > chosenCount) {
          chosenNorm = norm;
          chosenCount = count;
        }
      }

      if (!chosenNorm) {
        // Empty baseline node: verify zero-result normalized query cleanly returns 0 passes.
        await searchInput.fill("csqu 305438-3");
        await page.getByTestId("vehicle-id-search-submit").click();
        await page.getByTestId("vehicle-id-search-clear").waitFor({state: "visible", timeout: 10_000});
        await page.getByTestId("vehicle-id-search-clear").click();
        return {
          passed: true,
          observed: "catalogHttp=200; accumulatedVehiclePasses=0; <search> landmark & non-prose input attributes verified",
        };
      }

      const formattedVariant = /^[A-Z]{3}[UJZR][0-9]{7}$/.test(chosenNorm)
        ? `${chosenNorm.slice(0, 4).toLowerCase()} ${chosenNorm.slice(4, 10)}-${chosenNorm.slice(10)}`
        : chosenNorm.length >= 5
          ? `${chosenNorm.slice(0, 2).toLowerCase()}-${chosenNorm.slice(2)}`
          : chosenNorm.toLowerCase();

      const normRes = await page.context().request.get(
        this.viewerUrl(
          `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(formattedVariant)}&matchMode=equals&limit=200`,
        ),
        {headers: {Accept: "application/json"}},
      );
      let matchedApiCount = 0;
      try {
        if (normRes.ok()) {
          const normJson = await normRes.json() as {passes?: unknown[]};
          matchedApiCount = Array.isArray(normJson.passes) ? normJson.passes.length : 0;
        }
      } finally {
        await normRes.dispose();
      }

      let likeModesOk = true;
      if (chosenNorm.length >= 4) {
        const prefixQuery = chosenNorm.slice(0, Math.min(4, chosenNorm.length));
        const substrQuery = chosenNorm.slice(1, Math.min(chosenNorm.length, 5));
        const [prefixRes, containsRes] = await Promise.all([
          page.context().request.get(
            this.viewerUrl(
              `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(prefixQuery)}&matchMode=startsWith&limit=200`,
            ),
            {headers: {Accept: "application/json"}},
          ),
          page.context().request.get(
            this.viewerUrl(
              `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(substrQuery)}&matchMode=contains&limit=200`,
            ),
            {headers: {Accept: "application/json"}},
          ),
        ]);
        try {
          const prefixJson = prefixRes.ok() ? (await prefixRes.json() as {passes?: Array<{normalizedVehicleId?: unknown}>}) : null;
          const containsJson = containsRes.ok() ? (await containsRes.json() as {passes?: Array<{normalizedVehicleId?: unknown}>}) : null;
          const prefixPasses = Array.isArray(prefixJson?.passes) ? prefixJson.passes : [];
          const containsPasses = Array.isArray(containsJson?.passes) ? containsJson.passes : [];
          likeModesOk = prefixRes.status() === 200 &&
            containsRes.status() === 200 &&
            prefixPasses.some(p => String(p.normalizedVehicleId ?? "").trim() === chosenNorm) &&
            containsPasses.some(p => String(p.normalizedVehicleId ?? "").trim() === chosenNorm);
        } finally {
          await Promise.all([prefixRes.dispose(), containsRes.dispose()]);
        }
      }

      const windowSelect = page.getByTestId("vehicle-id-search-window");
      if (await windowSelect.isVisible().catch(() => false)) {
        await windowSelect.click();
        const allOption = page.locator('li[data-value="all"]').first();
        await allOption.waitFor({state: "visible", timeout: 5_000});
        await allOption.click();
      }
      await searchInput.fill(formattedVariant);
      await page.getByTestId("vehicle-id-search-submit").click();
      const compareBtn = page.getByTestId("vehicle-search-compare-btn").first();
      const compareVisible = await compareBtn.waitFor({state: "visible", timeout: 20_000})
        .then(() => true)
        .catch(() => false);
      let dialogTableFocusable = false;
      let historyUpSetVisible = false;
      if (compareVisible) {
        await compareBtn.click();
        const dialog = page.getByTestId("vehicle-pass-comparison-dialog");
        await dialog.waitFor({state: "visible", timeout: 15_000});
        historyUpSetVisible = await dialog.getByTestId("vehicle-history-upset-plot")
          .waitFor({state: "visible", timeout: 10_000})
          .then(() => true, () => false);
        const region = dialog.getByTestId("vehicle-pass-table-region");
        await region.waitFor({state: "visible", timeout: 15_000});
        dialogTableFocusable = (await region.getAttribute("tabindex")) === "0";
        await dialog.getByRole("button", {name: /^close$/i}).last().click();
        await dialog.waitFor({state: "hidden", timeout: 10_000});
        await page.getByTestId("vehicle-id-search-clear").click();
      }
      if (await windowSelect.isVisible().catch(() => false)) {
        await windowSelect.click();
        const defaultOption = page.locator('li[data-value="30d"]').first();
        if (await defaultOption.isVisible({timeout: 5_000}).catch(() => false)) {
          await defaultOption.click();
        } else {
          await page.keyboard.press("Escape");
        }
      }

      const passed = matchedApiCount >= chosenCount && likeModesOk && compareVisible && dialogTableFocusable && historyUpSetVisible;
      return {
        passed,
        observed: `chosenVehicle=${chosenNorm} (query='${formattedVariant}', accumulatedPasses=${matchedApiCount}, likeModesOk=${likeModesOk}); ` +
          `compareVisible=${compareVisible}; historyUpSetVisible=${historyUpSetVisible}; tableTabIndex0=${dialogTableFocusable}`,
        evidence: passed ? "" : await this.screenshotOnFailure(page, "vehicle-search-correlation-failed"),
      };
    });

    await this.check({
      scenario: "event-filtering",
      category: "performance",
      action: "rapid Dashboard next-page burst and deep-offset slice parity without HTTP 500 or health timeouts",
      target: "Dashboard Active Alarms pagination and /sensorhub/api/observations",
      expected: "rapid next-page clicking debounces intermediate page fetches with bounded limit<=30, zero HTTP 5xx responses, zero health snapshot timeouts, and exact offset slice parity",
    }, async () => {
      const obs5xxUrls: string[] = [];
      const healthTimeoutLogs: string[] = [];
      const paginatedRowLimits: number[] = [];

      const onResponse = (resp: import("playwright").Response) => {
        const url = resp.url();
        if (!url.includes("/sensorhub/api/observations")) return;
        if (resp.status() >= 500) {
          obs5xxUrls.push(`${resp.status()} ${url}`);
        }
        if (!url.includes("/observations/count")) {
          try {
            const parsedUrl = new URL(url);
            const off = Number(parsedUrl.searchParams.get("offset") ?? "0");
            const lim = Number(parsedUrl.searchParams.get("limit") ?? "0");
            if (off > 0 && Number.isFinite(lim) && lim > 0) {
              paginatedRowLimits.push(lim);
            }
          } catch {
            // ignore malformed URL
          }
        }
      };
      const onConsole = (msg: import("playwright").ConsoleMessage) => {
        const text = msg.text();
        if (/Health snapshot timed out/i.test(text)) {
          healthTimeoutLogs.push(text);
        }
      };

      page.on("response", onResponse);
      page.on("console", onConsole);
      try {
        const sourcePromise = this.waitForEventObservationPage(page, "dashboard-alarms");
        await this.goto(page, "/");
        await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
        const initialObsResp = await sourcePromise;

        const window15dBtn = page.getByRole("button", {name: /^15d$/i}).first();
        if ((await window15dBtn.count()) > 0 && await window15dBtn.isVisible().catch(() => false)) {
          await window15dBtn.click().catch(() => undefined);
          await sleep(400);
        }

        const nextBtn = page.locator('button[aria-label="Go to next page"]').first();
        let clicks = 0;
        for (let i = 0; i < 25; i += 1) {
          const enabled = await nextBtn.isEnabled().catch(() => false);
          if (!enabled) break;
          await nextBtn.click({delay: 5}).catch(() => undefined);
          clicks += 1;
        }
        await sleep(1_500);

        // Also verify direct ConSys server-side offset/limit slice parity against offset=0.
        const parityBaseUrl = new URL(initialObsResp.url());
        parityBaseUrl.searchParams.set("offset", "0");
        parityBaseUrl.searchParams.set("limit", "30");
        const sliceUrl = new URL(parityBaseUrl.toString());
        sliceUrl.searchParams.set("offset", "15");
        sliceUrl.searchParams.set("limit", "15");

        const [headRes, sliceRes] = await Promise.all([
          page.evaluate(boundedFetch, {url: parityBaseUrl.toString(), maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES, decodeImage: false}),
          page.evaluate(boundedFetch, {url: sliceUrl.toString(), maxBytes: ADVANCED_DATE_FILTER_MAX_BYTES, decodeImage: false}),
        ]);
        const headItems = headRes.ok
          ? ((parseBoundedEventApiJson(headRes, "pagination parity offset=0") as {items?: Array<{id?: unknown}>})?.items ?? [])
          : [];
        const sliceItems = sliceRes.ok
          ? ((parseBoundedEventApiJson(sliceRes, "pagination parity offset=15") as {items?: Array<{id?: unknown}>})?.items ?? [])
          : [];
        const expectedSliceIds = headItems.slice(15, 30).map(item => String(item.id ?? ""));
        const actualSliceIds = sliceItems.map(item => String(item.id ?? ""));
        const sliceParity = headRes.status === 200 &&
          sliceRes.status === 200 &&
          expectedSliceIds.length === actualSliceIds.length &&
          expectedSliceIds.every((id, idx) => id === actualSliceIds[idx]);

        const maxLimit = paginatedRowLimits.length > 0 ? Math.max(...paginatedRowLimits) : 15;
        const passed = obs5xxUrls.length === 0 &&
          healthTimeoutLogs.length === 0 &&
          maxLimit <= 30 &&
          sliceParity;
        return {
          passed,
          observed: `nextClicks=${clicks}; obs5xx=${obs5xxUrls.length}; healthTimeouts=${healthTimeoutLogs.length}; ` +
            `maxPaginatedLimit=${maxLimit}; sliceParity=${sliceParity} (sliceItems=${actualSliceIds.length})`,
          evidence: passed ? "" : await this.screenshotOnFailure(page, "dashboard-rapid-pagination-failed"),
        };
      } finally {
        page.off("response", onResponse);
        page.off("console", onConsole);
      }
    });

    await this.check({
      scenario: "event-filtering",
      category: "performance",
      action: "apply Event Log Advanced Filters (Adjudicated, multi-Status, Max Gamma) and toggle Priority/Newest-first without HTTP 5xx",
      target: "Event Log Advanced filters and toolbar-sort-time-only",
      expected: "applying Adjudicated (Is not empty) and multi-Status + Max Gamma >= 50 in Priority mode and immediately toggling Newest first settles promptly with zero HTTP 5xx responses and zero error banners",
    }, async () => {
      const obs5xxUrls: string[] = [];
      let inFlightObs = 0;
      let inFlightCounts = 0;
      const onReq = (req: import("playwright").Request) => {
        const url = req.url();
        if (!url.includes("/sensorhub/api/observations")) return;
        if (url.includes("/observations/count")) {
          inFlightCounts += 1;
        } else {
          inFlightObs += 1;
        }
      };
      const onReqDone = (req: import("playwright").Request) => {
        const url = req.url();
        if (!url.includes("/sensorhub/api/observations")) return;
        if (url.includes("/observations/count")) {
          inFlightCounts = Math.max(0, inFlightCounts - 1);
        } else {
          inFlightObs = Math.max(0, inFlightObs - 1);
        }
      };
      const onResponse = (res: import("playwright").Response) => {
        if (res.url().includes("/sensorhub/api/observations") && res.status() >= 500) {
          obs5xxUrls.push(`${res.status()} ${res.url()}`);
        }
      };
      page.on("request", onReq);
      page.on("requestfinished", onReqDone);
      page.on("requestfailed", onReqDone);
      page.on("response", onResponse);
      try {
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
        const newestBtn = page.getByTestId("toolbar-sort-time-only").first();
        await newestBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        if ((await newestBtn.getAttribute("aria-pressed")) === "true") {
          await newestBtn.click();
          await poll(
            async () => (await newestBtn.getAttribute("aria-pressed")) !== "true",
            Boolean,
            {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "reset to Priority sort"},
          );
        }

        const waitPageSettled = async (label: string): Promise<number> => {
          const started = Date.now();
          await poll(
            async () => {
              const progress = await page.locator(".MuiDataGrid-root [role='progressbar']").count();
              return progress === 0 && inFlightObs === 0;
            },
            Boolean,
            {timeoutMs: this.config.eventTimeoutMs, intervalMs: 100, description: label},
          );
          return Date.now() - started;
        };

        // Phase 1: Exact operator reproduction — Adjudicated "Is not empty" in Priority mode -> immediate Newest first toggle -> back to Priority
        await page.getByRole("button", {name: /advanced filters/i}).first().click();
        const dialog = page.getByRole("dialog", {name: /advanced filters/i});
        await dialog.waitFor({timeout: this.config.uiTimeoutMs});
        await dialog.getByRole("button", {name: /clear all/i}).click();
        await dialog.getByRole("button", {name: /add condition/i}).click();
        const boxes = dialog.getByRole("combobox");
        await boxes.nth(1).click();
        await page.getByRole("option", {name: "Adjudicated", exact: true}).click();
        await boxes.nth(2).click();
        await page.getByRole("option", {name: "Is not empty", exact: true}).click();
        await dialog.getByRole("button", {name: /apply filters/i}).click();
        await dialog.waitFor({state: "hidden"});

        // Immediately toggle Newest first (racing the 150ms priority bucket-prewarm window)
        const adjNewestStart = Date.now();
        await newestBtn.click();
        await poll(
          async () => (await newestBtn.getAttribute("aria-pressed")) === "true",
          Boolean,
          {timeoutMs: this.config.uiTimeoutMs, intervalMs: 50, description: "Newest first active under Adjudicated filter"},
        );
        await waitPageSettled("Adjudicated + Newest first settlement");
        const adjNewestMs = Date.now() - adjNewestStart;

        // Toggle back to Priority mode and verify clean settlement
        const adjPriorityStart = Date.now();
        await newestBtn.click();
        await poll(
          async () => (await newestBtn.getAttribute("aria-pressed")) !== "true",
          Boolean,
          {timeoutMs: this.config.uiTimeoutMs, intervalMs: 50, description: "Priority active under Adjudicated filter"},
        );
        await waitPageSettled("Adjudicated + Priority settlement");
        const adjPriorityMs = Date.now() - adjPriorityStart;

        // Phase 2: Multi-Status (Gamma + Neutron) + numeric Max Gamma >= 50 -> immediate Newest first toggle
        await page.getByRole("button", {name: /advanced filters/i}).first().click();
        await dialog.waitFor({timeout: this.config.uiTimeoutMs});
        await dialog.getByRole("button", {name: /clear all/i}).click();
        await dialog.getByRole("button", {name: /add condition/i}).click();
        // Default new rule is Status + Is any of
        await boxes.nth(3).click();
        await page.getByRole("option", {name: "Gamma", exact: true}).click();
        await page.getByRole("option", {name: "Neutron", exact: true}).click();
        if (await page.getByRole("listbox").isVisible().catch(() => false)) {
          await page.keyboard.press("Escape");
        }
        await dialog.getByRole("button", {name: /add condition/i}).click();
        await boxes.nth(4).click();
        await page.getByRole("option", {name: "Max Gamma (cps)", exact: true}).click();
        await dialog.locator('input[type="number"]').first().fill("50");
        await dialog.getByRole("button", {name: /apply filters/i}).click();
        await dialog.waitFor({state: "hidden"});

        const multiNewestStart = Date.now();
        await newestBtn.click();
        await poll(
          async () => (await newestBtn.getAttribute("aria-pressed")) === "true",
          Boolean,
          {timeoutMs: this.config.uiTimeoutMs, intervalMs: 50, description: "Newest first active under multi-Status + Max Gamma"},
        );
        await waitPageSettled("multi-Status + Max Gamma + Newest first settlement");
        const multiNewestMs = Date.now() - multiNewestStart;

        const errorAlerts = await page.locator('[role="alert"]').filter({hasText: /failed|error|500|busy/i}).count();
        await poll(
          async () => inFlightCounts === 0,
          Boolean,
          {timeoutMs: this.config.eventTimeoutMs, intervalMs: 100, description: "background count queries HTTP status check"},
        ).catch(() => undefined);

        // Clean up filters & restore default Priority sort for downstream checks
        await page.getByRole("button", {name: /advanced filters/i}).first().click();
        await dialog.waitFor({timeout: this.config.uiTimeoutMs});
        await dialog.getByRole("button", {name: /clear all/i}).click();
        await dialog.getByRole("button", {name: /apply filters/i}).click();
        await dialog.waitFor({state: "hidden"});
        if ((await newestBtn.getAttribute("aria-pressed")) === "true") {
          await newestBtn.click();
        }

        const passed = obs5xxUrls.length === 0 &&
          errorAlerts === 0 &&
          adjNewestMs <= 4_500 &&
          adjPriorityMs <= 4_500 &&
          multiNewestMs <= 10_000;
        return {
          passed,
          observed: `adjNewestMs=${adjNewestMs}; adjPriorityMs=${adjPriorityMs}; multiStatusMaxGammaNewestMs=${multiNewestMs}; ` +
            `obs5xx=${obs5xxUrls.length}; errorAlerts=${errorAlerts}`,
          evidence: passed ? "" : await this.screenshotOnFailure(page, "event-log-filter-sort-contention-failed"),
        };
      } finally {
        page.off("request", onReq);
        page.off("requestfinished", onReqDone);
        page.off("requestfailed", onReqDone);
        page.off("response", onResponse);
      }
    });
  } finally { await page.close(); }
}



export async function operationalViews(this: ScenarioRunnerHost): Promise<void> {
  const workflowMetadata: CheckMetadata = {
    scenario: "operational-views", category: "scope", action: "detect operational-view workflow",
    target: this.config.oscarLaneConfigPath,
    expected: "Viewer supports fail-closed operational-view scoping",
  };
  if (this.config.operationalViewWorkflow === "disabled") {
    this.skip(workflowMetadata, "OPERATIONAL_VIEW_WORKFLOW is disabled");
    return;
  }
  const oracle = this.config.laneConfigOracle;
  if (!oracle) {
    this.reporter.outcome(
      workflowMetadata.scenario, workflowMetadata.category, workflowMetadata.action,
      workflowMetadata.target, workflowMetadata.expected,
      "lane membership oracle is unavailable", "incorrect", 0,
    );
    return;
  }
  const configuredViewKeys = this.config.operationalViewWorkflow === "required"
    ? [...REQUIRED_OPERATIONAL_VIEW_KEYS]
    : [...oracle.lanesByView.keys()].sort();

  const page = await this.browser.oscarPage();
  try {
    const firstKey = configuredViewKeys[0] ?? "east-gate";
    await this.goto(page, `/?view=${firstKey}`);
    const capabilityAvailable = await scopedViewIndicatorLocator(page, firstKey)
      .waitFor({timeout: this.config.uiTimeoutMs})
      .then(() => true, () => false);
    if (!capabilityAvailable) {
      if (this.config.operationalViewWorkflow === "auto") {
        this.skip(workflowMetadata, "operational-view workflow is not present on this build (auto detection)");
      } else {
        this.reporter.outcome(
          workflowMetadata.scenario, workflowMetadata.category, workflowMetadata.action,
          workflowMetadata.target, workflowMetadata.expected,
          "operational-view chip did not appear", "incorrect", 0,
        );
      }
      return;
    }
    if (!configuredViewKeys.length) {
      this.reporter.outcome(
        workflowMetadata.scenario, workflowMetadata.category, workflowMetadata.action,
        workflowMetadata.target, workflowMetadata.expected,
        "lane membership oracle contains no operational-view assignments", "incorrect", 0,
      );
      return;
    }
    this.reporter.outcome(
      workflowMetadata.scenario, workflowMetadata.category, workflowMetadata.action,
      workflowMetadata.target, workflowMetadata.expected,
      "operational-view chip is available", "correct", 0,
    );

    const invalidKey = `unassigned-${randomUUID().slice(0, 12)}`;
    await this.check({
      scenario: "operational-views", category: "scope", action: "reject an unassigned operational view",
      target: invalidKey, expected: "Viewer fails closed and loads no lane data for an unassigned view key",
    }, async () => {
      await this.goto(page, `/health?view=${encodeURIComponent(invalidKey)}`);
      const empty = page.getByText(new RegExp(`No lanes are assigned to operational view.*${invalidKey}`, "i"));
      await empty.waitFor({timeout: this.config.uiTimeoutMs});
      const rows = await page.locator('[data-testid^="health-lane-"]').count();
      return {passed: rows === 0, observed: `empty-view warning visible; health rows=${rows}`};
    });

    for (const [action, search] of [
      ["reject an invalid operational-view key", "?view=North_Gate"],
      ["reject duplicate operational-view parameters", "?view=east-gate&view=west-gate"],
    ] as const) {
      await this.check({
        scenario: "operational-views", category: "scope", action,
        target: search, expected: "malformed view selection fails closed with no loaded lane data",
      }, async () => {
        await this.goto(page, `/health${search}`);
        await page.getByText("This operational-view URL is invalid. No lanes have been loaded.", {exact: true})
          .waitFor({timeout: this.config.uiTimeoutMs});
        const rows = await page.locator('tbody tr[data-testid^="health-lane-"]').count();
        return {passed: rows === 0, observed: `invalid-view warning visible; health rows=${rows}`};
      });
    }

    for (const key of configuredViewKeys) {
      const fixtureLaneNames = oracle.lanesByView.get(key) ?? [];
      const expectedLaneNames = [...fixtureLaneNames].sort((a, b) => a.localeCompare(b));
      await this.check({
        scenario: "operational-views", category: "scope", action: `scope ${key} operational view`,
        target: key,
        expected: `Dashboard cards and Status of Health retain view=${key} and list exactly ${expectedLaneNames.join(";")}`,
      }, async () => {
        await this.goto(page, `/?view=${encodeURIComponent(key)}`);
        await scopedViewIndicatorLocator(page, key).waitFor({timeout: this.config.uiTimeoutMs});
        await this.ensureDashboardLaneStatusExpanded(page);

        const dashboardCards = page.locator('[data-testid^="lane-health-card-"]');
        const readDashboardCards = async () => (await dashboardCards.evaluateAll((elements) => elements.map((element) => ({
          laneName: (element.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""),
          rpmCount: element.querySelectorAll('[data-testid$="-rpm"]').length,
          cameraCount: element.querySelectorAll('[data-testid$="-camera"]').length,
          cameraIds: [...element.querySelectorAll('[data-testid$="-camera"]')]
            .map((camera) => camera.getAttribute("data-component-id") ?? "")
            .filter(Boolean),
        })))).sort((a, b) => a.laneName.localeCompare(b.laneName));
        const requireOneCameraPerLane = this.config.expectedCameraCount === this.config.expectedLaneCount;
        let dashboardState: Array<{
          laneName: string;
          rpmCount: number;
          cameraCount: number;
          cameraIds: string[];
        }>;
        try {
          dashboardState = await poll(
            readDashboardCards,
            (value) => {
              const laneNames = value.map(({laneName}) => laneName);
              const cameraIds = value.flatMap(({cameraIds}) => cameraIds);
              const renderedCameraCount = value.reduce((sum, {cameraCount}) => sum + cameraCount, 0);
              return laneNames.length === expectedLaneNames.length &&
                laneNames.every((laneName, index) => laneName === expectedLaneNames[index]) &&
                value.every(({rpmCount}) => rpmCount === 1) &&
                (!requireOneCameraPerLane || value.every(({cameraCount}) => cameraCount === 1)) &&
                cameraIds.length === renderedCameraCount &&
                new Set(cameraIds).size === cameraIds.length;
            },
            {
              timeoutMs: this.config.uiTimeoutMs,
              intervalMs: 250,
              description: `exact ${key} Dashboard lane and component membership`,
            },
          );
        } catch {
          dashboardState = await readDashboardCards();
          const evidence = await this.screenshotOnFailure(page, `operational-view-${safeName(key)}-dashboard-membership`);
          return {
            passed: false,
            observed: `Dashboard lanes=${dashboardState.map(({laneName}) => laneName).join(";") || "none"}; RPM mappings=${dashboardState.map(({laneName, rpmCount}) => `${laneName}:${rpmCount}`).join("|") || "none"}; camera mappings=${dashboardState.map(({laneName, cameraCount}) => `${laneName}:${cameraCount}`).join("|") || "none"}`,
            evidence,
          };
        }

        const healthLink = page.locator(`a[href="/health/?view=${encodeURIComponent(key)}"]`).first();
        await healthLink.waitFor({timeout: this.config.uiTimeoutMs});
        const href = await healthLink.getAttribute("href");
        await Promise.all([
          page.waitForURL((url) =>
            normalizePathname(url.pathname) === "/health" &&
            url.searchParams.getAll("view").length === 1 &&
            url.searchParams.get("view") === key,
          {timeout: this.config.uiTimeoutMs}),
          healthLink.click(),
        ]);
        await page.getByRole("heading", {name: "Status of Health", exact: true})
          .waitFor({timeout: this.config.uiTimeoutMs});
        await scopedViewIndicatorLocator(page, key).waitFor({timeout: this.config.uiTimeoutMs});

        const rows = page.locator('tbody tr[data-testid^="health-lane-"]');
        const readLaneNames = async () => (await rows.evaluateAll((elements) => elements
          .map((element) => element.getAttribute("data-testid")?.replace(/^health-lane-/, "") ?? "")
          .filter(Boolean))).sort();
        let actualLaneNames: string[] = [];
        try {
          actualLaneNames = await poll(
            readLaneNames,
            (value) => value.length === expectedLaneNames.length &&
              value.every((laneName, index) => laneName === expectedLaneNames[index]),
            {
              timeoutMs: this.config.uiTimeoutMs,
              intervalMs: 250,
              description: `exact ${key} Status of Health lane membership`,
            },
          );
        } catch {
          actualLaneNames = await readLaneNames();
          const evidence = await this.screenshotOnFailure(page, `operational-view-${safeName(key)}-membership`);
          return {
            passed: false,
            observed: `nav href=${href}; lanes=${actualLaneNames.join(";") || "none"}`,
            evidence,
          };
        }
        const current = new URL(page.url());
        const queryPersisted = current.searchParams.getAll("view").length === 1 &&
          current.searchParams.get("view") === key;
        return {
          passed: href === `/health/?view=${encodeURIComponent(key)}` && queryPersisted,
          observed: `Dashboard exact lanes=${dashboardState.length}; one RPM per lane=true; canonical one camera per lane=${requireOneCameraPerLane}; nav href=${href}; query persisted=${queryPersisted}; Health exact lanes=${actualLaneNames.length}`,
        };
      });
    }
  } finally { await page.close(); }
}



export async function generateReport(this: ScenarioRunnerHost, page: Page, reportCase: ReportCase): Promise<{src: string; saved: string; pages: number}> {
  const {reportType, eventType} = reportCase;
  await this.goto(page, "/report");
  await page.getByRole("heading", {name: "Report Generator", exact: true}).waitFor();
  await this.selectMui(page, "Node Selector");
  if (["LANE", "ADJUDICATION"].includes(reportType)) {
    await this.selectMui(page, "Report Scope", "LANES");
    const laneLabel = page.getByText("Lane Selector", {exact: true}).first();
    await laneLabel.locator("xpath=..").locator(".MuiSelect-select").click();
    const laneOption = page.locator(".MuiList-root .MuiMenuItem-root:visible")
      .filter({hasText: this.config.testLaneLabel}).first();
    await laneOption.waitFor();
    await laneOption.click();
    await page.keyboard.press("Escape");
  }
  await this.selectMui(page, "Report Type", reportType);
  if (reportType === "EVENT") await this.selectMui(page, "Event Type", eventType ?? "ALARMS_OCCUPANCIES");
  if (reportType === "VEHICLE_INCIDENT") {
    const vehInput = page.getByTestId("report-vehicle-id-input");
    await vehInput.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
    const fallbackVeh = this.config.expectedVehicleOcrContainer === "ANY"
      ? "EGHU3972694"
      : this.config.expectedVehicleOcrContainer;
    await vehInput.fill(reportCase.vehicleId ?? fallbackVeh);
  }
  await this.selectMui(page, "Time Range", reportType === "VEHICLE_INCIDENT" ? "last30days" : "last24Hrs");
  const button = page.getByRole("button", {name: "Generate Report"});
  await button.click();
  const iframe = page.locator("iframe").first();
  const outcome = await poll(async () => {
    const src = await iframe.getAttribute("src").catch(() => null);
    if (src?.includes(".pdf")) return {src, error: ""};
    const body = await page.locator("body").innerText();
    const failure = body.match(/report (?:generation|request) failed[^\n]*/i)?.[0] ?? "";
    return failure ? {src: "", error: failure} : null;
  }, (value): value is {src: string; error: string} => value !== null, {
    timeoutMs: this.config.eventTimeoutMs,
    intervalMs: 1_000,
    description: `${reportType} report completion`,
  });
  if (!outcome) throw new Error(`${reportType} report did not return an outcome`);
  if (outcome.error) throw new Error(outcome.error);
  const src = outcome.src;
  if (!src) throw new Error(`${reportType} report iframe has no src`);
  const response = await page.context().request.get(new URL(src, this.config.oscarBaseUrl).toString());
  if (!response.ok()) throw new Error(`${reportType} report download returned ${response.status()}`);
  const body = await response.body();
  if (body.subarray(0, 4).toString() !== "%PDF") throw new Error(`${reportType} report is not a PDF`);
  const parser = new PDFParse({data: body});
  let parsed;
  try {
    parsed = await parser.getText();
  } finally {
    await parser.destroy();
  }
  const text = parsed.text.replaceAll(/\s+/g, " ");
  const expectedTitle = reportType === "RDS_SITE" ? "RDS Site Report"
    : reportType === "LANE" ? "Lane Report"
      : reportType === "ADJUDICATION" ? "Adjudication Report"
        : reportType === "VEHICLE_INCIDENT" ? "Vehicle Incident Report"
          : reportType === "OPERATOR_ASSESSMENT" ? "Operator Assessment"
            : reportType === "OPERATIONAL_ANALYTICS" ? "Operational Analytics"
              : reportType === "SUBSYSTEM_HEALTH" ? "Subsystem Health"
                : "Event Report";
  const laneNumber = this.config.testLaneLabel.match(/\d+/)?.[0] ?? "";
  const expectedLane = ["LANE", "ADJUDICATION"].includes(reportType) && laneNumber
    ? new RegExp(`lane-\\s*0*${Number(laneNumber)}\\b`, "i").test(text)
    : true;
  const expectedEvent = reportType === "EVENT"
    ? text.includes(`Event Type: ${eventType}`)
    : true;
  const noRawSystemUrns = reportType === "VEHICLE_INCIDENT"
    ? !/urn:osh:system:/i.test(text)
    : true;
  if (parsed.total < 1 || text.length < 80 || !text.includes(expectedTitle) || !expectedLane || !expectedEvent || !noRawSystemUrns) {
    throw new Error(
      `${reportType} PDF semantic validation failed: pages=${parsed.total}; title=${text.includes(expectedTitle)}; lane=${expectedLane}; event=${expectedEvent}; noRawSystemUrns=${noRawSystemUrns}`,
    );
  }
  const qualifier = eventType ? `-${eventType.toLowerCase()}` : "";
  const saved = join(this.reporter.downloadDir, `${reportType.toLowerCase()}${qualifier}-report.pdf`);
  writeFileSync(saved, body);
  return {src, saved: join("downloads", basename(saved)), pages: parsed.total};
}



export async function reporting(this: ScenarioRunnerHost, cases: ReportCase[]): Promise<void> {
  let verifiedV440ShardedReportDualRead = false;
  for (const reportCase of cases) {
    const page = await this.browser.oscarPage();
    try {
      const {reportType, eventType} = reportCase;
      const label = eventType ? `${reportType}/${eventType}` : reportType;
      const generatedReport = await this.check({
        scenario: reportType === "ADJUDICATION" ? "adjudication-report" : "reporting",
        category: "reports",
        action: `generate ${label} report`,
        target: "Report Generator",
        expected: "Viewer generates and downloads a valid PDF for the last 24 hours",
      }, async () => {
        const result = await this.generateReport(page, reportCase);
        return {
          passed: true,
          value: result,
          observed: `valid ${result.pages}-page PDF with expected report semantics from ${result.src}`,
          evidence: result.saved,
        };
      });

      // ORNL/oscar#255 (v4.4.0+): verify newly generated report lands under YYYY/MM/ and supports flat dual-read
      if (
        !verifiedV440ShardedReportDualRead &&
        generatedReport &&
        isV440Release(this.config.storageExpectedRelease)
      ) {
        verifiedV440ShardedReportDualRead = true;
        await this.check({
          scenario: reportType === "ADJUDICATION" ? "adjudication-report" : "reporting",
          category: "scada-hardening",
          action: "verify v4.4.0 sharded YYYY/MM/ report bucket key and legacy flat dual-read fallback",
          target: generatedReport.src,
          expected: "newly generated report URL uses /sensorhub/buckets/reports/YYYY/MM/<file> and returns identical HTTP 200 bytes via both sharded and flat bucket paths",
        }, async () => {
          const parsedUrl = new URL(generatedReport.src, this.config.oscarBaseUrl);
          const prefix = "/sensorhub/buckets/reports/";
          const idx = parsedUrl.pathname.indexOf(prefix);
          const shardedKey = idx >= 0 ? decodeURIComponent(parsedUrl.pathname.slice(idx + prefix.length)) : "";
          const flatKey = stripYearMonthPrefix(shardedKey) ?? "";
          let shardedStatus = 0;
          let shardedBytes = 0;
          let flatStatus = 0;
          let flatBytes = 0;
          if (isYearMonthShardedKey(shardedKey) && flatKey) {
            const sRes = await page.context().request.get(parsedUrl.toString());
            shardedStatus = sRes.status();
            shardedBytes = sRes.ok() ? (await sRes.body()).length : 0;
            await sRes.dispose();
            const flatUrl = this.viewerUrl(`${prefix}${encodeURIComponent(flatKey)}`);
            const fRes = await page.context().request.get(flatUrl);
            flatStatus = fRes.status();
            flatBytes = fRes.ok() ? (await fRes.body()).length : 0;
            await fRes.dispose();
          }
          const assessment = assessShardedBucketAndMediaV2DualRead({
            bucketSamples: [{
              bucket: "reports",
              shardedKey,
              flatKey,
              shardedStatus,
              flatStatus,
              shardedBytes,
              flatBytes,
            }],
            requireAtLeastOneBucketSample: true,
          });
          return {passed: assessment.passed, observed: assessment.summary};
        });
      }

      if (reportType === "ADJUDICATION" || (reportType === "EVENT" && eventType === "ALARMS")) {
        await this.check({
          scenario: reportType === "ADJUDICATION" ? "adjudication-report" : "reporting",
          category: "reports",
          action: `verify UpSet co-occurrence payload and preview in ${label} JSON extract`,
          target: "Report Generator",
          expected: "JSON extract contains structured upSetCoOccurrence (sets + intersections) and renders the interactive UpSet SVG plot when alarming occupancies exist",
        }, async () => {
          await this.goto(page, "/report");
          await page.getByRole("heading", {name: "Report Generator", exact: true}).waitFor();
          await this.selectMui(page, "Node Selector");
          if (reportType === "ADJUDICATION") {
            await this.selectMui(page, "Report Scope", "LANES");
            const laneLabel = page.getByText("Lane Selector", {exact: true}).first();
            await laneLabel.locator("xpath=..").locator(".MuiSelect-select").click();
            const laneOption = page.locator(".MuiList-root .MuiMenuItem-root:visible")
              .filter({hasText: this.config.testLaneLabel}).first();
            await laneOption.waitFor();
            await laneOption.click();
            await page.keyboard.press("Escape");
          }
          await this.selectMui(page, "Report Type", reportType);
          await page.getByRole("radio", {name: "JSON", exact: true}).check();
          if (reportType === "EVENT") {
            await this.selectMui(page, "Event Type", eventType ?? "ALARMS");
          }
          await this.selectMui(page, "Time Range", "last24Hrs");
          await page.getByRole("button", {name: "Generate Report"}).click();

          const dlBtn = page.getByTestId("download-generated-report");
          await dlBtn.waitFor({state: "visible", timeout: this.config.eventTimeoutMs});
          const href = await dlBtn.getAttribute("href");
          if (!href) throw new Error(`${label} JSON download button missing href`);

          const res = await page.context().request.get(new URL(href, this.config.oscarBaseUrl).toString());
          if (!res.ok()) throw new Error(`${label} JSON download returned HTTP ${res.status()}`);
          const jsonText = await res.text();
          await res.dispose();
          const parsedJson = JSON.parse(jsonText) as {
            upSetCoOccurrence?: {
              totalOccupancies?: unknown;
              sets?: Array<{name?: string; count?: number}>;
              intersections?: Array<{
                sets?: string[];
                activeSets?: string[];
                categories?: string[];
                snmPresent?: boolean;
                count?: number;
                mask?: number;
              }>;
            };
          };
          const upset = parsedJson.upSetCoOccurrence;
          const hasStructure = Boolean(
            upset &&
            Array.isArray(upset.sets) &&
            upset.sets.length === 7 &&
            Array.isArray(upset.intersections),
          );
          let populatedSetsFirst = true;
          let snmIntersectionSumExact = true;
          if (hasStructure && upset) {
            let seenZeroSet = false;
            for (const s of upset.sets ?? []) {
              const c = Number(s?.count ?? 0);
              if (c === 0) seenZeroSet = true;
              else if (seenZeroSet) populatedSetsFirst = false;
            }
            const snmSetCount = Number((upset.sets ?? []).find((s) => s?.name === "SNM")?.count ?? 0);
            const snmIntersectionsSum = (upset.intersections ?? [])
              .filter((ix) => {
                const cats = ix?.sets ?? ix?.activeSets ?? ix?.categories ?? [];
                return Boolean(ix?.snmPresent) || (Array.isArray(cats) && cats.includes("SNM"));
              })
              .reduce((acc, ix) => acc + Number(ix?.count ?? 0), 0);
            snmIntersectionSumExact = snmSetCount === snmIntersectionsSum;
          }
          const totalOccs = Number(upset?.totalOccupancies ?? 0);
          let svgRendered = true;
          if (totalOccs > 0) {
            svgRendered = await page.getByTestId("report-json-upset-plot")
              .waitFor({state: "visible", timeout: 10_000})
              .then(() => true, () => false);
          }
          const passed = hasStructure && populatedSetsFirst && snmIntersectionSumExact && svgRendered;
          const evidence = passed ? "" : await this.screenshotOnFailure(page, `report-upset-${reportType.toLowerCase()}-failed`);
          return {
            passed,
            observed: `hasStructure=${hasStructure}; populatedSetsFirst=${populatedSetsFirst}; snmSumExact=${snmIntersectionSumExact}; totalOccupancies=${totalOccs}; intersections=${upset?.intersections?.length ?? 0}; svgRendered=${svgRendered}`,
            evidence,
          };
        });
      }
    } finally { await page.close(); }
  }

  const isReportingScenario = cases.some((c) => c.reportType !== "ADJUDICATION");
  if (isReportingScenario && isReleaseAtLeast(this.config.storageExpectedRelease, 4, 2, 0)) {
    const page = await this.browser.oscarPage();
    try {
      await this.check({
        scenario: "reporting",
        category: "reports",
        action: "verify OPERATOR_ASSESSMENT multi-format reports (PDF, CSV, JSON, XLSX)",
        target: "/report (OPERATOR_ASSESSMENT)",
        expected: "Admin generates valid downloadable PDF, CSV, JSON, and XLSX OPERATOR_ASSESSMENT reports with 0 new page errors",
      }, async () => {
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const formatObservations: OperatorAssessmentReportFormatObservation[] = [];

        for (const format of OPERATOR_ASSESSMENT_REPORT_FORMATS) {
          try {
            await this.goto(page, "/report");
            await page.getByRole("heading", {name: "Report Generator", exact: true}).waitFor();
            await this.selectMui(page, "Node Selector");
            await this.selectMui(page, "Report Type", OPERATOR_ASSESSMENT_REPORT_TYPE);
            const radioByValue = page.locator(`input[type="radio"][name="reportFormat"][value="${format}"]`).first();
            if (await radioByValue.isVisible().catch(() => false)) {
              await radioByValue.check();
            } else {
              const fallbackRadio = format === "XLSX"
                ? page.getByRole("radio", {name: /Excel|XLSX/i}).first()
                : page.getByRole("radio", {name: format, exact: true}).first();
              await fallbackRadio.check();
            }
            await this.selectMui(page, "Time Range", "last24Hrs");
            await page.getByRole("button", {name: "Generate Report"}).click();

            const expectedExt = `.${format.toLowerCase()}`;
            const dlBtn = page.getByTestId("download-generated-report");
            const outcome = await poll(async () => {
              if (await dlBtn.isVisible().catch(() => false)) {
                const href = await dlBtn.getAttribute("href").catch(() => null);
                const cleanPath = href ? href.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "" : "";
                if (href && cleanPath.endsWith(expectedExt)) {
                  return {href, error: ""};
                }
              }
              const bodyText = await page.locator("body").innerText().catch(() => "");
              const failure = bodyText.match(/report (?:generation|request) failed[^\n]*/i)?.[0] ?? "";
              return failure ? {href: "", error: failure} : null;
            }, (value): value is {href: string; error: string} => value !== null, {
              timeoutMs: this.config.eventTimeoutMs,
              intervalMs: 1_000,
              description: `OPERATOR_ASSESSMENT ${format} report completion`,
            });

            if (!outcome || outcome.error || !outcome.href) {
              formatObservations.push({
                format,
                status: 0,
                byteLength: 0,
                formatValid: false,
                error: outcome?.error || `${format} download button did not appear`,
              });
              continue;
            }

            const res = await page.context().request.get(new URL(outcome.href, this.config.oscarBaseUrl).toString());
            const status = res.status();
            const body = status === 200 ? await res.body() : Buffer.alloc(0);
            await res.dispose();

            const artifactCheck = validateOperatorAssessmentReportArtifact(format, body);
            let formatValid = artifactCheck.valid;
            let artifactError = artifactCheck.reason;

            if (formatValid && format === "PDF") {
              const parser = new PDFParse({data: body});
              try {
                const parsed = await parser.getText();
                const normalized = parsed.text.replaceAll(/\s+/g, " ").trim();
                if (parsed.total < 1 || normalized.length < 40) {
                  formatValid = false;
                  artifactError = `PDF text too short or empty (pages=${parsed.total}, chars=${normalized.length})`;
                }
              } finally {
                await parser.destroy();
              }
            }

            if (status === 200 && body.byteLength > 0) {
              const saved = join(this.reporter.downloadDir, `operator-assessment-report.${format.toLowerCase()}`);
              writeFileSync(saved, body);
            }

            formatObservations.push({
              format,
              status,
              byteLength: body.byteLength,
              formatValid,
              ...(artifactCheck.parsedJson !== undefined ? {parsedJson: artifactCheck.parsedJson} : {}),
              ...(artifactError ? {error: artifactError} : {}),
            });
          } catch (err) {
            formatObservations.push({
              format,
              status: 0,
              byteLength: 0,
              formatValid: false,
              error: describeError(err),
            });
          }
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const newPageErrors = afterPageErrors - beforePageErrors;
        const reportAssessment = assessOperatorAssessmentReports({
          executed: true,
          formats: formatObservations,
        });
        const passed = reportAssessment.passed && newPageErrors === 0;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "report-operator-assessment-failed");
        const formatDetails = formatObservations
          .map((item) => `${item.format}:${item.status}/${item.byteLength}B/valid=${item.formatValid}${item.error ? `(${item.error})` : ""}`)
          .join(", ");
        return {
          passed,
          observed: `${reportAssessment.summary}; newPageErrors=${newPageErrors}; details=[${formatDetails}]${
            reportAssessment.failures.length > 0 ? `; failures=${reportAssessment.failures.join(" | ")}` : ""
          }`,
          evidence,
        };
      });

      // v4.2.0+ Streaming OPERATIONAL_ANALYTICS multi-format report (ORNL/oscar#159)
      if (isV420Release(this.config.storageExpectedRelease)) {
      await this.check({
        scenario: "reporting",
        category: "reports",
        action: "verify OPERATIONAL_ANALYTICS multi-format streaming reports (PDF, CSV, JSON, XLSX)",
        target: "/report (OPERATIONAL_ANALYTICS)",
        expected: "Admin generates valid downloadable PDF, CSV, JSON, and XLSX OPERATIONAL_ANALYTICS reports with valid siteSummary/series/lanes JSON schema and 0 new page errors",
      }, async () => {
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const formatObservations: V420ReportFormatObservation[] = [];

        for (const format of V420_REPORT_FORMATS) {
          try {
            await this.goto(page, "/report");
            await page.getByRole("heading", {name: "Report Generator", exact: true}).waitFor();
            await this.selectMui(page, "Node Selector");
            await this.selectMui(page, "Report Type", OPERATIONAL_ANALYTICS_REPORT_TYPE);
            const radioByValue = page.locator(`input[type="radio"][name="reportFormat"][value="${format}"]`).first();
            if (await radioByValue.isVisible().catch(() => false)) {
              await radioByValue.check();
            } else {
              const fallbackRadio = format === "XLSX"
                ? page.getByRole("radio", {name: /Excel|XLSX/i}).first()
                : page.getByRole("radio", {name: format, exact: true}).first();
              await fallbackRadio.check();
            }
            await this.selectMui(page, "Time Range", "last30days");
            await page.getByRole("button", {name: "Generate Report"}).click();

            const expectedExt = `.${format.toLowerCase()}`;
            const dlBtn = page.getByTestId("download-generated-report");
            const outcome = await poll(async () => {
              if (await dlBtn.isVisible().catch(() => false)) {
                const href = await dlBtn.getAttribute("href").catch(() => null);
                const cleanPath = href ? href.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "" : "";
                if (href && cleanPath.endsWith(expectedExt)) {
                  return {href, error: ""};
                }
              }
              const bodyText = await page.locator("body").innerText().catch(() => "");
              const failure = bodyText.match(/report (?:generation|request) failed[^\n]*/i)?.[0] ?? "";
              return failure ? {href: "", error: failure} : null;
            }, (value): value is {href: string; error: string} => value !== null, {
              timeoutMs: this.config.eventTimeoutMs,
              intervalMs: 1_000,
              description: `OPERATIONAL_ANALYTICS ${format} report completion`,
            });

            if (!outcome || outcome.error || !outcome.href) {
              formatObservations.push({
                format,
                status: 0,
                byteLength: 0,
                formatValid: false,
                error: outcome?.error || `${format} download button did not appear`,
              });
              continue;
            }

            const res = await page.context().request.get(new URL(outcome.href, this.config.oscarBaseUrl).toString());
            const status = res.status();
            const body = status === 200 ? await res.body() : Buffer.alloc(0);
            await res.dispose();

            const artifactCheck = validateOperationalAnalyticsReportArtifact(format, body);
            let formatValid = artifactCheck.valid;
            let artifactError = artifactCheck.reason;

            if (formatValid && format === "PDF") {
              const parser = new PDFParse({data: body});
              try {
                const parsed = await parser.getText();
                const normalized = parsed.text.replaceAll(/\s+/g, " ").trim();
                if (parsed.total < 1 || normalized.length < 40) {
                  formatValid = false;
                  artifactError = `PDF text too short or empty (pages=${parsed.total}, chars=${normalized.length})`;
                }
              } finally {
                await parser.destroy();
              }
            }

            if (status === 200 && body.byteLength > 0) {
              const saved = join(this.reporter.downloadDir, `operational-analytics-report.${format.toLowerCase()}`);
              writeFileSync(saved, body);
            }

            formatObservations.push({
              format,
              status,
              byteLength: body.byteLength,
              formatValid,
              ...(artifactCheck.parsedJson !== undefined ? {parsedJson: artifactCheck.parsedJson} : {}),
              ...(artifactError ? {error: artifactError} : {}),
            });
          } catch (err) {
            formatObservations.push({
              format,
              status: 0,
              byteLength: 0,
              formatValid: false,
              error: describeError(err),
            });
          }
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const newPageErrors = afterPageErrors - beforePageErrors;
        const reportAssessment = assessOperationalAnalyticsReports({
          executed: true,
          formats: formatObservations,
        });
        const passed = reportAssessment.passed && newPageErrors === 0;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "report-operational-analytics-failed");
        const formatDetails = formatObservations
          .map((item) => `${item.format}:${item.status}/${item.byteLength}B/valid=${item.formatValid}${item.error ? `(${item.error})` : ""}`)
          .join(", ");
        return {
          passed,
          observed: `${reportAssessment.summary}; newPageErrors=${newPageErrors}; details=[${formatDetails}]${
            reportAssessment.failures.length > 0 ? `; failures=${reportAssessment.failures.join(" | ")}` : ""
          }`,
          evidence,
        };
      });

      // v4.2.0+ SUBSYSTEM_HEALTH JSON report Post-Maintenance Verification section (ORNL/oscar#160)
      await this.check({
        scenario: "reporting",
        category: "reports",
        action: "verify SUBSYSTEM_HEALTH JSON report includes post-maintenance verification section",
        target: "/report (SUBSYSTEM_HEALTH JSON)",
        expected: "SUBSYSTEM_HEALTH JSON report downloads with HTTP 200 and includes a valid postMaintenanceVerifications array with 0 new page errors",
      }, async () => {
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        await this.goto(page, "/report");
        await page.getByRole("heading", {name: "Report Generator", exact: true}).waitFor();
        await this.selectMui(page, "Node Selector");
        await this.selectMui(page, "Report Type", SUBSYSTEM_HEALTH_REPORT_TYPE);
        const jsonRadio = page.locator('input[type="radio"][name="reportFormat"][value="JSON"]').first();
        if (await jsonRadio.isVisible().catch(() => false)) {
          await jsonRadio.check();
        } else {
          await page.getByRole("radio", {name: "JSON", exact: true}).first().check();
        }
        await this.selectMui(page, "Time Range", "last30days");
        await page.getByRole("button", {name: "Generate Report"}).click();

        const dlBtn = page.getByTestId("download-generated-report");
        const outcome = await poll(async () => {
          if (await dlBtn.isVisible().catch(() => false)) {
            const href = await dlBtn.getAttribute("href").catch(() => null);
            const cleanPath = href ? href.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "" : "";
            if (href && cleanPath.endsWith(".json")) {
              return {href, error: ""};
            }
          }
          const bodyText = await page.locator("body").innerText().catch(() => "");
          const failure = bodyText.match(/report (?:generation|request) failed[^\n]*/i)?.[0] ?? "";
          return failure ? {href: "", error: failure} : null;
        }, (value): value is {href: string; error: string} => value !== null, {
          timeoutMs: this.config.eventTimeoutMs,
          intervalMs: 1_000,
          description: "SUBSYSTEM_HEALTH JSON report completion",
        });

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const newPageErrors = afterPageErrors - beforePageErrors;
        if (!outcome || outcome.error || !outcome.href) {
          const evidence = await this.screenshotOnFailure(page, "report-subsystem-health-json-failed");
          return {
            passed: false,
            observed: `error=${outcome?.error || "SUBSYSTEM_HEALTH JSON download link did not appear"}; newPageErrors=${newPageErrors}`,
            evidence,
          };
        }

        const res = await page.context().request.get(new URL(outcome.href, this.config.oscarBaseUrl).toString());
        const status = res.status();
        const bodyBuf = status === 200 ? await res.body() : Buffer.alloc(0);
        await res.dispose();

        if (status === 200 && bodyBuf.byteLength > 0) {
          writeFileSync(join(this.reporter.downloadDir, "subsystem-health-report.json"), bodyBuf);
        }

        let parsedJson: unknown = null;
        let parseError = "";
        if (status === 200 && bodyBuf.byteLength > 0) {
          try {
            parsedJson = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bodyBuf));
          } catch (err) {
            parseError = describeError(err);
          }
        }
        const pmvCheck = parseError
          ? {valid: false, violations: [parseError], verificationCount: 0, annotationCount: 0}
          : validateSubsystemHealthReportPostMaintenanceJson(parsedJson);
        const passed = status === 200 && bodyBuf.byteLength > 0 && pmvCheck.valid && newPageErrors === 0;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "report-subsystem-health-json-failed");
        return {
          passed,
          observed: `status=${status}; bytes=${bodyBuf.byteLength}; verifications=${pmvCheck.verificationCount}; annotations=${pmvCheck.annotationCount}; newPageErrors=${newPageErrors}${
            pmvCheck.violations.length > 0 ? `; violations=${pmvCheck.violations.join(" | ")}` : ""
          }`,
          evidence,
        };
      });
      }
    } finally {
      await page.close();
    }
  }
}



export async function alarmTransferValidation(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/alarm-transfer");
    await this.check({
      scenario: "alarm-transfer", category: "alarm-transfer", action: "reject invalid offline alarm payload",
      target: "Alarm Transfer", expected: "invalid payload is rejected with a visible error and no imported record",
    }, async () => {
      const field = page.getByLabel("Paste OSCAR alarm QR payload");
      await field.fill(`not-an-oscar-alarm-${this.reporter.runId}`);
      await page.getByRole("button", {name: /decode payload/i}).click();
      const texts = await poll(
        () => page.getByRole("alert").allInnerTexts(),
        (values) => values.some((value) => /could not be opened/i.test(value)),
        {timeoutMs: 10_000, intervalMs: 250, description: "invalid alarm payload error"},
      );
      const text = texts.find((value) => /could not be opened/i.test(value)) ?? "";
      return {passed: Boolean(text), observed: text};
    });
  } finally { await page.close(); }
}



export async function alarmTransferCamera(this: ScenarioRunnerHost): Promise<void> {
  const capability: CheckMetadata = {
    scenario: "alarm-transfer-camera",
    category: "alarm-transfer",
    action: "detect camera QR workflow",
    target: "Alarm Transfer",
    expected: "camera and QR-image scan controls are available",
  };
  if (this.config.alarmTransferCameraWorkflow === "disabled") {
    this.skip(capability, "ALARM_TRANSFER_CAMERA_WORKFLOW=disabled");
    return;
  }

  const fixture = this.browser.alarmTransferCameraFixture();
  if (!fixture) throw new Error("Deterministic Alarm Transfer camera fixture was not installed");
  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/alarm-transfer");
    const importField = page.getByLabel("Paste OSCAR alarm QR payload", {exact: true});
    const importUiReady = await importField.waitFor({
      state: "visible",
      timeout: this.config.uiTimeoutMs,
    }).then(() => true, () => false);
    if (!importUiReady) {
      const evidence = await this.screenshotOnFailure(page, "alarm-transfer-camera-import-ui-not-ready");
      this.reporter.outcome(
        capability.scenario, capability.category, capability.action, capability.target,
        capability.expected,
        "Alarm Transfer import UI did not become ready before camera capability detection",
        "incorrect", 0, evidence,
      );
      return;
    }
    const startButton = page.getByRole("button", {name: /start camera scan/i});
    const imageButton = page.getByRole("button", {name: /scan qr image/i});
    const [startControlPresent, imageControlPresent] = await Promise.all([
      startButton.count().then((count) => count > 0),
      imageButton.count().then((count) => count > 0),
    ]);
    if (!startControlPresent || !imageControlPresent) {
      if (this.config.alarmTransferCameraWorkflow === "auto" &&
          !startControlPresent && !imageControlPresent) {
        this.skip(capability, "camera QR workflow is not present on this build (auto detection)");
      } else {
        const observed = !startControlPresent && !imageControlPresent
          ? "camera and QR-image scan controls are both absent"
          : `partial camera workflow: start control=${startControlPresent}; ` +
            `QR-image control=${imageControlPresent}`;
        const evidence = await this.screenshotOnFailure(page, "alarm-transfer-camera-capability-missing");
        this.reporter.outcome(
          capability.scenario, capability.category, capability.action, capability.target,
          capability.expected,
          observed, "incorrect", 0, evidence,
        );
      }
      return;
    }
    // Fail closed before any scanner click so a broken init script can never
    // fall through to a runner's physical camera.
    await this.browser.assertAlarmTransferCameraFacade(page);
    this.reporter.outcome(
      capability.scenario, capability.category, capability.action, capability.target,
      capability.expected,
      `controls detected; fixture QR version=${fixture.qrVersion}; transport=${fixture.transportCharacters} characters; ` +
        `symbol=${fixture.symbolPixels}px at ${fixture.pixelsPerModule}px/module`,
      "correct", 0,
    );

    const cameraStarted = await this.check({
      scenario: "alarm-transfer-camera", category: "camera", action: "start deterministic camera preview",
      target: "Alarm Transfer camera",
      expected: "camera starts with a visible, non-zero preview and a contained non-zero scan overlay",
    }, async () => {
      await startButton.click();
      await page.getByRole("button", {name: /stop camera scan/i}).waitFor({timeout: this.config.uiTimeoutMs});
      const preview = page.getByTestId("alarm-qr-camera-preview");
      const video = page.getByTestId("alarm-qr-camera-video");
      const overlay = preview.locator(".scan-region-highlight").first();
      const status = page.getByTestId("alarm-qr-camera-status");
      const activeCamera = page.getByTestId("alarm-qr-active-camera");
      await preview.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await overlay.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await page.waitForFunction(() => {
        const element = document.querySelector('[data-testid="alarm-qr-camera-video"]') as
          HTMLVideoElement | null;
        return Boolean(element && element.readyState >= 2 && element.videoWidth > 0 && element.videoHeight > 0);
      }, undefined, {timeout: this.config.uiTimeoutMs});
      const dimensions = await video.evaluate((element: HTMLVideoElement) => ({
        readyState: element.readyState,
        videoWidth: element.videoWidth,
        videoHeight: element.videoHeight,
        renderedWidth: element.getBoundingClientRect().width,
        renderedHeight: element.getBoundingClientRect().height,
      }));
      const previewBox = await preview.boundingBox();
      const overlayBox = await overlay.boundingBox();
      const visibleContentHeight = Math.min(
        dimensions.renderedHeight,
        dimensions.renderedWidth * dimensions.videoHeight / dimensions.videoWidth,
      );
      const overlayRatio = overlayBox && visibleContentHeight > 0
        ? overlayBox.height / visibleContentHeight
        : 0;
      const tolerance = 2;
      const overlayContained = Boolean(previewBox && overlayBox && overlayBox.width > 0 && overlayBox.height > 0 &&
        overlayBox.x >= previewBox.x - tolerance && overlayBox.y >= previewBox.y - tolerance &&
        overlayBox.x + overlayBox.width <= previewBox.x + previewBox.width + tolerance &&
        overlayBox.y + overlayBox.height <= previewBox.y + previewBox.height + tolerance);
      const overlayCoverage = overlayRatio > 0.8 && overlayRatio <= 1.01;
      const statusText = await poll(
        () => status.innerText().then((value) => value.trim()).catch(() => ""),
        (value) => /\bScanning\b/.test(value),
        {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "visible camera Scanning status"},
      );
      const activeCameraText = await poll(
        () => activeCamera.innerText().catch(() => ""),
        (value) => /OSCAR deterministic QR camera/i.test(value) && /640\s*[×x]\s*480/.test(value),
        {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "active camera identity and resolution"},
      );
      const statusScanning = await status.isVisible() && /\bScanning\b/.test(statusText);
      const activeCameraVisible = await activeCamera.isVisible() &&
        /OSCAR deterministic QR camera/i.test(activeCameraText) && /640\s*[×x]\s*480/.test(activeCameraText);
      const state = await this.browser.alarmTransferCameraState(page);
      const visible = await video.isVisible();
      const passed = visible && dimensions.readyState >= 2 && dimensions.videoWidth > 0 &&
        dimensions.videoHeight > 0 && dimensions.renderedWidth > 0 && dimensions.renderedHeight > 0 &&
        overlayContained && overlayCoverage && statusScanning && activeCameraVisible &&
        state.requestCount > 0 && state.activeTrackCount > 0 && state.previewFrameRendered;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "alarm-transfer-camera-preview");
      return {
        passed,
        observed: `visible=${visible}; video=${dimensions.videoWidth}x${dimensions.videoHeight}; ` +
          `rendered=${Math.round(dimensions.renderedWidth)}x${Math.round(dimensions.renderedHeight)}; ` +
          `overlay=${overlayBox ? `${Math.round(overlayBox.width)}x${Math.round(overlayBox.height)}` : "missing"}; ` +
          `overlay/content ratio=${overlayRatio.toFixed(3)}; overlay contained=${overlayContained}; ` +
          `status=${JSON.stringify(statusText)}; active camera=${JSON.stringify(activeCameraText)}; ` +
          `active tracks=${state.activeTrackCount}`,
        value: passed ? true : undefined,
        evidence,
      };
    });
    if (!cameraStarted) return;

    await this.browser.renderAlarmTransferCameraQr(page);
    const decoded = await this.check({
      scenario: "alarm-transfer-camera", category: "alarm-transfer", action: "decode dense camera QR",
      target: fixture.observationId,
      expected: "the version-23 camera QR passes integrity validation and preserves its occupancy UUID",
    }, async () => {
      await page.getByText("The alarm data passed its SHA-256 integrity check.", {exact: true})
        .waitFor({timeout: this.config.eventTimeoutMs});
      const body = await page.locator("body").innerText();
      const uuid = page.getByTestId("alarm-transfer-import-uuid");
      const displayedUuid = await uuid.count() ? (await uuid.innerText()).trim() : "";
      const integrityVisible = body.includes("The alarm data passed its SHA-256 integrity check.");
      const uuidMatches = displayedUuid
        ? displayedUuid === fixture.observationId
        : body.includes(fixture.observationId);
      const identityVisible = body.includes(fixture.occupancyId) && body.includes(fixture.laneId);
      const state = await this.browser.alarmTransferCameraState(page);
      const passed = integrityVisible && uuidMatches && identityVisible && state.qrFrameRendered &&
        state.requestedFrameCount > 0;
      const evidence = await this.browser.screenshot(page, "alarm-transfer-camera-decoded");
      return {
        passed,
        observed: `QR version=${fixture.qrVersion}; transport=${fixture.transportCharacters} characters; ` +
          `symbol=${fixture.symbolPixels}px; integrity=${integrityVisible}; UUID matches=${uuidMatches}; ` +
          `fixture identity=${identityVisible}; requested QR frames=${state.requestedFrameCount}`,
        value: passed ? true : undefined,
        evidence,
      };
    });
    if (!decoded) return;

    await this.check({
      scenario: "alarm-transfer-camera", category: "camera", action: "release camera after decode",
      target: "Alarm Transfer camera track",
      expected: "successful decode stops every created camera track",
    }, async () => {
      const state = await poll(
        () => this.browser.alarmTransferCameraState(page),
        (value) => value.createdTrackCount > 0 && value.activeTrackCount === 0 &&
          value.stoppedTrackCount === value.createdTrackCount,
        {timeoutMs: 10_000, intervalMs: 100, description: "Alarm Transfer camera tracks to stop"},
      );
      const passed = state.activeTrackCount === 0 && state.createdTrackCount === state.stoppedTrackCount;
      return {
        passed,
        observed: `created=${state.createdTrackCount}; stopped=${state.stoppedTrackCount}; active=${state.activeTrackCount}`,
      };
    });

    await this.check({
      scenario: "alarm-transfer-camera", category: "error-handling",
      action: "report denied camera permission and retry",
      target: "Alarm Transfer camera",
      expected: "denied permission is shown, retry starts a visible preview, and stopping releases every track",
    }, async () => {
      await page.getByRole("button", {name: /scan another alarm/i}).click();
      await startButton.waitFor({timeout: this.config.uiTimeoutMs});
      await this.browser.rejectAlarmTransferCameraRequests(page);
      const deniedPermission = await page.evaluate(async () =>
        (await navigator.permissions.query({name: "camera" as PermissionName})).state);
      await startButton.click();
      const alerts = await poll(
        () => page.getByRole("alert").allInnerTexts(),
        (values) => values.some((value) =>
          /camera permission was denied/i.test(value) && /browser settings/i.test(value)),
        {timeoutMs: this.config.uiTimeoutMs, intervalMs: 100, description: "actionable camera permission alert"},
      );
      const deniedState = await this.browser.alarmTransferCameraState(page);
      const errorText = alerts.find((value) =>
        /camera permission was denied/i.test(value) && /browser settings/i.test(value)) ?? "";
      const deniedCleanly = deniedPermission === "denied" && Boolean(errorText) &&
        deniedState.activeTrackCount === 0;

      await this.browser.allowAlarmTransferCameraRequests(page);
      const grantedPermission = await page.evaluate(async () =>
        (await navigator.permissions.query({name: "camera" as PermissionName})).state);
      await startButton.click();
      const stopButton = page.getByRole("button", {name: /stop camera scan/i});
      await stopButton.waitFor({timeout: this.config.uiTimeoutMs});
      const video = page.getByTestId("alarm-qr-camera-video");
      await page.waitForFunction(() => {
        const element = document.querySelector('[data-testid="alarm-qr-camera-video"]') as
          HTMLVideoElement | null;
        return Boolean(element && element.readyState >= 2 && element.videoWidth > 0 && element.videoHeight > 0);
      }, undefined, {timeout: this.config.uiTimeoutMs});
      const retryPreview = await video.evaluate((element: HTMLVideoElement) => ({
        width: element.videoWidth,
        height: element.videoHeight,
        renderedWidth: element.getBoundingClientRect().width,
        renderedHeight: element.getBoundingClientRect().height,
      }));
      const retryState = await this.browser.alarmTransferCameraState(page);
      const retryStarted = await video.isVisible() && retryPreview.width > 0 && retryPreview.height > 0 &&
        retryPreview.renderedWidth > 0 && retryPreview.renderedHeight > 0 && retryState.activeTrackCount > 0;

      await stopButton.click();
      const finalState = await poll(
        () => this.browser.alarmTransferCameraState(page),
        (value) => value.createdTrackCount > 0 && value.activeTrackCount === 0 &&
          value.stoppedTrackCount === value.createdTrackCount,
        {timeoutMs: 10_000, intervalMs: 100, description: "retried camera tracks to stop"},
      );
      const cleanedUp = finalState.activeTrackCount === 0 &&
        finalState.stoppedTrackCount === finalState.createdTrackCount;
      const passed = deniedCleanly && grantedPermission === "granted" && retryStarted && cleanedUp;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "alarm-transfer-camera-error");
      return {
        passed,
        observed: `permission state=${deniedPermission}; feedback=${Boolean(errorText)}; ` +
          `rejected requests=${deniedState.rejectedRequestCount}; retry permission=${grantedPermission}; ` +
          `retry preview=${retryPreview.width}x${retryPreview.height}; ` +
          `created=${finalState.createdTrackCount}; stopped=${finalState.stoppedTrackCount}; active=${finalState.activeTrackCount}`,
        evidence,
      };
    });
  } finally {
    const stop = page.getByRole("button", {name: /stop camera scan/i});
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => undefined);
    await page.close();
  }
}
