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
import {
  assessCertificateSha256Provenance,
  assessCoachActiveLabPersistence,
  assessDistinctSpotlightLabels,
  assessFreshSandboxBootProgress,
  assessLab13LaneViewNavigation,
  assessPresenceSecurityChecks,
  assessSharedPresenceTeardown,
  assessSharedSandboxPresenceSnapshot,
  assessTrainingCompletionPdf,
  assessWelcomePrimerAndFourTrackLayout,
  hasSandboxPresenceFeature,
  isV430Release,
  isV439AcademyRelease,
  isV464Release,
  type SandboxActiveStatusPayload,
  type SandboxPresenceSnapshot,
} from "../academy-oracles.js";
import {execFileAsync, scopedViewIndicatorLocator, ProbeResult, CheckMetadata, ReportCase, ExportedAlarmArtifacts, GeneratedAlarmMedia, MAX_RETAINED_CATALOG_BYTES, parseBoundedJson, parseBoundedEventApiJson, directJournalInventoryValid, DashboardConnectionKind, DashboardConnectionState, DashboardFaultKind, DASHBOARD_FAULT_KINDS, DASHBOARD_FAULT_LABELS, REGRESSION_MEDIA_RETENTION, REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS, REGRESSION_ARCHIVE_RESOURCES, PARQUET_PRIMARY_OUTPUT_NAMES_3_11, PARQUET_PRIMARY_OUTPUT_NAMES_3_12, PARQUET_PRIMARY_OUTPUT_NAMES_4_0, LIVE_ONLY_OUTPUT_NAMES_4_0, PARQUET_PRIMARY_OUTPUT_NAMES, isReleaseAtLeast40, isRelease312, isReleaseAtLeast312, expectedParquetPrimaryOutputNames, expectedLiveOnlyOutputNames, parquetPrimaryOutputNamesMatchRelease, REGRESSION_ARCHIVE_POLICY, SHIPPING_STORAGE_POLICY, isVisible, CargoUffSmbFallbackConfig, buildCargoUffRestorePayload, CargoUffInitialIndexingValidationResult, validateCargoUffInitialIndexingContract} from "./helpers.js";
import type {ScenarioRunnerHost} from "./index.js";



