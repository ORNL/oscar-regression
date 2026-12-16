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
import {sshMuxOptions} from "../ssh-mux.js";
import {
  assessStoppedHostContainerQuiescence,
  buildWindowsStartDeploymentCommand,
  buildWindowsStopQuiescenceCommand,
  parseWindowsStopQuiescenceOutput,
  WINDOWS_STOP_BRIDGE_PROJECTS,
  type StoppedHostContainerQuiescenceObservation,
} from "../windows-stop-quiescence.js";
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
  assessBackupPreflight,
  assessCompactionHealth,
  assessFoundation40Health,
  assessImmutableStageHealth,
  assessJpeg,
  assessMediaMetadataHealth,
  assessNodeFormHttpsState,
  assessRetainedMediaResponse,
  assessRetentionRuntimeHealth,
  assessSingleModeBackupSnapshotLayout,
  assessStoragePlatform,
  compactionHealthIsSafe,
  encodeOshBigId,
  foundation40HealthIsSafe,
  immutableStageHealthIsSafe,
  isOsc40PlusRelease,
  isReleaseAtLeast,
  MAX_RETAINED_FRAME_BYTES,
  mediaMetadataHealthIsSafe,
  mediaMetadataIndexesAreSafe,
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
import {
  ADVERSARIAL_STARTS_WITH_QUERY,
  assessColdBootStorm,
  COLD_BOOT_DIAGNOSTICS_MAX_MS,
  COLD_BOOT_VEHICLE_SEARCH_MAX_MS,
  type ColdBootProbeSample,
} from "../hardening-oracles.js";
import {OPERATOR_ASSESSMENT_ENDPOINTS} from "../operator-assessment.js";
import {isV420Release, V420_ENDPOINTS} from "../v420-analytics-and-admin.js";
import {execFileAsync, scopedViewIndicatorLocator, ProbeResult, CheckMetadata, ReportCase, ExportedAlarmArtifacts, GeneratedAlarmMedia, MAX_RETAINED_CATALOG_BYTES, parseBoundedJson, parseBoundedEventApiJson, directJournalInventoryValid, DashboardConnectionKind, DashboardConnectionState, DashboardFaultKind, DASHBOARD_FAULT_KINDS, DASHBOARD_FAULT_LABELS, REGRESSION_MEDIA_RETENTION, REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS, REGRESSION_ARCHIVE_RESOURCES, PARQUET_PRIMARY_OUTPUT_NAMES_3_11, PARQUET_PRIMARY_OUTPUT_NAMES_3_12, PARQUET_PRIMARY_OUTPUT_NAMES_4_0, LIVE_ONLY_OUTPUT_NAMES_4_0, PARQUET_PRIMARY_OUTPUT_NAMES, isReleaseAtLeast40, isRelease312, isReleaseAtLeast312, expectedParquetPrimaryOutputNames, expectedLiveOnlyOutputNames, parquetPrimaryOutputNamesMatchRelease, REGRESSION_ARCHIVE_POLICY, SHIPPING_STORAGE_POLICY, isVisible, CargoUffSmbFallbackConfig, buildCargoUffRestorePayload, CargoUffInitialIndexingValidationResult, validateCargoUffInitialIndexingContract} from "./helpers.js";
import {
  assessGelato44StorageProbe,
  assessShardedBucketAndMediaV2DualRead,
  isV440Release,
  isYearMonthShardedKey,
  stripYearMonthPrefix,
  type BucketDualReadSample,
} from "../scada-runtime-oracles.js";
import type {ScenarioRunnerHost} from "./index.js";



export async function verifyGeneratedAlarmRetention(this: ScenarioRunnerHost, probe: StorageProbeClient): Promise<void> {
  if (!this.alarmMediaBaselineCreated || this.generatedAlarmMedia.size === 0) {
    if (this.retainedMediaProofDeferred) {
      this.reporter.outcome(
        "storage-lifecycle",
        "retained-media",
        "self-seed retained-media proof",
        this.config.testLaneLabel,
        "at least one exact generated alarm UUID reaches accelerated five-frame retention",
        `baseline=${this.alarmMediaBaselineCreated}; generated events=${this.generatedAlarmMedia.size}`,
        "incorrect",
        0,
      );
    }
    return;
  }
  const generated = [...this.generatedAlarmMedia.values()];
  const expectedLaneUid = await this.configuredAlarmLaneUid();
  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/");
    const retained = await this.check({
      scenario: "storage-lifecycle",
      category: "retained-media",
      action: "retain the exact generated alarm clips as five frames",
      target: `${generated.length} generated alarm event(s)`,
      expected: "each exact UUID has one source-bound manifest per camera and five quality-85, hash-valid, Chromium-decodable JPEGs per source",
    }, async () => {
      const assessments = await poll(async () => {
        const available = new Map<string, ReturnType<typeof assessRetainedMediaResponse>>();
        for (const item of generated) {
          const eventId = item.association.eventId;
          const response = await page.evaluate(boundedFetch, {
            url: this.viewerUrl(`/sensorhub/buckets/videos/media/${encodeURIComponent(eventId)}`),
            maxBytes: MAX_RETAINED_CATALOG_BYTES,
            decodeImage: false,
          });
          if (response.status === 404) continue;
          {
            const assessment = assessRetainedMediaResponse(
              parseBoundedJson(response, `retained-media API for ${eventId}`),
              eventId,
            );
            const sourceByCamera = new Map(item.association.paths.map(path => [path.cameraUid, path.path]));
            if (assessment.mediaSetCount !== sourceByCamera.size || assessment.frameCount !== sourceByCamera.size * 5 ||
                assessment.jpegQualities.some(quality => quality !== 85) ||
                assessment.mediaSets.some(mediaSet => mediaSet.laneUid !== expectedLaneUid) ||
                assessment.mediaSets.some(mediaSet => sourceByCamera.get(mediaSet.cameraUid) !== mediaSet.sourceObjectKey) ||
                assessment.mediaSets.some(mediaSet => !sourceByCamera.has(mediaSet.cameraUid))) {
              throw new Error(`retained manifests do not bind exactly to alarm ${eventId} videoPaths`);
            }
            available.set(eventId, assessment);
          }
        }
        return available;
      }, value => value.size === generated.length, {
        timeoutMs: this.config.storageArchiveTimeoutMs,
        intervalMs: 5_000,
        description: "accelerated retention to publish exact generated alarm manifests",
      });

      let validFrames = 0;
      let expectedFrames = 0;
      for (const assessment of assessments.values()) {
        expectedFrames += assessment.frameCount;
        for (const asset of assessment.assets) {
          const imageUrl = this.viewerUrl(`/sensorhub/buckets/videos/${asset.path}`);
          const image = await page.evaluate(boundedFetch, {
            url: imageUrl,
            maxBytes: Math.min(asset.bytes, MAX_RETAINED_FRAME_BYTES),
            decodeImage: true,
          });
          const bytes = Buffer.from(image.bodyBase64, "base64");
          const valid = image.ok && image.contentType === asset.contentType &&
            image.byteCount === asset.bytes && bytes.length === image.byteCount &&
            image.decodedWidth === asset.width && image.decodedHeight === asset.height &&
            assessJpeg(bytes, asset.bytes, asset.sha256, asset.width, asset.height);
          if (valid) validFrames++;
        }
      }
      const passed = validFrames === expectedFrames;
      return {
        passed,
        value: passed ? assessments : undefined,
        observed: `${assessments.size}/${generated.length} exact event manifest(s); ` +
          `${validFrames}/${expectedFrames} hash-valid and browser-decodable retained JPEGs`,
        evidence: passed ? "" : await this.screenshotOnFailure(page, "generated-alarm-retention"),
      };
    });

    if (retained) {
      for (const [eventId, assessment] of retained) {
        this.recordRetainedBackupExpectations(eventId, assessment);
      }
      await this.check({
        scenario: "storage-lifecycle",
        category: "retained-media",
        action: "verify generated alarm retention ledgers did not retry",
        target: `${generated.length} generated alarm event(s)`,
        expected: "each exact event/camera ledger is published once, has no failure, and names the persisted source path",
      }, async () => {
        let checked = 0;
        const failures: string[] = [];
        for (const item of generated) {
          const assessment = retained.get(item.association.eventId);
          if (!assessment) {
            failures.push(`${item.association.eventId}: missing retained assessment`);
            continue;
          }
          const sourceByCamera = new Map(item.association.paths.map(path => [path.cameraUid, path.path]));
          for (const mediaSet of assessment.mediaSets) {
            const value = await probe.runJson<{
              exists?: boolean;
              ledger?: {
                eventId?: string;
                laneUid?: string;
                cameraUid?: string;
                sourceObjectKey?: string;
                state?: string;
                attempts?: number;
                failure?: string;
              };
            }>("alarm-media-ledger", [
              Buffer.from(item.association.eventId, "utf8").toString("base64url"),
              Buffer.from(expectedLaneUid, "utf8").toString("base64url"),
              Buffer.from(mediaSet.cameraUid, "utf8").toString("base64url"),
            ]);
            const ledger = value.ledger;
            const expectedSource = sourceByCamera.get(mediaSet.cameraUid);
            const valid = value.exists === true && ledger?.eventId === item.association.eventId &&
              mediaSet.laneUid === expectedLaneUid && ledger.laneUid === expectedLaneUid &&
              ledger.cameraUid === mediaSet.cameraUid &&
              ledger.sourceObjectKey?.replaceAll("\\", "/") === expectedSource &&
              (ledger.state === "PUBLISHED" || ledger.state === "SOURCE_DELETED") &&
              ledger.attempts === 1 && ledger.failure === "";
            checked++;
            if (!valid) failures.push(`${item.association.eventId}/${mediaSet.cameraUid}: invalid ledger`);
          }
        }
        return {
          passed: failures.length === 0 && checked === generated.reduce(
            (count, item) => count + item.association.paths.length, 0),
          observed: `${checked} exact ledger(s); failures=${failures.join("; ") || "none"}`,
        };
      });

      const galleryEventId = generated[0]!.association.eventId;
      await this.verifyRetainedMediaGallery(
        page,
        galleryEventId,
        "storage-lifecycle",
        this.retainedMediaProofDeferred
          ? "render self-seeded retained-media gallery"
          : "render generated retained-media gallery",
        "generated-retained-media-five-frame-gallery",
      );
      this.retainedMediaProofDeferred = false;
    }

    await this.check({
      scenario: "storage-lifecycle",
      category: "alarm-media",
      action: "reject new orphan or partial alarm media",
      target: this.config.testLaneLabel,
      expected: "since the scoped run baseline, every new finalized MP4 is UUID-bound, no new partial exists, and no generated path predates the run",
    }, async () => {
      const expectedPaths = generated.flatMap(item => item.association.paths.map(({path}) => path));
      const value = assessAlarmMediaForensics(
        await probe.runJson("alarm-media-forensics", [this.alarmMediaRunKey(), ...expectedPaths]),
        expectedPaths.length,
      );
      return {passed: alarmMediaForensicsPassed(value), observed: JSON.stringify(value)};
    });
    this.alarmMediaBaselineCreated = false;
  } finally {
    await page.close();
  }
}



export function storageUnavailable(this: ScenarioRunnerHost, scenario: string): boolean {
  if (this.config.storageWorkflow === "disabled") {
    this.skip({scenario, category: "storage", action: "exercise OSCAR 3.9.2 storage", target: this.config.targetHost,
      expected: "storage workflow is enabled"}, "STORAGE_WORKFLOW=disabled");
    return true;
  }
  if (!this.config.oscarSshTarget || !this.config.oscarReleaseDirectory) {
    const metadata = {scenario, category: "storage", action: "connect guarded storage probe",
      target: this.config.targetHost, expected: "OSCAR_SSH_TARGET and OSCAR_RELEASE_DIR identify the disposable deployment"};
    if (this.config.storageWorkflow === "auto") this.skip(metadata, "storage target configuration is unavailable");
    else this.reporter.outcome(metadata.scenario, metadata.category, metadata.action, metadata.target,
      metadata.expected, "required storage target configuration is missing", "incorrect", 0);
    return true;
  }
  return false;
}



