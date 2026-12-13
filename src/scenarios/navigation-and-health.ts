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
  filterDashboardSnapshotsByLanes,
  healthRowHasRpmConnectionState,
  forceConnectionObservationsOffline,
  forceSingleConnectionObservationOffline,
  guardDashboardHealthFixtureRoute,
  parseHealthObservationBatch,
  resolveExpectedDashboardConnections,
  selectDashboardFixtureLane,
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
  assessMapPopupLaneNavigation,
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
import {
  assessAirGapBrowserRequests,
  assessScopedLaneOnlineHealth,
  isMapBearingViewerRoute,
} from "../hardening-oracles.js";
import {
  assessNationalStatisticsRefreshLatency,
  isV440Release,
  V440_NATIONAL_STATS_MAX_REFRESH_MS,
} from "../scada-runtime-oracles.js";
import {execFileAsync, scopedViewIndicatorLocator, ProbeResult, CheckMetadata, ReportCase, ExportedAlarmArtifacts, GeneratedAlarmMedia, MAX_RETAINED_CATALOG_BYTES, parseBoundedJson, parseBoundedEventApiJson, directJournalInventoryValid, DashboardConnectionKind, DashboardConnectionState, DashboardFaultKind, DASHBOARD_FAULT_KINDS, DASHBOARD_FAULT_LABELS, REGRESSION_MEDIA_RETENTION, REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS, REGRESSION_ARCHIVE_RESOURCES, PARQUET_PRIMARY_OUTPUT_NAMES_3_11, PARQUET_PRIMARY_OUTPUT_NAMES_3_12, PARQUET_PRIMARY_OUTPUT_NAMES_4_0, LIVE_ONLY_OUTPUT_NAMES_4_0, PARQUET_PRIMARY_OUTPUT_NAMES, isReleaseAtLeast40, isRelease312, isReleaseAtLeast312, expectedParquetPrimaryOutputNames, expectedLiveOnlyOutputNames, parquetPrimaryOutputNamesMatchRelease, REGRESSION_ARCHIVE_POLICY, SHIPPING_STORAGE_POLICY, isVisible, CargoUffSmbFallbackConfig, buildCargoUffRestorePayload, CargoUffInitialIndexingValidationResult, validateCargoUffInitialIndexingContract} from "./helpers.js";
import type {ScenarioRunnerHost} from "./index.js";



export async function preflight(this: ScenarioRunnerHost): Promise<void> {
  await this.check({
    scenario: "preflight", category: "availability", action: "open OSCAR Viewer",
    target: this.config.oscarBaseUrl, expected: "authenticated Viewer responds without a server error",
  }, async () => {
    const page = await this.browser.oscarPage();
    try {
      const status = await this.goto(page, "/");
      const body = await page.locator("body").innerText();
      const sessionUsername = await this.browser.sessionUsername();
      const passed = status >= 200 && status < 400 &&
        sessionUsername === this.config.oscarUsername &&
        !/internal server error|sign in to continue/i.test(body);
      return {passed, observed: `HTTP ${status}; session user=${sessionUsername}; title=${await page.title()}`};
    } finally { await page.close(); }
  });

  await this.check({
    scenario: "preflight", category: "performance", action: "verify Viewer browser cache policy",
    target: "/_next/static and /sw.js",
    expected: "authenticated hashed assets are privately immutable, the service worker is revalidated, and anonymous asset errors are not cacheable",
  }, async () => {
    const page = await this.browser.oscarPage();
    try {
      await this.goto(page, "/");
      const scriptPath = await page.locator('script[src^="/_next/static/"]').first().getAttribute("src");
      if (!scriptPath) throw new Error("Viewer page did not expose a hashed static script");

      const request = page.context().request;
      const [assetResponse, serviceWorkerResponse, unauthenticatedAsset] = await Promise.all([
        request.get(this.viewerUrl(scriptPath)),
        request.get(this.viewerUrl("/sw.js")),
        this.browser.unauthenticatedOscarGet(scriptPath),
      ]);
      try {
        const assetCache = assetResponse.headers()["cache-control"] ?? "";
        const serviceWorkerCache = serviceWorkerResponse.headers()["cache-control"] ?? "";
        const assessment = assessViewerCachePolicy({
          authenticatedAsset: {status: assetResponse.status(), cacheControl: assetCache},
          serviceWorker: {status: serviceWorkerResponse.status(), cacheControl: serviceWorkerCache},
          unauthenticatedAsset,
        });
        return {
          passed: assessment.passed,
          observed: `asset HTTP ${assetResponse.status()} Cache-Control=${assetCache || "missing"}; ` +
            `sw.js HTTP ${serviceWorkerResponse.status()} Cache-Control=${serviceWorkerCache || "missing"}; ` +
            `anonymous asset HTTP ${unauthenticatedAsset.status} ` +
            `Cache-Control=${unauthenticatedAsset.cacheControl || "missing"}; ` +
            `protected=${assessment.unauthenticatedAssetProtected}; ` +
            `not cacheable=${assessment.unauthenticatedAssetNotCacheable}`,
        };
      } finally {
        await Promise.all([assetResponse.dispose(), serviceWorkerResponse.dispose()]);
      }
    } finally {
      await page.close();
    }
  });

  const configuredEmulatorRpmIds = (): Set<string> | null => {
    const lanes = this.config.laneConfigOracle?.lanes;
    if (!lanes || lanes.length === 0) return null;
    const ids = new Set<string>();
    for (const lane of lanes) {
      const m = /^lane-0*(\d+)$/i.exec(lane.uniqueId.trim());
      if (m?.[1]) ids.add(`rpm-${m[1]}`);
    }
    return ids.size > 0 ? ids : null;
  };

  await this.check({
    scenario: "preflight", category: "availability", action: "discover RPM emulator",
    target: this.config.rpmEmulatorUrl,
    expected: this.config.expectedOnlineLanes.length > 0
      ? `>= ${this.config.expectedOnlineLanes.length} active RPMs (EXPECTED_ONLINE_LANES) and ${this.config.testRpmId} running`
      : `${this.config.expectedLaneCount} RPMs and ${this.config.testRpmId} running`,
  }, async () => {
    const allRpms = await this.emulator.list();
    const configuredIds = configuredEmulatorRpmIds();
    const rpms = allRpms.length > this.config.expectedLaneCount && configuredIds
      ? allRpms.filter((rpm) => configuredIds.has(rpm.id))
      : allRpms;
    const reserved = rpms.find((rpm) => rpm.id === this.config.testRpmId);
    const countMatches = this.config.expectedOnlineLanes.length > 0
      ? (rpms.length === this.config.expectedLaneCount || rpms.length >= this.config.expectedOnlineLanes.length)
      : rpms.length === this.config.expectedLaneCount;
    return {
      passed: countMatches && reserved?.running === true,
      observed: `${rpms.length} RPMs (total emulator=${allRpms.length}; scopedOnline=${this.config.expectedOnlineLanes.length}); reserved lane running=${String(reserved?.running)}`,
    };
  });

  if (this.config.storageWorkflow !== "disabled" &&
      this.config.storageBackupWorkflow !== "disabled" &&
      this.config.storageBackupMode === "single" &&
      this.config.oscarSshTarget &&
      this.config.oscarReleaseDirectory &&
      this.config.storageTargetAcknowledgement) {
    await this.verifySingleModeBackupPreflight("preflight");
  }
}