export async function trainingSandbox(this: ScenarioRunnerHost): Promise<void> {
  const capabilityMeta: CheckMetadata = {
    scenario: "training-sandbox",
    category: "training-sandbox",
    action: "verify OSCAR 3.11.3+ ephemeral Hands-On Training Sandbox capability",
    target: "oscar-sandbox.sh",
    expected: "SSH storage probe resolves oscar-sandbox.sh on target host",
  };
  if (this.config.trainingSandboxWorkflow === "disabled") {
    this.skip(capabilityMeta, "TRAINING_SANDBOX_WORKFLOW=disabled");
    return;
  }

  const sshConfigured = Boolean(
    this.config.oscarSshTarget && this.config.oscarReleaseDirectory && this.config.storageTargetAcknowledgement,
  );
  if (!sshConfigured) {
    if (this.config.trainingSandboxWorkflow === "auto") {
      this.skip(capabilityMeta, "SSH storage probe is not configured for training-sandbox (auto)");
    } else {
      this.reporter.outcome(
        capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
        capabilityMeta.expected, "SSH storage probe not configured", "incorrect", 0,
      );
    }
    return;
  }

  const probe = this.alarmMediaProbe ?? this.createStorageProbe();
  let beforeSnap = await probe.sandboxIsolationSnapshot();
  if (!beforeSnap.sandboxScriptPresent) {
    if (this.config.trainingSandboxWorkflow === "auto") {
      this.skip(capabilityMeta, "oscar-sandbox.sh is absent on pre-3.11.3 build (auto)");
    } else {
      this.reporter.outcome(
        capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
        capabilityMeta.expected, "oscar-sandbox.sh missing", "incorrect", 0,
      );
    }
    return;
  }

  if (beforeSnap.sandboxContainerCount > 0 || beforeSnap.sandboxVolumeCount > 0) {
    await probe.sandboxStop();
    beforeSnap = await probe.sandboxIsolationSnapshot();
  }

  this.reporter.outcome(
    capabilityMeta.scenario, capabilityMeta.category, capabilityMeta.action, capabilityMeta.target,
    capabilityMeta.expected,
    `present=true; preConfigSha=${beforeSnap.stateConfigSha256.slice(0, 12)}`,
    "correct", 0,
  );

  const opPage = await this.browser.oscarPage();
  const browserInstance = opPage.context().browser();
  if (!browserInstance) {
    await opPage.close();
    throw new Error("Playwright browser instance unavailable for training-sandbox");
  }

  const sandboxPort = 8444;
  const parsedOpUrl = new URL(this.config.oscarBaseUrl);
  const sandboxBaseUrl = `https://${parsedOpUrl.hostname}:${sandboxPort}`;

  try {
    await this.check({
      scenario: "training-sandbox",
      category: "sandbox-launch",
      action: "start isolated ephemeral oscar-sandbox stack on :8444",
      target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`,
      expected: "oscar.sh sandbox start brings up gateway+oscar+postgres healthy while operational :443 stays sandboxMode=false",
    }, async () => {
      await probe.sandboxStart(sandboxPort, 15);
      const opRes = await opPage.context().request.get(
        this.viewerUrl("/sensorhub/oscar/sandbox/active"),
        {headers: {Accept: "application/json"}},
      );
      const opBody = opRes.ok() ? (await opRes.json()) as {sandboxMode?: boolean} : {};
      await opRes.dispose();
      const passed = opBody.sandboxMode === false;
      return {
        passed,
        observed: `sandboxStarted=true; operationalSandboxMode=${String(opBody.sandboxMode)}`,
      };
    });

    if (isOsc40PlusRelease(this.config.storageExpectedRelease)) {
      await this.check({
        scenario: "training-sandbox",
        category: "sandbox-pg19-layout",
        action: "verify OSCAR 4.0+ Training Sandbox PostgreSQL 19 versioned PGDATA and zero anonymous Docker volumes",
        target: "oscar-sandbox-postgres",
        expected: "sandbox postgres runs PG >= 19 with PGDATA=/var/lib/postgresql/<major>/docker, named sandbox_pg on /var/lib/postgresql, zero anonymous volumes, and no /var/lib/postgresql tmpfs mask",
      }, async () => {
        const layout = await probe.sandboxRuntimeLayout();
        return {
          passed: sandboxRuntimeLayoutIsSafe40Plus(layout),
          observed: JSON.stringify(layout),
        };
      });
    }

    const sbCtx = await browserInstance.newContext({
      viewport: {width: 1920, height: 1080},
      ignoreHTTPSErrors: true,
      httpCredentials: {
        username: this.config.oscarUsername,
        password: this.config.oscarPassword,
      },
    });
    const sbPage = await sbCtx.newPage();
    try {
      await sbPage.goto(`${sandboxBaseUrl}/`, {waitUntil: "domcontentloaded", timeout: this.config.uiTimeoutMs});
      const loginUser = sbPage.getByLabel("Username");
      if (await loginUser.isVisible({timeout: 4_000}).catch(() => false)) {
        await loginUser.fill(this.config.oscarUsername);
        await sbPage.getByLabel("Password").fill(this.config.oscarPassword);
        await Promise.all([
          sbPage.waitForURL((u) => !u.pathname.startsWith("/login"), {timeout: 25_000}),
          sbPage.getByRole("button", {name: "Sign in", exact: true}).click(),
        ]);
      }

      await sbPage.getByTestId("navbar-sandbox-indicator").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      if (!(await sbPage.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
        await sbPage.getByTestId("navbar-training-coach-toggle").click();
      }
      await sbPage.getByTestId("training-coach-dock").waitFor({state: "visible", timeout: 10_000});

      const requireV439Academy = isV439AcademyRelease(this.config.storageExpectedRelease);
      const detectedTrackBtnCount = await sbPage.locator('[data-testid^="training-track-btn-"]').count();
      const verifyV439Academy = requireV439Academy || detectedTrackBtnCount >= 4;

      const selectTrainingTrack = async (trackBtn: ReturnType<typeof sbPage.locator>): Promise<void> => {
        await trackBtn.click();
        const confirmBtn = sbPage.getByTestId("training-track-switch-confirm-btn");
        if (await confirmBtn.waitFor({state: "visible", timeout: 1_500}).then(() => true).catch(() => false)) {
          await confirmBtn.click();
          await sbPage.getByTestId("training-track-switch-confirm").waitFor({state: "hidden", timeout: 15_000}).catch(() => {});
        }
        await sbPage.waitForFunction(
          () => {
            const btns = Array.from(document.querySelectorAll('[data-testid^="training-track-btn-"]'));
            return btns.length > 0 && btns.every((b) => !(b as HTMLButtonElement).disabled);
          },
          {timeout: 15_000},
        ).catch(() => {});
      };

      if (verifyV439Academy) {
        await this.check({
          scenario: "training-sandbox",
          category: "fresh-boot-zero-auto-verify-and-primer",
          action: "verify fresh sandbox boots with 0 completed/verified labs, renders 3-step Welcome Primer, and exposes all 4 curriculum tracks",
          target: `${sandboxBaseUrl}/`,
          expected: "0/N completed labs on fresh boot (zero premature auto-verification), visible 3-step Welcome Primer, and 4 tracks (Operator Core, Supervisor Core, Admin Core, Optional Specialty)",
        }, async () => {
          // Wait briefly for initial /sandbox/active hydration so any premature auto-check regression manifests.
          await sbPage.waitForTimeout(1_500);

          const freshMetrics = await sbPage.evaluate(() => {
            const progressWrap = document.querySelector('[data-testid="training-track-progress"]');
            const progressEl = progressWrap?.querySelector("progress") as HTMLProgressElement | null;
            const metaSpans = progressWrap
              ? Array.from(progressWrap.querySelectorAll(".oscar-coach-progress-meta span"))
                .map((el) => (el.textContent || "").trim())
                .filter(Boolean)
              : [];
            const trackProgressText = metaSpans[0] ?? (progressWrap?.textContent || "").trim();
            const overallProgressText = metaSpans[1] ?? "";
            const chips = Array.from(document.querySelectorAll('[data-testid^="training-lab-chip-"]'));
            let verifiedOrCompletedChipCount = 0;
            for (const chip of chips) {
              const cls = chip.className || "";
              const hasCheckIcon = Boolean(
                chip.querySelector('[data-testid="CheckCircleRoundedIcon"], [data-testid="CheckCircleIcon"], svg[data-testid*="Check"]'),
              );
              if (cls.includes("MuiChip-colorSuccess") || cls.includes("MuiChip-colorInfo") || hasCheckIcon) {
                verifiedOrCompletedChipCount += 1;
              }
            }
            const activeLabStatusText = (
              document.querySelector('[data-testid="training-active-lab-status"]')?.textContent || ""
            ).trim();

            const dock = document.querySelector('[data-testid="training-coach-dock"]');
            const primerEl = dock?.querySelector(
              '[data-testid="training-welcome-primer"], [data-testid="training-coach-welcome-primer"], [data-testid="training-coach-primer"], [data-testid="coach-welcome-primer"], [data-testid*="primer"], [data-testid*="welcome"]',
            ) ?? null;
            let primerVisible = false;
            let primerStepCount = 0;
            if (primerEl) {
              const rect = primerEl.getBoundingClientRect();
              primerVisible = rect.width > 0 && rect.height > 0;
              const explicitSteps = primerEl.querySelectorAll(
                '.oscar-coach-welcome-step, [data-testid^="training-primer-step-"], [data-testid^="training-welcome-step-"], [data-testid^="coach-primer-step-"], [data-testid*="-step-"], li',
              ).length;
              primerStepCount = explicitSteps;
              if (primerStepCount < 3) {
                const txt = primerEl.textContent || "";
                const numbered = txt.match(/(?:^|\s)[123][.):\s]/g);
                if (numbered && numbered.length > primerStepCount) {
                  primerStepCount = numbered.length;
                }
              }
            }

            const trackButtons = Array.from(document.querySelectorAll('[data-testid^="training-track-btn-"]')).map(
              (btn) => {
                const htmlBtn = btn as HTMLElement;
                const childParts = Array.from(btn.children)
                  .map((c) => (c.textContent || "").trim())
                  .filter(Boolean);
                const rawLabel = (htmlBtn.innerText || childParts.join(" ") || btn.textContent || "");
                return {
                  testId: btn.getAttribute("data-testid") || "",
                  label: rawLabel.replace(/\s+/g, " ").trim(),
                };
              },
            );

            return {
              trackProgressValue: progressEl ? Number(progressEl.value) : -1,
              trackProgressText,
              overallProgressText,
              verifiedOrCompletedChipCount,
              activeLabStatusText,
              primerVisible,
              primerStepCount,
              trackButtons,
            };
          });

          const bootProgress = assessFreshSandboxBootProgress({
            trackProgressValue: freshMetrics.trackProgressValue,
            trackProgressText: freshMetrics.trackProgressText,
            ...(freshMetrics.overallProgressText ? {overallProgressText: freshMetrics.overallProgressText} : {}),
            verifiedOrCompletedChipCount: freshMetrics.verifiedOrCompletedChipCount,
            activeLabStatusText: freshMetrics.activeLabStatusText,
          });
          const primerAndTracks = assessWelcomePrimerAndFourTrackLayout({
            primerVisible: freshMetrics.primerVisible,
            primerStepCount: freshMetrics.primerStepCount,
            trackButtons: freshMetrics.trackButtons,
          });

          const passed = bootProgress.passed && primerAndTracks.passed;
          const evidence = passed
            ? ""
            : await this.screenshotOnFailure(sbPage, "training-sandbox-fresh-boot-primer-failed");
          return {
            passed,
            observed: `boot=[${bootProgress.summary}] | primerAndTracks=[${primerAndTracks.summary}]`,
            evidence,
          };
        });

        await this.check({
          scenario: "training-sandbox",
          category: "v439-academy-ux-correctness",
          action: "verify Lab 1.3 /lane-view binds DemoLane01 with zero 'Lane ID: null', sup-health renders 4 distinct spotlight labels, and Lab 1.4 persists across /event-details navigation",
          target: `${sandboxBaseUrl}/lane-view, sup-health spotlights, and /event-details`,
          expected: "Lab 1.3 loads DemoLane01 without 'Lane ID: null'; sup-health renders 4 distinct spotlight labels; navigating to /event-details from Lab 1.4 keeps Lab 1.4 active instead of resetting to Lab 1.1",
        }, async () => {
          // 1. Lab 1.3 -> Go to Lab Page -> /lane-view DemoLane01 (zero "Lane ID: null")
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-operator"));
          const lab13Chip = sbPage.getByTestId("training-lab-chip-op-lane-map");
          if (await lab13Chip.isVisible().catch(() => false)) {
            await lab13Chip.click();
          } else {
            await sbPage.locator('[data-testid^="training-lab-chip-"]').filter({hasText: /^1\.3\b/}).first().click();
          }
          await sbPage.getByTestId("training-open-lab-page").click();
          await sbPage.waitForURL((u) => u.pathname.includes("/lane-view"), {timeout: 12_000}).catch(() => {});
          await sbPage.waitForFunction(
            () => (document.body?.innerText || "").toLowerCase().includes("demolane01"),
            {timeout: 10_000},
          ).catch(() => {});
          const lab13Url = sbPage.url();
          const lab13PageText = await sbPage.evaluate(() => document.body?.innerText || "");
          const lab13Assessment = assessLab13LaneViewNavigation({
            navigatedUrl: lab13Url,
            pageText: lab13PageText,
            expectedLaneName: "DemoLane01",
          });

          // 2. Supervisor Subsystem Health (sup-health) renders 4 distinct spotlight labels
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-supervisor"));
          const supHealthChip = sbPage.getByTestId("training-lab-chip-sup-health");
          if (await supHealthChip.isVisible().catch(() => false)) {
            await supHealthChip.click();
          } else {
            await sbPage.locator('[data-testid^="training-lab-chip-"]').filter({hasText: /Subsystem Health/i}).first().click();
          }
          await sbPage.getByTestId("training-active-lab-card").waitFor({state: "visible", timeout: 8_000});
          const spotlightLabels = await sbPage
            .locator('[data-testid="training-active-lab-card"] [data-testid="training-spotlight-btn"], [data-testid="training-active-lab-card"] [data-testid^="training-spotlight-btn-"]')
            .allInnerTexts();
          const spotlightAssessment = assessDistinctSpotlightLabels({
            labId: "sup-health",
            labels: spotlightLabels,
            expectedCount: 4,
          });

          // 3. Coach Active-Lab Persistence: select Lab 1.4 -> navigate to /event-details -> Lab 1.4 stays active
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-operator"));
          const lab14Chip = sbPage.getByTestId("training-lab-chip-op-2");
          let beforeLabId = "op-2";
          if (await lab14Chip.isVisible().catch(() => false)) {
            await lab14Chip.click();
          } else {
            const fallback14 = sbPage.locator('[data-testid^="training-lab-chip-"]').filter({hasText: /^1\.4\b/}).first();
            beforeLabId = (await fallback14.getAttribute("data-testid").catch(() => ""))?.replace("training-lab-chip-", "") ?? "";
            await fallback14.click();
          }
          const beforeBadgeText = (
            await sbPage.locator('[data-testid="training-active-lab-card"] .MuiChip-label').first().innerText().catch(() => "")
          ).trim();

          await sbPage.goto(`${sandboxBaseUrl}/event-details`, {
            waitUntil: "domcontentloaded",
            timeout: this.config.uiTimeoutMs,
          });
          await sbPage.getByTestId("navbar-sandbox-indicator").waitFor({state: "visible", timeout: this.config.uiTimeoutMs}).catch(() => {});
          if (!(await sbPage.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
            await sbPage.getByTestId("navbar-training-coach-toggle").click().catch(() => {});
          }
          const coachVisibleAfterNav = await sbPage
            .getByTestId("training-coach-dock")
            .waitFor({state: "visible", timeout: 10_000})
            .then(() => true)
            .catch(() => false);
          const afterBadgeText = coachVisibleAfterNav
            ? (await sbPage.locator('[data-testid="training-active-lab-card"] .MuiChip-label').first().innerText().catch(() => "")).trim()
            : "";
          const afterLabId = coachVisibleAfterNav
            ? await sbPage.evaluate(() => {
              const filled = document.querySelector(
                '[data-testid^="training-lab-chip-"].MuiChip-filled, [data-testid^="training-lab-chip-"].MuiChip-colorPrimary',
              );
              const tid = filled?.getAttribute("data-testid") || "";
              return tid.startsWith("training-lab-chip-") ? tid.slice("training-lab-chip-".length) : "";
            })
            : "";

          const persistenceAssessment = assessCoachActiveLabPersistence({
            expectedLabBadge: "1.4",
            forbiddenResetBadge: "1.1",
            beforeBadgeText,
            ...(beforeLabId ? {beforeLabId} : {}),
            navigatedPathname: new URL(sbPage.url()).pathname,
            afterBadgeText,
            ...(afterLabId ? {afterLabId} : {}),
            coachVisibleAfterNav,
          });

          const passed = lab13Assessment.passed && spotlightAssessment.passed && persistenceAssessment.passed;
          const evidence = passed
            ? ""
            : await this.screenshotOnFailure(sbPage, "training-sandbox-v439-ux-correctness-failed");
          return {
            passed,
            observed: `lab13=[${lab13Assessment.summary}] | spotlights=[${spotlightAssessment.summary}] | persistence=[${persistenceAssessment.summary}]`,
            evidence,
          };
        });
      }

      await this.check({
        scenario: "training-sandbox",
        category: "operator-academy-lab",
        action: "verify Training Coach dock auto-navigates / -> /event-log on NORM Code 9999 injection, displays Code 9999 row, and emits zero preload warnings",
        target: `${sandboxBaseUrl}/`,
        expected: "sandboxMode=true, archiveEnabled=false, onlineLaneCount>=1, auto-navigation to /event-log, visible Code 9999 row, and zero link preload warnings",
      }, async () => {
        const preloadWarnings: string[] = [];
        const onConsole = (msg: {text(): string}) => {
          const t = msg.text();
          if (t.includes("was preloaded using link preload")) {
            preloadWarnings.push(t);
          }
        };
        sbPage.on("console", onConsole);
        try {
          await sbPage.goto(`${sandboxBaseUrl}/`, {waitUntil: "domcontentloaded", timeout: this.config.uiTimeoutMs});
          await sbPage.getByTestId("navbar-sandbox-indicator").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          if (!(await sbPage.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
            await sbPage.getByTestId("navbar-training-coach-toggle").click();
          }
          await sbPage.getByTestId("training-coach-dock").waitFor({state: "visible", timeout: 10_000});
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-operator"));
          await sbPage.getByTestId("training-lab-chip-op-3").click();
          await sbPage.waitForURL((u) => u.pathname.includes("/event-log"), {timeout: 10_000});

          // Track staging triggers an initial 4.1s gamma_alarm on DemoLane01; if that pass is still
          // active when the NORM button is clicked, /sandbox/inject legitimately returns HTTP 409
          // ("An occupancy pass is already in progress"). Retry the button click until HTTP 200.
          let injectAccepted = false;
          for (let attempt = 1; attempt <= 6; attempt++) {
            const injectRespPromise = sbPage
              .waitForResponse(
                (resp) =>
                  resp.url().includes("/sensorhub/oscar/sandbox/inject") &&
                  resp.request().method() === "POST",
                {timeout: 8_000},
              )
              .catch(() => null);
            await sbPage.getByTestId("training-inject-norm_eml").click();
            const injectResp = await injectRespPromise;
            if (injectResp && injectResp.ok()) {
              injectAccepted = true;
              break;
            }
            if (injectResp && injectResp.status() === 409 && attempt < 6) {
              await sbPage.waitForTimeout(1_500);
              continue;
            }
            if (!injectResp && attempt < 6) {
              await sbPage.waitForTimeout(1_000);
              continue;
            }
            break;
          }

          let activeJson: {
            sandboxMode?: boolean;
            archiveEnabled?: boolean;
            verification?: {onlineLaneCount?: number; emlCode9999Count?: number};
          } = {};
          const deadline = Date.now() + 25_000;
          while (Date.now() < deadline) {
            const r = await sbCtx.request.get(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`, {
              headers: {Accept: "application/json"},
            });
            if (r.ok()) {
              activeJson = await r.json();
            }
            await r.dispose();
            if ((activeJson.verification?.emlCode9999Count ?? 0) >= 1) {
              break;
            }
            await sbPage.waitForTimeout(1_000);
          }

          await sbPage.waitForFunction(
            () => {
              const txt = document.body?.innerText || "";
              return txt.includes("9999") && txt.includes("EML Non-Threat");
            },
            {timeout: 10_000},
          ).catch(() => {});
          const bodyTxt = await sbPage.evaluate(() => document.body?.innerText || "");
          const visibleCode9999 = bodyTxt.includes("9999") && bodyTxt.includes("EML Non-Threat");
          const navigatedToEventLog = sbPage.url().includes("/event-log");

          const passed =
            injectAccepted &&
            activeJson.sandboxMode === true &&
            activeJson.archiveEnabled === false &&
            (activeJson.verification?.onlineLaneCount ?? 0) >= 1 &&
            (activeJson.verification?.emlCode9999Count ?? 0) >= 1 &&
            navigatedToEventLog &&
            visibleCode9999 &&
            preloadWarnings.length === 0;
          const evidence = passed ? "" : await this.screenshotOnFailure(sbPage, "training-sandbox-operator-lab-failed");
          return {
            passed,
            observed: `injectAccepted=${injectAccepted}; sandboxMode=${String(activeJson.sandboxMode)}; archiveEnabled=${String(activeJson.archiveEnabled)}; onlineLanes=${activeJson.verification?.onlineLaneCount ?? 0}; emlCode9999=${activeJson.verification?.emlCode9999Count ?? 0}; navigatedToEventLog=${navigatedToEventLog}; visibleCode9999=${visibleCode9999}; preloadWarnings=${preloadWarnings.length}`,
            evidence,
          };
        } finally {
          sbPage.off("console", onConsole);
        }
      });

      await this.check({
        scenario: "training-sandbox",
        category: "certificate-and-admin-split",
        action: "verify watermarked PDF Completion Record export quality and Track 3 native React Split-Pane Admin Console",
        target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/certificate`,
        expected: verifyV439Academy
          ? "certificate PDF starts with %PDF-, >= 4 KiB, contains TRAINING SANDBOX — NON-OPERATIONAL, omits stale OSCAR 4.0.0 and raw Markdown backticks, and Track 3 opens native React Admin Console split-pane (0 legacy iframes)"
          : "certificate endpoint returns valid PDF >= 4 KiB with TRAINING SANDBOX — NON-OPERATIONAL watermark and Track 3 opens native React Admin Console split-pane",
      }, async () => {
        const certRes = await sbCtx.request.post(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/certificate`, {
          headers: {
            "X-Requested-With": "XMLHttpRequest",
            "Content-Type": "application/json",
          },
          data: {
            traineeName: "Regression Operator",
            completedLabs: [
              {
                trackId: "operator",
                labId: "1.3",
                title: "Live Lane `DemoLane01` & NORM (Code 9999)",
                status: "verified",
              },
            ],
          },
        });
        const certStatus = certRes.status();
        const certContentDisposition = certRes.headers()["content-disposition"] ?? null;
        const certSha256Header = certRes.headers()["x-oscar-certificate-sha256"] ?? null;
        const certBytes = certRes.ok() ? await certRes.body() : Buffer.alloc(0);
        await certRes.dispose();

        let certExtractedText = "";
        if (certBytes.length >= 5 && certBytes.subarray(0, 5).toString("ascii") === "%PDF-") {
          const pdfParser = new PDFParse({data: certBytes});
          try {
            const parsed = await pdfParser.getText();
            certExtractedText = parsed.text ?? "";
          } finally {
            await pdfParser.destroy();
          }
        }
        const pdfAssessment = assessTrainingCompletionPdf({
          httpStatus: certStatus,
          contentDisposition: certContentDisposition,
          pdfBytes: certBytes,
          extractedText: certExtractedText,
          requireNoStale400Version: verifyV439Academy,
          requireNoMarkdownBackticks: verifyV439Academy,
          expectedSubstrings: ["Regression Operator", "DemoLane01"],
        });
        const verifyV464Cert =
          isV464Release(this.config.storageExpectedRelease) || Boolean(certSha256Header);
        const shaAssessment = verifyV464Cert
          ? assessCertificateSha256Provenance({
            headerDigest: certSha256Header,
            extractedPdfText: certExtractedText,
          })
          : null;

        await selectTrainingTrack(sbPage.getByTestId("training-track-btn-administrator"));
        const splitBtn = sbPage.getByTestId("training-toggle-split-admin");
        await splitBtn.waitFor({state: "visible", timeout: 15_000});
        await splitBtn.click();
        await sbPage.getByTestId("sandbox-split-admin-shell").waitFor({state: "visible", timeout: 15_000});
        const nativeContainerVisible = await sbPage.getByTestId("sandbox-admin-native-container")
          .waitFor({state: "visible", timeout: 15_000})
          .then(() => true, () => false);
        const embeddedWorkspaceVisible = await sbPage.getByTestId("admin-workspace-sandbox")
          .waitFor({state: "visible", timeout: 15_000})
          .then(() => true, () => false);
        const legacyIframeCount = await sbPage.locator('[data-testid="sandbox-admin-iframe"], iframe[src*="/sensorhub/admin"]').count();
        const splitAdminReady = nativeContainerVisible && embeddedWorkspaceVisible && legacyIframeCount === 0;

        // In v4.3.9 4-track layout, WebRelay lab (adm-5) may reside in either Admin Core or Optional Specialty.
        let adm5Chip = sbPage.getByTestId("training-lab-chip-adm-5");
        if (!(await adm5Chip.isVisible().catch(() => false))) {
          const specialtyTrackBtn = sbPage
            .locator('[data-testid^="training-track-btn-"]:not([data-testid="training-track-btn-operator"]):not([data-testid="training-track-btn-supervisor"]):not([data-testid="training-track-btn-administrator"])')
            .first();
          if (await specialtyTrackBtn.isVisible().catch(() => false)) {
            await selectTrainingTrack(specialtyTrackBtn);
            adm5Chip = sbPage.getByTestId("training-lab-chip-adm-5");
          }
        }
        await adm5Chip.click();
        await sbPage.waitForURL((u) => u.pathname.includes("/health"), {timeout: 10_000});
        const stageWebRelayRespPromise = sbPage
          .waitForResponse(
            (resp) =>
              resp.url().includes("/sensorhub/oscar/sandbox/inject") &&
              resp.request().method() === "POST",
            {timeout: 12_000},
          )
          .catch(() => null);
        await sbPage.getByTestId("training-inject-stage_webrelay_demo").click();
        await stageWebRelayRespPromise;
        // v4.6.5+ mastery gate: staging the loopback WebRelay alone no longer auto-verifies Lab S.4;
        // open Lane Lights & Sound and pulse a relay coil if not already Auto-Verified (v4.6.4 fallback).
        const alreadyVerifiedAdm5 = await sbPage
          .waitForFunction(
            () => {
              const el = document.querySelector('[data-testid="training-active-lab-status"]');
              return Boolean(el && /Auto-Verified/i.test(el.textContent || ""));
            },
            {timeout: 2_500},
          )
          .then(() => true)
          .catch(() => false);
        if (!alreadyVerifiedAdm5) {
          const openWebRelayBtn = sbPage
            .locator('[data-testid^="webrelay-open-lane-"], [data-testid="webrelay-open-header-btn"]')
            .first();
          await openWebRelayBtn.waitFor({state: "visible", timeout: 12_000});
          await openWebRelayBtn.click();
          const pulseGammaBtn = sbPage.getByTestId("webrelay-btn-pulse-gamma");
          await pulseGammaBtn.waitFor({state: "visible", timeout: 12_000});
          await sbPage
            .waitForFunction(
              () => {
                const btn = document.querySelector('[data-testid="webrelay-btn-pulse-gamma"]') as HTMLButtonElement | null;
                return Boolean(btn && !btn.disabled);
              },
              {timeout: 10_000},
            )
            .catch(() => {});
          const controlRespPromise = sbPage
            .waitForResponse(
              (resp) => resp.url().includes("/webrelay/control") && resp.request().method() === "POST",
              {timeout: 10_000},
            )
            .catch(() => null);
          await pulseGammaBtn.click();
          await controlRespPromise;
          await sbPage.getByTestId("webrelay-btn-close").click().catch(() => {});
        }
        await sbPage.waitForFunction(
          () => {
            const el = document.querySelector('[data-testid="training-active-lab-status"]');
            return Boolean(el && /Auto-Verified/i.test(el.textContent || ""));
          },
          {timeout: 15_000},
        );
        const lab35Verified = true;

        const passed = pdfAssessment.passed && (shaAssessment ? shaAssessment.passed : true) && splitAdminReady && lab35Verified;
        const evidence = passed ? "" : await this.screenshotOnFailure(sbPage, "training-sandbox-admin-split-failed");
        return {
          passed,
          observed: `pdf=[${pdfAssessment.summary}]${shaAssessment ? `; certSha=[${shaAssessment.summary}]` : ""}; nativeAdminSplit=${nativeContainerVisible}; embeddedWorkspace=${embeddedWorkspaceVisible}; legacyIframes=${legacyIframeCount}; lab35WebRelayVerified=${lab35Verified}`,
          evidence,
        };
      });

      if (isV464Release(this.config.storageExpectedRelease)) {
        await this.check({
          scenario: "training-sandbox",
          category: "v464-ups-health-mystery-drills",
          action: "verify v4.6.4 UPS power-loss drill, Supervisor deterministic 24h health demo seeder, and Blind Mystery Alarm Triage grading",
          target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/inject`,
          expected: "UPS drill flips ups-status onBattery=true then restores false; seed_health_demo returns 200; mystery_triage + /mystery-grade returns drillId, revealedScenario, and rationale",
        }, async () => {
          // 1. Optional Specialty -> Lab S.9 UPS Power-Loss Drill
          const specialtyBtn = sbPage.getByTestId("training-track-btn-specialty");
          await selectTrainingTrack(specialtyBtn);
          await sbPage.getByTestId("training-lab-chip-spec-ups-offline").click();
          await sbPage.getByTestId("training-inject-ups_on_battery").click();
          await sbPage.waitForFunction(
            () => {
              const el = document.querySelector('[data-testid="training-active-lab-status"]');
              return Boolean(el && /Auto-Verified/i.test(el.textContent || ""));
            },
            {timeout: 15_000},
          );
          const upsOnBattRes = await sbCtx.request.get(`${sandboxBaseUrl}/sensorhub/oscar/diagnostics/ups-status`, {
            headers: {Accept: "application/json"},
          });
          const upsOnBattJson = upsOnBattRes.ok() ? ((await upsOnBattRes.json()) as {onBattery?: boolean}) : null;
          await upsOnBattRes.dispose();
          const upsOnBatteryOk = upsOnBattJson?.onBattery === true;

          await sbPage.getByTestId("training-inject-ups_restore").click();
          await sbPage.waitForTimeout(800);
          const upsRestoredRes = await sbCtx.request.get(`${sandboxBaseUrl}/sensorhub/oscar/diagnostics/ups-status`, {
            headers: {Accept: "application/json"},
          });
          const upsRestoredJson = upsRestoredRes.ok() ? ((await upsRestoredRes.json()) as {onBattery?: boolean}) : null;
          await upsRestoredRes.dispose();
          const upsRestoredOk = upsRestoredJson?.onBattery === false;

          // 2. Supervisor Core -> sup-health -> Seed 24h Health Demo
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-supervisor"));
          await sbPage.getByTestId("training-lab-chip-sup-health").click();
          const healthSeedRespPromise = sbPage
            .waitForResponse(
              (resp) =>
                resp.url().includes("/sensorhub/oscar/sandbox/inject") &&
                resp.request().method() === "POST",
              {timeout: 12_000},
            )
            .catch(() => null);
          await sbPage.getByTestId("training-inject-seed_health_demo").click();
          const healthSeedResp = await healthSeedRespPromise;
          const healthSeedOk = Boolean(healthSeedResp && healthSeedResp.ok());

          // 3. Operator Core -> op-2 -> Blind Mystery Alarm Triage launch & grade
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-operator"));
          await sbPage.getByTestId("training-lab-chip-op-2").click();
          await sbPage.getByTestId("training-mystery-drill-card").waitFor({state: "visible", timeout: 10_000});

          let mysteryLaunchOk = false;
          for (let attempt = 1; attempt <= 5; attempt++) {
            const launchRespPromise = sbPage
              .waitForResponse(
                (resp) =>
                  resp.url().includes("/sensorhub/oscar/sandbox/inject") &&
                  resp.request().method() === "POST",
                {timeout: 10_000},
              )
              .catch(() => null);
            await sbPage.getByTestId("training-inject-mystery_triage").click();
            const launchResp = await launchRespPromise;
            if (launchResp && launchResp.ok()) {
              mysteryLaunchOk = true;
              break;
            }
            if (launchResp && launchResp.status() === 409 && attempt < 5) {
              await sbPage.waitForTimeout(1_500);
              continue;
            }
            break;
          }

          let mysteryGradeOk = false;
          let mysteryScenario = "";
          if (mysteryLaunchOk) {
            const gradeBtn = sbPage.getByTestId("training-mystery-grade-btn");
            await gradeBtn.waitFor({state: "visible", timeout: 10_000});
            // v4.6.5+ Mystery Triage starts with neutral empty placeholders and disables grading
            // until both dropdowns are chosen and the ~4s simulated transit completes.
            const codeSelect = sbPage.getByTestId("training-mystery-code-select");
            if (await codeSelect.isVisible().catch(() => false)) {
              const secondarySelect = sbPage.getByTestId("training-mystery-secondary-select");
              const isGradeDisabled = await gradeBtn.isDisabled().catch(() => false);
              if (isGradeDisabled) {
                await codeSelect.click();
                const codeOpt = sbPage.locator('[role="option"][data-value="4"]').first();
                await codeOpt.waitFor({state: "visible", timeout: 5_000});
                await codeOpt.click();
                if (await secondarySelect.isVisible().catch(() => false)) {
                  await secondarySelect.click();
                  const secOpt = sbPage.locator('[role="option"][data-value="NONE"]').first();
                  await secOpt.waitFor({state: "visible", timeout: 5_000});
                  await secOpt.click();
                }
              }
            }
            await sbPage.waitForFunction(
              () => {
                const btn = document.querySelector('[data-testid="training-mystery-grade-btn"]') as HTMLButtonElement | null;
                return Boolean(btn && !btn.disabled);
              },
              {timeout: 15_000},
            );
            const gradeRespPromise = sbPage
              .waitForResponse(
                (resp) =>
                  resp.url().includes("/sensorhub/oscar/sandbox/mystery-grade") &&
                  resp.request().method() === "POST",
                {timeout: 10_000},
              )
              .catch(() => null);
            await gradeBtn.click();
            const gradeResp = await gradeRespPromise;
            if (gradeResp && gradeResp.ok()) {
              const gradeJson = (await gradeResp.json().catch(() => null)) as {
                drillId?: string;
                revealedScenario?: string;
                rationale?: string;
              } | null;
              mysteryScenario = String(gradeJson?.revealedScenario ?? "");
              mysteryGradeOk = Boolean(
                gradeJson &&
                typeof gradeJson.drillId === "string" &&
                gradeJson.drillId.length > 0 &&
                mysteryScenario.length > 0 &&
                typeof gradeJson.rationale === "string" &&
                gradeJson.rationale.length > 0,
              );
            }
          }
          const mysteryResultVisible = await sbPage
            .getByTestId("training-mystery-grade-result")
            .waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);

          const passed =
            upsOnBatteryOk &&
            upsRestoredOk &&
            healthSeedOk &&
            mysteryLaunchOk &&
            mysteryGradeOk &&
            mysteryResultVisible;
          const evidence = passed
            ? ""
            : await this.screenshotOnFailure(sbPage, "training-sandbox-v464-drills-failed");
          return {
            passed,
            observed: `upsOnBattery=${upsOnBatteryOk}; upsRestored=${upsRestoredOk}; healthSeed=${healthSeedOk}; mysteryLaunch=${mysteryLaunchOk}; mysteryGrade=${mysteryGradeOk}(${mysteryScenario || "none"}); mysteryResultVisible=${mysteryResultVisible}`,
            evidence,
          };
        });
      }

      if (isOsc40PlusRelease(this.config.storageExpectedRelease)) {
        const expect411Plus = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 1);
        const expectedSupCount = expect411Plus ? 6 : 5;
        const expectedTotalLabs = 8 + expectedSupCount + 9;
        await this.check({
          scenario: "training-sandbox",
          category: expect411Plus ? "guided-academy-23-labs" : "guided-academy-22-labs",
          action: verifyV439Academy
            ? `verify holistic ${expectedTotalLabs}+ lab 4-track Guided Academy UX: role scope, native progress bar, Key Terms accordion, Common Pitfalls, and Release Channels lab`
            : `verify holistic ${expectedTotalLabs}-lab (8/${expectedSupCount}/9) Guided Academy UX: role scope, native progress bar, Key Terms accordion, Common Pitfalls, and Lab 3.9 Release Channels`,
          target: `${sandboxBaseUrl}/`,
          expected: verifyV439Academy
            ? `4 curriculum tracks expose >= ${expectedTotalLabs} total labs with >= 1 lab per track, role scope + native <progress> + pitfalls + expandable Key Terms <dl> render cleanly, and Release Channels lab covers Release Channels`
            : `tracks expose 8 Operator + ${expectedSupCount} Supervisor + 9 Administrator labs, role scope + native <progress> + pitfalls + expandable Key Terms <dl> render cleanly, and Lab 3.9 covers Release Channels and 4.0.0+ upgrades`,
        }, async () => {
          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-operator"));
          const opCount = await sbPage.locator('[data-testid^="training-lab-chip-"]').count();
          const roleScopeVisible = await sbPage.getByTestId("training-track-role-scope").isVisible();
          const nativeProgressVisible = (await sbPage.locator('[data-testid="training-track-progress"] progress').count()) >= 1;
          const pitfallsVisible = await sbPage.getByTestId("training-coach-pitfalls").isVisible();

          const keyTermsDetails = sbPage.getByTestId("training-coach-key-terms");
          const keyTermsVisible = await keyTermsDetails.isVisible();
          if (keyTermsVisible && !(await keyTermsDetails.evaluate((el) => (el as HTMLDetailsElement).open))) {
            await keyTermsDetails.locator("summary").click();
          }
          const keyTermsDtCount = await keyTermsDetails.locator("dl dt").count();

          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-supervisor"));
          const supCount = await sbPage.locator('[data-testid^="training-lab-chip-"]').count();

          await selectTrainingTrack(sbPage.getByTestId("training-track-btn-administrator"));
          const admCount = await sbPage.locator('[data-testid^="training-lab-chip-"]').count();

          let specialtyCount = 0;
          const specialtyTrackBtn = sbPage
            .locator('[data-testid^="training-track-btn-"]:not([data-testid="training-track-btn-operator"]):not([data-testid="training-track-btn-supervisor"]):not([data-testid="training-track-btn-administrator"])')
            .first();
          const hasSpecialtyTrack = await specialtyTrackBtn.isVisible().catch(() => false);
          if (hasSpecialtyTrack) {
            await selectTrainingTrack(specialtyTrackBtn);
            specialtyCount = await sbPage.locator('[data-testid^="training-lab-chip-"]').count();
          }

          // Locate adm-lifecycle across Admin Core and Optional Specialty tracks.
          let lifecycleChip = sbPage.getByTestId("training-lab-chip-adm-lifecycle");
          if (!(await lifecycleChip.isVisible().catch(() => false))) {
            await selectTrainingTrack(sbPage.getByTestId("training-track-btn-administrator"));
            lifecycleChip = sbPage.getByTestId("training-lab-chip-adm-lifecycle");
          }
          await lifecycleChip.click();
          const dockText = await sbPage.getByTestId("training-coach-dock").innerText();
          const lifecycleCoversChannels = verifyV439Academy
            ? /Release Channel/i.test(dockText)
            : /Release Channel/i.test(dockText) && /4\.0\.0/i.test(dockText);

          const totalLabCount = opCount + supCount + admCount + specialtyCount;
          const countsOk = verifyV439Academy
            ? hasSpecialtyTrack && opCount >= 1 && supCount >= 1 && admCount >= 1 && specialtyCount >= 1 && totalLabCount >= expectedTotalLabs
            : opCount === 8 && supCount === expectedSupCount && admCount === 9;

          const passed =
            countsOk &&
            roleScopeVisible &&
            nativeProgressVisible &&
            pitfallsVisible &&
            keyTermsVisible &&
            keyTermsDtCount >= 2 &&
            lifecycleCoversChannels;
          const evidence = passed ? "" : await this.screenshotOnFailure(sbPage, `training-sandbox-${expectedTotalLabs}-labs-failed`);
          return {
            passed,
            observed: `labCounts=${opCount}/${supCount}/${admCount}${hasSpecialtyTrack ? `/${specialtyCount}` : ""} (total=${totalLabCount}); roleScope=${roleScopeVisible}; progress=${nativeProgressVisible}; pitfalls=${pitfallsVisible}; keyTermsDt=${keyTermsDtCount}; lifecycleChannels=${lifecycleCoversChannels}`,
            evidence,
          };
        });
      }

      // v4.3.0+ Built-In Shared Sandbox 2-Browser Presence Awareness (ORNL/oscar#187 Part A).
      // Feature-detected from GET /sensorhub/oscar/sandbox/active so v4.2.0 deployments without
      // /sensorhub/oscar/sandbox/presence never break.
      let presenceProbePayload: SandboxActiveStatusPayload | undefined;
      const presenceProbeRes = await sbCtx.request.get(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`, {
        headers: {Accept: "application/json"},
      });
      if (presenceProbeRes.ok()) {
        presenceProbePayload = (await presenceProbeRes.json()) as SandboxActiveStatusPayload;
      }
      await presenceProbeRes.dispose();

      const presenceSupported = hasSandboxPresenceFeature(presenceProbePayload);
      if (!presenceSupported && isV430Release(this.config.storageExpectedRelease)) {
        await this.check({
          scenario: "training-sandbox",
          category: "shared-presence-capability",
          action: "verify OSCAR 4.3.0+ Training Sandbox exposes presence snapshot on /sensorhub/oscar/sandbox/active",
          target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`,
          expected: "GET /sensorhub/oscar/sandbox/active includes presence object on v4.3.0+ builds",
        }, async () => ({
          passed: false,
          observed: `presencePresent=false; release=${this.config.storageExpectedRelease}`,
        }));
      } else if (presenceSupported) {
        await sbPage.goto(`${sandboxBaseUrl}/`, {waitUntil: "domcontentloaded", timeout: this.config.uiTimeoutMs});
        await sbPage.getByTestId("navbar-sandbox-indicator").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
        if (!(await sbPage.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
          await sbPage.getByTestId("navbar-training-coach-toggle").click();
        }
        await sbPage.getByTestId("training-coach-dock").waitFor({state: "visible", timeout: 10_000});

        const sbCtx2 = await browserInstance.newContext({
          viewport: {width: 1920, height: 1080},
          ignoreHTTPSErrors: true,
          httpCredentials: {
            username: this.config.oscarUsername,
            password: this.config.oscarPassword,
          },
        });
        let sbCtx2Closed = false;
        const sbPage2 = await sbCtx2.newPage();
        try {
          await sbPage2.goto(`${sandboxBaseUrl}/`, {waitUntil: "domcontentloaded", timeout: this.config.uiTimeoutMs});
          const loginUser2 = sbPage2.getByLabel("Username");
          if (await loginUser2.isVisible({timeout: 4_000}).catch(() => false)) {
            await loginUser2.fill(this.config.oscarUsername);
            await sbPage2.getByLabel("Password").fill(this.config.oscarPassword);
            await Promise.all([
              sbPage2.waitForURL((u) => !u.pathname.startsWith("/login"), {timeout: 25_000}),
              sbPage2.getByRole("button", {name: "Sign in", exact: true}).click(),
            ]);
          }
          await sbPage2.getByTestId("navbar-sandbox-indicator").waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

          await this.check({
            scenario: "training-sandbox",
            category: "shared-presence-two-browsers",
            action: "verify 2 isolated sandbox contexts trigger shared presence snapshot (activeBrowsers>=2), navbar badge, and Training Coach shared-presence alert",
            target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`,
            expected: "presence.activeBrowsers>=2, presence.sessionMode='shared', navbar-sandbox-presence-badge visible, and coach-shared-presence-alert visible",
          }, async () => {
            let latestStatus: SandboxActiveStatusPayload = {};
            const deadline = Date.now() + 20_000;
            while (Date.now() < deadline) {
              const r = await sbCtx.request.get(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`, {
                headers: {Accept: "application/json"},
              });
              if (r.ok()) {
                latestStatus = (await r.json()) as SandboxActiveStatusPayload;
              }
              await r.dispose();
              if ((latestStatus.presence?.activeBrowsers ?? 0) >= 2) {
                break;
              }
              await sbPage.waitForTimeout(750);
            }

            const snapAssessment = assessSharedSandboxPresenceSnapshot(latestStatus, {
              expectedMinBrowsers: 2,
              expectedUsername: this.config.oscarUsername,
              expectSessionMode: "shared",
            });

            const badgeVisible = await sbPage
              .getByTestId("navbar-sandbox-presence-badge")
              .waitFor({state: "visible", timeout: 15_000})
              .then(() => true)
              .catch(() => false);
            if (!(await sbPage.getByTestId("training-coach-dock").isVisible().catch(() => false))) {
              await sbPage.getByTestId("navbar-training-coach-toggle").click().catch(() => {});
            }
            const alertVisible = await sbPage
              .getByTestId("coach-shared-presence-alert")
              .waitFor({state: "visible", timeout: 10_000})
              .then(() => true)
              .catch(() => false);

            const passed = snapAssessment.passed && badgeVisible && alertVisible;
            const evidence = passed
              ? ""
              : await this.screenshotOnFailure(sbPage, "training-sandbox-shared-presence-failed");
            return {
              passed,
              observed: `${snapAssessment.summary}; badgeVisible=${badgeVisible}; coachAlertVisible=${alertVisible}`,
              evidence,
            };
          });

          await this.check({
            scenario: "training-sandbox",
            category: "shared-presence-security-and-operational-isolation",
            action: "verify POST /sensorhub/oscar/sandbox/presence enforces CSRF (403), tabId validation (400), server-derived username, and operational :443 isolation (403)",
            target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/presence`,
            expected: "missing CSRF -> 403, invalid tabId -> 400, spoofed username ignored, live :443 GET /active -> sandboxMode=false without presence, live :443 POST /presence -> 403",
          }, async () => {
            const spoofedUsername = "spoofed-evil-admin";
            const spoofTabId = "regression-spoof-probe-01";

            const noCsrfRes = await sbCtx.request.post(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/presence`, {
              headers: {"Content-Type": "application/json", Accept: "application/json"},
              data: {tabId: "regression-csrf-probe-01", activeTrack: "operator"},
            });
            const missingCsrfStatus = noCsrfRes.status();
            await noCsrfRes.dispose();

            const badTabRes = await sbCtx.request.post(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/presence`, {
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
                "X-Requested-With": "XMLHttpRequest",
              },
              data: {tabId: "bad!", activeTrack: "operator"},
            });
            const invalidTabIdStatus = badTabRes.status();
            await badTabRes.dispose();

            const spoofRes = await sbCtx.request.post(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/presence`, {
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
                "X-Requested-With": "XMLHttpRequest",
              },
              data: {tabId: spoofTabId, username: spoofedUsername, activeTrack: "operator"},
            });
            const spoofPostStatus = spoofRes.status();
            const spoofSnapshot = spoofRes.ok()
              ? ((await spoofRes.json()) as SandboxPresenceSnapshot)
              : null;
            await spoofRes.dispose();

            // Clean up synthetic probe tab immediately so activeBrowsers reflects only real browser contexts.
            const leaveProbeRes = await sbCtx.request.post(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/presence`, {
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
                "X-Requested-With": "XMLHttpRequest",
              },
              data: {tabId: spoofTabId, activeTrack: "operator", leaving: true},
            });
            await leaveProbeRes.dispose();

            const opActiveRes = await opPage.context().request.get(
              this.viewerUrl("/sensorhub/oscar/sandbox/active"),
              {headers: {Accept: "application/json"}},
            );
            const operationalActiveStatus = opActiveRes.status();
            const operationalActiveBody = opActiveRes.ok()
              ? ((await opActiveRes.json()) as Record<string, unknown>)
              : null;
            await opActiveRes.dispose();

            const opPresenceRes = await opPage.context().request.post(
              this.viewerUrl("/sensorhub/oscar/sandbox/presence"),
              {
                headers: {
                  "Content-Type": "application/json",
                  Accept: "application/json",
                  "X-Requested-With": "XMLHttpRequest",
                },
                data: {tabId: "regression-op-probe-01", activeTrack: "operator"},
              },
            );
            const operationalPresencePostStatus = opPresenceRes.status();
            await opPresenceRes.dispose();

            const secAssessment = assessPresenceSecurityChecks({
              missingCsrfStatus,
              invalidTabIdStatus,
              spoofPostStatus,
              spoofSnapshot,
              expectedUsername: this.config.oscarUsername,
              spoofedUsername,
              operationalActiveStatus,
              operationalActiveBody,
              operationalPresencePostStatus,
            });
            return {
              passed: secAssessment.passed,
              observed: secAssessment.summary,
            };
          });

          await this.check({
            scenario: "training-sandbox",
            category: "shared-presence-teardown",
            action: "close second sandbox context and verify activeBrowsers drops to 1 and navbar-sandbox-presence-badge hides cleanly",
            target: `${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`,
            expected: "activeBrowsers drops back to 1 and navbar-sandbox-presence-badge & coach-shared-presence-alert hide cleanly",
          }, async () => {
            // Navigate away first so pagehide keepalive leave beacon fires reliably before context teardown.
            await sbPage2.goto("about:blank", {waitUntil: "load", timeout: 5_000}).catch(() => {});
            await sbPage2.waitForTimeout(350);
            await sbCtx2.close();
            sbCtx2Closed = true;

            let activeBrowsersAfterClose = -1;
            const dropDeadline = Date.now() + 55_000;
            while (Date.now() < dropDeadline) {
              const r = await sbCtx.request.get(`${sandboxBaseUrl}/sensorhub/oscar/sandbox/active`, {
                headers: {Accept: "application/json"},
              });
              if (r.ok()) {
                const payload = (await r.json()) as SandboxActiveStatusPayload;
                activeBrowsersAfterClose = payload.presence?.activeBrowsers ?? -1;
              }
              await r.dispose();
              if (activeBrowsersAfterClose === 1) {
                break;
              }
              await sbPage.waitForTimeout(1_000);
            }

            const badgeHiddenAfterClose = await sbPage
              .getByTestId("navbar-sandbox-presence-badge")
              .waitFor({state: "hidden", timeout: 15_000})
              .then(() => true)
              .catch(() => false);
            const alertHiddenAfterClose = await sbPage
              .getByTestId("coach-shared-presence-alert")
              .waitFor({state: "hidden", timeout: 5_000})
              .then(() => true)
              .catch(() => false);

            const teardownAssessment = assessSharedPresenceTeardown({
              activeBrowsersAfterClose,
              badgeHiddenAfterClose,
              alertHiddenAfterClose,
            });
            const evidence = teardownAssessment.passed
              ? ""
              : await this.screenshotOnFailure(sbPage, "training-sandbox-presence-teardown-failed");
            return {
              passed: teardownAssessment.passed,
              observed: teardownAssessment.summary,
              evidence,
            };
          });
        } finally {
          if (!sbCtx2Closed) {
            await sbCtx2.close().catch(() => {});
          }
        }
      }
    } finally {
      await sbCtx.close().catch(() => {});
    }
  } finally {
    await probe.sandboxStop().catch((err) => this.reporter.error("training-sandbox", "sandbox-stop", err));
    await opPage.close().catch(() => {});
  }

  await this.check({
    scenario: "training-sandbox",
    category: "zero-production-residue",
    action: "verify sandbox stop flushes all sandbox containers/volumes and leaves zero operational DB, Parquet, or config.json residue",
    target: "operational PostgreSQL + Parquet archive + config.json",
    expected: "unchanged config.json SHA-256 and zero sandbox datastreams, observations, archive files, containers, or volumes",
  }, async () => {
    const afterSnap = await probe.sandboxIsolationSnapshot();
    const passed =
      afterSnap.stateConfigSha256 === beforeSnap.stateConfigSha256 &&
      afterSnap.postgresSandboxDatastreamCount === 0 &&
      afterSnap.postgresSandboxObsCount === 0 &&
      afterSnap.archiveSandboxFileCount === 0 &&
      afterSnap.sandboxContainerCount === 0 &&
      afterSnap.sandboxVolumeCount === 0;
    return {
      passed,
      observed: `configUnchanged=${afterSnap.stateConfigSha256 === beforeSnap.stateConfigSha256}; sbDs=${afterSnap.postgresSandboxDatastreamCount}; sbObs=${afterSnap.postgresSandboxObsCount}; sbArchive=${afterSnap.archiveSandboxFileCount}; sbContainers=${afterSnap.sandboxContainerCount}; sbVolumes=${afterSnap.sandboxVolumeCount}`,
    };
  });
}