export async function verifyRetainedMediaGallery(this: ScenarioRunnerHost, page: Page, eventId: string, scenario: "storage-health" | "storage-lifecycle", action: string, evidenceName: string): Promise<void> {
  await this.check({
    scenario,
    category: "viewer",
    action,
    target: eventId,
    expected: "Event Details renders five choices per camera while lazily fetching only selected frames",
  }, async () => {
    const framePattern = /\/media\/[^/]+\/[^/]+\/frame-0[1-5]\.jpg(?:\?|$)/;
    const frameRequests: string[] = [];
    let inFlightFrameRequests = 0;
    let peakInFlightFrameRequests = 0;
    await page.route(framePattern, async route => {
      frameRequests.push(route.request().url());
      inFlightFrameRequests++;
      peakInFlightFrameRequests = Math.max(peakInFlightFrameRequests, inFlightFrameRequests);
      try {
        // Hold the request briefly so the scheduler's real in-flight bound
        // is observable even on a fast local test network.
        await sleep(150);
        await route.continue();
      } finally {
        inFlightFrameRequests--;
      }
    });
    const node = this.config.storageEventNodeId
      ? `&nodeId=${encodeURIComponent(this.config.storageEventNodeId)}` : "";
    await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}${node}`);
    await page.getByTestId("retained-media-gallery").waitFor({timeout: this.config.eventTimeoutMs});
    let videoDefaultVerified = true;
    const hasMediaToggle = (await page.getByTestId("retained-media-view-toggle").count()) > 0;
    if (hasMediaToggle) {
      const videoVisibleInitially = await page.getByTestId("retained-media-source-video")
        .isVisible()
        .catch(() => false);
      const deferredFramesInVideoMode = frameRequests.length === 0;
      videoDefaultVerified = videoVisibleInitially && deferredFramesInVideoMode;
      await page.getByTestId("retained-media-view-pictures").click();
      await page.getByTestId("retained-media-camera").first().waitFor({timeout: this.config.eventTimeoutMs});
    }
    const cameras = await page.getByTestId("retained-media-camera").count();
    const thumbnails = await page.getByTestId("retained-media-thumbnail").count();
    if (cameras > 0) {
      await poll(
        () => page.getByTestId("retained-media-main-image").evaluateAll((images, expected) =>
          images.length === expected && images.every(image =>
            image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0 &&
            image.naturalHeight > 0), cameras),
        Boolean,
        {timeoutMs: this.config.eventTimeoutMs, intervalMs: 100,
          description: "initial retained frames to load and decode in the gallery"},
      );
    }
    const initialRequests = frameRequests.length;
    let selectedFrameLoaded = false;
    let selectedFrameRequested = false;
    if (thumbnails >= 5) {
      const firstCamera = page.getByTestId("retained-media-camera").first();
      const mainImage = firstCamera.getByTestId("retained-media-main-image");
      const initialSource = await mainImage.getAttribute("src");
      const initialMetadata = await firstCamera.getByTestId("retained-media-frame-metadata").innerText();
      await firstCamera.getByTestId("retained-media-thumbnail").nth(4).click();
      const selected = await poll(async () => {
        const source = await mainImage.getAttribute("src").catch(() => null);
        const metadata = await firstCamera.getByTestId("retained-media-frame-metadata").innerText();
        const loaded = await mainImage.evaluate(image => image instanceof HTMLImageElement &&
          image.complete && image.naturalWidth > 0 && image.naturalHeight > 0).catch(() => false);
        return {source, metadata, loaded};
      }, value => Boolean(value.loaded && value.source && value.source !== initialSource &&
          value.metadata !== initialMetadata),
      {timeoutMs: this.config.eventTimeoutMs, intervalMs: 100,
        description: "selected retained frame content to load and replace the initial image"});
      selectedFrameLoaded = Boolean(selected.loaded);
      selectedFrameRequested = frameRequests.slice(initialRequests)
        .some(url => /\/frame-05\.jpg(?:\?|$)/.test(url));
    }
    return {
      passed: videoDefaultVerified && cameras > 0 && thumbnails === cameras * 5 &&
        initialRequests === cameras && peakInFlightFrameRequests > 0 &&
        peakInFlightFrameRequests <= 3 && frameRequests.length === initialRequests + 1 &&
        selectedFrameRequested && selectedFrameLoaded,
      observed: `togglePresent=${hasMediaToggle} (videoDefaultVerified=${videoDefaultVerified}); ` +
        `${cameras} camera group(s), ${thumbnails} choices, ` +
        `${initialRequests} initial frame request(s), ${frameRequests.length} after selection, ` +
        `peak in-flight=${peakInFlightFrameRequests}, selected requested=${selectedFrameRequested}, ` +
        `selected loaded=${selectedFrameLoaded}`,
      evidence: await this.browser.screenshot(page, evidenceName),
    };
  });
}



export function recordRetainedBackupExpectations(this: ScenarioRunnerHost, eventId: string, assessment: ReturnType<typeof assessRetainedMediaResponse>): void {
  const eventToken = Buffer.from(eventId, "utf8").toString("base64url");
  for (const mediaSet of assessment.mediaSets) {
    const laneToken = Buffer.from(mediaSet.laneUid, "utf8").toString("base64url");
    const cameraToken = Buffer.from(mediaSet.cameraUid, "utf8").toString("base64url");
    const assets = assessment.assets
      .filter(asset => asset.path.startsWith(`media/${eventId}/${cameraToken}/`))
      .sort((left, right) => left.path.localeCompare(right.path));
    if (assets.length !== 5 || assets.some((asset, index) =>
      basename(asset.path) !== `frame-0${index + 1}.jpg`)) {
      throw new Error(`Cannot bind backup expectations to five exact frames for ${eventId}/${mediaSet.cameraUid}`);
    }
    const record = [eventToken, laneToken, cameraToken,
      ...assets.flatMap(asset => [asset.sha256, String(asset.bytes)])].join(".");
    if (record.length > 2048 || !/^[A-Za-z0-9_.-]+$/.test(record)) {
      throw new Error("Retained-media backup expectation exceeds the guarded probe argument contract");
    }
    this.retainedBackupExpectations.set(`${eventToken}/${laneToken}/${cameraToken}`, record);
  }
}



export async function proveConfiguredRetainedMediaEvent(this: ScenarioRunnerHost, eventId: string, scenario: "storage-health" | "storage-lifecycle"): Promise<boolean> {
  const page = await this.browser.oscarPage();
  try {
    // Establish a same-origin authenticated document before exercising
    // browser-native fetch/createImageBitmap.
    await this.goto(page, "/");
    const assessment = await this.check({scenario, category: "retained-media",
      action: "verify exact-five retained JPEG API", target: eventId,
      expected: "each retained camera has five quality-85, bounded baseline JPEGs whose hashes, dimensions, content types, and Chromium decodes match"}, async () => {
      const response = await page.evaluate(boundedFetch, {
        url: this.viewerUrl(`/sensorhub/buckets/videos/media/${encodeURIComponent(eventId)}`),
        maxBytes: MAX_RETAINED_CATALOG_BYTES,
        decodeImage: false,
      });
      const assessed = assessRetainedMediaResponse(
        parseBoundedJson(response, `retained-media API for ${eventId}`),
        eventId,
      );
      let valid = 0;
      for (const asset of assessed.assets) {
        const imageUrl = this.viewerUrl(`/sensorhub/buckets/videos/${asset.path}`);
        const image = await page.evaluate(boundedFetch, {
          url: imageUrl,
          maxBytes: Math.min(asset.bytes, MAX_RETAINED_FRAME_BYTES),
          decodeImage: true,
        });
        const bytes = Buffer.from(image.bodyBase64, "base64");
        const verified = image.ok && image.contentType === asset.contentType &&
          image.byteCount === asset.bytes && bytes.length === image.byteCount &&
          image.decodedWidth === asset.width && image.decodedHeight === asset.height &&
          assessJpeg(bytes, asset.bytes, asset.sha256, asset.width, asset.height);
        if (verified) valid++;
      }
      const passed = assessed.jpegQualities.every(quality => quality === 85) &&
        valid === assessed.frameCount;
      return {passed, ...(passed ? {value: assessed} : {}),
        observed: `${assessed.mediaSetCount} camera set(s), ${assessed.frameCount} frames, ` +
          `${valid} statically and browser-decodable JPEGs; qualities=${assessed.jpegQualities.join(",")}`};
    });
    if (!assessment) return false;
    this.recordRetainedBackupExpectations(eventId, assessment);
    await this.verifyRetainedMediaGallery(
      page,
      eventId,
      scenario,
      "render retained-media gallery",
      scenario === "storage-health"
        ? "retained-media-five-frame-gallery"
        : "lifecycle-configured-retained-media-five-frame-gallery",
    );
    return true;
  } finally {
    await page.close();
  }
}



export async function verifySingleModeBackupPreflight(
  this: ScenarioRunnerHost,
  scenario: "preflight" | "storage-health" | "storage-lifecycle",
  existingProbe?: StorageProbeClient,
): Promise<boolean> {
  if (this.config.storageWorkflow === "disabled" ||
      this.config.storageBackupWorkflow === "disabled" ||
      this.config.storageBackupMode !== "single") {
    return true;
  }
  if (!existingProbe &&
      (!this.config.oscarSshTarget ||
       !this.config.oscarReleaseDirectory ||
       !this.config.storageTargetAcknowledgement)) {
    return true;
  }
  const ownedProbe = existingProbe ? undefined : this.createStorageProbe();
  const probe = existingProbe ?? ownedProbe!;
  try {
    const passed = await this.check<boolean>({
      scenario,
      category: "backup",
      action: "verify single-mode backup root preflight",
      target: this.config.targetHost,
      expected: "OSCAR_BACKUP_DIR is admin-owned 0700 with valid .oscar-storage-root, and any existing CURRENT snapshot is authentic for the expected release or supported for cross-release handover",
    }, async () => {
      const raw = await probe.runJson<unknown>("backup-preflight", [this.config.storageExpectedRelease]);
      const assessment = assessBackupPreflight(raw, this.config.storageExpectedRelease);
      return {
        passed: assessment.passed,
        value: assessment.passed,
        observed: assessment.summary,
      };
    });
    this.backupPreflightCompleted = true;
    return passed === true;
  } finally {
    await ownedProbe?.cleanup();
  }
}



export async function storageHealth(this: ScenarioRunnerHost): Promise<void> {
  if (this.storageUnavailable("storage-health")) return;
  const probe = this.createStorageProbe();
  try {
    const platform = await this.check({
      scenario: "storage-health", category: "storage-platform", action: "verify PostgreSQL and storage controls",
      target: this.config.targetHost,
      expected: "the running images, mode-aware deployment/root identities, stable lock, inactive PostgreSQL archiving with no external WAL bind, packaged helpers, backup-root isolation, split noexec/data and executable/native temp mounts, forced JVM temp and JavaCPP cache properties, release-aware PARQUET_PRIMARY outputNames and liveOnlyOutputNames routing, and complete storage profile match",
    }, async () => {
      const value = assessStoragePlatform(await probe.runJson("platform"));
      const release = this.config.storageExpectedRelease;
      const resources = value.archiveResources;
      const indexes = value.observationIndexes;
      const passed = storagePlatformHasExactReleaseIdentity(
        value, release, this.config.storageBackupMode,
      ) && value.dataChecksums === "on" &&
        value.pgStatStatementsInstalled && value.pgStatStatementsPreloaded &&
        value.schemaVersion === OSCAR_STORAGE_SCHEMA_VERSION &&
        value.schemaChecksum === OSCAR_STORAGE_SCHEMA_CHECKSUM && value.batchRewriteConfigured &&
        value.archiveEnabled === true &&
        value.dailyJournalConfigured && value.deleteHotAfterArchive === true &&
        Object.entries(REGRESSION_ARCHIVE_POLICY).every(([key, expected]) =>
          value[key as keyof typeof REGRESSION_ARCHIVE_POLICY] === expected) &&
        Object.entries(SHIPPING_STORAGE_POLICY).every(([key, expected]) =>
          value.packagedDefaults[key as keyof typeof SHIPPING_STORAGE_POLICY] === expected) &&
        parquetPrimaryOutputNamesMatchRelease(
          value.outputNames,
          release,
          value.packagedDefaults.outputNames,
          value.liveOnlyOutputNames,
          value.packagedDefaults.liveOnlyOutputNames,
        ) &&
        indexes.genericPayloadGinAbsent && indexes.requiredCount === 15 &&
        indexes.requiredPresent === indexes.requiredCount && indexes.missingNames.length === 0 &&
        indexes.eventPathGinExact && indexes.numericEventIndexesExact &&
        resources.memoryLimitMegabytes === REGRESSION_ARCHIVE_RESOURCES.memoryLimitMegabytes &&
        resources.threads === REGRESSION_ARCHIVE_RESOURCES.threads &&
        resources.maximumTemporaryMegabytes ===
          REGRESSION_ARCHIVE_RESOURCES.maximumTemporaryMegabytes &&
        resources.maximumConcurrentSessions ===
          REGRESSION_ARCHIVE_RESOURCES.maximumConcurrentSessions &&
        resources.sessionAcquireTimeoutSeconds ===
          REGRESSION_ARCHIVE_RESOURCES.sessionAcquireTimeoutSeconds &&
        resources.temporaryDirectory === REGRESSION_ARCHIVE_RESOURCES.temporaryDirectory;
      return {passed, value, observed: JSON.stringify(value)};
    });

    await this.check({
      scenario: "storage-health", category: "hot-stage",
      action: "verify immutable observation staging lifecycle",
      target: "oscar_obs_stage_partition/oscar_obs_stage_owner",
      expected: isReleaseAtLeast40(this.config.storageExpectedRelease)
        ? "PARQUET_PRIMARY (sole supported 4.0+ storage mode; HOT_RETENTION retired) reports exact attached/detached children and sidecar ownership, no orphan or missing ownership, NULL legacy markers, mutable-only parent rows, and an oldest received_at within the one-hour staging SLO"
        : "PARQUET_PRIMARY reports exact attached/detached children and sidecar ownership, no orphan or missing ownership, NULL legacy markers, mutable-only parent rows, and an oldest received_at within the one-hour staging SLO; pre-4.0 HOT_RETENTION remains not applicable",
    }, async () => {
      const requireParquetPrimaryOnly = isReleaseAtLeast40(this.config.storageExpectedRelease);
      const value = await poll(
        async () => assessImmutableStageHealth(await probe.runJson("stage-health")),
        candidate => candidate.storageMode === "PARQUET_PRIMARY"
          ? immutableStageHealthIsSafe(candidate)
          : (!requireParquetPrimaryOnly && !candidate.applicable),
        {timeoutMs: 30_000, intervalMs: 1_000,
          description: "immutable staging catalog to reach a consistent read-only boundary"},
      );
      const passed = value.storageMode === "PARQUET_PRIMARY"
        ? immutableStageHealthIsSafe(value)
        : (!requireParquetPrimaryOnly && !value.applicable);
      return {passed, value, observed: JSON.stringify(value)};
    });

    if (this.config.storageBackupWorkflow !== "disabled" &&
        this.config.storageBackupMode === "disabled") {
      await this.check({
        scenario: "storage-health", category: "backup", action: "verify disabled backup policy",
        target: this.config.targetHost,
        expected: "backup, verification, prune, and restore refuse before mutation; PostgreSQL has no active external WAL archive and a forced WAL switch grows no host archive",
      }, async () => {
        const value = await probe.runJson<Record<string, unknown>>("backup-mode-check");
        const passed = value.mode === "disabled" && value.commandsRejected === true &&
          value.backupTreeUnchanged === true && value.legacyWalTreeUnchanged === true &&
          Number(value.legacyWalBytesAfter) === Number(value.legacyWalBytesBefore) &&
          value.servicesUnchanged === true && value.backupEpochsUnchanged === true;
        return {passed, observed: JSON.stringify(value)};
      });
    } else if (this.config.storageBackupWorkflow !== "disabled" &&
        this.config.storageBackupMode === "single" &&
        !this.backupPreflightCompleted) {
      await this.verifySingleModeBackupPreflight("storage-health", probe);
    }

    await this.check({
      scenario: "storage-health", category: "cold-archive", action: "verify archive catalog and object checksums",
      target: this.config.targetHost,
      expected: "archive catalog has no failed jobs, parity failures, incomplete objects, checksum errors, or archive partial artifacts",
    }, async () => {
      const value = await poll(
        async () => assessArchiveHealth(await probe.runJson("archive-health")),
        candidate => candidate.failedJobs === 0 && candidate.parityFailures === 0 &&
          candidate.incompleteActiveObjects === 0 && candidate.archivePartialArtifacts === 0 &&
          candidate.walPartialArtifacts === 0 && candidate.checksumVerificationPassed,
        {timeoutMs: 60_000, intervalMs: 2_000,
          description: "archive verification to reach a quiescent clean boundary"},
      );
      return {passed: value.failedJobs === 0 && value.parityFailures === 0 &&
        value.incompleteActiveObjects === 0 && value.archivePartialArtifacts === 0 &&
        value.walPartialArtifacts === 0 && value.checksumVerificationPassed,
      observed: JSON.stringify(value)};
    });

    await this.check({
      scenario: "storage-health", category: "cold-archive",
      action: "verify split-at-export profiles, event-only compaction, and catalog referential integrity",
      target: "oscar_archive_generation/oscar_archive_schema",
      expected: "every RAW_EVENTS, RAW_TELEMETRY, DAILY_EVENTS, legacy DAILY_TELEMETRY, and MONTHLY_EVENTS generation is strictly stream-separated, summary-populated, leaves RAW_TELEMETRY ocr_bloom NULL, keeps compacted tiers SEALED and parity-verified, with zero non-zero DELETING row counts and zero orphan catalog references",
    }, async () => {
      const value = await poll(
        async () => assessCompactionHealth(await probe.runJson("compaction-health")),
        candidate => compactionHealthIsSafe(candidate),
        {timeoutMs: 30_000, intervalMs: 1_000,
          description: "compaction catalog to reach a consistent boundary"},
      );
      return {passed: compactionHealthIsSafe(value), observed: JSON.stringify(value)};
    });

    if (isOsc40PlusRelease(this.config.storageExpectedRelease)) {
      await this.check({
        scenario: "storage-health", category: "foundation-40",
        action: "verify OSCAR 4.0+ native PG 19 versioned PGDATA, zero anonymous volumes, WGS-84 spatial catalog with zero spatial SQL indexes, zero obs_latest temp spill, and unbuffered MQTT gateway hardening",
        target: this.config.targetHost,
        expected: "PG >= 19 with PGDATA=/var/lib/postgresql/<major>/docker, 0 anonymous volumes, named volume on /var/lib/postgresql without tmpfs mask, /dev/shm >= 256 MiB, 7 nullable double-precision WGS-84 columns with 0 spatial SQL indexes, obsLatestTempBlksWritten=0, gateway keepalive >= 128, and unbuffered /sensorhub/mqtt WebSocket location",
      }, async () => {
        const value = assessFoundation40Health(await probe.runJson("foundation-40-health"));
        return {passed: foundation40HealthIsSafe(value), observed: JSON.stringify(value)};
      });
    }

    if (isV440Release(this.config.storageExpectedRelease)) {
      await this.check({
        scenario: "storage-health",
        category: "scada-hardening",
        action: "verify OSCAR 4.4.0 PG 19 commandstatus BRIN & zero-spill EXPLAIN, bind-mounted /run/oscar-host-ipc, retained-media/v2 & sharded queues, and gateway client_body_buffer_size",
        target: this.config.targetHost,
        expected: "commandstatus_reporttime_brin_idx exists (USING brin, pages_per_range=32) with 0 growing obs/overlay indexes and 0 Materialize/temp-spill CTE barriers in EXPLAIN (FORMAT JSON); /run/oscar-host-ipc bind mount and all 4 control dirs exist non-symlinked; retained-media/v2 has 0 symlinks and 0 legacy lanes/cameras wrappers; gateway client_body_buffer_size >= 512k with 0 /tmp/client_temp warnings",
      }, async () => {
        const raw = await probe.runJson<unknown>("scada-storage-health");
        const assessment = assessGelato44StorageProbe(raw, {requireHostIpcBindMount: true});
        return {passed: assessment.passed, observed: assessment.summary};
      });
    }

    await this.check({
      scenario: "storage-health", category: "cold-archive", action: "verify bounded DuckDB scratch hygiene",
      target: REGRESSION_ARCHIVE_RESOURCES.temporaryDirectory,
      expected: "the private archive-disjoint scratch root contains its exact 0600 lease and no operation or unexpected entries",
    }, async () => {
      const value = await poll(
        async () => assessArchiveScratch(await probe.runJson("archive-scratch-health")),
        scratch => archiveScratchIsSafe(scratch),
        {timeoutMs: 60_000, intervalMs: 1_000,
          description: "DuckDB scratch to retain only its safe lease between bounded operations"},
      );
      const clean = archiveScratchIsSafe(value);
      return {passed: clean, value: clean, observed: JSON.stringify(value)};
    });

    await this.check({
      scenario: "storage-health", category: "retained-media", action: "verify bounded media metadata health",
      target: "retained-media/v1",
      expected: "checkpoint schema 2 and compact hourly/deletion indexes are structurally valid, with no legacy markers, tombstones, partials, or unsafe entries",
    }, async () => {
      const requirePopulated = Boolean(this.config.storageRetainedEventId);
      const value = await poll(
        async () => assessMediaMetadataHealth(await probe.runJson("media-metadata-health")),
        candidate => mediaMetadataHealthIsSafe(candidate, requirePopulated),
        {timeoutMs: 360_000, intervalMs: 1_000,
          description: "retained-media metadata to reach an atomic clean boundary"},
      );
      const passed = mediaMetadataHealthIsSafe(value, requirePopulated);
      if (passed) this.storageHealthMediaMetadataVerified = true;
      return {
        passed,
        observed: JSON.stringify(value),
      };
    });

    await this.check({
      scenario: "storage-health", category: "daily-file", action: "verify durable journal publications",
      target: "dailyfiles",
      expected: isReleaseAtLeast40(this.config.storageExpectedRelease)
        ? "liveOnlyOutputNames routes dailyFile outside PostgreSQL and Parquet while each eligible completed day has an exact 12-key v1 CSV/manifest pair, or a not-yet-eligible current day has durable header-valid journal segments; neither state has links, partials, or unsafe entries"
        : "each eligible completed day has an exact 12-key v1 CSV/manifest pair, or a not-yet-eligible current day has durable header-valid journal segments; neither state has links, partials, or unsafe entries",
    }, async () => {
      const value = await poll(
        () => probe.runJson<DailyJournalStatus>("journal-status"),
        candidate => assessDailyJournalStatus(candidate).passed,
        {timeoutMs: 360_000, intervalMs: 1_000,
          description: "daily-journal inventory to reach an atomic clean boundary"},
      );
      const assessment = assessDailyJournalStatus(value);
      const release = this.config.storageExpectedRelease;
      const liveOnlyRoutingOk = !isReleaseAtLeast40(release) || (
        platform !== undefined &&
        parquetPrimaryOutputNamesMatchRelease(
          platform.outputNames,
          release,
          platform.packagedDefaults.outputNames,
          platform.liveOnlyOutputNames,
          platform.packagedDefaults.liveOnlyOutputNames,
        ) &&
        JSON.stringify(platform.packagedDefaults.liveOnlyOutputNames) ===
          JSON.stringify(expectedLiveOnlyOutputNames(release))
      );
      return {
        passed: assessment.passed && liveOnlyRoutingOk,
        observed: `${assessment.explanation}; liveOnlyOutputNames=${JSON.stringify(platform?.liveOnlyOutputNames ?? [])}; packagedLiveOnlyOutputNames=${JSON.stringify(platform?.packagedDefaults.liveOnlyOutputNames ?? [])}; ${JSON.stringify(value)}`,
      };
    });

    const snapshot = await probe.runJson<unknown>("snapshot");
    const healthMetric = storageMetricFromProbe("storage-health", snapshot);
    this.reporter.storageMetric(healthMetric);

    const latencyPage = await this.browser.oscarPage();
    try {
      await this.check({
        scenario: "storage-health",
        category: "performance",
        action: "verify ConSys API and browser observation query latency and database bloat",
        target: this.config.targetHost,
        expected: "obs_datastreams stays <= 32 MiB, connectionStatus <= 18000 rows/h, oscar_archive_schema_datastream_idx is present, single observation queries complete in <= 500 ms, datastreams?limit=1000 in <= 1000 ms, and 50-stream latest burst in <= 2500 ms",
      }, async () => {
        const latencies = await this.measureConSysQueryLatencies(latencyPage);
        const dsBytes = healthMetric.datastreamsTableBytes ?? null;
        const connRows = healthMetric.connectionStatusRowsLastHour ?? null;
        const idxPresent = healthMetric.archiveSchemaDatastreamIndexPresent ?? null;
        const passed = idxPresent === 1 &&
          dsBytes !== null && dsBytes <= 32 * 1024 * 1024 &&
          connRows !== null && connRows <= 18_000 &&
          latencies.allSucceeded &&
          latencies.datastreamsListMs <= 1_000 &&
          latencies.latestNonArchivedMs <= 500 &&
          latencies.latestPhenomenonNonArchivedMs <= 500 &&
          latencies.latestArchivedMs <= 500 &&
          latencies.latestPhenomenonArchivedMs <= 500 &&
          latencies.unboundedWindowNonArchivedMs <= 500 &&
          latencies.fiftyLaneBurstMs <= 2_500;
        return {
          passed,
          observed: JSON.stringify({
            datastreamsTableBytes: dsBytes,
            connectionStatusRowsLastHour: connRows,
            archiveSchemaDatastreamIndexPresent: idxPresent,
            ...latencies,
          }),
        };
      });

      if (isV440Release(this.config.storageExpectedRelease)) {
        await this.check({
          scenario: "storage-health",
          category: "scada-hardening",
          action: "verify OSCAR 4.4.0 sharded YYYY/MM/ bucket API dual-read fallback",
          target: "/sensorhub/buckets/reports",
          expected: "sharded YYYY/MM/ report objects are readable at both YYYY/MM/<file> and legacy flat <file> paths with exact byte parity",
        }, async () => {
          const listRes = await latencyPage.context().request.get(
            this.viewerUrl("/sensorhub/buckets/reports?limit=25"),
          );
          const listStatus = listRes.status();
          const listedKeys = listRes.ok()
            ? ((await listRes.json().catch(() => [])) as unknown[])
              .filter((k): k is string => typeof k === "string")
            : [];
          await listRes.dispose();
          const bucketSamples: BucketDualReadSample[] = [];
          const shardedCandidate = listedKeys.find((k) => isYearMonthShardedKey(k));
          if (shardedCandidate) {
            const flatKey = stripYearMonthPrefix(shardedCandidate);
            if (flatKey) {
              const shardedUrl = this.viewerUrl(`/sensorhub/buckets/reports/${shardedCandidate.split("/").map(encodeURIComponent).join("/")}`);
              const flatUrl = this.viewerUrl(`/sensorhub/buckets/reports/${encodeURIComponent(flatKey)}`);
              const sRes = await latencyPage.context().request.get(shardedUrl);
              const sStatus = sRes.status();
              const sBytes = sRes.ok() ? (await sRes.body()).length : 0;
              await sRes.dispose();
              const fRes = await latencyPage.context().request.get(flatUrl);
              const fStatus = fRes.status();
              const fBytes = fRes.ok() ? (await fRes.body()).length : 0;
              await fRes.dispose();
              bucketSamples.push({
                bucket: "reports",
                shardedKey: shardedCandidate,
                flatKey,
                shardedStatus: sStatus,
                flatStatus: fStatus,
                shardedBytes: sBytes,
                flatBytes: fBytes,
              });
            }
          }
          const assessment = assessShardedBucketAndMediaV2DualRead({
            bucketSamples,
            requireAtLeastOneBucketSample: false,
          });
          return {
            passed: listStatus === 200 && assessment.passed,
            observed: `listHttp=${listStatus}; listed=${listedKeys.length}; ${assessment.summary}`,
          };
        });
      }
    } finally {
      await latencyPage.close();
    }

    const eventId = this.config.storageRetainedEventId;
    if (!eventId) {
      const metadata = {scenario: "storage-health", category: "retained-media", action: "verify exact-five JPEG API and gallery",
        target: "retained media",
        expected: "a configured retained event or an exact full-run generated alarm proves the API and gallery"};
      if (this.fullRunCanSelfSeedRetainedMedia()) {
        this.retainedMediaProofDeferred = true;
        this.skip(metadata,
          "full profile will self-seed an exact alarm UUID and run this proof after accelerated retention");
      } else if (this.config.storageWorkflow === "required") {
        this.reporter.outcome(metadata.scenario, metadata.category, metadata.action, metadata.target,
          metadata.expected,
          "STORAGE_RETAINED_EVENT_ID is missing and this run cannot self-seed retained media",
          "incorrect", 0);
      } else this.skip(metadata, "no retained-media fixture event configured");
    } else await this.proveConfiguredRetainedMediaEvent(eventId, "storage-health");

    const legacyId = this.config.storageLegacyEventId;
    if (legacyId) {
      const page = await this.browser.oscarPage();
      try {
        await this.check({scenario: "storage-health", category: "viewer", action: "use legacy video fallback",
          target: legacyId, expected: "a 404 retained-media response falls back to the legacy video player"}, async () => {
          const api = await page.context().request.get(this.viewerUrl(
            `/sensorhub/buckets/videos/media/${encodeURIComponent(legacyId)}`));
          const apiMissing = api.status() === 404;
          await api.dispose();
          const node = this.config.storageEventNodeId ? `&nodeId=${encodeURIComponent(this.config.storageEventNodeId)}` : "";
          await this.goto(page, `/event-details?eventId=${encodeURIComponent(legacyId)}${node}`);
          const video = page.locator("video").first();
          await video.waitFor({timeout: this.config.eventTimeoutMs});
          return {passed: apiMissing && await video.isVisible() &&
            await page.getByTestId("retained-media-gallery").count() === 0,
          observed: `API 404=${apiMissing}; legacy video visible=${await video.isVisible()}`};
        });
      } finally { await page.close(); }
    }
  } finally { await probe.cleanup(); }
}



export async function storageLifecycle(this: ScenarioRunnerHost): Promise<void> {
  if (this.storageUnavailable("storage-lifecycle")) return;
  const probe = this.alarmMediaProbe ?? this.createStorageProbe();
  let apiPage: Page | undefined;
  let directJournalLaneUid: string | undefined;
  let directJournalAfterAppend: DirectJournalLaneState | undefined;
  try {
    const platform = assessStoragePlatform(await probe.runJson("platform"));
    const profileAccepted = await this.check({scenario: "storage-lifecycle", category: "configuration", action: "verify accelerated disposable profile",
      target: this.config.targetHost,
      expected: "the exact OSCAR 3.9.2 release, fresh 30-minute PARQUET_PRIMARY staging profile, lean mutable-parent indexes, and explicit zero-day/five-frame alarm-media test profile are running"}, async () => {
      const media = platform.videoRetention;
      const resources = platform.archiveResources;
      const passed = storagePlatformHasExactReleaseIdentity(
        platform, this.config.storageExpectedRelease, this.config.storageBackupMode,
      ) &&
          platform.archiveEnabled === true && platform.deleteHotAfterArchive === true &&
          Object.entries(REGRESSION_ARCHIVE_POLICY).every(([key, expected]) =>
            platform[key as keyof typeof REGRESSION_ARCHIVE_POLICY] === expected) &&
          parquetPrimaryOutputNamesMatchRelease(
            platform.outputNames,
            this.config.storageExpectedRelease,
            platform.packagedDefaults.outputNames,
            platform.liveOnlyOutputNames,
            platform.packagedDefaults.liveOnlyOutputNames,
          ) &&
          platform.observationIndexes.genericPayloadGinAbsent &&
          platform.observationIndexes.requiredPresent ===
            platform.observationIndexes.requiredCount &&
          platform.observationIndexes.missingNames.length === 0 &&
          platform.observationIndexes.eventPathGinExact &&
          platform.observationIndexes.numericEventIndexesExact &&
          platform.schemaVersion === OSCAR_STORAGE_SCHEMA_VERSION &&
          platform.schemaChecksum === OSCAR_STORAGE_SCHEMA_CHECKSUM &&
          resources.memoryLimitMegabytes === REGRESSION_ARCHIVE_RESOURCES.memoryLimitMegabytes &&
          resources.threads === REGRESSION_ARCHIVE_RESOURCES.threads &&
          resources.maximumTemporaryMegabytes ===
            REGRESSION_ARCHIVE_RESOURCES.maximumTemporaryMegabytes &&
          resources.maximumConcurrentSessions ===
            REGRESSION_ARCHIVE_RESOURCES.maximumConcurrentSessions &&
          resources.sessionAcquireTimeoutSeconds ===
            REGRESSION_ARCHIVE_RESOURCES.sessionAcquireTimeoutSeconds &&
          resources.temporaryDirectory === REGRESSION_ARCHIVE_RESOURCES.temporaryDirectory &&
          media.enabled === REGRESSION_MEDIA_RETENTION.enabled &&
          media.timeToRetentionDays === REGRESSION_MEDIA_RETENTION.timeToRetentionDays &&
          media.queryPeriodMinutes === REGRESSION_MEDIA_RETENTION.queryPeriodMinutes &&
          media.maximumCatchUpHours === REGRESSION_MEDIA_RETENTION.maximumCatchUpHours &&
          media.lateArrivalOverlapHours === REGRESSION_MEDIA_RETENTION.lateArrivalOverlapHours &&
          media.lateArrivalScanPeriodMinutes ===
            REGRESSION_MEDIA_RETENTION.lateArrivalScanPeriodMinutes &&
          media.lateArrivalCatchUpHours === REGRESSION_MEDIA_RETENTION.lateArrivalCatchUpHours &&
          media.reconciliationCatchUpHours ===
            REGRESSION_MEDIA_RETENTION.reconciliationCatchUpHours &&
          media.reconciliationPeriodHours ===
            REGRESSION_MEDIA_RETENTION.reconciliationPeriodHours &&
          media.occupancyStreamRefreshMinutes ===
            REGRESSION_MEDIA_RETENTION.occupancyStreamRefreshMinutes &&
          media.frameCount === REGRESSION_MEDIA_RETENTION.frameCount &&
          media.jpegQuality === REGRESSION_MEDIA_RETENTION.jpegQuality &&
          media.sourceRollbackGraceHours === REGRESSION_MEDIA_RETENTION.sourceRollbackGraceHours &&
          media.metadataReclamationWorkLimit ===
            REGRESSION_MEDIA_RETENTION.metadataReclamationWorkLimit &&
          media.maintenanceWorkLimit === REGRESSION_MEDIA_RETENTION.maintenanceWorkLimit;
      return {
        passed,
        value: passed,
        observed: JSON.stringify(platform),
      };
    });
    if (!profileAccepted) {
      throw new Error(
        "Storage lifecycle refused because the exact 3.9.2 stage/archive/media test profile failed",
      );
    }

    if (this.config.storageBackupWorkflow !== "disabled" &&
        this.config.storageBackupMode === "disabled") {
      await this.check({
        scenario: "storage-lifecycle", category: "backup", action: "prove disabled mode refuses safely",
        target: this.config.targetHost,
        expected: "all backup-family commands reject without changing services, backup state, or any legacy host WAL path",
      }, async () => {
        const value = await probe.runJson<Record<string, unknown>>("backup-mode-check");
        const passed = value.mode === "disabled" && value.commandsRejected === true &&
          value.backupTreeUnchanged === true && value.legacyWalTreeUnchanged === true &&
          value.servicesUnchanged === true && value.backupEpochsUnchanged === true;
        return {passed, observed: JSON.stringify(value)};
      });
    } else if (this.config.storageBackupWorkflow !== "disabled" &&
        this.config.storageBackupMode === "single" &&
        !this.backupPreflightCompleted) {
      const backupPreflightAccepted = await this.verifySingleModeBackupPreflight(
        "storage-lifecycle",
        probe,
      );
      if (!backupPreflightAccepted) {
        throw new Error(
          "Storage lifecycle mutation refused because single-mode backup root preflight failed",
        );
      }
    }

    const retentionRuntimeAccepted = await this.check({
      scenario: "storage-lifecycle", category: "configuration",
      action: "verify accelerated retained-media worker is active",
      target: this.config.targetHost,
      expected: `the durable scan cursor is valid and no more than ${REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS} seconds behind the zero-day eligible cutoff`,
    }, async () => {
      const value = await poll(
        async () => assessRetentionRuntimeHealth(
          await probe.runJson("retention-runtime-health"),
        ),
        runtime => retentionRuntimeReady(
          runtime,
          REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS,
        ),
        {timeoutMs: 90_000, intervalMs: 5_000,
          description: "accelerated retained-media scan cursor to become current"},
      );
      const passed = retentionRuntimeReady(
        value,
        REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS,
      );
      return {passed, value: passed, observed: JSON.stringify(value)};
    });
    if (!retentionRuntimeAccepted) {
      throw new Error(
        "Storage lifecycle mutation refused because the retained-media worker is still using or catching up from an older runtime profile",
      );
    }

    const scratchAccepted = await this.check({
      scenario: "storage-lifecycle", category: "cold-archive",
      action: "verify clean DuckDB scratch before stage observation",
      target: REGRESSION_ARCHIVE_RESOURCES.temporaryDirectory,
      expected: "the private archive-disjoint scratch root contains only its exact safe lease between archive operations",
    }, async () => {
      const value = await poll(
        async () => assessArchiveScratch(await probe.runJson("archive-scratch-health")),
        scratch => archiveScratchIsSafe(scratch),
        {timeoutMs: 60_000, intervalMs: 1_000,
          description: "pre-lifecycle DuckDB scratch to retain only its safe lease"},
      );
      const clean = archiveScratchIsSafe(value);
      return {passed: clean, value: clean, observed: JSON.stringify(value)};
    });
    if (!scratchAccepted) {
      throw new Error("Storage lifecycle mutation refused because DuckDB scratch did not become clean");
    }

    if (this.generatedAlarmMedia.size === 0 && this.retainedBackupExpectations.size === 0) {
      const configuredEvent = this.config.storageRetainedEventId;
      if (!configuredEvent) {
        this.reporter.outcome(
          "storage-lifecycle", "retained-media", "require retained-media proof before mutation",
          this.config.testLaneLabel,
          "at least one generated alarm or explicitly configured retained event proves exact five-frame retention",
          "no generated alarm and STORAGE_RETAINED_EVENT_ID is unset",
          "incorrect", 0,
        );
        throw new Error(
          "Storage lifecycle mutation refused without generated or explicitly configured retained-media proof",
        );
      }
      const configuredProof = await this.proveConfiguredRetainedMediaEvent(
        configuredEvent,
        "storage-lifecycle",
      );
      if (!configuredProof) {
        throw new Error("Storage lifecycle mutation refused because configured retained-media proof failed");
      }
    }

    const configuredLane = this.config.laneConfigOracle?.lanes.find(
      lane => lane.name === this.config.testLaneLabel,
    );
    if (!configuredLane) {
      throw new Error("Direct daily-file proof requires the reserved lane in OSCAR_LANE_CONFIG_PATH");
    }
    directJournalLaneUid = configuredLane.uniqueId.startsWith("urn:")
      ? configuredLane.uniqueId
      : `urn:osh:system:lane:${configuredLane.uniqueId}`;
    directJournalAfterAppend = await this.check<DirectJournalLaneState>({
      scenario: "storage-lifecycle", category: "daily-file", action: "prove direct journal append",
      target: directJournalLaneUid,
      expected: "an emulator fault transition appends durable bytes directly to the exact lane journal without unsafe or partial entries",
    }, async () => {
      const before = await probe.runJson<DirectJournalLaneState>(
        "journal-lane-state",
        [directJournalLaneUid!],
      );
      try {
        await this.emulator.waitForIdle(this.config.testRpmId);
        await this.emulator.fault(this.config.testRpmId, "tamper", true);
        await this.emulator.waitForStatus(
          this.config.testRpmId,
          status => status.tamper_fault,
          "direct-journal tamper transition to assert",
        );
        await sleep(1_000);
      } finally {
        await this.emulator.fault(this.config.testRpmId, "tamper", false).catch(() => undefined);
        await this.emulator.waitForStatus(
          this.config.testRpmId,
          status => !status.tamper_fault,
          "direct-journal tamper transition to clear",
        ).catch(() => undefined);
      }
      const after = await poll(
        () => probe.runJson<DirectJournalLaneState>("journal-lane-state", [directJournalLaneUid!]),
        state => state.present && directJournalInventoryValid(state) &&
          state.bytes > before.bytes && state.files > 0,
        {timeoutMs: 30_000, intervalMs: 1_000, description: "reserved lane journal bytes to advance"},
      );
      const passed = after.present && directJournalInventoryValid(after) &&
        after.bytes > before.bytes && after.files > 0 &&
        after.openSegments + after.sealedSegments > 0 && after.partialFiles === 0 &&
        after.unsafeEntries === 0;
      return {passed, ...(passed ? {value: after} : {}), observed: JSON.stringify({before, after})};
    });
    if (!directJournalAfterAppend) {
      throw new Error("Storage lifecycle refused to continue after the direct daily-file append proof failed");
    }
    await this.verifyGeneratedAlarmRetention(probe);
    if (this.retainedBackupExpectations.size === 0) {
      throw new Error(
        "Storage lifecycle mutation refused because no exact retained-media set completed certification",
      );
    }
    await this.check({
      scenario: "storage-lifecycle", category: "retained-media",
      action: "verify compact media metadata after retention",
      target: "retained-media/v1",
      expected: "generated five-frame media has schema-2 checkpoint state and compact hourly processed indexes with no legacy or unsafe metadata",
    }, async () => {
      const requirePopulated = this.generatedAlarmMedia.size > 0;
      if (this.storageHealthMediaMetadataVerified) {
        // storage-health already completed a full 5M-inode walk and pre-backup below executes
        // a second full walk after restart; use --indexes-only here to verify checkpoint and
        // binary index updates immediately after alarm retention without a redundant 5M-inode scan.
        const value = await poll(
          async () => assessMediaMetadataHealth(
            await probe.runJson("media-metadata-health", ["--indexes-only"]),
          ),
          candidate => mediaMetadataIndexesAreSafe(candidate, requirePopulated),
          {timeoutMs: 360_000, intervalMs: 1_000,
            description: "retained-media metadata indexes to reach an atomic clean boundary"},
        );
        return {passed: mediaMetadataIndexesAreSafe(value, requirePopulated), observed: JSON.stringify(value)};
      }
      const value = await poll(
        async () => assessMediaMetadataHealth(await probe.runJson("media-metadata-health")),
        candidate => mediaMetadataHealthIsSafe(candidate, requirePopulated),
        {timeoutMs: 360_000, intervalMs: 1_000,
          description: "retained-media metadata to reach an atomic clean boundary"},
      );
      return {passed: mediaMetadataHealthIsSafe(value, requirePopulated), observed: JSON.stringify(value)};
    });
    const lifecycleBefore = storageMetricFromProbe(
      "storage-lifecycle-before",
      await probe.runJson("snapshot", ["--db-only"]),
    );
    this.reporter.storageMetric(lifecycleBefore);
    const beforeLatencyPage = await this.browser.oscarPage();
    let latencyBefore: Awaited<ReturnType<typeof this.measureConSysQueryLatencies>>;
    try {
      latencyBefore = await this.measureConSysQueryLatencies(beforeLatencyPage);
    } finally {
      await beforeLatencyPage.close();
    }
    type PrimaryStageSample = {
      available: boolean;
      storeKey: string;
      idScope: number;
      parentTable: string;
      childTable: string;
      windowStart: string;
      windowEnd: string;
      rowCount: number;
      ownerCount: number;
      markerNonNullRowCount: number;
      coldId: string;
      datastreamId: number;
      coldTime: string;
      oldestReceivedAt: string;
    };
    type PrimaryStageStatus = {
      registryState: "ATTACHED" | "DETACHED" | null;
      relationPresent: boolean;
      inheritsParent: boolean;
      rowCount: number;
      ownerCount: number;
      markerNonNullRowCount: number;
      coldHotPresent: boolean;
      sampleConsistent: boolean;
      selectedGeneration: {
        generationId: string | null;
        generationState: string | null;
        parityVerified: boolean;
        generationRowCount: number | null;
      };
      windowGenerations: {
        generationCount: number;
        generationIds: string[];
        invalidGenerationCount: number;
        nonSealedGenerationCount: number;
        generationRowCount: number;
      };
    };
    type PrimaryStageWitness = {
      relationPresent: boolean;
      fullOwnershipObserved: boolean;
      rowCount: number;
      ownerCount: number;
      ownerGenerationCount: number;
      invalidOwnerGenerationCount: number;
      ownerGenerationRowCount: number;
      generationIds: string[];
      selectedGenerationId: string | null;
      selectedGenerationState: string | null;
      selectedGenerationParityVerified: boolean;
    };
    const stageSample = await poll(
      () => probe.runJson<PrimaryStageSample>("stage-lifecycle-select"),
      value => value.available,
      {timeoutMs: this.config.storageArchiveTimeoutMs, intervalMs: 5_000,
        description: "a completed nonempty 30-minute immutable stage child"},
    );
    const stageSampleAccepted = await this.check({
      scenario: "storage-lifecycle", category: "cold-archive",
      action: "select a newly completed immutable stage child without mutation",
      target: stageSample.childTable,
      expected: "a completed attached LOGGED child still inside its archive-delay window contains only NULL legacy markers and has bounded exact sidecar ownership",
    }, async () => {
      const passed = stageSample.available && stageSample.idScope === this.config.storageDatabaseScope &&
        stageSample.parentTable === "obs" && stageSample.rowCount > 0 &&
        stageSample.ownerCount >= 0 && stageSample.ownerCount <= stageSample.rowCount &&
        stageSample.markerNonNullRowCount === 0 &&
        Number.isFinite(Date.parse(stageSample.windowStart)) &&
        Number.isFinite(Date.parse(stageSample.windowEnd)) &&
        Number.isFinite(Date.parse(stageSample.coldTime)) &&
        Number.isFinite(Date.parse(stageSample.oldestReceivedAt));
      return {passed, value: passed, observed: JSON.stringify(stageSample)};
    });
    if (!stageSampleAccepted) {
      throw new Error("PARQUET_PRIMARY lifecycle refused an invalid immutable stage sample");
    }
    const witness = await this.browser.withExpectedDisruptionPhase(() =>
      probe.runJson<PrimaryStageWitness>("stage-lifecycle-witness", [
        stageSample.childTable, stageSample.storeKey, String(stageSample.idScope),
        String(stageSample.rowCount), stageSample.coldId,
        String(Math.min(7_200, Math.ceil(this.config.storageArchiveTimeoutMs / 1_000))),
      ]),
    );
    const ownershipWitnessAccepted = await this.check({
      scenario: "storage-lifecycle", category: "cold-archive",
      action: "witness exact multi-generation ownership before retirement",
      target: stageSample.childTable,
      expected: "while a read-only ACCESS SHARE lock keeps the child present, every exact row has one compact sidecar owner and every distinct owner generation is parity-verified ACTIVE or SEALED",
    }, async () => {
      const passed = witness.relationPresent && witness.fullOwnershipObserved &&
        witness.rowCount === stageSample.rowCount &&
        witness.ownerCount === stageSample.rowCount &&
        witness.ownerGenerationCount > 0 &&
        witness.ownerGenerationCount === witness.generationIds.length &&
        new Set(witness.generationIds).size === witness.generationIds.length &&
        witness.invalidOwnerGenerationCount === 0 &&
        witness.ownerGenerationRowCount === stageSample.rowCount &&
        witness.generationIds.every(id =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) &&
        typeof witness.selectedGenerationId === "string" &&
        witness.generationIds.includes(witness.selectedGenerationId) &&
        ["ACTIVE", "SEALED"].includes(witness.selectedGenerationState ?? "") &&
        witness.selectedGenerationParityVerified;
      return {passed, value: passed, observed: JSON.stringify({stageSample, witness})};
    });
    if (!ownershipWitnessAccepted) {
      throw new Error("PARQUET_PRIMARY lifecycle did not witness exact verified child ownership");
    }
    const sameWitnessedGenerationIds = (ids: string[]): boolean =>
      ids.length === witness.generationIds.length &&
      ids.every((id, index) => id === witness.generationIds[index]);
    const retired = await poll(
      () => probe.runJson<PrimaryStageStatus>("stage-lifecycle-status", [
        stageSample.childTable, stageSample.storeKey, String(stageSample.idScope),
        stageSample.coldId, String(stageSample.datastreamId),
        stageSample.windowStart, stageSample.windowEnd, witness.selectedGenerationId!,
      ]),
      value => value.sampleConsistent && value.registryState === null &&
        !value.relationPresent && !value.coldHotPresent &&
        value.selectedGeneration.generationState === "SEALED" &&
        value.selectedGeneration.parityVerified &&
        value.windowGenerations.generationCount === witness.ownerGenerationCount &&
        sameWitnessedGenerationIds(value.windowGenerations.generationIds) &&
        value.windowGenerations.invalidGenerationCount === 0 &&
        value.windowGenerations.nonSealedGenerationCount === 0 &&
        value.windowGenerations.generationRowCount === stageSample.rowCount,
      {timeoutMs: this.config.storageArchiveTimeoutMs, intervalMs: 2_000,
        description: "checksum/parity-verified whole-child retirement"},
    );
    const archived = retired.selectedGeneration;
    await this.check({
      scenario: "storage-lifecycle", category: "cold-archive",
      action: "retire one verified immutable child as a whole relation",
      target: stageSample.childTable,
      expected: "the catalog entry and physical child disappear only after every witnessed generation passes parity and the selected observation remains in sealed Parquet; no row marker is used",
    }, async () => {
      const passed = retired.sampleConsistent && retired.registryState === null &&
        !retired.relationPresent && !retired.inheritsParent && !retired.coldHotPresent &&
        retired.markerNonNullRowCount === 0 && archived.parityVerified &&
        archived.generationState === "SEALED" &&
        archived.generationId === witness.selectedGenerationId &&
        retired.windowGenerations.generationCount === witness.ownerGenerationCount &&
        sameWitnessedGenerationIds(retired.windowGenerations.generationIds) &&
        retired.windowGenerations.invalidGenerationCount === 0 &&
        retired.windowGenerations.nonSealedGenerationCount === 0 &&
        retired.windowGenerations.generationRowCount === stageSample.rowCount &&
        typeof archived.generationId === "string";
      return {passed, value: passed, observed: JSON.stringify({stageSample, witness, retired})};
    });
    if (!archived.generationId) {
      throw new Error("Whole-child retirement produced no queryable archive generation");
    }
    const afterWholeChildRetirement = storageMetricFromProbe(
      "storage-lifecycle-after-whole-child-retirement",
      await probe.runJson("snapshot", ["--db-only"]),
    );
    this.reporter.storageMetric(afterWholeChildRetirement);
    const exportDisruptionPhase = "storage-lifecycle-export-disruption";
    await this.metrics.sample();
    this.reporter.expectRemoteMetricDisruptionPhase(exportDisruptionPhase);
    this.metrics.setPhase(exportDisruptionPhase);
    try {
      await this.check({scenario: "storage-lifecycle", category: "portability", action: "export portable archive",
        target: archived.generationId,
        expected: "export contains hash-valid Parquet, manifests, schema material, query.sql, and README"}, async () => {
        const value = await probe.runJson<Record<string, unknown>>(
          "export-check", [archived.generationId!]);
        return {passed: value.checksumVerified === true && Number(value.parquetFiles) > 0 &&
          value.querySql === true && value.readme === true, observed: JSON.stringify(value)};
      });
    } finally {
      this.metrics.setPhase("storage-lifecycle-post-export");
      await this.metrics.sample();
    }
    await this.check({scenario: "storage-lifecycle", category: "portability",
      action: "exercise deployed archive-object helper", target: archived.generationId,
      expected: "the image helper verifies and copies a cataloged object by hash and rejects checksum mismatch and traversal"}, async () => {
      const value = await probe.runJson<Record<string, unknown>>(
        "archive-helper-check", [archived.generationId!]);
      const passed = ["verified", "copied", "copyChecksumValid", "mismatchRejected", "traversalRejected"]
        .every(field => value[field] === true);
      return {passed, observed: JSON.stringify(value)};
    });
    apiPage = await this.browser.oscarPage();
    const request = apiPage.context().request;
    const coldPublicId = encodeOshBigId(
      this.config.storageDatabaseScope, BigInt(stageSample.coldId));
    const streamPublicId = encodeOshBigId(
      this.config.storageDatabaseScope, BigInt(stageSample.datastreamId));
    await this.check({scenario: "storage-lifecycle", category: "mixed-tier-query", action: "query cold event by ID",
      target: coldPublicId, expected: "the archived observation remains queryable by its exact public ID after its whole PostgreSQL child is dropped"}, async () => {
      const response = await request.get(this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(coldPublicId)}`));
      try {
        const status = response.status();
        if (!response.ok()) {
          return {passed: false,
            observed: `generation=${archived.generationState}; child present=${retired.relationPresent}; HTTP ${status}`};
        }
        const body = await response.json();
        const record = body && typeof body === "object" ? body as Record<string, unknown> : null;
        const idMatches = record?.id === coldPublicId;
        const streamMatches = record?.["datastream@id"] === streamPublicId;
        return {passed: archived.generationState === "SEALED" && idMatches && streamMatches,
          observed: `generation=${archived.generationState}; child present=${retired.relationPresent}; HTTP ${status}; id=${String(record?.id)}; datastream=${String(record?.["datastream@id"])}`};
      } finally {
        await response.dispose();
      }
    });
    const hotSample = await poll(
      () => probe.runJson<{available: boolean; hotId: string | null; hotTime: string | null}>(
        "stage-lifecycle-hot", [String(stageSample.datastreamId), stageSample.coldId]),
      value => value.available && typeof value.hotId === "string" &&
        typeof value.hotTime === "string",
      {timeoutMs: this.config.storageArchiveTimeoutMs, intervalMs: 2_000,
        description: "a current attached hot sample for the archived datastream"},
    );
    if (!hotSample.hotId || !hotSample.hotTime) {
      throw new Error("Mixed-tier retrieval found no current attached hot sample");
    }
    const hotPublicId = encodeOshBigId(
      this.config.storageDatabaseScope, BigInt(hotSample.hotId));
    const hotTime = hotSample.hotTime;
    await this.check({scenario: "storage-lifecycle", category: "mixed-tier-query", action: "query mixed hot/cold range",
      target: streamPublicId, expected: "bounded ascending and descending filters over one datastream expose the exact cold Parquet ID and a current attached-stage ID"}, async () => {
      const start = new Date(Date.parse(stageSample.coldTime) - 60_000).toISOString();
      const end = new Date(Date.parse(hotTime) + 60_000).toISOString();
      const base = `/sensorhub/api/datastreams/${encodeURIComponent(streamPublicId)}/observations?phenomenonTime=${encodeURIComponent(`${start}/${end}`)}&limit=10000`;
      const ascending = await request.get(this.viewerUrl(`${base}&order=asc`));
      const descending = await request.get(this.viewerUrl(`${base}&order=desc`));
      try {
        if (!ascending.ok() || !descending.ok()) {
          return {passed: false,
            observed: `ascending HTTP ${ascending.status()}; descending HTTP ${descending.status()}`};
        }
        const ascendingIds = parseCollectionIds(await ascending.json());
        const descendingIds = parseCollectionIds(await descending.json());
        const ascColdIndex = ascendingIds.indexOf(coldPublicId);
        const ascHotIndex = ascendingIds.indexOf(hotPublicId);
        const descHotIndex = descendingIds.indexOf(hotPublicId);
        const descColdIndex = descendingIds.indexOf(coldPublicId);
        const coldFound = ascColdIndex >= 0 && descColdIndex >= 0;
        const hotFound = ascHotIndex >= 0 && descHotIndex >= 0;
        const ordered = coldFound && hotFound &&
          ascColdIndex < ascHotIndex && descHotIndex < descColdIndex;
        return {passed: ordered,
          observed: `ascending=${ascendingIds.length}, cold=${ascColdIndex}, hot=${ascHotIndex}; descending=${descendingIds.length}, hot=${descHotIndex}, cold=${descColdIndex}`};
      } finally {
        await ascending.dispose();
        await descending.dispose();
        }
    });
    await this.check({scenario: "storage-lifecycle", category: "cold-archive",
      action: "verify lifecycle left no partial archive artifacts", target: this.config.targetHost,
      expected: "post-purge archive verification passes with no archive-object or WAL partial artifacts"}, async () => {
      const value = await poll(
        async () => assessArchiveHealth(await probe.runJson("archive-health")),
        candidate => candidate.failedJobs === 0 && candidate.parityFailures === 0 &&
          candidate.incompleteActiveObjects === 0 && candidate.archivePartialArtifacts === 0 &&
          candidate.walPartialArtifacts === 0 && candidate.checksumVerificationPassed,
        {timeoutMs: 60_000, intervalMs: 2_000,
          description: "post-lifecycle archive verification to reach a quiescent clean boundary"},
      );
      return {passed: value.failedJobs === 0 && value.parityFailures === 0 &&
        value.incompleteActiveObjects === 0 && value.archivePartialArtifacts === 0 &&
        value.walPartialArtifacts === 0 && value.checksumVerificationPassed,
      observed: JSON.stringify(value)};
    });
    await this.check({
      scenario: "storage-lifecycle", category: "cold-archive",
      action: "verify DuckDB operation scratch cleanup",
      target: REGRESSION_ARCHIVE_RESOURCES.temporaryDirectory,
      expected: "archive/export/query/count/delete sessions remove every operation directory while preserving the exact safe lease",
    }, async () => {
      const value = await poll(
        async () => assessArchiveScratch(await probe.runJson("archive-scratch-health")),
        scratch => archiveScratchIsSafe(scratch),
        {timeoutMs: 60_000, intervalMs: 1_000,
          description: "post-lifecycle DuckDB scratch to retain only its safe lease"},
      );
      return {passed: archiveScratchIsSafe(value), observed: JSON.stringify(value)};
    });
    const lifecycleRestartPhase = "storage-lifecycle-restart-disruption";
    // Finish any interval sample that captured the steady-state phase before allowing the
    // supported restart. Otherwise that in-flight sample can observe the deliberate outage but
    // be mislabeled as ordinary storage-lifecycle activity.
    await this.metrics.sample();
    this.reporter.expectRemoteMetricDisruptionPhase(lifecycleRestartPhase);
    this.metrics.setPhase(lifecycleRestartPhase);
    try {
      await this.browser.withExpectedDisruptionPhase(async () => {
        await this.check({scenario: "storage-lifecycle", category: "daily-file", action: "recover journal after OSCAR restart",
          target: this.config.targetHost, expected: "OSCAR becomes healthy with no recovery errors or partial publications"}, async () => {
        const value = await probe.runJson<{
          healthy: boolean;
          segmentsChecked: number;
          segmentsPreserved: number;
          segmentFailures: number;
          partialFiles: number;
          recoveryErrors: number;
          shutdownErrors: number;
          cameraRecordingErrors: number;
          scratchBeforeRestartCount: number;
          scratchAfterRestartCount: number;
          staleScratchAfterRestartCount: number;
          scratchBeforeRestart: string[];
          scratchAfterRestart: string[];
          staleScratchAfterRestart: string[];
        }>("journal-restart", [directJournalLaneUid!]);
        const scratchRestart = assessArchiveScratchRestart(value);
        const lane = await probe.runJson<DirectJournalLaneState>(
          "journal-lane-state",
          [directJournalLaneUid!],
        );
        const laneDurable = lane.present && directJournalInventoryValid(lane) &&
          directJournalRestartPreserved(directJournalAfterAppend!, lane) &&
          lane.files > 0 && lane.openSegments + lane.sealedSegments > 0 &&
          lane.partialFiles === 0 && lane.unsafeEntries === 0;
        const exactRestartPreservation = Number.isSafeInteger(value.segmentsChecked) &&
          value.segmentsChecked > 0 && value.segmentsPreserved === value.segmentsChecked &&
          value.segmentFailures === 0;
          return {passed: value.healthy && exactRestartPreservation &&
            value.partialFiles === 0 && value.recoveryErrors === 0 &&
            value.shutdownErrors === 0 && value.cameraRecordingErrors === 0 && laneDurable &&
            archiveScratchRestartIsSafe(scratchRestart),
          observed: JSON.stringify({restart: value, scratchRestart, lane,
            preRestart: directJournalAfterAppend})};
        });
      });
    } finally {
      this.metrics.setPhase("storage-lifecycle-post-restart");
    }

    if (isV420Release(this.config.storageExpectedRelease)) {
      await this.check({
        scenario: "storage-lifecycle",
        category: "cold-boot-storm",
        action: "verify post-restart concurrent cold-boot contention storm across v4.2.0 diagnostics, vehicle-search, and host-admin APIs",
        target: `${V420_ENDPOINTS.operationalAnalytics}, ${OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment}, ${V420_ENDPOINTS.subsystems}, /vehicle-search, and ${V420_ENDPOINTS.hostAdminStatus}`,
        expected:
          `all 5 concurrent cold-boot GETs return HTTP 200 with zero 5xx/timeouts, diagnostics/host-admin <= ${COLD_BOOT_DIAGNOSTICS_MAX_MS}ms, vehicle-search <= ${COLD_BOOT_VEHICLE_SEARCH_MAX_MS}ms, valid schemas, and backfill.processedMonths <= backfill.totalMonthsDiscovered`,
      }, async () => {
        const stormPage = await this.browser.oscarPage();
        try {
          const authHeader = `Basic ${Buffer.from(`${this.config.oscarUsername}:${this.config.oscarPassword}`).toString("base64")}`;
          const timedStormGet = async (path: string, timeoutMs: number): Promise<ColdBootProbeSample> => {
            const started = performance.now();
            try {
              const res = await stormPage.context().request.get(this.viewerUrl(path), {
                headers: {Accept: "application/json", Authorization: authHeader},
                timeout: timeoutMs,
              });
              const status = res.status();
              const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
              await res.dispose();
              return {status, durationMs: Math.round(performance.now() - started), body};
            } catch (error) {
              return {
                status: 0,
                durationMs: Math.round(performance.now() - started),
                body: null,
                error: describeError(error),
              };
            }
          };

          const [operationalAnalytics, operatorAssessment, subsystems, vehicleSearch, hostAdminStatus] =
            await Promise.all([
              timedStormGet(
                `${V420_ENDPOINTS.operationalAnalytics}?windowDays=3650&granularity=monthly`,
                COLD_BOOT_DIAGNOSTICS_MAX_MS + 10_000,
              ),
              timedStormGet(
                `${OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment}?windowDays=30`,
                COLD_BOOT_DIAGNOSTICS_MAX_MS + 10_000,
              ),
              timedStormGet(V420_ENDPOINTS.subsystems, COLD_BOOT_DIAGNOSTICS_MAX_MS + 10_000),
              timedStormGet(
                `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${ADVERSARIAL_STARTS_WITH_QUERY}&matchMode=startsWith&limit=50`,
                COLD_BOOT_VEHICLE_SEARCH_MAX_MS + 10_000,
              ),
              timedStormGet(V420_ENDPOINTS.hostAdminStatus, COLD_BOOT_DIAGNOSTICS_MAX_MS + 10_000),
            ]);

          const assessment = assessColdBootStorm({
            operationalAnalytics,
            operatorAssessment,
            subsystems,
            vehicleSearch,
            hostAdminStatus,
          });
          return {
            passed: assessment.passed,
            observed: assessment.failures.length > 0
              ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
              : assessment.summary,
          };
        } finally {
          await stormPage.close();
        }
      });
    }

    if (this.config.storageBackupWorkflow !== "disabled" &&
        this.config.storageBackupMode === "single") {
      await this.check({scenario: "storage-lifecycle", category: "backup", action: "create and automatically verify backup",
        target: this.config.targetHost,
      expected: "single mode publishes one authenticated CURRENT schema-v2 snapshot with streamed WAL, no cumulative WAL archive, exact media/journal inventory, and crash-safe atomic replacement without restore"}, async () => {
        // Startup reclamation may briefly remove expired processed-index buckets before the
        // first scheduled overlap scan republishes current observations. Cross one complete
        // configured scan interval before freezing the exact backup inventory.
        await sleep(REGRESSION_MEDIA_RETENTION.queryPeriodMinutes * 60_000 + 15_000);
        let previousProcessedFiles = -1;
        let previousDeletionFiles = -1;
        let stableMetadataSamples = 0;
        // Poll lightweight --indexes-only (<200ms) until processed/deletion index buckets stabilize
        // across consecutive clean samples, then execute ONE full 5M-inode media-metadata-health
        // audit immediately before quiesced backup creation.
        await poll(
          async () => assessMediaMetadataHealth(
            await probe.runJson("media-metadata-health", ["--indexes-only"]),
          ),
          (value) => {
            const processedDelta = previousProcessedFiles < 0
              ? 0 : value.processedIndexFiles - previousProcessedFiles;
            const deletionStable = previousDeletionFiles < 0
              ? true : value.deletionIndexFiles === previousDeletionFiles;
            const processedStable = previousProcessedFiles >= 0 &&
              processedDelta >= 0 && processedDelta <= 1;
            const safe = mediaMetadataIndexesAreSafe(value, true);
            previousProcessedFiles = value.processedIndexFiles;
            previousDeletionFiles = value.deletionIndexFiles;
            stableMetadataSamples = safe && processedStable && deletionStable
              ? stableMetadataSamples + 1 : (safe ? 1 : 0);
            return safe && stableMetadataSamples >= 3;
          },
          {timeoutMs: 1_200_000, intervalMs: 5_000,
            description: "retained-media indexes to repopulate and stabilize after restart"},
        );
        const mediaBeforeBackup = assessMediaMetadataHealth(
          await probe.runJson("media-metadata-health"),
        );
        if (!mediaMetadataHealthIsSafe(mediaBeforeBackup, true)) {
          throw new Error(
            `Post-restart retained-media full audit failed before backup: ${JSON.stringify(mediaBeforeBackup)}`,
          );
        }
        const retainedExpectations = [...this.retainedBackupExpectations.values()].sort().slice(-8);
        if (retainedExpectations.length === 0) {
          throw new Error("Backup certification requires at least one exact retained-media set");
        }
        const backupDisruptionPhase = "storage-lifecycle-backup-disruption";
        await this.metrics.sample();
        this.reporter.expectRemoteMetricDisruptionPhase(backupDisruptionPhase);
        this.metrics.setPhase(backupDisruptionPhase);
        const backupCheckArgs = this.config.skipRedundantBackupReverify
          ? ["--skip-redundant-backup-reverify", ...retainedExpectations]
          : retainedExpectations;
        let value: Record<string, unknown>;
        try {
          value = await this.browser.withExpectedDisruptionPhase(() =>
            probe.runJson<Record<string, unknown>>(
              "backup-check",
              backupCheckArgs,
            ),
          );
        } finally {
          this.metrics.setPhase("storage-lifecycle-post-backup");
        }
        const exactMembers = Number(value.retainedMediaExactMembersVerified);
        const expectedMembers = Number(value.retainedMediaExpectedMembers);
        const expectedProcessed = Number(value.expectedProcessedIndexes);
        const expectedDeletion = Number(value.expectedDeletionIndexes);
        const metadataIncluded = value.retainedMediaPrefixPresent === true &&
          value.mediaMetadataCheckpointIncluded === true &&
          Number(value.retainedMediaExpectedSets) === retainedExpectations.length &&
          Number.isSafeInteger(expectedMembers) && expectedMembers > retainedExpectations.length * 6 &&
          exactMembers === expectedMembers && mediaBeforeBackup.processedIndexFiles > 0 &&
          Number.isSafeInteger(expectedProcessed) && expectedProcessed >= 0 &&
          Number(value.processedObservationIndexesIncluded) === expectedProcessed &&
          Number(value.deletionIndexesIncluded) === expectedDeletion;
        const deletionMetadataIncluded = Number.isSafeInteger(Number(value.deletionIndexesIncluded)) &&
          Number.isSafeInteger(expectedDeletion) && expectedDeletion >= 0 &&
          Number(value.deletionIndexesIncluded) === expectedDeletion;
        const snapshotLayout = assessSingleModeBackupSnapshotLayout(value);
        return {passed: value.automaticVerification === true && value.supportedVerification === true &&
          value.backupMode === "single" && Number(value.schemaVersion) === 2 &&
          value.currentAuthenticated === true && Number(value.currentSnapshotCount) === 1 &&
          snapshotLayout.passed &&
          value.walArchiveTarAbsent === true && value.streamedWalPresent === true &&
          Number(value.stagingArtifacts) === 0 && value.atomicStateMachineExact === true &&
          value.pruneRetired === true &&
          value.independentCoreAuthentication === true &&
          value.authenticatedManifest === true && value.journalConfirmationAuthenticated === true &&
          value.regularMarkers === true && value.epochValid === true &&
          value.verifiedEpoch === true && value.archiveGenerationInventoryExact === true &&
          Number.isSafeInteger(Number(value.archiveGenerationCount)) && Number(value.archiveGenerationCount) >= 0 &&
          Number.isSafeInteger(Number(value.journalConfirmedPublications)) &&
          Number(value.journalConfirmedPublications) >= 0 &&
          Number(value.journalReceipts) === Number(value.journalConfirmedPublications) &&
          Number.isSafeInteger(Number(value.journalReceiptSegmentsVerified)) &&
          Number(value.journalReceiptSegmentsVerified) >= Number(value.journalReceipts) &&
          value.journalReceiptReferencesValid === true &&
          value.duckDbScratchExcluded === true &&
          metadataIncluded && deletionMetadataIncluded && value.restoreAttempted === false,
        observed: JSON.stringify({backup: value, mediaBeforeBackup})};
      });
    }
    const latencyAfter = await this.measureConSysQueryLatencies(apiPage);
    await apiPage.close();
    apiPage = undefined;
    const lifecycleAfter = storageMetricFromProbe(
      "storage-lifecycle-after",
      await probe.runJson("snapshot"),
    );
    this.reporter.storageMetric(lifecycleAfter);
    await this.check({
      scenario: "storage-lifecycle",
      category: "performance",
      action: "verify bounded database work amplification",
      target: "PostgreSQL observation lifecycle",
      expected: "whole-child raw retirement adds no observation-row DELETE calls and uses at most 512 MiB of PostgreSQL temporary data",
    }, async () => {
      const deltaBetween = (
        start: typeof lifecycleBefore,
        end: typeof lifecycleBefore,
        field: keyof typeof lifecycleBefore,
      ): number | null => {
        const before = start[field];
        const after = end[field];
        return typeof before === "number" && typeof after === "number" ? after - before : null;
      };
      // Measure temp spill specifically across whole-child raw retirement (before ->
      // afterWholeChildRetirement) so post-retirement full-catalog backup verification queries
      // over 10-year (175k+ generation) archives are not conflated with retirement work.
      const tempBytes = deltaBetween(lifecycleBefore, afterWholeChildRetirement, "tempBytes");
      const rawTempBlocks = deltaBetween(
        lifecycleBefore, afterWholeChildRetirement, "statementTempBlocksWritten",
      );
      // pg_stat_statements evicts least-frequently-used entries under pg_stat_statements.max
      // during full multi-scenario runs while pg_stat_database.temp_bytes remains strictly monotonic.
      const tempBlocks = rawTempBlocks !== null && tempBytes !== null && tempBytes >= 0
        ? Math.max(0, rawTempBlocks)
        : rawTempBlocks;
      const totalLifecycleTempBytes = deltaBetween(lifecycleBefore, lifecycleAfter, "tempBytes");
      const deleteCalls = deltaBetween(lifecycleBefore, lifecycleAfter, "observationDeleteCalls");
      const deleteRows = deltaBetween(lifecycleBefore, lifecycleAfter, "observationDeleteRows");
      const singletonDeletes = deltaBetween(
        lifecycleBefore, lifecycleAfter, "legacySingletonObservationDeleteCalls",
      );
      const batchedDeleteCalls = deltaBetween(
        lifecycleBefore, lifecycleAfter, "batchedObservationDeleteCalls",
      );
      const batchedDeleteRows = deltaBetween(
        lifecycleBefore, lifecycleAfter, "batchedObservationDeleteRows",
      );
      const unaccountedSingletonDeletes = singletonDeletes === null
        ? null
        : singletonDeletes;
      const countersMonotonic = [tempBytes, tempBlocks, deleteCalls, deleteRows,
        singletonDeletes, batchedDeleteCalls, batchedDeleteRows,
        unaccountedSingletonDeletes]
        .every(value => value !== null && value >= 0);
      const passed = countersMonotonic && tempBytes! <= 512 * 1024 * 1024 &&
        tempBlocks! <= 65_536 &&
        deleteCalls === 0 && deleteRows === 0 &&
        singletonDeletes === 0 &&
        batchedDeleteCalls === 0 && batchedDeleteRows === 0 &&
        unaccountedSingletonDeletes === 0;
      return {passed, observed: JSON.stringify({
        tempBytes, statementTempBlocksWritten: tempBlocks,
        totalLifecycleTempBytes,
        observationDeleteCalls: deleteCalls,
        observationDeleteRows: deleteRows,
        legacySingletonObservationDeleteCalls: singletonDeletes,
        batchedObservationDeleteCalls: batchedDeleteCalls,
        batchedObservationDeleteRows: batchedDeleteRows,
        expectedAuthorizedHotDeleteSingletonCalls: 0,
        unaccountedSingletonDeletes,
      })};
    });
    await this.check({
      scenario: "storage-lifecycle",
      category: "performance",
      action: "verify bounded datastream bloat and query latency drift across archival",
      target: this.config.targetHost,
      expected: "across whole-child archival, obs_datastreams stays <= 32 MiB with <= 4 MiB growth, connectionStatus stays <= 18000 rows/h, and post-archival ConSys API observation latencies remain within SLO",
    }, async () => {
      const dsBefore = lifecycleBefore.datastreamsTableBytes ?? null;
      const dsAfter = lifecycleAfter.datastreamsTableBytes ?? null;
      const dsDelta = dsBefore !== null && dsAfter !== null ? dsAfter - dsBefore : null;
      const updBefore = lifecycleBefore.datastreamsUpdates ?? null;
      const updAfter = lifecycleAfter.datastreamsUpdates ?? null;
      const updDelta = updBefore !== null && updAfter !== null ? updAfter - updBefore : null;
      const connRows = lifecycleAfter.connectionStatusRowsLastHour ?? null;
      const idxPresent = lifecycleAfter.archiveSchemaDatastreamIndexPresent ?? null;
      const passed = idxPresent === 1 &&
        dsAfter !== null && dsAfter <= 32 * 1024 * 1024 &&
        dsDelta !== null && dsDelta <= 4 * 1024 * 1024 &&
        connRows !== null && connRows <= 18_000 &&
        latencyAfter.allSucceeded &&
        latencyAfter.datastreamsListMs <= 1_000 &&
        latencyAfter.latestNonArchivedMs <= 500 &&
        latencyAfter.latestPhenomenonNonArchivedMs <= 500 &&
        latencyAfter.latestArchivedMs <= 500 &&
        latencyAfter.latestPhenomenonArchivedMs <= 500 &&
        latencyAfter.unboundedWindowNonArchivedMs <= 500 &&
        latencyAfter.fiftyLaneBurstMs <= 2_500;
      return {
        passed,
        observed: JSON.stringify({
          datastreamsTableBytesBefore: dsBefore,
          datastreamsTableBytesAfter: dsAfter,
          datastreamsTableBytesDelta: dsDelta,
          datastreamsUpdatesDelta: updDelta,
          connectionStatusRowsLastHour: connRows,
          archiveSchemaDatastreamIndexPresent: idxPresent,
          latencyBefore,
          latencyAfter,
        }),
      };
    });
  } finally {
    if (apiPage) await apiPage.close().catch(() => undefined);
    await probe.cleanup();
    if (this.alarmMediaProbe === probe) this.alarmMediaProbe = undefined;
  }
}