export async function viewerNavigation(this: ScenarioRunnerHost): Promise<void> {
  const routes = [
    ["/", "Lane Status"],
    ["/event-log", "Events"],
    ["/health", "Status of Health"],
    ["/report", "Report Generator"],
    ["/alarm-transfer", "Alarm Transfer"],
    ["/map", "Map"],
    ["/national-view", "National"],
    ["/users", "Users, Passkeys & Access Control"],
    ["/usb-backups", "Continual & Occasional USB NVMe Backups"],
    ["/extensions", "Pluggable Runtime Extensions & Regional Packs"],
    ["/servers", "Nodes"],
  ] as const;
  const page = await this.browser.oscarPage();
  const nonMapAirGapUrls: string[] = [];
  const mapAirGapUrls: string[] = [];
  let airGapOnMapRoute = false;
  const onNavAirGapRequest = (req: Request) => {
    if (airGapOnMapRoute || isMapBearingViewerRoute(page.url())) {
      mapAirGapUrls.push(req.url());
    } else {
      nonMapAirGapUrls.push(req.url());
    }
  };
  page.on("request", onNavAirGapRequest);
  let offlinePmTilesDefault = false;
  try {
    try {
      const mapInfoRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/maps/active"),
        {headers: {Accept: "application/json"}},
      );
      if (mapInfoRes.status() === 200) {
        const info = (await mapInfoRes.json().catch(() => null)) as {active?: boolean; defaultBasemap?: boolean} | null;
        offlinePmTilesDefault = Boolean(info?.active && info?.defaultBasemap);
      }
      await mapInfoRes.dispose();
    } catch {
      offlinePmTilesDefault = false;
    }
    for (const [path, marker] of routes) {
      await this.check({
        scenario: "viewer-navigation", category: "viewer", action: `open ${path}`,
        target: path, expected: `HTTP success and visible ${marker} content`,
      }, async () => {
        airGapOnMapRoute = isMapBearingViewerRoute(path);
        try {
          const status = await this.goto(page, path);
          const markerLocator = path === "/"
            ? page.getByRole("heading", {name: marker, exact: true}).first()
              .or(page.getByTestId("collapsed-lane-exception-strip"))
              .first()
            : page.getByRole("heading", {name: marker, exact: true}).first();
          const markerVisible = await markerLocator.waitFor({timeout: this.config.uiTimeoutMs})
            .then(() => true).catch(() => false);
          const body = await page.locator("body").innerText();
          const passed = status >= 200 && status < 400 && markerVisible && !/application error|internal server error/i.test(body);
          const evidence = passed ? "" : await this.screenshotOnFailure(page, `viewer-${safeName(path)}-failed`);
          return {passed, observed: `HTTP ${status}; marker visible=${markerVisible}`, evidence};
        } finally {
          airGapOnMapRoute = false;
        }
      });
    }

    const requireCustomDashboards = isReleaseAtLeast312(this.config.storageExpectedRelease);
    const hasCustomDashboardsNav = (await page.getByTestId("nav-item-custom-dashboards").count()) > 0;
    if (requireCustomDashboards || hasCustomDashboardsNav) {
      await this.check({
        scenario: "viewer-navigation",
        category: "viewer",
        action: "open /dashboards and verify canonical navbar and zero layout residue",
        target: "/dashboards",
        expected: "HTTP 200 on /dashboards with custom-dashboards-page, starter gallery, intact 8 canonical navbar routes, zero uncaught page errors, and clean localStorage teardown",
      }, async () => {
        const canonicalNavTestIds = [
          "nav-item-dashboard",
          "nav-item-events",
          "nav-item-health",
          "nav-item-map",
          "nav-item-national",
          "nav-item-report",
          "nav-item-alarm-transfer",
          "nav-item-users",
        ] as const;
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const savedLocalStorage = await page.evaluate(() => {
          const entries: Array<[string, string]> = [];
          for (let idx = 0; idx < window.localStorage.length; idx++) {
            const key = window.localStorage.key(idx);
            if (key !== null) {
              entries.push([key, window.localStorage.getItem(key) ?? ""]);
            }
          }
          return entries;
        });

        try {
          const status = await this.goto(page, "/dashboards");
          const workspaceVisible = await page.getByTestId("custom-dashboards-page")
            .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
            .then(() => true, () => false);
          const switcherVisible = await page.getByTestId("custom-dashboards-switcher")
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true, () => false);
          const galleryVisible = await page.getByTestId("custom-dashboards-gallery")
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true, () => false);
          const addPageBtnVisible = await page.getByTestId("dashboards-new-page-button")
            .isVisible()
            .catch(() => false);

          const initialCustomNavCount = await page.locator('[data-testid^="nav-custom-page-"]').count();
          const missingCanonicalBefore: string[] = [];
          for (const navId of canonicalNavTestIds) {
            if ((await page.getByTestId(navId).count()) === 0) {
              missingCanonicalBefore.push(navId);
            }
          }

          let hostMounted = false;
          const blankTemplate = page.getByTestId("starter-template-blank");
          if (await blankTemplate.isVisible().catch(() => false)) {
            await blankTemplate.click();
            hostMounted = await page.getByTestId("custom-dashboard-host")
              .waitFor({state: "visible", timeout: 10_000})
              .then(() => true, () => false);
          }

          const missingCanonicalAfter: string[] = [];
          for (const navId of canonicalNavTestIds) {
            if ((await page.getByTestId(navId).count()) === 0) {
              missingCanonicalAfter.push(navId);
            }
          }
          const customDashboardsNavPresent = (await page.getByTestId("nav-item-custom-dashboards").count()) > 0;
          const body = await page.locator("body").innerText();
          const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
          const newPageErrors = afterPageErrors - beforePageErrors;
          const passed = status === 200 &&
            workspaceVisible &&
            switcherVisible &&
            galleryVisible &&
            addPageBtnVisible &&
            hostMounted &&
            initialCustomNavCount === 0 &&
            missingCanonicalBefore.length === 0 &&
            missingCanonicalAfter.length === 0 &&
            customDashboardsNavPresent &&
            newPageErrors === 0 &&
            !/application error|internal server error/i.test(body);
          const evidence = passed ? "" : await this.screenshotOnFailure(page, "viewer-custom-dashboards-failed");
          return {
            passed,
            observed: `HTTP ${status}; workspace=${workspaceVisible}; gallery=${galleryVisible}; hostMounted=${hostMounted}; ` +
              `initialCustomNav=${initialCustomNavCount}; missingCanonical=${missingCanonicalBefore.length + missingCanonicalAfter.length}; ` +
              `pageErrors=${newPageErrors}`,
            evidence,
          };
        } finally {
          await page.evaluate((entries) => {
            window.localStorage.clear();
            for (const [key, val] of entries) {
              window.localStorage.setItem(key, val);
            }
          }, savedLocalStorage).catch(() => undefined);
          await this.goto(page, "/").catch(() => undefined);
        }
      });
    }

    await this.check({
      scenario: "viewer-navigation",
      category: "viewer",
      action: "preserve SPA runtime state across Navbar links without MPA document reload or RSC .txt 404",
      target: "Navbar client-side navigation",
      expected: "clicking Navbar links transitions via Next.js index.txt RSC payloads with 0 document reloads, 0 .txt 404s, and intact window runtime state",
    }, async () => {
      await this.goto(page, "/");
      await page.getByTestId("nav-item-events").first().waitFor({timeout: this.config.uiTimeoutMs});
      const bootSentinel = await page.evaluate(() => {
        const token = `spa-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        (window as unknown as {__oscarSpaNavSentinel?: string}).__oscarSpaNavSentinel = token;
        return token;
      });

      let documentNavigations = 0;
      const rsc404Urls: string[] = [];
      const onReq = (req: Request) => {
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
          documentNavigations += 1;
        }
      };
      const onRes = (res: Response) => {
        if (res.status() === 404 && /\.txt(?:\?|$)/.test(res.url())) {
          rsc404Urls.push(res.url());
        }
      };
      page.on("request", onReq);
      page.on("response", onRes);
      try {
        const steps: Array<[string, string]> = [
          ["nav-item-events", "/event-log"],
          ["nav-item-national", "/national-view"],
          ["nav-item-servers", "/servers"],
          ["nav-item-dashboard", "/"],
        ];
        for (const [testId, expectedPath] of steps) {
          await this.clickSpaNavItem(page, testId, expectedPath);
        }
        const survivingSentinel = await page.evaluate(
          () => (window as unknown as {__oscarSpaNavSentinel?: string}).__oscarSpaNavSentinel ?? "",
        );
        const passed = survivingSentinel === bootSentinel && documentNavigations === 0 && rsc404Urls.length === 0;
        return {
          passed,
          observed: `sentinelIntact=${survivingSentinel === bootSentinel}; documentNavigations=${documentNavigations}; rsc404Count=${rsc404Urls.length}`,
        };
      } finally {
        page.off("request", onReq);
        page.off("response", onRes);
      }
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "performance",
      action: "verify Dashboard initial load, datastream/count SLOs, and single-click Next-page latency",
      target: "/ and /sensorhub/api/observations",
      expected: `Dashboard first alarm row <=${DASHBOARD_INITIAL_FIRST_ROW_MAX_MS}ms, single /datastreams collection <=${DASHBOARD_DATASTREAMS_COLLECTION_MAX_MS}ms, /observations/count <=${DASHBOARD_COUNT_QUERY_MAX_MS}ms, and Next-page click <=${DASHBOARD_NEXT_PAGE_MAX_MS}ms with 0 count round-trips`,
    }, async () => {
      const reqStarts = new Map<Request, number>();
      let datastreamsCollectionCalls = 0;
      let maxDatastreamsCollectionMs = 0;
      let maxCountQueryMs = 0;
      let obs5xxCount = 0;
      let trackingNextClick = false;
      let nextPageCountRequests = 0;

      const onReq = (req: Request) => {
        const url = req.url();
        if (url.includes("/sensorhub/api/")) {
          reqStarts.set(req, performance.now());
          if (trackingNextClick) {
            try {
              if (/\/sensorhub\/api\/observations\/count\/?$/.test(new URL(url).pathname)) {
                nextPageCountRequests += 1;
              }
            } catch {
              // ignore malformed URL
            }
          }
        }
      };
      const onDone = async (req: Request) => {
        const started = reqStarts.get(req);
        if (started === undefined) return;
        reqStarts.delete(req);
        const durMs = Math.round(performance.now() - started);
        const resp = await req.response().catch(() => null);
        const status = resp ? resp.status() : 0;
        const url = req.url();
        if (url.includes("/sensorhub/api/observations") && status >= 500) {
          obs5xxCount += 1;
        }
        try {
          const parsed = new URL(url);
          if (/\/sensorhub\/api\/datastreams\/?$/.test(parsed.pathname)) {
            datastreamsCollectionCalls += 1;
            if (durMs > maxDatastreamsCollectionMs) maxDatastreamsCollectionMs = durMs;
          } else if (/\/sensorhub\/api\/observations\/count\/?$/.test(parsed.pathname)) {
            if (durMs > maxCountQueryMs) maxCountQueryMs = durMs;
          }
        } catch {
          // ignore malformed URL
        }
      };

      page.on("request", onReq);
      page.on("requestfinished", onDone);
      page.on("requestfailed", onDone);
      try {
        const tNavStart = performance.now();
        await this.goto(page, "/");
        await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
        const firstRowVisible = await page.locator(".MuiDataGrid-row").first()
          .waitFor({state: "visible", timeout: DASHBOARD_INITIAL_FIRST_ROW_MAX_MS + 3_000})
          .then(() => true)
          .catch(() => false);
        const firstRowMs = firstRowVisible ? Math.round(performance.now() - tNavStart) : null;

        // Allow low-priority background count + disjoint bucket prewarm to settle over HTTP/2.
        await sleep(800);

        const paginationInfo = await page.evaluate(() => {
          const pag = document.querySelector(".MuiTablePagination-displayedRows")?.textContent?.trim() ?? "";
          const totalMatch = /of\s+([\d,]+)/i.exec(pag);
          const total = totalMatch?.[1] ? Number(totalMatch[1].replace(/,/g, "")) : 0;
          const firstId = document.querySelector(".MuiDataGrid-virtualScrollerRenderZone .MuiDataGrid-row")
            ?.getAttribute("data-id") ?? "";
          return {pag, total, firstId};
        });
        const hasAlarms = paginationInfo.total > 0 || firstRowVisible;
        const nextBtn = page.locator('button[aria-label="Go to next page"]').first();
        const nextPageAvailable = paginationInfo.total > 15 && await nextBtn.isEnabled().catch(() => false);

        let nextPageRenderMs: number | null = null;
        let page2DistinctFromPage1 = false;
        if (nextPageAvailable) {
          trackingNextClick = true;
          nextPageCountRequests = 0;
          const tClick = performance.now();
          await nextBtn.click();
          const transitioned = await page.waitForFunction(
            (prevFirstId: string) => {
              const busy = document.querySelector(".MuiDataGrid-overlayWrapper .MuiCircularProgress-root");
              const rows = document.querySelectorAll(".MuiDataGrid-virtualScrollerRenderZone .MuiDataGrid-row");
              const pag = document.querySelector(".MuiTablePagination-displayedRows")?.textContent?.trim() ?? "";
              const curFirstId = rows[0]?.getAttribute("data-id") ?? "";
              return !busy && rows.length > 0 && Boolean(curFirstId) && curFirstId !== prevFirstId && /^16/.test(pag);
            },
            paginationInfo.firstId,
            {timeout: DASHBOARD_NEXT_PAGE_MAX_MS + 4_000},
          ).then(() => true).catch(() => false);
          trackingNextClick = false;
          if (transitioned) {
            nextPageRenderMs = Math.round(performance.now() - tClick);
            page2DistinctFromPage1 = true;
          }
        }

        const assessment = assessDashboardLoadAndNextPageLatency({
          hasAlarms,
          firstRowMs,
          datastreamsCollectionCalls,
          maxDatastreamsCollectionMs,
          maxCountQueryMs,
          nextPageAvailable,
          nextPageRenderMs,
          nextPageCountRequests,
          page2DistinctFromPage1,
          obs5xxCount,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "dashboard-latency-slo-failed");
        return {
          passed: assessment.passed,
          observed: `firstRowMs=${firstRowMs ?? "timeout"} (max=${DASHBOARD_INITIAL_FIRST_ROW_MAX_MS}); ` +
            `datastreamsCalls=${datastreamsCollectionCalls} (maxMs=${maxDatastreamsCollectionMs}); ` +
            `maxCountMs=${maxCountQueryMs}; nextAvailable=${nextPageAvailable}; ` +
            `nextRenderMs=${nextPageRenderMs ?? "n/a"} (max=${DASHBOARD_NEXT_PAGE_MAX_MS}, countCalls=${nextPageCountRequests}); ` +
            `obs5xx=${obs5xxCount}`,
          evidence,
        };
      } finally {
        page.off("request", onReq);
        page.off("requestfinished", onDone);
        page.off("requestfailed", onDone);
      }
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "performance",
      action: "verify /event-log load latency, collapsed-by-default UpSet disclosure, and on-demand full-filter-set UpSet summary",
      target: "/event-log",
      expected: `/event-log first row <=${EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS}ms with UpSet collapsed and 0 upfront UpSet batch queries, then clicking summary renders full-filter-set UpSet plot <=${EVENT_LOG_UPSET_EXPAND_MAX_MS}ms`,
    }, async () => {
      let upSetBatchRequestsOnLoad = 0;
      let onLoadPhase = true;
      const onReq = (req: Request) => {
        if (!onLoadPhase) return;
        const url = req.url();
        if (!url.includes("/sensorhub/api/observations") || url.includes("/observations/count")) return;
        try {
          const parsed = new URL(url);
          const lim = Number(parsed.searchParams.get("limit") ?? "0");
          const filterParam = decodeURIComponent(parsed.searchParams.get("filter") ?? "");
          if (lim > 50 && filterParam.includes("gammaAlarm=true OR neutronAlarm=true")) {
            upSetBatchRequestsOnLoad += 1;
          }
        } catch {
          // ignore malformed URL
        }
      };

      page.on("request", onReq);
      try {
        const tStart = performance.now();
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
        const firstRowVisible = await page.locator(".MuiDataGrid-row").first()
          .waitFor({state: "visible", timeout: EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS + 3_000})
          .then(() => true)
          .catch(() => false);
        const firstRowMs = firstRowVisible ? Math.round(performance.now() - tStart) : null;
        await sleep(400);
        onLoadPhase = false;

        const initialDom = await page.evaluate(() => {
          const sec = document.querySelector('[data-testid="event-log-upset-section"]');
          const plot = document.querySelector('[data-testid="event-log-upset-plot"]');
          const pag = document.querySelector(".MuiTablePagination-displayedRows")?.textContent?.trim() ?? "";
          const totalMatch = /of\s+([\d,]+)/i.exec(pag);
          const totalRows = totalMatch?.[1] ? Number(totalMatch[1].replace(/,/g, "")) : 0;
          return {
            sectionPresentOnLoad: Boolean(sec),
            collapsedByDefault: sec ? !sec.hasAttribute("open") : false,
            plotMountedOnLoad: Boolean(plot),
            totalRows,
          };
        });

        const tExpand = performance.now();
        await page.getByTestId("event-log-upset-summary").click();
        const outcome = await Promise.race([
          page.getByTestId("event-log-upset-plot")
            .waitFor({state: "visible", timeout: EVENT_LOG_UPSET_EXPAND_MAX_MS + 4_000})
            .then(() => "plot" as const),
          page.getByTestId("event-log-upset-empty")
            .waitFor({state: "visible", timeout: EVENT_LOG_UPSET_EXPAND_MAX_MS + 4_000})
            .then(() => "empty" as const),
        ]).catch(() => "timeout" as const);
        const expandRenderMs = outcome === "timeout" ? null : Math.round(performance.now() - tExpand);

        const expandedDom = await page.evaluate(() => {
          const plot = document.querySelector('[data-testid="event-log-upset-plot"]');
          const caption = document.querySelector('[data-testid="upset-accessible-table-details"] table caption')
            ?.textContent ?? "";
          const cappedText = document.querySelector('[data-testid="event-log-upset-section"]')
            ?.textContent ?? "";
          // Extract occupancy count from accessible table caption (e.g. "... across 1,000 alarming occupancies")
          const nums = (caption.match(/[\d,]+/g) ?? [])
            .map((token) => Number(token.replace(/,/g, "")))
            .filter((n) => Number.isFinite(n));
          const summarizedOccupancies = nums.length > 0 ? Math.max(...nums) : 0;
          const cappedOfMatch = /of\s+([\d,]+)\s+(?:matching\s+)?alarming/i.exec(cappedText);
          const reportedTotalAlarms = cappedOfMatch?.[1]
            ? Number(cappedOfMatch[1].replace(/,/g, ""))
            : summarizedOccupancies;
          return {
            plotVisibleAfterExpand: Boolean(plot),
            summarizedOccupancies,
            reportedTotalAlarms,
          };
        });

        const totalAlarmCount = outcome === "empty" ? 0 : Math.max(expandedDom.reportedTotalAlarms, expandedDom.summarizedOccupancies, outcome === "timeout" ? 1 : 0);
        const assessment = assessEventLogOnDemandUpSet({
          hasEvents: initialDom.totalRows > 0 || firstRowVisible,
          firstRowMs,
          sectionPresentOnLoad: initialDom.sectionPresentOnLoad,
          collapsedByDefault: initialDom.collapsedByDefault,
          plotMountedOnLoad: initialDom.plotMountedOnLoad,
          upSetBatchRequestsOnLoad,
          totalAlarmCount,
          expandRenderMs,
          plotVisibleAfterExpand: expandedDom.plotVisibleAfterExpand,
          summarizedOccupancies: expandedDom.summarizedOccupancies,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "event-log-upset-latency-slo-failed");
        return {
          passed: assessment.passed,
          observed: `firstRowMs=${firstRowMs ?? "timeout"} (max=${EVENT_LOG_INITIAL_FIRST_ROW_MAX_MS}); ` +
            `collapsedOnLoad=${initialDom.collapsedByDefault}; plotOnLoad=${initialDom.plotMountedOnLoad}; ` +
            `upSetBatchOnLoad=${upSetBatchRequestsOnLoad}; expandOutcome=${outcome}; ` +
            `expandMs=${expandRenderMs ?? "timeout"} (max=${EVENT_LOG_UPSET_EXPAND_MAX_MS}); ` +
            `summarizedOccupancies=${expandedDom.summarizedOccupancies} (totalAlarms=${totalAlarmCount})`,
          evidence,
        };
      } finally {
        page.off("request", onReq);
      }
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "viewer",
      action: "verify UpSet populated-first main Category Filter buttons, interactive category filtering, and Clear Filter",
      target: "/event-log",
      expected: "UpSet Category Filter buttons list populated categories (count > 0) ahead of disabled zero-count (0) categories, and clicking a populated category filters Event Log rows with aria-pressed='true' and resets via Clear Filter",
    }, async () => {
      const plotVisible = await page.getByTestId("event-log-upset-plot").isVisible().catch(() => false);
      if (!plotVisible) {
        return {
          passed: true,
          observed: "skipped UpSet category filter check (no alarming occupancies in window)",
          evidence: "",
        };
      }
      const catGroup = page.getByTestId("upset-category-filter-group").first();
      await catGroup.waitFor({state: "visible", timeout: 10_000});

      const buttonMeta = await catGroup.evaluate((groupEl) => {
        const btns = Array.from(groupEl.querySelectorAll<HTMLButtonElement>("button"));
        return btns.map((b) => {
          const text = (b.textContent ?? "").trim();
          const m = /\(([\d,]+)\)\s*$/.exec(text);
          const count = m?.[1] ? Number(m[1].replace(/,/g, "")) : 0;
          return {
            text,
            count,
            disabled: b.disabled,
            ariaPressed: b.getAttribute("aria-pressed"),
          };
        });
      });

      let seenZero = false;
      let populatedFirst = buttonMeta.length === 7;
      let disabledMatchesZero = buttonMeta.length === 7;
      for (const bm of buttonMeta) {
        if (bm.count === 0) {
          seenZero = true;
          if (!bm.disabled) disabledMatchesZero = false;
        } else {
          if (seenZero) populatedFirst = false;
          if (bm.disabled) disabledMatchesZero = false;
        }
      }

      const firstEnabledBtn = catGroup.locator("button:not([disabled])").first();
      let toggleVerified = true;
      if ((await firstEnabledBtn.count()) > 0) {
        await firstEnabledBtn.click();
        const pressedTrue = await poll(
          async () => (await firstEnabledBtn.getAttribute("aria-pressed")) === "true",
          Boolean,
          {timeoutMs: 5_000, intervalMs: 100, description: "UpSet category button aria-pressed=true"},
        ).then(() => true, () => false);
        const clearBtn = page.getByTestId("upset-clear-filter-chip").first();
        const clearVisible = await clearBtn.waitFor({state: "visible", timeout: 5_000}).then(() => true, () => false);
        if (clearVisible) {
          await clearBtn.click();
        }
        const resetFalse = await poll(
          async () => (await firstEnabledBtn.getAttribute("aria-pressed")) === "false",
          Boolean,
          {timeoutMs: 5_000, intervalMs: 100, description: "UpSet category button aria-pressed=false after Clear Filter"},
        ).then(() => true, () => false);
        toggleVerified = pressedTrue && clearVisible && resetFalse;
      }

      const passed = populatedFirst && disabledMatchesZero && toggleVerified;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "upset-category-filters-failed");
      return {
        passed,
        observed: `buttons=${buttonMeta.map((b) => `${b.text}[disabled=${b.disabled}]`).join(", ")}; ` +
          `populatedFirst=${populatedFirst}; disabledMatchesZero=${disabledMatchesZero}; toggleVerified=${toggleVerified}`,
        evidence,
      };
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "performance",
      action: "save Events query bookmark, drill into Event Details, and return to cached filtered query with zero observation round-trips",
      target: "/event-log and /event-details",
      expected: "active query saves to Saved Queries bookmark bar, Event Details exposes Back to Filtered Events and All Events links, and returning to the warm filtered query renders rows in <=2500ms with 0 /observations and 0 /observations/count requests",
    }, async () => {
      const hasAnyRow = (await page.locator(".MuiDataGrid-row").count()) > 0;
      if (!hasAnyRow) {
        return {
          passed: true,
          observed: "skipped drill-down return check (0 rows in deployment)",
          evidence: "",
        };
      }
      // Collapse UpSet if open, then apply a quick Lane ID filter on the first visible lane so activeEncodedQuery is populated
      const summaryToggle = page.getByTestId("event-log-upset-summary");
      const secOpen = await page.getByTestId("event-log-upset-section")
        .evaluate((el) => el.hasAttribute("open"))
        .catch(() => false);
      if (secOpen) {
        await summaryToggle.click();
      }

      const firstLaneText = (
        await page.locator('.MuiDataGrid-row [data-field="laneId"] .alarm-cell-primary').first().innerText()
      ).trim();
      await page.getByRole("button", {name: /advanced filters/i}).first().click();
      const fDialog = page.getByRole("dialog", {name: /advanced filters/i});
      await fDialog.waitFor({timeout: this.config.uiTimeoutMs});
      await fDialog.getByRole("button", {name: /add condition/i}).click();
      const boxes = fDialog.getByRole("combobox");
      await boxes.nth(1).click();
      await page.getByRole("option", {name: "Lane ID", exact: true}).click();
      await boxes.nth(3).click();
      await page.getByRole("option", {name: firstLaneText, exact: true}).click();
      await fDialog.getByRole("button", {name: /apply filters/i}).click();
      await fDialog.waitFor({state: "hidden", timeout: 10_000});

      await poll(
        async () => {
          const cells = await page.locator('.MuiDataGrid-row [data-field="laneId"] .alarm-cell-primary').allInnerTexts();
          return cells.length > 0 && cells.every((c) => c.trim() === firstLaneText);
        },
        Boolean,
        {timeoutMs: 15_000, intervalMs: 200, description: `filtered /event-log to ${firstLaneText}`},
      );

      const bookmarkName = "Smoke Query Bookmark";
      await page.getByTestId("saved-queries-btn").click();
      await page.getByTestId("saved-query-name-input").fill(bookmarkName);
      await page.getByTestId("confirm-save-event-query-btn").click();
      const bookmarkVisible = await page.getByTestId("saved-query-bookmark-btn")
        .filter({hasText: bookmarkName})
        .first()
        .waitFor({state: "visible", timeout: 5_000})
        .then(() => true, () => false);
      await page.getByTestId("saved-queries-popover").getByRole("button", {name: /cancel/i}).click();
      await page.getByTestId("saved-queries-popover").waitFor({state: "hidden", timeout: 5_000});

      // Double-click the first filtered row to navigate via SPA to /event-details?eventId=...&fromFiltered=1
      await page.locator(".MuiDataGrid-row").first().dblclick();
      const backFilteredBtn = page.getByTestId("back-to-filtered-events-btn");
      const allEventsBtn = page.getByTestId("open-unfiltered-events-btn");
      const detailLinksReady = await Promise.all([
        backFilteredBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}),
        allEventsBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs}),
      ]).then(() => true, () => false);

      let returnObsRequests = 0;
      let returnCountRequests = 0;
      const onReturnReq = (req: import("playwright").Request) => {
        const url = req.url();
        if (!url.includes("/sensorhub/api/observations")) return;
        if (url.includes("/observations/count")) {
          returnCountRequests += 1;
        } else {
          returnObsRequests += 1;
        }
      };

      page.on("request", onReturnReq);
      const returnStartedAt = Date.now();
      let returnRenderMs: number | null = null;
      let restoredLaneMatch = false;
      try {
        await backFilteredBtn.click();
        await page.locator(".MuiDataGrid-row").first().waitFor({state: "visible", timeout: 5_000});
        restoredLaneMatch = await poll(
          async () => {
            const cells = await page.locator('.MuiDataGrid-row [data-field="laneId"] .alarm-cell-primary').allInnerTexts();
            return cells.length > 0 && cells.every((c) => c.trim() === firstLaneText);
          },
          Boolean,
          {timeoutMs: 2_500, intervalMs: 40, description: `cached filtered return to ${firstLaneText}`},
        ).catch(() => false);
        returnRenderMs = Date.now() - returnStartedAt;
      } finally {
        page.off("request", onReturnReq);
      }

      // Clean up bookmark so localStorage stays clean
      await page.getByTestId("saved-queries-btn").click();
      const delBtn = page.getByRole("button", {name: `Delete saved query ${bookmarkName}`}).first();
      if (await delBtn.isVisible().catch(() => false)) {
        await delBtn.click();
      }
      await page.getByTestId("saved-queries-popover").getByRole("button", {name: /cancel/i}).click();

      const passed = bookmarkVisible &&
        detailLinksReady &&
        restoredLaneMatch &&
        returnRenderMs !== null &&
        returnRenderMs <= 2_500 &&
        returnObsRequests === 0 &&
        returnCountRequests === 0;
      return {
        passed,
        observed: `lane=${firstLaneText}; bookmarkVisible=${bookmarkVisible}; detailLinksReady=${detailLinksReady}; ` +
          `restoredLaneMatch=${restoredLaneMatch}; returnRenderMs=${returnRenderMs ?? "timeout"} (max=2500); ` +
          `returnObsRequests=${returnObsRequests}; returnCountRequests=${returnCountRequests}`,
        evidence: passed ? "" : await this.screenshotOnFailure(page, "saved-query-cached-return-failed"),
      };
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "performance",
      action: "verify /event-log 10x rapid Previous (<) backward pagination in Priority and Newest-first sorts plus O(1) multi-Parquet deep-offset latency invariance",
      target: "/event-log and /sensorhub/api/observations",
      expected: `10x Previous (<) settles <=${EVENT_LOG_BACKWARD_10X_MAX_MS}ms via settled debounce (<=${EVENT_LOG_BACKWARD_10X_MAX_PAGE_QUERIES} offset page queries) in both Priority and Newest-first sorts, 0 unbounded startTime/endTime lookups, <=${EVENT_LOG_MAX_DUPLICATE_OFFSET_REQUESTS} duplicate offset fetches, and scoped + unscoped deep-offset ConSys pages <=${EVENT_LOG_DEEP_OFFSET_MAX_MS}ms`,
    }, async () => {
      let obs5xxCount = 0;
      let unboundedStartEndLookups = 0;
      let totalPaginatedOffsetRequests = 0;
      const offsetCounts = new Map<string, number>();
      const capturedOccupancyStreams = new Set<string>();

      const onReq = (req: Request) => {
        const url = req.url();
        if (!url.includes("/sensorhub/api/observations") || url.includes("/observations/count")) return;
        try {
          const parsed = new URL(url);
          const ds = parsed.searchParams.get("dataStream") ?? "";
          if (ds.includes(",")) {
            for (const id of ds.split(",")) {
              if (id.trim()) capturedOccupancyStreams.add(id.trim());
            }
          }
          const filterVal = decodeURIComponent(parsed.searchParams.get("filter") ?? "");
          if (filterVal.includes("startTime=") && !parsed.searchParams.has("phenomenonTime")) {
            unboundedStartEndLookups += 1;
          }
          const offsetVal = parsed.searchParams.get("offset");
          if (offsetVal && Number(offsetVal) > 0) {
            totalPaginatedOffsetRequests += 1;
            const key = `${filterVal}|offset=${offsetVal}|limit=${parsed.searchParams.get("limit") ?? ""}`;
            offsetCounts.set(key, (offsetCounts.get(key) ?? 0) + 1);
          }
        } catch {
          // ignore malformed URL
        }
      };
      const onRes = (res: Response) => {
        if (res.url().includes("/sensorhub/api/observations") && res.status() >= 500) {
          obs5xxCount += 1;
        }
      };

      page.on("request", onReq);
      page.on("response", onRes);
      try {
        await this.goto(page, "/event-log");
        await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
        await page.locator(".MuiDataGrid-row").first().waitFor({state: "visible", timeout: 10_000}).catch(() => {});

        const readPaginationMeta = () => page.evaluate(() => {
          const pag = document.querySelector(".MuiTablePagination-displayedRows")?.textContent?.trim() ?? "";
          const totalMatch = /of\s+([\d,]+)/i.exec(pag);
          const totalRows = totalMatch?.[1] ? Number(totalMatch[1].replace(/,/g, "")) : 0;
          const r0 = document.querySelector(".MuiDataGrid-row");
          const firstSig = r0
            ? `${r0.getAttribute("data-id") ?? ""}|${(r0.textContent ?? "").slice(0, 80)}`
            : "";
          const busy = Boolean(
            document.querySelector(".MuiDataGrid-main .MuiCircularProgress-root") ||
            document.querySelector(".MuiDataGrid-main .MuiLinearProgress-root"),
          );
          return {pag, totalRows, firstSig, rowCount: document.querySelectorAll(".MuiDataGrid-row").length, busy};
        });

        const waitSettledAtPage = async (pageIdx: number, prevSig: string): Promise<string | null> => {
          const expectedStart = pageIdx * 15 + 1;
          let latestSig: string | null = null;
          const settled = await poll(
            async () => {
              const m = await readPaginationMeta();
              const startsOk = m.pag.startsWith(`${expectedStart}–`) || m.pag.startsWith(`${expectedStart}-`);
              if (!startsOk || m.busy || m.rowCount === 0 || !m.firstSig || m.firstSig === prevSig) {
                return false;
              }
              latestSig = m.firstSig;
              return true;
            },
            Boolean,
            {timeoutMs: 15_000, intervalMs: 40, description: `/event-log page ${pageIdx} settled`},
          ).then(() => true, () => false);
          return settled ? latestSig : null;
        };

        const initialMeta = await readPaginationMeta();
        const totalRows = initialMeta.totalRows;
        const maxPageIndex = totalRows > 15 ? Math.floor((totalRows - 1) / 15) : 0;
        const forwardPages = maxPageIndex >= 2
          ? Math.min(11, maxPageIndex)
          : maxPageIndex;

        const runSortModeBackwardCheck = async (): Promise<EventLogBackwardSortModeObservation> => {
          if (forwardPages === 0) {
            return {
              pagesStepped: 0,
              backwardBurstMs: 0,
              visitedBackwardServerRowQueries: 0,
              settledBackAtPageZero: true,
            };
          }
          const nextBtn = page.locator('button[aria-label="Go to next page"], button[title="Go to next page"]').first();
          const prevBtn = page.locator('button[aria-label="Go to previous page"], button[title="Go to previous page"]').first();
          let prevSig = (await readPaginationMeta()).firstSig;
          for (let p = 1; p <= forwardPages; p++) {
            await nextBtn.click();
            const nextSig = await waitSettledAtPage(p, prevSig);
            if (!nextSig) {
              return {
                pagesStepped: forwardPages,
                backwardBurstMs: null,
                visitedBackwardServerRowQueries: 0,
                settledBackAtPageZero: false,
              };
            }
            prevSig = nextSig;
          }
          // Wait briefly for any trailing forward prefetch request registration to settle before counting visited backward requests
          await sleep(200);
          if (forwardPages >= 2) {
            // Click Previous (<) up to 10 times in a row (e.g. Page 11 -> Page 1),
            // verifying settled 120ms debounce collapses intermediate clicks without serialized multi-page stalls.
            const historicalClicks = forwardPages - 1;
            const beforeBackRowReqs = totalPaginatedOffsetRequests;
            const tBack = performance.now();
            for (let k = 0; k < historicalClicks; k++) {
              await prevBtn.click({delay: 30});
            }
            const backOneSig = await waitSettledAtPage(1, prevSig);
            const backwardBurstMs = backOneSig ? Math.round(performance.now() - tBack) : null;
            const visitedBackwardServerRowQueries = totalPaginatedOffsetRequests - beforeBackRowReqs;
            if (!backOneSig) {
              return {
                pagesStepped: historicalClicks,
                backwardBurstMs: null,
                visitedBackwardServerRowQueries,
                settledBackAtPageZero: false,
              };
            }
            // Step back from Page 1 -> Page 0 (which intentionally refreshes live Page 0)
            await prevBtn.click();
            const backZeroSig = await waitSettledAtPage(0, backOneSig);
            return {
              pagesStepped: historicalClicks,
              backwardBurstMs,
              visitedBackwardServerRowQueries,
              settledBackAtPageZero: backZeroSig !== null,
            };
          }
          const tBack = performance.now();
          await prevBtn.click();
          const backZeroSig = await waitSettledAtPage(0, prevSig);
          return {
            pagesStepped: 1,
            backwardBurstMs: backZeroSig ? Math.round(performance.now() - tBack) : null,
            visitedBackwardServerRowQueries: 0,
            settledBackAtPageZero: backZeroSig !== null,
          };
        };

        const prioritySort = await runSortModeBackwardCheck();

        // Toggle "Newest first" chronological mode and repeat the 10x Previous (<) check
        const newestBtn = page.getByTestId("toolbar-sort-time-only").first();
        await newestBtn.waitFor({state: "visible", timeout: 10_000});
        await newestBtn.click();
        await poll(
          async () => (await newestBtn.getAttribute("aria-pressed")) === "true",
          Boolean,
          {timeoutMs: 5_000, intervalMs: 50, description: "Newest first sort active"},
        );
        if (totalRows > 0) {
          await waitSettledAtPage(0, "__NEWEST_INIT__");
        }
        offsetCounts.clear();
        const newestFirstSort = await runSortModeBackwardCheck();

        // Probe ConSys deep-offset O(1) latency invariance directly across available history depth
        const deepOffsetProbes: EventLogDeepOffsetProbeObservation[] = [];
        if (capturedOccupancyStreams.size > 0 && totalRows > 60) {
          const dsCsv = [...capturedOccupancyStreams].join(",");
          const cutoffIso = new Date().toISOString();
          const candidateOffsets = [405, 150_000, 1_500_000]
            .filter((off) => off + 15 <= totalRows);
          if (candidateOffsets.length === 0) {
            candidateOffsets.push(Math.max(15, Math.floor((totalRows - 15) / 15) * 15));
          }
          for (const probeOffset of candidateOffsets) {
            const params = new URLSearchParams({
              dataStream: dsCsv,
              resultTime: `../${cutoffIso}`,
              filter: probeOffset >= 5_000 ? "gammaAlarm=false AND neutronAlarm=false" : "",
              order: "desc",
              offset: String(probeOffset),
              limit: "15",
            });
            if (!params.get("filter")) params.delete("filter");
            const tProbe = performance.now();
            const res = await page.context().request.get(
              this.viewerUrl(`/sensorhub/api/observations?${params}`),
              {headers: {Accept: "application/om+json"}},
            );
            const durationMs = Math.round(performance.now() - tProbe);
            let itemCount = 0;
            try {
              if (res.ok()) {
                const payload = await res.json() as {items?: unknown[]};
                itemCount = Array.isArray(payload.items) ? payload.items.length : 0;
              }
            } finally {
              await res.dispose();
            }
            if (itemCount > 0 || probeOffset < 5_000) {
              deepOffsetProbes.push({
                offset: probeOffset,
                status: res.status(),
                itemCount,
                durationMs,
              });
            }
          }
          // Also verify unscoped /observations?offset=... pushes offset past default empty InMemoryObsStore (systemStateDb)
          if (totalRows >= 60) {
            const recentStartIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
            const unscopedParams = new URLSearchParams({
              phenomenonTime: `${recentStartIso}/${cutoffIso}`,
              resultTime: `../${cutoffIso}`,
              order: "desc",
              offset: "300",
              limit: "15",
            });
            const tUnscoped = performance.now();
            const resUnscoped = await page.context().request.get(
              this.viewerUrl(`/sensorhub/api/observations?${unscopedParams}`),
              {headers: {Accept: "application/om+json"}},
            );
            const unscopedMs = Math.round(performance.now() - tUnscoped);
            let unscopedItems = 0;
            try {
              if (resUnscoped.ok()) {
                const payload = await resUnscoped.json() as {items?: unknown[]};
                unscopedItems = Array.isArray(payload.items) ? payload.items.length : 0;
              }
            } finally {
              await resUnscoped.dispose();
            }
            deepOffsetProbes.push({
              offset: 300,
              status: resUnscoped.status(),
              itemCount: unscopedItems,
              durationMs: unscopedMs,
            });
          }
        }

        const errorBannerShown = (await page.locator('text="Events could not be loaded"').count()) > 0;
        const noResultsShown = (await page.locator('text="No results found"').count()) > 0;
        const maxDuplicateOffsetRequests = offsetCounts.size > 0
          ? Math.max(...offsetCounts.values())
          : 0;

        const assessment = assessEventLogBackwardPaginationAndScaling({
          totalRows,
          prioritySort,
          newestFirstSort,
          deepOffsetProbes,
          obs5xxCount,
          unboundedStartEndLookups,
          maxDuplicateOffsetRequests,
          errorBannerShown,
          noResultsShown,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "event-log-backward-pagination-failed");
        return {
          passed: assessment.passed,
          observed: `totalRows=${totalRows}; priority10xBackMs=${prioritySort.backwardBurstMs ?? "timeout"} (srvReqs=${prioritySort.visitedBackwardServerRowQueries}); ` +
            `newest10xBackMs=${newestFirstSort.backwardBurstMs ?? "timeout"} (srvReqs=${newestFirstSort.visitedBackwardServerRowQueries}); ` +
            `deepProbes=[${deepOffsetProbes.map((p) => `off=${p.offset}:${p.status}:${p.itemCount}rows:${p.durationMs}ms`).join(", ")}]; ` +
            `obs5xx=${obs5xxCount}; unboundedLookups=${unboundedStartEndLookups}; maxDupOffsetReqs=${maxDuplicateOffsetRequests}`,
          evidence,
        };
      } finally {
        page.off("request", onReq);
        page.off("response", onRes);
      }
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "viewer",
      action: "customize and reset Dashboard widgets",
      target: "/",
      expected: "toggling Lane Status, Events, and Map Preview updates DOM visibility and localStorage, shows the reset state when all are hidden, and restores default widget visibility on Reset (expanded on pre-4.1.0, collapsed exception strip on 4.1.0+)",
    }, async () => {
      await this.goto(page, "/");
      await page.evaluate(() => {
        window.localStorage.removeItem("oscar.dashboardWidgets.v1");
        window.localStorage.removeItem("oscar.dashboardWidgetVisibility");
      });
      await page.reload({waitUntil: "domcontentloaded"});
      const bar = page.getByTestId("dashboard-widget-customization-bar");
      await bar.waitFor({timeout: this.config.uiTimeoutMs});
      const laneWidget = page.getByTestId("dashboard-widget-laneStatus");
      const collapsedStrip = page.getByTestId("collapsed-lane-exception-strip");
      const expandBtn = page.getByTestId("collapsed-lane-expand-btn");
      const eventWidget = page.getByTestId("dashboard-widget-eventTable");
      const quickViewWidget = page.getByTestId("dashboard-widget-quickView");

      const initialMode = await poll(
        async () => {
          if (await collapsedStrip.isVisible().catch(() => false)) return "collapsed" as const;
          if ((await laneWidget.count()) === 1) return "expanded" as const;
          return "loading" as const;
        },
        (mode) => mode !== "loading",
        {timeoutMs: this.config.uiTimeoutMs, intervalMs: 150, description: "initial Dashboard Lane Status state"},
      );
      const defaultLaneStatusCollapsed = initialMode === "collapsed";
      const collapsedStripVisibleInitially = defaultLaneStatusCollapsed &&
        await collapsedStrip.isVisible().catch(() => false);
      const initialAllVisible = !defaultLaneStatusCollapsed &&
        (await laneWidget.count()) === 1 &&
        (await eventWidget.count()) === 1 &&
        (await quickViewWidget.count()) === 1;

      let expandedAfterClick = !defaultLaneStatusCollapsed;
      if (defaultLaneStatusCollapsed) {
        await expandBtn.click();
        await poll(
          async () => (await laneWidget.count()) === 1 ||
            (await page.locator('[data-testid^="lane-health-card-"]').count()) > 0,
          Boolean,
          {timeoutMs: this.config.uiTimeoutMs, intervalMs: 150, description: "Lane Status to expand from collapsed exception strip"},
        );
        expandedAfterClick = (await laneWidget.count()) === 1 ||
          (await page.locator('[data-testid^="lane-health-card-"]').count()) > 0;
      }

      await page.getByTestId("dashboard-widget-toggle-laneStatus").click();
      await poll(
        async () => (await page.locator('[data-testid^="lane-health-card-"]').count()) === 0 &&
          ((await laneWidget.count()) === 0 || (await collapsedStrip.isVisible().catch(() => false))),
        Boolean,
        {
          timeoutMs: 5_000,
          intervalMs: 100,
          description: "Lane Status widget to hide/collapse after toggle",
        },
      );
      const laneStatusHiddenInDom = (await page.locator('[data-testid^="lane-health-card-"]').count()) === 0 &&
        ((await laneWidget.count()) === 0 || (await collapsedStrip.isVisible().catch(() => false)));
      const storedWhenLaneStatusHidden = await page.evaluate(() => {
        const raw = window.localStorage.getItem("oscar.dashboardWidgets.v1") ??
          window.localStorage.getItem("oscar.dashboardWidgetVisibility");
        return raw ? JSON.parse(raw) as {laneStatus?: boolean; eventTable?: boolean; quickView?: boolean} : null;
      });

      await page.getByTestId("dashboard-widget-toggle-eventTable").click();
      await page.getByTestId("dashboard-widget-toggle-quickView").click();
      const emptyReset = page.getByTestId("dashboard-empty-reset");
      const barReset = page.getByTestId("dashboard-widget-reset");
      const resetControl = emptyReset.or(barReset).first();
      const allHiddenResetPromptVisible = await resetControl.waitFor({timeout: 5_000})
        .then(() => true)
        .catch(() => false);

      await resetControl.click();
      await poll(
        async () => {
          const coreRestored = (await eventWidget.count()) === 1 && (await quickViewWidget.count()) === 1;
          if (!coreRestored) return false;
          return defaultLaneStatusCollapsed
            ? await collapsedStrip.isVisible().catch(() => false)
            : (await laneWidget.count()) === 1;
        },
        Boolean,
        {timeoutMs: 5_000, intervalMs: 100, description: "Dashboard widgets to restore after Reset"},
      );
      const collapsedStripVisibleAfterReset = defaultLaneStatusCollapsed
        ? await collapsedStrip.isVisible().catch(() => false)
        : false;
      const restoredAfterResetInDom = (await eventWidget.count()) === 1 &&
        (await quickViewWidget.count()) === 1 &&
        (defaultLaneStatusCollapsed ? collapsedStripVisibleAfterReset : (await laneWidget.count()) === 1);
      const storedAfterReset = await page.evaluate(() => {
        const raw = window.localStorage.getItem("oscar.dashboardWidgets.v1") ??
          window.localStorage.getItem("oscar.dashboardWidgetVisibility");
        return raw ? JSON.parse(raw) as {laneStatus?: boolean; eventTable?: boolean; quickView?: boolean} : null;
      });

      const passed = assessDashboardWidgetCustomization({
        initialAllVisible,
        defaultLaneStatusCollapsed,
        collapsedStripVisibleInitially,
        expandedAfterClick,
        collapsedStripVisibleAfterReset,
        laneStatusHiddenInDom,
        storedWhenLaneStatusHidden,
        allHiddenResetPromptVisible,
        restoredAfterResetInDom,
        storedAfterReset,
      });
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-widget-customization-failed");
      return {
        passed,
        observed: `mode=${defaultLaneStatusCollapsed ? "v4.1-collapsed" : "legacy-expanded"}; ` +
          `initialAllVisible=${initialAllVisible}; collapsedStripInitially=${collapsedStripVisibleInitially}; ` +
          `expandedAfterClick=${expandedAfterClick}; laneStatusHidden=${laneStatusHiddenInDom}; ` +
          `allHiddenResetPrompt=${allHiddenResetPromptVisible}; restored=${restoredAfterResetInDom}`,
        evidence,
      };
    });

    const localeChecks = [
      {
        locale: "en",
        loginTitle: "OSCAR sign in",
        loginButton: "Sign in",
        laneStatus: "Lane Status",
        events: "Events",
        health: "Status of Health",
      },
      {
        locale: "es",
        loginTitle: "Iniciar sesión en OSCAR",
        loginButton: "Iniciar sesión",
        laneStatus: "Estado del carril",
        events: "Eventos",
        health: "Estado de funcionamiento",
      },
      {
        locale: "fr",
        loginTitle: "Connexion OSCAR",
        loginButton: "Se connecter",
        laneStatus: "État de la voie",
        events: "Événements",
        health: "État de fonctionnement",
      },
      {
        locale: "el",
        loginTitle: "Σύνδεση OSCAR",
        loginButton: "Σύνδεση",
        laneStatus: "Κατάσταση λωρίδας",
        events: "Συμβάντα",
        health: "Κατάσταση λειτουργίας",
      },
    ] as const;

    await this.check({
      scenario: "viewer-navigation",
      category: "i18n",
      action: "verify 4-locale login, Viewer localization, and container fit",
      target: "en, es, fr, el @ 1280x800 and 1920x1080",
      expected: "every supported locale renders exact localized title/button on /login and headings on /, /event-log, and /health with zero horizontal document overflow at 1280x800 and 1920x1080",
    }, async () => {
      const failures: string[] = [];
      const checkOverflow = async (targetPage: typeof page, label: string) => {
        for (const viewport of [
          {width: 1280, height: 800},
          {width: 1920, height: 1080},
        ] as const) {
          await targetPage.setViewportSize(viewport);
          await targetPage.waitForTimeout(100);
          const metrics = await targetPage.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          if (metrics.scrollWidth > metrics.innerWidth + 1) {
            failures.push(`${label}@${viewport.width}x${viewport.height}:overflow(${metrics.scrollWidth}>${metrics.innerWidth})`);
          }
        }
      };

      const browser = page.context().browser();
      if (!browser) throw new Error("Playwright browser instance unavailable for unauthenticated /login check");
      const loginCtx = await browser.newContext({ignoreHTTPSErrors: true});
      const loginPage = await loginCtx.newPage();
      try {
        for (const spec of localeChecks) {
          await loginPage.goto(this.viewerUrl(`/login?lang=${spec.locale}`), {waitUntil: "domcontentloaded"});
          const headingVisible = await loginPage.getByRole("heading", {name: "OSCAR", exact: true})
            .first()
            .waitFor({timeout: this.config.uiTimeoutMs})
            .then(() => true)
            .catch(() => false);
          const buttonVisible = await loginPage.getByRole("button", {name: spec.loginButton, exact: true})
            .first()
            .waitFor({timeout: this.config.uiTimeoutMs})
            .then(() => true)
            .catch(() => false);
          const actualTitle = await loginPage.title();
          if (!headingVisible || !buttonVisible || actualTitle !== spec.loginTitle) {
            failures.push(`${spec.locale}:login(title=${actualTitle},btn=${buttonVisible})`);
          }
          await checkOverflow(loginPage, `${spec.locale}:/login`);

          await page.evaluate((lang) => {
            window.localStorage.setItem("language", lang);
            document.cookie = `osh-language=${lang}; path=/; SameSite=Lax`;
          }, spec.locale);

          for (const [routePath, expectedHeading] of [
            ["/", spec.laneStatus],
            ["/event-log", spec.events],
            ["/health", spec.health],
          ] as const) {
            await this.goto(page, routePath);
            const headingLocator = routePath === "/"
              ? page.getByRole("heading", {name: expectedHeading, exact: true})
                .or(page.getByTestId("collapsed-lane-exception-strip").getByText(expectedHeading, {exact: true}))
              : page.getByRole("heading", {name: expectedHeading, exact: true});
            const headingVisible = await headingLocator
              .first()
              .waitFor({timeout: this.config.uiTimeoutMs})
              .then(() => true)
              .catch(() => false);
            if (!headingVisible) failures.push(`${spec.locale}:${routePath}(${expectedHeading})`);
            await checkOverflow(page, `${spec.locale}:${routePath}`);
          }
        }
      } finally {
        await loginCtx.close().catch(() => undefined);
        await page.setViewportSize({width: 1600, height: 1000}).catch(() => undefined);
        await page.evaluate(() => {
          window.localStorage.setItem("language", "en");
          document.cookie = "osh-language=en; path=/; SameSite=Lax";
        }).catch(() => undefined);
        await this.goto(page, "/").catch(() => undefined);
      }

      const passed = failures.length === 0;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "viewer-i18n-container-fit-failed");
      return {
        passed,
        observed: passed
          ? "en, es, fr, el verified across /login, /, /event-log, /health at 1280x800 and 1920x1080 with 0 overflow"
          : `failures=${failures.join("; ")}`,
        evidence,
      };
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "viewer",
      action: "verify historical Event Details chart bounds and preview transitions",
      target: "/event-details and /event-log",
      expected: "opening the earliest stored alarm in Event Details and switching rows in Event Preview renders bounded charts without client-side TimeScale exceptions",
    }, async () => {
      const dsResponse = await page.context().request.get(
        this.viewerUrl("/sensorhub/api/datastreams?limit=1000"),
        {headers: {Accept: "application/json"}},
      );
      let earliestAlarmId = "";
      let earliestStartTime = "";
      let hasOccupancyStreams = false;
      try {
        if (dsResponse.ok()) {
          const configuredUids = this.config.laneConfigOracle?.lanes?.length
            ? new Set(this.config.laneConfigOracle.lanes.map((l) => l.uniqueId.trim().toLowerCase()))
            : null;
          const matchesConfiguredLane = (item: {
            "system@link"?: {uid?: string};
            system?: {uid?: string};
          }): boolean => {
            if (!configuredUids || configuredUids.size === 0) return true;
            const sysUid = String(item["system@link"]?.uid ?? item.system?.uid ?? "").trim().toLowerCase();
            const tail = sysUid.split(":").pop() ?? "";
            return tail.length > 0 && configuredUids.has(tail);
          };
          const dsPayload = await dsResponse.json() as {
            items?: Array<{
              id?: string;
              outputName?: string;
              "system@link"?: {uid?: string};
              system?: {uid?: string};
            }>;
          };
          const occIds = (dsPayload.items ?? [])
            .filter((item) => String(item.outputName ?? "").trim() === "occupancy" && matchesConfiguredLane(item))
            .map((item) => String(item.id ?? "").trim())
            .filter(Boolean)
            .slice(0, 50);
          hasOccupancyStreams = occIds.length > 0;
          if (occIds.length > 0) {
            const obsParams = new URLSearchParams({
              dataStream: occIds.join(","),
              filter: "(gammaAlarm=true OR neutronAlarm=true)",
              order: "asc",
              limit: "1",
            });
            const obsResponse = await page.context().request.get(
              this.viewerUrl(`/sensorhub/api/observations?${obsParams}`),
              {headers: {Accept: "application/om+json"}},
            );
            try {
              if (obsResponse.ok()) {
                const obsPayload = await obsResponse.json() as {
                  items?: Array<{
                    id?: string;
                    phenomenonTime?: string;
                    result?: {startTime?: string};
                    properties?: {result?: {startTime?: string}};
                  }>;
                };
                const first = obsPayload.items?.[0];
                earliestAlarmId = String(first?.id ?? "").trim();
                earliestStartTime = String(
                  first?.result?.startTime ?? first?.properties?.result?.startTime ?? first?.phenomenonTime ?? "",
                );
              }
            } finally {
              await obsResponse.dispose();
            }
          }
        }
      } finally {
        await dsResponse.dispose();
      }

      let detailsVerified = true;
      if (earliestAlarmId) {
        await this.browser.withExpectedHistoricalClipDate(earliestStartTime, async () => {
          await this.goto(page, `/event-details?eventId=${encodeURIComponent(earliestAlarmId)}`);
          const uuidVisible = await page.getByTestId("event-uuid-value")
            .waitFor({timeout: this.config.eventTimeoutMs})
            .then(() => true)
            .catch(() => false);
          const canvasVisible = await page.locator("div.chart-view-event-detail canvas").first()
            .waitFor({timeout: this.config.uiTimeoutMs})
            .then(() => true)
            .catch(() => false);
          await page.waitForLoadState("networkidle", {timeout: 1_500}).catch(() => undefined);
          const bodyText = await page.locator("body").innerText();
          detailsVerified = uuidVisible && canvasVisible && !/application error|internal server error/i.test(bodyText);
        });
      }

      await this.goto(page, "/event-log");
      await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
      const gridRows = page.locator(".MuiDataGrid-row");
      if (hasOccupancyStreams) {
        await gridRows.first().waitFor({timeout: 5_000}).catch(() => undefined);
      }
      const visibleRowCount = await gridRows.count();
      let previewTransitions = 0;
      for (let idx = 0; idx < Math.min(2, visibleRowCount); idx++) {
        const targetCell = gridRows.nth(idx).locator('[data-field="laneId"]').first();
        if (await targetCell.isVisible().catch(() => false)) {
          await targetCell.click();
          await page.waitForTimeout(400);
          previewTransitions++;
        }
      }
      const postPreviewBody = await page.locator("body").innerText();
      const previewClean = !/application error|internal server error/i.test(postPreviewBody);
      const passed = detailsVerified && previewClean;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "historical-event-details-preview-failed");
      return {
        passed,
        observed: `earliestAlarmId=${earliestAlarmId || "none"}(${earliestStartTime || "n/a"}); ` +
          `detailsVerified=${detailsVerified}; previewTransitions=${previewTransitions}; previewClean=${previewClean}`,
        evidence,
      };
    });

    await this.check({
      scenario: "viewer-navigation",
      category: "air-gap",
      action: "verify zero external internet requests across Viewer navigation routes",
      target: this.config.oscarBaseUrl,
      expected:
        "zero external internet requests on all Viewer routes (explicitly allowlisting online OSM/Esri tiles on map-bearing routes /, /map, /dashboards, /quick-view only when no offline PMTiles default basemap is active)",
    }, async () => {
      const allowedOrigins = this.config.oscarFederatedPeerBaseUrl ? [this.config.oscarFederatedPeerBaseUrl] : [];
      const nonMapAssessment = assessAirGapBrowserRequests(nonMapAirGapUrls, {
        baseUrl: this.config.oscarBaseUrl,
        allowedOrigins,
        allowMapTileHosts: false,
      });
      const mapAssessment = assessAirGapBrowserRequests(mapAirGapUrls, {
        baseUrl: this.config.oscarBaseUrl,
        allowedOrigins,
        allowMapTileHosts: !offlinePmTilesDefault,
      });
      return {
        passed: nonMapAssessment.passed && mapAssessment.passed,
        observed: `nonMap=[${nonMapAssessment.summary}]; map(pmtilesDefault=${offlinePmTilesDefault})=[${mapAssessment.summary}]`,
      };
    });
  } finally {
    page.off("request", onNavAirGapRequest);
    await page.close();
  }
}



export async function mapNationalServers(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  const mapRouteAirGapUrls: string[] = [];
  const otherRouteAirGapUrls: string[] = [];
  let onMapSubRoute = false;
  const onMapAirGapRequest = (req: Request) => {
    if (onMapSubRoute) mapRouteAirGapUrls.push(req.url());
    else otherRouteAirGapUrls.push(req.url());
  };
  page.on("request", onMapAirGapRequest);
  let offlinePmTilesDefault = false;
  try {
    try {
      const mapInfoRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/extensions/maps/active"),
        {headers: {Accept: "application/json"}},
      );
      if (mapInfoRes.status() === 200) {
        const info = (await mapInfoRes.json().catch(() => null)) as {active?: boolean; defaultBasemap?: boolean} | null;
        offlinePmTilesDefault = Boolean(info?.active && info?.defaultBasemap);
      }
      await mapInfoRes.dispose();
    } catch {
      offlinePmTilesDefault = false;
    }
    let expectedNodeName = "Local Node";
    try {
      const sysRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/api/systems?format=application%2Fjson&limit=200"),
      );
      if (sysRes.ok()) {
        const sysPayload = await sysRes.json() as {
          items?: Array<{
            uid?: string;
            name?: string;
            validTime?: string[];
            properties?: {uid?: string; name?: string; validTime?: string[]};
          }>;
        };
        const oscarSystems = (sysPayload.items ?? []).filter((item) =>
          String(item?.uid ?? item?.properties?.uid ?? "").includes("urn:ornl:oscar:system:"),
        );
        oscarSystems.sort((a, b) => {
          const va = String(a?.validTime?.[0] ?? a?.properties?.validTime?.[0] ?? "");
          const vb = String(b?.validTime?.[0] ?? b?.properties?.validTime?.[0] ?? "");
          return vb.localeCompare(va);
        });
        const rawName = String(oscarSystems[0]?.name ?? oscarSystems[0]?.properties?.name ?? "").trim();
        if (rawName && rawName !== "OSCAR System") {
          expectedNodeName = rawName;
        }
      }
      await sysRes.dispose();
    } catch {
      // Default to "Local Node" if systems metadata lookup is unavailable
    }
    await this.check({
      scenario: "map-national-servers", category: "map", action: "render site map",
      target: "/map", expected: "interactive map container renders at non-zero size",
    }, async () => {
      onMapSubRoute = true;
      try {
        await this.goto(page, "/map");
        const map = page.locator("#mapcontainer");
        await map.waitFor();
        const box = await map.boundingBox();
        return {
          passed: Boolean(box && box.width > 100 && box.height > 100),
          observed: box ? `${Math.round(box.width)}x${Math.round(box.height)}` : "no rendered map box",
        };
      } finally {
        onMapSubRoute = false;
      }
    });

    await this.check({
      scenario: "map-national-servers",
      category: "map",
      action: "navigate to lane view from map marker popup",
      target: "/map -> /lane-view",
      expected: "View Lane link inside an open lane map popup survives live status ticks and navigates to /lane-view/?name=<lane>",
    }, async () => {
      onMapSubRoute = true;
      try {
        await this.goto(page, "/map");
        const markers = page.locator("#mapcontainer .leaflet-marker-icon");
        await markers.first().waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        const markerCount = await markers.count();
        const popupButton = page.locator("#mapcontainer .leaflet-popup a.popup-button[data-lane-name]").first();
        let opened = false;
        for (let idx = 0; idx < Math.min(markerCount, 6); idx++) {
          await markers.nth(idx).click({force: true});
          if (await popupButton.isVisible().catch(() => false)) {
            opened = true;
            break;
          }
          try {
            await popupButton.waitFor({state: "visible", timeout: 1_500});
            opened = true;
            break;
          } catch {
            // Marker may be a mobile alarm pin or overlapped; try next lane marker.
          }
        }
        if (!opened) {
          throw new Error(`No lane popup with a.popup-button[data-lane-name] opened across ${markerCount} map markers`);
        }
        // Hold the popup open across live multi-lane status updates so any regression that
        // wipes imperative popup click handlers on marker.setPopupContent() fails here.
        await page.waitForTimeout(2_500);
        await popupButton.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        const clickedHref = await popupButton.getAttribute("href");
        const clickedLaneName = await popupButton.getAttribute("data-lane-name");
        await Promise.all([
          page.waitForURL(/\/lane-view\/?(?:\?|$)/, {timeout: this.config.uiTimeoutMs}),
          popupButton.click(),
        ]);
        const finalUrl = page.url();
        const passed = assessMapPopupLaneNavigation({clickedHref, clickedLaneName, finalUrl});
        return {
          passed,
          observed: `markers=${markerCount}; lane=${clickedLaneName ?? "missing"}; href=${clickedHref ?? "missing"}; finalUrl=${finalUrl}`,
        };
      } finally {
        onMapSubRoute = false;
      }
    });

    await this.check({
      scenario: "map-national-servers", category: "national", action: "refresh national statistics",
      target: "/national-view",
      expected: "the refresh command reaches a successful durable terminal status and its exact new observation renders in the local node row",
    }, async () => {
      const baselineResponsePromise = page.waitForResponse((response) => {
        if (response.request().method() !== "GET") return false;
        const url = new URL(response.url());
        return /\/observations\/?$/.test(url.pathname) &&
          url.searchParams.get("resultTime") === "latest" &&
          url.searchParams.get("observedProperty") === NATIONAL_STATISTICS_OBSERVED_PROPERTY;
      }, {timeout: this.config.eventTimeoutMs});
      await this.goto(page, "/national-view");
      const baselineResponse = await baselineResponsePromise;
      if (!baselineResponse.ok()) {
        throw new Error(`National statistics baseline returned HTTP ${baselineResponse.status()}`);
      }
      const baseline = assessLatestNationalStatisticsObservation(await baselineResponse.json());
      const refreshControl = page.locator(NATIONAL_REFRESH_CONTROL_SELECTOR);
      await refreshControl.waitFor();
      if (await refreshControl.count() !== 1) {
        throw new Error("National statistics page must expose exactly one stable refresh control");
      }
      const readRefreshControl = (): Promise<NationalRefreshControlState> =>
        refreshControl.evaluate((element) => ({
          enabled: !(element as HTMLButtonElement).disabled,
          ariaBusy: element.getAttribute("aria-busy"),
        }));
      const commandResponse = page.waitForResponse(
        (response) => response.request().method() === "POST" &&
          /\/controlstreams\/[^/]+\/commands/.test(new URL(response.url()).pathname),
        {timeout: this.config.eventTimeoutMs},
      );
      const exactUiObservationIds = new Set<string>();
      const exactUiObservationFailures: string[] = [];
      const captureExactUiObservation = (response: Response) => {
        const classified = classifyNationalStatisticsViewerObservationResponse(
          response.request().method(),
          response.url(),
          response.status(),
          baselineResponse.url(),
        );
        if (!classified) return;
        if (classified.successful) {
          exactUiObservationIds.add(classified.observationId);
        } else {
          exactUiObservationFailures.push(
            `${classified.observationId}: HTTP ${classified.status}`,
          );
        }
      };
      page.on("response", captureExactUiObservation);
      const refreshConsoleErrors: string[] = [];
      const captureRefreshConsole = (msg: {type(): string; text(): string}) => {
        if (msg.type() === "error") refreshConsoleErrors.push(msg.text());
      };
      const captureRefreshPageError = (err: Error) => {
        refreshConsoleErrors.push(err.message);
      };
      page.on("console", captureRefreshConsole);
      page.on("pageerror", captureRefreshPageError);
      const requestStartedAt = Date.now();
      const enforceV440LatencySlo = isV440Release(this.config.storageExpectedRelease);
      try {
        await page.getByRole("button", {name: "Refresh Statistics"}).click();
        const response = await commandResponse;
        if (!response.ok()) {
          throw new Error(`National statistics command returned HTTP ${response.status()}`);
        }

        let progress: NationalStatisticsCommandProgress =
          assessNationalStatisticsCommandSubmission(await response.json());
        const commandsUrl = new URL(response.url());
        const statusUrl = new URL(commandsUrl);
        statusUrl.pathname = `${commandsUrl.pathname.replace(/\/+$/, "")}/${encodeURIComponent(progress.commandId)}/status`;
        statusUrl.search = "format=application/json&offset=0&limit=100";

        const completionDeadline = requestStartedAt + NATIONAL_STATISTICS_COMPLETION_TIMEOUT_MS;
        while (progress.state !== "complete") {
          assertNationalRefreshPendingControl(progress, await readRefreshControl());
          if (Date.now() >= completionDeadline) {
            throw new Error(
              `National statistics command ${progress.commandId} did not reach a successful terminal status within ` +
              `${NATIONAL_STATISTICS_COMPLETION_TIMEOUT_MS / 60_000} minutes`,
            );
          }
          await sleep(enforceV440LatencySlo ? 500 : 2_000);
          const statusResponse = await page.context().request.get(statusUrl.toString());
          try {
            if (!statusResponse.ok()) {
              throw new Error(`National statistics command status returned HTTP ${statusResponse.status()}`);
            }
            progress = assessNationalStatisticsCommandStatus(
              await statusResponse.json(),
              progress.commandId,
            );
          } finally {
            await statusResponse.dispose();
          }
        }

        const observationId = progress.observationId;
        if (!observationId) {
          throw new Error(`National statistics command ${progress.commandId} omitted its observation result`);
        }
        const observationUrl = new URL(baselineResponse.url());
        observationUrl.search = "";
        observationUrl.pathname = `${observationUrl.pathname.replace(/\/+$/, "")}/${encodeURIComponent(observationId)}`;
        const exactResponse = await page.context().request.get(observationUrl.toString());
        let refreshed: NationalStatisticsObservation;
        try {
          if (!exactResponse.ok()) {
            throw new Error(`Exact national statistics observation returned HTTP ${exactResponse.status()}`);
          }
          refreshed = assessExactNationalStatisticsObservation(await exactResponse.json(), observationId);
        } finally {
          await exactResponse.dispose();
        }
        assertFreshNationalStatisticsObservation(baseline, refreshed);

        const rendered = await poll(async () => {
          const localRow = page.locator(".MuiDataGrid-row").filter({
            has: page.locator('[data-field="site"]', {hasText: expectedNodeName}),
          }).first();
          await localRow.waitFor({timeout: this.config.uiTimeoutMs});
          const values = {} as Record<NationalStatisticsField, string>;
          for (const field of NATIONAL_STATISTICS_FIELDS) {
            values[field] = await localRow.locator(`[data-field="${field}"]`).innerText();
          }
          const statistics = parseRenderedNationalStatistics(values);
          return {
            statistics,
            exactObservationRequestedByViewer: exactUiObservationIds.has(observationId),
            refreshControl: await readRefreshControl(),
            viewerFetchFailures: [...exactUiObservationFailures],
          };
        }, candidate => candidate.exactObservationRequestedByViewer &&
            isNationalRefreshCompletedControl(candidate.refreshControl) &&
            nationalStatisticsEqual(candidate.statistics, refreshed.statistics), {
          timeoutMs: this.config.eventTimeoutMs,
          intervalMs: 250,
          description: `Viewer to render exact national statistics observation ${observationId}`,
        });

        const refreshDurationMs = Date.now() - requestStartedAt;
        assertNationalRefreshCompletedControl(rendered.refreshControl);
        const exactMatch = rendered.exactObservationRequestedByViewer &&
            nationalStatisticsEqual(rendered.statistics, refreshed.statistics);
        const latencyCheck = enforceV440LatencySlo
          ? assessNationalStatisticsRefreshLatency({
            commandSubmittedOk: response.ok(),
            completed: progress.state === "complete",
            renderedExactObservation: exactMatch,
            durationMs: refreshDurationMs,
            maxDurationMs: V440_NATIONAL_STATS_MAX_REFRESH_MS,
            consoleErrors: refreshConsoleErrors,
          })
          : null;
        const passed = exactMatch && (latencyCheck ? latencyCheck.passed : true);
        return {
          passed,
          observed: `command HTTP ${response.status()}; command=${progress.commandId}; ` +
            `terminal=${progress.statusCode}; refreshDurationMs=${refreshDurationMs}; ` +
            (latencyCheck ? `v440LatencySlo=(${latencyCheck.summary}); ` : "") +
            `legacy accepted result=${progress.legacyAcceptedResult}; ` +
            `baseline=${baseline?.id ?? "none"}; refreshed=${refreshed.id}; exact Viewer fetch=` +
            `${rendered.exactObservationRequestedByViewer}; Viewer fetch failures=` +
            `${JSON.stringify(rendered.viewerFetchFailures)}; rendered=${JSON.stringify(rendered.statistics)}`,
        };
      } finally {
        page.off("response", captureExactUiObservation);
        page.off("console", captureRefreshConsole);
        page.off("pageerror", captureRefreshPageError);
      }
    });

    await this.check({
      scenario: "map-national-servers", category: "configuration", action: "inspect server management",
      target: "/servers", expected: "Nodes list and Add Server form render with authoritative node name and authentication badge without changing configuration",
    }, async () => {
      await this.goto(page, "/servers");
      const nodes = page.getByRole("heading", {name: "Nodes", exact: true});
      const addServer = page.getByRole("heading", {name: "Add a New Server", exact: true});
      await Promise.all([nodes.waitFor(), addServer.waitFor()]);
      const body = await page.locator("body").innerText();
      const nodeListed = body.includes(expectedNodeName) || /Local Node/i.test(body);
      const sessionBadge = /Browser Session/i.test(body);
      const quickFedBtn = await page.getByTestId("switch-to-federation-token-btn").isVisible().catch(() => false);
      const passed = nodeListed && sessionBadge && quickFedBtn;
      return {
        passed,
        observed: `expectedNode=${expectedNodeName}; listed=${nodeListed}; sessionBadge=${sessionBadge}; quickFedBtn=${quickFedBtn}`,
        evidence: passed ? "" : await this.screenshotOnFailure(page, "servers-page-inspection-failed"),
      };
    });

    await this.check({
      scenario: "map-national-servers",
      category: "security",
      action: "verify Users & Access (/users), Zero-Trust SSO password separation guidance, Federation Token mint/revoke, and /servers?auth=bearer deep link",
      target: "/users and /servers?auth=bearer",
      expected: "Users & Access renders persistent session status + Zero-Trust SSO password independence note, mints a temporary Federation Service Token, opens /servers?auth=bearer in Federation Service Token HTTPS 443 mode, and revokes the probe token cleanly",
    }, async () => {
      const probeLabel = `Regression Fed Probe ${this.reporter.runId}`;
      let createdTokenId = "";
      try {
        await this.goto(page, "/users");
        await page.getByRole("heading", {name: /Users, Passkeys & Access Control/i}).waitFor({timeout: this.config.uiTimeoutMs});
        await page.getByText(/Signed-In Account Summary/i).first().waitFor({timeout: this.config.uiTimeoutMs});
        const accountBody = await page.locator("body").innerText();
        const hasStaySignedIn = /Stays signed in until you click Log Out|Idle\s+\d+\s*m/i.test(accountBody);
        const hasZeroTrustNote = /(?:Zero-Trust|Authentik|Headscale|remote-access tunnel)/i.test(accountBody) &&
          /does NOT require changing/i.test(accountBody);

        await page.getByRole("tab", {name: /Federation Tokens/i}).click();
        const howToCardVisible = await page.getByTestId("fed-token-how-to-use-card")
          .waitFor({state: "visible", timeout: 10_000})
          .then(() => true, () => false);

        await page.getByLabel(/Remote Organization \/ Node Label/i).first().fill(probeLabel);
        const createResPromise = page.waitForResponse(
          (res) => res.request().method() === "POST" && res.url().includes("/sensorhub/session/admin/federation-tokens"),
          {timeout: 15_000},
        );
        await page.getByRole("button", {name: /Create Federation Token/i}).first().click();
        const createRes = await createResPromise;
        if (createRes.ok()) {
          const payload = await createRes.json() as {record?: {id?: string}; token?: string};
          createdTokenId = String(payload?.record?.id ?? "");
        }

        const openServersBtn = page.getByTestId("new-fed-token-open-servers-btn");
        const openBtnVisible = await openServersBtn.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false);
        await openServersBtn.click();

        const tokenInput = page.getByTestId("node-federation-token-input");
        const tokenInputVisible = await tokenInput.waitFor({state: "visible", timeout: 15_000}).then(() => true, () => false);
        const portVal = await page.getByLabel(/^Port$/i).first().inputValue().catch(() => "");
        const httpsNoticeVisible = await page.getByTestId("https-enforcement-notice").first().isVisible().catch(() => false);
        const legacySecureCheckbox = page.getByLabel(/Use a secure connection/i).first();
        const legacyCheckboxVisible = await legacySecureCheckbox.isVisible().catch(() => false);
        const legacyCheckboxChecked = legacyCheckboxVisible
          ? await legacySecureCheckbox.isChecked().catch(() => false)
          : false;
        const httpsState = assessNodeFormHttpsState({
          httpsNoticeVisible,
          legacyCheckboxVisible,
          legacyCheckboxChecked,
          expectedRelease: this.config.storageExpectedRelease,
        });
        const httpsChecked = httpsState.valid;

        if (createdTokenId) {
          const delRes = await page.context().request.delete(
            this.viewerUrl(`/sensorhub/session/admin/federation-tokens/${encodeURIComponent(createdTokenId)}`),
            {data: {}},
          );
          await delRes.dispose();
          createdTokenId = "";
        }

        const ovRes = await page.context().request.get(this.viewerUrl("/sensorhub/session/admin/overview"));
        let probeCleaned = false;
        if (ovRes.ok()) {
          const ovJson = await ovRes.json() as {federationTokens?: Array<{label?: string}>};
          probeCleaned = !(ovJson.federationTokens ?? []).some((t) => t.label === probeLabel);
        }
        await ovRes.dispose();

        const passed = hasStaySignedIn &&
          hasZeroTrustNote &&
          howToCardVisible &&
          openBtnVisible &&
          tokenInputVisible &&
          portVal === "443" &&
          httpsChecked &&
          probeCleaned;
        return {
          passed,
          observed: `staySignedIn=${hasStaySignedIn}; zeroTrustNote=${hasZeroTrustNote}; howToCard=${howToCardVisible}; ` +
            `openServersBtn=${openBtnVisible}; tokenInput=${tokenInputVisible}; port=${portVal}; https=${httpsChecked}; probeCleaned=${probeCleaned}`,
          evidence: passed ? "" : await this.screenshotOnFailure(page, "users-federation-servers-flow-failed"),
        };
      } finally {
        if (createdTokenId) {
          await page.context().request.delete(
            this.viewerUrl(`/sensorhub/session/admin/federation-tokens/${encodeURIComponent(createdTokenId)}`),
            {data: {}},
          ).then((r) => r.dispose()).catch(() => undefined);
        }
      }
    });

    await this.check({
      scenario: "map-national-servers",
      category: "system-update",
      action: "verify OSCAR 4.0+ System Update Release Channel opt-in (Production Stable default vs. Dev Pre-release), CLI hint, and >= 4.0.0 floor refusal",
      target: "/users?tab=update and /sensorhub/oscar/system-update/*",
      expected: "default releaseChannel is stable, invalid channel and pre-4.0 targetVersion (3.12.2) return HTTP 400, UI toggles cleanly to dev (showing amber opt-in notice and --channel dev CLI hint) and back to stable",
    }, async () => {
      const statusRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/system-update/status"),
        {headers: {Accept: "application/json"}},
      );
      const statusOk = statusRes.ok();
      const statusJson = statusOk
        ? (await statusRes.json().catch(() => ({}))) as {releaseChannel?: string; currentVersion?: string}
        : {};
      await statusRes.dispose();

      const expect40Plus = isOsc40PlusRelease(this.config.storageExpectedRelease);
      const initialChannel = statusJson.releaseChannel;
      if (!expect40Plus && typeof initialChannel !== "string") {
        return {
          passed: true,
          observed: `pre-4.0 release (${this.config.storageExpectedRelease}) does not expose releaseChannel; check not applicable`,
        };
      }
      const restoreChannel = initialChannel === "dev" ? "dev" : "stable";
      const csrfHeaders = {
        "X-Requested-With": "XMLHttpRequest",
        "Content-Type": "application/json",
      };
      try {
        const invalidChannelRes = await page.context().request.post(
          this.viewerUrl("/sensorhub/oscar/system-update/channel"),
          {headers: csrfHeaders, data: {channel: "invalid-channel"}},
        );
        const invalidChannelStatus = invalidChannelRes.status();
        await invalidChannelRes.dispose();

        const pre40FloorRes = await page.context().request.post(
          this.viewerUrl("/sensorhub/oscar/system-update/apply"),
          {headers: csrfHeaders, data: {targetVersion: "3.12.2"}},
        );
        const pre40FloorStatus = pre40FloorRes.status();
        const pre40FloorBody = await pre40FloorRes.text().catch(() => "");
        await pre40FloorRes.dispose();

        // Wave 2 (#274): verify idle POST /cancel-wait rejects with HTTP 409 Conflict (or 404/405 on pre-4.4.5 targets)
        // and out-of-range waitForBackupSeconds returns HTTP 400.
        const cancelIdleRes = await page.context().request.post(
          this.viewerUrl("/sensorhub/oscar/system-update/cancel-wait"),
          {headers: csrfHeaders, data: {}},
        );
        const cancelIdleStatus = cancelIdleRes.status();
        await cancelIdleRes.dispose();
        const cancelWaitSupported = cancelIdleStatus !== 404 && cancelIdleStatus !== 405;
        let badWaitBudgetStatus = 400;
        if (cancelWaitSupported) {
          const badWaitRes = await page.context().request.post(
            this.viewerUrl("/sensorhub/oscar/system-update/apply"),
            {headers: csrfHeaders, data: {targetVersion: "4.4.5", waitForBackupSeconds: 99999}},
          );
          badWaitBudgetStatus = badWaitRes.status();
          await badWaitRes.dispose();
        }

        await this.goto(page, "/users?tab=update");
        const channelGroup = page.getByTestId("system-update-channel-group");
        await channelGroup.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        const stableBtn = page.getByTestId("system-update-channel-stable");
        const devBtn = page.getByTestId("system-update-channel-dev");

        const initialStablePressed = (await stableBtn.getAttribute("aria-pressed")) === "true";
        const initialNoticeHidden = (await page.getByTestId("system-update-dev-channel-notice").count()) === 0;

        const switchDevPromise = page.waitForResponse(
          (res) => res.request().method() === "POST" && res.url().includes("/sensorhub/oscar/system-update/channel"),
          {timeout: 15_000},
        );
        await devBtn.click();
        const switchDevRes = await switchDevPromise;
        const switchDevOk = switchDevRes.ok();
        const switchDevJson = switchDevOk
          ? (await switchDevRes.json().catch(() => ({}))) as {releaseChannel?: string; linuxCheckCommand?: string}
          : {};

        const devNoticeVisible = await page.getByTestId("system-update-dev-channel-notice")
          .waitFor({state: "visible", timeout: 10_000})
          .then(() => true, () => false);
        const devBody = await page.locator("body").innerText();
        const devCliHintVisible = devBody.includes("--channel dev");

        const switchStablePromise = page.waitForResponse(
          (res) => res.request().method() === "POST" && res.url().includes("/sensorhub/oscar/system-update/channel"),
          {timeout: 15_000},
        );
        await stableBtn.click();
        const switchStableRes = await switchStablePromise;
        const switchStableOk = switchStableRes.ok();
        const switchStableJson = switchStableOk
          ? (await switchStableRes.json().catch(() => ({}))) as {releaseChannel?: string}
          : {};
        const restoredNoticeHidden = await page.getByTestId("system-update-dev-channel-notice")
          .waitFor({state: "hidden", timeout: 10_000})
          .then(() => true, () => false);

        const passed = statusOk &&
          initialChannel === "stable" &&
          invalidChannelStatus === 400 &&
          pre40FloorStatus === 400 &&
          /4\.0\.0/i.test(pre40FloorBody) &&
          (!cancelWaitSupported || (cancelIdleStatus === 409 && badWaitBudgetStatus === 400)) &&
          initialStablePressed &&
          initialNoticeHidden &&
          switchDevOk &&
          switchDevJson.releaseChannel === "dev" &&
          devNoticeVisible &&
          devCliHintVisible &&
          switchStableOk &&
          switchStableJson.releaseChannel === "stable" &&
          restoredNoticeHidden;
        return {
          passed,
          observed: `initialChannel=${String(initialChannel)}; invalidChannelStatus=${invalidChannelStatus}; ` +
            `pre40FloorStatus=${pre40FloorStatus}; cancelIdleStatus=${cancelIdleStatus}; badWaitBudgetStatus=${badWaitBudgetStatus}; ` +
            `initialStable=${initialStablePressed}; ` +
            `devChannel=${String(switchDevJson.releaseChannel)}; devNotice=${devNoticeVisible}; ` +
            `devCliHint=${devCliHintVisible}; restoredChannel=${String(switchStableJson.releaseChannel)}; ` +
            `restoredNoticeHidden=${restoredNoticeHidden}`,
          evidence: passed ? "" : await this.screenshotOnFailure(page, "system-update-release-channel-failed"),
        };
      } finally {
        await page.context().request.post(
          this.viewerUrl("/sensorhub/oscar/system-update/channel"),
          {headers: csrfHeaders, data: {channel: restoreChannel}},
        ).then((r) => r.dispose()).catch(() => undefined);
      }
    });

    await this.check({
      scenario: "map-national-servers",
      category: "security",
      action: "verify OSCAR 4.0+ 1-click HTTPS certificate download endpoint (zero private-key leak) and 5-OS Passkey trust cards in /users and Help (?)",
      target: "/sensorhub/oscar/diagnostics/tls-certificate, /users, and Help (?)",
      expected: "tls-status reports downloadAvailable=true with SHA-256 fingerprint, tls-certificate and ?scope=chain return application/x-x509-ca-cert PEM blocks with zero PRIVATE KEY content, and both /users (Passkeys) and Help (?) render the download button + 5-OS Android/iOS/Windows/macOS/Linux import guide",
    }, async () => {
      const tlsStatusRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/diagnostics/tls-status"),
        {headers: {Accept: "application/json"}},
      );
      const tlsStatusOk = tlsStatusRes.ok();
      const tlsStatusJson = tlsStatusOk
        ? (await tlsStatusRes.json().catch(() => ({}))) as {
          downloadAvailable?: boolean;
          trustCertificateSha256?: string;
          chainLength?: number;
        }
        : {};
      await tlsStatusRes.dispose();

      const expect40Plus = isOsc40PlusRelease(this.config.storageExpectedRelease);
      if (!expect40Plus && typeof tlsStatusJson.downloadAvailable !== "boolean") {
        return {
          passed: true,
          observed: `pre-4.0 release (${this.config.storageExpectedRelease}) does not expose tls-certificate download; check not applicable`,
        };
      }

      const certRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/diagnostics/tls-certificate"),
      );
      const certStatus = certRes.status();
      const certContentType = (certRes.headers()["content-type"] ?? "").toLowerCase();
      const certBody = (await certRes.text().catch(() => "")).trim();
      await certRes.dispose();

      const chainRes = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/diagnostics/tls-certificate?scope=chain"),
      );
      const chainStatus = chainRes.status();
      const chainBody = (await chainRes.text().catch(() => "")).trim();
      await chainRes.dispose();

      const certPemValid = certStatus === 200 &&
        certContentType.includes("application/x-x509-ca-cert") &&
        certBody.startsWith("-----BEGIN CERTIFICATE-----") &&
        certBody.endsWith("-----END CERTIFICATE-----") &&
        !/PRIVATE KEY/i.test(certBody);
      const chainPemValid = chainStatus === 200 &&
        chainBody.startsWith("-----BEGIN CERTIFICATE-----") &&
        chainBody.endsWith("-----END CERTIFICATE-----") &&
        !/PRIVATE KEY/i.test(chainBody);
      const shaValid = typeof tlsStatusJson.trustCertificateSha256 === "string" &&
        /^[0-9a-f]{64}$/i.test(tlsStatusJson.trustCertificateSha256.replace(/:/g, ""));

      await this.goto(page, "/users");
      const passkeyCard = page.getByTestId("passkey-tls-cert-card");
      const passkeyCardVisible = await passkeyCard.waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
        .then(() => true, () => false);
      const passkeyHref = await page.getByTestId("passkey-tls-cert-download-btn").getAttribute("href").catch(() => "");
      const passkeyInstructions = page.getByTestId("passkey-tls-cert-instructions");
      await passkeyInstructions.locator("summary").click().catch(() => undefined);
      const passkeyGuideText = await passkeyInstructions.innerText().catch(() => "");
      const passkeyHasAll5Os = /Android/i.test(passkeyGuideText) &&
        /iOS|iPadOS/i.test(passkeyGuideText) &&
        /Windows/i.test(passkeyGuideText) &&
        /macOS/i.test(passkeyGuideText) &&
        /Linux|Ubuntu/i.test(passkeyGuideText);

      let helpCardVisible = false;
      let helpHref = "";
      let helpHasAll5Os = false;
      try {
        const helpBtn = page.getByRole("button", {name: /Operator Help|Help/i}).first();
        await helpBtn.click({timeout: 10_000});
        const manualTab = page.getByRole("tab", {name: /Manual & Video Guides/i}).first();
        await manualTab.click({timeout: 10_000});
        const helpCard = page.getByTestId("help-tls-cert-card");
        helpCardVisible = await helpCard.waitFor({state: "visible", timeout: 10_000})
          .then(() => true, () => false);
        helpHref = (await page.getByTestId("help-tls-cert-download-btn").getAttribute("href").catch(() => "")) ?? "";
        const helpGuideText = await page.getByTestId("help-tls-cert-instructions").innerText().catch(() => "");
        helpHasAll5Os = /Android/i.test(helpGuideText) &&
          /iOS|iPadOS/i.test(helpGuideText) &&
          /Windows/i.test(helpGuideText) &&
          /macOS/i.test(helpGuideText) &&
          /Linux|Ubuntu/i.test(helpGuideText);
      } finally {
        await page.getByRole("button", {name: /^Close$/i}).first().click({timeout: 5_000}).catch(() => undefined);
      }

      const passed = tlsStatusOk &&
        tlsStatusJson.downloadAvailable === true &&
        shaValid &&
        (tlsStatusJson.chainLength ?? 0) >= 1 &&
        certPemValid &&
        chainPemValid &&
        passkeyCardVisible &&
        Boolean(passkeyHref && passkeyHref.includes("/sensorhub/oscar/diagnostics/tls-certificate")) &&
        passkeyHasAll5Os &&
        helpCardVisible &&
        helpHref.includes("/sensorhub/oscar/diagnostics/tls-certificate") &&
        helpHasAll5Os;
      return {
        passed,
        observed: `tlsStatusOk=${tlsStatusOk}; downloadAvailable=${String(tlsStatusJson.downloadAvailable)}; shaValid=${shaValid}; ` +
          `chainLength=${String(tlsStatusJson.chainLength)}; certStatus=${certStatus}; certPemValid=${certPemValid}; ` +
          `chainStatus=${chainStatus}; chainPemValid=${chainPemValid}; passkeyCard=${passkeyCardVisible}; ` +
          `passkey5Os=${passkeyHasAll5Os}; helpCard=${helpCardVisible}; help5Os=${helpHasAll5Os}`,
        evidence: passed ? "" : await this.screenshotOnFailure(page, "tls-certificate-download-check-failed"),
      };
    });

    await this.check({
      scenario: "map-national-servers",
      category: "air-gap",
      action: "verify zero external internet requests during map, national-view, and servers flows",
      target: "/map, /national-view, /servers",
      expected:
        "zero external internet requests outside OSCAR_BASE_URL, loopback, inline schemes, configured federated peer, and online basemap tiles on /map when PMTiles is not active",
    }, async () => {
      const allowedOrigins = this.config.oscarFederatedPeerBaseUrl ? [this.config.oscarFederatedPeerBaseUrl] : [];
      const nonMapAssessment = assessAirGapBrowserRequests(otherRouteAirGapUrls, {
        baseUrl: this.config.oscarBaseUrl,
        allowedOrigins,
        allowMapTileHosts: false,
      });
      const mapAssessment = assessAirGapBrowserRequests(mapRouteAirGapUrls, {
        baseUrl: this.config.oscarBaseUrl,
        allowedOrigins,
        allowMapTileHosts: !offlinePmTilesDefault,
      });
      return {
        passed: nonMapAssessment.passed && mapAssessment.passed,
        observed: `nonMap=[${nonMapAssessment.summary}]; map(pmtilesDefault=${offlinePmTilesDefault})=[${mapAssessment.summary}]`,
      };
    });
  } finally {
    page.off("request", onMapAirGapRequest);
    await page.close();
  }
}



export async function sensorHubAdmin(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  try {
    await this.check({
      scenario: "sensorhub-admin",
      category: "admin",
      action: "open unified Next.js Admin Console (/admin/)",
      target: "/admin/",
      expected: "Unified /admin/ console loads with Lanes & CSV, OSCAR Service, Mobile Detectors, Site Diagram, All Modules, and Site Reference tabs",
    }, async () => {
      const status = await this.goto(page, "/admin/");
      const workspaceVisible = await page.getByTestId("admin-workspace")
        .waitFor({state: "visible", timeout: Math.max(20_000, this.config.uiTimeoutMs)})
        .then(() => true, () => false);
      const tablistVisible = await page.getByTestId("admin-workspace-tablist").isVisible().catch(() => false);
      const lanesPanelVisible = await page.getByTestId("admin-lanes-panel")
        .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
        .then(() => true, () => false);
      const passed = status >= 200 && status < 400 && workspaceVisible && tablistVisible && lanesPanelVisible;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "sensorhub-admin-load");
      return {
        passed,
        observed: `HTTP ${status}; workspace=${workspaceVisible}; tablist=${tablistVisible}; lanesPanel=${lanesPanelVisible}`,
        evidence,
      };
    });

    await this.check({
      scenario: "sensorhub-admin",
      category: "admin",
      action: "verify configured lanes and sensors are visible in /admin/ and systems API",
      target: "/admin/",
      expected: `Unified Admin Console Lanes table and systems API both expose ${this.config.testLaneLabel}`,
    }, async () => {
      const searchInput = page.getByTestId("admin-lanes-search");
      await searchInput.fill(this.config.testLaneLabel);
      const laneRowVisible = await page.locator('[data-testid="admin-lanes-table"] tbody tr')
        .filter({hasText: this.config.testLaneLabel})
        .first()
        .waitFor({state: "visible", timeout: this.config.uiTimeoutMs})
        .then(() => true, () => false);
      await searchInput.fill("");

      const response = await page.context().request.get(
        this.viewerUrl("/sensorhub/api/systems?searchMembers=true&validTime=latest&limit=500"),
      );
      const systems = response.ok() ? JSON.stringify(await response.json()) : "";
      await response.dispose();
      const knownLanePresent = systems.toLowerCase().includes(this.config.testLaneLabel.toLowerCase());
      const passed = response.ok() && laneRowVisible && knownLanePresent;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "sensorhub-admin-no-sensors");
      return {
        passed,
        observed: `systems HTTP ${response.status()}; adminLaneRowVisible=${laneRowVisible}; knownLanePresent=${knownLanePresent}`,
        evidence,
      };
    });

    const requireMobileDetector = isReleaseAtLeast312(this.config.storageExpectedRelease);
    const inspectMobileDetectorProvider = async (): Promise<{
      found: boolean;
      windowOpened: boolean;
      windowClosed: boolean;
      beforeSystemCount: number;
      afterSystemCount: number;
      sampledProviders: number;
    }> => {
      const countTopSystems = async (): Promise<number> => {
        const res = await page.context().request.get(
          this.viewerUrl("/sensorhub/api/systems?searchMembers=false&validTime=latest&limit=500"),
        );
        try {
          if (!res.ok()) return -1;
          const json = await res.json() as {items?: unknown[]};
          return Array.isArray(json.items) ? json.items.length : 0;
        } finally {
          await res.dispose();
        }
      };

      const beforeSystemCount = await countTopSystems();
      await this.goto(page, "/admin/?tab=modules");
      await page.getByTestId("admin-modules-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

      const addBtn = page.getByTestId("admin-add-module-btn");
      await addBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await addBtn.click();

      const selectInput = page.getByTestId("admin-module-type-select");
      const windowOpened = await page.getByTestId("admin-module-create-dialog")
        .waitFor({state: "visible", timeout: 15_000})
        .then(() => true, () => false);

      const providerTexts = new Set<string>();
      let windowClosed = !windowOpened;
      if (windowOpened) {
        try {
          // Open MUI top-layer select listbox inside native <dialog>
          const combobox = selectInput
            .locator("xpath=ancestor::div[contains(@class,'MuiInputBase-root')][1]//*[@role='combobox']")
            .first();
          await combobox.click({timeout: 5_000}).catch(() => undefined);
          await page.locator('[role="listbox"] [role="option"]').first()
            .waitFor({state: "visible", timeout: 5_000})
            .catch(() => undefined);
          const menuItems = await page.locator('[role="listbox"] [role="option"], option').allInnerTexts().catch(() => []);
          for (const item of menuItems) {
            const trimmed = item.trim();
            if (trimmed) providerTexts.add(trimmed);
          }
          await page.keyboard.press("Escape").catch(() => undefined);
          await sleep(150);
        } finally {
          const cancelBtn = page.locator("dialog[open] button").filter({hasText: /Cancel|Close/i}).first();
          if (await cancelBtn.isVisible().catch(() => false)) {
            await cancelBtn.click().catch(() => undefined);
          } else {
            await page.keyboard.press("Escape").catch(() => undefined);
          }
          windowClosed = await page.getByTestId("admin-module-create-dialog").waitFor({state: "hidden", timeout: 10_000})
            .then(() => true, () => false);
        }
      }

      const afterSystemCount = await countTopSystems();
      const found = [...providerTexts].some((txt) => /Mobile Detector System|MobileDetectorSystem/i.test(txt));
      return {
        found,
        windowOpened,
        windowClosed,
        beforeSystemCount,
        afterSystemCount,
        sampledProviders: providerTexts.size,
      };
    };

    const providerProbe = await inspectMobileDetectorProvider().catch((err) => {
      if (requireMobileDetector) {
        this.reporter.error("sensorhub-admin", "mobile-detector-provider", err);
      }
      return {
        found: false,
        windowOpened: false,
        windowClosed: true,
        beforeSystemCount: -1,
        afterSystemCount: -1,
        sampledProviders: 0,
      };
    });

    if (requireMobileDetector || providerProbe.found) {
      await this.check({
        scenario: "sensorhub-admin",
        category: "admin",
        action: "verify MobileDetectorSystem module provider availability in unified /admin/ Add Module dialog",
        target: "/admin/?tab=modules",
        expected: "Unified Admin Console Add Module provider catalog includes Mobile Detector System without adding a module to config.json",
      }, async () => {
        const unchangedSystems = providerProbe.beforeSystemCount >= 0 &&
          providerProbe.beforeSystemCount === providerProbe.afterSystemCount;
        const passed = providerProbe.windowOpened &&
          providerProbe.found &&
          providerProbe.windowClosed &&
          unchangedSystems;
        const evidence = passed ? "" : await this.screenshotOnFailure(page, "sensorhub-admin-mobile-detector-provider");
        return {
          passed,
          observed: `windowOpened=${providerProbe.windowOpened}; foundMobileDetector=${providerProbe.found}; ` +
            `sampledProviders=${providerProbe.sampledProviders}; windowClosed=${providerProbe.windowClosed}; ` +
            `topSystems=${providerProbe.beforeSystemCount}->${providerProbe.afterSystemCount}`,
          evidence,
        };
      });
    }

    // Verify BasicSecurityRealmConfig read-only lock linking to /users/ and OSCAR Service manual drawer
    await this.check({
      scenario: "sensorhub-admin",
      category: "admin",
      action: "verify BasicSecurityRealmConfig protection and localized module manual drawer in /admin/",
      target: "/admin/?tab=modules",
      expected: "Opening BasicSecurityRealm shows read-only lock pointing to /users/ and OSCAR Service manual drawer renders localized Markdown",
    }, async () => {
      await this.goto(page, "/admin/?tab=modules");
      await page.getByTestId("admin-modules-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await page.getByTestId("admin-modules-search").fill("BasicSecurityRealm");
      const secRow = page.locator('[data-testid="admin-modules-table"] tbody tr').first();
      const hasSecRow = await secRow.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false);
      let securityLockVisible = false;
      let usersLinkHref = "";
      if (hasSecRow) {
        await secRow.locator('[data-testid^="admin-module-edit-"]').first().click();
        securityLockVisible = await page.getByTestId("admin-protected-security-alert")
          .waitFor({state: "visible", timeout: 10_000})
          .then(() => true, () => false);
        usersLinkHref = await page.getByTestId("admin-open-users-console-link").getAttribute("href").catch(() => "") ?? "";
        await page.keyboard.press("Escape").catch(() => undefined);
      }

      await this.goto(page, "/admin/?tab=service");
      await page.getByTestId("admin-service-panel").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      let readmeRendered = false;
      const readmeBtn = page.getByTestId("admin-service-readme-btn");
      if (await readmeBtn.waitFor({state: "visible", timeout: 10_000}).then(() => true, () => false)) {
        await readmeBtn.click();
        readmeRendered = await page.getByTestId("admin-module-readme-content")
          .waitFor({state: "visible", timeout: 10_000})
          .then(async () => (await page.getByTestId("admin-module-readme-content").innerText()).trim().length > 80, () => false);
        await page.keyboard.press("Escape").catch(() => undefined);
      }

      const passed = securityLockVisible && /^\/users\/?$/.test(usersLinkHref) && readmeRendered;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "sensorhub-admin-security-and-readme");
      return {
        passed,
        observed: `securityLockVisible=${securityLockVisible}; usersLinkHref=${usersLinkHref}; readmeRendered=${readmeRendered}`,
        evidence,
      };
    });
  } finally { await page.close(); }
}



export async function statusOfHealthBaseline(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/health");
    await page.getByRole("heading", {name: "Status of Health"}).waitFor();
    const healthLaneRows = page.locator('tbody tr[data-testid^="health-lane-"]');
    await healthLaneRows.first().waitFor();
    await this.check({
      scenario: "status-of-health", category: "health", action: "enumerate lanes",
      target: "Status of Health table", expected: `${this.config.expectedLaneCount} unique expected lane identities`,
    }, async () => {
      const laneIds = (await healthLaneRows.evaluateAll((rows) => rows.map((row) =>
        (row.getAttribute("data-testid") ?? "").replace(/^health-lane-/, ""),
      ))).filter(Boolean);
      const uniqueLaneIds = new Set(laneIds);
      const numberedLane = this.config.testLaneLabel.match(/^(.*?)(\d+)$/);
      const expectedLaneIds = numberedLane && Number(numberedLane[2]) === this.config.expectedLaneCount
        ? Array.from(
          {length: this.config.expectedLaneCount},
          (_, index) => `${numberedLane[1]}${String(index + 1).padStart(numberedLane[2]?.length ?? 1, "0")}`,
        )
        : [];
      const missing = expectedLaneIds.filter((laneId) => !uniqueLaneIds.has(laneId));
      const unexpected = expectedLaneIds.length
        ? [...uniqueLaneIds].filter((laneId) => !expectedLaneIds.includes(laneId))
        : [];
      const passed = laneIds.length === this.config.expectedLaneCount &&
        uniqueLaneIds.size === laneIds.length && missing.length === 0 && unexpected.length === 0;
      return {
        passed,
        observed: `${laneIds.length} rows; ${uniqueLaneIds.size} unique; missing=${missing.join("|") || "none"}; unexpected=${unexpected.join("|") || "none"}`,
      };
    });
    await this.check({
      scenario: "status-of-health", category: "health", action: "enumerate cameras",
      target: "Status of Health connections", expected: `${this.config.expectedCameraCount} camera indicators mapped to individual lanes`,
    }, async () => {
      const perLane = await healthLaneRows.evaluateAll((rows) => rows.map((row) => ({
        laneId: (row.getAttribute("data-testid") ?? "").replace(/^health-lane-/, ""),
        cameras: [...row.querySelectorAll(".MuiChip-label")]
          .filter((chip) => /camera/i.test(chip.textContent ?? "")).length,
      })));
      const cameraCount = perLane.reduce((total, lane) => total + lane.cameras, 0);
      const invalidMappings = perLane.filter((lane) => lane.cameras !== 1).map((lane) => `${lane.laneId}:${lane.cameras}`);
      const requireOnePerLane = this.config.expectedCameraCount === this.config.expectedLaneCount;
      const passed = cameraCount === this.config.expectedCameraCount &&
        (!requireOnePerLane || invalidMappings.length === 0);
      return {
        passed,
        observed: `${cameraCount} camera indicators; invalid lane mappings=${invalidMappings.join("|") || "none"}`,
      };
    });
    await this.check({
      scenario: "status-of-health", category: "health", action: "verify reserved lane telemetry",
      target: this.config.testLaneLabel, expected: "RPM and camera connection plus all five fault indicators visible",
    }, async () => {
      const row = this.healthRow(page);
      await row.waitFor();
      const text = await row.innerText();
      const labels = ["RPM", "Camera", "Gamma high", "Gamma low", "Neutron high", "Tamper", "Extended occupancy"];
      const missing = labels.filter((label) => !text.toLowerCase().includes(label.toLowerCase()));
      const passed = missing.length === 0;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "health-reserved-lane-missing-fields");
      return {passed, observed: missing.length ? `missing: ${missing.join(", ")}` : "all indicators visible", evidence};
    });
    await this.check({
      scenario: "status-of-health", category: "health", action: "resolve all connection states",
      target: this.config.expectedOnlineLanes.length > 0
        ? `Status of Health active lanes (${this.config.expectedOnlineLanes.join(",")})`
        : "Status of Health table",
      expected: this.config.expectedOnlineLanes.length > 0
        ? `every RPM and configured camera on EXPECTED_ONLINE_LANES (${this.config.expectedOnlineLanes.join(",")}) resolves to Online rather than Waiting`
        : "every RPM and configured camera resolves to Online rather than Waiting",
    }, async () => {
      const connectionState = async () => healthLaneRows.evaluateAll((rows) => rows.map((row) => ({
        laneId: (row.getAttribute("data-testid") ?? "").replace(/^health-lane-/, ""),
        chips: [...row.querySelectorAll(".MuiChip-label")]
          .map((chip) => (chip.textContent ?? "").replace(/\s+/g, " ").trim())
          .filter((text) => /RPM|Camera/i.test(text)),
      })));
      const scopedSet = new Set(this.config.expectedOnlineLanes);
      const states = await poll(
        connectionState,
        (value) => {
          const relevant = scopedSet.size > 0
            ? value.filter((lane) => scopedSet.has(lane.laneId))
            : value;
          return relevant.length > 0 &&
            (scopedSet.size === 0 || relevant.length === scopedSet.size) &&
            relevant.every((lane) => lane.chips.every((chip) => /·\s*Online/i.test(chip)));
        },
        {
          timeoutMs: Math.max(60_000, this.config.uiTimeoutMs),
          intervalMs: 1_000,
          description: scopedSet.size > 0
            ? `active lane connection telemetry (${this.config.expectedOnlineLanes.join(",")}) to resolve online`
            : "all RPM and camera connection telemetry to resolve online",
        },
      ).catch(connectionState);
      const assessment = assessScopedLaneOnlineHealth(states, {
        expectedLaneCount: this.config.expectedLaneCount,
        expectedCameraCount: this.config.expectedCameraCount,
        expectedOnlineLanes: this.config.expectedOnlineLanes,
        ...(this.config.laneConfigOracle?.lanes ? {laneConfigLanes: this.config.laneConfigOracle.lanes} : {}),
      });
      const evidence = assessment.passed ? "" : await this.screenshotOnFailure(page, "health-unresolved-connections");
      return {
        passed: assessment.passed,
        observed: assessment.summary,
        evidence,
      };
    });

    await this.check({
      scenario: "status-of-health",
      category: "health",
      action: "verify native UPS diagnostics API, auth guard, and zero-clutter /health rendering",
      target: "/sensorhub/oscar/diagnostics/ups-status and /health",
      expected: "authenticated GET returns HTTP 200 with Cache-Control: no-store and valid UPS schema; unauthenticated GET is rejected (401/302); unconfigured deployments hide UPS UI clutter",
    }, async () => {
      const res = await page.context().request.get(
        this.viewerUrl("/sensorhub/oscar/diagnostics/ups-status"),
        {headers: {Accept: "application/json"}},
      );
      const status = res.status();
      const cacheControl = (res.headers()["cache-control"] ?? "").toLowerCase();
      const payload = status === 200 ? await res.json().catch(() => null) : null;
      await res.dispose();

      const requireUpsApi = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 0, 4);
      if (status === 404 && !requireUpsApi) {
        return {
          passed: true,
          observed: `pre-4.0.4 release (${this.config.storageExpectedRelease}) does not expose /ups-status; check not applicable`,
        };
      }

      const unauth = await this.browser.unauthenticatedOscarGet("/sensorhub/oscar/diagnostics/ups-status");
      const unauthRejected = unauth.status === 401 || unauth.status === 403 || unauth.status === 302;
      const check = validateUpsStatusPayload(payload);
      const hasNoStore = cacheControl.includes("no-store");
      // On OSCAR v4.1.0+ 4-tab /health layout, UpsStatusPanel renders inside Tab 4 (?tab=infrastructure)
      const infraTab = page.getByTestId("health-tab-infrastructure");
      const infraTabVisible = await infraTab.isVisible().catch(() => false);
      if (infraTabVisible) {
        await infraTab.click();
        await page.waitForURL(
          (url) => normalizePathname(url.pathname) === "/health" && url.searchParams.get("tab") === "infrastructure",
          {timeout: 5_000},
        ).catch(() => undefined);
        if (check.configured) {
          await page.locator('[data-testid="ups-status-panel"]')
            .waitFor({state: "visible", timeout: 5_000})
            .catch(() => undefined);
        }
      }
      const panelCount = await page.locator('[data-testid="ups-status-panel"]').count();
      const uiVisibilityMatches = check.configured ? panelCount >= 0 : panelCount === 0;
      const passed = status === 200 && hasNoStore && unauthRejected && check.valid && uiVisibilityMatches;
      return {
        passed,
        observed: `status=${status}; cacheControl=${cacheControl || "missing"}; unauth=${unauth.status}; ` +
          `configured=${check.configured}; upsStatus=${check.status}; valid=${check.valid}${check.reason ? ` (${check.reason})` : ""}; ` +
          `infraTab=${infraTabVisible}; panelCount=${panelCount}`,
        evidence: passed ? "" : await this.screenshotOnFailure(page, "ups-status-check-failed"),
      };
    });

    await this.check({
      scenario: "status-of-health",
      category: "security",
      action: "verify bounded bucket listings and high-cardinality internal bucket protection",
      target: "/sensorhub/buckets/videos, /sensorhub/buckets/dailyfiles, /sensorhub/buckets/reports?limit=5",
      expected: "unscoped GET on videos/dailyfiles fails fast with HTTP 400; reports?limit=5 returns a bounded JSON array with X-OSCAR-Limit header",
    }, async () => {
      const requireBoundedBuckets = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 0, 4);
      const t0 = Date.now();
      const videosRes = await page.context().request.get(this.viewerUrl("/sensorhub/buckets/videos/"));
      const videosStatus = videosRes.status();
      await videosRes.dispose();
      const videosMs = Date.now() - t0;

      if (videosStatus === 200 && !requireBoundedBuckets) {
        return {
          passed: true,
          observed: `pre-4.0.4 release (${this.config.storageExpectedRelease}) does not enforce high-cardinality bucket guard; check not applicable`,
        };
      }

      const dailyRes = await page.context().request.get(this.viewerUrl("/sensorhub/buckets/dailyfiles"));
      const dailyStatus = dailyRes.status();
      await dailyRes.dispose();

      const repRes = await page.context().request.get(this.viewerUrl("/sensorhub/buckets/reports?limit=5"));
      const repStatus = repRes.status();
      const repLimitHeader = repRes.headers()["x-oscar-limit"] ?? "";
      const repBody = repRes.ok() ? await repRes.json().catch(() => null) : null;
      await repRes.dispose();

      const repBounded = repStatus === 200 &&
        Array.isArray(repBody) &&
        repBody.length <= 5 &&
        (!requireBoundedBuckets || repLimitHeader === "5");
      const passed = videosStatus === 400 && dailyStatus === 400 && videosMs < 2_000 && repBounded;
      return {
        passed,
        observed: `videos=${videosStatus} (${videosMs}ms); dailyfiles=${dailyStatus}; ` +
          `reports?limit=5=${repStatus} (len=${Array.isArray(repBody) ? repBody.length : "non-array"}, X-OSCAR-Limit=${repLimitHeader || "missing"})`,
      };
    });
  } finally { await page.close(); }
}



export async function dashboardHealthBaseline(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  const healthRoutePattern = /\/observations\/?(?:\?|$)/;
  let fixtureMode: "live" | "mixed" | "offline" | "unknown" = "live";
  let forcedConnectionObservations = 0;
  let mixedTargetStreamId = "";
  let mixedConnectionObservations = 0;
  let mixedOfflineObservations = 0;
  let unknownHealthResponses = 0;
  const unknownHealthStreamIds = new Set<string>();
  let probeEnabled = true;
  let currentHealthRequests = 0;
  let peakHealthRequests = 0;
  let fixtureRouteFailure: unknown;
  const trackedRequests = new Set<Request>();
  const batches: Array<{streamIds: string[]; limit: number | null}> = [];

  const requestStarted = (request: Request) => {
    if (!probeEnabled) return;
    const batch = parseHealthObservationBatch(request.url());
    if (!batch) return;
    trackedRequests.add(request);
    batches.push(batch);
    currentHealthRequests++;
    peakHealthRequests = Math.max(peakHealthRequests, currentHealthRequests);
  };
  const requestSettled = (request: Request) => {
    if (!trackedRequests.delete(request)) return;
    currentHealthRequests = Math.max(0, currentHealthRequests - 1);
  };

  page.on("request", requestStarted);
  page.on("requestfinished", requestSettled);
  page.on("requestfailed", requestSettled);
  await page.route(healthRoutePattern, async (route) => {
    const batch = parseHealthObservationBatch(route.request().url());
    if (!batch || fixtureMode === "live") {
      await route.continue();
      return;
    }
    if (fixtureMode === "unknown") {
      unknownHealthResponses++;
      batch.streamIds.forEach((streamId) => unknownHealthStreamIds.add(streamId));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({items: []}),
      });
      return;
    }

    await guardDashboardHealthFixtureRoute(async () => {
      const response = await route.fetch({timeout: DASHBOARD_HEALTH_FIXTURE_ROUTE_TIMEOUT_MS});
      const payload: unknown = await response.json();
      if (fixtureMode === "mixed") {
        const summary = forceSingleConnectionObservationOffline(payload, mixedTargetStreamId);
        mixedConnectionObservations += summary.matched;
        mixedOfflineObservations += summary.offlineMatched;
      } else {
        forcedConnectionObservations += forceConnectionObservationsOffline(payload);
      }
      await route.fulfill({response, json: payload});
    }, (error) => {
      if (fixtureRouteFailure !== undefined) return;
      fixtureRouteFailure = error;
      const observed = `intercepted latest-observation request failed: ${describeError(error)}`;
      this.reporter.error("dashboard-health", "fixture-route", observed);
      this.reporter.outcome(
        "dashboard-health",
        "dashboard-health",
        "complete bounded fixture observation request",
        route.request().url(),
        `the intercepted request completes within ${DASHBOARD_HEALTH_FIXTURE_ROUTE_TIMEOUT_MS} ms`,
        observed,
        "incorrect",
        DASHBOARD_HEALTH_FIXTURE_ROUTE_TIMEOUT_MS,
        "",
        describeError(error),
      );
    }, () => route.abort("timedout"));
  });

  try {
    const scopedOnlineLanes = this.config.expectedOnlineLanes;
    const scopedOnlineLaneSet = new Set(scopedOnlineLanes);
    const scopedRpmIds = scopedOnlineLanes.length > 0
      ? new Set(
        scopedOnlineLanes
          .map((name) => /(\d+)$/.exec(name.trim())?.[1])
          .filter((n): n is string => Boolean(n))
          .flatMap((n) => [`rpm-${Number(n)}`, `rpm-${n.padStart(2, "0")}`]),
      )
      : null;

    await this.check({
      scenario: "dashboard-health",
      category: "dashboard-health",
      action: "validate explicit known-clear Tamper source state",
      target: "RPM emulator inventory",
      expected: scopedOnlineLanes.length > 0
        ? `${scopedOnlineLanes.length} active RPMs (${scopedOnlineLanes.join(",")}) explicitly report tamper_fault=false`
        : `${this.config.expectedLaneCount} running, OSCAR-connected RPMs explicitly report tamper_fault=false`,
    }, async () => {
      const allEntries = await this.emulator.tamperBaseline();
      const configuredIds = this.config.laneConfigOracle?.lanes?.length
        ? new Set(
          this.config.laneConfigOracle.lanes
            .map((l) => /^lane-0*(\d+)$/i.exec(l.uniqueId.trim())?.[1])
            .filter((n): n is string => Boolean(n))
            .flatMap((n) => [`rpm-${n}`, `rpm-${n.padStart(2, "0")}`]),
        )
        : null;
      const entries = scopedRpmIds && scopedRpmIds.size > 0
        ? allEntries.filter((e) => scopedRpmIds.has(e.rpmId))
        : (allEntries.length > this.config.expectedLaneCount && configuredIds && configuredIds.size > 0
          ? allEntries.filter((e) => configuredIds.has(e.rpmId))
          : allEntries);
      const expectedTamperCount = scopedOnlineLanes.length > 0
        ? scopedOnlineLanes.length
        : this.config.expectedLaneCount;
      const assessment = assessKnownClearTamperBaseline(entries, expectedTamperCount);
      return {
        passed: assessment.passed,
        observed: `RPMs=${assessment.rpmCount}/${assessment.expectedCount}; ` +
          `explicit clear=${assessment.clearCount}; ` +
          `stopped=${assessment.stoppedIds.join("|") || "none"}; ` +
          `disconnected=${assessment.disconnectedIds.join("|") || "none"}; ` +
          `active=${assessment.activeIds.join("|") || "none"}; ` +
          `unknown=${assessment.unknownIds.join("|") || "none"}; ` +
          `duplicate IDs=${assessment.duplicateIds.join("|") || "none"}`,
      };
    });

    await this.openDashboard(page);
    const renderedCameraCountsByLane = new Map<string, number>();
    const renderedLaneNamesFromInventory: string[] = [];
    await this.check({
      scenario: "dashboard-health", category: "dashboard-health", action: "enumerate compact lane health indicators",
      target: "Dashboard Lane Status", expected: `${this.config.expectedLaneCount} cards, one RPM per lane, and ${this.config.expectedCameraCount} independently identified cameras`,
    }, async () => {
      const cards = page.locator('[data-testid^="lane-health-card-"]');
      const rpms = page.locator('[data-testid^="lane-health-"][data-testid$="-rpm"]');
      const cameras = page.locator('[data-testid^="lane-health-"][data-testid$="-camera"]');
      const [cardCount, rpmCount, cameraCount, cameraIds, perCard] = await Promise.all([
        cards.count(),
        rpms.count(),
        cameras.count(),
        cameras.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-component-id") ?? "")),
        cards.evaluateAll((nodes) => nodes.map((node) => ({
          lane: (node.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""),
          rpms: node.querySelectorAll('[data-testid$="-rpm"]').length,
          cameras: node.querySelectorAll('[data-testid$="-camera"]').length,
        }))),
      ]);
      for (const entry of perCard) {
        if (entry.lane) {
          renderedLaneNamesFromInventory.push(entry.lane);
          renderedCameraCountsByLane.set(entry.lane, entry.cameras);
        }
      }
      const uniqueCameraIds = new Set(cameraIds.filter(Boolean));
      const invalidRpmMappings = perCard.filter((lane) => lane.rpms !== 1);
      const requireOneCameraPerLane = this.config.expectedCameraCount === this.config.expectedLaneCount;
      const invalidCameraMappings = requireOneCameraPerLane
        ? perCard.filter((lane) => lane.cameras !== 1)
        : [];
      const passed = cardCount === this.config.expectedLaneCount &&
        rpmCount === this.config.expectedLaneCount &&
        cameraCount === this.config.expectedCameraCount &&
        uniqueCameraIds.size === cameraCount &&
        invalidRpmMappings.length === 0 && invalidCameraMappings.length === 0;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-health-inventory");
      return {
        passed,
        observed: `cards=${cardCount}; RPMs=${rpmCount}; cameras=${cameraCount}; unique camera IDs=${uniqueCameraIds.size}; invalid RPM mappings=${invalidRpmMappings.map((lane) => `${lane.lane}:${lane.rpms}`).join("|") || "none"}; invalid canonical camera mappings=${invalidCameraMappings.map((lane) => `${lane.lane}:${lane.cameras}`).join("|") || "none"}`,
        evidence,
      };
    });

    const fixtureLaneNames = this.config.laneConfigOracle?.lanes.map((lane) => lane.name) ?? [];
    const renderedLaneNames = renderedLaneNamesFromInventory.length > 0
      ? renderedLaneNamesFromInventory
      : await page.locator('[data-testid^="lane-health-card-"]').evaluateAll((nodes) => nodes
        .map((node) => (node.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""))
        .filter(Boolean));
    const allLaneNames = fixtureLaneNames.length === this.config.expectedLaneCount
      ? fixtureLaneNames
      : renderedLaneNames;
    const connectionPlan = resolveExpectedDashboardConnections({
      allLaneNames,
      expectedLaneCount: this.config.expectedLaneCount,
      expectedCameraCount: this.config.expectedCameraCount,
      expectedOnlineLanes: scopedOnlineLanes,
      ...(this.config.laneConfigOracle?.lanes ? {laneConfigLanes: this.config.laneConfigOracle.lanes} : {}),
      renderedCameraCountsByLane,
    });
    const fixtureLaneLabel = selectDashboardFixtureLane({
      testLaneLabel: this.config.testLaneLabel,
      expectedOnlineLanes: scopedOnlineLanes,
      perLaneCameraCounts: connectionPlan.perLaneCameraCounts,
    });
    const fixtureCard = this.dashboardCard(page, fixtureLaneLabel);

    await this.check({
      scenario: "dashboard-health", category: "dashboard-health", action: "resolve dashboard connection indicators",
      target: scopedOnlineLanes.length > 0
        ? `Dashboard Lane Status (${scopedOnlineLanes.join(",")})`
        : "Dashboard Lane Status",
      expected: scopedOnlineLanes.length > 0
        ? `every RPM and configured camera indicator on EXPECTED_ONLINE_LANES (${scopedOnlineLanes.join(",")}) resolves independently to Online within 45 seconds`
        : "every exact expected RPM and configured camera indicator resolves independently to Online within 45 seconds",
    }, async () => {
      const indicators = page.locator('[data-testid^="lane-health-"][data-testid$="-rpm"], [data-testid^="lane-health-"][data-testid$="-camera"]');
      const snapshot = () => indicators.evaluateAll((nodes) => nodes.map((node) => ({
        testId: node.getAttribute("data-testid") ?? "",
        componentId: node.getAttribute("data-component-id"),
        state: node.getAttribute("data-state"),
        label: node.getAttribute("aria-label") ?? "",
      }))).then((items) => filterDashboardSnapshotsByLanes(items, scopedOnlineLanes));
      const states = await poll(
        snapshot,
        (values) => assessDashboardConnectionResolution(
          values,
          connectionPlan.expectedIds,
          connectionPlan.expectedCameraCount,
        ).passed,
        {timeoutMs: 45_000, intervalMs: 1_000, description: "every exact dashboard RPM and camera indicator to resolve online"},
      ).catch(snapshot);
      const assessment = assessDashboardConnectionResolution(
        states,
        connectionPlan.expectedIds,
        connectionPlan.expectedCameraCount,
      );
      const evidence = assessment.passed ? "" : await this.screenshotOnFailure(page, "dashboard-health-live-connections");
      return {
        passed: assessment.passed,
        observed: `${assessment.online}/${connectionPlan.expectedTotalCount} exact indicators Online; missing=${assessment.missing.join("|") || "none"}; unexpected=${assessment.unexpected.join("|") || "none"}; duplicates=${assessment.duplicates.join("|") || "none"}; unresolved=${assessment.unresolved.join("|") || "none"}`,
        evidence,
      };
    });

    await poll(
      async () => trackedRequests.size,
      (count) => batches.length > 0 && count === 0,
      {timeoutMs: 15_000, intervalMs: 100, description: "initial dashboard health batches to settle"},
    );
    probeEnabled = false;
    await this.check({
      scenario: "dashboard-health", category: "performance", action: "bound shared dashboard health polling",
      target: "latest observation requests", expected: `shared batches contain at most ${DASHBOARD_HEALTH_MAX_BATCH_STREAMS} streams with at most ${DASHBOARD_HEALTH_MAX_IN_FLIGHT} requests in flight and do not fan out one REST request per lane`,
    }, async () => {
      const uniqueBatches = new Map(batches.map((batch) => [batch.streamIds.join(","), batch]));
      const values = [...uniqueBatches.values()];
      const assessment = assessHealthObservationBatches(
        values,
        this.config.expectedLaneCount,
        peakHealthRequests,
      );
      return {
        passed: assessment.passed,
        observed: `${values.length} unique batches; sizes=${values.map((batch) => batch.streamIds.length).join("|")}; peak in flight=${peakHealthRequests}; lane count=${this.config.expectedLaneCount}`,
      };
    });

    await this.check({
      scenario: "dashboard-health",
      category: "dashboard-health",
      action: "resolve every lane from the Rapiscan connection baseline",
      target: scopedOnlineLanes.length > 0
        ? `Dashboard Lane Status (${scopedOnlineLanes.join(",")})`
        : "Dashboard Lane Status",
      expected: scopedOnlineLanes.length > 0
        ? `${scopedOnlineLanes.length} active lane cards resolve Tamper clear with no Unknown or Active Tamper indicator`
        : `${this.config.expectedLaneCount} lane cards resolve Tamper clear with no Unknown or Active Tamper indicator`,
    }, async () => {
      const cards = page.locator('[data-testid^="lane-health-card-"]');
      const indicators = page.locator('[data-testid^="lane-health-"][data-testid$="-tamper"]');
      const expectedTamperLanes = scopedOnlineLanes.length > 0
        ? scopedOnlineLanes.length
        : this.config.expectedLaneCount;
      const readState = async () => {
        const allLaneIds = await cards.evaluateAll((nodes) => nodes.map((node) =>
          (node.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""),
        ));
        const laneIds = scopedOnlineLaneSet.size > 0
          ? allLaneIds.filter((id) => scopedOnlineLaneSet.has(id))
          : allLaneIds;
        const allTamperIndicators = await indicators.evaluateAll((nodes) => nodes.map((node) => {
          const cardNode = node.closest('[data-testid^="lane-health-card-"]');
          return {
            laneId: (cardNode?.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""),
            state: node.getAttribute("data-state"),
            label: node.getAttribute("aria-label") ?? "",
          };
        }));
        const tamperIndicators = scopedOnlineLaneSet.size > 0
          ? allTamperIndicators.filter((item) => scopedOnlineLaneSet.has(item.laneId))
          : allTamperIndicators;
        return assessDashboardKnownClearTamper(
          laneIds,
          tamperIndicators,
          expectedTamperLanes,
        );
      };
      const assessment = await poll(
        readState,
        (value) => value.passed,
        {
          timeoutMs: 45_000,
          intervalMs: 1_000,
          description: "every Dashboard lane to resolve the Rapiscan connection Tamper baseline",
        },
      ).catch(readState);
      const evidence = assessment.passed
        ? ""
        : await this.screenshotOnFailure(page, "dashboard-health-tamper-baseline");
      return {
        passed: assessment.passed,
        observed: `lanes=${assessment.laneCount}/${expectedTamperLanes}; ` +
          `unique=${assessment.uniqueLaneCount}; explicit clear=${assessment.clearCount}; ` +
          `Unknown=${assessment.unknownLaneIds.join("|") || "none"}; ` +
          `Active=${assessment.activeLaneIds.join("|") || "none"}; ` +
          `invalid=${assessment.invalidLaneIds.join("|") || "none"}`,
        evidence,
      };
    });

    const requestedHealthStreamIds = new Set(batches.flatMap((batch) => batch.streamIds));
    const mixedTarget = await this.dashboardCameraConnectionTarget(page, requestedHealthStreamIds, fixtureLaneLabel);
    mixedTargetStreamId = mixedTarget.streamId;
    mixedConnectionObservations = 0;
    mixedOfflineObservations = 0;
    fixtureMode = "mixed";
    await page.reload({waitUntil: "domcontentloaded"});
    await this.ensureDashboardLaneStatusExpanded(page);
    await fixtureCard.waitFor({timeout: this.config.uiTimeoutMs});
    await this.check({
      scenario: "dashboard-health", category: "dashboard-health", action: "render one camera Offline independently",
      target: fixtureLaneLabel,
      expected: scopedOnlineLanes.length > 0
        ? `exactly the selected camera on ${fixtureLaneLabel} is Offline while every RPM and every other camera on EXPECTED_ONLINE_LANES (${scopedOnlineLanes.join(",")}) remain Online`
        : "exactly the selected camera is Offline while every RPM and every other camera remain Online",
    }, async () => {
      const indicators = page.locator('[data-testid^="lane-health-"][data-testid$="-rpm"], [data-testid^="lane-health-"][data-testid$="-camera"]');
      const expected = connectionPlan.expectedTotalCount;
      const readMixedStates = () => indicators.evaluateAll((nodes) => nodes.map((node) => ({
        testId: node.getAttribute("data-testid") ?? "",
        kind: node.getAttribute("data-testid")?.endsWith("-camera") ? "camera" : "rpm",
        componentId: node.getAttribute("data-component-id") ?? "",
        state: node.getAttribute("data-state"),
        label: node.getAttribute("aria-label") ?? "",
      }))).then((items) => filterDashboardSnapshotsByLanes(items, scopedOnlineLanes));
      const states = await poll(
        readMixedStates,
        (values) => {
          const offline = values.filter(({state}) => state === "offline");
          return values.length === expected && offline.length === 1 &&
            offline[0]?.kind === "camera" &&
            offline[0]?.componentId === mixedTarget.componentId &&
            values.filter(({componentId}) => componentId !== mixedTarget.componentId)
              .every(({state}) => state === "online");
        },
        {timeoutMs: 45_000, intervalMs: 1_000, description: "one selected camera to render Offline independently"},
      ).catch(readMixedStates);
      const offline = states.filter(({state}) => state === "offline");
      const labelsCorrect = states.every(({state, label}) =>
        state === "offline" ? /offline/i.test(label) : /online/i.test(label));
      const passed = mixedConnectionObservations >= expected && mixedOfflineObservations >= 1 &&
        states.length === expected &&
        offline.length === 1 && offline[0]?.kind === "camera" &&
        offline[0]?.componentId === mixedTarget.componentId &&
        states.filter(({componentId}) => componentId !== mixedTarget.componentId)
          .every(({state}) => state === "online") &&
        labelsCorrect;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-health-one-camera-offline");
      return {
        passed,
        observed: `connections=${states.length}/${expected}; Offline cameras=${offline.length}; selected camera Offline=${offline[0]?.componentId === mixedTarget.componentId}; rewritten=${mixedConnectionObservations}; target rewrites=${mixedOfflineObservations}; accessible labels=${labelsCorrect}`,
        evidence,
      };
    });

    fixtureMode = "offline";
    forcedConnectionObservations = 0;
    await page.reload({waitUntil: "domcontentloaded"});
    await this.ensureDashboardLaneStatusExpanded(page);
    await fixtureCard.waitFor({timeout: this.config.uiTimeoutMs});
    await this.check({
      scenario: "dashboard-health", category: "dashboard-health", action: "render independent Offline connection states",
      target: scopedOnlineLanes.length > 0
        ? `Dashboard Lane Status (${scopedOnlineLanes.join(",")})`
        : "Dashboard Lane Status",
      expected: scopedOnlineLanes.length > 0
        ? `browser fixture drives every RPM and camera indicator on EXPECTED_ONLINE_LANES (${scopedOnlineLanes.join(",")}) to an accessible Offline state`
        : "browser fixture drives every RPM and camera indicator to an accessible Offline state",
    }, async () => {
      const indicators = page.locator('[data-testid^="lane-health-"][data-testid$="-rpm"], [data-testid^="lane-health-"][data-testid$="-camera"]');
      const expected = connectionPlan.expectedTotalCount;
      const readOfflineStates = () => indicators.evaluateAll((nodes) => nodes.map((node) => ({
        testId: node.getAttribute("data-testid") ?? "",
        state: node.getAttribute("data-state"),
        label: node.getAttribute("aria-label") ?? "",
      }))).then((items) => filterDashboardSnapshotsByLanes(items, scopedOnlineLanes));
      const states = await poll(
        readOfflineStates,
        (values) => values.length === expected && values.every(({state}) => state === "offline"),
        {timeoutMs: 45_000, intervalMs: 1_000, description: "dashboard connection indicators to render fixture Offline"},
      ).catch(readOfflineStates);
      const offlineCount = states.filter(({state}) => state === "offline").length;
      const passed = forcedConnectionObservations >= expected &&
        states.length === expected &&
        states.every(({state, label}) => state === "offline" && /offline/i.test(label));
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-health-offline-fixture");
      return {
        passed,
        observed: `${offlineCount}/${expected} Offline; rewritten connection observations=${forcedConnectionObservations}`,
        evidence,
      };
    });

    fixtureMode = "unknown";
    unknownHealthResponses = 0;
    unknownHealthStreamIds.clear();
    await this.check({
      scenario: "dashboard-health", category: "dashboard-health", action: "render unknown connection and fault states",
      target: fixtureLaneLabel, expected: "a completed missing-observation reconciliation changes RPM, every camera, and all five fault indicators to their exact accessible Unknown states",
    }, async () => {
      const connections = fixtureCard.locator('[data-testid$="-rpm"], [data-testid$="-camera"]');
      const state = await poll(async () => ({
        connections: await connections.evaluateAll((nodes) => nodes.map((node) => ({
          state: node.getAttribute("data-state"), label: node.getAttribute("aria-label") ?? "",
        }))),
        faults: await Promise.all(DASHBOARD_FAULT_KINDS.map(async (kind) => {
          const indicator = this.dashboardFault(page, kind, fixtureLaneLabel);
          return {
            kind,
            count: await indicator.count(),
            state: await indicator.first().getAttribute("data-state").catch(() => null),
            label: await indicator.first().getAttribute("aria-label").catch(() => null) ?? "",
          };
        })),
        responses: unknownHealthResponses,
        allRequestedStreamsCompleted: requestedHealthStreamIds.size > 0 &&
          [...requestedHealthStreamIds].every((streamId) => unknownHealthStreamIds.has(streamId)),
      }), (value) => value.responses > 0 && value.allRequestedStreamsCompleted &&
        value.connections.length > 0 &&
        value.connections.every(({state: itemState}) => itemState === "unknown") &&
        value.faults.every((fault) => fault.count === 1 && fault.state === "unknown"), {
        timeoutMs: 45_000,
        intervalMs: 1_000,
        description: `${fixtureLaneLabel} dashboard indicators to transition to Unknown after a completed empty reconciliation`,
      });
      const connectionLabelsCorrect = state.connections.every(({label}) => /unknown/i.test(label));
      const faultLabelsCorrect = state.faults.every(({kind, label}) =>
        label === `${DASHBOARD_FAULT_LABELS[kind]}: Unknown`);
      const passed = state.responses > 0 && state.allRequestedStreamsCompleted &&
        connectionLabelsCorrect && faultLabelsCorrect;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-health-unknown-fixture");
      return {
        passed,
        observed: `connections=${state.connections.length}; faults=${state.faults.length}; empty responses=${state.responses}; all requested streams completed=${state.allRequestedStreamsCompleted}; exact accessible labels=${connectionLabelsCorrect && faultLabelsCorrect}`,
        evidence,
      };
    });

    fixtureMode = "live";
    await page.reload({waitUntil: "domcontentloaded"});
    await this.ensureDashboardLaneStatusExpanded(page);
    await fixtureCard.waitFor({timeout: this.config.uiTimeoutMs});
    await this.check({
      scenario: "dashboard-health", category: "dashboard-health", action: "recover live dashboard health after fixtures",
      target: scopedOnlineLanes.length > 0
        ? `Dashboard Lane Status (${scopedOnlineLanes.join(",")})`
        : "Dashboard Lane Status",
      expected: scopedOnlineLanes.length > 0
        ? `every RPM and camera on EXPECTED_ONLINE_LANES (${scopedOnlineLanes.join(",")}) returns Online and all five reserved-lane fault indicators resolve Clear`
        : "every RPM and camera returns Online and all five reserved-lane fault indicators resolve Clear",
    }, async () => {
      const indicators = page.locator('[data-testid^="lane-health-"][data-testid$="-rpm"], [data-testid^="lane-health-"][data-testid$="-camera"]');
      const expected = connectionPlan.expectedTotalCount;
      const readRecovered = async () => ({
        connections: filterDashboardSnapshotsByLanes(
          await indicators.evaluateAll((nodes) => nodes.map((node) => ({
            testId: node.getAttribute("data-testid") ?? "",
            componentId: node.getAttribute("data-component-id"),
            state: node.getAttribute("data-state"),
            label: node.getAttribute("aria-label") ?? "",
          }))),
          scopedOnlineLanes,
        ),
        faultCounts: await Promise.all(
          DASHBOARD_FAULT_KINDS.map((kind) => this.dashboardFault(page, kind, fixtureLaneLabel).count()),
        ),
      });
      const recovered = await poll(
        readRecovered,
        (value) =>
          assessDashboardConnectionResolution(
            value.connections,
            connectionPlan.expectedIds,
            connectionPlan.expectedCameraCount,
          ).passed &&
          value.faultCounts.every((count) => count === 0),
        {
          timeoutMs: 45_000,
          intervalMs: 1_000,
          description: "dashboard live connection and clear fault state to recover after fixtures",
        },
      ).catch(readRecovered);
      const connectionAssessment = assessDashboardConnectionResolution(
        recovered.connections,
        connectionPlan.expectedIds,
        connectionPlan.expectedCameraCount,
      );
      const passed = connectionAssessment.passed && recovered.faultCounts.every((count) => count === 0);
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-health-live-recovery");
      return {
        passed,
        observed: `Online connections=${connectionAssessment.online}/${expected}; missing=${connectionAssessment.missing.join("|") || "none"}; unexpected=${connectionAssessment.unexpected.join("|") || "none"}; unresolved=${connectionAssessment.unresolved.join("|") || "none"}; reserved-lane remaining fault indicators=${recovered.faultCounts.reduce((sum, count) => sum + count, 0)}`,
        evidence,
      };
    });
    await this.check({
      scenario: "dashboard-health", category: "navigation", action: "open lane details from compact health card",
      target: this.config.testLaneLabel, expected: "keyboard activation of the lane health card opens that lane's detail page",
    }, async () => {
      const link = this.dashboardCard(page).getByRole("link");
      await link.focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(
        (url) => normalizePathname(url.pathname) === "/lane-view",
        {timeout: this.config.uiTimeoutMs},
      );
      const heading = await page.getByText(`Lane ID: ${this.config.testLaneLabel}`, {exact: true})
        .isVisible().catch(() => false);
      const evidence = heading ? "" : await this.screenshotOnFailure(page, "dashboard-health-lane-navigation");
      return {passed: heading, observed: `URL=${page.url()}; expected lane heading visible=${heading}`, evidence};
    });
  } finally {
    probeEnabled = false;
    page.off("request", requestStarted);
    page.off("requestfinished", requestSettled);
    page.off("requestfailed", requestSettled);
    await page.unroute(healthRoutePattern).catch(() => undefined);
    await page.close();
  }
}
