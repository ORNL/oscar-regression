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
import {
  assessSopRuntimeExtension,
  buildTrainingFlowCustomSopPack,
  buildValidCustomSopPack,
  buildXssSopPack,
  buildXssTrainingFlowSopPack,
  extractSopSource,
  extractSopTrainingFlow,
  isV439Release,
  MALFORMED_SOP_JSON_PAYLOAD,
  SOP_CANARY_HIDDEN_LAB_IDS,
  SOP_CANARY_ORGANIZATION_NAME,
  SOP_CANARY_PROMOTED_LAB_IDS,
  SOP_CANARY_SITE_NOTE_LAB_ID,
  SOP_CANARY_SITE_NOTE_TEXT,
  SOP_EXTENSION_ENDPOINTS,
  type SopExtHttpObservation,
} from "../sop-extension.js";
import {
  assessVisualRuleEditorUi,
  isV420Release,
  V420_ENDPOINTS,
  V420_UI_TESTIDS,
  VISUAL_RULE_EDITOR_MIN_BUILTIN_RULES,
} from "../v420-analytics-and-admin.js";
import {
  assessVisualRuleEditorRoundTrip,
  computeSafeNumericParameterEdit,
} from "../hardening-oracles.js";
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



export async function runtimeExtensions(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  const extHeaders = {"X-Requested-With": "OSCAR-Viewer"};
  const diagCsrfHeaders = {"X-Requested-With": "XMLHttpRequest"};
  const requireDiagnosticsExtension = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 2);
  const requireDiagnosticsActiveCatalog = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 3);
  const requireSopExtension = isV439Release(this.config.storageExpectedRelease);
  const mapFileName = "regression-region.pmtiles";
  const certFileName = "regression-ephemeral-ca.pem";
  let preOcrCustom = false;
  let preMapsCustom = false;
  let preSpecCustom = false;
  let preTrustCustom = false;
  let prePolicyCustom = false;
  let preDiagnosticsCustom = false;
  let preSopCustom = false;
  let sopSupported = false;

  try {
    await this.check({
      scenario: "runtime-extensions",
      category: "security",
      action: "reject unauthenticated runtime extensions API access",
      target: "/sensorhub/oscar/extensions/status",
      expected: "anonymous request returns HTTP 401",
    }, async () => {
      const res = await this.browser.unauthenticatedOscarGet("/sensorhub/oscar/extensions/status");
      return {
        passed: res.status === 401,
        observed: `HTTP ${res.status}`,
      };
    });

    // Feature-detect v4.3.9+ Pluggable Organization SOP Extension so <=4.3.8 portals keep expecting
    // 8/7 tabs while v4.3.9+ portals strictly validate the 9th SOP domain tab & endpoints.
    const sopProbeRes = await page.context().request.get(
      this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
      {headers: {Accept: "application/json"}},
    ).catch(() => null);
    if (sopProbeRes) {
      const sopProbeStatus = sopProbeRes.status();
      if (sopProbeStatus === 200) {
        sopSupported = true;
        const sopProbeBody: unknown = await sopProbeRes.json().catch(() => null);
        preSopCustom = extractSopSource(sopProbeBody) === "custom";
      }
      await sopProbeRes.dispose();
    }

    const expectSopTab = requireSopExtension || sopSupported;
    const expectedTabCount = expectSopTab ? 9 : requireDiagnosticsExtension ? 8 : 7;
    await this.check({
      scenario: "runtime-extensions",
      category: "viewer",
      action: "render /extensions accessible tabs and starter templates",
      target: "/extensions",
      expected: expectSopTab
        ? "visible Pluggable Runtime Extensions & Regional Packs heading, ARIA tablist across 9 domains (including Cargo NII WCO UFF, Predictive Maintenance Diagnostics, and Organization SOP), and downloadable OCR starter template ZIP"
        : requireDiagnosticsExtension
          ? "visible Pluggable Runtime Extensions & Regional Packs heading, ARIA tablist across 8 domains (including Cargo NII WCO UFF and Predictive Maintenance Diagnostics), and downloadable OCR starter template ZIP"
          : "visible Pluggable Runtime Extensions & Regional Packs heading, ARIA tablist across 7 domains (including Cargo NII WCO UFF disabled by default), and downloadable OCR starter template ZIP",
    }, async () => {
      const status = await this.goto(page, "/extensions");
      const headingVisible = await page
        .getByRole("heading", {name: "Pluggable Runtime Extensions & Regional Packs", exact: true})
        .first()
        .waitFor({timeout: this.config.uiTimeoutMs})
        .then(() => true)
        .catch(() => false);
      const tabCount = await page.locator('[role="tablist"] [role="tab"]').count();
      let uffTabVisible = await page.getByTestId("ext-tab-uff").isVisible().catch(() => false);
      let diagnosticsTabVisible = !requireDiagnosticsExtension || await page
        .getByTestId("extensions-tab-diagnostics")
        .isVisible()
        .catch(() => false);
      let sopTabVisible = !expectSopTab || await page
        .locator('[data-testid="ext-tab-sop"], [data-testid="extensions-tab-sop"]')
        .first()
        .isVisible()
        .catch(() => false) || await page
        .getByRole("tab", {name: /SOP|Standard Operating|Triage|Playbook/i})
        .first()
        .isVisible()
        .catch(() => false);
      // v4.3.0+ uses <OverflowTabs>: at standard desktop widths, trailing tabs (#7 UFF, #8 Diagnostics, #9 SOP)
      // move into the accessible "⋯" overflow popover (ext-tabs-more-btn -> ext-more-item-<domain>).
      if (!uffTabVisible || !diagnosticsTabVisible || !sopTabVisible) {
        const moreBtn = page.getByTestId("ext-tabs-more-btn");
        if (await moreBtn.isVisible().catch(() => false)) {
          await moreBtn.click().catch(() => undefined);
          if (!uffTabVisible) {
            uffTabVisible = await page.getByTestId("ext-more-item-uff").isVisible().catch(() => false);
          }
          if (!diagnosticsTabVisible) {
            diagnosticsTabVisible = await page.getByTestId("ext-more-item-diagnostics").isVisible().catch(() => false);
          }
          if (!sopTabVisible) {
            sopTabVisible = await page
              .locator('[data-testid="ext-more-item-sop"], [data-testid="extensions-more-item-sop"]')
              .first()
              .isVisible()
              .catch(() => false) || await page
              .getByRole("menuitem", {name: /SOP|Standard Operating|Triage|Playbook/i})
              .first()
              .isVisible()
              .catch(() => false);
          }
          await page.keyboard.press("Escape").catch(() => undefined);
        }
      }
      const tplRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/templates/ocr-pack.zip"),
      );
      const tplBytes = tplRes.ok() ? (await tplRes.body()).length : 0;
      await tplRes.dispose();
      const passed = status >= 200 && status < 400 && headingVisible && tabCount === expectedTabCount &&
        uffTabVisible && diagnosticsTabVisible && sopTabVisible && tplBytes > 100;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "runtime-extensions-ui-failed");
      return {
        passed,
        observed: `HTTP ${status}; heading=${headingVisible}; tabs=${tabCount}/${expectedTabCount}; uffTab=${uffTabVisible}; diagTab=${diagnosticsTabVisible}; sopTab=${sopTabVisible}; templateZipBytes=${tplBytes}`,
        evidence,
      };
    });

    const initialRes = await page.context().request.get(
      this.viewerUrl("/sensorhub/oscar/extensions/status"),
      {headers: {Accept: "application/json"}},
    );
    const initialStatus = initialRes.ok()
      ? (await initialRes.json()) as Record<string, Record<string, unknown>>
      : {};
    await initialRes.dispose();
    preOcrCustom = Boolean(initialStatus.ocr?.customActive);
    preMapsCustom = Boolean(initialStatus.maps?.customActive);
    preSpecCustom = Boolean(initialStatus.spectroscopy?.customActive);
    preTrustCustom = Boolean(initialStatus.trustedCerts?.customActive);
    prePolicyCustom = Boolean(initialStatus.policyPacks?.customActive);
    preDiagnosticsCustom = Boolean(initialStatus.diagnostics?.customActive);

    await this.check({
      scenario: "runtime-extensions",
      category: "ocr",
      action: "round-trip OCR starter template ZIP and upload regional plate-rules pack",
      target: "/sensorhub/oscar/extensions/ocr/upload",
      expected: "HTTP 200 on verbatim ocr-pack.zip template re-upload, HTTP 200 on plate-rules.json with ocr.customActive=true and plateRuleSetId=regression-gcc-rules-v1",
    }, async () => {
      if (preOcrCustom) {
        return {passed: true, observed: "preserved pre-existing custom OCR override"};
      }
      const ocrTplRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/templates/ocr-pack.zip"),
      );
      const ocrTplStatus = ocrTplRes.status();
      const ocrTplBytes = ocrTplRes.ok() ? await ocrTplRes.body() : Buffer.alloc(0);
      await ocrTplRes.dispose();
      const ocrTplUpRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/ocr/upload?filename=oscar-ocr-pack-template.zip"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: ocrTplBytes,
        },
      );
      const ocrTplUpStatus = ocrTplUpRes.status();
      await ocrTplUpRes.dispose();

      const payload = Buffer.from(JSON.stringify({
        ruleSetId: "regression-gcc-rules-v1",
        description: "Regression Numeric & Multilingual Plate Rules",
        minLength: 3,
        maxLength: 10,
        asciiOnly: false,
        requireLetter: false,
        requireDigit: true,
      }), "utf8");
      const upRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/ocr/upload?filename=regression-plate-rules.json"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: payload,
        },
      );
      const body = upRes.ok() ? (await upRes.json()) as {ocr?: {customActive?: boolean; plateRuleSetId?: string}} : {};
      const status = upRes.status();
      await upRes.dispose();
      const passed = ocrTplStatus === 200 && ocrTplUpStatus === 200 &&
        status === 200 && body.ocr?.customActive === true &&
        body.ocr?.plateRuleSetId === "regression-gcc-rules-v1";
      return {
        passed,
        observed: `tplDownload=${ocrTplStatus} (${ocrTplBytes.length}B); tplReupload=${ocrTplUpStatus}; customUpload=${status}; customActive=${String(body.ocr?.customActive)}; ruleSetId=${String(body.ocr?.plateRuleSetId)}`,
      };
    });

    await this.check({
      scenario: "runtime-extensions",
      category: "maps",
      action: "upload PMTiles v3 regional basemap, verify HTTP 206 byte-range serving, and render /map",
      target: "/sensorhub/oscar/extensions/maps/tiles/regression-region.pmtiles",
      expected: "HTTP 200 upload, HTTP 206 Partial Content (127-byte header range), and error-free /map render",
    }, async () => {
      if (preMapsCustom) {
        return {passed: true, observed: "preserved pre-existing custom offline map override"};
      }
      const pmBuf = Buffer.alloc(256, 0);
      pmBuf.write("PMTiles", 0, "ascii");
      pmBuf[7] = 3;
      pmBuf.writeBigUInt64LE(127n, 8);
      pmBuf.writeBigUInt64LE(1n, 16);
      pmBuf.writeBigUInt64LE(128n, 24);
      pmBuf.writeBigUInt64LE(2n, 32);
      pmBuf.writeBigUInt64LE(130n, 40);
      pmBuf.writeBigUInt64LE(130n, 56);
      pmBuf[96] = 1;
      pmBuf[97] = 1;
      pmBuf[98] = 1;
      pmBuf[99] = 1;
      pmBuf[100] = 0;
      pmBuf[101] = 14;
      pmBuf.writeInt32LE(-844000000, 102);
      pmBuf.writeInt32LE(359000000, 106);
      pmBuf.writeInt32LE(-842000000, 110);
      pmBuf.writeInt32LE(360500000, 114);
      pmBuf[118] = 10;
      pmBuf.writeInt32LE(-843000000, 119);
      pmBuf.writeInt32LE(359750000, 123);
      pmBuf.write("{}", 128, "utf8");

      const upRes = await page.context().request.post(
        this.viewerUrl(`/sensorhub/oscar/extensions/maps/upload?filename=${mapFileName}&displayName=Regression%20Offline%20Vector&defaultBasemap=true`),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: pmBuf,
        },
      );
      const upStatus = upRes.status();
      const upJson = upRes.ok() ? (await upRes.json()) as {maps?: {customActive?: boolean}} : {};
      await upRes.dispose();

      const rangeRes = await page.context().request.get(
        this.viewerUrl(`/sensorhub/oscar/extensions/maps/tiles/${mapFileName}`),
        {headers: {Range: "bytes=0-126"}},
      );
      const rangeStatus = rangeRes.status();
      const rangeLen = (await rangeRes.body()).length;
      const contentRange = rangeRes.headers()["content-range"] ?? "";
      await rangeRes.dispose();

      const mapNavStatus = await this.goto(page, "/map");
      const leafletVisible = await page.locator(".leaflet-container").first()
        .waitFor({timeout: this.config.uiTimeoutMs})
        .then(() => true)
        .catch(() => false);
      const passed = upStatus === 200 && upJson.maps?.customActive === true &&
        rangeStatus === 206 && rangeLen === 127 && contentRange === "bytes 0-126/256" &&
        mapNavStatus >= 200 && mapNavStatus < 400 && leafletVisible;
      return {
        passed,
        observed: `upload=${upStatus}; range=${rangeStatus} (${rangeLen}B, ${contentRange}); mapLeaflet=${leafletVisible}`,
      };
    });

    await this.check({
      scenario: "runtime-extensions",
      category: "spectroscopy",
      action: "round-trip isotope library template, upload custom photopeak library, and toggle fallback/override mode",
      target: "/sensorhub/oscar/extensions/spectroscopy/upload",
      expected: "HTTP 200 on verbatim isotope-library.json template re-upload, HTTP 200 on custom upload with spectroscopy.customActive=true and mode switch to override",
    }, async () => {
      if (preSpecCustom) {
        return {passed: true, observed: "preserved pre-existing custom spectroscopy override"};
      }
      const isoTplRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/templates/isotope-library.json"),
      );
      const isoTplStatus = isoTplRes.status();
      const isoTplBytes = isoTplRes.ok() ? await isoTplRes.body() : Buffer.alloc(0);
      await isoTplRes.dispose();
      const isoTplUpRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/spectroscopy/upload?filename=oscar-isotope-library-template.json&executionMode=fallback"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: isoTplBytes,
        },
      );
      const isoTplUpStatus = isoTplUpRes.status();
      await isoTplUpRes.dispose();

      const libBuf = Buffer.from(JSON.stringify({
        schemaVersion: 1,
        libraryId: "regression-riid-v1",
        version: "1.0.0",
        isotopes: [
          {name: "Cs-137", category: "Industrial", energiesKeV: [661.7], windowKeV: 20.0, minSnr: 3.5},
          {name: "Co-60", category: "Industrial", energiesKeV: [1173.2, 1332.5], windowKeV: 24.0, minSnr: 3.5},
        ],
      }), "utf8");
      const upRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/spectroscopy/upload?filename=regression-isotopes.json&executionMode=fallback"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: libBuf,
        },
      );
      const upStatus = upRes.status();
      await upRes.dispose();

      const modeRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/spectroscopy/action"),
        {
          headers: {...extHeaders, "Content-Type": "application/json"},
          data: {action: "set-mode", executionMode: "override"},
        },
      );
      const modeStatus = modeRes.status();
      const modeJson = modeRes.ok()
        ? (await modeRes.json()) as {spectroscopy?: {customActive?: boolean; executionMode?: string}}
        : {};
      await modeRes.dispose();
      const passed = isoTplStatus === 200 && isoTplUpStatus === 200 &&
        upStatus === 200 && modeStatus === 200 &&
        modeJson.spectroscopy?.customActive === true &&
        modeJson.spectroscopy?.executionMode === "override";
      return {
        passed,
        observed: `tplDownload=${isoTplStatus}; tplReupload=${isoTplUpStatus}; upload=${upStatus}; mode=${modeStatus}; executionMode=${String(modeJson.spectroscopy?.executionMode)}`,
      };
    });

    await this.check({
      scenario: "runtime-extensions",
      category: "trusted-certs",
      action: "reject private-key material (HTTP 400) and hot-reload public X.509 CA certificate",
      target: "/sensorhub/oscar/extensions/trusted-certs/upload",
      expected: "HTTP 400 on private key upload and HTTP 200 on valid X.509 CA certificate upload",
    }, async () => {
      const fakeKey = ["-----BEGIN " + "PRIVATE KEY-----", "dGVzdA==", "-----END " + "PRIVATE KEY-----"].join("\n");
      const badRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/trusted-certs/upload?filename=rejected-key.pem"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: Buffer.from(fakeKey, "utf8"),
        },
      );
      const badStatus = badRes.status();
      await badRes.dispose();

      const testCaCert = [
        "-----BEGIN " + "CERTIFICATE-----",
        "MIIB6DCCAY2gAwIBAgIUDu7BhMC7VJ2L5aY7wnQlr9cjy3owCgYIKoZIzj0EAwIw",
        "STErMCkGA1UEAwwiT1NDQVIgUmVncmVzc2lvbiBFcGhlbWVyYWwgVGVzdCBDQTEa",
        "MBgGA1UECgwRT1JOTCBUZXN0IEZpeHR1cmUwHhcNMjYxMTE5MTkyNTA0WhcNMzYx",
        "MTE2MTkyNTA0WjBJMSswKQYDVQQDDCJPU0NBUiBSZWdyZXNzaW9uIEVwaGVtZXJh",
        "bCBUZXN0IENBMRowGAYDVQQKDBFPUk5MIFRlc3QgRml4dHVyZTBZMBMGByqGSM49",
        "AgEGCCqGSM49AwEHA0IABI+/9JGj86a2MjXJt6OfpMJzak0ImBKt6HJhINquNy1O",
        "yNbV+mBrHnim/6w/BfG1CjpkGTTfIsVGhKQsA4iZoGyjUzBRMB0GA1UdDgQWBBQ8",
        "5g23KIfKnsay6z9P8mcLuv68ejAfBgNVHSMEGDAWgBQ85g23KIfKnsay6z9P8mcL",
        "uv68ejAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0kAMEYCIQDsKKITGSgj",
        "RM6/swph2ag5mO/yv8qvWLLgEmMwfvWeEgIhAICvvV/YhZ7Pq3z3fPqtXOSkPY5G",
        "yVbiYD94Kvx47zvG",
        "-----END " + "CERTIFICATE-----",
      ].join("\n");
      const goodRes = await page.context().request.post(
        this.viewerUrl(`/sensorhub/oscar/extensions/trusted-certs/upload?filename=${certFileName}`),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: Buffer.from(testCaCert, "utf8"),
        },
      );
      const goodStatus = goodRes.status();
      const goodJson = goodRes.ok() ? (await goodRes.json()) as {trustedCerts?: {customActive?: boolean}} : {};
      await goodRes.dispose();
      const passed = badStatus === 400 && goodStatus === 200 && goodJson.trustedCerts?.customActive === true;
      return {
        passed,
        observed: `privateKeyRejectedStatus=${badStatus}; publicCaUploadStatus=${goodStatus}; customActive=${String(goodJson.trustedCerts?.customActive)}`,
      };
    });

    await this.check({
      scenario: "runtime-extensions",
      category: "policy-packs",
      action: "reject reserved disposition code override, round-trip policy template & export, and activate valid policy pack",
      target: "/sensorhub/oscar/extensions/policy-packs/upload",
      expected: "HTTP 400 on reserved Code 1 override, HTTP 200 on verbatim template re-upload, HTTP 200 on Code 741 policy pack, matching JSON export, and HTTP 200 on verbatim export re-upload",
    }, async () => {
      if (prePolicyCustom) {
        return {passed: true, observed: "preserved pre-existing custom policy pack override"};
      }
      const polTplRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/templates/policy-pack.json"),
      );
      const polTplStatus = polTplRes.status();
      const polTplBytes = polTplRes.ok() ? await polTplRes.body() : Buffer.alloc(0);
      await polTplRes.dispose();
      const polTplUpRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/policy-packs/upload?filename=oscar-policy-pack-template.json"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: polTplBytes,
        },
      );
      const polTplUpStatus = polTplUpRes.status();
      await polTplUpRes.dispose();

      const badPolicy = Buffer.from(JSON.stringify({
        schemaVersion: 1,
        packId: "bad-reserved",
        version: "1.0.0",
        codes: [{code: 1, label: "Illegal Reserved Override"}],
      }), "utf8");
      const badRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/policy-packs/upload?filename=bad-policy.json"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: badPolicy,
        },
      );
      const badStatus = badRes.status();
      await badRes.dispose();

      const validPolicy = Buffer.from(JSON.stringify({
        schemaVersion: 1,
        packId: "regression-policy-v1",
        version: "1.0.0",
        agencyName: "Regression Port Authority",
        codes: [{code: 741, label: "Regression Verified Medical Permit"}],
      }), "utf8");
      const upRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/policy-packs/upload?filename=regression-policy.json"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: validPolicy,
        },
      );
      const upStatus = upRes.status();
      const upJson = upRes.ok() ? (await upRes.json()) as {policyPacks?: {customActive?: boolean}} : {};
      await upRes.dispose();

      const expRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/policy-packs/export"),
      );
      const expStatus = expRes.status();
      const expText = expRes.ok() ? await expRes.text() : "";
      await expRes.dispose();

      const expReupRes = await page.context().request.post(
        this.viewerUrl("/sensorhub/oscar/extensions/policy-packs/upload?filename=oscar-policy-pack-export.json"),
        {
          headers: {...extHeaders, "Content-Type": "application/octet-stream"},
          data: Buffer.from(expText, "utf8"),
        },
      );
      const expReupStatus = expReupRes.status();
      await expReupRes.dispose();

      const passed = polTplStatus === 200 && polTplUpStatus === 200 &&
        badStatus === 400 && upStatus === 200 &&
        upJson.policyPacks?.customActive === true &&
        expStatus === 200 && expText.includes("Regression Verified Medical Permit") &&
        expReupStatus === 200;
      return {
        passed,
        observed: `tplDownload=${polTplStatus}; tplReupload=${polTplUpStatus}; reservedRejected=${badStatus}; upload=${upStatus}; export=${expStatus}; exportReupload=${expReupStatus}`,
      };
    });

    if (requireDiagnosticsExtension) {
      await this.check({
        scenario: "runtime-extensions",
        category: "diagnostics",
        action: "verify Predictive Maintenance Rules & Advisors (Domain #8) status, template, export, RBAC, invalid-pack rejection, live tuning override, reset revert, and /extensions?tab=diagnostics UI",
        target: `${DIAGNOSTICS_EXTENSION_ENDPOINTS.status}, ${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}, ${DIAGNOSTICS_EXTENSION_ENDPOINTS.action}, ${DIAGNOSTICS_EXTENSION_ENDPOINTS.liveRules}, and /extensions?tab=diagnostics`,
        expected: "diagnostics status exposes >=19 rules & >=6 advisors; template & export return valid org.oscar.diagnostics-pack v1; unauth (401/403/302) & viewer (403) are rejected; out-of-bounds upload returns 400 with zero mutation; valid tuning upload activates json-pack and updates live /diagnostics/rules to 15.5; reset restores builtin default; /extensions?tab=diagnostics renders cleanly with 0 page errors",
      }, async () => {
        const fetchJsonObs = async (path: string): Promise<DiagnosticsExtHttpObservation> => {
          const res = await page.context().request.get(this.viewerUrl(path), {
            headers: {Accept: "application/json"},
          });
          const status = res.status();
          const body: unknown = status === 200 ? await res.json().catch(() => null) : null;
          await res.dispose();
          return {status, body};
        };

        const adminJsonCsrfHeaders = {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...diagCsrfHeaders,
        };

        const [diagInitialStatus, baselineRules, templatePack, exportPack] = await Promise.all([
          fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.status),
          fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.liveRules),
          fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.template),
          fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.exportPack),
        ]);

        const validPack = buildValidDiagnosticsTuningPack(DIAGNOSTICS_CANARY_OVERRIDE_VALUE);
        const validPackBuf = Buffer.from(JSON.stringify(validPack), "utf8");
        const invalidPackBuf = Buffer.from(JSON.stringify(buildInvalidOutOfBoundsDiagnosticsPack()), "utf8");

        const [unauthExport, unauthUpload, unauthAction] = await Promise.all([
          this.browser.unauthenticatedOscarGet(DIAGNOSTICS_EXTENSION_ENDPOINTS.exportPack),
          this.browser.unauthenticatedOscarPost(
            `${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=unauth-probe.json`,
            validPack,
          ),
          this.browser.unauthenticatedOscarPost(
            DIAGNOSTICS_EXTENSION_ENDPOINTS.action,
            {action: "reset"},
          ),
        ]);

        const shortId = randomUUID().slice(0, 8);
        const ephemeralViewer = `regextv${shortId}`;
        const ephemeralPassword = `RegExt!${randomUUID().replaceAll("-", "").slice(0, 14)}9A`;
        let viewerCreated = false;
        let viewerChecksExecuted = false;
        let viewerGetExportStatus: number | undefined;
        let viewerPostUploadStatus: number | undefined;
        let viewerPostActionStatus: number | undefined;

        try {
          const createRes = await page.context().request.post(
            this.viewerUrl("/sensorhub/session/admin/users"),
            {
              headers: adminJsonCsrfHeaders,
              data: {
                username: ephemeralViewer,
                displayName: "Regression Diagnostics Extension Viewer",
                role: "viewer",
                allowedViews: [],
                password: ephemeralPassword,
                mustChangePassword: false,
              },
            },
          ).catch(() => null);
          if (createRes) {
            viewerCreated = createRes.status() === 200 || createRes.status() === 201;
            await createRes.dispose();
          }

          if (viewerCreated) {
            await this.browser.withAuthenticatedUserContext(ephemeralViewer, ephemeralPassword, async (ctx) => {
              const expRes = await ctx.request.get(this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.exportPack), {
                headers: {Accept: "application/json"},
              });
              viewerGetExportStatus = expRes.status();
              await expRes.dispose();

              const upRes = await ctx.request.post(
                this.viewerUrl(`${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=viewer-probe.json`),
                {
                  headers: {...diagCsrfHeaders, "Content-Type": "application/octet-stream"},
                  data: validPackBuf,
                },
              );
              viewerPostUploadStatus = upRes.status();
              await upRes.dispose();

              const actRes = await ctx.request.post(
                this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.action),
                {
                  headers: adminJsonCsrfHeaders,
                  data: {action: "reset"},
                },
              );
              viewerPostActionStatus = actRes.status();
              await actRes.dispose();

              viewerChecksExecuted = true;
            });
          }
        } finally {
          if (viewerCreated) {
            await page.context().request.delete(
              this.viewerUrl(`/sensorhub/session/admin/users/${encodeURIComponent(ephemeralViewer)}`),
              {headers: adminJsonCsrfHeaders, data: {}},
            ).then((r) => r.dispose()).catch(() => undefined);
          }
        }

        const badUploadRes = await page.context().request.post(
          this.viewerUrl(`${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=invalid.json`),
          {
            headers: {...diagCsrfHeaders, "Content-Type": "application/octet-stream"},
            data: invalidPackBuf,
          },
        );
        const invalidUploadStatus = badUploadRes.status();
        await badUploadRes.dispose();
        const postInvalidStatus = await fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.status);

        let templateRoundTripUploadStatus: number | undefined;
        let exportRoundTripUploadStatus: number | undefined;
        let validUpload: DiagnosticsExtHttpObservation | undefined;
        let rulesAfterUpload: DiagnosticsExtHttpObservation | undefined;
        let resetAction: DiagnosticsExtHttpObservation | undefined;
        let rulesAfterReset: DiagnosticsExtHttpObservation | undefined;

        if (!preDiagnosticsCustom) {
          let uploadedCustomDiagnostics = false;
          let resetCompleted = false;
          try {
            uploadedCustomDiagnostics = true;
            if (templatePack.status === 200 && templatePack.body !== null) {
              const tplUpRes = await page.context().request.post(
                this.viewerUrl(`${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=oscar-diagnostics-pack-template.json`),
                {
                  headers: {...diagCsrfHeaders, "Content-Type": "application/octet-stream"},
                  data: Buffer.from(JSON.stringify(templatePack.body), "utf8"),
                },
              );
              templateRoundTripUploadStatus = tplUpRes.status();
              await tplUpRes.dispose();
            }
            if (exportPack.status === 200 && exportPack.body !== null) {
              const expUpRes = await page.context().request.post(
                this.viewerUrl(`${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=oscar-diagnostics-pack-export.json`),
                {
                  headers: {...diagCsrfHeaders, "Content-Type": "application/octet-stream"},
                  data: Buffer.from(JSON.stringify(exportPack.body), "utf8"),
                },
              );
              exportRoundTripUploadStatus = expUpRes.status();
              await expUpRes.dispose();
            }

            const upRes = await page.context().request.post(
              this.viewerUrl(`${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=reg-diag-tuning.json`),
              {
                headers: {...diagCsrfHeaders, "Content-Type": "application/octet-stream"},
                data: validPackBuf,
              },
            );
            const upStatus = upRes.status();
            const upBody: unknown = upStatus === 200 ? await upRes.json().catch(() => null) : null;
            await upRes.dispose();
            validUpload = {status: upStatus, body: upBody};

            rulesAfterUpload = await fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.liveRules);

            const resetRes = await page.context().request.post(
              this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.action),
              {
                headers: adminJsonCsrfHeaders,
                data: {action: "reset"},
              },
            );
            const resetStatus = resetRes.status();
            const resetBody: unknown = resetStatus === 200 ? await resetRes.json().catch(() => null) : null;
            await resetRes.dispose();
            resetAction = {status: resetStatus, body: resetBody};
            if (resetStatus === 200 && extractDiagnosticsStatus(resetBody)?.customActive === false) {
              resetCompleted = true;
            }

            rulesAfterReset = await fetchJsonObs(DIAGNOSTICS_EXTENSION_ENDPOINTS.liveRules);
          } finally {
            if (uploadedCustomDiagnostics && !resetCompleted) {
              await page.context().request.post(
                this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.action),
                {
                  headers: adminJsonCsrfHeaders,
                  data: {action: "reset"},
                },
              ).then((r) => r.dispose()).catch(() => undefined);
            }
          }
        }

        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const uiNavStatus = await this.goto(page, "/extensions?tab=diagnostics");
        const diagnosticsTabVisible = await page
          .getByTestId("extensions-tab-diagnostics")
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        const diagnosticsPanelVisible = await page
          .getByTestId("diagnostics-extension-panel")
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);
        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;

        const assessment = assessDiagnosticsRuntimeExtension({
          initialStatus: diagInitialStatus,
          baselineRules,
          templatePack,
          exportPack,
          ...(requireDiagnosticsActiveCatalog ? {requireActiveRuleCatalog: true} : {}),
          ...(templateRoundTripUploadStatus !== undefined ? {templateRoundTripUploadStatus} : {}),
          ...(exportRoundTripUploadStatus !== undefined ? {exportRoundTripUploadStatus} : {}),
          unauthGetExportStatus: unauthExport.status,
          unauthPostUploadStatus: unauthUpload.status,
          unauthPostActionStatus: unauthAction.status,
          viewerChecksExecuted,
          ...(viewerGetExportStatus !== undefined ? {viewerGetExportStatus} : {}),
          ...(viewerPostUploadStatus !== undefined ? {viewerPostUploadStatus} : {}),
          ...(viewerPostActionStatus !== undefined ? {viewerPostActionStatus} : {}),
          invalidUploadStatus,
          postInvalidStatus,
          ...(preDiagnosticsCustom ? {preservedPreExistingCustom: true} : {}),
          targetRuleId: DIAGNOSTICS_CANARY_RULE_ID,
          targetParamName: DIAGNOSTICS_CANARY_PARAM_NAME,
          expectedOverrideValue: DIAGNOSTICS_CANARY_OVERRIDE_VALUE,
          ...(validUpload !== undefined ? {validUpload} : {}),
          ...(rulesAfterUpload !== undefined ? {rulesAfterUpload} : {}),
          ...(resetAction !== undefined ? {resetAction} : {}),
          ...(rulesAfterReset !== undefined ? {rulesAfterReset} : {}),
          ui: {
            navStatus: uiNavStatus,
            diagnosticsTabVisible,
            diagnosticsPanelVisible,
            newPageErrors: afterPageErrors - beforePageErrors,
          },
        });

        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "runtime-extensions-diagnostics-failed");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });
    }

    // v4.2.0+ Visual 20-Rule Predictive Maintenance Editor on /extensions?tab=diagnostics (ORNL/oscar#177)
    if (requireDiagnosticsExtension && isV420Release(this.config.storageExpectedRelease)) {
      await this.check({
        scenario: "runtime-extensions",
        category: "diagnostics",
        action: "verify OSCAR v4.2.0+ Visual 20-Rule Predictive Maintenance Editor renders all 20 built-in rules, toggle switches, and bounded numeric parameter inputs without mutating production rules",
        target: "/extensions?tab=diagnostics (diagnostics-visual-rule-editor)",
        expected: "Admin sees diagnostics-visual-rule-editor rendering >= 20 rules from activeRuleCatalog with >= 20 toggle switches, bounded numeric parameter inputs, and 0 viewer page/console errors",
      }, async () => {
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const beforeConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        await this.goto(page, "/extensions?tab=diagnostics");
        const editor = page.getByTestId(V420_UI_TESTIDS.diagnosticsVisualRuleEditor);
        const editorVisible = await editor
          .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
          .then(() => true)
          .catch(() => false);

        let renderedRuleCount = 0;
        let toggleSwitchCount = 0;
        let boundedNumericInputCount = 0;

        if (editorVisible) {
          await poll(
            async () => editor.locator('[data-testid^="visual-rule-card-"]').count(),
            (count) => count >= VISUAL_RULE_EDITOR_MIN_BUILTIN_RULES,
            {
              timeoutMs: this.config.uiTimeoutMs,
              intervalMs: 250,
              description: "20 built-in rules rendered in diagnostics-visual-rule-editor",
            },
          ).catch(() => 0);

          renderedRuleCount = await editor.locator('[data-testid^="visual-rule-card-"]').count();
          toggleSwitchCount = await editor
            .locator('[data-testid^="rule-toggle-"]')
            .count();
          boundedNumericInputCount = await editor
            .locator(
              '[data-testid^="rule-param-"] input[inputmode="decimal"], ' +
                '[data-testid^="rule-param-"] input[inputmode="numeric"], ' +
                '[data-testid^="rule-param-"] input[type="number"]',
            )
            .count();
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const afterConsoleErrors = this.reporter.errors.filter((err) => err.source === "viewer-console").length;

        const assessment = assessVisualRuleEditorUi({
          editorVisible,
          renderedRuleCount,
          toggleSwitchCount,
          boundedNumericInputCount,
          newPageErrors: afterPageErrors - beforePageErrors,
          newConsoleErrors: afterConsoleErrors - beforeConsoleErrors,
        });

        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "runtime-extensions-visual-rule-editor-failed");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });

      await this.check({
        scenario: "runtime-extensions",
        category: "diagnostics",
        action: "verify OSCAR v4.2.0+ Visual 20-Rule Threshold Editor live edit persists across reload, keeps /diagnostics/subsystems healthy, and restores exact pre-test config",
        target: "/extensions?tab=diagnostics (visual-editor-save-btn -> reload -> restore)",
        expected: "editing an active built-in numeric threshold via Visual Rule Editor saves with HTTP 200, persists across page reload, /diagnostics/subsystems returns HTTP 200, and exact pre-test diagnostics config is restored cleanly",
      }, async () => {
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const fetchExportPack = async (): Promise<{status: number; rawText: string; json: unknown}> => {
          const res = await page.context().request.get(
            this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.exportPack),
            {headers: {Accept: "application/json"}},
          );
          const status = res.status();
          const rawText = status === 200 ? await res.text() : "";
          await res.dispose();
          let json: unknown = null;
          if (rawText) {
            try {
              json = JSON.parse(rawText);
            } catch {
              json = null;
            }
          }
          return {status, rawText, json};
        };

        const extractCatalogParam = (
          packJson: unknown,
          ruleId: string,
          paramName: string,
        ): {
          ruleId: string;
          paramName: string;
          effectiveValue: number;
          minValue: number | null;
          maxValue: number | null;
          type: "INT" | "DOUBLE" | "FLOAT";
        } | null => {
          if (!packJson || typeof packJson !== "object") return null;
          const catalog = (packJson as {activeRuleCatalog?: unknown}).activeRuleCatalog;
          if (!Array.isArray(catalog)) return null;
          const findInRule = (rule: unknown, wantedParam?: string) => {
            if (!rule || typeof rule !== "object") return null;
            const rec = rule as {ruleId?: unknown; enabled?: unknown; parameters?: unknown};
            if (typeof rec.ruleId !== "string" || !Array.isArray(rec.parameters)) return null;
            for (const p of rec.parameters) {
              if (!p || typeof p !== "object") continue;
              const pr = p as {
                name?: unknown;
                type?: unknown;
                effectiveValue?: unknown;
                defaultValue?: unknown;
                minValue?: unknown;
                maxValue?: unknown;
              };
              if (typeof pr.name !== "string") continue;
              if (wantedParam && pr.name !== wantedParam) continue;
              const pType = String(pr.type ?? "DOUBLE").toUpperCase();
              if (pType === "BOOLEAN") continue;
              const numVal = Number(pr.effectiveValue ?? pr.defaultValue);
              if (!Number.isFinite(numVal)) continue;
              const minVal = typeof pr.minValue === "number" && Number.isFinite(pr.minValue) ? pr.minValue : null;
              const maxVal = typeof pr.maxValue === "number" && Number.isFinite(pr.maxValue) ? pr.maxValue : null;
              return {
                ruleId: rec.ruleId,
                paramName: pr.name,
                effectiveValue: numVal,
                minValue: minVal,
                maxValue: maxVal,
                type: (pType === "INT" ? "INT" : pType === "FLOAT" ? "FLOAT" : "DOUBLE") as "INT" | "DOUBLE" | "FLOAT",
              };
            }
            return null;
          };
          const preferredRule = catalog.find(
            (item) => item && typeof item === "object" && (item as {ruleId?: unknown}).ruleId === ruleId,
          );
          const preferred = findInRule(preferredRule, paramName);
          if (preferred) return preferred;
          for (const rule of catalog) {
            const fallback = findInRule(rule);
            if (fallback) return fallback;
          }
          return null;
        };

        const preStatusRes = await page.context().request.get(
          this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.status),
          {headers: {Accept: "application/json"}},
        );
        const preStatusJson: unknown = preStatusRes.status() === 200 ? await preStatusRes.json().catch(() => null) : null;
        await preStatusRes.dispose();
        const preCustomDiagnostics =
          String(extractDiagnosticsStatus(preStatusJson)?.source ?? "").toLowerCase() === "custom";

        const preExport = await fetchExportPack();
        const targetParam = extractCatalogParam(
          preExport.json,
          DIAGNOSTICS_CANARY_RULE_ID,
          DIAGNOSTICS_CANARY_PARAM_NAME,
        );
        if (preExport.status !== 200 || !targetParam) {
          return {
            passed: false,
            observed: `unable to snapshot active diagnostics rule parameter (export HTTP ${preExport.status})`,
          };
        }

        const editedValue = computeSafeNumericParameterEdit(
          targetParam.effectiveValue,
          targetParam.minValue,
          targetParam.maxValue,
          targetParam.type,
        );

        let saveStatus = 0;
        let reloadedUiValue: number | null = null;
        let exportedValueAfterReload: number | null = null;
        let subsystemsStatusAfterEdit = 0;
        let restoreStatus = 0;
        let restoredValueAfterCleanup: number | null = null;

        try {
          await this.goto(page, "/extensions?tab=diagnostics");
          const editor = page.getByTestId(V420_UI_TESTIDS.diagnosticsVisualRuleEditor);
          await editor.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

          const paramInput = editor
            .getByTestId(`rule-param-${targetParam.ruleId}-${targetParam.paramName}`)
            .locator("input")
            .first();
          await paramInput.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          await paramInput.scrollIntoViewIfNeeded();
          await paramInput.fill(String(editedValue));

          const saveBtn = editor.getByTestId("visual-editor-save-btn");
          await poll(
            async () => !(await saveBtn.isDisabled()),
            Boolean,
            {timeoutMs: 8_000, intervalMs: 100, description: "visual-editor-save-btn enabled after numeric edit"},
          );

          const uploadResponsePromise = page.waitForResponse(
            (res) =>
              res.request().method() === "POST" &&
              res.url().includes(DIAGNOSTICS_EXTENSION_ENDPOINTS.upload),
            {timeout: 20_000},
          );
          await saveBtn.click();
          const uploadRes = await uploadResponsePromise;
          saveStatus = uploadRes.status();
          await editor.getByTestId("visual-editor-action-success")
            .waitFor({state: "visible", timeout: 15_000})
            .catch(() => undefined);

          // Reload /extensions?tab=diagnostics and verify edited value persisted
          await page.reload({waitUntil: "domcontentloaded"});
          const reloadedEditor = page.getByTestId(V420_UI_TESTIDS.diagnosticsVisualRuleEditor);
          await reloadedEditor.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          const reloadedInput = reloadedEditor
            .getByTestId(`rule-param-${targetParam.ruleId}-${targetParam.paramName}`)
            .locator("input")
            .first();
          await reloadedInput.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          const rawReloaded = (await reloadedInput.inputValue().catch(() => "")).trim();
          const parsedReloaded = Number(rawReloaded);
          reloadedUiValue = Number.isFinite(parsedReloaded) ? parsedReloaded : null;

          const postExport = await fetchExportPack();
          const postParam = extractCatalogParam(postExport.json, targetParam.ruleId, targetParam.paramName);
          exportedValueAfterReload = postParam ? postParam.effectiveValue : null;

          const subRes = await page.context().request.get(this.viewerUrl(V420_ENDPOINTS.subsystems), {
            headers: {Accept: "application/json"},
          });
          subsystemsStatusAfterEdit = subRes.status();
          await subRes.dispose();
        } finally {
          try {
            if (preCustomDiagnostics && preExport.rawText) {
              const restoreRes = await page.context().request.post(
                this.viewerUrl(
                  `${DIAGNOSTICS_EXTENSION_ENDPOINTS.upload}?filename=oscar-site-diagnostics-pack.json`,
                ),
                {
                  headers: {...extHeaders, "Content-Type": "application/json"},
                  data: preExport.rawText,
                },
              );
              restoreStatus = restoreRes.status();
              await restoreRes.dispose();
            } else {
              const resetRes = await page.context().request.post(
                this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.action),
                {
                  headers: {...extHeaders, "Content-Type": "application/json"},
                  data: {action: "reset"},
                },
              );
              restoreStatus = resetRes.status();
              await resetRes.dispose();
            }
            const verifiedExport = await fetchExportPack();
            const restoredParam = extractCatalogParam(
              verifiedExport.json,
              targetParam.ruleId,
              targetParam.paramName,
            );
            restoredValueAfterCleanup = restoredParam ? restoredParam.effectiveValue : null;
          } catch {
            // Preserve restoreStatus=0 so oracle fails closed if restore threw
          }
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const assessment = assessVisualRuleEditorRoundTrip({
          ruleId: targetParam.ruleId,
          paramName: targetParam.paramName,
          initialValue: targetParam.effectiveValue,
          editedValue,
          saveStatus,
          reloadedUiValue,
          exportedValueAfterReload,
          subsystemsStatusAfterEdit,
          restoreStatus,
          restoredValueAfterCleanup,
          newPageErrors: afterPageErrors - beforePageErrors,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "runtime-extensions-visual-rule-editor-roundtrip-failed");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });
    }

    // v4.3.9+ Pluggable Organization SOP Extension & Training Flow (GET/POST/DELETE /sensorhub/oscar/extensions/sop + UI)
    if (expectSopTab) {
      await this.check({
        scenario: "runtime-extensions",
        category: "sop",
        action: "verify Pluggable Organization SOP Extension & Training Flow default pack, template download, malformed/XSS/site-note-XSS 400 rejection, custom upload with trainingFlow, DELETE/reset restoration, /extensions SOP tab + training-flow editor, and Help (?) Triage Playbook & Org SOP viewer",
        target: `${SOP_EXTENSION_ENDPOINTS.active}, ${SOP_EXTENSION_ENDPOINTS.template}, /extensions?tab=sop, and Help (?)`,
        expected: "GET /sop returns HTTP 200 source='default' with 6 required triage scenarios and 11 dispositionGuidance codes (1-11); GET /sop/template returns valid JSON; malformed JSON, <script> XSS, and trainingFlow.siteNotesByLabId XSS return HTTP 400 with zero mutation; valid custom SOP activates source='custom' with organizationName and trainingFlow overrides (hidden op-5, promoted op-4, siteNotesByLabId['op-2']); DELETE/reset restores source='default' with empty trainingFlow overrides; /extensions SOP tab (including sop-training-flow-editor when supported) and Help (?) Triage Playbook & Org SOP viewer render cleanly with 0 page errors",
      }, async () => {
        const fetchSopObs = async (path: string): Promise<SopExtHttpObservation> => {
          const res = await page.context().request.get(this.viewerUrl(path), {
            headers: {Accept: "application/json"},
          });
          const status = res.status();
          const rawText = await res.text().catch(() => "");
          await res.dispose();
          let body: unknown = null;
          if (rawText) {
            try {
              body = JSON.parse(rawText);
            } catch {
              body = null;
            }
          }
          return {status, body, rawText};
        };

        const resetSopToDefault = async (): Promise<SopExtHttpObservation> => {
          const delRes = await page.context().request.delete(
            this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
            {headers: {...extHeaders, Accept: "application/json"}},
          );
          const delStatus = delRes.status();
          const delText = await delRes.text().catch(() => "");
          await delRes.dispose();
          if (delStatus !== 404 && delStatus !== 405) {
            let delBody: unknown = null;
            if (delText) {
              try {
                delBody = JSON.parse(delText);
              } catch {
                delBody = null;
              }
            }
            return {status: delStatus, body: delBody, rawText: delText};
          }
          const resetRes = await page.context().request.post(
            this.viewerUrl(SOP_EXTENSION_ENDPOINTS.reset),
            {
              headers: {...extHeaders, Accept: "application/json", "Content-Type": "application/json"},
              data: {},
            },
          );
          const resetStatus = resetRes.status();
          const resetText = await resetRes.text().catch(() => "");
          await resetRes.dispose();
          let resetBody: unknown = null;
          if (resetText) {
            try {
              resetBody = JSON.parse(resetText);
            } catch {
              resetBody = null;
            }
          }
          return {status: resetStatus, body: resetBody, rawText: resetText};
        };

        const [initialGet, templateGet] = await Promise.all([
          fetchSopObs(SOP_EXTENSION_ENDPOINTS.active),
          fetchSopObs(SOP_EXTENSION_ENDPOINTS.template),
        ]);
        const trainingFlowSupported = extractSopTrainingFlow(initialGet.body) !== null;

        const malformedRes = await page.context().request.post(
          this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
          {
            headers: {...extHeaders, Accept: "application/json", "Content-Type": "application/json"},
            data: Buffer.from(MALFORMED_SOP_JSON_PAYLOAD, "utf8"),
          },
        );
        const malformedJsonPostStatus = malformedRes.status();
        await malformedRes.dispose();

        const xssPack = buildXssSopPack(templateGet.body ?? initialGet.body);
        const xssRes = await page.context().request.post(
          this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
          {
            headers: {...extHeaders, Accept: "application/json", "Content-Type": "application/json"},
            data: Buffer.from(JSON.stringify(xssPack), "utf8"),
          },
        );
        const xssPayloadPostStatus = xssRes.status();
        await xssRes.dispose();

        let xssSiteNotePostStatus: number | undefined;
        if (trainingFlowSupported) {
          const xssSiteNotePack = buildXssTrainingFlowSopPack(templateGet.body ?? initialGet.body);
          const xssSiteNoteRes = await page.context().request.post(
            this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
            {
              headers: {...extHeaders, Accept: "application/json", "Content-Type": "application/json"},
              data: Buffer.from(JSON.stringify(xssSiteNotePack), "utf8"),
            },
          );
          xssSiteNotePostStatus = xssSiteNoteRes.status();
          await xssSiteNoteRes.dispose();
        }

        const postInvalidGet = await fetchSopObs(SOP_EXTENSION_ENDPOINTS.active);

        let customUploadPost: SopExtHttpObservation | undefined;
        let afterCustomUploadGet: SopExtHttpObservation | undefined;
        let resetOrDeleteResponse: SopExtHttpObservation | undefined;
        let afterResetGet: SopExtHttpObservation | undefined;

        if (!preSopCustom) {
          let uploadedCustomSop = false;
          let resetCompleted = false;
          try {
            const customPack = trainingFlowSupported
              ? buildTrainingFlowCustomSopPack(
                templateGet.body ?? initialGet.body,
                SOP_CANARY_ORGANIZATION_NAME,
              )
              : buildValidCustomSopPack(
                templateGet.body ?? initialGet.body,
                SOP_CANARY_ORGANIZATION_NAME,
              );
            uploadedCustomSop = true;
            const upRes = await page.context().request.post(
              this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
              {
                headers: {...extHeaders, Accept: "application/json", "Content-Type": "application/json"},
                data: Buffer.from(JSON.stringify(customPack), "utf8"),
              },
            );
            const upStatus = upRes.status();
            const upText = await upRes.text().catch(() => "");
            await upRes.dispose();
            let upBody: unknown = null;
            if (upText) {
              try {
                upBody = JSON.parse(upText);
              } catch {
                upBody = null;
              }
            }
            customUploadPost = {status: upStatus, body: upBody, rawText: upText};

            afterCustomUploadGet = await fetchSopObs(SOP_EXTENSION_ENDPOINTS.active);

            resetOrDeleteResponse = await resetSopToDefault();
            afterResetGet = await fetchSopObs(SOP_EXTENSION_ENDPOINTS.active);
            const restoredTrainingFlow = extractSopTrainingFlow(afterResetGet.body);
            const trainingFlowRestoredClean =
              !trainingFlowSupported ||
              (restoredTrainingFlow !== null &&
                restoredTrainingFlow.hiddenLabIds.length === 0 &&
                restoredTrainingFlow.promotedSpecialtyLabIds.length === 0 &&
                Object.keys(restoredTrainingFlow.siteNotesByLabId).length === 0);
            if (
              (resetOrDeleteResponse.status === 200 || resetOrDeleteResponse.status === 204) &&
              afterResetGet.status === 200 &&
              extractSopSource(afterResetGet.body) === "default" &&
              trainingFlowRestoredClean
            ) {
              resetCompleted = true;
            }
          } finally {
            if (uploadedCustomSop && !resetCompleted) {
              await resetSopToDefault().catch(() => undefined);
            }
          }
        }

        // Playwright UI checks: /extensions SOP tab & Help (?) Triage Playbook & Org SOP viewer
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const extensionsNavStatus = await this.goto(page, "/extensions?tab=sop");
        let extensionsSopTabVisible = await page
          .locator('[data-testid="ext-tab-sop"], [data-testid="extensions-tab-sop"]')
          .first()
          .waitFor({state: "visible", timeout: 5_000})
          .then(() => true)
          .catch(() => false);
        if (!extensionsSopTabVisible) {
          extensionsSopTabVisible = await page
            .getByRole("tab", {name: /SOP|Standard Operating|Triage|Playbook/i})
            .first()
            .isVisible()
            .catch(() => false);
        }
        if (!extensionsSopTabVisible) {
          const moreBtn = page.getByTestId("ext-tabs-more-btn");
          if (await moreBtn.isVisible().catch(() => false)) {
            await moreBtn.click().catch(() => undefined);
            const moreSopItem = page
              .locator('[data-testid="ext-more-item-sop"], [data-testid="extensions-more-item-sop"]')
              .first();
            if (await moreSopItem.isVisible().catch(() => false)) {
              extensionsSopTabVisible = true;
              await moreSopItem.click().catch(() => undefined);
            } else {
              const roleMenuItem = page
                .getByRole("menuitem", {name: /SOP|Standard Operating|Triage|Playbook/i})
                .first();
              if (await roleMenuItem.isVisible().catch(() => false)) {
                extensionsSopTabVisible = true;
                await roleMenuItem.click().catch(() => undefined);
              } else {
                await page.keyboard.press("Escape").catch(() => undefined);
              }
            }
          }
        } else {
          const sopTabEl = page
            .locator('[data-testid="ext-tab-sop"], [data-testid="extensions-tab-sop"]')
            .first();
          if (await sopTabEl.isVisible().catch(() => false)) {
            await sopTabEl.click().catch(() => undefined);
          } else {
            await page
              .getByRole("tab", {name: /SOP|Standard Operating|Triage|Playbook/i})
              .first()
              .click()
              .catch(() => undefined);
          }
        }

        let extensionsSopPanelVisible = await page
          .locator('[data-testid="sop-extension-panel"], [data-testid="sop-extension-tab-panel"], [data-testid="extensions-panel-sop"], [data-testid="ext-panel-sop"]')
          .first()
          .waitFor({state: "visible", timeout: 8_000})
          .then(() => true)
          .catch(() => false);
        if (!extensionsSopPanelVisible) {
          const extBodyText = await page.evaluate(() => document.body?.innerText || "");
          extensionsSopPanelVisible =
            /Standard Operating Procedure|Organization SOP|Triage Playbook/i.test(extBodyText) &&
            /Template|Upload|Default/i.test(extBodyText);
        }

        let trainingFlowEditorVisible: boolean | undefined;
        if (trainingFlowSupported) {
          trainingFlowEditorVisible = await page
            .getByTestId("sop-training-flow-editor")
            .first()
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
        }

        let helpDialogOpened = false;
        let helpSopViewerVisible = false;
        const helpBtn = page.getByTestId("navbar-help-button");
        if (await helpBtn.isVisible().catch(() => false)) {
          await helpBtn.click().catch(() => undefined);
          const helpDialog = page.locator('[role="dialog"]').first();
          helpDialogOpened = await helpDialog
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
          if (helpDialogOpened) {
            const directHelpSopTab = helpDialog
              .locator('[data-testid="help-tab-sop"], [data-testid="help-tab-triage"], [data-testid="help-tab-playbook"]')
              .first();
            const roleHelpSopTab = helpDialog
              .getByRole("tab", {name: /Triage|Playbook|SOP/i})
              .first();
            if (await directHelpSopTab.isVisible().catch(() => false)) {
              await directHelpSopTab.click().catch(() => undefined);
            } else if (await roleHelpSopTab.isVisible().catch(() => false)) {
              await roleHelpSopTab.click().catch(() => undefined);
            } else {
              const helpMoreBtn = helpDialog.getByTestId("help-tabs-more-btn");
              if (await helpMoreBtn.isVisible().catch(() => false)) {
                await helpMoreBtn.click().catch(() => undefined);
                const helpMoreItem = page
                  .locator('[data-testid^="help-more-item-"]')
                  .filter({hasText: /Triage|Playbook|SOP/i})
                  .first();
                if (await helpMoreItem.isVisible().catch(() => false)) {
                  await helpMoreItem.click().catch(() => undefined);
                } else {
                  await page.keyboard.press("Escape").catch(() => undefined);
                }
              }
            }

            helpSopViewerVisible = await helpDialog
              .locator('[data-testid="help-sop-playbook-panel"], [data-testid="help-sop-playbook"], [data-testid="help-sop-viewer"], [data-testid="help-triage-playbook"], [data-testid="sop-playbook-viewer"]')
              .first()
              .waitFor({state: "visible", timeout: 5_000})
              .then(() => true)
              .catch(() => false);
            if (!helpSopViewerVisible) {
              const helpText = await helpDialog.innerText().catch(() => "");
              helpSopViewerVisible =
                /Triage Playbook|Organization SOP|Standard Operating Procedure/i.test(helpText) &&
                /Neutron|Gamma|Disposition/i.test(helpText);
            }
            await page.keyboard.press("Escape").catch(() => undefined);
            await helpDialog.waitFor({state: "hidden", timeout: 3_000}).catch(() => undefined);
          }
        }
        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;

        const assessment = assessSopRuntimeExtension({
          initialGet,
          templateGet,
          malformedJsonPostStatus,
          xssPayloadPostStatus,
          ...(xssSiteNotePostStatus !== undefined ? {xssSiteNotePostStatus} : {}),
          postInvalidGet,
          ...(preSopCustom ? {preservedPreExistingCustom: true} : {}),
          expectedCustomOrganizationName: SOP_CANARY_ORGANIZATION_NAME,
          ...(trainingFlowSupported
            ? {
              expectedHiddenLabIds: SOP_CANARY_HIDDEN_LAB_IDS,
              expectedPromotedLabIds: SOP_CANARY_PROMOTED_LAB_IDS,
              expectedSiteNoteLabId: SOP_CANARY_SITE_NOTE_LAB_ID,
              expectedSiteNoteSubstring: SOP_CANARY_SITE_NOTE_TEXT,
            }
            : {}),
          ...(customUploadPost !== undefined ? {customUploadPost} : {}),
          ...(afterCustomUploadGet !== undefined ? {afterCustomUploadGet} : {}),
          ...(resetOrDeleteResponse !== undefined ? {resetOrDeleteResponse} : {}),
          ...(afterResetGet !== undefined ? {afterResetGet} : {}),
          ui: {
            extensionsNavStatus,
            extensionsSopTabVisible,
            extensionsSopPanelVisible,
            ...(trainingFlowEditorVisible !== undefined ? {trainingFlowEditorVisible} : {}),
            helpDialogOpened,
            helpSopViewerVisible,
            newPageErrors: afterPageErrors - beforePageErrors,
          },
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "runtime-extensions-sop-failed");
        return {
          passed: assessment.passed,
          observed: assessment.failures.length > 0
            ? `${assessment.summary}; failures=${assessment.failures.join(" | ")}`
            : assessment.summary,
          evidence,
        };
      });
    }
  } finally {
    if (!preOcrCustom) {
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/ocr/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then(r => r.dispose()).catch(() => {});
    }
    if (!preMapsCustom) {
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/maps/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "delete-pack", fileName: mapFileName},
      }).then(r => r.dispose()).catch(() => {});
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/maps/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then(r => r.dispose()).catch(() => {});
    }
    if (!preSpecCustom) {
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/spectroscopy/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then(r => r.dispose()).catch(() => {});
    }
    await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/trusted-certs/action"), {
      headers: {...extHeaders, "Content-Type": "application/json"},
      data: preTrustCustom ? {action: "delete-cert", fileName: certFileName} : {action: "reset"},
    }).then(r => r.dispose()).catch(() => {});
    if (!prePolicyCustom) {
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/policy-packs/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then(r => r.dispose()).catch(() => {});
    }
    if (requireDiagnosticsExtension && !preDiagnosticsCustom) {
      await page.context().request.post(this.viewerUrl(DIAGNOSTICS_EXTENSION_ENDPOINTS.action), {
        headers: {...diagCsrfHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then(r => r.dispose()).catch(() => {});
    }
    if ((requireSopExtension || sopSupported) && !preSopCustom) {
      const delRes = await page.context().request.delete(
        this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
        {headers: {...extHeaders, Accept: "application/json"}},
      ).catch(() => null);
      const delStatus = delRes ? delRes.status() : 0;
      if (delRes) await delRes.dispose().catch(() => {});
      if (delStatus === 404 || delStatus === 405) {
        await page.context().request.post(
          this.viewerUrl(SOP_EXTENSION_ENDPOINTS.reset),
          {headers: {...extHeaders, "Content-Type": "application/json"}, data: {}},
        ).then(r => r.dispose()).catch(() => {});
      }
    }
  }

  await this.check({
    scenario: "runtime-extensions",
    category: "reset",
    action: "restore shipped built-in defaults across modified extension domains",
    target: "/sensorhub/oscar/extensions/status",
    expected: "every domain modified by the regression scenario returns cleanly to customActive=false",
  }, async () => {
    const res = await page.context().request.get(
      this.viewerUrl("/sensorhub/oscar/extensions/status"),
      {headers: {Accept: "application/json"}},
    );
    const st = res.ok() ? (await res.json()) as Record<string, Record<string, unknown>> : {};
    const code = res.status();
    await res.dispose();
    let sopSourceAfterReset: string | null = null;
    let sopTrainingFlowClean = true;
    let sopOk = true;
    if ((requireSopExtension || sopSupported) && !preSopCustom) {
      const sopRes = await page.context().request.get(
        this.viewerUrl(SOP_EXTENSION_ENDPOINTS.active),
        {headers: {Accept: "application/json"}},
      );
      const sopBody: unknown = sopRes.ok() ? await sopRes.json().catch(() => null) : null;
      const sopCode = sopRes.status();
      await sopRes.dispose();
      sopSourceAfterReset = extractSopSource(sopBody);
      const sopTrainingFlowAfterReset = extractSopTrainingFlow(sopBody);
      sopTrainingFlowClean =
        sopTrainingFlowAfterReset === null ||
        (sopTrainingFlowAfterReset.hiddenLabIds.length === 0 &&
          sopTrainingFlowAfterReset.promotedSpecialtyLabIds.length === 0 &&
          Object.keys(sopTrainingFlowAfterReset.siteNotesByLabId).length === 0);
      sopOk = sopCode === 200 && sopSourceAfterReset === "default" && sopTrainingFlowClean;
    }
    const ocrOk = preOcrCustom || st.ocr?.customActive === false;
    const mapsOk = preMapsCustom || st.maps?.customActive === false;
    const specOk = preSpecCustom || st.spectroscopy?.customActive === false;
    const trustOk = preTrustCustom || st.trustedCerts?.customActive === false;
    const polOk = prePolicyCustom || st.policyPacks?.customActive === false;
    const diagOk = !requireDiagnosticsExtension || preDiagnosticsCustom || st.diagnostics?.customActive === false;
    const passed = code === 200 && ocrOk && mapsOk && specOk && trustOk && polOk && diagOk && sopOk;
    return {
      passed,
      observed: `HTTP ${code}; ocr=${String(st.ocr?.customActive)}; maps=${String(st.maps?.customActive)}; spec=${String(st.spectroscopy?.customActive)}; trust=${String(st.trustedCerts?.customActive)}; policy=${String(st.policyPacks?.customActive)}${requireDiagnosticsExtension ? `; diagnostics=${String(st.diagnostics?.customActive)}` : ""}${requireSopExtension || sopSupported ? `; sopSource=${String(sopSourceAfterReset ?? (preSopCustom ? "preserved-custom" : "unknown"))}; sopTrainingFlowClean=${String(sopTrainingFlowClean)}` : ""}`,
    };
  });

  await page.close();
}



export async function cargoUffAdjudication(this: ScenarioRunnerHost): Promise<void> {
  const capabilityMeta: CheckMetadata = {
    scenario: "cargo-uff",
    category: "cargo-uff",
    action: "detect Cargo NII (WCO UFF 2.0 & 3.0.0) runtime capability",
    target: "/sensorhub/oscar/extensions/uff/active",
    expected: "OSCAR 3.11.2+ Cargo UFF runtime endpoint responds HTTP 200",
  };
  if (this.config.cargoUffWorkflow === "disabled") {
    this.skip(capabilityMeta, "CARGO_UFF_WORKFLOW=disabled");
    return;
  }

  const page = await this.browser.oscarPage();
  const extHeaders = {"X-Requested-With": "OSCAR-Viewer"};
  let preUffEnabled = false;
  let preservePreIndexedArchive = false;

  try {
    const activeRes = await page.context().request.get(
      this.viewerUrl("/sensorhub/oscar/extensions/uff/active"),
      {headers: {Accept: "application/json"}},
    );
    const activeStatus = activeRes.status();
    const activeBody = activeRes.ok()
      ? (await activeRes.json()) as {
        enabled?: boolean;
        indexedCount?: number;
        indexCount?: number;
        totalIndexed?: number;
        truncated?: boolean;
      }
      : {};
    await activeRes.dispose();

    if (activeStatus === 404) {
      if (this.config.cargoUffWorkflow === "auto") {
        this.skip(capabilityMeta, "Cargo UFF runtime endpoint is absent on pre-3.11.2 build (auto)");
      } else {
        this.reporter.outcome(
          capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
          capabilityMeta.expected, `HTTP ${activeStatus}`, "incorrect", 0,
        );
      }
      return;
    }
    const preUffDecision = shouldPreservePreIndexedCargoUff(activeBody);
    preUffEnabled = preUffDecision.enabled;
    preservePreIndexedArchive = preUffDecision.preserve;
    this.reporter.outcome(
      capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
      capabilityMeta.expected,
      `HTTP ${activeStatus} (enabled=${String(preUffEnabled)}, indexedCount=${preUffDecision.indexedCount}, truncated=${String(preUffDecision.truncated)}, preservePreIndexed=${String(preservePreIndexedArchive)})`,
      activeStatus === 200 ? "correct" : "incorrect", 0,
    );
    if (activeStatus !== 200) return;

    if (preservePreIndexedArchive) {
      await this.check({
        scenario: "cargo-uff",
        category: "large-scale-preserve",
        action: "preserve pre-indexed multi-year Cargo UFF archive without destructive shard reset",
        target: "/sensorhub/oscar/extensions/uff/active",
        expected: `pre-existing >= ${PRESERVE_PRE_INDEXED_CARGO_UFF_MIN_COUNT}-archive Cargo UFF index stays active with truncated=false, password redacted, and Event Log first row <= ${EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS}ms`,
      }, async () => {
        const stRes = await page.context().request.get(
          this.viewerUrl("/sensorhub/oscar/extensions/status"),
          {headers: {Accept: "application/json"}},
        );
        const stText = await stRes.text();
        const stJson = stRes.ok() ? JSON.parse(stText) as {uff?: Record<string, unknown>} : {};
        await stRes.dispose();
        const secretRedacted = !("password" in (stJson.uff ?? {})) &&
          (!this.config.cargoUffSmbPassword || !stText.includes(this.config.cargoUffSmbPassword));

        const t0 = Date.now();
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.uiTimeoutMs});
        const eventLogLoadMs = Date.now() - t0;

        const passed = preUffDecision.enabled &&
          preUffDecision.indexedCount >= PRESERVE_PRE_INDEXED_CARGO_UFF_MIN_COUNT &&
          preUffDecision.truncated === false &&
          secretRedacted &&
          eventLogLoadMs <= EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-preserve-failed");
        return {
          passed,
          observed: `indexedCount=${preUffDecision.indexedCount}; truncated=${String(preUffDecision.truncated)}; secretRedacted=${secretRedacted}; eventLogLoadMs=${eventLogLoadMs}ms`,
          evidence,
        };
      });
    } else if (preUffEnabled) {
      const preStatusRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/status"),
        {headers: {Accept: "application/json"}},
      );
      const preStatusJson = preStatusRes.ok()
        ? (await preStatusRes.json()) as {uff?: Record<string, unknown>}
        : {};
      await preStatusRes.dispose();
      this.pendingCargoUffRestorePayload = buildCargoUffRestorePayload(
        preStatusJson.uff ?? {enabled: true},
        this.config,
      );
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/uff/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then((r) => r.dispose()).catch(() => {});
    }

    // Trigger a real 1s gamma alarm on the reserved test lane so Cargo UFF inspection & adjudication
    // operate on a fresh, deterministic occupancy with real gamma/neutron telemetry.
    if (this.originalRpmConfig) {
      await this.emulator.replaceConfig(
        this.config.testRpmId,
        this.emulator.shortAlarmConfig(this.originalRpmConfig, 3),
      );
      await this.waitHealthRpmConnection(page, "online", 60_000);
    }
    const trigger = await this.triggerAlarm("gamma", "cargo-uff");
    if (!trigger) throw new Error("Cargo UFF gamma alarm trigger returned no occupancy identity");
    const alarmRow = await this.findAlarmRow(page, /Gamma/i, trigger);
    const eventId = await this.resolveAlarmEventUuid(
      page,
      alarmRow,
      "gamma",
      trigger.occupancyCount,
      "cargo-uff",
    );
    if (!eventId) throw new Error("Failed to resolve occupancy UUID for Cargo UFF gamma alarm");
    await this.captureAlarmMedia(page, eventId, "gamma", trigger.occupancyCount, "cargo-uff");

    // 1. Verify shipped disabled default on fresh hosts (or navigate to /event-details when preserving a pre-indexed multi-year archive)
    if (preservePreIndexedArchive) {
      await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}`);
      await page.getByTestId("adjudication-file-input").waitFor({state: "attached", timeout: this.config.uiTimeoutMs});
    } else {
      await this.check({
        scenario: "cargo-uff",
        category: "zero-clutter",
        action: "verify zero permanent UI clutter and fast Event Log load when Cargo UFF is disabled",
        target: `/event-details?eventId=${eventId}`,
        expected: `Event Log first row <= ${EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS}ms; Browse Cargo Share button and correlated UFF banner absent when disabled; Upload Files input attached`,
      }, async () => {
        const t0 = Date.now();
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.uiTimeoutMs});
        const eventLogLoadMs = Date.now() - t0;

        await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}`);
        await page.getByTestId("adjudication-file-input").waitFor({state: "attached", timeout: this.config.uiTimeoutMs});
        await sleep(350);
        const pickerCount = await page.getByTestId("open-cargo-uff-picker-btn").count();
        const bannerCount = await page.getByTestId("correlated-cargo-uff-banner").count();
        const fileInputCount = await page.getByTestId("adjudication-file-input").count();
        const passed = eventLogLoadMs <= EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS &&
          pickerCount === 0 && bannerCount === 0 && fileInputCount === 1;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-zero-clutter-failed");
        return {
          passed,
          observed: `eventLogLoadMs=${eventLogLoadMs}; pickerCount=${pickerCount}; bannerCount=${bannerCount}; fileInputCount=${fileInputCount}`,
          evidence,
        };
      });
    }

    // 2. Upload bundled CC0-1.0 UFF 3.0.0 High-Z anomaly package from uff-samples/ and exercise 16-bit inspector
    const bundledSuspectUff = join(
      this.config.cargoUffSamplesDirectory,
      "04-uff3-highz-shielded-anomaly-scfu8572724.uff",
    );
    await this.check({
      scenario: "cargo-uff",
      category: "local-uff",
      action: "upload bundled CC0-1.0 UFF 3.0.0 package, auto-extract embedded .n42, and inspect 16-bit radiograph + HEMD + RPM alignment",
      target: basename(bundledSuspectUff),
      expected: "16-bit uint16 canvas decodes (2048x600), High-Z annotation box and RPM alignment strip render, W/L invert updates WebGL2/Canvas pixels, and embedded .n42 is staged",
    }, async () => {
      await page.getByTestId("adjudication-file-input").setInputFiles(bundledSuspectUff);
      const inspectBtn = page.getByTestId("inspect-uploaded-uff-0");
      await inspectBtn.waitFor({timeout: this.config.uiTimeoutMs});
      const pageTextAfterUpload = await poll(
        () => page.locator("body").innerText(),
        (txt) => /\.n42/i.test(txt),
        {timeoutMs: 15_000, intervalMs: 250, description: "auto-extracted .n42 attachment from uploaded .uff"},
      );
      const hasExtractedN42 = /\.n42/i.test(pageTextAfterUpload);

      await inspectBtn.click();
      await page.getByTestId("cargo-uff-viewer-dialog").waitFor({timeout: this.config.uiTimeoutMs});
      const canvas = page.getByTestId("uff-16bit-xray-canvas");
      await canvas.waitFor({timeout: this.config.uiTimeoutMs});
      const dims = await poll(
        () => canvas.evaluate((el) => {
          const c = el as HTMLCanvasElement;
          return {w: c.width, h: c.height, png: c.width > 0 && c.height > 0 ? c.toDataURL("image/png") : ""};
        }),
        (d) => d.w >= 2048 && d.h >= 600 && d.png.length > 1000,
        {timeoutMs: 20_000, intervalMs: 250, description: "decoded 16-bit uint16 radiograph canvas"},
      );

      const annotVisible = await page.getByTestId("uff-annotation-box-0").isVisible().catch(() => false);
      const rpmStripVisible = await poll(
        () => page.getByTestId("uff-rpm-alignment-strip").count(),
        (c) => c > 0,
        {timeoutMs: 10_000, intervalMs: 250, description: "longitudinal RPM alignment strip"},
      ).then((c) => c > 0).catch(() => false);

      await page.getByTestId("uff-toggle-invert").click();
      const invertedPng = await poll(
        () => canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL("image/png")),
        (png) => png.length > 1000 && png !== dims.png,
        {timeoutMs: 8_000, intervalMs: 150, description: "16-bit LUT invert recomputation"},
      );

      await page.getByTestId("cargo-uff-viewer-close").click();
      await page.getByTestId("cargo-uff-viewer-dialog").waitFor({state: "hidden", timeout: 10_000});

      const passed = hasExtractedN42 && dims.w === 2048 && dims.h === 600 &&
        annotVisible && rpmStripVisible && invertedPng !== dims.png;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-local-inspector-failed");
      return {
        passed,
        observed: `n42=${hasExtractedN42}; canvas=${dims.w}x${dims.h}; annot=${annotVisible}; rpmStrip=${rpmStripVisible}; lutChanged=${invertedPng !== dims.png}`,
        evidence,
      };
    });

    const verifyAdaptiveRefreshAndQuietBanner = async (expectIndexedUi: boolean): Promise<void> => {
      await this.check({
        scenario: "cargo-uff",
        category: "adaptive-refresh",
        action: "verify Cargo UFF initialIndexing status contract and quiet /event-details banner when indexedCount > 0",
        target: `/sensorhub/oscar/extensions/status, /sensorhub/oscar/extensions/uff/active, and /event-details?eventId=${eventId}`,
        expected: "Cargo UFF status exposes boolean initialIndexing alongside indexing and indexedCount (initialIndexing === false when indexedCount > 0), and /event-details shows 0 adjudication-uff-indexing-notice banners when archives are already indexed",
      }, async () => {
        const requireV41Uff = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 0);
        const [stRes, actRes] = await Promise.all([
          page.context().request.get(this.viewerUrl("/sensorhub/oscar/extensions/status"), {
            headers: {Accept: "application/json"},
          }),
          page.context().request.get(this.viewerUrl("/sensorhub/oscar/extensions/uff/active"), {
            headers: {Accept: "application/json"},
          }),
        ]);
        const stStatus = stRes.status();
        const stBody: unknown = stRes.ok() ? await stRes.json().catch(() => null) : null;
        const actStatus = actRes.status();
        const actBody: unknown = actRes.ok() ? await actRes.json().catch(() => null) : null;
        await Promise.all([stRes.dispose(), actRes.dispose()]);

        const stUff = stBody && typeof stBody === "object" && !Array.isArray(stBody)
          ? (stBody as {uff?: Record<string, unknown>}).uff
          : undefined;
        const actRec = actBody && typeof actBody === "object" && !Array.isArray(actBody)
          ? (actBody as Record<string, unknown>)
          : undefined;
        if (
          !requireV41Uff &&
          stUff?.initialIndexing === undefined &&
          actRec?.initialIndexing === undefined
        ) {
          return {
            passed: true,
            observed: `pre-4.1.0 build (${this.config.storageExpectedRelease}) does not expose initialIndexing; skipped gracefully`,
          };
        }

        const statusContract = validateCargoUffInitialIndexingContract(stBody, {
          requireFieldsWhenDisabled: true,
        });
        const activeContract = validateCargoUffInitialIndexingContract(actBody);
        const indexedPositiveOk = !expectIndexedUi || (
          statusContract.indexedCount > 0 &&
          statusContract.initialIndexing === false &&
          activeContract.indexedCount > 0 &&
          activeContract.initialIndexing === false
        );

        let indexingNoticeCount: number | null = null;
        let quietBannerOk = true;
        if (expectIndexedUi) {
          await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}`);
          await page.getByTestId("open-cargo-uff-picker-btn").waitFor({timeout: this.config.uiTimeoutMs});
          indexingNoticeCount = await page.getByTestId("adjudication-uff-indexing-notice").count();
          quietBannerOk = indexingNoticeCount === 0;
        }

        const passed = stStatus === 200 &&
          actStatus === 200 &&
          statusContract.valid &&
          activeContract.valid &&
          indexedPositiveOk &&
          quietBannerOk;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-adaptive-refresh-failed");
        return {
          passed,
          observed: [
            `extensionsStatus=${stStatus}/valid=${statusContract.valid}(indexed=${statusContract.indexedCount},indexing=${statusContract.indexing},initialIndexing=${String(statusContract.initialIndexing)}${statusContract.reason ? `,reason=${statusContract.reason}` : ""})`,
            `uffActive=${actStatus}/valid=${activeContract.valid}(indexed=${activeContract.indexedCount},indexing=${activeContract.indexing},initialIndexing=${String(activeContract.initialIndexing)}${activeContract.reason ? `,reason=${activeContract.reason}` : ""})`,
            `quietBanner=${expectIndexedUi ? `adjudication-uff-indexing-notice:${String(indexingNoticeCount)}` : "not-applicable(uff-disabled)"}`,
          ].join("; "),
          evidence,
        };
      });
    };

    // 3. Live SMBv2/SMBv3 Commercial Operator Workflow
    if (preservePreIndexedArchive) {
      // Exercise live SMB fuzzy OCR correlation, Event Log UFF UUID omnibox lookup, and zero-download
      // .uffref.json adjudication directly against the pre-indexed multi-year archive without mutating config.
      const probeSearchRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/uff/search?vehicleId=EGHU3972694&fuzzy=true&limit=20"),
        {headers: {Accept: "application/json"}},
      );
      const probeSearchJson = probeSearchRes.ok()
        ? (await probeSearchRes.json()) as {
          items?: Array<Record<string, unknown>>;
          matches?: Array<Record<string, unknown>>;
          results?: Array<Record<string, unknown>>;
        }
        : {};
      await probeSearchRes.dispose();
      const liveMatches = probeSearchJson.items ?? probeSearchJson.matches ?? probeSearchJson.results ?? [];
      const liveOmniboxUuid = String(
        liveMatches[0]?.uffUuid ?? liveMatches[0]?.uuid ?? liveMatches[0]?.id ?? "3889134c-dd1f-4d03-9399-0ca25f6f01b8",
      );

      await this.check({
        scenario: "cargo-uff",
        category: "event-log-omnibox",
        action: "open live pre-indexed UFF package directly from Event Log omnibox by UFF UUID",
        target: "/event-log",
        expected: "pasting live indexed UFF UUID surfaces Open Cargo X-Ray match chip and opens CargoUffViewerDialog with UFF 2.0/3.0 radiograph",
      }, async () => {
        await this.goto(page, "/event-log");
        const vInput = page.getByTestId("vehicle-id-search-input");
        await vInput.waitFor({timeout: this.config.uiTimeoutMs});
        await vInput.fill(liveOmniboxUuid);
        await page.getByTestId("vehicle-id-search-submit").click();
        const openUffBtn = page.getByTestId("event-log-open-uff-btn");
        const matchChipVisible = await openUffBtn.waitFor({timeout: 15_000}).then(() => true).catch(() => false);
        const dialog = page.getByTestId("cargo-uff-viewer-dialog");
        let opened = false;
        if (matchChipVisible) {
          for (let attempt = 0; attempt < 3 && !opened; attempt++) {
            await openUffBtn.waitFor({state: "visible", timeout: 5_000}).catch(() => undefined);
            await openUffBtn.click().catch(() => undefined);
            opened = await dialog.waitFor({timeout: 8_000}).then(() => true).catch(() => false);
          }
        }
        const verText = opened
          ? await page.getByTestId("uff-viewer-version-chip").innerText().catch(() => "")
          : "";
        if (opened) {
          await page.getByTestId("cargo-uff-viewer-close").click();
          await dialog.waitFor({state: "hidden", timeout: 10_000});
        }
        const passed = opened && /UFF\s*[23]/i.test(verText);
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-live-omnibox-failed");
        return {
          passed,
          observed: `uuid=${liveOmniboxUuid}; matchChip=${matchChipVisible}; dialogOpened=${opened}; versionChip=${verText}`,
          evidence,
        };
      });

      await verifyAdaptiveRefreshAndQuietBanner(true);

      await this.check({
        scenario: "cargo-uff",
        category: "smb-adjudication",
        action: "browse pre-indexed multi-year Cargo SMB share with fuzzy ISO 6346 matching and submit zero-download .uffref.json adjudication",
        target: `/event-details?eventId=${eventId}`,
        expected: "CargoUffSmbPickerDialog correlates EGHU3972694 against live sharded index, stages .uffref.json without full archive copy, and records Code 9 adjudication",
      }, async () => {
        await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}`);
        const pickerBtn = page.getByTestId("open-cargo-uff-picker-btn");
        await pickerBtn.waitFor({timeout: this.config.uiTimeoutMs});
        await pickerBtn.click();

        const picker = page.getByTestId("cargo-uff-smb-picker-dialog");
        await picker.waitFor({timeout: this.config.uiTimeoutMs});
        await page.getByTestId("uff-smb-picker-window-select").click();
        await page.getByRole("option", {name: /All Indexed Scans/i}).first().click();

        await page.getByTestId("uff-smb-picker-search-input").fill("EGHU3972694");
        await page.getByTestId("uff-smb-picker-submit").click();
        await page.getByTestId("uff-smb-picker-results").waitFor({state: "visible", timeout: 20_000});
        const firstLinkBtn = page.locator('[data-testid^="uff-smb-link-"]').first();
        await firstLinkBtn.waitFor({state: "visible", timeout: 20_000});
        const matchCount = await page.locator('[data-testid^="uff-smb-match-"]').count();
        const linkTestId = (await firstLinkBtn.getAttribute("data-testid")) ?? "";
        await firstLinkBtn.click();
        await picker.waitFor({state: "hidden", timeout: 20_000});

        const uffNotes = `Cargo UFF SMB regression ${this.reporter.runId.slice(-10)}`;
        await page.getByRole("textbox", {name: "Vehicle ID", exact: true}).fill("EGHU3972694");
        await this.selectMui(page, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
        await this.selectMui(page, "Secondary Inspection", "NONE");
        await page.getByLabel("Notes").fill(uffNotes);
        await page.getByRole("button", {name: "Submit", exact: true}).click();
        const confirm = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
        await confirm.waitFor({timeout: 15_000});
        await confirm.getByRole("button", {name: /Confirm & Submit/i}).click();
        await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});

        await page.reload({waitUntil: "domcontentloaded"});
        const reloadedBody = await poll(
          () => page.locator("body").innerText(),
          (txt) => txt.includes(uffNotes) && txt.includes(".uffref.json"),
          {timeoutMs: 30_000, intervalMs: 500, description: "persisted .uffref.json adjudication pointer"},
        );
        const passed = matchCount > 0 && reloadedBody.includes(".uffref.json");
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-live-smb-adjudication-failed");
        return {
          passed,
          observed: `matchCount=${matchCount}; linked=${linkTestId}; persistedUffRef=${reloadedBody.includes(".uffref.json")}`,
          evidence,
        };
      });
    } else if (this.config.cargoUffSmbShare) {
      await this.check({
        scenario: "cargo-uff",
        category: "smb-share",
        action: "connect SMBv2/SMBv3 Cargo UFF share in Runtime Extensions, verify secret redaction, and index .uff archives",
        target: "/extensions",
        expected: "Test Connection and Save & Apply succeed with indexedCount >= 1 and password redacted from /extensions/status",
      }, async () => {
        await this.goto(page, "/extensions");
        const uffTab = page.getByTestId("ext-tab-uff");
        if (await uffTab.isVisible().catch(() => false)) {
          await uffTab.click();
        } else {
          const moreBtn = page.getByTestId("ext-tabs-more-btn");
          await moreBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          await moreBtn.click();
          const moreItem = page.getByTestId("ext-more-item-uff");
          await moreItem.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          await moreItem.click();
        }

        const enabledInput = page.getByTestId("uff-ext-enabled-checkbox").locator('input[type="checkbox"]');
        if (!(await enabledInput.isChecked())) {
          await page.getByTestId("uff-ext-enabled-checkbox").click();
        }
        await page.getByTestId("uff-ext-share-url").fill(this.config.cargoUffSmbShare ?? "");
        await page.getByTestId("uff-ext-subpath").fill(this.config.cargoUffSmbSubPath ?? "");
        await page.getByTestId("uff-ext-domain").fill(this.config.cargoUffSmbDomain ?? "WORKGROUP");
        await page.getByTestId("uff-ext-username").fill(this.config.cargoUffSmbUsername ?? "");
        if (this.config.cargoUffSmbPassword) {
          await page.getByTestId("uff-ext-password").fill(this.config.cargoUffSmbPassword);
        }

        await page.getByTestId("uff-ext-test-btn").click();
        await page.getByTestId("uff-ext-test-result").waitFor({timeout: 25_000});

        await page.getByTestId("uff-ext-save-btn").click();
        await page.getByTestId("uff-ext-active-summary").waitFor({timeout: 30_000});
        const indexedCount = await poll(
          async () => Number((await page.getByTestId("uff-ext-indexed-count").innerText().catch(() => "0")).trim()),
          (n) => Number.isFinite(n) && n >= 1,
          {timeoutMs: 25_000, intervalMs: 250, description: "indexed SMB Cargo UFF count >= 1"},
        );

        const stRes = await page.context().request.get(
          this.viewerUrl("/sensorhub/oscar/extensions/status"),
          {headers: {Accept: "application/json"}},
        );
        const stText = await stRes.text();
        const stJson = stRes.ok() ? JSON.parse(stText) as {uff?: Record<string, unknown>} : {};
        await stRes.dispose();
        const secretRedacted = !("password" in (stJson.uff ?? {})) &&
          (!this.config.cargoUffSmbPassword || !stText.includes(this.config.cargoUffSmbPassword));

        const passed = indexedCount >= 1 && secretRedacted;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-smb-connect-failed");
        return {
          passed,
          observed: `indexedCount=${indexedCount}; secretRedacted=${secretRedacted}`,
          evidence,
        };
      });

      await this.check({
        scenario: "cargo-uff",
        category: "event-log-omnibox",
        action: "open sparse unlabelled UFF 2.0 package directly from Event Log omnibox by UFF UUID",
        target: "/event-log",
        expected: "pasting Tier-1 UFF UUID surfaces Open Cargo X-Ray match chip and opens CargoUffViewerDialog with UFF 2.0 radiograph",
      }, async () => {
        await this.goto(page, "/event-log");
        const vInput = page.getByTestId("vehicle-id-search-input");
        await vInput.waitFor({timeout: this.config.uiTimeoutMs});
        await vInput.fill("3889134c-dd1f-4d03-9399-0ca25f6f01b8");
        await page.getByTestId("vehicle-id-search-submit").click();
        const openUffBtn = page.getByTestId("event-log-open-uff-btn");
        const matchChipVisible = await openUffBtn.waitFor({timeout: 15_000}).then(() => true).catch(() => false);
        const dialog = page.getByTestId("cargo-uff-viewer-dialog");
        let opened = false;
        if (matchChipVisible) {
          for (let attempt = 0; attempt < 3 && !opened; attempt++) {
            await openUffBtn.waitFor({state: "visible", timeout: 5_000}).catch(() => undefined);
            await openUffBtn.click().catch(() => undefined);
            opened = await dialog.waitFor({timeout: 8_000}).then(() => true).catch(() => false);
          }
        }
        const verText = opened
          ? await page.getByTestId("uff-viewer-version-chip").innerText().catch(() => "")
          : "";
        if (opened) {
          await page.getByTestId("cargo-uff-viewer-close").click();
          await dialog.waitFor({state: "hidden", timeout: 10_000});
        }
        const passed = opened && /UFF\s*2/i.test(verText);
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-omnibox-failed");
        return {
          passed,
          observed: `matchChip=${matchChipVisible}; dialogOpened=${opened}; versionChip=${verText}`,
          evidence,
        };
      });

      await verifyAdaptiveRefreshAndQuietBanner(true);

      await this.check({
        scenario: "cargo-uff",
        category: "smb-adjudication",
        action: "browse Cargo SMB share with 1-char fuzzy OCR matching and submit zero-download .uffref.json adjudication",
        target: `/event-details?eventId=${eventId}`,
        expected: "CargoUffSmbPickerDialog finds exact + 1-Char OCR Match for EGHU3972694, stages .uffref.json without full archive copy, and records Code 9 adjudication",
      }, async () => {
        await this.goto(page, `/event-details?eventId=${encodeURIComponent(eventId)}`);
        const pickerBtn = page.getByTestId("open-cargo-uff-picker-btn");
        await pickerBtn.waitFor({timeout: this.config.uiTimeoutMs});
        await pickerBtn.click();

        const picker = page.getByTestId("cargo-uff-smb-picker-dialog");
        await picker.waitFor({timeout: this.config.uiTimeoutMs});
        await page.getByTestId("uff-smb-picker-window-select").click();
        await page.getByRole("option", {name: /All Indexed Scans/i}).first().click();

        await page.getByTestId("uff-smb-picker-search-input").fill("EGHU3972694");
        await page.getByTestId("uff-smb-picker-submit").click();
        const resultsText = await poll(
          () => page.getByTestId("uff-smb-picker-results").innerText().catch(() => ""),
          (txt) => txt.includes("EGHU3972G94") && /1-Char OCR Match/i.test(txt),
          {timeoutMs: 15_000, intervalMs: 250, description: "1-Char OCR fuzzy match EGHU3972G94"},
        );
        const fuzzyVerified = resultsText.includes("EGHU3972G94");

        await page.getByTestId("uff-smb-picker-search-input").fill("dfb985c4-eb26-41ab-938b-ad2a1f5966d4");
        await page.getByTestId("uff-smb-picker-submit").click();
        const linkBtn = page.getByTestId("uff-smb-link-dfb985c4-eb26-41ab-938b-ad2a1f5966d4");
        await linkBtn.waitFor({timeout: 15_000});
        await linkBtn.click();
        await picker.waitFor({state: "hidden", timeout: 20_000});

        const uffNotes = `Cargo UFF SMB regression ${this.reporter.runId.slice(-10)}`;
        await page.getByRole("textbox", {name: "Vehicle ID", exact: true}).fill("SCFU8572724");
        await this.selectMui(page, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
        await this.selectMui(page, "Secondary Inspection", "NONE");
        await page.getByLabel("Notes").fill(uffNotes);
        await page.getByRole("button", {name: "Submit", exact: true}).click();
        const confirm = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
        await confirm.waitFor({timeout: 15_000});
        await confirm.getByRole("button", {name: /Confirm & Submit/i}).click();
        await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});

        await page.reload({waitUntil: "domcontentloaded"});
        const reloadedBody = await poll(
          () => page.locator("body").innerText(),
          (txt) => txt.includes(uffNotes) && txt.includes(".uffref.json"),
          {timeoutMs: 30_000, intervalMs: 500, description: "persisted .uffref.json adjudication pointer"},
        );
        const passed = fuzzyVerified && reloadedBody.includes(".uffref.json");
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "cargo-uff-smb-adjudication-failed");
        return {
          passed,
          observed: `fuzzyVerified=${fuzzyVerified}; persistedUffRef=${reloadedBody.includes(".uffref.json")}`,
          evidence,
        };
      });
    } else {
      await verifyAdaptiveRefreshAndQuietBanner(false);
    }
  } finally {
    if (!preservePreIndexedArchive) {
      await page.context().request.post(this.viewerUrl("/sensorhub/oscar/extensions/uff/action"), {
        headers: {...extHeaders, "Content-Type": "application/json"},
        data: {action: "reset"},
      }).then((r) => r.dispose()).catch(() => {});
    }
    if (this.originalRpmConfig) {
      await this.emulator.replaceConfig(
        this.config.testRpmId,
        this.emulator.quietConfig(this.originalRpmConfig),
      ).catch((err) => this.reporter.error("cargo-uff", "restore-quiet-config", err));
    }
  }

  const restorePayload = this.pendingCargoUffRestorePayload;
  try {
    if (preservePreIndexedArchive) {
      // 4. Verify pre-indexed multi-year Cargo UFF archive remains intact with zero Event Log latency degradation
      await this.check({
        scenario: "cargo-uff",
        category: "post-test-integrity",
        action: "verify pre-indexed multi-year Cargo UFF shards remain intact with fast Event Log load",
        target: "/sensorhub/oscar/extensions/uff/active",
        expected: `uff.enabled=true, indexedCount >= ${PRESERVE_PRE_INDEXED_CARGO_UFF_MIN_COUNT}, truncated=false, and Event Log first row <= ${EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS}ms`,
      }, async () => {
        const res = await page.context().request.get(
          this.viewerUrl("/sensorhub/oscar/extensions/uff/active"),
          {headers: {Accept: "application/json"}},
        );
        const body = res.ok() ? await res.json() : {};
        await res.dispose();
        const postDecision = shouldPreservePreIndexedCargoUff(body);

        const t0 = Date.now();
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.uiTimeoutMs});
        const postTestEventLogMs = Date.now() - t0;

        const passed = postDecision.preserve &&
          postDecision.truncated === false &&
          postTestEventLogMs <= EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS;
        return {
          passed,
          observed: `enabled=${String(postDecision.enabled)}; indexedCount=${postDecision.indexedCount}; truncated=${String(postDecision.truncated)}; postTestEventLogMs=${postTestEventLogMs}ms`,
        };
      });
    } else {
      // 4. Verify post-reset zero-latency & zero-clutter restoration
      await this.check({
        scenario: "cargo-uff",
        category: "post-reset-latency",
        action: "verify Cargo UFF resets cleanly to disabled with zero Event Log latency degradation",
        target: "/sensorhub/oscar/extensions/uff/active",
        expected: `uff.enabled=false and Event Log first row <= ${EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS}ms`,
      }, async () => {
        const res = await page.context().request.get(
          this.viewerUrl("/sensorhub/oscar/extensions/uff/active"),
          {headers: {Accept: "application/json"}},
        );
        const body = res.ok() ? (await res.json()) as {enabled?: boolean} : {};
        await res.dispose();

        const t0 = Date.now();
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.uiTimeoutMs});
        const postResetEventLogMs = Date.now() - t0;

        const passed = body.enabled === false && postResetEventLogMs <= EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS;
        return {
          passed,
          observed: `enabled=${String(body.enabled)}; postResetEventLogMs=${postResetEventLogMs}ms`,
        };
      });

      if (restorePayload) {
        this.pendingCargoUffRestorePayload = undefined;
        await this.check({
          scenario: "cargo-uff",
          category: "endurance-restore",
          action: "restore pre-existing Cargo UFF runtime configuration for normal endurance operations",
          target: "/sensorhub/oscar/extensions/uff/action",
          expected: "uff.enabled=true restored to pre-regression configuration",
        }, async () => {
          const restoreRes = await page.context().request.post(
            this.viewerUrl("/sensorhub/oscar/extensions/uff/action"),
            {
              headers: {...extHeaders, "Content-Type": "application/json"},
              data: restorePayload,
            },
          );
          const restoreCode = restoreRes.status();
          const restoreJson = restoreRes.ok()
            ? (await restoreRes.json()) as {uff?: {enabled?: boolean; indexedCount?: number}}
            : {};
          await restoreRes.dispose();

          const activeAfterRes = await page.context().request.get(
            this.viewerUrl("/sensorhub/oscar/extensions/uff/active"),
            {headers: {Accept: "application/json"}},
          );
          const activeAfter = activeAfterRes.ok() ? (await activeAfterRes.json()) as {enabled?: boolean} : {};
          await activeAfterRes.dispose();

          const passed = restoreCode === 200 && activeAfter.enabled === true;
          return {
            passed,
            observed: `HTTP ${restoreCode}; enabled=${String(activeAfter.enabled)}; indexedCount=${String(restoreJson.uff?.indexedCount ?? 0)}`,
          };
        });
      }
    }
  } finally {
    if (this.pendingCargoUffRestorePayload) {
      await this.restorePendingCargoUff();
    }
    await page.close().catch(() => {});
  }
}