export async function storageRestoreDrill(this: ScenarioRunnerHost): Promise<void> {
  if (this.storageUnavailable("storage-restore-drill")) return;
  const probe = this.createStorageProbe();
  const fixtureRun = safeName(this.reporter.runId).replaceAll("-", "_").slice(-80);
  try {
    const before = assessStoragePlatform(await probe.runJson("platform"));
    const identityAccepted = await this.check({
      scenario: "storage-restore-drill",
      category: "restore",
      action: "verify exact release identity before destructive restore",
      target: this.config.targetHost,
      expected: "the isolated target is running exact OSCAR/PostGIS 3.9.2 images and the pinned gateway",
    }, async () => {
      const release = this.config.storageExpectedRelease;
      const passed = storagePlatformHasExactReleaseIdentity(
        before, release, this.config.storageBackupMode,
      );
      return {passed, value: passed, observed: JSON.stringify(before)};
    });
    if (!identityAccepted) throw new Error("Destructive restore refused because exact 3.9.2 identity failed");

    const restoreDisruptionPhase = "storage-restore-drill-disruption";
    this.reporter.expectRemoteMetricDisruptionPhase(restoreDisruptionPhase);
    this.metrics.setPhase(restoreDisruptionPhase);
    let restoreResult: Record<string, unknown> | undefined;
    try {
      restoreResult = await this.browser.withExpectedDisruptionPhase(() =>
        this.check<Record<string, unknown>>({
          scenario: "storage-restore-drill",
          category: "restore",
          action: "restore authenticated backup over isolated deployment",
          target: this.config.targetHost,
          expected: "the authenticated schema-v2 CURRENT snapshot restores every canary without external WAL, promotes to a fresh timeline, clears recovery state, and retains a durable post-promotion write",
        }, async () => {
          const value = await probe.runJson<Record<string, unknown>>(
            "restore-drill",
            [
              fixtureRun,
              `${fixtureRun}:DESTRUCTIVE-RESTORE`,
              this.config.restoreArchiveDirectory ?? "missing",
              this.config.restoreBackupDirectory ?? "missing",
            ],
          );
          const passed = [
            "databaseRestored", "applicationStateRestored", "archiveRestored",
            "credentialsRestored", "servicesHealthy", "archiveVerified", "freshTimeline",
            "recoverySettingsCleared", "verifiedEpochRestored", "currentAuthenticated",
            "noExternalWalDependency", "walArchiveTarAbsent", "postPromotionWriteDurable",
            "allCanariesRestored", "authenticatedBackupReverified", "preRestoreSafetyCopyVerified",
          ].every(field => value[field] === true) &&
            Number(value.schemaVersion) === 2 &&
            typeof value.backupId === "string" &&
            /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/.test(value.backupId) &&
            typeof value.preRestoreSafetyDirectory === "string";
          return {passed, ...(passed ? {value} : {}), observed: JSON.stringify(value)};
        }),
      );
    } finally {
      this.metrics.setPhase("storage-restore-drill-post");
    }

    const after = assessStoragePlatform(await probe.runJson("platform"));
    const immutableImageIdentityPreserved = await this.check<boolean>({
      scenario: "storage-restore-drill",
      category: "restore",
      action: "verify immutable image identity after restore",
      target: this.config.targetHost,
      expected: "restore restarts the exact same immutable application, PostGIS, and gateway image IDs",
    }, async () => {
      const passed = storagePlatformHasExactReleaseIdentity(
        after, this.config.storageExpectedRelease, this.config.storageBackupMode,
      ) && after.appImage.containerImageId === before.appImage.containerImageId &&
        after.postgisImage.containerImageId === before.postgisImage.containerImageId &&
        after.gatewayImage.containerImageId === before.gatewayImage.containerImageId;
      return {passed, ...(passed ? {value: true} : {}), observed: JSON.stringify({
        before: {
          app: before.appImage.containerImageId,
          postgis: before.postgisImage.containerImageId,
          gateway: before.gatewayImage.containerImageId,
        },
        after: {
          app: after.appImage.containerImageId,
          postgis: after.postgisImage.containerImageId,
          gateway: after.gatewayImage.containerImageId,
        },
      })};
    });
    if (restoreResult && immutableImageIdentityPreserved === true) {
      this.reporter.addMetadata({
        restoreDrillCertification: {
          schemaVersion: 2,
          backupId: String(restoreResult.backupId),
          authenticatedBackupReverified: true,
          allCanariesRestored: true,
          immutableImageIdentityPreserved: true,
          preRestoreSafetyCopyVerified: true,
        },
      });
    }
    this.reporter.storageMetric(storageMetricFromProbe(
      "storage-restore-drill-after",
      await probe.runJson("snapshot"),
    ));
  } finally {
    await probe.cleanup();
  }
}