/**
 * Resolves the host address that the target OSCAR container should reach for
 * the runner's ephemeral mock ControlByWeb WebRelay responder (`/stateFull.xml`).
 * Allows `MOCK_WEBRELAY_HOST` to override auto-detected outbound IP for
 * isolated Docker-bridge local certification runs.
 */
export async function resolveMockWebRelayHost(
  targetHost: string,
  resolveOutboundIp: (host: string) => Promise<string>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const override = env.MOCK_WEBRELAY_HOST?.trim();
  if (override) {
    return override;
  }
  return resolveOutboundIp(targetHost);
}

export async function resolveRunnerOutboundIp(this: ScenarioRunnerHost, targetHost: string): Promise<string> {
  return await new Promise<string>((resolveIp, rejectIp) => {
    const sock = createSocket("udp4");
    sock.once("error", (err) => {
      try { sock.close(); } catch { /* ignore */ }
      rejectIp(err);
    });
    sock.connect(443, targetHost, () => {
      try {
        const addr = sock.address();
        sock.close();
        resolveIp(addr.address);
      } catch (err) {
        try { sock.close(); } catch { /* ignore */ }
        rejectIp(err);
      }
    });
  });
}



export async function laneWebRelay(this: ScenarioRunnerHost): Promise<void> {
  const capabilityMeta = {
    scenario: "lane-webrelay",
    category: "lane-webrelay",
    action: "verify OSCAR 3.11.4+ per-lane ControlByWeb WebRelay-Quad capability",
    target: `${this.config.oscarBaseUrl}/sensorhub/oscar/webrelay/status`,
    expected: "authenticated admin endpoint returns lane WebRelay catalog",
  };

  if (this.config.laneWebRelayWorkflow === "disabled") {
    this.skip(capabilityMeta, "LANE_WEBRELAY_WORKFLOW=disabled");
    return;
  }

  const page = await this.browser.oscarPage();
  await page.goto(`${this.config.oscarBaseUrl}/health`, {
    waitUntil: "domcontentloaded",
    timeout: this.config.uiTimeoutMs,
  });

  const statusRes = await page.context().request.get(
    `${this.config.oscarBaseUrl}/sensorhub/oscar/webrelay/status`,
    {headers: {Accept: "application/json"}},
  );
  const initialHttpStatus = statusRes.status();
  if (initialHttpStatus === 404) {
    await statusRes.dispose();
    if (this.config.laneWebRelayWorkflow === "auto") {
      this.skip(capabilityMeta, "/sensorhub/oscar/webrelay/status is absent on pre-3.11.4 build (auto)");
      return;
    }
    throw new Error("LANE_WEBRELAY_WORKFLOW=required but /sensorhub/oscar/webrelay/status returned 404");
  }

  const initialPayload = statusRes.ok()
    ? (await statusRes.json() as {isAdmin?: boolean; lanes?: Array<Record<string, any>>})
    : {isAdmin: false, lanes: []};
  await statusRes.dispose();

  const targetLaneEntry = (initialPayload.lanes ?? []).find(
    (entry) => String(entry.laneName ?? "") === this.config.testLaneLabel,
  );

  await this.check(capabilityMeta, async () => ({
    passed: initialHttpStatus === 200 && initialPayload.isAdmin === true && Boolean(targetLaneEntry),
    observed: `httpStatus=${initialHttpStatus}; isAdmin=${String(initialPayload.isAdmin)}; foundTestLane=${Boolean(targetLaneEntry)}`,
  }));
  if (!targetLaneEntry) {
    return;
  }

  // Start ephemeral mock ControlByWeb WebRelay-Quad (/stateFull.xml) on runner
  const relayCoils: [number, number, number, number] = [0, 0, 0, 0];
  const recordedQueries: string[] = [];
  const mockServer = createHttpServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname !== "/stateFull.xml") {
      res.statusCode = 404;
      res.end();
      return;
    }
    const rawQs = reqUrl.search.startsWith("?") ? reqUrl.search.slice(1) : "";
    if (rawQs.length > 0) {
      recordedQueries.push(rawQs);
      for (const [k, v] of reqUrl.searchParams.entries()) {
        if (k === "relay1State") relayCoils[0] = (v === "1" || v === "2") ? 1 : 0;
        if (k === "relay2State") relayCoils[1] = (v === "1" || v === "2") ? 1 : 0;
        if (k === "relay3State") relayCoils[2] = (v === "1" || v === "2") ? 1 : 0;
        if (k === "relay4State") relayCoils[3] = (v === "1" || v === "2") ? 1 : 0;
      }
    }
    const xml = `<?xml version='1.0' encoding='utf-8'?><datavalues>` +
      `<relay1state>${relayCoils[0]}</relay1state>` +
      `<relay2state>${relayCoils[1]}</relay2state>` +
      `<relay3state>${relayCoils[2]}</relay3state>` +
      `<relay4state>${relayCoils[3]}</relay4state>` +
      `</datavalues>`;
    res.writeHead(200, {"Content-Type": "text/xml; charset=utf-8"});
    res.end(xml);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    mockServer.once("error", rejectListen);
    mockServer.listen(0, "0.0.0.0", () => resolveListen());
  });
  const mockAddr = mockServer.address();
  const mockPort = typeof mockAddr === "object" && mockAddr ? mockAddr.port : 0;
  const runnerIp = await resolveMockWebRelayHost(
    this.config.targetHost,
    (host) => this.resolveRunnerOutboundIp(host),
  );
  const originalRpmQuieted = this.originalRpmConfig ? this.emulator.quietConfig(this.originalRpmConfig) : undefined;

  try {
    await this.check({
      scenario: "lane-webrelay",
      category: "admin-ui-and-manual-relays",
      action: "configure WebRelay on reserved lane via Status of Health dialog, verify AUTO arming (R1=1,R2=1), and exercise manual Gamma/Neutron pulses & pass-through",
      target: this.config.testLaneLabel,
      expected: "test-connection succeeds on /stateFull.xml, save-config arms R1=1,R2=1, manual pulses emit relay3State=2 & relay4State=2, and Status of Health shows WebRelay (AUTO) · Online",
    }, async () => {
      const openBtn = page.getByTestId(`webrelay-open-lane-${this.config.testLaneLabel}`);
      await openBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      await openBtn.click();

      const dlg = page.getByTestId("lane-webrelay-dialog");
      await dlg.waitFor({state: "visible", timeout: 10_000});
      await page.waitForFunction(() => {
        const btn = document.querySelector('[data-testid="webrelay-btn-test-primary"]') as HTMLButtonElement | null;
        const opts = document.querySelectorAll('[data-testid="lane-webrelay-dialog"] select option');
        return Boolean(btn && !btn.disabled && opts.length > 0);
      }, {timeout: 10_000});

      const hostInput = page.getByTestId("webrelay-input-primary-host");
      await hostInput.fill(runnerIp);
      const portInput = page.getByTestId("webrelay-input-primary-port");
      await portInput.fill(String(mockPort));

      await page.getByTestId("webrelay-btn-test-primary").click();
      await page.getByTestId("webrelay-status-banner").waitFor({state: "visible", timeout: 10_000});
      const testBannerText = await page.getByTestId("webrelay-status-banner").innerText();

      const enabledChk = page.getByTestId("webrelay-input-enabled");
      if (!(await enabledChk.isChecked())) {
        await enabledChk.check();
      }
      await page.getByTestId("webrelay-mode-auto").check();
      await page.getByTestId("webrelay-input-pulse-seconds").fill("3");
      await page.getByTestId("webrelay-btn-save").click();

      await page.getByTestId("webrelay-primary-unit-r1").waitFor({state: "visible", timeout: 10_000});
      const r1ArmedText = await page.getByTestId("webrelay-primary-unit-r1").innerText();

      await page.getByTestId("webrelay-btn-pulse-gamma").click();
      await page.waitForTimeout(400);
      await page.getByTestId("webrelay-btn-pulse-neutron").click();
      await page.waitForTimeout(400);
      await page.getByTestId("webrelay-btn-passthrough").click();
      await page.waitForTimeout(400);
      await page.getByTestId("webrelay-btn-silence").click();
      await page.waitForTimeout(400);

      await page.getByTestId("webrelay-btn-close").click();
      const rowText = await this.healthRow(page).innerText();

      // Also verify anytime Read-Only Guided Walkthrough Refresher + auto-shutdown orientation on live :443
      const walkthroughBtn = page.getByTestId("navbar-walkthrough-button");
      await walkthroughBtn.waitFor({state: "visible", timeout: 10_000});
      await walkthroughBtn.click();
      await page.getByTestId("coach-refresher-badge").waitFor({state: "visible", timeout: 10_000});
      const orientationText = await page.getByTestId("coach-refresher-orientation").innerText();
      const refresherOrientationOk = /120\s*min/i.test(orientationText);
      await page.getByTestId("training-coach-minimize").click();

      const sawGammaPulse = recordedQueries.some((q) => q.includes("relay3State=2&pulseTime3=3"));
      const sawNeutronPulse = recordedQueries.some((q) => q.includes("relay4State=2&pulseTime4=3"));
      const sawPassThrough = recordedQueries.some((q) => q.includes("relay1State=0&relay2State=0&relay3State=0&relay4State=0"));
      const sawReArm = recordedQueries.some((q) => q.includes("relay1State=1&relay2State=1&relay3State=0&relay4State=0"));
      const healthChipVisible = /WebRelay\s*\(AUTO\)\s*·\s*Online/i.test(rowText);

      const passed =
        testBannerText.includes("/stateFull.xml") &&
        /ARMED/i.test(r1ArmedText) &&
        sawGammaPulse &&
        sawNeutronPulse &&
        sawPassThrough &&
        sawReArm &&
        healthChipVisible &&
        refresherOrientationOk;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "lane-webrelay-manual-ui-failed");
      return {
        passed,
        observed: `testBanner=${testBannerText.includes("/stateFull.xml")}; r1Armed=${/ARMED/i.test(r1ArmedText)}; gammaPulse=${sawGammaPulse}; neutronPulse=${sawNeutronPulse}; passThrough=${sawPassThrough}; reArm=${sawReArm}; healthChip=${healthChipVisible}; refresherOrientation=${refresherOrientationOk}`,
        evidence,
      };
    });

    if (this.originalRpmConfig) {
      let webrelayTrigger: Awaited<ReturnType<typeof this.triggerAlarm>> | undefined;
      try {
        await this.check({
          scenario: "lane-webrelay",
          category: "auto-alarm-gatekeeper",
          action: "trigger live RPM gamma alarm on reserved lane and verify AUTO hardware-timed WebRelay pulse",
          target: this.config.testLaneLabel,
          expected: "actionable RPM gamma alarm triggers relay1State=1&relay2State=1&relay3State=2&pulseTime3=3 and increments triggeredAlarmCount",
        }, async () => {
          const beforeLen = recordedQueries.length;
          await this.emulator.replaceConfig(
            this.config.testRpmId,
            this.emulator.shortAlarmConfig(this.originalRpmConfig!),
          );
          await this.waitHealthRpmConnection(page, "online", 60_000);
          webrelayTrigger = await this.triggerAlarm("gamma", "lane-webrelay");

          let autoPulsed = false;
          let triggeredCount = 0;
          const deadline = Date.now() + 20_000;
          while (Date.now() < deadline) {
            const newQs = recordedQueries.slice(beforeLen);
            if (newQs.some((q) => q.includes("relay1State=1&relay2State=1&relay3State=2&pulseTime3=3"))) {
              autoPulsed = true;
            }
            const st = await page.context().request.get(
              `${this.config.oscarBaseUrl}/sensorhub/oscar/webrelay/status`,
              {headers: {Accept: "application/json"}},
            );
            if (st.ok()) {
              const stJson = await st.json() as {lanes?: Array<Record<string, any>>};
              const entry = (stJson.lanes ?? []).find((l) => l.laneName === this.config.testLaneLabel);
              triggeredCount = Number(entry?.triggeredAlarmCount ?? 0);
            }
            await st.dispose();
            if (autoPulsed && triggeredCount >= 1) {
              break;
            }
            await page.waitForTimeout(500);
          }

          return {
            passed: autoPulsed && triggeredCount >= 1,
            observed: `autoPulsed=${autoPulsed}; triggeredAlarmCount=${triggeredCount}`,
          };
        });

        if (webrelayTrigger) {
          const alarmRow = await this.findAlarmRow(page, /Gamma/i, webrelayTrigger);
          const eventId = await this.resolveAlarmEventUuid(
            page,
            alarmRow,
            "gamma",
            webrelayTrigger.occupancyCount,
            "lane-webrelay",
          );
          if (eventId) {
            await this.captureAlarmMedia(page, eventId, "gamma", webrelayTrigger.occupancyCount, "lane-webrelay");
          }
        }
      } finally {
        if (originalRpmQuieted) {
          await this.emulator.replaceConfig(this.config.testRpmId, originalRpmQuieted);
        }
      }
    }
  } finally {
    // Restore exact pre-test WebRelay settings on reserved lane
    await page.context().request.post(
      `${this.config.oscarBaseUrl}/sensorhub/oscar/webrelay/action`,
      {
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "OSCAR-Viewer",
        },
        data: {
          action: "save-config",
          laneUid: String(targetLaneEntry.laneUid),
          enabled: Boolean(targetLaneEntry.enabled),
          mode: String(targetLaneEntry.mode || "AUTO"),
          primaryHost: String(targetLaneEntry.primaryHost ?? ""),
          primaryPort: Number(targetLaneEntry.primaryPort ?? 80),
          ancillaryEnabled: Boolean(targetLaneEntry.ancillaryEnabled),
          ancillaryHost: String(targetLaneEntry.ancillaryHost ?? ""),
          ancillaryPort: Number(targetLaneEntry.ancillaryPort ?? 80),
          username: String(targetLaneEntry.username ?? ""),
          clearPassword: !Boolean(targetLaneEntry.passwordConfigured),
          alarmPulseSeconds: Number(targetLaneEntry.alarmPulseSeconds ?? 5),
          suppressExtendedOccupancyGamma: targetLaneEntry.suppressExtendedOccupancyGamma !== false,
          soundOnNeutronAlarm: Boolean(targetLaneEntry.soundOnNeutronAlarm),
          pollIntervalSeconds: Number(targetLaneEntry.pollIntervalSeconds ?? 10),
        },
      },
    ).then((r) => r.dispose()).catch((err) => this.reporter.error("lane-webrelay", "restore-config", err));

    await new Promise<void>((resolveClose) => mockServer.close(() => resolveClose()));
  }

  await this.check({
    scenario: "lane-webrelay",
    category: "teardown",
    action: "verify reserved lane WebRelay configuration restored after test",
    target: this.config.testLaneLabel,
    expected: `enabled=${String(Boolean(targetLaneEntry.enabled))} restored cleanly`,
  }, async () => {
    const checkRes = await page.context().request.get(
      `${this.config.oscarBaseUrl}/sensorhub/oscar/webrelay/status`,
      {headers: {Accept: "application/json"}},
    );
    const body = checkRes.ok()
      ? (await checkRes.json() as {lanes?: Array<Record<string, any>>})
      : {lanes: []};
    await checkRes.dispose();
    const restored = (body.lanes ?? []).find((l) => l.laneName === this.config.testLaneLabel);
    const passed = Boolean(restored) && Boolean(restored?.enabled) === Boolean(targetLaneEntry.enabled);
    return {
      passed,
      observed: `restoredEnabled=${String(restored?.enabled)}; expected=${String(Boolean(targetLaneEntry.enabled))}`,
    };
  });
}