export async function measureConSysQueryLatencies(this: ScenarioRunnerHost, page: Page): Promise<{
    allSucceeded: boolean;
    datastreamsListMs: number;
    latestNonArchivedMs: number;
    latestPhenomenonNonArchivedMs: number;
    latestArchivedMs: number;
    latestPhenomenonArchivedMs: number;
    unboundedWindowNonArchivedMs: number;
    fiftyLaneBurstMs: number;
  }> {
  const timedGet = async (path: string, parseJson = false): Promise<{ok: boolean; ms: number; body?: unknown}> => {
    const start = performance.now();
    const response = await page.context().request.get(this.viewerUrl(path), {
      headers: {Accept: "application/json"},
    });
    const body = parseJson && response.ok() ? await response.json() : await response.body();
    const ms = Number((performance.now() - start).toFixed(1));
    const ok = response.ok();
    await response.dispose();
    return {ok, ms, body};
  };

  const dsRes = await timedGet("/sensorhub/api/datastreams?limit=1000", true);
  const items = dsRes.body && typeof dsRes.body === "object" && Array.isArray((dsRes.body as {items?: unknown[]}).items)
    ? (dsRes.body as {items: Array<{id?: string; outputName?: string}>}).items
    : [];
  const byOutput = new Map<string, string[]>();
  for (const item of items) {
    if (typeof item?.id === "string" && typeof item?.outputName === "string") {
      const list = byOutput.get(item.outputName) ?? [];
      list.push(item.id);
      byOutput.set(item.outputName, list);
    }
  }
  const nonArchivedId = (byOutput.get("occupancy") ?? byOutput.get("connectionStatus") ?? [])[0] ?? "";
  const archivedId = (byOutput.get("gammaCounts") ?? byOutput.get("neutronCounts") ?? [])[0] ?? "";
  if (!dsRes.ok || !nonArchivedId || !archivedId) {
    return {
      allSucceeded: false,
      datastreamsListMs: dsRes.ms,
      latestNonArchivedMs: -1,
      latestPhenomenonNonArchivedMs: -1,
      latestArchivedMs: -1,
      latestPhenomenonArchivedMs: -1,
      unboundedWindowNonArchivedMs: -1,
      fiftyLaneBurstMs: -1,
    };
  }

  const encNa = encodeURIComponent(nonArchivedId);
  const encAr = encodeURIComponent(archivedId);
  const latestNa = await timedGet(`/sensorhub/api/datastreams/${encNa}/observations?resultTime=latest`);
  const latestPhenomNa = await timedGet(`/sensorhub/api/datastreams/${encNa}/observations?phenomenonTime=latest`);
  const latestAr = await timedGet(`/sensorhub/api/datastreams/${encAr}/observations?resultTime=latest`);
  const latestPhenomAr = await timedGet(`/sensorhub/api/datastreams/${encAr}/observations?phenomenonTime=latest`);
  const windowNa = await timedGet(`/sensorhub/api/datastreams/${encNa}/observations?limit=10`);

  const burstIds: string[] = [];
  for (const name of ["gammaCounts", "neutronCounts", "gammaThreshold", "occupancy", "connectionStatus"]) {
    for (const id of (byOutput.get(name) ?? []).slice(0, 10)) {
      burstIds.push(id);
      if (burstIds.length >= 50) break;
    }
    if (burstIds.length >= 50) break;
  }
  const burstStart = performance.now();
  const burstResults = await Promise.all(
    burstIds.map(id => timedGet(`/sensorhub/api/datastreams/${encodeURIComponent(id)}/observations?resultTime=latest`)),
  );
  const fiftyLaneBurstMs = Number((performance.now() - burstStart).toFixed(1));
  const allSucceeded = dsRes.ok && latestNa.ok && latestPhenomNa.ok &&
    latestAr.ok && latestPhenomAr.ok && windowNa.ok &&
    burstResults.length > 0 && burstResults.every(res => res.ok);
  return {
    allSucceeded,
    datastreamsListMs: dsRes.ms,
    latestNonArchivedMs: latestNa.ms,
    latestPhenomenonNonArchivedMs: latestPhenomNa.ms,
    latestArchivedMs: latestAr.ms,
    latestPhenomenonArchivedMs: latestPhenomAr.ms,
    unboundedWindowNonArchivedMs: windowNa.ms,
    fiftyLaneBurstMs,
  };
}