export async function clickSpaNavItem(this: ScenarioRunnerHost, page: Page, testId: string, expectedPathname: string): Promise<void> {
  const target = page.getByTestId(testId).first();
  if (!(await target.isVisible().catch(() => false))) {
    const toggle = page.getByTestId("navbar-drawer-toggle").first();
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
      await target.waitFor({state: "visible", timeout: 10_000});
    }
  }
  await Promise.all([
    page.waitForURL(
      (url) => normalizePathname(url.pathname) === normalizePathname(expectedPathname),
      {timeout: this.config.uiTimeoutMs},
    ),
    target.click(),
  ]);
}



export async function resolvePortalServerNodeName(this: ScenarioRunnerHost, reqCtx: APIRequestContext, baseUrl: string): Promise<string> {
  const sysRes = await reqCtx.get(`${baseUrl}/sensorhub/api/systems?format=application%2Fjson&limit=200`);
  try {
    if (!sysRes.ok()) return "";
    const payload = await sysRes.json() as {
      items?: Array<{
        uid?: string;
        name?: string;
        validTime?: string[];
        properties?: {uid?: string; name?: string; validTime?: string[]};
      }>;
    };
    const oscarSystems = (payload.items ?? []).filter((item) =>
      String(item?.uid ?? item?.properties?.uid ?? "").includes("urn:ornl:oscar:system:"),
    );
    oscarSystems.sort((a, b) => {
      const va = String(a?.validTime?.[0] ?? a?.properties?.validTime?.[0] ?? "");
      const vb = String(b?.validTime?.[0] ?? b?.properties?.validTime?.[0] ?? "");
      return vb.localeCompare(va);
    });
    const rawName = String(oscarSystems[0]?.name ?? oscarSystems[0]?.properties?.name ?? "").trim();
    return rawName && rawName !== "OSCAR System" ? rawName : "";
  } finally {
    await sysRes.dispose();
  }
}



export async function ensurePortalNationalStatisticsObservation(this: ScenarioRunnerHost, reqCtx: APIRequestContext, baseUrl: string): Promise<void> {
  const obsRes = await reqCtx.get(
    `${baseUrl}/sensorhub/api/observations?observedProperty=${encodeURIComponent(NATIONAL_STATISTICS_OBSERVED_PROPERTY)}&resultTime=latest&limit=1`,
    {headers: {Accept: "application/om+json, application/json"}},
  );
  try {
    if (obsRes.ok()) {
      const obsJson = await obsRes.json() as {items?: unknown[]};
      if (Array.isArray(obsJson.items) && obsJson.items.length > 0) {
        return;
      }
    }
  } finally {
    await obsRes.dispose();
  }

  const csRes = await reqCtx.get(
    `${baseUrl}/sensorhub/api/controlstreams?validTime=latest&limit=200`,
    {headers: {Accept: "application/json"}},
  );
  let natCsId = "";
  try {
    if (csRes.ok()) {
      const csJson = await csRes.json() as {items?: Array<Record<string, unknown>>};
      for (const item of csJson.items ?? []) {
        const text = JSON.stringify(item);
        if (/startDateTime/i.test(text) && /endDateTime/i.test(text) && !/reportType/i.test(text)) {
          natCsId = String(item.id ?? "");
          if (natCsId) break;
        }
      }
    }
  } finally {
    await csRes.dispose();
  }
  if (!natCsId) return;

  const cmdRes = await reqCtx.post(
    `${baseUrl}/sensorhub/api/controlstreams/${encodeURIComponent(natCsId)}/commands`,
    {
      headers: {"Content-Type": "application/json", Accept: "application/json"},
      data: {parameters: {startDateTime: null, endDateTime: null, laneUID: null}},
    },
  );
  try {
    if (!cmdRes.ok()) return;
    let progress = assessNationalStatisticsCommandSubmission(await cmdRes.json());
    const deadline = Date.now() + 60_000;
    while (progress.state !== "complete" && Date.now() < deadline) {
      await sleep(1_000);
      const stRes = await reqCtx.get(
        `${baseUrl}/sensorhub/api/controlstreams/${encodeURIComponent(natCsId)}/commands/${encodeURIComponent(progress.commandId)}/status?format=application%2Fjson&offset=0&limit=100`,
      );
      try {
        if (stRes.ok()) {
          progress = assessNationalStatisticsCommandStatus(await stRes.json(), progress.commandId);
        }
      } finally {
        await stRes.dispose();
      }
    }
  } finally {
    await cmdRes.dispose();
  }
}