/**
 * Opt-in Windows 11 host lifecycle guard (`ORNL/oscar#234`): executes `oscar.bat stop`
 * on a disposable Windows target, monitors Docker containers and events over an idle
 * quiescence window to prove zero `com.docker.compose.project=oscar` containers keep
 * running/flapping and zero Windows bridge helpers (`oscar-usb-backup`,
 * `oscar-sandbox-bridge`, `oscar-update-bridge`, `oscar-host-admin-bridge`) spawn,
 * then unconditionally restores the deployment via `oscar.bat start` in `finally`.
 */
export async function windowsStopQuiescence(this: ScenarioRunnerHost): Promise<void> {
  const meta: CheckMetadata = {
    scenario: "windows-stop-quiescence",
    category: "windows-lifecycle",
    action: "run oscar.bat stop and verify stopped-host container quiescence across primary and Windows bridge helpers",
    target: this.config.oscarSshTarget ?? this.config.targetHost,
    expected: `oscar.bat stop exits 0, zero com.docker.compose.project=oscar containers stay active or flap, zero Windows bridge containers (${WINDOWS_STOP_BRIDGE_PROJECTS.join(", ")}) spawn during the idle window, and oscar.bat start restores service cleanly`,
  };

  if (this.config.windowsStopQuiescenceWorkflow === "disabled") {
    this.skip(meta, "WINDOWS_STOP_QUIESCENCE_WORKFLOW=disabled (opt-in disposable Windows host guard)");
    return;
  }

  const releaseDir = this.config.oscarReleaseDirectory;
  const sshTarget = this.config.oscarSshTarget;
  if (!sshTarget || !isWindowsReleasePath(releaseDir)) {
    if (this.config.windowsStopQuiescenceWorkflow === "auto") {
      this.skip(
        meta,
        "skipped on non-Windows host (requires OSCAR_SSH_TARGET and Windows OSCAR_RELEASE_DIR)",
      );
      return;
    }
    this.reporter.outcome(
      meta.scenario,
      meta.category,
      meta.action,
      meta.target,
      meta.expected,
      `missing Windows SSH target or release directory (ssh=${sshTarget ?? "unset"}, dir=${releaseDir ?? "unset"})`,
      "incorrect",
      0,
    );
    return;
  }

  const runSshPowerShell = async (encodedCmd: string, timeoutMs: number): Promise<{stdout: string; stderr: string}> => {
    const sshArgs = [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=yes",
      "-o", "ConnectTimeout=15",
      ...(this.config.sshIdentityFile ? ["-i", this.config.sshIdentityFile] : []),
      ...sshMuxOptions(sshTarget, this.config.sshIdentityFile),
      sshTarget,
      encodedCmd,
    ];
    return execFileAsync("ssh", sshArgs, {timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024});
  };

  await this.check(meta, async () => {
    const windowMs = this.config.windowsStopQuiescenceWindowMs;
    const stopCommand = buildWindowsStopQuiescenceCommand(releaseDir!, {windowMs});
    const startCommand = buildWindowsStartDeploymentCommand(releaseDir!);
    let capturedStdout = "";
    let restartSucceeded = false;

    this.metrics.setPhase("windows-stop-quiescence-disruption");
    try {
      await this.browser.withExpectedDisruptionPhase(async () => {
        try {
          const {stdout} = await runSshPowerShell(stopCommand, windowMs + 180_000);
          capturedStdout = stdout;
        } finally {
          // Always restore the stopped Windows deployment via oscar.bat start.
          try {
            await runSshPowerShell(startCommand, 180_000);
            const readyDeadline = Date.now() + 90_000;
            while (Date.now() < readyDeadline) {
              try {
                const probe = await this.browser.unauthenticatedOscarGet("/login");
                if (probe.status >= 200 && probe.status < 500) {
                  restartSucceeded = true;
                  break;
                }
              } catch {
                // Gateway still starting
              }
              await sleep(2_000);
            }
          } catch (restartErr: unknown) {
            this.reporter.error(
              "windows-stop-quiescence",
              "restart-restore",
              restartErr,
            );
          }
        }
      });
    } finally {
      this.metrics.setPhase("windows-stop-quiescence-post");
    }

    const parsedObs: StoppedHostContainerQuiescenceObservation | null = capturedStdout
      ? parseWindowsStopQuiescenceOutput(capturedStdout)
      : null;
    if (!parsedObs) {
      return {
        passed: false,
        observed: `windows stop quiescence probe produced no parseable output; restartOk=${restartSucceeded}`,
      };
    }
    const assessment = assessStoppedHostContainerQuiescence(
      {...parsedObs, restartSucceeded},
      {minWindowMs: Math.min(windowMs, 5_000)},
    );
    return {
      passed: assessment.passed,
      observed: `${assessment.summary}${assessment.failures.length ? ` | failures=${assessment.failures.join("; ")}` : ""}`,
    };
  });
}