export async function adjudicateRecentOccupancyViaApi(this: ScenarioRunnerHost, options: {
    reqCtx: APIRequestContext;
    baseUrl: string;
    vehicleId: string;
    preferredLaneName?: string;
    allowReservedRpmTrigger?: boolean;
    windowStartIso: string;
  }): Promise<{laneName: string; occupancyObsId: string}> {
  const {reqCtx, baseUrl, vehicleId, preferredLaneName, allowReservedRpmTrigger, windowStartIso} = options;
  const sysRes = await reqCtx.get(
    `${baseUrl}/sensorhub/api/systems?searchMembers=true&validTime=latest&limit=500`,
    {headers: {Accept: "application/json"}},
  );
  let laneSystemId = "";
  let laneName = preferredLaneName ?? "";
  try {
    if (!sysRes.ok()) {
      throw new Error(`Lane system lookup on ${baseUrl} returned HTTP ${sysRes.status()}`);
    }
    const sysJson = await sysRes.json() as {
      items?: Array<{
        id?: string;
        uid?: string;
        name?: string;
        properties?: {id?: string; uid?: string; name?: string};
      }>;
    };
    const laneSystems = (sysJson.items ?? []).filter((item) => {
      const uid = String(item?.uid ?? item?.properties?.uid ?? "");
      return uid.startsWith("urn:osh:system:lane:");
    });
    const chosen = (preferredLaneName
      ? laneSystems.find((item) =>
        String(item?.name ?? item?.properties?.name ?? "").toLowerCase() === preferredLaneName.toLowerCase())
      : undefined) ?? laneSystems[0];
    if (!chosen) {
      throw new Error(`No urn:osh:system:lane:* system found on ${baseUrl}`);
    }
    laneSystemId = String(chosen.id ?? chosen.properties?.id ?? "");
    laneName = String(chosen.name ?? chosen.properties?.name ?? (preferredLaneName || "Lane"));
  } finally {
    await sysRes.dispose();
  }

  const dsRes = await reqCtx.get(
    `${baseUrl}/sensorhub/api/datastreams?system=${encodeURIComponent(laneSystemId)}&validTime=latest&limit=200`,
    {headers: {Accept: "application/json"}},
  );
  let occDsId = "";
  try {
    if (dsRes.ok()) {
      const dsJson = await dsRes.json() as {items?: Array<{id?: string; outputName?: string}>};
      occDsId = String((dsJson.items ?? []).find((ds) => ds.outputName === "occupancy")?.id ?? "");
    }
  } finally {
    await dsRes.dispose();
  }
  if (!occDsId) {
    const fallbackDsRes = await reqCtx.get(
      `${baseUrl}/sensorhub/api/datastreams?validTime=latest&limit=2500`,
      {headers: {Accept: "application/json"}},
    );
    try {
      if (fallbackDsRes.ok()) {
        const dsJson = await fallbackDsRes.json() as {
          items?: Array<{id?: string; outputName?: string; "system@link"?: {uid?: string; title?: string}}>;
        };
        const occItems = (dsJson.items ?? []).filter((ds) => ds.outputName === "occupancy");
        const matched = (preferredLaneName
          ? occItems.find((ds) =>
            String(ds["system@link"]?.title ?? ds["system@link"]?.uid ?? "")
              .toLowerCase()
              .includes(preferredLaneName.toLowerCase()))
          : undefined) ?? occItems[0];
        occDsId = String(matched?.id ?? "");
      }
    } finally {
      await fallbackDsRes.dispose();
    }
  }
  if (!occDsId) {
    throw new Error(`No occupancy datastream found on ${baseUrl} for lane ${laneName}`);
  }

  const findRecentObsId = async (): Promise<string> => {
    const endIso = new Date(Date.now() + 60_000).toISOString();
    const obsRes = await reqCtx.get(
      `${baseUrl}/sensorhub/api/observations?dataStream=${encodeURIComponent(occDsId)}&phenomenonTime=${encodeURIComponent(windowStartIso)}/${encodeURIComponent(endIso)}&limit=5`,
      {headers: {Accept: "application/om+json, application/json"}},
    );
    try {
      if (!obsRes.ok()) return "";
      const obsJson = await obsRes.json() as {items?: Array<{id?: string}>};
      return String(obsJson.items?.[0]?.id ?? "");
    } finally {
      await obsRes.dispose();
    }
  };

  let occupancyObsId = await findRecentObsId();
  if (!occupancyObsId && allowReservedRpmTrigger) {
    occupancyObsId = [...this.resolvedAlarmEventIds][0] ?? "";
  }
  if (!occupancyObsId && allowReservedRpmTrigger && this.originalRpmConfig) {
    await this.emulator.replaceConfig(
      this.config.testRpmId,
      this.emulator.shortAlarmConfig(this.originalRpmConfig, 3),
    );
    try {
      await this.triggerAlarm("gamma", "multi-node-federation");
      occupancyObsId = await poll(
        findRecentObsId,
        (id) => id.length > 0,
        {timeoutMs: 30_000, intervalMs: 500, description: "generated occupancy observation on reserved lane"},
      );
    } finally {
      await this.emulator.replaceConfig(
        this.config.testRpmId,
        this.emulator.quietConfig(this.originalRpmConfig),
      ).catch((err) => this.reporter.error("multi-node-federation", "restore-quiet-config", err));
    }
  }
  if (!occupancyObsId) {
    throw new Error(`No recent occupancy observation available on ${baseUrl} (${laneName}) within 30d window`);
  }

  const findAdjCsId = async (url: string, matchLane?: string): Promise<string> => {
    const csRes = await reqCtx.get(url, {headers: {Accept: "application/json"}});
    try {
      if (!csRes.ok()) return "";
      const csJson = await csRes.json() as {
        items?: Array<{
          id?: string;
          inputName?: string;
          "system@link"?: {uid?: string; title?: string};
          schema?: unknown;
        }>;
      };
      const adjStreams = (csJson.items ?? []).filter(
        (cs) => cs.inputName === "adjudicationControl" || /Adjudication/i.test(JSON.stringify(cs.schema ?? "")),
      );
      const chosen = (matchLane
        ? adjStreams.find((cs) =>
          String(cs["system@link"]?.title ?? cs["system@link"]?.uid ?? "")
            .toLowerCase()
            .includes(matchLane.toLowerCase()))
        : undefined) ?? adjStreams[0];
      return String(chosen?.id ?? "");
    } finally {
      await csRes.dispose();
    }
  };

  let adjCsId = await findAdjCsId(
    `${baseUrl}/sensorhub/api/controlstreams?system=${encodeURIComponent(laneSystemId)}&validTime=latest&limit=200`,
  );
  if (!adjCsId) {
    adjCsId = await findAdjCsId(
      `${baseUrl}/sensorhub/api/controlstreams?validTime=latest&limit=1000`,
      preferredLaneName,
    );
  }
  if (!adjCsId) {
    throw new Error(`No adjudicationControl stream found on ${baseUrl} for lane ${laneName}`);
  }

  const cmdRes = await reqCtx.post(
    `${baseUrl}/sensorhub/api/controlstreams/${encodeURIComponent(adjCsId)}/commands`,
    {
      headers: {"Content-Type": "application/json", Accept: "application/json"},
      data: {
        parameters: {
          feedback: `Cross-node federation regression ${this.reporter.runId.slice(-12)}`,
          adjudicationCode: 9,
          isotopesCount: 0,
          isotopes: [],
          secondaryInspectionStatus: "NONE",
          filePathCount: 0,
          filePaths: [],
          occupancyObsId,
          vehicleId,
        },
      },
    },
  );
  try {
    if (!cmdRes.ok()) {
      throw new Error(`Adjudication command on ${baseUrl} returned HTTP ${cmdRes.status()}`);
    }
    const cmdJson = await cmdRes.json() as {statusCode?: string; "command@id"?: string; id?: string};
    const cmdId = String(cmdJson["command@id"] ?? cmdJson.id ?? "");
    if (cmdJson.statusCode === "PENDING" && cmdId) {
      await poll(
        async () => {
          const stRes = await reqCtx.get(
            `${baseUrl}/sensorhub/api/controlstreams/${encodeURIComponent(adjCsId)}/commands/${encodeURIComponent(cmdId)}/status?format=application%2Fjson`,
          );
          try {
            if (!stRes.ok()) return "";
            const stJson = await stRes.json() as {items?: Array<{statusCode?: string}>; statusCode?: string};
            const items = Array.isArray(stJson.items) ? stJson.items : [stJson];
            return items.map((it) => String(it?.statusCode ?? "")).find((s) => s === "COMPLETED" || s === "ACCEPTED") ?? "";
          } finally {
            await stRes.dispose();
          }
        },
        (code) => code === "COMPLETED" || code === "ACCEPTED",
        {timeoutMs: 30_000, intervalMs: 400, description: `adjudication command ${cmdId} completion`},
      );
    }
  } finally {
    await cmdRes.dispose();
  }

  await poll(
    async () => {
      const vsRes = await reqCtx.get(
        `${baseUrl}/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(vehicleId)}&matchMode=equals&limit=20`,
        {headers: {Accept: "application/json"}},
      );
      try {
        if (!vsRes.ok()) return 0;
        const vsJson = await vsRes.json() as {passes?: unknown[]};
        return Array.isArray(vsJson.passes) ? vsJson.passes.length : 0;
      } finally {
        await vsRes.dispose();
      }
    },
    (count) => count >= 1,
    {timeoutMs: 30_000, intervalMs: 500, description: `vehicle-search indexing of ${vehicleId} on ${baseUrl}`},
  );

  return {laneName, occupancyObsId};
}



export async function multiNodeFederation(this: ScenarioRunnerHost): Promise<void> {
  const capabilityMeta: CheckMetadata = {
    scenario: "multi-node-federation",
    category: "federation",
    action: "authenticate federated peer portal and mint short-lived Federation Service Token",
    target: this.config.oscarFederatedPeerBaseUrl ?? "OSCAR_FEDERATED_PEER_BASE_URL",
    expected: "peer portal authenticates session, resolves authoritative node identity, and mints a revocable oscar_fed_ token",
  };

  if (this.config.federationWorkflow === "disabled") {
    this.skip(capabilityMeta, "FEDERATION_WORKFLOW=disabled");
    return;
  }
  const peerBaseUrl = this.config.oscarFederatedPeerBaseUrl;
  if (!peerBaseUrl) {
    if (this.config.federationWorkflow === "auto") {
      this.skip(capabilityMeta, "OSCAR_FEDERATED_PEER_BASE_URL is not configured (auto)");
    } else {
      this.reporter.outcome(
        capabilityMeta.scenario,
        capabilityMeta.category,
        capabilityMeta.action,
        capabilityMeta.target,
        capabilityMeta.expected,
        "OSCAR_FEDERATED_PEER_BASE_URL is missing",
        "incorrect",
        0,
      );
    }
    return;
  }

  const parsedPeerUrl = new URL(peerBaseUrl);
  const peerHost = parsedPeerUrl.hostname;
  const peerPort = parsedPeerUrl.port || "443";
  const peerOrigin = parsedPeerUrl.origin;
  const peerUsername = this.config.oscarFederatedPeerUsername ?? this.config.oscarUsername;
  const peerPassword = this.config.oscarFederatedPeerPassword ?? this.config.oscarPassword;
  const tokenLabel = `Regression Cross-Node Fed ${this.reporter.runId}`.slice(0, 76);

  const peerContext = await playwrightRequest.newContext({
    baseURL: peerBaseUrl,
    ignoreHTTPSErrors: true,
    httpCredentials: {
      username: peerUsername,
      password: peerPassword,
    },
  });
  const page = await this.browser.oscarPage();
  let createdTokenId = "";
  let mintedRawToken = "";
  let localNodeName = "Local Node";
  let expectedPeerNodeName = peerHost;

  const removePeerNodeFromViewer = async (targetPage: Page): Promise<void> => {
    await this.goto(targetPage, "/servers");
    await targetPage.getByRole("heading", {name: "Nodes", exact: true})
      .waitFor({timeout: this.config.uiTimeoutMs})
      .catch(() => undefined);

    for (let attempt = 0; attempt < 5; attempt++) {
      const peerItem = targetPage.locator("li").filter({hasText: `${peerHost}:${peerPort}`}).first();
      if ((await peerItem.count()) === 0) break;
      const delBtn = peerItem.getByRole("button", {name: /^Delete$/i}).first();
      if (!(await delBtn.isVisible().catch(() => false))) break;
      await delBtn.click();
      await sleep(250);
    }

    await targetPage.evaluate((hostToPurge) => {
      const rawNodes = window.localStorage.getItem("osh_nodes");
      if (rawNodes) {
        try {
          const parsed = JSON.parse(rawNodes);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter(
              (n: {address?: unknown; isDefaultNode?: unknown}) =>
                n?.isDefaultNode === true || String(n?.address ?? "") !== hostToPurge,
            );
            window.localStorage.setItem("osh_nodes", JSON.stringify(filtered));
          }
        } catch {
          // Ignore malformed storage
        }
      }
      const rawCfg = window.localStorage.getItem("osh_config_node");
      if (rawCfg && rawCfg.includes(hostToPurge)) {
        window.localStorage.removeItem("osh_config_node");
      }
      const rawPersistNodes = window.localStorage.getItem("persist:nodes");
      if (rawPersistNodes && rawPersistNodes.includes(hostToPurge)) {
        window.localStorage.removeItem("persist:nodes");
      }
    }, peerHost);

    await this.goto(targetPage, "/servers");
    await targetPage.getByRole("heading", {name: "Nodes", exact: true})
      .waitFor({timeout: this.config.uiTimeoutMs})
      .catch(() => undefined);
  };

  const revokePeerToken = async (): Promise<void> => {
    if (!createdTokenId) return;
    const tokenToRevoke = createdTokenId;
    createdTokenId = "";
    const deleteUrl = `${peerBaseUrl}/sensorhub/session/admin/federation-tokens/${encodeURIComponent(tokenToRevoke)}`;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const delRes = await peerContext.delete(deleteUrl, {
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Origin: peerBaseUrl,
            "X-Requested-With": "XMLHttpRequest",
          },
          data: {},
          timeout: 60_000,
        });
        const delStatus = delRes.status();
        await delRes.dispose();
        if (delStatus >= 200 && delStatus < 300 || delStatus === 404) {
          return;
        }
        throw new Error(`Peer token DELETE returned HTTP ${delStatus}`);
      } catch (err) {
        if (attempt === 2) throw err;
      }
    }
  };

  this.pendingFederationCleanup = async () => {
    let cleanupPage: Page | undefined;
    try {
      cleanupPage = await this.browser.oscarPage();
      await removePeerNodeFromViewer(cleanupPage);
    } finally {
      await cleanupPage?.close().catch(() => undefined);
      await revokePeerToken().catch(() => undefined);
      await peerContext.dispose().catch(() => undefined);
    }
  };

  let revokedTokenIdForAudit = "";

  try {
    try {
      const tokenReady = await this.check(capabilityMeta, async () => {
        const loginRes = await peerContext.post(`${peerBaseUrl}/login`, {
          form: {username: peerUsername, password: peerPassword},
          maxRedirects: 0,
        });
        await loginRes.dispose();

        let sessionRes = await peerContext.get(`${peerBaseUrl}/sensorhub/session`, {
          headers: {Accept: "application/json"},
        });
        if (sessionRes.status() === 404) {
          await sessionRes.dispose();
          sessionRes = await peerContext.get(`${peerBaseUrl}/session`, {
            headers: {Accept: "application/json"},
          });
        }
        let sessionUser = "";
        const sessionStatus = sessionRes.status();
        try {
          if (sessionRes.ok()) {
            const sessionJson = await sessionRes.json() as {username?: string};
            sessionUser = String(sessionJson.username ?? "");
          }
        } finally {
          await sessionRes.dispose();
        }

        const [localDiscovered, peerDiscovered] = await Promise.all([
          this.resolvePortalServerNodeName(page.context().request, this.config.oscarBaseUrl),
          this.resolvePortalServerNodeName(peerContext, peerBaseUrl),
        ]);
        if (localDiscovered) {
          localNodeName = localDiscovered;
        }
        if (peerDiscovered) {
          expectedPeerNodeName = peerDiscovered;
        }

        await this.ensurePortalNationalStatisticsObservation(peerContext, peerBaseUrl);

        const createRes = await peerContext.post(
          `${peerBaseUrl}/sensorhub/session/admin/federation-tokens`,
          {
            headers: {"Content-Type": "application/json", Accept: "application/json"},
            data: {label: tokenLabel, role: "operator", expiresInDays: 1},
          },
        );
        const createStatus = createRes.status();
        try {
          if (createRes.ok()) {
            const payload = await createRes.json() as {token?: string; record?: {id?: string}};
            createdTokenId = String(payload?.record?.id ?? "");
            revokedTokenIdForAudit = createdTokenId;
            mintedRawToken = String(payload?.token ?? "");
          }
        } finally {
          await createRes.dispose();
        }

        const passed = sessionStatus === 200 &&
          sessionUser.toLowerCase() === peerUsername.toLowerCase() &&
          (createStatus === 200 || createStatus === 201) &&
          createdTokenId.length > 0 &&
          mintedRawToken.startsWith("oscar_fed_");
        return {
          passed,
          value: passed,
          observed: `peerSessionHttp=${sessionStatus}; peerUser=${sessionUser}; peerNode=${expectedPeerNodeName}; ` +
            `tokenCreateHttp=${createStatus}; tokenId=${createdTokenId || "none"}`,
        };
      });
      if (!tokenReady) return;

      const peerConnected = await this.check({
        scenario: "multi-node-federation",
        category: "federation",
        action: "connect federated peer node on /servers?auth=bearer via Bearer Federation Token",
        target: `${peerHost}:${peerPort}`,
        expected: "Add Server form submits over HTTPS with Bearer token, peer ConSys API responds HTTP 200, and peer node renders with Federation Token badge",
      }, async () => {
        await this.goto(page, "/servers?auth=bearer");
        await page.getByRole("heading", {name: "Nodes", exact: true}).waitFor({timeout: this.config.uiTimeoutMs});
        await page.getByRole("heading", {name: "Add a New Server", exact: true}).waitFor({timeout: this.config.uiTimeoutMs});

        const storedPrimaryName = await page.evaluate(() => {
          try {
            const parsed = JSON.parse(window.localStorage.getItem("osh_nodes") || "[]");
            if (Array.isArray(parsed) && parsed[0]?.name) {
              return String(parsed[0].name).trim();
            }
          } catch {
            // Ignore
          }
          return "";
        });
        if (storedPrimaryName) {
          localNodeName = storedPrimaryName;
        }

        for (let attempt = 0; attempt < 3; attempt++) {
          const staleItem = page.locator("li").filter({hasText: `${peerHost}:${peerPort}`}).first();
          if ((await staleItem.count()) === 0) break;
          const delBtn = staleItem.getByRole("button", {name: /^Delete$/i}).first();
          if (!(await delBtn.isVisible().catch(() => false))) break;
          await delBtn.click();
          await sleep(250);
        }

        let customPeerName = "";
        if (expectedPeerNodeName === localNodeName) {
          customPeerName = `${expectedPeerNodeName} (${peerHost})`;
          expectedPeerNodeName = customPeerName;
        }

        const tokenInput = page.getByTestId("node-federation-token-input");
        await tokenInput.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});

        if (customPeerName) {
          await page.getByLabel(/^Name$/i).first().fill(customPeerName);
        }
        await page.getByLabel(/^Address$/i).first().fill(peerHost);
        await page.getByLabel(/^Port$/i).first().fill(peerPort);
        const httpsNoticeVisible = await page.getByTestId("https-enforcement-notice").first().isVisible().catch(() => false);
        if (!httpsNoticeVisible) {
          const secureCheckbox = page.getByLabel(/Use a secure connection/i).first();
          if (!(await secureCheckbox.isChecked())) {
            await secureCheckbox.check();
          }
        }
        await tokenInput.fill(mintedRawToken);

        let peerApiBearer200 = false;
        let peerDatastreams200 = false;
        const onPeerRes = (res: Response) => {
          try {
            const parsed = new URL(res.url());
            if (parsed.origin !== peerOrigin) return;
            const authHdr = res.request().headers()["authorization"] ?? "";
            if (res.status() === 200 && /^Bearer\s+oscar_fed_/i.test(authHdr)) {
              if (/\/sensorhub\/api\/?$/.test(parsed.pathname) || /\/sensorhub\/api\/systems/.test(parsed.pathname)) {
                peerApiBearer200 = true;
              }
              if (/\/sensorhub\/api\/datastreams/.test(parsed.pathname)) {
                peerDatastreams200 = true;
              }
            }
          } catch {
            // Ignore malformed URLs
          }
        };
        page.on("response", onPeerRes);
        try {
          await page.getByRole("button", {name: /^Add Node$/i}).click();
          const cardState = await poll(
            async () => {
              const item = page.locator("li").filter({hasText: `${peerHost}:${peerPort}`}).first();
              const count = await item.count();
              const text = count > 0 ? await item.innerText().catch(() => "") : "";
              return {
                visible: count > 0,
                hasFederationBadge: /Federation Token/i.test(text),
                hasExpectedName: text.includes(expectedPeerNodeName),
                text: text.replace(/\s+/g, " ").trim(),
              };
            },
            (state) => state.visible && state.hasFederationBadge && state.hasExpectedName,
            {timeoutMs: this.config.eventTimeoutMs, intervalMs: 300, description: "federated peer card on /servers"},
          );

          await poll(
            async () => peerDatastreams200,
            (ready) => ready,
            {timeoutMs: 25_000, intervalMs: 300, description: "initial federated peer datastream discovery"},
          ).catch(() => false);

          const passed = peerApiBearer200 && cardState.visible && cardState.hasFederationBadge && cardState.hasExpectedName;
          const evidence = passed ? "" : await this.screenshotOnFailure(page, "multi-node-servers-connect-failed");
          return {
            passed,
            value: passed,
            observed: `peerApiBearer200=${peerApiBearer200}; peerDatastreams200=${peerDatastreams200}; ` +
              `localNode=${localNodeName}; peerNode=${expectedPeerNodeName}; card="${cardState.text}"`,
            evidence,
          };
        } finally {
          page.off("response", onPeerRes);
        }
      });
      if (!peerConnected) return;

      await this.check({
        scenario: "multi-node-federation",
        category: "national",
        action: "render unified multi-node statistics on /national-view",
        target: "/national-view",
        expected: "both the local primary site row and the federated peer site row render in .MuiDataGrid-row with valid numeric statistics and Bearer token preserved across SPA navigation",
      }, async () => {
        let peerNationalBearerVerified = false;
        const onNationalPeerRes = (res: Response) => {
          try {
            const parsed = new URL(res.url());
            if (parsed.origin !== peerOrigin) return;
            const checkHdr = (hdrs: Record<string, string>) => {
              const authHdr = hdrs["authorization"] ?? hdrs["Authorization"] ?? "";
              if (/^Bearer\s+oscar_fed_/i.test(authHdr) && res.status() === 200) {
                peerNationalBearerVerified = true;
              }
            };
            checkHdr(res.request().headers());
            if (!peerNationalBearerVerified) {
              void res.request().allHeaders().then(checkHdr).catch(() => undefined);
            }
          } catch {
            // Ignore malformed URLs
          }
        };
        page.on("response", onNationalPeerRes);
        try {
          await this.clickSpaNavItem(page, "nav-item-national", "/national-view");
          await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});

          const readSiteRowStats = async (siteName: string) => {
            const row = page.locator(".MuiDataGrid-row").filter({
              has: page.locator('[data-field="site"]', {hasText: siteName}),
            }).first();
            if ((await row.count()) === 0) return null;
            const values = {} as Record<NationalStatisticsField, string>;
            for (const field of NATIONAL_STATISTICS_FIELDS) {
              values[field] = await row.locator(`[data-field="${field}"]`).innerText();
            }
            return parseRenderedNationalStatistics(values);
          };

          const rendered = await poll(
            async () => {
              const rowCount = await page.locator(".MuiDataGrid-row").count();
              let localStats = null;
              let peerStats = null;
              try {
                localStats = await readSiteRowStats(localNodeName);
              } catch {
                localStats = null;
              }
              try {
                peerStats = await readSiteRowStats(expectedPeerNodeName);
              } catch {
                peerStats = null;
              }
              return {rowCount, localStats, peerStats, peerBearer: peerNationalBearerVerified};
            },
            (candidate) => candidate.rowCount >= 2 && candidate.localStats !== null && candidate.peerStats !== null && candidate.peerBearer,
            {
              timeoutMs: this.config.eventTimeoutMs,
              intervalMs: 400,
              description: `both ${localNodeName} and ${expectedPeerNodeName} rows on /national-view with Bearer auth`,
            },
          );

          const passed = rendered.rowCount >= 2 && rendered.localStats !== null && rendered.peerStats !== null && rendered.peerBearer;
          const evidence = passed ? "" : await this.screenshotOnFailure(page, "multi-node-national-view-failed");
          return {
            passed,
            observed: `rows=${rendered.rowCount}; peerBearer=${rendered.peerBearer}; local(${localNodeName})=${JSON.stringify(rendered.localStats)}; ` +
              `peer(${expectedPeerNodeName})=${JSON.stringify(rendered.peerStats)}`,
            evidence,
          };
        } finally {
          page.off("response", onNationalPeerRes);
        }
      });

      await this.check({
        scenario: "multi-node-federation",
        category: "vehicle-search",
        action: "correlate cross-node vehicle passes on /event-log and compare both portals in VehiclePassComparisonDialog",
        target: "/event-log and VehiclePassComparisonDialog",
        expected: "cross-origin Bearer GET to peer /sensorhub/buckets/adjudication/vehicle-search returns HTTP 200, summary shows >=2 passes across >=2 sites, and VehiclePassComparisonDialog renders passes from both nodes",
      }, async () => {
        const recentStartIso = new Date(Date.now() - 24 * 60 * 60 * 1_000).toISOString();
        const windowStartIso = new Date(Date.now() - 29 * 24 * 60 * 60 * 1_000).toISOString();
        const isoContainerPattern = /^[A-Z]{3}[UJZR]\d{7}$/;
        const collectVehicles = async (
          reqCtx: APIRequestContext,
          baseUrl: string,
        ): Promise<Map<string, string>> => {
          const map = new Map<string, string>();
          for (const startIso of [windowStartIso, recentStartIso]) {
            let res = await reqCtx.get(
              `${baseUrl}/sensorhub/buckets/adjudication/vehicle-search?matchMode=isNotEmpty&limit=50&startTime=${encodeURIComponent(startIso)}`,
              {headers: {Accept: "application/json"}, timeout: 90_000},
            );
            if (res.status() >= 500 && res.status() < 600) {
              await res.dispose();
              await new Promise((r) => setTimeout(r, 600));
              res = await reqCtx.get(
                `${baseUrl}/sensorhub/buckets/adjudication/vehicle-search?matchMode=isNotEmpty&limit=50&startTime=${encodeURIComponent(startIso)}`,
                {headers: {Accept: "application/json"}, timeout: 90_000},
              );
            }
            try {
              if (res.ok()) {
                const json = await res.json() as {
                  passes?: Array<{normalizedVehicleId?: unknown; vehicleId?: unknown}>;
                };
                for (const p of json.passes ?? []) {
                  const raw = String(p.vehicleId ?? p.normalizedVehicleId ?? "").trim();
                  const norm = String(p.normalizedVehicleId ?? raw)
                    .trim()
                    .toUpperCase()
                    .replace(/[^A-Z0-9]/g, "");
                  if (norm.length >= 4 && !map.has(norm)) {
                    map.set(norm, raw || norm);
                  }
                }
              }
            } finally {
              await res.dispose();
            }
            if (map.size > 0) break;
          }
          return map;
        };

        const [peerVehicles, localVehicles] = await Promise.all([
          collectVehicles(peerContext, peerBaseUrl),
          collectVehicles(page.context().request, this.config.oscarBaseUrl),
        ]);

        let targetNorm = "";
        let targetVehicleId = "";
        let correlationSeedSource = "existing-both-portals";

        const sharedIso = [...peerVehicles.keys()].find(
          (norm) => isoContainerPattern.test(norm) && localVehicles.has(norm),
        );
        const sharedSevenChar = [...peerVehicles.keys()].find(
          (norm) => norm.length >= 7 && localVehicles.has(norm),
        );
        if (sharedIso ?? sharedSevenChar) {
          targetNorm = (sharedIso ?? sharedSevenChar)!;
          targetVehicleId = targetNorm;
        }

        if (!targetNorm) {
          const preferredPeer = [...peerVehicles.keys()].find((norm) => /^[A-Z]{3}[UJZR]\d{7}$/.test(norm))
            ?? [...peerVehicles.keys()].find((norm) => norm.length >= 7);
          if (preferredPeer) {
            targetNorm = preferredPeer;
            targetVehicleId = preferredPeer;
            if (!localVehicles.has(targetNorm)) {
              await this.adjudicateRecentOccupancyViaApi({
                reqCtx: page.context().request,
                baseUrl: this.config.oscarBaseUrl,
                vehicleId: targetVehicleId,
                preferredLaneName: this.config.testLaneLabel,
                allowReservedRpmTrigger: true,
                windowStartIso,
              });
            }
            correlationSeedSource = `reused-peer-vehicle-adjudicated-${this.config.testLaneLabel}`;
          } else {
            const preferredLocalIso = [...localVehicles.keys()].find((norm) => /^[A-Z]{3}[UJZR]\d{7}$/.test(norm))
              ?? [...localVehicles.keys()].find((norm) => norm.length >= 7);
            targetNorm = preferredLocalIso ?? "EGHU3972694";
            targetVehicleId = targetNorm;
            await this.adjudicateRecentOccupancyViaApi({
              reqCtx: peerContext,
              baseUrl: peerBaseUrl,
              vehicleId: targetVehicleId,
              windowStartIso,
            });
            if (!localVehicles.has(targetNorm)) {
              await this.adjudicateRecentOccupancyViaApi({
                reqCtx: page.context().request,
                baseUrl: this.config.oscarBaseUrl,
                vehicleId: targetVehicleId,
                preferredLaneName: this.config.testLaneLabel,
                allowReservedRpmTrigger: true,
                windowStartIso,
              });
            }
            correlationSeedSource = "seeded-peer-and-local";
          }
        }

        let peerVehicleSearchHttp200 = false;
        let peerVehicleSearchBearerVerified = false;
        const peerSearchStatuses: number[] = [];
        const onVehicleSearchRes = (res: Response) => {
          try {
            const parsed = new URL(res.url());
            if (parsed.origin !== peerOrigin) return;
            if (res.request().method() !== "GET") return;
            if (!parsed.pathname.endsWith("/sensorhub/buckets/adjudication/vehicle-search")) return;
            const status = res.status();
            peerSearchStatuses.push(status);
            const checkAuthHeader = (hdrs: Record<string, string>) => {
              const authHdr = hdrs["authorization"] ?? hdrs["Authorization"] ?? "";
              if (/^Bearer\s+oscar_fed_/i.test(authHdr)) {
                peerVehicleSearchBearerVerified = true;
                if (status === 200) {
                  peerVehicleSearchHttp200 = true;
                }
              }
            };
            checkAuthHeader(res.request().headers());
            if (!peerVehicleSearchBearerVerified) {
              void res.request().allHeaders().then(checkAuthHeader).catch(() => undefined);
            }
          } catch {
            // Ignore malformed URLs
          }
        };

        page.on("response", onVehicleSearchRes);
        try {
          await this.clickSpaNavItem(page, "nav-item-events", "/event-log");
          await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});

          const searchInput = page.getByTestId("vehicle-id-search-input");
          await searchInput.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
          await searchInput.fill(targetVehicleId);
          await page.getByTestId("vehicle-id-search-submit").click();

          const summaryObs = await poll(
            async () => {
              const compareBtn = page.getByTestId("vehicle-search-compare-btn").first();
              const compareVisible = await compareBtn.isVisible().catch(() => false);
              const compareText = compareVisible ? (await compareBtn.innerText().catch(() => "")).trim() : "";
              const chip = page.getByTestId("vehicle-search-summary-chip").first();
              const chipVisible = await chip.isVisible().catch(() => false);
              const chipText = chipVisible ? (await chip.innerText().catch(() => "")).trim() : "";
              const statusTexts = await page.locator('[role="status"]').allInnerTexts().catch(() => []);
              const combinedStatus = [chipText, ...statusTexts].filter(Boolean).join(" | ").replace(/\s+/g, " ").trim();
              const countMatch = /\((\d+)\)/.exec(compareText);
              const passCount = countMatch?.[1] ? Number(countMatch[1]) : 0;
              const multiSiteMentioned = /\b([2-9]|\d{2,})\s+(?:node\(s\)|nodes?|sites?)\b/i.test(combinedStatus);
              return {
                compareVisible,
                compareText,
                chipText,
                combinedStatus,
                passCount,
                multiSiteMentioned,
                peerHttp200: peerVehicleSearchHttp200,
                peerBearer: peerVehicleSearchBearerVerified,
              };
            },
            (obs) => obs.compareVisible && obs.passCount >= 2 && obs.multiSiteMentioned && obs.peerHttp200 && obs.peerBearer,
            {timeoutMs: 90_000, intervalMs: 300, description: "cross-node Vehicle Search summary and Bearer GET 200"},
          );

          await page.getByTestId("vehicle-search-compare-btn").first().click();
          const dialog = page.getByTestId("vehicle-pass-comparison-dialog");
          await dialog.waitFor({state: "visible", timeout: 15_000});
          await dialog.getByTestId("vehicle-pass-table-region").waitFor({state: "visible", timeout: 15_000});

          const dialogObs = await poll(
            async () => {
              const rows = dialog.locator('[data-testid^="vehicle-pass-row-"]');
              const rowCount = await rows.count();
              const rowTexts = await rows.allInnerTexts().catch(() => []);
              const hasLocalNodePass = rowTexts.some((txt) => txt.includes(localNodeName));
              const hasPeerNodePass = rowTexts.some((txt) => txt.includes(expectedPeerNodeName));
              const hasFederatedBadge = rowTexts.some((txt) => /Federated/i.test(txt));
              return {rowCount, hasLocalNodePass, hasPeerNodePass, hasFederatedBadge};
            },
            (obs) => obs.rowCount >= 2 && obs.hasLocalNodePass && obs.hasPeerNodePass && obs.hasFederatedBadge,
            {timeoutMs: 20_000, intervalMs: 300, description: "VehiclePassComparisonDialog rows from both nodes"},
          );

          await dialog.getByRole("button", {name: /^close$/i}).last().click();
          await dialog.waitFor({state: "hidden", timeout: 10_000});
          await page.getByTestId("vehicle-id-search-clear").click();

          const passed = summaryObs.peerHttp200 &&
            summaryObs.peerBearer &&
            summaryObs.passCount >= 2 &&
            summaryObs.multiSiteMentioned &&
            dialogObs.rowCount >= 2 &&
            dialogObs.hasLocalNodePass &&
            dialogObs.hasPeerNodePass &&
            dialogObs.hasFederatedBadge;
          const evidence = passed ? "" : await this.screenshotOnFailure(page, "multi-node-vehicle-comparison-failed");
          return {
            passed,
            observed: `vehicleId=${targetVehicleId} (${correlationSeedSource}); peerSearchStatuses=${JSON.stringify(peerSearchStatuses)}; ` +
              `bearerVerified=${summaryObs.peerBearer}; compare="${summaryObs.compareText}"; ` +
              `dialogRows=${dialogObs.rowCount}; localPass=${dialogObs.hasLocalNodePass}; peerPass=${dialogObs.hasPeerNodePass}; federatedBadge=${dialogObs.hasFederatedBadge}`,
            evidence,
          };
        } finally {
          page.off("response", onVehicleSearchRes);
        }
      });
    } finally {
      await removePeerNodeFromViewer(page).catch((err) =>
        this.reporter.error("multi-node-federation", "remove-peer-node", err));
      await revokePeerToken().catch((err) =>
        this.reporter.error("multi-node-federation", "revoke-peer-token", err));
    }

    await this.check({
      scenario: "multi-node-federation",
      category: "teardown",
      action: "verify zero federated node or service-token residue after teardown",
      target: `${this.config.targetHost} and ${peerHost}`,
      expected: "primary Viewer /servers and localStorage contain zero peer host entries, and peer /sensorhub/session/admin/overview excludes the revoked Federation Service Token",
    }, async () => {
      const storageState = await page.evaluate((hostToCheck) => {
        const keys = ["osh_nodes", "osh_config_node", "persist:nodes", "persist:root"];
        const leakedKeys = keys.filter((k) => (window.localStorage.getItem(k) ?? "").includes(hostToCheck));
        let nodeCount = 0;
        try {
          const parsed = JSON.parse(window.localStorage.getItem("osh_nodes") || "[]");
          if (Array.isArray(parsed)) nodeCount = parsed.length;
        } catch {
          nodeCount = -1;
        }
        return {leakedKeys, nodeCount};
      }, peerHost);
      const peerCardRemaining = await page.locator("li").filter({hasText: `${peerHost}:${peerPort}`}).count();

      const ovRes = await peerContext.get(`${peerBaseUrl}/sensorhub/session/admin/overview`, {
        headers: {Accept: "application/json"},
      });
      const ovStatus = ovRes.status();
      let tokenAbsentOnPeer = false;
      try {
        if (ovRes.ok()) {
          const ovJson = await ovRes.json() as {
            federationTokens?: Array<{id?: string; label?: string}>;
          };
          tokenAbsentOnPeer = !(ovJson.federationTokens ?? []).some(
            (tok) =>
              (revokedTokenIdForAudit && tok.id === revokedTokenIdForAudit) ||
              tok.label === tokenLabel,
          );
        }
      } finally {
        await ovRes.dispose();
      }

      const passed = peerCardRemaining === 0 &&
        storageState.leakedKeys.length === 0 &&
        storageState.nodeCount === 1 &&
        ovStatus === 200 &&
        tokenAbsentOnPeer;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "multi-node-federation-teardown-failed");
      return {
        passed,
        observed: `peerCardRemaining=${peerCardRemaining}; leakedStorageKeys=${JSON.stringify(storageState.leakedKeys)}; ` +
          `oshNodesCount=${storageState.nodeCount}; peerOverviewHttp=${ovStatus}; tokenAbsentOnPeer=${tokenAbsentOnPeer}`,
        evidence,
      };
    });
  } finally {
    this.pendingFederationCleanup = undefined;
    await page.close().catch(() => undefined);
    await peerContext.dispose().catch(() => undefined);
  }
}
