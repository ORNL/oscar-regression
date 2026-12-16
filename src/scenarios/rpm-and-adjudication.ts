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
  OPERATOR_ASSESSMENT_ENDPOINTS,
  prepareBulkAdjudicationDialogForSubmit,
} from "../operator-assessment.js";
import {
  assessBulkProvenanceDelta,
  BULK_PROVENANCE_NOTE,
  extractBulkProvenanceSnapshot,
} from "../hardening-oracles.js";
import {isV420Release} from "../v420-analytics-and-admin.js";
import {isV430Release} from "../academy-oracles.js";
import {
  resolveDisposableLaneObsId,
  runOfflineLaneAdjudicationAndPoolIsolation,
} from "../offline-lane-adjudication.js";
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
  selectCandidateOccupancyDatastreamIds,
  type OccupancyDatastreamItem,
} from "../hardening-oracles.js";
import {execFileAsync, scopedViewIndicatorLocator, ProbeResult, CheckMetadata, ReportCase, ExportedAlarmArtifacts, GeneratedAlarmMedia, MAX_RETAINED_CATALOG_BYTES, parseBoundedJson, parseBoundedEventApiJson, directJournalInventoryValid, DashboardConnectionKind, DashboardConnectionState, DashboardFaultKind, DASHBOARD_FAULT_KINDS, DASHBOARD_FAULT_LABELS, REGRESSION_MEDIA_RETENTION, REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS, REGRESSION_ARCHIVE_RESOURCES, PARQUET_PRIMARY_OUTPUT_NAMES_3_11, PARQUET_PRIMARY_OUTPUT_NAMES_3_12, PARQUET_PRIMARY_OUTPUT_NAMES_4_0, LIVE_ONLY_OUTPUT_NAMES_4_0, PARQUET_PRIMARY_OUTPUT_NAMES, isReleaseAtLeast40, isRelease312, isReleaseAtLeast312, expectedParquetPrimaryOutputNames, expectedLiveOnlyOutputNames, parquetPrimaryOutputNamesMatchRelease, REGRESSION_ARCHIVE_POLICY, SHIPPING_STORAGE_POLICY, isVisible, CargoUffSmbFallbackConfig, buildCargoUffRestorePayload, CargoUffInitialIndexingValidationResult, validateCargoUffInitialIndexingContract, createSettledDataGridHelper} from "./helpers.js";
import {isWindowsReleasePath} from "../config.js";
import {execLinuxTargetShell} from "../ssh-mux.js";
import {
  assessN42NginxAndZeroBaseUrlErrors,
  isV440Release,
} from "../scada-runtime-oracles.js";
import type {ScenarioRunnerHost} from "./index.js";



export async function prepareReservedLane(this: ScenarioRunnerHost): Promise<void> {
  await this.scenario("reserved-lane-setup", async () => {
    const rpm = await this.emulator.get(this.config.testRpmId);
    this.originalRpmConfig = structuredClone(rpm.config);
    this.originalRpmRunning = rpm.running;
    this.originalRpmStatus = rpm.running
      ? await this.emulator.statusOrNull(this.config.testRpmId)
      : null;
    this.reporter.addMetadata({
      reservedRpmConfigSha256: createHash("sha256")
        .update(JSON.stringify(this.originalRpmConfig))
        .digest("hex"),
    });
    writeFileSync(
      join(this.reporter.evidenceDir, "reserved-rpm-original-config.json"),
      `${JSON.stringify(this.originalRpmConfig, null, 2)}\n`,
    );
    writeFileSync(
      join(this.reporter.evidenceDir, "reserved-rpm-original-state.json"),
      `${JSON.stringify({
        running: this.originalRpmRunning,
        faults: this.originalRpmStatus ? {
          gammaHigh: this.originalRpmStatus.gh_fault,
          gammaLow: this.originalRpmStatus.gl_fault,
          neutronHigh: this.originalRpmStatus.nh_fault,
          tamper: this.originalRpmStatus.tamper_fault,
        } : null,
      }, null, 2)}\n`,
    );
    await this.emulator.clearFaults(this.config.testRpmId);
    await this.emulator.waitForIdle(this.config.testRpmId);
    await this.emulator.replaceConfig(this.config.testRpmId, this.emulator.quietConfig(rpm.config));
    this.reservedLanePrepared = true;
    const status = await this.emulator.waitForConnected(this.config.testRpmId);
    this.reporter.outcome(
      "reserved-lane-setup", "harness", "isolate reserved RPM", this.config.testRpmId,
      "automatic occupancies and alarms disabled; OSCAR client reconnected",
      `state=${status.state}; clients=${status.connected_clients}`, "correct", 0,
    );
  }, true);
  if (!this.reservedLanePrepared) throw new Error(`Could not prepare ${this.config.testRpmId}`);
}



export async function restoreReservedLane(this: ScenarioRunnerHost): Promise<void> {
  if (!this.originalRpmConfig) return;
  this.metrics.setPhase("reserved-lane-cleanup");
  this.browser.setScenario("reserved-lane-cleanup");
  try {
    const rpm = await this.emulator.get(this.config.testRpmId);
    if (!rpm.running) await this.emulator.start(this.config.testRpmId);
    await this.emulator.clearFaults(this.config.testRpmId);
    await this.emulator.replaceConfig(this.config.testRpmId, this.originalRpmConfig);
    if (this.originalRpmStatus) {
      for (const [type, active] of [
        ["gh", this.originalRpmStatus.gh_fault],
        ["gl", this.originalRpmStatus.gl_fault],
        ["nh", this.originalRpmStatus.nh_fault],
        ["tamper", this.originalRpmStatus.tamper_fault],
      ] as const) {
        if (active) await this.emulator.fault(this.config.testRpmId, type, true);
      }
    }
    if (this.originalRpmRunning === false) {
      await this.emulator.stop(this.config.testRpmId);
      await this.emulator.waitForStopped(this.config.testRpmId);
    }
    const restored = await this.emulator.get(this.config.testRpmId);
    const configMatches = JSON.stringify(restored.config) === JSON.stringify(this.originalRpmConfig);
    const runningMatches = restored.running === this.originalRpmRunning;
    const restoredStatus = restored.running ? await this.emulator.statusOrNull(this.config.testRpmId) : null;
    const faultsMatch = !this.originalRpmStatus || Boolean(restoredStatus &&
      restoredStatus.gh_fault === this.originalRpmStatus.gh_fault &&
      restoredStatus.gl_fault === this.originalRpmStatus.gl_fault &&
      restoredStatus.nh_fault === this.originalRpmStatus.nh_fault &&
      restoredStatus.tamper_fault === this.originalRpmStatus.tamper_fault);
    this.reporter.outcome(
      "reserved-lane-cleanup", "cleanup", "restore original RPM configuration", this.config.testRpmId,
      "exact original configuration, running state, and fault state restored",
      `configuration match=${configMatches}; running match=${runningMatches}; faults match=${faultsMatch}`,
      configMatches && runningMatches && faultsMatch ? "correct" : "incorrect", 0,
    );
  } catch (error) {
    this.reporter.outcome(
      "reserved-lane-cleanup", "cleanup", "restore original RPM configuration", this.config.testRpmId,
      "exact original configuration restored and RPM reconnected", "cleanup failed", "incorrect", 0, "", describeError(error),
    );
    this.reporter.error("reserved-lane-cleanup", "emulator", error);
  }
}



export async function waitHealthText(this: ScenarioRunnerHost, page: Page, expected: string | RegExp, timeoutMs = 45_000): Promise<string> {
  await this.goto(page, "/health");
  const row = this.healthRow(page);
  await row.waitFor({timeout: timeoutMs});
  const description = typeof expected === "string" ? expected : expected.toString();
  await poll(
    () => row.innerText(),
    (value) => typeof expected === "string"
      ? value.toLowerCase().includes(expected.toLowerCase())
      : expected.test(value),
    {timeoutMs, intervalMs: 500, description: `${this.config.testLaneLabel} health to match ${description}`},
  );
  return row.innerText();
}



export async function waitHealthRpmConnection(this: ScenarioRunnerHost, page: Page, state: "online" | "offline", timeoutMs = 45_000, requireTamperClear = false): Promise<string> {
  await this.goto(page, "/health");
  const row = this.healthRow(page);
  await row.waitFor({timeout: timeoutMs});
  await poll(
    () => row.innerText(),
    (value) => healthRowHasRpmConnectionState(value, state) &&
      (!requireTamperClear || /Tamper:\s*Clear/i.test(value)),
    {timeoutMs, intervalMs: 1_000,
      description: `${this.config.testLaneLabel} RPM health to become ${state}` +
        (requireTamperClear ? " with Tamper clear" : "")},
  );
  return row.innerText();
}



export async function connectionFault(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  const preStopClients = Math.max(
    1,
    (await this.emulator.statusOrNull(this.config.testRpmId))?.connected_clients ?? 1,
  );
  let stopped = false;
  try {
    await this.emulator.stop(this.config.testRpmId);
    stopped = true;
    await this.emulator.waitForStopped(this.config.testRpmId);
    await this.check({
      scenario: "rpm-connection", category: "health", action: "detect RPM disconnection",
      target: this.config.testLaneLabel, expected: "Status of Health shows the reserved RPM Offline",
    }, async () => {
      const text = await this.waitHealthRpmConnection(page, "offline", 60_000);
      return {passed: healthRowHasRpmConnectionState(text, "offline"), observed: text};
    });
    await this.check({
      scenario: "rpm-connection", category: "dashboard-health", action: "show disconnected RPM independently on dashboard",
      target: this.config.testLaneLabel, expected: "dashboard RPM icon is Offline while every camera icon remains Online",
    }, async () => {
      const rpmCount = await this.waitDashboardConnectionState(page, "rpm", "offline", 60_000);
      const cameraCount = await this.waitDashboardConnectionState(page, "camera", "online", 60_000);
      const passed = rpmCount === 1 && cameraCount > 0;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-rpm-offline");
      return {
        passed,
        observed: `RPM Offline indicators=${rpmCount}; camera Online indicators=${cameraCount}`,
        evidence,
      };
    });
  } finally {
    if (stopped) {
      await this.emulator.start(this.config.testRpmId).catch(() => undefined);
      const reconnected = await this.emulator.waitForConnected(this.config.testRpmId, 60_000, 1);
      if (preStopClients > 1 && reconnected.connected_clients < preStopClients) {
        await this.emulator.waitForConnected(this.config.testRpmId, 25_000, preStopClients).catch(() => undefined);
      }
    }
  }
  await this.check({
    scenario: "rpm-connection", category: "health", action: "detect RPM reconnection",
    target: this.config.testLaneLabel,
    expected: "Status of Health returns the reserved RPM to Online with an explicit Tamper: Clear baseline",
  }, async () => {
    const text = await this.waitHealthRpmConnection(page, "online", 60_000, true);
    return {
      passed: healthRowHasRpmConnectionState(text, "online") && /Tamper:\s*Clear/i.test(text),
      observed: text,
    };
  });
  await this.check({
    scenario: "rpm-connection", category: "dashboard-health", action: "show reconnected RPM on dashboard",
    target: this.config.testLaneLabel, expected: "dashboard RPM and every camera icon are Online after reconnection",
  }, async () => {
    const rpmCount = await this.waitDashboardConnectionState(page, "rpm", "online", 60_000);
    const cameraCount = await this.waitDashboardConnectionState(page, "camera", "online", 60_000);
    const passed = rpmCount === 1 && cameraCount > 0;
    const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-rpm-reconnected");
    return {
      passed,
      observed: `RPM Online indicators=${rpmCount}; camera Online indicators=${cameraCount}`,
      evidence,
    };
  });
  await page.close();
}



export function faultFlag(this: ScenarioRunnerHost, status: RpmStatus, type: "gh" | "gl" | "nh" | "tamper"): boolean {
  if (type === "gh") return status.gh_fault;
  if (type === "gl") return status.gl_fault;
  if (type === "nh") return status.nh_fault;
  return status.tamper_fault;
}



export async function faultViaApi(this: ScenarioRunnerHost, page: Page, type: "gh" | "gl" | "nh", label: string, dashboardKind: "gamma-high" | "gamma-low" | "neutron-high"): Promise<void> {
  try {
    await this.emulator.waitForIdle(this.config.testRpmId);
    await this.emulator.fault(this.config.testRpmId, type, true);
    await this.emulator.waitForStatus(this.config.testRpmId, (status) => this.faultFlag(status, type), `${type} fault to assert`);
    // Wait one full 5s emulator status-broadcast cycle before loading /health so the initial
    // /health REST snapshot already observes the fault (avoiding a 30s /health poll wait and
    // keeping StatusTable within page 1 of 15 rows).
    await sleep(6_000);
    await this.check({
      scenario: "rpm-faults", category: "fault-detection", action: `detect ${label}`,
      target: this.config.testLaneLabel, expected: `${label}: Fault appears in Status of Health`,
    }, async () => {
      const text = await this.waitHealthText(page, `${label}: Fault`);
      return {passed: text.includes(`${label}: Fault`), observed: `${label}: Fault visible`};
    });
    await this.check({
      scenario: "rpm-faults", category: "dashboard-health", action: `show ${label} on dashboard`,
      target: this.config.testLaneLabel, expected: `${label} compact indicator is Active with an accessible fault label`,
    }, async () => {
      const count = await this.waitDashboardFaultState(page, dashboardKind, "active");
      const indicator = this.dashboardFault(page, dashboardKind);
      const labelText = await indicator.first().getAttribute("aria-label") ?? "";
      const passed = count === 1 && labelText === `${label}: Fault`;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, `dashboard-${dashboardKind}-active`);
      return {passed, observed: `active indicators=${count}; aria-label=${labelText}`, evidence};
    });
  } finally {
    await this.emulator.fault(this.config.testRpmId, type, false).catch((error) => this.reporter.error("rpm-faults", `clear-${type}`, error));
  }
  await this.emulator.waitForStatus(this.config.testRpmId, (status) => !this.faultFlag(status, type), `${type} fault to clear`);
  // Wait one full 5s emulator status-broadcast cycle before loading /health so clear lands on first snapshot.
  await sleep(6_000);
  await this.check({
    scenario: "rpm-faults", category: "fault-resolution", action: `resolve ${label}`,
    target: this.config.testLaneLabel, expected: `${label}: Clear appears in Status of Health`,
  }, async () => {
    const text = await this.waitHealthText(page, `${label}: Clear`);
    return {passed: text.includes(`${label}: Clear`), observed: `${label}: Clear visible`};
  });
  await this.check({
    scenario: "rpm-faults", category: "dashboard-health", action: `clear ${label} from dashboard`,
    target: this.config.testLaneLabel, expected: `${label} compact indicator disappears after the fault clears`,
  }, async () => {
    const count = await this.waitDashboardFaultState(page, dashboardKind, "clear");
    return {passed: count === 0, observed: `remaining indicators=${count}`};
  });
}



export async function tamperViaEmulatorGui(this: ScenarioRunnerHost, page: Page): Promise<void> {
  const emulatorPage = await this.browser.emulatorPage();
  try {
    await emulatorPage.goto(this.config.rpmEmulatorUrl, {waitUntil: "domcontentloaded"});
    const card = emulatorPage.locator(`.rpm-card[data-id="${this.config.testRpmId}"]`);
    await card.waitFor();
    const tamper = card.locator('[data-action="tamper"]');
    await tamper.click();
    await this.emulator.waitForStatus(this.config.testRpmId, (status) => status.tamper_fault, "tamper to assert through emulator GUI");
    await this.check({
      scenario: "rpm-faults", category: "emulator-control", action: "assert tamper with emulator GUI",
      target: this.config.testRpmId, expected: "tamper button becomes active and RPM status reports tamper",
    }, async () => {
      await poll(
        () => tamper.getAttribute("class"),
        (className) => Boolean(className?.includes("active")),
        {timeoutMs: 10_000, intervalMs: 500, description: "tamper button active state"},
      );
      return {passed: true, observed: "emulator GUI control active; API status true"};
    });
    await this.check({
      scenario: "rpm-faults", category: "fault-detection", action: "detect Tamper",
      target: this.config.testLaneLabel, expected: "Tamper: Fault appears in Status of Health",
    }, async () => {
      const text = await this.waitHealthText(page, "Tamper: Fault");
      return {passed: text.includes("Tamper: Fault"), observed: "Tamper: Fault visible"};
    });
    await this.check({
      scenario: "rpm-faults", category: "dashboard-health", action: "show Tamper on dashboard",
      target: this.config.testLaneLabel, expected: "Tamper compact indicator is Active and exposes the lane-specific clear control",
    }, async () => {
      const count = await this.waitDashboardFaultState(page, "tamper", "active");
      const indicatorLabel = await this.dashboardFault(page, "tamper").getAttribute("aria-label") ?? "";
      const clearButton = this.dashboardCard(page).getByRole("button", {name: /clear tamper/i});
      const buttonVisible = await clearButton.isVisible().catch(() => false);
      const passed = count === 1 && indicatorLabel === "Tamper: Fault" && buttonVisible;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-tamper-active");
      return {
        passed,
        observed: `active indicators=${count}; aria-label=${indicatorLabel}; clear control visible=${buttonVisible}`,
        evidence,
      };
    });
    await this.check({
      scenario: "rpm-faults", category: "dashboard-health", action: "clear Tamper without opening lane details",
      target: this.config.testLaneLabel, expected: "clear-tamper opens its confirmation in place, posts the manual clear command, and removes the SensorHub Tamper indicator without navigating",
    }, async () => {
      const originalPath = normalizePathname(new URL(page.url()).pathname);
      const clearButton = this.dashboardCard(page).getByRole("button", {name: /clear tamper/i});
      await clearButton.click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({timeout: this.config.uiTimeoutMs});
      const pathAfterOpen = normalizePathname(new URL(page.url()).pathname);
      const commandResponsePromise = page.waitForResponse((response) => {
        let pathname = "";
        try { pathname = new URL(response.url()).pathname; } catch { return false; }
        return response.request().method() === "POST" &&
          /\/controlstreams\/[^/]+\/commands\/?$/.test(pathname);
      }, {timeout: this.config.uiTimeoutMs});
      await dialog.getByRole("button", {name: /clear tamper/i}).click();
      const commandResponse = await commandResponsePromise;
      if (!commandResponse.ok()) {
        throw new Error(`Manual tamper clear returned HTTP ${commandResponse.status()}`);
      }
      await poll(
        () => this.dashboardFault(page, "tamper").count(),
        (count) => count === 0,
        {timeoutMs: 60_000, intervalMs: 1_000, description: "dashboard Tamper indicator to clear after command"},
      );
      const finalPath = normalizePathname(new URL(page.url()).pathname);
      const stayedOnDashboard = originalPath === "/" && pathAfterOpen === "/" && finalPath === "/";
      const passed = stayedOnDashboard;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-tamper-clear-isolation");
      return {
        passed,
        observed: `command HTTP ${commandResponse.status()}; paths=${originalPath}|${pathAfterOpen}|${finalPath}; SensorHub Tamper active=false`,
        evidence,
      };
    });
  } finally {
    await this.emulator.fault(this.config.testRpmId, "tamper", false).catch(() => undefined);
    await emulatorPage.close();
  }
  await this.check({
    scenario: "rpm-faults", category: "fault-resolution", action: "resolve Tamper",
    target: this.config.testLaneLabel, expected: "Tamper: Clear appears in Status of Health",
  }, async () => {
    const text = await this.waitHealthText(page, "Tamper: Clear");
    return {passed: text.includes("Tamper: Clear"), observed: "Tamper: Clear visible"};
  });
  await this.check({
    scenario: "rpm-faults", category: "dashboard-health", action: "keep cleared Tamper hidden on dashboard",
    target: this.config.testLaneLabel, expected: "Tamper compact indicator remains absent after a fresh health snapshot",
  }, async () => {
    const count = await this.waitDashboardFaultState(page, "tamper", "clear");
    return {passed: count === 0, observed: `remaining indicators=${count}`};
  });
}



export async function faults(this: ScenarioRunnerHost): Promise<void> {
  const page = await this.browser.oscarPage();
  try {
    await this.faultViaApi(page, "gh", "Gamma high", "gamma-high");
    await this.faultViaApi(page, "gl", "Gamma low", "gamma-low");
    await this.faultViaApi(page, "nh", "Neutron high", "neutron-high");
    await this.tamperViaEmulatorGui(page);
    await this.check({
      scenario: "rpm-faults",
      category: "fault-detection",
      action: "render rolling 24-hour and live fault history in Lane View StatusTable",
      target: this.config.testLaneLabel,
      expected: "Lane View Fault Table lists Fault - Gamma High, Fault - Gamma Low, Fault - Neutron High, and Tamper with valid timestamps",
    }, async () => {
      await this.goto(page, "/");
      await this.ensureDashboardLaneStatusExpanded(page);
      await page.getByTestId(`lane-health-card-${this.config.testLaneLabel}`).getByRole("link").click();
      await page.waitForURL(/\/lane-view/, {timeout: this.config.uiTimeoutMs});
      const faultToggle = page.getByRole("button", {name: /fault table/i});
      await faultToggle.waitFor({timeout: this.config.uiTimeoutMs});
      await faultToggle.click();

      const expectedStatuses = [
        "Fault - Gamma High",
        "Fault - Gamma Low",
        "Fault - Neutron High",
        "Tamper",
      ] as const;

      const readFaultRows = async () => {
        if ((await faultToggle.getAttribute("aria-pressed").catch(() => null)) !== "true") {
          await faultToggle.click().catch(() => undefined);
        }
        const grids = page.locator(".MuiDataGrid-root:visible");
        const grid = grids.last();
        const rows = grid.locator(".MuiDataGrid-row");
        return rows.evaluateAll((elements) => elements.map((row) => ({
          status: (row.querySelector('[data-field="status"]')?.textContent ?? "").trim(),
          timestamp: (row.querySelector('[data-field="timestamp"]')?.textContent ?? "").trim(),
        })).filter((entry) => entry.status.length > 0));
      };

      const rows = await poll(
        readFaultRows,
        (candidate) => assessLaneViewStatusTableFaults(candidate, expectedStatuses),
        {
          timeoutMs: 30_000,
          intervalMs: 500,
          description: `${this.config.testLaneLabel} Lane View Fault Table to render all four fault types with valid timestamps`,
        },
      ).catch(readFaultRows);

      const passed = assessLaneViewStatusTableFaults(rows, expectedStatuses);
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "lane-view-status-table-faults");
      return {
        passed,
        observed: `rows=${rows.length}; statuses=${[...new Set(rows.map((r) => r.status))].join("|") || "none"}`,
        evidence,
      };
    });
  } finally {
    await this.emulator.clearFaults(this.config.testRpmId).catch((error) => this.reporter.error("rpm-faults", "final-clear", error));
    await page.close();
  }
}



export function alarmMediaRunKey(this: ScenarioRunnerHost): string {
  return safeName(this.reporter.runId).replaceAll(/[.-]+/g, "_").slice(-80);
}



export async function configuredAlarmCameraUids(this: ScenarioRunnerHost): Promise<string[]> {
  if (this.alarmCameraUids) return this.alarmCameraUids;
  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/");
    await this.ensureDashboardLaneStatusExpanded(page);
    const cameras = this.dashboardCard(page).locator(
      `[data-testid="lane-health-${this.config.testLaneLabel}-camera"]`,
    );
    await cameras.first().waitFor({timeout: this.config.uiTimeoutMs});
    const componentIds = (await cameras.evaluateAll(nodes => nodes.map(node =>
      (node.getAttribute("data-component-id") ?? "").trim())))
      .filter(Boolean);
    const response = await page.context().request.get(this.viewerUrl(
      "/sensorhub/api/systems?searchMembers=true&validTime=latest&limit=500",
    ));
    try {
      if (!response.ok()) throw new Error(`camera systems catalog returned HTTP ${response.status()}`);
      const catalog = await response.json();
      this.alarmCameraUids = cameraUidsForSystemComponents(catalog, componentIds);
      this.alarmLaneUid = laneUidForSystemName(catalog, this.config.testLaneLabel);
      return this.alarmCameraUids;
    } finally {
      await response.dispose();
    }
  } finally {
    await page.close();
  }
}



export async function configuredAlarmLaneUid(this: ScenarioRunnerHost): Promise<string> {
  if (!this.alarmLaneUid) await this.configuredAlarmCameraUids();
  if (!this.alarmLaneUid) throw new Error("the reserved lane has no authoritative OSH lane UID");
  return this.alarmLaneUid;
}



export async function ensureAlarmMediaBaseline(this: ScenarioRunnerHost, scenario: string): Promise<void> {
  if (!this.selected("storage-lifecycle") || this.alarmMediaBaselineCreated ||
      this.config.storageWorkflow === "disabled") return;
  if (!this.config.oscarSshTarget || !this.config.oscarReleaseDirectory) {
    if (this.config.storageWorkflow === "required") {
      throw new Error("Required alarm-media forensics need OSCAR_SSH_TARGET and OSCAR_RELEASE_DIR");
    }
    return;
  }
  this.alarmMediaProbe ??= this.createStorageProbe();
  if (!this.cameraRecordingLogStartedAt) {
    const marker = await this.alarmMediaProbe.runJson<{startedAt: string}>(
      "camera-recording-log-start",
    );
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z$/.test(marker.startedAt)) {
      throw new Error("Camera-recording log probe returned an invalid start time");
    }
    this.cameraRecordingLogStartedAt = marker.startedAt;
  }
  const created = await this.check({
    scenario,
    category: "alarm-media",
    action: "capture pre-trigger alarm-media baseline",
    target: this.config.testLaneLabel,
    expected: "a private pre-trigger baseline inventories finalized and partial clips before any generated event exists",
  }, async () => {
    const value = await this.alarmMediaProbe!.runJson<{
      baselineCreated: boolean;
      baselineFinalized: number;
      baselinePartials: number;
    }>("alarm-media-baseline", [this.alarmMediaRunKey()]);
    const passed = value.baselineCreated === true &&
      Number.isSafeInteger(value.baselineFinalized) && value.baselineFinalized >= 0 &&
      Number.isSafeInteger(value.baselinePartials) && value.baselinePartials >= 0;
    return {passed, value: passed, observed: JSON.stringify(value)};
  });
  if (!created) throw new Error("Alarm trigger refused because its scoped media baseline failed");
  this.alarmMediaBaselineCreated = true;
}



export async function resolveAlarmEventUuid(this: ScenarioRunnerHost, page: Page, row: Locator, type: "gamma" | "neutron", occupancyCount: number, scenario: string): Promise<string | undefined> {
  return this.check({
    scenario,
    category: "event-identity",
    action: `resolve exact ${type} alarm UUID`,
    target: `${this.config.testLaneLabel}:${occupancyCount}`,
    expected: "the selected Event Log row opens an Event Details URL with the same nonblank occupancy UUID",
  }, async () => {
    await Promise.all([
      page.waitForURL(
        (url) => normalizePathname(url.pathname) === "/event-details",
        {timeout: this.config.eventTimeoutMs, waitUntil: "domcontentloaded"},
      ),
      row.dblclick(),
    ]);
    const uuidValue = page.getByTestId("event-uuid-value");
    await uuidValue.waitFor({timeout: this.config.eventTimeoutMs});
    const hydrateDeadline = Date.now() + Math.min(this.config.eventTimeoutMs, 15_000);
    let eventId = (await uuidValue.innerText()).trim();
    let url = new URL(page.url());
    while (
      Date.now() < hydrateDeadline &&
      (!isPublicObservationId(eventId) || url.searchParams.get("eventId") !== eventId)
    ) {
      await sleep(150);
      eventId = (await uuidValue.innerText()).trim();
      url = new URL(page.url());
    }
    const alreadyResolved = this.resolvedAlarmEventIds.has(eventId);
    const passed = isPublicObservationId(eventId) && url.searchParams.get("eventId") === eventId &&
      !alreadyResolved;
    if (passed) this.resolvedAlarmEventIds.add(eventId);
    return {
      passed,
      value: passed ? eventId : undefined,
      observed: `UUID=${eventId || "missing"}; URL identity matches=${url.searchParams.get("eventId") === eventId}; ` +
        `new to this run=${!alreadyResolved}`,
      evidence: passed ? "" : await this.screenshotOnFailure(page, `${scenario}-${type}-uuid`),
    };
  });
}



export async function browserMp4Metadata(this: ScenarioRunnerHost, page: Page, paths: readonly string[]): Promise<Array<{path: string; loaded: boolean; duration: number; width: number; height: number}>> {
  const urls = paths.map(path => ({path, url: this.viewerUrl(`/sensorhub/buckets/${path}`)}));
  return page.evaluate(async ({items, timeoutMs}) => {
    const results: Array<{path: string; loaded: boolean; duration: number; width: number; height: number}> = [];
    for (const item of items) {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.style.display = "none";
      document.body.append(video);
      const metadata = await new Promise<{loaded: boolean; duration: number; width: number; height: number}>(resolve => {
        let settled = false;
        let timer = 0;
        timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          resolve({
            loaded: false,
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            width: video.videoWidth,
            height: video.videoHeight,
          });
        }, timeoutMs);
        video.addEventListener("loadedmetadata", () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve({
            loaded: video.readyState >= HTMLMediaElement.HAVE_METADATA,
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            width: video.videoWidth,
            height: video.videoHeight,
          });
        }, {once: true});
        video.addEventListener("error", () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve({
            loaded: false,
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            width: video.videoWidth,
            height: video.videoHeight,
          });
        }, {once: true});
        video.src = item.url;
        video.load();
      });
      video.removeAttribute("src");
      video.load();
      video.remove();
      results.push({path: item.path, ...metadata});
    }
    return results;
  }, {items: urls, timeoutMs: Math.min(this.config.eventTimeoutMs, 30_000)});
}



export async function captureAlarmMedia(this: ScenarioRunnerHost, page: Page, eventId: string, type: "gamma" | "neutron", occupancyCount: number, scenario: string): Promise<void> {
  const association = await this.check({
    scenario,
    category: "alarm-media",
    action: `bind ${type} alarm UUID to camera clips`,
    target: eventId,
    expected: "authoritative result.videoPaths contains one unique generation-qualified MP4 for every OSH camera system on the lane",
  }, async () => {
    const cameraUids = await this.configuredAlarmCameraUids();
    const value = await poll(async () => {
      const response = await page.context().request.get(
        this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(eventId)}`),
        {headers: {Accept: "application/om+json"}},
      );
      try {
        if (!response.ok()) throw new Error(`observation resource returned HTTP ${response.status()}`);
        return assessAlarmVideoObservation(await response.json(), eventId, cameraUids);
      } finally {
        await response.dispose();
      }
    }, candidate => candidate.paths.length === cameraUids.length, {
      timeoutMs: this.config.eventTimeoutMs,
      intervalMs: 1_000,
      description: `${type} alarm ${eventId} to persist authoritative videoPaths`,
    });
    assertAlarmVideoAssociationUnique(
      value,
      [...this.generatedAlarmMedia.values()].map(item => item.association),
    );
    return {
      passed: true,
      value,
      observed: `${value.paths.length} unique path(s); cameras=${value.paths.map(path => path.cameraUid).join(",")}`,
    };
  });
  if (!association) return;
  this.generatedAlarmMedia.set(eventId, {alarmType: type, occupancyCount, association});

  if (this.alarmMediaProbe) {
    await this.check({
      scenario,
      category: "alarm-media",
      action: `verify ${type} source objects exist`,
      target: eventId,
      expected: "every persisted video path is a non-symlink, nonzero source object in the videos bucket",
    }, async () => {
      const value = await this.alarmMediaProbe!.runJson<{paths: number; existing: number; nonzero: number}>(
        "alarm-media-source-status",
        association.paths.map(({path}) => path),
      );
      const passed = value.paths === association.paths.length && value.existing === value.paths &&
        value.nonzero === value.paths;
      return {passed, observed: JSON.stringify(value)};
    });
  }

  await this.check({
    scenario,
    category: "alarm-media",
    action: `load ${type} alarm MP4 metadata in Chromium`,
    target: eventId,
    expected: "every persisted camera MP4 reaches browser loadedmetadata with a positive duration and dimensions",
  }, async () => {
    const metadata = await this.browserMp4Metadata(page, association.paths.map(({path}) => path));
    const passed = metadata.length === association.paths.length && metadata.every(item =>
      item.loaded && item.duration > 0 && item.width > 0 && item.height > 0);
    return {
      passed,
      observed: metadata.map(item =>
        `${item.path}: loaded=${item.loaded}, duration=${item.duration}, ${item.width}x${item.height}`).join("; "),
      evidence: passed ? "" : await this.screenshotOnFailure(page, `${scenario}-${type}-mp4`),
    };
  });
}



export async function triggerAlarm(this: ScenarioRunnerHost, type: "gamma" | "neutron", scenario = "rpm-alarms"): Promise<AlarmTriggerIdentity | undefined> {
  await this.ensureAlarmMediaBaseline(scenario);
  const before = await this.emulator.waitForIdle(this.config.testRpmId);
  const initiatedAtEpochMs = Date.now();
  await this.emulator.trigger(this.config.testRpmId, type === "gamma", type === "neutron");
  const active = await this.emulator.waitForStatus(
    this.config.testRpmId,
    (status) => status.state === "OCCUPIED" && (type === "gamma" ? status.is_gamma_alarm : status.is_neutron_alarm),
    `${type} alarm to latch`,
    30_000,
  );
  this.reporter.outcome(
    scenario, "emulator-control", `trigger ${type} alarm`, this.config.testRpmId,
    `occupancy count advances past ${before.occupancy_count} and ${type} latch becomes true`,
    `occupancy=${active.occupancy_count}; gamma=${active.is_gamma_alarm}; neutron=${active.is_neutron_alarm}`,
    active.occupancy_count > before.occupancy_count ? "correct" : "incorrect", 0,
  );
  await this.emulator.waitForIdle(this.config.testRpmId, this.config.eventTimeoutMs);
  return {occupancyCount: active.occupancy_count, initiatedAtEpochMs};
}



export async function findAlarmRow(this: ScenarioRunnerHost, page: Page, statusText: RegExp, trigger: AlarmTriggerIdentity): Promise<Locator> {
  await this.goto(page, "/event-log");
  await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
  const normalizedStatus = statusText.source.trim().toLowerCase();
  const statusOption = normalizedStatus === "gamma"
    ? "Gamma"
    : normalizedStatus === "neutron"
      ? "Neutron"
      : undefined;
  await this.applyLaneEventFilter(page, statusOption);
  const row = await poll(async () => {
    const laneRows = page.locator(".MuiDataGrid-row").filter({hasText: this.config.testLaneLabel});
    const count = await laneRows.count();
    for (let index = 0; index < count; index++) {
      const candidate = laneRows.nth(index);
      const occupancyCount = await candidate.locator('[data-field="occupancyCount"]').innerText().catch(() => "");
      const startTime = await candidate.locator('[data-field="startTime"]').innerText().catch(() => "");
      const text = await candidate.innerText();
      if (alarmRowMatchesTrigger({occupancyCount, startTime, text}, statusText, trigger)) {
        return candidate;
      }
    }
    return null;
  }, (candidate): candidate is Locator => candidate !== null, {
    timeoutMs: this.config.eventTimeoutMs,
    intervalMs: 1_000,
    description: `${statusText} occupancy ${trigger.occupancyCount} created after its trigger for ${this.config.testLaneLabel}`,
  });
  if (!row) throw new Error(
    `No new ${statusText} occupancy ${trigger.occupancyCount} found for ${this.config.testLaneLabel}`,
  );
  return row;
}



export async function verifyDashboardAlarmDateFilter(this: ScenarioRunnerHost, page: Page): Promise<void> {
  await this.check({
    scenario: "rpm-alarms", category: "events", action: "apply Dashboard alarm start-time filter",
    target: "Dashboard authenticated observations API",
    expected: "after generated alarms exist, the Dashboard's unadjudicated alarm predicate plus an exclusive start-time cutoff returns HTTP 200, a positive count, and only matching rows",
  }, async () => {
    const sourcePromise = this.waitForEventObservationPage(page, "dashboard-alarms");
    await this.goto(page, "/");
    const sourceResponse = await sourcePromise;
    return this.advancedDateFilterApiOracle(page, sourceResponse, true);
  });
}



export async function alarms(this: ScenarioRunnerHost): Promise<void> {
  if (!this.originalRpmConfig) throw new Error("Original RPM configuration is unavailable");
  const page = await this.browser.oscarPage();
  const generated: Array<{type: "gamma" | "neutron"; trigger: AlarmTriggerIdentity}> = [];
  const quiet = this.emulator.quietConfig(this.originalRpmConfig);
  try {
    await this.ensureAlarmMediaBaseline("rpm-alarms");
    await this.emulator.replaceConfig(
      this.config.testRpmId,
      this.emulator.shortAlarmConfig(this.originalRpmConfig),
    );
    await this.waitHealthRpmConnection(page, "online", 60_000);
    // Trigger both one-second occupancies before doing any Viewer work. The second OPEN is
    // consequently allowed to queue behind the first generation's keyframe-gated OPEN/CLOSE;
    // resolving the events afterwards also proves that neither generation inherited the
    // other's authoritative camera path.
    for (const type of ["gamma", "neutron"] as const) {
      const trigger = await this.triggerAlarm(type);
      if (trigger === undefined) throw new Error(`${type} trigger returned no occupancy identity`);
      generated.push({type, trigger});
    }
    if (isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 2)) {
      const expectEventDetailsBanner = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 1, 3);
      const expectPostOccupancyMultiPillBanner = isReleaseAtLeast(this.config.storageExpectedRelease, 4, 5, 7);
      await this.check({
        scenario: "rpm-alarms",
        category: "viewer",
        action: expectPostOccupancyMultiPillBanner
          ? "verify post-occupancy multi-pill GlobalActiveAlarmBanner and Settings Alarm banner toggle"
          : "verify GlobalActiveAlarmBanner routes live alarms cleanly (Watch Live -> Event Details on completion)",
        target: "GlobalActiveAlarmBanner (/health)",
        expected: expectPostOccupancyMultiPillBanner
          ? "when global-active-alarm-banner appears after occupancy completes, it renders clickable Event Details pill(s) with no Watch Live or Alarm Queue button, Settings exposes toggle-alarm-banner which hides the banner when turned off, and 0 new page errors occur"
          : expectEventDetailsBanner
            ? "when global-active-alarm-banner appears, it exposes Watch Live (/lane-view) while completing or Inspect Alarm (/event-details) once available, with no redundant Alarm Queue button and 0 new page errors"
            : "when global-active-alarm-banner appears during the live alarm latch, valid action routing is visible with 0 new page errors (non-blocking if brief live alarm already auto-cleared)",
      }, async () => {
        const beforePageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const banner = page.getByTestId("global-active-alarm-banner");
        const awaitedVisible = await banner
          .waitFor({state: "visible", timeout: expectPostOccupancyMultiPillBanner ? 6_000 : 3_000})
          .then(() => true)
          .catch(() => false);
        // Read banner & action buttons atomically in a single browser turn to avoid a latch-expiry race.
        // Never declare named functions inside page.evaluate — tsx/esbuild keepNames injects `__name(...)`.
        const snapshot = awaitedVisible
          ? await page.evaluate(() => {
            const bannerEl = document.querySelector('[data-testid="global-active-alarm-banner"]');
            const bannerRect = bannerEl?.getBoundingClientRect();
            const bannerStyle = bannerEl ? window.getComputedStyle(bannerEl) : null;
            const bannerVisible = Boolean(
              bannerEl && bannerRect && bannerStyle &&
              bannerRect.width > 0 && bannerRect.height > 0 &&
              bannerStyle.visibility !== "hidden" && bannerStyle.display !== "none",
            );
            if (!bannerVisible) {
              return {
                bannerVisible: false,
                openLaneBtnVisible: false,
                openLaneHref: null as string | null,
                openQueueBtnVisible: false,
                openQueueHref: null as string | null,
                openEventBtnVisible: false,
                openEventHref: null as string | null,
                pillCount: 0,
              };
            }
            const laneEl = bannerEl!.querySelector('[data-testid="global-alarm-open-lane-btn"]');
            const laneRect = laneEl?.getBoundingClientRect();
            const laneStyle = laneEl ? window.getComputedStyle(laneEl) : null;
            const openLaneBtnVisible = Boolean(
              laneEl && laneRect && laneStyle &&
              laneRect.width > 0 && laneRect.height > 0 &&
              laneStyle.visibility !== "hidden" && laneStyle.display !== "none",
            );
            const queueEl = bannerEl!.querySelector('[data-testid="global-alarm-open-queue-btn"]');
            const queueRect = queueEl?.getBoundingClientRect();
            const queueStyle = queueEl ? window.getComputedStyle(queueEl) : null;
            const openQueueBtnVisible = Boolean(
              queueEl && queueRect && queueStyle &&
              queueRect.width > 0 && queueRect.height > 0 &&
              queueStyle.visibility !== "hidden" && queueStyle.display !== "none",
            );
            const eventEl = bannerEl!.querySelector('[data-testid="global-alarm-open-event-btn"]');
            const eventRect = eventEl?.getBoundingClientRect();
            const eventStyle = eventEl ? window.getComputedStyle(eventEl) : null;
            const openEventBtnVisible = Boolean(
              eventEl && eventRect && eventStyle &&
              eventRect.width > 0 && eventRect.height > 0 &&
              eventStyle.visibility !== "hidden" && eventStyle.display !== "none",
            );
            const pillCount = bannerEl!.querySelectorAll('[data-testid^="global-alarm-pill-"]').length;
            return {
              bannerVisible: true,
              openLaneBtnVisible,
              openLaneHref: laneEl?.getAttribute("href") ?? null,
              openQueueBtnVisible,
              openQueueHref: queueEl?.getAttribute("href") ?? null,
              openEventBtnVisible,
              openEventHref: eventEl?.getAttribute("href") ?? null,
              pillCount,
            };
          }).catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            if (/ReferenceError|TypeError|SyntaxError|__name/i.test(msg)) throw err;
            return {
              bannerVisible: false,
              openLaneBtnVisible: false,
              openLaneHref: null as string | null,
              openQueueBtnVisible: false,
              openQueueHref: null as string | null,
              openEventBtnVisible: false,
              openEventHref: null as string | null,
              pillCount: 0,
            };
          })
          : {
            bannerVisible: false,
            openLaneBtnVisible: false,
            openLaneHref: null as string | null,
            openQueueBtnVisible: false,
            openQueueHref: null as string | null,
            openEventBtnVisible: false,
            openEventHref: null as string | null,
            pillCount: 0,
          };

        let settingsTogglePresent: boolean | undefined;
        let settingsToggleHidesBanner: boolean | undefined;
        if (expectPostOccupancyMultiPillBanner) {
          const settingsBtn = page.getByTestId("navbar-settings-button").first();
          if (await settingsBtn.isVisible().catch(() => false)) {
            await settingsBtn.click();
            const toggleSwitch = page.getByTestId("toggle-alarm-banner").first();
            const toggleInput = toggleSwitch.locator('input[type="checkbox"]').first();
            settingsTogglePresent = await toggleSwitch
              .waitFor({state: "visible", timeout: 3_000})
              .then(() => true)
              .catch(() => false);
            if (settingsTogglePresent && snapshot.bannerVisible) {
              const wasChecked = await toggleInput.isChecked().catch(() => false);
              if (wasChecked) {
                // Click the visible MUI Switch wrapper without `force: true` so Playwright
                // waits for the MUI Menu Grow transition to stabilize before dispatching.
                await toggleSwitch.click({timeout: 3_000});
                const unchecked = await poll(
                  () => toggleInput.isChecked().then((v) => !v, () => false),
                  Boolean,
                  {timeoutMs: 3_000, intervalMs: 100, description: "toggle-alarm-banner unchecked"},
                ).then(() => true, () => false);
                settingsToggleHidesBanner = unchecked && await banner
                  .waitFor({state: "hidden", timeout: 3_000})
                  .then(() => true)
                  .catch(() => false);
                if (unchecked) {
                  await toggleSwitch.click({timeout: 3_000});
                  await poll(
                    () => toggleInput.isChecked().catch(() => false),
                    Boolean,
                    {timeoutMs: 3_000, intervalMs: 100, description: "toggle-alarm-banner restored"},
                  ).catch(() => undefined);
                }
              } else {
                settingsToggleHidesBanner = false;
              }
            }
            await page.keyboard.press("Escape").catch(() => undefined);
          } else {
            settingsTogglePresent = false;
          }
        }

        const afterPageErrors = this.reporter.errors.filter((err) => err.source === "viewer-page").length;
        const assessment = assessGlobalActiveAlarmBanner({
          ...snapshot,
          requireEventDetailsMode: expectEventDetailsBanner,
          requirePostOccupancyMultiPillMode: expectPostOccupancyMultiPillBanner,
          settingsTogglePresent,
          settingsToggleHidesBanner,
          newPageErrors: afterPageErrors - beforePageErrors,
        });
        const evidence = assessment.passed
          ? ""
          : await this.screenshotOnFailure(page, "rpm-alarms-global-alarm-banner");
        return {
          passed: assessment.passed,
          observed: assessment.summary,
          evidence,
        };
      });
    }
    for (const {type, trigger} of generated) {
      const {occupancyCount} = trigger;
      const ingested = await this.check({
        scenario: "rpm-alarms", category: "event-ingestion", action: `ingest ${type} alarm`,
        target: this.config.testLaneLabel, expected: `Event Log shows a new ${type} event on the reserved lane`,
      }, async () => {
        const row = await this.findAlarmRow(page, new RegExp(type, "i"), trigger);
        const text = await row.innerText();
        const passed = new RegExp(type, "i").test(text);
        return {passed, value: passed, observed: text};
      });
      if (!ingested) continue;
      const row = await this.findAlarmRow(page, new RegExp(type, "i"), trigger);
      const eventId = await this.resolveAlarmEventUuid(page, row, type, occupancyCount, "rpm-alarms");
      if (eventId) await this.captureAlarmMedia(page, eventId, type, occupancyCount, "rpm-alarms");
    }
    await this.verifyDashboardAlarmDateFilter(page);
    if (this.alarmMediaProbe && this.cameraRecordingLogStartedAt) {
      await this.check({
        scenario: "rpm-alarms",
        category: "alarm-media",
        action: "keep camera command queues healthy across short occupancies",
        target: this.config.testLaneLabel,
        expected: "back-to-back one-second alarm recordings emit no camera timeout, quarantine, rejection, result timeout, stale-generation result, or command failure",
      }, async () => {
        const value = await this.alarmMediaProbe!.runJson<{
          timeoutQuarantines: number;
          queueRejections: number;
          recordingResultTimeouts: number;
          staleGenerationResults: number;
          cameraCommandFailures: number;
        }>("camera-recording-log-check", [this.cameraRecordingLogStartedAt!]);
        const counts = Object.values(value);
        const passed = counts.every(count => Number.isSafeInteger(count) && count === 0);
        return {passed, observed: JSON.stringify(value)};
      });
    }
  } finally {
    await this.emulator.replaceConfig(this.config.testRpmId, quiet).catch(error =>
      this.reporter.error("rpm-alarms", "restore-quiet-config", error));
    await page.close();
  }
}



export async function exportSelectedAlarm(this: ScenarioRunnerHost, page: Page, expectedEventUuid?: string): Promise<ExportedAlarmArtifacts> {
  const exportButton = page.getByRole("button", {name: /export alarm qr/i});
  if (expectedEventUuid && !await exportButton.isEnabled()) {
    throw new Error("Alarm QR export is disabled even though the occupancy UUID is resolved");
  }
  await exportButton.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/included|points/i).first().waitFor({timeout: 60_000});
  if (expectedEventUuid) {
    const displayedUuid = (await dialog.getByTestId("alarm-qr-export-uuid").innerText()).trim();
    if (displayedUuid !== expectedEventUuid) {
      throw new Error(`Alarm QR dialog UUID mismatch: expected ${expectedEventUuid}; got ${displayedUuid}`);
    }
  }
  const qrButton = dialog.getByRole("button", {name: /download qr image/i});
  await qrButton.waitFor({timeout: 60_000});
  await poll(
    () => qrButton.isEnabled(),
    (enabled) => enabled,
    {timeoutMs: 60_000, intervalMs: 100, description: "QR image download to become available"},
  );
  const qrDownloadPromise = page.waitForEvent("download");
  await qrButton.click();
  const qrDownload = await qrDownloadPromise;
  const qrSuggested = safeName(qrDownload.suggestedFilename()) || "alarm-qr.png";
  const qrImage = join(
    this.reporter.downloadDir,
    qrSuggested.endsWith(".png") ? qrSuggested : `${qrSuggested}.png`,
  );
  await qrDownload.saveAs(qrImage);

  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", {name: /download alarm file/i}).click();
  const download = await downloadPromise;
  const suggested = safeName(download.suggestedFilename()) || "alarm.json";
  const alarmFile = join(this.reporter.downloadDir, suggested.endsWith(".json") ? suggested : `${suggested}.json`);
  await download.saveAs(alarmFile);
  await dialog.getByRole("button", {name: /close/i}).click();
  return {alarmFile, qrImage};
}



export async function eventUuidWorkflow(this: ScenarioRunnerHost): Promise<void> {
  const metadata: CheckMetadata = {
    scenario: "event-uuid",
    category: "event-identity",
    action: "detect occupancy UUID workflow",
    target: "Event Log",
    expected: "UUID search controls are available",
  };
  if (this.config.eventUuidWorkflow === "disabled") {
    this.skip(metadata, "EVENT_UUID_WORKFLOW=disabled");
    return;
  }

  const page = await this.browser.oscarPage();
  try {
    await this.goto(page, "/event-log");
    await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
    const searchInput = page.getByTestId("event-uuid-search-input");
    const searchSubmit = page.getByTestId("event-uuid-search-submit");
    const capabilityPresent = await searchInput.count() > 0 && await searchSubmit.count() > 0;
    if (!capabilityPresent) {
      if (this.config.eventUuidWorkflow === "auto") {
        this.skip(metadata, "UUID workflow is not present on this build (auto detection)");
      } else {
        this.reporter.outcome(
          metadata.scenario, metadata.category, metadata.action, metadata.target,
          metadata.expected, "UUID search controls are absent", "incorrect", 0,
        );
      }
      return;
    }
    this.reporter.outcome(
      metadata.scenario, metadata.category, metadata.action, metadata.target,
      metadata.expected, "UUID search input and submit controls detected", "correct", 0,
    );

    const trigger = await this.triggerAlarm("gamma", "event-uuid");
    if (trigger === undefined) throw new Error("UUID workflow alarm trigger returned no occupancy identity");
    const {occupancyCount} = trigger;
    const row = await this.findAlarmRow(page, /Gamma/i, trigger);
    await Promise.all([
      page.waitForURL(
        (url) => normalizePathname(url.pathname) === "/event-details",
        {timeout: this.config.eventTimeoutMs, waitUntil: "domcontentloaded"},
      ),
      row.dblclick(),
    ]);
    await page.getByRole("heading", {name: "Event Details"}).waitFor();

    const eventUuid = await this.check({
      scenario: "event-uuid", category: "event-identity", action: "show occupancy UUID on Event Details",
      target: String(occupancyCount), expected: "the persisted occupancy observation identity is visible and canonicalized in the URL",
    }, async () => {
      const uuidValue = page.getByTestId("event-uuid-value");
      await uuidValue.waitFor({timeout: this.config.eventTimeoutMs});
      const uuid = (await uuidValue.innerText()).trim();
      const current = new URL(page.url());
      const validIdentity = isPublicObservationId(uuid);
      const canonical = current.searchParams.get("eventId") === uuid &&
        Boolean(current.searchParams.get("nodeId"));
      const alreadyResolved = this.resolvedAlarmEventIds.has(uuid);
      const passed = validIdentity && canonical && !alreadyResolved;
      if (passed) this.resolvedAlarmEventIds.add(uuid);
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "event-uuid-detail");
      return {
        passed,
        observed: `uuid=${uuid || "missing"}; canonical eventId=${canonical}; ` +
          `nodeId=${current.searchParams.get("nodeId") ?? "missing"}; new to this run=${!alreadyResolved}`,
        value: passed ? uuid : undefined,
        evidence,
      };
    });
    if (!eventUuid) return;
    const eventNodeId = new URL(page.url()).searchParams.get("nodeId");
    if (!eventNodeId) return;
    await this.captureAlarmMedia(page, eventUuid, "gamma", occupancyCount, "event-uuid");

    const origin = new URL(this.config.oscarBaseUrl).origin;
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {origin});
    await this.check({
      scenario: "event-uuid", category: "event-identity", action: "copy occupancy UUID",
      target: eventUuid, expected: "Copy UUID writes the exact observation identity to the clipboard",
    }, async () => {
      await page.getByTestId("copy-event-uuid").click();
      const copied = await poll(
        () => page.evaluate(() => navigator.clipboard.readText()),
        (value) => value === eventUuid,
        {timeoutMs: 5_000, intervalMs: 100, description: "copied occupancy UUID"},
      );
      return {passed: copied === eventUuid, observed: `clipboard matches=${copied === eventUuid}`};
    });

    const directLink = await this.check({
      scenario: "event-uuid", category: "event-identity", action: "copy direct event link",
      target: eventUuid, expected: "Copy Direct Link writes a canonical authenticated Viewer URL",
    }, async () => {
      await page.getByTestId("copy-event-direct-link").click();
      const copied = await poll(
        () => page.evaluate(() => navigator.clipboard.readText()),
        (value) => {
          try {
            const url = new URL(value);
            return url.origin === origin && normalizePathname(url.pathname) === "/event-details" &&
              url.searchParams.get("eventId") === eventUuid && url.searchParams.get("nodeId") === eventNodeId;
          } catch { return false; }
        },
        {timeoutMs: 5_000, intervalMs: 100, description: "copied direct event link"},
      );
      const url = new URL(copied);
      return {
        passed: url.origin === origin && normalizePathname(url.pathname) === "/event-details" &&
          url.searchParams.get("eventId") === eventUuid && url.searchParams.get("nodeId") === eventNodeId,
        observed: `${url.pathname}; eventId matches=${url.searchParams.get("eventId") === eventUuid}; nodeId matches=${url.searchParams.get("nodeId") === eventNodeId}`,
        value: copied,
      };
    });

    if (directLink) {
      await this.check({
        scenario: "event-uuid", category: "event-lookup", action: "open direct event link in a fresh page",
        target: eventUuid, expected: "a fresh authenticated page resolves the same occupancy without Redux navigation state",
      }, async () => {
        const freshPage = await this.browser.oscarPage();
        try {
          const response = await freshPage.goto(directLink, {waitUntil: "domcontentloaded"});
          const value = freshPage.getByTestId("event-uuid-value");
          await value.waitFor({timeout: this.config.eventTimeoutMs});
          const resolved = (await value.innerText()).trim();
          const passed = (response?.status() ?? 0) < 400 && resolved === eventUuid &&
            await freshPage.getByTestId("event-lookup-not-found").count() === 0;
          const evidence = passed ? "" : await this.screenshotOnFailure(freshPage, "event-uuid-direct-link");
          return {passed, observed: `HTTP ${response?.status() ?? 0}; resolved UUID matches=${resolved === eventUuid}`, evidence};
        } finally { await freshPage.close(); }
      });
    }

    await this.check({
      scenario: "event-uuid", category: "event-lookup", action: "find event by occupancy UUID",
      target: eventUuid, expected: "UUID search resolves and opens the canonical Event Details URL",
    }, async () => {
      const searchPage = await this.browser.oscarPage();
      try {
        await this.goto(searchPage, "/event-log");
        await searchPage.getByTestId("event-uuid-search-input").locator("input").fill(eventUuid);
        const navigation = searchPage.waitForURL(
          (url) => normalizePathname(url.pathname) === "/event-details" &&
            url.searchParams.get("eventId") === eventUuid &&
            url.searchParams.get("nodeId") === eventNodeId,
          {timeout: this.config.eventTimeoutMs, waitUntil: "domcontentloaded"},
        );
        await searchPage.getByTestId("event-uuid-search-submit").click();
        await navigation;
        const value = searchPage.getByTestId("event-uuid-value");
        await value.waitFor({timeout: this.config.eventTimeoutMs});
        const resolved = (await value.innerText()).trim();
        const url = new URL(searchPage.url());
        const passed = resolved === eventUuid && url.searchParams.get("nodeId") === eventNodeId;
        const evidence = passed ? "" : await this.screenshotOnFailure(searchPage, "event-uuid-search");
        return {passed, observed: `resolved UUID matches=${resolved === eventUuid}; nodeId matches=${url.searchParams.get("nodeId") === eventNodeId}`, evidence};
      } finally { await searchPage.close(); }
    });

    const laneOracle = this.config.laneConfigOracle;
    if (!scopedUuidOperationalViewChecksEnabled(this.config.operationalViewWorkflow, true) || !laneOracle) {
      this.skip({
        scenario: "event-uuid",
        category: "scope",
        action: "enforce operational-view scope during UUID lookup",
        target: this.config.testLaneLabel,
        expected: "UUID lookup preserves a member view and fails closed from a non-member view",
      }, "operational-view workflow is disabled, so scoped UUID lookup is outside this run");
    } else {
      let scopedLookupAvailable = true;
      if (this.config.operationalViewWorkflow === "auto") {
        const detectionView = [...laneOracle.lanesByView.keys()].sort()[0] ?? "east-gate";
        const capabilityPage = await this.browser.oscarPage();
        try {
          await this.goto(capabilityPage, `/?view=${encodeURIComponent(detectionView)}`);
          scopedLookupAvailable = await scopedViewIndicatorLocator(capabilityPage, detectionView)
            .waitFor({timeout: this.config.uiTimeoutMs})
            .then(() => true, () => false);
        } finally {
          await capabilityPage.close();
        }
      }

      if (!scopedUuidOperationalViewChecksEnabled(
        this.config.operationalViewWorkflow,
        scopedLookupAvailable,
      )) {
        this.skip({
          scenario: "event-uuid",
          category: "scope",
          action: "enforce operational-view scope during UUID lookup",
          target: this.config.testLaneLabel,
          expected: "UUID lookup preserves a member view and fails closed from a non-member view",
        }, "operational-view workflow is not present on this build (auto detection)");
      } else {
        const {assignedView, nonMemberView} = operationalViewScopePair(
          laneOracle,
          this.config.testLaneLabel,
        );

        await this.check({
        scenario: "event-uuid",
        category: "scope",
        action: "find event by UUID inside its assigned operational view",
        target: `${eventUuid}@${assignedView}`,
        expected: "UUID search resolves the event and preserves exactly one assigned view parameter",
      }, async () => {
        const scopedPage = await this.browser.oscarPage();
        try {
          await this.goto(scopedPage, `/event-log?view=${encodeURIComponent(assignedView)}`);
          await scopedViewIndicatorLocator(scopedPage, assignedView)
            .waitFor({timeout: this.config.uiTimeoutMs});
          await scopedPage.getByTestId("event-uuid-search-input").locator("input").fill(eventUuid);
          const navigation = scopedPage.waitForURL(
            (url) => normalizePathname(url.pathname) === "/event-details" &&
              url.searchParams.get("eventId") === eventUuid &&
              url.searchParams.get("nodeId") === eventNodeId &&
              url.searchParams.getAll("view").length === 1 &&
              url.searchParams.get("view") === assignedView,
            {timeout: this.config.eventTimeoutMs, waitUntil: "domcontentloaded"},
          );
          await scopedPage.getByTestId("event-uuid-search-submit").click();
          await navigation;
          const uuid = scopedPage.getByTestId("event-uuid-value");
          await uuid.waitFor({timeout: this.config.eventTimeoutMs});
          const resolved = (await uuid.innerText()).trim();
          const url = new URL(scopedPage.url());
          const passed = resolved === eventUuid &&
            url.searchParams.get("nodeId") === eventNodeId &&
            url.searchParams.getAll("view").length === 1 &&
            url.searchParams.get("view") === assignedView &&
            await scopedPage.getByTestId("event-lookup-not-found").count() === 0;
          const evidence = passed ? "" : await this.screenshotOnFailure(
            scopedPage,
            "event-uuid-member-view",
          );
          return {
            passed,
            observed: `resolved UUID matches=${resolved === eventUuid}; ` +
              `nodeId matches=${url.searchParams.get("nodeId") === eventNodeId}; ` +
              `view=${url.searchParams.getAll("view").join(",") || "missing"}`,
            evidence,
          };
        } finally { await scopedPage.close(); }
      });

        await this.check({
        scenario: "event-uuid",
        category: "scope",
        action: "reject event UUID outside its operational view",
        target: `${eventUuid}@${nonMemberView}`,
        expected: "the same UUID fails closed as not found in a known view that excludes its lane",
      }, async () => {
        const scopedPage = await this.browser.oscarPage();
        try {
          return await this.browser.withExpectedMissingObservation(eventUuid, async () => {
            await this.goto(scopedPage, `/event-log?view=${encodeURIComponent(nonMemberView)}`);
            await scopedViewIndicatorLocator(scopedPage, nonMemberView)
              .waitFor({timeout: this.config.uiTimeoutMs});
            await scopedPage.getByTestId("event-uuid-search-input").locator("input").fill(eventUuid);
            const navigation = scopedPage.waitForURL(
              (url) => normalizePathname(url.pathname) === "/event-details" &&
                url.searchParams.get("eventId") === eventUuid &&
                url.searchParams.getAll("view").length === 1 &&
                url.searchParams.get("view") === nonMemberView,
              {timeout: this.config.eventTimeoutMs, waitUntil: "domcontentloaded"},
            );
            await scopedPage.getByTestId("event-uuid-search-submit").click();
            await navigation;
            await scopedPage.getByTestId("event-lookup-not-found")
              .waitFor({timeout: this.config.eventTimeoutMs});
            const url = new URL(scopedPage.url());
            const staleUuid = await scopedPage.getByTestId("event-uuid-value").count() > 0;
            const passed = !staleUuid &&
              url.searchParams.get("nodeId") === null &&
              url.searchParams.getAll("view").length === 1 &&
              url.searchParams.get("view") === nonMemberView;
            const evidence = await this.browser.screenshot(scopedPage, "event-uuid-non-member-view");
            return {
              passed,
              observed: `not-found visible=true; stale UUID visible=${staleUuid}; ` +
                `nodeId=${url.searchParams.get("nodeId") ?? "absent"}; ` +
                `view=${url.searchParams.getAll("view").join(",") || "missing"}`,
              evidence,
            };
          });
        } finally { await scopedPage.close(); }
        });
      }
    }

    await this.check({
      scenario: "event-uuid", category: "reports", action: "include occupancy UUID in printable PDF",
      target: eventUuid, expected: "print-to-PDF output contains the full UUID while copy controls are omitted",
    }, async () => {
      const saved = join(this.reporter.downloadDir, `event-${safeName(eventUuid)}.pdf`);
      await page.emulateMedia({media: "print"});
      try {
        const identityVisible = await page.getByTestId("event-identity").isVisible();
        const copyUuidVisible = await page.getByTestId("copy-event-uuid").isVisible();
        const copyLinkVisible = await page.getByTestId("copy-event-direct-link").isVisible();
        const pdf = await page.pdf({format: "Letter", printBackground: true});
        writeFileSync(saved, pdf);
        const parser = new PDFParse({data: pdf});
        let parsed;
        try { parsed = await parser.getText(); } finally { await parser.destroy(); }
        const includesUuid = parsed.text.includes(eventUuid);
        return {
          passed: parsed.total > 0 && identityVisible && includesUuid && !copyUuidVisible && !copyLinkVisible,
          observed: `pages=${parsed.total}; identity visible=${identityVisible}; UUID present=${includesUuid}; copy controls hidden=${!copyUuidVisible && !copyLinkVisible}`,
          evidence: join("downloads", basename(saved)),
        };
      } finally { await page.emulateMedia({media: "screen"}); }
    });

    const alarmFile = await this.check({
      scenario: "event-uuid", category: "alarm-transfer", action: "include occupancy UUID in truncated QR export",
      target: eventUuid, expected: "QR v1 transport document contains the same UUID in payload.event.observationId",
    }, async () => {
      const artifacts = await this.exportSelectedAlarm(page, eventUuid);
      const bytes = readFileSync(artifacts.alarmFile);
      const parsed = JSON.parse(bytes.toString("utf8")) as {
        transport?: string;
        payload?: {schema?: string; version?: number; event?: {observationId?: string}};
      };
      const passed = parsed.payload?.schema === "org.oscar.alarm-transfer" &&
        parsed.payload.version === 1 && parsed.payload.event?.observationId === eventUuid &&
        parsed.transport?.startsWith("OSCAR-ALARM:1:") === true;
      return {
        passed,
        observed: `${bytes.length} bytes; schema/version/UUID/transport valid=${passed}`,
        value: artifacts.alarmFile,
        evidence: join("downloads", basename(artifacts.alarmFile)),
      };
    });

    if (alarmFile) {
      await this.check({
        scenario: "event-uuid", category: "alarm-transfer", action: "preserve UUID through QR import",
        target: eventUuid, expected: "decoding the truncated transport reproduces and displays the same UUID",
      }, async () => {
        const importPage = await this.browser.oscarPage();
        try {
          await this.goto(importPage, "/alarm-transfer");
          await importPage.locator('input[type="file"][accept*="json"]').setInputFiles(alarmFile);
          await importPage.getByText("The alarm data passed its SHA-256 integrity check.", {exact: true})
            .waitFor({timeout: this.config.eventTimeoutMs});
          const importedUuid = (await importPage.getByTestId("alarm-transfer-import-uuid").innerText()).trim();
          const passed = importedUuid === eventUuid;
          const evidence = passed ? "" : await this.screenshotOnFailure(importPage, "event-uuid-qr-import");
          return {passed, observed: `decoded import UUID matches=${passed}`, evidence};
        } finally { await importPage.close(); }
      });
    }

    await this.check({
      scenario: "event-uuid", category: "event-lookup", action: "handle an unavailable occupancy UUID",
      target: "nonexistent event", expected: "a safe direct lookup displays the explicit not-found state without stale event data",
    }, async () => {
      const missingPage = await this.browser.oscarPage();
      const missingUuid = randomUUID();
      try {
        return await this.browser.withExpectedMissingObservation(missingUuid, async () => {
          await this.goto(missingPage, `/event-details?eventId=${encodeURIComponent(missingUuid)}`);
          const notFound = missingPage.getByTestId("event-lookup-not-found");
          await notFound.waitFor({timeout: this.config.eventTimeoutMs});
          const staleUuid = await missingPage.getByTestId("event-uuid-value").count() > 0;
          const evidence = await this.browser.screenshot(missingPage, "event-uuid-not-found");
          return {passed: !staleUuid, observed: `not-found state visible; stale event UUID visible=${staleUuid}`, evidence};
        });
      } finally { await missingPage.close(); }
    });
  } finally { await page.close(); }
}



export async function adjudicationAndAlarmTransfer(this: ScenarioRunnerHost): Promise<void> {
  const trigger = await this.triggerAlarm("gamma");
  if (trigger === undefined) throw new Error("gamma trigger returned no occupancy identity");
  const {occupancyCount} = trigger;
  const page = await this.browser.oscarPage();
  try {
    const row = await this.findAlarmRow(page, /Gamma/i, trigger);
    await Promise.all([
      page.waitForURL(/\/event-details/, {waitUntil: "domcontentloaded"}),
      row.dblclick(),
    ]);
    await page.getByRole("heading", {name: "Event Details"}).waitFor();

    const alarmArtifacts = await this.check({
      scenario: "adjudication", category: "alarm-transfer", action: "export selected alarm",
      target: this.config.testLaneLabel,
      expected: "Viewer downloads a valid OSCAR offline alarm JSON file and its rendered QR PNG",
    }, async () => {
      const artifacts = await this.exportSelectedAlarm(page);
      const bytes = readFileSync(artifacts.alarmFile);
      const qrBytes = readFileSync(artifacts.qrImage);
      const parsed = JSON.parse(bytes.toString("utf8")) as {
        transport?: string;
        integrity?: {algorithm?: string; digest?: string};
        payload?: {
          schema?: string;
          version?: number;
          source?: {laneId?: string};
          event?: {occupancyId?: string; observationId?: string};
          series?: {
            gamma?: {exportedCount?: number};
            neutron?: {exportedCount?: number};
          };
        };
      };
      const observationId = parsed.payload?.event?.observationId ?? "";
      const exportedOccupancyId = parsed.payload?.event?.occupancyId ?? "";
      const alreadyResolved = this.resolvedAlarmEventIds.has(observationId);
      const schemaValid = parsed.payload?.schema === "org.oscar.alarm-transfer" &&
        parsed.payload.version === 1 &&
        parsed.payload.source?.laneId === this.config.testLaneLabel &&
        exportedOccupancyId === String(occupancyCount) &&
        isPublicObservationId(observationId) &&
        parsed.integrity?.algorithm === "SHA-256" &&
        /^[a-f0-9]{64}$/i.test(parsed.integrity.digest ?? "") &&
        parsed.transport?.startsWith("OSCAR-ALARM:1:") === true &&
        !alreadyResolved;
      const pngValid = qrBytes.length > 100 &&
        qrBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const expectedChartSeries: AlarmChartSeries[] = [];
      if ((parsed.payload?.series?.gamma?.exportedCount ?? 0) > 0) expectedChartSeries.push("gamma");
      if ((parsed.payload?.series?.neutron?.exportedCount ?? 0) > 0) expectedChartSeries.push("neutron");
      const passed = bytes.length > 100 && schemaValid && pngValid;
      if (passed) this.resolvedAlarmEventIds.add(observationId);
      return {
        passed,
        observed: `JSON=${bytes.length} bytes; PNG=${qrBytes.length} bytes; ` +
          `schema/lane/occupancy/integrity/fresh UUID valid=${schemaValid}; PNG valid=${pngValid}`,
        value: passed
          ? {...artifacts, observationId, occupancyId: exportedOccupancyId, expectedChartSeries}
          : undefined,
        evidence: join("downloads", basename(artifacts.qrImage)),
      };
    });

    if (alarmArtifacts) {
      await this.captureAlarmMedia(
        page,
        alarmArtifacts.observationId,
        "gamma",
        occupancyCount,
        "adjudication",
      );
      const importPage = await this.browser.oscarPage();
      try {
        const imported = await this.check({
          scenario: "adjudication", category: "alarm-transfer", action: "import and validate selected alarm",
          target: "Alarm Transfer", expected: "exported file imports offline and integrity is verified",
        }, async () => {
          await this.goto(importPage, "/alarm-transfer");
          await importPage.locator('input[type="file"][accept*="json"]').setInputFiles(alarmArtifacts.alarmFile);
          await importPage.getByText("The alarm data passed its SHA-256 integrity check.", {exact: true})
            .waitFor({timeout: 30_000});
          const body = await importPage.locator("body").innerText();
          const importedUuid = (await importPage.getByTestId("alarm-transfer-import-uuid").innerText()).trim();
          const passed = importedUuid === alarmArtifacts.observationId &&
            body.includes(this.config.testLaneLabel) &&
            body.includes("The alarm data passed its SHA-256 integrity check.");
          const evidence = await this.browser.screenshot(importPage, "alarm-transfer-imported");
          return {
            passed,
            observed: `UUID matches=${importedUuid === alarmArtifacts.observationId}; ` +
              `lane present=${body.includes(this.config.testLaneLabel)}`,
            value: true,
            evidence,
          };
        });

        if (imported) {
          await this.check({
            scenario: "adjudication",
            category: "alarm-transfer",
            action: "render imported alarm charts",
            target: "Alarm Transfer",
            expected: "each received non-empty measurement series redraws with its chart-specific dataset color",
          }, async () => {
            const charts = importPage.locator("canvas");
            const readCharts = () => charts.evaluateAll((elements): AlarmChartCanvasSnapshot[] =>
              elements.map((element) => {
                const canvas = element as HTMLCanvasElement;
                const context = canvas.getContext("2d");
                let gammaPlotPixels = 0;
                let neutronPlotPixels = 0;
                if (context && canvas.width > 0 && canvas.height > 0) {
                  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
                  // Chart.js renders its title and legend above the plotting area. Prefer exact
                  // chartArea backing-pixel bounds published by AlarmTransferCharts.tsx when present
                  // (so single-point peaks near the top gridline are never cropped), falling back to
                  // the safe sub-legend region on older releases.
                  const dsTop = Number(canvas.dataset.plotTop);
                  const dsBottom = Number(canvas.dataset.plotBottom);
                  const dsLeft = Number(canvas.dataset.plotLeft);
                  const dsRight = Number(canvas.dataset.plotRight);
                  const hasPlotDataset = Number.isFinite(dsTop) && Number.isFinite(dsBottom) &&
                    Number.isFinite(dsLeft) && Number.isFinite(dsRight) &&
                    dsTop > 0 && dsBottom > dsTop && dsRight > dsLeft &&
                    dsBottom <= canvas.height && dsRight <= canvas.width;
                  const firstPlotRow = hasPlotDataset ? Math.floor(dsTop) : Math.floor(canvas.height * 0.21);
                  const lastPlotRow = hasPlotDataset ? Math.ceil(dsBottom) : Math.ceil(canvas.height * 0.90);
                  const firstPlotColumn = hasPlotDataset ? Math.floor(dsLeft) : Math.floor(canvas.width * 0.05);
                  const lastPlotColumn = hasPlotDataset ? Math.ceil(dsRight) : Math.ceil(canvas.width * 0.95);
                  for (let y = firstPlotRow; y < lastPlotRow; y++) {
                    for (let x = firstPlotColumn; x < lastPlotColumn; x++) {
                      const index = (y * canvas.width + x) * 4;
                      const red = pixels[index] ?? 0;
                      const green = pixels[index + 1] ?? 0;
                      const blue = pixels[index + 2] ?? 0;
                      const alpha = pixels[index + 3] ?? 0;
                      if (alpha === 0) continue;
                      if (Math.abs(red - 244) <= 24 && Math.abs(green - 67) <= 24 &&
                        Math.abs(blue - 54) <= 24) gammaPlotPixels++;
                      if (Math.abs(red - 41) <= 24 && Math.abs(green - 182) <= 24 &&
                        Math.abs(blue - 246) <= 24) neutronPlotPixels++;
                    }
                  }
                }
                const bounds = canvas.getBoundingClientRect();
                return {
                  width: canvas.width,
                  height: canvas.height,
                  clientWidth: bounds.width,
                  clientHeight: bounds.height,
                  gammaPlotPixels,
                  neutronPlotPixels,
                };
              }));
            const snapshots = await poll(
              readCharts,
              (value) => importedAlarmChartsRendered(alarmArtifacts.expectedChartSeries, value),
              {
                timeoutMs: this.config.uiTimeoutMs,
                intervalMs: 250,
                description: "imported alarm series datasets to paint",
              },
            );
            const passed = importedAlarmChartsRendered(alarmArtifacts.expectedChartSeries, snapshots);
            const evidence = passed ? "" : await this.screenshotOnFailure(
              importPage,
              "alarm-transfer-imported-charts",
            );
            return {
              passed,
              observed: `expected series=${alarmArtifacts.expectedChartSeries.join(",") || "none"}; ` +
                `rendered=${snapshots.length}; ` +
                `gamma plot pixels=${snapshots.map(({gammaPlotPixels}) => gammaPlotPixels).join(",") || "none"}; ` +
                `neutron plot pixels=${snapshots.map(({neutronPlotPixels}) => neutronPlotPixels).join(",") || "none"}`,
              evidence,
            };
          });

          await this.check({
            scenario: "adjudication",
            category: "alarm-transfer",
            action: "download received alarm package",
            target: "Alarm Transfer",
            expected: "the imported package downloads with the same canonical payload, integrity, transport, and UUID",
          }, async () => {
            const downloadPromise = importPage.waitForEvent("download");
            await importPage.getByRole("button", {name: /download alarm file/i}).click();
            const download = await downloadPromise;
            const suggested = safeName(download.suggestedFilename()) || "alarm.json";
            const receivedFile = join(
              this.reporter.downloadDir,
              `received-${suggested.endsWith(".json") ? suggested : `${suggested}.json`}`,
            );
            await download.saveAs(receivedFile);
            const originalBytes = readFileSync(alarmArtifacts.alarmFile);
            const receivedBytes = readFileSync(receivedFile);
            const original = JSON.parse(originalBytes.toString("utf8")) as unknown;
            const received = JSON.parse(receivedBytes.toString("utf8")) as {
              payload?: {event?: {observationId?: string}};
            };
            const originalCanonicalSha256 = createHash("sha256")
              .update(canonicalAlarmTransferDocumentJson(original)).digest("hex");
            const receivedCanonicalSha256 = createHash("sha256")
              .update(canonicalAlarmTransferDocumentJson(received)).digest("hex");
            const uuidMatches = received.payload?.event?.observationId === alarmArtifacts.observationId;
            const passed = receivedBytes.length > 100 &&
              receivedCanonicalSha256 === originalCanonicalSha256 && uuidMatches;
            return {
              passed,
              observed: `${receivedBytes.length} bytes; canonical document SHA-256 matches=${receivedCanonicalSha256 === originalCanonicalSha256}; ` +
                `UUID matches=${uuidMatches}`,
              evidence: join("downloads", basename(receivedFile)),
            };
          });
        }
      } finally {
        await importPage.close();
      }

      await this.check({
        scenario: "adjudication", category: "alarm-transfer", action: "decode exported alarm QR image",
        target: "Alarm Transfer",
        expected: "the Viewer decodes its own exported QR PNG and verifies the same alarm identity",
      }, async () => {
        const imagePage = await this.browser.oscarPage();
        try {
          await this.goto(imagePage, "/alarm-transfer");
          await imagePage.locator('input[type="file"][accept*="image"]').setInputFiles(alarmArtifacts.qrImage);
          await imagePage.getByText("The alarm data passed its SHA-256 integrity check.", {exact: true})
            .waitFor({timeout: this.config.eventTimeoutMs});
          const body = await imagePage.locator("body").innerText();
          const importedUuid = (await imagePage.getByTestId("alarm-transfer-import-uuid").innerText()).trim();
          const lanePresent = body.includes(this.config.testLaneLabel);
          const uuidMatches = importedUuid === alarmArtifacts.observationId;
          const passed = lanePresent && uuidMatches;
          const evidence = await this.browser.screenshot(imagePage, "alarm-transfer-qr-image-imported");
          return {
            passed,
            observed: `lane present=${lanePresent}; UUID matches=${uuidMatches}`,
            evidence,
          };
        } finally { await imagePage.close(); }
      });
    }

    const firstVehicleId = `REG-${this.reporter.runId.slice(-12)}`;
    const firstNotes = `Regression ${this.reporter.runId.slice(-12)}`;

    // Open two independent BrowserContexts (separate cookies/storage/BroadcastChannel):
    // 1) isolatedWallboard pinned in the foreground on the Dashboard Wallboard (never reloaded)
    // 2) isolatedBanner pinned in the foreground on /event-log (verifying Global Active Alarm Banner)
    // Using independent contexts prevents a second tab in the same context from hiding the Wallboard
    // (document.visibilityState === "hidden") while verifying /adjudication-events?since=<rev> (#133).
    const isolatedWallboard = await this.browser.openIsolatedOscarContext();
    const isolatedBanner = await this.browser.openIsolatedOscarContext();
    let wallboardSawAlarmBeforeAdjudication = false;
    let wallboardObservationSelector = "";
    try {
      await isolatedWallboard.page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
      const sortNewestBtn = isolatedWallboard.page.getByTestId("toolbar-sort-time-only");
      if (await sortNewestBtn.isVisible().catch(() => false)) {
        if ((await sortNewestBtn.getAttribute("aria-pressed").catch(() => null)) !== "true") {
          await sortNewestBtn.click().catch(() => undefined);
          await isolatedWallboard.page.waitForTimeout(300);
        }
      }
      const targetObsId = alarmArtifacts?.observationId ?? "";
      const hasWallboardRowForObsId = async (obsId: string): Promise<string | null> =>
        isolatedWallboard.page.locator(".MuiDataGrid-row[data-id]").evaluateAll(
          (els, target) => {
            for (const el of els) {
              const id = el.getAttribute("data-id") ?? "";
              if (id === target || id.endsWith(`\u001f${target}`)) {
                return id;
              }
            }
            return null;
          },
          obsId,
        ).catch(() => null);

      let matchedWallboardRowId = "";
      if (targetObsId) {
        matchedWallboardRowId = (await poll(
          () => hasWallboardRowForObsId(targetObsId),
          (id) => Boolean(id),
          {timeoutMs: 12_000, intervalMs: 400, description: `isolated wallboard sees live alarm ${targetObsId}`},
        ).catch(() => "")) ?? "";
        wallboardSawAlarmBeforeAdjudication = Boolean(matchedWallboardRowId);
      }
      if (!wallboardSawAlarmBeforeAdjudication && !targetObsId) {
        // Fallback match by exact Lane ID cell + exact Occupancy ID cell (never substring on dates!)
        const laneOccMatch = async (): Promise<string | null> =>
          isolatedWallboard.page.locator(".MuiDataGrid-row[data-id]").evaluateAll(
            (els, args) => {
              for (const el of els) {
                const lanePrimary = el.querySelector('[data-field="laneId"] .alarm-cell-primary');
                const laneCell = el.querySelector('[data-field="laneId"]');
                const occPrimary = el.querySelector('[data-field="occupancyCount"] .alarm-cell-primary');
                const occCell = el.querySelector('[data-field="occupancyCount"]');
                const laneText = (lanePrimary?.textContent || laneCell?.textContent || "").trim();
                const occText = (occPrimary?.textContent || occCell?.textContent || "").trim();
                if (laneText === args.lane && occText === args.occ) {
                  return el.getAttribute("data-id") ?? "";
                }
              }
              return null;
            },
            {lane: this.config.testLaneLabel, occ: String(occupancyCount)},
          ).catch(() => null);
        matchedWallboardRowId = (await poll(
          laneOccMatch,
          (id) => Boolean(id),
          {timeoutMs: 12_000, intervalMs: 400, description: `isolated wallboard sees ${this.config.testLaneLabel}#${occupancyCount}`},
        ).catch(() => "")) ?? "";
        wallboardSawAlarmBeforeAdjudication = Boolean(matchedWallboardRowId);
      }
      if (matchedWallboardRowId) {
        wallboardObservationSelector = matchedWallboardRowId;
      }
      await isolatedBanner.page.goto(this.viewerUrl("/event-log"), {waitUntil: "domcontentloaded"}).catch(() => undefined);
      await isolatedWallboard.page.bringToFront().catch(() => undefined);

      await this.check({
        scenario: "adjudication", category: "adjudication", action: "adjudicate alarm",
        target: this.config.testLaneLabel, expected: "full Code 9 adjudication with vehicle ID, inspection, notes, confirmation, and audit log succeeds",
      }, async () => {
        await page.getByRole("textbox", {name: "Vehicle ID", exact: true}).fill(firstVehicleId);
        await this.selectMui(page, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
        await this.selectMui(page, "Secondary Inspection", "NONE");
        await page.getByLabel("Notes").fill(firstNotes);
        await page.getByRole("button", {name: "Submit", exact: true}).click();
        const confirm = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
        await confirm.waitFor();
        await confirm.getByRole("button", {name: /Confirm & Submit/i}).click();
        await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor();
        await page.reload({waitUntil: "domcontentloaded"});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor();
        const body = await poll(
          () => page.locator("body").innerText(),
          (value) => value.includes(firstVehicleId) && value.includes(firstNotes),
          {timeoutMs: 30_000, intervalMs: 500, description: "submitted adjudication values after reload"},
        ).catch(() => page.locator("body").innerText());
        const vehiclePersisted = body.includes(firstVehicleId);
        const notesPersisted = body.includes(firstNotes);
        const codePersisted = /Code 9/i.test(body);
        const inspectionPersisted = /\bNone\b/i.test(body);
        const persisted = vehiclePersisted && notesPersisted && codePersisted && inspectionPersisted;
        return {
          passed: persisted,
          observed: `confirmed submission succeeded; reloaded vehicle=${vehiclePersisted}; notes=${notesPersisted}; code9=${codePersisted}; inspection=${inspectionPersisted}`,
        };
      });

      await this.check({
        scenario: "adjudication",
        category: "adjudication",
        action: "verify 2-context cross-workstation Wallboard live removal without reload",
        target: `${this.config.testLaneLabel}:${occupancyCount}`,
        expected: "independent never-reloaded Wallboard context removes remotely adjudicated alarm row and clears Global Active Alarm Banner within 12 s",
      }, async () => {
        if (!wallboardSawAlarmBeforeAdjudication || !wallboardObservationSelector) {
          return {
            passed: false,
            observed: `isolated Wallboard never observed pre-adjudication row for ${this.config.testLaneLabel}#${occupancyCount}`,
            evidence: await this.screenshotOnFailure(isolatedWallboard.page, "wallboard-2ctx-pre-missing"),
          };
        }
        const removedFromWallboard = await poll(
          async () =>
            isolatedWallboard.page.locator(".MuiDataGrid-row[data-id]").evaluateAll(
              (els, targetRowId) => els.every((el) => el.getAttribute("data-id") !== targetRowId),
              wallboardObservationSelector,
            ).catch(() => false),
          Boolean,
          {timeoutMs: 12_000, intervalMs: 400, description: "isolated Wallboard live removal within 12s without reload"},
        ).catch(() => false);
        const bannerText = await isolatedBanner.page.getByTestId("global-active-alarm-banner").innerText().catch(() => "");
        const bannerStaleForAdjudicated =
          bannerText.includes(this.config.testLaneLabel) && bannerText.includes(String(occupancyCount));
        const passed = removedFromWallboard && !bannerStaleForAdjudicated;
        const evidence = passed ? "" : await this.screenshotOnFailure(isolatedWallboard.page, "wallboard-2ctx-stale");
        return {
          passed,
          observed: `sawBefore=${wallboardSawAlarmBeforeAdjudication}; removedWithoutReload=${removedFromWallboard}; bannerStale=${bannerStaleForAdjudicated}`,
          evidence,
        };
      });
    } finally {
      await isolatedBanner.context.close().catch(() => undefined);
      await isolatedWallboard.context.close().catch(() => undefined);
    }

    await this.check({
      scenario: "adjudication",
      category: "adjudication",
      action: "filter adjudicated alarm by Adjudication Code on Event Log",
      target: `${this.config.testLaneLabel}:${occupancyCount}`,
      expected: "Event Log Advanced Filters (Lane ID + Adjudication Code = Code 9) returns the newly adjudicated occupancy",
    }, async () => {
      await this.goto(page, "/event-log");
      await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
      // Switch Event Log to chronological Newest-first sort so accumulated
      // historical Neutron + Code 9 alarms in default Priority sort do not
      // push a newly adjudicated Gamma + Code 9 occupancy off Page 1.
      const newestSortBtn = page.getByTestId("toolbar-sort-time-only").first();
      await newestSortBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      if ((await newestSortBtn.getAttribute("aria-pressed")) !== "true") {
        await newestSortBtn.click();
        await poll(
          async () => (await newestSortBtn.getAttribute("aria-pressed")) === "true",
          Boolean,
          {timeoutMs: 5_000, intervalMs: 50, description: "Event Log Newest first sort active before Code 9 filter"},
        );
      }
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
      await page.getByRole("option", {name: "Code 9: Authorized Test, Maintenance, or Training Activity", exact: true}).click();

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
      }, occs => occs.includes(String(occupancyCount)), {
        timeoutMs: 30_000,
        intervalMs: 500,
        description: `Event Log Adjudication Code = Code 9 filter to return occupancy ${occupancyCount}`,
      }).catch(() => [] as string[]);

      const passed = matchedOccupancies.includes(String(occupancyCount));
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "adjudication-code-filter-failed");
      return {
        passed,
        observed: `matchedOccupancies=${matchedOccupancies.join(",") || "none"}`,
        evidence,
      };
    });

    const readObservationAdjudicatedIds = async (obsId: string): Promise<{count: number; ids: string[]}> => {
      const res = await page.context().request.get(
        this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(obsId)}`),
        {headers: {Accept: "application/om+json"}},
      );
      try {
        if (!res.ok()) return {count: 0, ids: []};
        const json = await res.json() as {
          result?: {adjudicatedIdsCount?: unknown; adjudicatedIds?: unknown[]};
          properties?: {result?: {adjudicatedIdsCount?: unknown; adjudicatedIds?: unknown[]}};
        };
        const rawIds = json.result?.adjudicatedIds ?? json.properties?.result?.adjudicatedIds ?? [];
        const ids = Array.isArray(rawIds) ? rawIds.map(v => String(v ?? "").trim()).filter(Boolean) : [];
        const rawCount = Number(json.result?.adjudicatedIdsCount ?? json.properties?.result?.adjudicatedIdsCount ?? ids.length);
        return {count: Number.isFinite(rawCount) ? rawCount : ids.length, ids};
      } finally {
        await res.dispose();
      }
    };

    const reAdjObsId = alarmArtifacts?.observationId ?? "";
    const reAdjVehicleId = `REG-READJ-${this.reporter.runId.slice(-12)}`;
    const reAdjNotes = `Re-adjudicated ${this.reporter.runId.slice(-12)}`;

    await this.check({
      scenario: "adjudication",
      category: "adjudication",
      action: "re-adjudicate already-adjudicated alarm",
      target: `${this.config.testLaneLabel}:${occupancyCount}`,
      expected: "submitting a second adjudication (Code 4, Completed) on an already-adjudicated alarm preserves both audit log entries and updates the active code marker to code:4",
    }, async () => {
      if (!reAdjObsId) {
        return {passed: false, observed: "missing alarm observationId from export step"};
      }
      await this.goto(page, `/event-details?eventId=${encodeURIComponent(reAdjObsId)}`);
      await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});
      await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});

      await page.getByRole("textbox", {name: "Vehicle ID", exact: true}).fill(reAdjVehicleId);
      await this.selectMui(page, "Adjudicate", "Code 4: NORM Found");
      await this.selectMui(page, "Secondary Inspection", "COMPLETED");
      await page.getByLabel("Notes").fill(reAdjNotes);
      await page.getByRole("button", {name: "Submit", exact: true}).click();
      const confirm = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
      await confirm.waitFor();
      await confirm.getByRole("button", {name: /Confirm & Submit/i}).click();
      await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
      await page.getByText("Logged Adjudications", {exact: true}).waitFor();

      await page.reload({waitUntil: "domcontentloaded"});
      await page.getByText("Logged Adjudications", {exact: true}).waitFor();
      const body = await poll(
        () => page.locator("body").innerText(),
        (value) =>
          value.includes(firstVehicleId) &&
          value.includes(firstNotes) &&
          value.includes(reAdjVehicleId) &&
          value.includes(reAdjNotes),
        {timeoutMs: 30_000, intervalMs: 500, description: "both initial and re-adjudicated entries after reload"},
      ).catch(() => page.locator("body").innerText());

      const obsState = await poll(
        () => readObservationAdjudicatedIds(reAdjObsId),
        (state) => state.count >= 2 && state.ids.includes("code:4") && !state.ids.includes("code:9"),
        {timeoutMs: 15_000, intervalMs: 500, description: "updated code:4 marker on re-adjudicated occupancy"},
      ).catch(() => readObservationAdjudicatedIds(reAdjObsId));

      const firstPersisted = body.includes(firstVehicleId) && body.includes(firstNotes) && /Code 9/i.test(body);
      const secondPersisted = body.includes(reAdjVehicleId) && body.includes(reAdjNotes) &&
        /Code 4/i.test(body) && /\bCompleted\b/i.test(body);
      const markerUpdated = obsState.count >= 2 && obsState.ids.includes("code:4") && !obsState.ids.includes("code:9");
      const passed = firstPersisted && secondPersisted && markerUpdated;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "re-adjudicate-alarm-failed");
      return {
        passed,
        observed: `firstPersisted=${firstPersisted}; secondPersisted=${secondPersisted}; ` +
          `adjudicatedIdsCount=${obsState.count}; adjudicatedIds=${obsState.ids.join(",")}`,
        evidence,
      };
    });

    await this.check({
      scenario: "adjudication",
      category: "adjudication",
      action: "filter re-adjudicated alarm by updated Adjudication Code on Event Log",
      target: `${this.config.testLaneLabel}:${occupancyCount}`,
      expected: "Event Log Advanced Filters (Lane ID + Adjudication Code = Code 4) returns the re-adjudicated occupancy",
    }, async () => {
      await this.goto(page, "/event-log");
      await page.locator(".MuiDataGrid-root").waitFor({timeout: this.config.eventTimeoutMs});
      const newestSortBtn = page.getByTestId("toolbar-sort-time-only").first();
      await newestSortBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      if ((await newestSortBtn.getAttribute("aria-pressed")) !== "true") {
        await newestSortBtn.click();
        await poll(
          async () => (await newestSortBtn.getAttribute("aria-pressed")) === "true",
          Boolean,
          {timeoutMs: 5_000, intervalMs: 50, description: "Event Log Newest first sort active before Code 4 filter"},
        );
      }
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
      await page.getByRole("option", {name: "Code 4: NORM Found", exact: true}).click();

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
      }, occs => occs.includes(String(occupancyCount)), {
        timeoutMs: 30_000,
        intervalMs: 500,
        description: `Event Log Adjudication Code = Code 4 filter to return occupancy ${occupancyCount}`,
      }).catch(() => [] as string[]);

      const passed = matchedOccupancies.includes(String(occupancyCount));
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "re-adjudication-code-filter-failed");
      return {
        passed,
        observed: `matchedOccupancies=${matchedOccupancies.join(",") || "none"}`,
        evidence,
      };
    });

    await this.check({
      scenario: "adjudication",
      category: "adjudication",
      action: "adjudicate and re-adjudicate an old unadjudicated alarm",
      target: this.config.expectedOnlineLanes.length > 0
        ? `oldest unadjudicated alarm (${this.config.expectedOnlineLanes.join(",")})`
        : "oldest unadjudicated alarm",
      expected: "oldest unadjudicated alarm (including cold Parquet history) adjudicates (Code 6 -> removed from unadjudicated filter) and re-adjudicates (Code 3 -> both log entries persist and code:3 replaces code:6)",
    }, async () => {
      const allDatastreams: OccupancyDatastreamItem[] = [];
      const seenDsPaths = new Set<string>();
      let nextDsPath: string | null = "/sensorhub/api/datastreams?limit=1000";
      for (let pageIdx = 0; pageIdx < 10 && nextDsPath; pageIdx++) {
        if (seenDsPaths.has(nextDsPath)) break;
        seenDsPaths.add(nextDsPath);
        const dsRes = await page.context().request.get(
          this.viewerUrl(nextDsPath),
          {headers: {Accept: "application/json"}},
        );
        try {
          if (!dsRes.ok()) break;
          const dsJson = await dsRes.json() as {
            items?: OccupancyDatastreamItem[];
            links?: Array<{rel?: unknown; href?: unknown}>;
          };
          allDatastreams.push(...(dsJson.items ?? []));
          const nextLink = Array.isArray(dsJson.links)
            ? dsJson.links.find((l) => l?.rel === "next" && typeof l.href === "string")
            : undefined;
          if (typeof nextLink?.href === "string" && nextLink.href.length > 0) {
            try {
              const parsedNext = new URL(nextLink.href, this.viewerUrl("/"));
              nextDsPath = parsedNext.pathname.startsWith("/sensorhub/api/")
                ? `${parsedNext.pathname}${parsedNext.search}`
                : null;
            } catch {
              nextDsPath = null;
            }
          } else {
            nextDsPath = null;
          }
        } finally {
          await dsRes.dispose();
        }
      }
      const occupancyStreamIds = selectCandidateOccupancyDatastreamIds(allDatastreams, {
        expectedOnlineLanes: this.config.expectedOnlineLanes,
        ...(this.config.laneConfigOracle?.lanes ? {laneConfigLanes: this.config.laneConfigOracle.lanes} : {}),
      });
      if (occupancyStreamIds.length === 0) {
        return {
          passed: false,
          observed: this.config.expectedOnlineLanes.length > 0
            ? `no occupancy datastreams found for EXPECTED_ONLINE_LANES (${this.config.expectedOnlineLanes.join(",")})`
            : "no occupancy datastreams found",
        };
      }

      const findOldestUnadjudicated = async (): Promise<{
        obsId: string;
        datastreamId: string;
        phenomenonTime: string;
        occupancyCount: string;
      } | null> => {
        const params = new URLSearchParams({
          dataStream: occupancyStreamIds.join(","),
          filter: "(gammaAlarm=true OR neutronAlarm=true) AND adjudicatedIdsCount=0",
          order: "asc",
          limit: "10",
        });
        const res = await page.context().request.get(
          this.viewerUrl(`/sensorhub/api/observations?${params}`),
          {headers: {Accept: "application/om+json"}},
        );
        try {
          if (!res.ok()) return null;
          const json = await res.json() as {
            items?: Array<{
              id?: unknown;
              "datastream@id"?: unknown;
              phenomenonTime?: unknown;
              result?: {occupancyCount?: unknown; adjudicatedIdsCount?: unknown; adjudicatedIds?: unknown[]};
            }>;
          };
          for (const item of json.items ?? []) {
            const id = String(item.id ?? "").trim();
            const dsId = String(item["datastream@id"] ?? "").trim();
            const pTime = String(item.phenomenonTime ?? "").trim();
            const occCount = String(item.result?.occupancyCount ?? "").trim();
            const adjCount = Number(item.result?.adjudicatedIdsCount ?? 0);
            const adjIds = Array.isArray(item.result?.adjudicatedIds) ? item.result.adjudicatedIds : [];
            if (id && dsId && pTime && id !== reAdjObsId && adjCount === 0 && adjIds.length === 0) {
              return {obsId: id, datastreamId: dsId, phenomenonTime: pTime, occupancyCount: occCount};
            }
          }
          return null;
        } finally {
          await res.dispose();
        }
      };

      let oldAlarm = await findOldestUnadjudicated();
      if (!oldAlarm) {
        const fallbackTrigger = await this.triggerAlarm("gamma");
        oldAlarm = await findOldestUnadjudicated();
        if (oldAlarm && fallbackTrigger) {
          await this.captureAlarmMedia(
            page,
            oldAlarm.obsId,
            "gamma",
            fallbackTrigger.occupancyCount,
            "adjudication",
          );
        }
      }
      if (!oldAlarm) {
        return {passed: false, observed: "could not locate an unadjudicated alarm to adjudicate"};
      }

      const oldVehicleId = `REG-OLD-${this.reporter.runId.slice(-12)}`;
      const oldNotes = `Old alarm ${this.reporter.runId.slice(-12)}`;
      const oldReAdjVehicleId = `REG-OLD2-${this.reporter.runId.slice(-12)}`;
      const oldReAdjNotes = `Old alarm re-adj ${this.reporter.runId.slice(-12)}`;

      const queryDatastreamFilter = async (cql: string): Promise<string[]> => {
        const params = new URLSearchParams({
          phenomenonTime: `${oldAlarm.phenomenonTime}/${oldAlarm.phenomenonTime}`,
          filter: cql,
          limit: "50",
        });
        const res = await page.context().request.get(
          this.viewerUrl(
            `/sensorhub/api/datastreams/${encodeURIComponent(oldAlarm.datastreamId)}/observations?${params}`,
          ),
          {headers: {Accept: "application/om+json"}},
        );
        try {
          if (!res.ok()) return [];
          const json = await res.json() as {items?: Array<{id?: unknown}>};
          return (json.items ?? []).map(i => String(i.id ?? "").trim()).filter(Boolean);
        } finally {
          await res.dispose();
        }
      };

      let firstStepPassed = false;
      let body = "";
      await this.browser.withExpectedHistoricalClipDate(oldAlarm.phenomenonTime, async () => {
        await this.goto(page, `/event-details?eventId=${encodeURIComponent(oldAlarm.obsId)}`);
        await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});

        await page.getByRole("textbox", {name: "Vehicle ID", exact: true}).fill(oldVehicleId);
        await this.selectMui(page, "Adjudicate", "Code 6: Physical Inspection Negative");
        await this.selectMui(page, "Secondary Inspection", "NONE");
        await page.getByLabel("Notes").fill(oldNotes);
        await page.getByRole("button", {name: "Submit", exact: true}).click();
        const confirm1 = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
        await confirm1.waitFor();
        await confirm1.getByRole("button", {name: /Confirm & Submit/i}).click();
        await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor();

        const afterFirstObsState = await poll(
          () => readObservationAdjudicatedIds(oldAlarm.obsId),
          (state) => state.count >= 1 && state.ids.includes("code:6"),
          {timeoutMs: 15_000, intervalMs: 500, description: "old alarm code:6 overlay"},
        ).catch(() => readObservationAdjudicatedIds(oldAlarm.obsId));

        const unadjIdsAfterFirst = await queryDatastreamFilter(
          "(gammaAlarm=true OR neutronAlarm=true) AND adjudicatedIdsCount=0",
        );
        const code6IdsAfterFirst = await queryDatastreamFilter(
          "adjudicatedIdsCount>0 AND adjudicatedIds='code:6'",
        );
        firstStepPassed =
          afterFirstObsState.count >= 1 &&
          afterFirstObsState.ids.includes("code:6") &&
          !unadjIdsAfterFirst.includes(oldAlarm.obsId) &&
          code6IdsAfterFirst.includes(oldAlarm.obsId);

        // Now re-adjudicate that same old alarm with Code 3 and Secondary Inspection = COMPLETED
        await page.reload({waitUntil: "domcontentloaded"});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});
        await poll(
          () => page.locator("body").innerText(),
          (value) => value.includes(oldVehicleId) || value.includes(oldNotes),
          {timeoutMs: 15_000, intervalMs: 400, description: "prior old-alarm adjudication hydrated before re-adjudicating"},
        ).catch(() => undefined);
        const reAdjVehicleInput = page.getByRole("textbox", {name: "Vehicle ID", exact: true});
        await reAdjVehicleInput.fill(oldReAdjVehicleId);
        await this.selectMui(page, "Adjudicate", "Code 3: Medical Isotope Found");
        await this.selectMui(page, "Secondary Inspection", "COMPLETED");
        await page.getByLabel("Notes").fill(oldReAdjNotes);
        if ((await reAdjVehicleInput.inputValue().catch(() => "")) !== oldReAdjVehicleId) {
          await reAdjVehicleInput.fill(oldReAdjVehicleId);
        }
        await page.getByRole("button", {name: "Submit", exact: true}).click();
        const confirm2 = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
        await confirm2.waitFor();
        await confirm2.getByRole("button", {name: /Confirm & Submit/i}).click();
        await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor();

        await page.reload({waitUntil: "domcontentloaded"});
        await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});
        body = await poll(
          () => page.locator("body").innerText(),
          (value) =>
            value.includes(oldVehicleId) &&
            value.includes(oldNotes) &&
            value.includes(oldReAdjVehicleId) &&
            value.includes(oldReAdjNotes),
          {timeoutMs: 30_000, intervalMs: 500, description: "old alarm initial and re-adjudication entries"},
        ).catch(() => page.locator("body").innerText());
      });

      const afterSecondObsState = await poll(
        () => readObservationAdjudicatedIds(oldAlarm.obsId),
        (state) => state.count >= 2 && state.ids.includes("code:3") && !state.ids.includes("code:6"),
        {timeoutMs: 15_000, intervalMs: 500, description: "old alarm code:3 replacement overlay"},
      ).catch(() => readObservationAdjudicatedIds(oldAlarm.obsId));

      const code3IdsAfterSecond = await queryDatastreamFilter(
        "adjudicatedIdsCount>0 AND adjudicatedIds='code:3'",
      );
      const code6IdsAfterSecond = await queryDatastreamFilter(
        "adjudicatedIdsCount>0 AND adjudicatedIds='code:6'",
      );

      const uiBothPersisted =
        body.includes(oldVehicleId) &&
        body.includes(oldNotes) &&
        /Code 6/i.test(body) &&
        body.includes(oldReAdjVehicleId) &&
        body.includes(oldReAdjNotes) &&
        /Code 3/i.test(body) &&
        /\bCompleted\b/i.test(body);
      const secondStepPassed =
        uiBothPersisted &&
        afterSecondObsState.count >= 2 &&
        afterSecondObsState.ids.includes("code:3") &&
        !afterSecondObsState.ids.includes("code:6") &&
        code3IdsAfterSecond.includes(oldAlarm.obsId) &&
        !code6IdsAfterSecond.includes(oldAlarm.obsId);

      const passed = firstStepPassed && secondStepPassed;
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "old-alarm-adjudication-failed");
      return {
        passed,
        observed: `oldObsId=${oldAlarm.obsId}; pTime=${oldAlarm.phenomenonTime}; ` +
          `firstStepPassed=${firstStepPassed}; secondStepPassed=${secondStepPassed}; ` +
          `finalIds=${afterSecondObsState.ids.join(",")}`,
        evidence,
      };
    });

    const specMeta: CheckMetadata = {
      scenario: "adjudication",
      category: "spectroscopic",
      action: "upload secondary-inspection .spe/.n42 file, verify OSCAR N42 Report + WebID, and select operator isotope",
      target: `${this.config.testLaneLabel}:${occupancyCount}`,
      expected: "uploading a real RIID .spe or .n42 file renders OSCAR's N42 Report, evaluates WebID when available, selects the WebID/device isotope (or Code 7 for nuisance background), and persists on reload",
    };
    if (this.config.spectroscopicWorkflow === "disabled") {
      this.skip(specMeta, "SPECTROSCOPIC_WORKFLOW=disabled");
    } else {
      const specCatalog = discoverSpectroscopicCatalog(this.config.spectraDirectory);
      if (specCatalog.samples.length === 0) {
        if (this.config.spectroscopicWorkflow === "auto") {
          this.skip(
            specMeta,
            `no .spe/.n42 files found in ${specCatalog.directory} (place files in spectroscopic-files/ or set OSCAR_SPECTRA_DIR)`,
          );
        } else {
          this.reporter.outcome(
            specMeta.scenario, specMeta.category, specMeta.action, specMeta.target,
            specMeta.expected, `SPECTROSCOPIC_WORKFLOW=required but ${specCatalog.directory} has 0 spectroscopic files`,
            "incorrect", 0,
          );
        }
      } else if (reAdjObsId) {
        await this.check(specMeta, async () => {
          const sample = specCatalog.samples[0]!;
          const specVehicleId = `REG-SPEC-${this.reporter.runId.slice(-10)}`;
          const specNotes = `Spectroscopic secondary inspection (${sample.primary.relativePath}) ${this.reporter.runId.slice(-10)}`;
          const n42CheckStartedIso = new Date().toISOString();
          const n42ConsoleErrors: string[] = [];
          const n42PageErrors: string[] = [];
          const onN42Console = (msg: {type(): string; text(): string}) => {
            if (msg.type() === "error") n42ConsoleErrors.push(msg.text());
          };
          const onN42PageError = (err: Error) => {
            n42PageErrors.push(err.message);
          };
          page.on("console", onN42Console);
          page.on("pageerror", onN42PageError);
          try {

          await this.goto(page, `/event-details?eventId=${encodeURIComponent(reAdjObsId)}`);
          await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});
          await page.getByText("Adjudication Form", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});

          const fileInput = page.locator('input[type="file"][multiple]').first();
          const payloads: Array<{name: string; mimeType: string; buffer: Buffer}> = [{
            name: sample.primary.fileName,
            mimeType: sample.primary.mimeType,
            buffer: readFileSync(sample.primary.absolutePath),
          }];
          if (sample.companion) {
            payloads.push({
              name: sample.companion.fileName,
              mimeType: sample.companion.mimeType,
              buffer: readFileSync(sample.companion.absolutePath),
            });
          }
          await fileInput.setInputFiles(payloads);
          await page.getByText(sample.primary.fileName, {exact: true}).waitFor({timeout: 10_000});

          const secSelectControl = page
            .locator("label")
            .filter({hasText: /^Secondary Inspection$/})
            .first()
            .locator("xpath=..")
            .locator(".MuiSelect-select");
          const autoPretoggledCompleted = await poll(
            async () => (await secSelectControl.innerText().catch(() => "")).replace(/[\u200B-\u200D\uFEFF]/g, "").trim(),
            (txt) => /^completed$/i.test(txt),
            {timeoutMs: 5_000, intervalMs: 150, description: "Secondary Inspection auto-pretoggle to Completed"},
          ).then(() => true, () => false);

          const webIdRows = page.getByTestId("webid-analysis-section").first().locator(".MuiDataGrid-row");
          const baselineWebIdRows = await webIdRows.count().catch(() => 0);

          const uploadBtn = page.getByRole("button", {name: "Upload to WebID", exact: true});
          await uploadBtn.click();
          await poll(
            async () => {
              const txt = (await uploadBtn.innerText().catch(() => "")).trim().toLowerCase();
              const disabled = await uploadBtn.isDisabled().catch(() => false);
              return !txt.includes("uploading") && disabled;
            },
            Boolean,
            {timeoutMs: 45_000, intervalMs: 300, description: `Upload to WebID completion for ${sample.primary.fileName}`},
          );

          const n42Visible = await page.getByTestId("n42-report-section").first()
            .waitFor({state: "visible", timeout: 25_000})
            .then(() => true, () => false);

          const applyWebIdBtn = page.getByTestId("apply-webid-isotopes").first();
          const applyDeviceBtn = page.getByTestId("apply-n42-device-isotopes").first();
          await poll(
            async () => {
              if ((await applyWebIdBtn.isVisible().catch(() => false)) && !(await applyWebIdBtn.isDisabled().catch(() => true))) {
                return true;
              }
              return (await webIdRows.count().catch(() => 0)) > baselineWebIdRows;
            },
            Boolean,
            {timeoutMs: 12_000, intervalMs: 400, description: "WebID Analysis Results settlement"},
          ).catch(() => undefined);
          await poll(
            async () => (await applyWebIdBtn.isVisible().catch(() => false)) && !(await applyWebIdBtn.isDisabled().catch(() => true)),
            Boolean,
            {timeoutMs: 1_500, intervalMs: 200, description: "WebID USE SELECTED RESULT button propagation"},
          ).catch(() => undefined);

          const isoSelectBox = page.locator("label").filter({hasText: /^Isotope$/}).first().locator("xpath=..").locator(".MuiSelect-select");
          const readIsoClean = async () =>
            (await isoSelectBox.innerText().catch(() => "")).replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
          let isoSource = "none(nuisance-bg)";
          if ((await applyWebIdBtn.isVisible().catch(() => false)) && !(await applyWebIdBtn.isDisabled().catch(() => true))) {
            await applyWebIdBtn.click();
            if ((await readIsoClean()).length > 0) {
              isoSource = "webid";
            }
          }
          if (
            (await readIsoClean()).length === 0 &&
            (await applyDeviceBtn.isVisible().catch(() => false)) &&
            !(await applyDeviceBtn.isDisabled().catch(() => true))
          ) {
            await applyDeviceBtn.click();
            if ((await readIsoClean()).length > 0) {
              isoSource = "oscar-n42-device";
            }
          }

          const selectedIsoText = await readIsoClean();
          const disposition = resolveOperatorDispositionFromSelectedIsotopes(selectedIsoText);

          await page.getByRole("textbox", {name: "Vehicle ID", exact: true}).fill(specVehicleId);
          await this.selectMui(page, "Adjudicate", disposition.adjudicationCodeLabel);
          if (!autoPretoggledCompleted) {
            await this.selectMui(page, "Secondary Inspection", "COMPLETED");
          }
          await page.getByLabel("Notes").fill(specNotes);
          await page.getByRole("button", {name: "Submit", exact: true}).click();
          const confirm = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
          await confirm.waitFor({timeout: 10_000});
          await confirm.getByRole("button", {name: /Confirm & Submit/i}).click();
          await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});

          await page.reload({waitUntil: "domcontentloaded"});
          await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: 30_000});
          const n42Persisted = await page.getByTestId("n42-report-section").first()
            .waitFor({state: "visible", timeout: 20_000})
            .then(() => true, () => false);
          const body = await poll(
            () => page.locator("body").innerText(),
            (txt) => txt.includes(specVehicleId) && new RegExp(disposition.expectedCodePrefix, "i").test(txt),
            {timeoutMs: 25_000, intervalMs: 500, description: "spectroscopic adjudication reload persistence"},
          ).catch(() => page.locator("body").innerText());

          let specPassCount = 0;
          const specSearchStartIso = new Date(Date.now() - 3_600_000).toISOString();
          for (let attempt = 0; attempt < 2 && specPassCount < 1; attempt += 1) {
            try {
              const vSearchRes = await page.context().request.get(
                `${this.config.oscarBaseUrl}/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(specVehicleId)}&matchMode=equals&startTime=${encodeURIComponent(specSearchStartIso)}`,
              );
              if (vSearchRes.ok()) {
                const vJson = (await vSearchRes.json()) as {summary?: {spectroscopicPasses?: unknown}};
                specPassCount = Number(vJson.summary?.spectroscopicPasses ?? 0);
              } else if (vSearchRes.status() === 503 && attempt === 0) {
                await sleep(1_000);
              }
              await vSearchRes.dispose();
            } catch {
              specPassCount = 0;
            }
          }

          let scadaN42CheckSummary = "";
          let scadaN42Passed = true;
          if (isV440Release(this.config.storageExpectedRelease)) {
            let nginxLogLines: string[] = [];
            if (
              this.config.oscarSshTarget &&
              !isWindowsReleasePath(this.config.oscarReleaseDirectory) &&
              /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(n42CheckStartedIso)
            ) {
              try {
                const gwLogOut = await execLinuxTargetShell({
                  target: this.config.oscarSshTarget,
                  ...(this.config.sshIdentityFile ? {identityFile: this.config.sshIdentityFile} : {}),
                  script:
                    `gw_cid=$(docker ps --filter status=running --filter label=com.docker.compose.project=oscar --filter label=com.docker.compose.service=gateway --format '{{.ID}}' | head -n 1); ` +
                    `[ -n "$gw_cid" ] && docker logs --since '${n42CheckStartedIso}' "$gw_cid" 2>&1 || true`,
                  sudo: true,
                });
                nginxLogLines = gwLogOut.split(/\r?\n/).filter(Boolean);
              } catch {
                nginxLogLines = [];
              }
            }
            const scadaN42Check = assessN42NginxAndZeroBaseUrlErrors({
              nginxLogLines,
              consoleErrors: n42ConsoleErrors,
              pageErrors: n42PageErrors,
              n42UploadChecked: true,
              n42UploadSucceeded: n42Visible,
              n42PersistedOnReload: n42Persisted,
            });
            scadaN42Passed = scadaN42Check.passed;
            scadaN42CheckSummary = `; scadaN42=(${scadaN42Check.summary})`;
          }

          const passedSpec = autoPretoggledCompleted && n42Visible && n42Persisted && specPassCount >= 1 &&
            body.includes(specVehicleId) && new RegExp(disposition.expectedCodePrefix, "i").test(body) &&
            scadaN42Passed;
          const evidence = passedSpec
            ? await this.browser.screenshot(page, "spectroscopic-secondary-inspection-adjudicated")
            : await this.screenshotOnFailure(page, "spectroscopic-secondary-inspection-failed");
          return {
            passed: passedSpec,
            observed: `file=${sample.primary.relativePath}; autoPretoggledCompleted=${autoPretoggledCompleted}; ` +
              `specPassCount=${specPassCount}; n42Visible=${n42Visible}; n42Persisted=${n42Persisted}; ` +
              `isoSource=${isoSource}; isotopes=${selectedIsoText || "none"}; code=${disposition.expectedCodePrefix}` +
              scadaN42CheckSummary,
            evidence,
          };
          } finally {
            page.off("console", onN42Console);
            page.off("pageerror", onN42PageError);
          }
        });
      }
    }

    await this.verifyBoundedBulkAdjudicationOnDashboard(page, readObservationAdjudicatedIds);
    if (isV420Release(this.config.storageExpectedRelease)) {
      await verifyLiveBulkProvenanceAndNeutronGuardrail.call(this, page, readObservationAdjudicatedIds);
    }
    if (isV430Release(this.config.storageExpectedRelease)) {
      await verifyOfflineLaneAdjudicationAndConSysPoolIsolation.call(
        this,
        page,
        readObservationAdjudicatedIds,
        alarmArtifacts?.observationId,
      );
    }
  } finally { await page.close(); }
}



export async function verifyBoundedBulkAdjudicationOnDashboard(this: ScenarioRunnerHost, page: Page, readObservationAdjudicatedIds: (obsId: string) => Promise<{count: number; ids: string[]}>): Promise<void> {
  // Trigger neutron alarms so EML gamma-NORM auto-release (Code 9999) on EML-enabled
  // production/10-year baselines never auto-adjudicates a bulk-adjudication test target
  // out of the Dashboard unadjudicated queue before selection.
  const bulkTargets: Array<{occupancyCount: number; obsId: string}> = [];
  for (let idx = 0; idx < 2; idx += 1) {
    const trigger = await this.triggerAlarm("neutron", "adjudication");
    if (trigger === undefined) {
      throw new Error(`bulk adjudication trigger #${idx + 1} returned no occupancy identity`);
    }
    const row = await this.findAlarmRow(page, /Neutron/i, trigger);
    const eventId = await this.resolveAlarmEventUuid(
      page,
      row,
      "neutron",
      trigger.occupancyCount,
      "adjudication",
    );
    if (!eventId) {
      throw new Error(`bulk adjudication trigger #${idx + 1} (${trigger.occupancyCount}) failed UUID resolution`);
    }
    await this.captureAlarmMedia(page, eventId, "neutron", trigger.occupancyCount, "adjudication");
    bulkTargets.push({occupancyCount: trigger.occupancyCount, obsId: eventId});
  }

  const first = bulkTargets[0]!;
  const second = bulkTargets[1]!;

  await this.check({
    scenario: "adjudication",
    category: "adjudication",
    action: "bounded 2-row bulk adjudication on Dashboard Alarm Table",
    target: `${this.config.testLaneLabel}:${first.occupancyCount}+${second.occupancyCount}`,
    expected:
      "Dashboard Alarm Table settles Page 0 -> Page 1 -> Page 0 transitions, supports Newest first + bounded 2-row selection, Clear selection, Code 9 Bulk adjudication (2 succeeded; 0 failed), live row removal + Page 0 auto-refill, and ConSys code:9 persistence",
  }, async () => {
    const grid = createSettledDataGridHelper(page, "Dashboard Alarm Table");
    const {
      countGridLoadingIndicators,
      readTotalRowCount,
      runSettledGridAction,
      locateTargetRow,
      checkTargetRow,
    } = grid;

    const readVisiblePageRows = async (): Promise<Array<{rowId: string; laneId: string; occupancyCount: string}>> => {
      const readBatch = () =>
        page.locator(".MuiDataGrid-row").evaluateAll((elements) =>
          elements
            .map((el) => {
              const lanePrimary = el.querySelector('[data-field="laneId"] .alarm-cell-primary');
              const laneCell = el.querySelector('[data-field="laneId"]');
              const occPrimary = el.querySelector('[data-field="occupancyCount"] .alarm-cell-primary');
              const occCell = el.querySelector('[data-field="occupancyCount"]');
              return {
                rowId: el.getAttribute("data-id") ?? "",
                laneId: (lanePrimary?.textContent || laneCell?.textContent || "").trim(),
                occupancyCount: (occPrimary?.textContent || occCell?.textContent || "").trim(),
              };
            })
            .filter((r) => Boolean(r.laneId && r.occupancyCount)),
        );

      const collected = new Map<string, {rowId: string; laneId: string; occupancyCount: string}>();
      for (const row of await readBatch()) {
        collected.set(row.rowId || `${row.laneId}#${row.occupancyCount}`, row);
      }
      const scrollerGeom = await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
        if (!scroller) return null;
        return {
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
        };
      });
      if (scrollerGeom && scrollerGeom.scrollHeight > scrollerGeom.clientHeight + 4) {
        const maxScroll = Math.max(0, scrollerGeom.scrollHeight - scrollerGeom.clientHeight);
        const step = Math.max(120, Math.floor(scrollerGeom.clientHeight * 0.75));
        const offsets: number[] = [];
        for (let top = step; top < maxScroll; top += step) offsets.push(top);
        offsets.push(maxScroll);
        for (const top of offsets) {
          await page.evaluate((pos) => {
            const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
            if (scroller) {
              scroller.scrollTop = pos;
              scroller.dispatchEvent(new Event("scroll", {bubbles: true}));
            }
          }, top);
          await sleep(50);
          for (const row of await readBatch()) {
            collected.set(row.rowId || `${row.laneId}#${row.occupancyCount}`, row);
          }
        }
        await page.evaluate((savedTop) => {
          const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
          if (scroller) {
            scroller.scrollTop = savedTop;
            scroller.dispatchEvent(new Event("scroll", {bubbles: true}));
          }
        }, scrollerGeom.scrollTop);
      }
      return [...collected.values()];
    };

    try {
      await runSettledGridAction(
        async () => {
          await this.goto(page, "/");
          await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.eventTimeoutMs});
        },
        {description: "Dashboard Alarm Table initial hydration settle", timeoutMs: 30_000},
      );

      let paginationStatus = "skipped(<=15 rows)";
      const initialTotalCount = await readTotalRowCount();
      if (initialTotalCount > UI_ENDURANCE_PAGE_SIZE) {
        const nextPageBtn = page.getByRole("button", {name: /go to next page/i}).first();
        const prevPageBtn = page.getByRole("button", {name: /go to previous page/i}).first();
        if (await nextPageBtn.isEnabled().catch(() => false)) {
          await runSettledGridAction(
            async () => {
              await nextPageBtn.click();
            },
            {expectedDisplayedRows: /^16[–-]/, description: "Dashboard Alarm Table Page 0 -> Page 1 settle"},
          );
          await runSettledGridAction(
            async () => {
              await prevPageBtn.click();
            },
            {expectedDisplayedRows: /^1[–-]/, description: "Dashboard Alarm Table Page 1 -> Page 0 settle"},
          );
          paginationStatus = `verified(total=${initialTotalCount})`;
        }
      }

      // Scope Dashboard Alarm Table to the designated test lane and switch to Newest first
      // so both freshly triggered test-lane alarms appear at the top of Page 0 cleanly.
      await runSettledGridAction(
        async () => {
          await this.applyLaneEventFilter(page);
        },
        {description: `Dashboard Alarm Table filter to ${this.config.testLaneLabel} settle`},
      );

      const newestSortBtn = page.getByTestId("toolbar-sort-time-only").first();
      await newestSortBtn.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
      if ((await newestSortBtn.getAttribute("aria-pressed")) !== "true") {
        await runSettledGridAction(
          async () => {
            await newestSortBtn.click();
          },
          {expectedDisplayedRows: /^1[–-]/, description: "Dashboard Alarm Table Newest first settle"},
        );
      }

      await poll(
        async () => {
          if ((await countGridLoadingIndicators()) > 0) return false;
          const visible1 = await locateTargetRow(first.obsId).isVisible().catch(() => false);
          const visible2 = await locateTargetRow(second.obsId).isVisible().catch(() => false);
          return visible1 && visible2;
        },
        Boolean,
        {
          timeoutMs: 25_000,
          intervalMs: 400,
          description: `both bulk targets (${first.obsId}, ${second.obsId}) visible on Dashboard Page 0`,
        },
      );

      const bulkOpenBtn = page.getByRole("button", {name: "Adjudicate 2 selected", exact: true});
      const clearSelectionBtn = page.getByRole("button", {name: /clear selection/i});

      // Select exactly 2 rows (NEVER Select all filtered alarms!), verify Clear selection, then re-select.
      await checkTargetRow(first.obsId);
      await checkTargetRow(second.obsId);
      await bulkOpenBtn.waitFor({timeout: 10_000});

      await clearSelectionBtn.click();
      await bulkOpenBtn.waitFor({state: "hidden", timeout: 10_000});
      const clearSelectionVerified = true;

      await checkTargetRow(first.obsId);
      await checkTargetRow(second.obsId);
      await bulkOpenBtn.waitFor({timeout: 10_000});
      await bulkOpenBtn.click();

      const dialog = page.getByRole("dialog", {name: /Bulk adjudication/i});
      await dialog.waitFor({timeout: 10_000});
      await dialog
        .getByText("This will adjudicate the 2 individually selected events.", {exact: true})
        .waitFor({timeout: 10_000});

      const submitBulkBtn = dialog.getByRole("button", {name: "Adjudicate 2", exact: true});
      const submitDisabledBeforeCode = await submitBulkBtn.isDisabled();

      await this.selectMui(dialog, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
      await this.selectMui(dialog, "Secondary Inspection", "REQUESTED");
      const bulkNotes = `Bulk regression ${this.reporter.runId.slice(-12)} — authorized test neutron alarms`;
      await dialog.getByLabel("Notes").fill(bulkNotes);
      const bulkPrep = await prepareBulkAdjudicationDialogForSubmit(dialog, {
        notes: bulkNotes,
        submitButton: submitBulkBtn,
      });

      const totalBeforeBulkSubmit = await readTotalRowCount();
      await submitBulkBtn.click();
      await dialog.getByText("2 succeeded; 0 failed.", {exact: true}).waitFor({timeout: 30_000});
      await dialog.getByRole("button", {name: "Close", exact: true}).click();
      await dialog.waitFor({state: "hidden", timeout: 10_000});

      const uiRemovedAndRefilled = await poll(
        async () => {
          if ((await countGridLoadingIndicators()) > 0 || grid.hasInFlightObsRequests()) return false;
          const rows = await readVisiblePageRows();
          // Match strictly by unique observation UUID (`\u001f${obsId}`), never by non-unique
          // occupancyCount which resets to 1, 2, 3... whenever an emulator restarts.
          const removed = !rows.some(
            (r) =>
              r.rowId.endsWith(`\u001f${first.obsId}`) ||
              r.rowId.endsWith(`\u001f${second.obsId}`),
          );
          if (!removed) return false;
          const refill = assessPageZeroRefillAfterAdjudication({
            totalCountBefore: totalBeforeBulkSubmit,
            adjudicatedCount: 2,
            visibleRowsAfter: rows.length,
          });
          return refill.passed;
        },
        Boolean,
        {
          timeoutMs: 25_000,
          intervalMs: 350,
          description: "live removal of both bulk-adjudicated rows and Page 0 auto-refill",
        },
      ).then(() => true, () => false);

      const [obs1State, obs2State] = await Promise.all([
        poll(
          () => readObservationAdjudicatedIds(first.obsId),
          (state) => state.count >= 1 && state.ids.includes("code:9"),
          {timeoutMs: 20_000, intervalMs: 500, description: `ConSys code:9 persistence on ${first.obsId}`},
        ).catch(() => readObservationAdjudicatedIds(first.obsId)),
        poll(
          () => readObservationAdjudicatedIds(second.obsId),
          (state) => state.count >= 1 && state.ids.includes("code:9"),
          {timeoutMs: 20_000, intervalMs: 500, description: `ConSys code:9 persistence on ${second.obsId}`},
        ).catch(() => readObservationAdjudicatedIds(second.obsId)),
      ]);
      const consysVerified =
        obs1State.count >= 1 &&
        obs1State.ids.includes("code:9") &&
        obs2State.count >= 1 &&
        obs2State.ids.includes("code:9");

      const neutronConfirmOk = !bulkPrep.neutronConfirmationFound || bulkPrep.neutronConfirmationChecked;
      const passed =
        submitDisabledBeforeCode &&
        neutronConfirmOk &&
        clearSelectionVerified &&
        uiRemovedAndRefilled &&
        consysVerified;
      const evidence = passed
        ? ""
        : await this.screenshotOnFailure(page, "bounded-bulk-adjudication-failed");
      return {
        passed,
        observed:
          `targets=${first.obsId}(#${first.occupancyCount})+${second.obsId}(#${second.occupancyCount}); ` +
          `pagination=${paginationStatus}; disabledBeforeCode=${submitDisabledBeforeCode}; ` +
          `neutronConfirm=${bulkPrep.neutronConfirmationFound ? `${bulkPrep.neutronConfirmationChecked}(disabledBefore=${String(bulkPrep.submitDisabledBeforeNeutronAck)})` : "n/a"}; ` +
          `clearSelection=${clearSelectionVerified}; uiRemovedAndRefilled=${uiRemovedAndRefilled}; ` +
          `consys=${consysVerified} (${obs1State.ids.join(",")}|${obs2State.ids.join(",")})`,
        evidence,
      };
    } finally {
      grid.dispose();
    }
  });
}

async function verifyLiveBulkProvenanceAndNeutronGuardrail(
  this: ScenarioRunnerHost,
  page: Page,
  readObservationAdjudicatedIds: (obsId: string) => Promise<{count: number; ids: string[]}>,
): Promise<void> {
  const fetchAssessment = async (): Promise<{status: number; json: unknown}> => {
    const res = await page.context().request.get(
      this.viewerUrl(`${OPERATOR_ASSESSMENT_ENDPOINTS.operatorAssessment}?windowDays=1&includeBatches=true`),
      {headers: {Accept: "application/json"}},
    );
    const status = res.status();
    const json: unknown = status === 200 ? await res.json().catch(() => null) : null;
    await res.dispose();
    return {status, json};
  };

  const preAssessment = await fetchAssessment();
  const beforeSnapshot = extractBulkProvenanceSnapshot(preAssessment.json, this.config.oscarUsername);

  // Trigger 2 deterministic alarms strictly on reserved Lane50 (1 Gamma + 1 Neutron).
  const targets: Array<{kind: "gamma" | "neutron"; occupancyCount: number; obsId: string}> = [];
  let gammaFallbackUsed = false;

  const gammaTrigger = await this.triggerAlarm("gamma", "adjudication");
  if (gammaTrigger === undefined) {
    throw new Error("live BULK_UI provenance gamma trigger returned no occupancy identity");
  }
  const gammaRow = await this.findAlarmRow(page, /Gamma/i, gammaTrigger);
  const gammaObsId = await this.resolveAlarmEventUuid(
    page,
    gammaRow,
    "gamma",
    gammaTrigger.occupancyCount,
    "adjudication",
  );
  if (!gammaObsId) {
    throw new Error(`live BULK_UI provenance gamma trigger (${gammaTrigger.occupancyCount}) failed UUID resolution`);
  }
  await this.captureAlarmMedia(page, gammaObsId, "gamma", gammaTrigger.occupancyCount, "adjudication");
  const gammaAdjState = await readObservationAdjudicatedIds(gammaObsId);
  if (gammaAdjState.count === 0) {
    targets.push({kind: "gamma", occupancyCount: gammaTrigger.occupancyCount, obsId: gammaObsId});
  } else {
    // If EML auto-adjudication was pre-installed on this host and auto-released the gamma alarm,
    // trigger a deterministic second neutron alarm on reserved Lane50 so both selected rows remain unadjudicated.
    gammaFallbackUsed = true;
    const fallbackTrigger = await this.triggerAlarm("neutron", "adjudication");
    if (fallbackTrigger === undefined) {
      throw new Error("live BULK_UI provenance fallback neutron trigger returned no occupancy identity");
    }
    const fallbackRow = await this.findAlarmRow(page, /Neutron/i, fallbackTrigger);
    const fallbackObsId = await this.resolveAlarmEventUuid(
      page,
      fallbackRow,
      "neutron",
      fallbackTrigger.occupancyCount,
      "adjudication",
    );
    if (!fallbackObsId) {
      throw new Error(`live BULK_UI provenance fallback trigger (${fallbackTrigger.occupancyCount}) failed UUID resolution`);
    }
    await this.captureAlarmMedia(page, fallbackObsId, "neutron", fallbackTrigger.occupancyCount, "adjudication");
    targets.push({kind: "neutron", occupancyCount: fallbackTrigger.occupancyCount, obsId: fallbackObsId});
  }

  const neutronTrigger = await this.triggerAlarm("neutron", "adjudication");
  if (neutronTrigger === undefined) {
    throw new Error("live BULK_UI provenance neutron trigger returned no occupancy identity");
  }
  const neutronRow = await this.findAlarmRow(page, /Neutron/i, neutronTrigger);
  const neutronObsId = await this.resolveAlarmEventUuid(
    page,
    neutronRow,
    "neutron",
    neutronTrigger.occupancyCount,
    "adjudication",
  );
  if (!neutronObsId) {
    throw new Error(`live BULK_UI provenance neutron trigger (${neutronTrigger.occupancyCount}) failed UUID resolution`);
  }
  await this.captureAlarmMedia(page, neutronObsId, "neutron", neutronTrigger.occupancyCount, "adjudication");
  targets.push({kind: "neutron", occupancyCount: neutronTrigger.occupancyCount, obsId: neutronObsId});

  const first = targets[0]!;
  const second = targets[1]!;

  await this.check({
    scenario: "adjudication",
    category: "operator-assessment",
    action: "verify live BULK_UI provenance pipeline, Neutron guardrail block, rollup deltas, and OSCAR_ADJ_META sentinel non-leak",
    target: `${this.config.testLaneLabel}:${first.obsId}+${second.obsId}`,
    expected:
      "Bulk Adjudicate on /event-log blocks submit until Neutron confirmation is checked; Code 9 submission updates /operator-assessment BULK_UI (+>=2), totalBulkBatches (+>=1), totalNeutronBulkCount (+>=1), NEUTRON_BULK_CLEARANCE flag, observedDwellSamples (+>=2), and Event Details shows clean notes without OSCAR_ADJ_META:",
  }, async () => {
    if (preAssessment.status !== 200 || !beforeSnapshot.valid) {
      return {
        passed: false,
        observed: `pre-test /operator-assessment failed (HTTP ${preAssessment.status})`,
      };
    }

    const grid = createSettledDataGridHelper(page, "/event-log");
    try {
      await grid.runSettledGridAction(
        async () => {
          await this.goto(page, "/event-log");
          await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.eventTimeoutMs});
        },
        {description: "/event-log initial hydration settle", timeoutMs: 30_000},
      );
      await grid.runSettledGridAction(
        async () => {
          await this.applyLaneEventFilter(page);
        },
        {description: `/event-log filter to ${this.config.testLaneLabel} settle`},
      );

      const newestSortBtn = page.getByTestId("toolbar-sort-time-only").first();
      if (await newestSortBtn.isVisible().catch(() => false)) {
        if ((await newestSortBtn.getAttribute("aria-pressed")) !== "true") {
          await grid.runSettledGridAction(
            async () => {
              await newestSortBtn.click();
            },
            {expectedDisplayedRows: /^1[–-]/, description: "/event-log Newest first sort settle"},
          );
        }
      }

      const bothVisible = await poll(
        async () => {
          if ((await grid.countGridLoadingIndicators()) > 0 || grid.hasInFlightObsRequests()) return false;
          const v1 = await grid.locateTargetRow(first.obsId).isVisible().catch(() => false);
          const v2 = await grid.locateTargetRow(second.obsId).isVisible().catch(() => false);
          return v1 && v2;
        },
        Boolean,
        {
          timeoutMs: 30_000,
          intervalMs: 400,
          description: `exact /event-log rows (${first.obsId}, ${second.obsId}) visible for reserved lane`,
        },
      ).catch(() => false);

      if (!bothVisible) {
        const evidence = await this.screenshotOnFailure(page, "bulk-provenance-rows-missing");
        return {
          passed: false,
          observed: `fail-closed: exact reserved-lane rows (${first.obsId}, ${second.obsId}) were not visible on filtered /event-log`,
          evidence,
        };
      }

      // Select ONLY those exact 2 newly-generated reserved-lane observation rows with settled retry
      await grid.checkTargetRow(first.obsId);
      await grid.checkTargetRow(second.obsId);
    } finally {
      grid.dispose();
    }

    const bulkOpenBtn = page.getByRole("button", {name: "Adjudicate 2 selected", exact: true});
    await bulkOpenBtn.waitFor({timeout: 10_000});
    await bulkOpenBtn.click();

    const dialog = page.getByRole("dialog", {name: /Bulk adjudication/i});
    await dialog.waitFor({timeout: 10_000});

    await this.selectMui(dialog, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
    await dialog.getByTestId("bulk-adjudication-notes-input").fill(BULK_PROVENANCE_NOTE);

    // Explicitly verify the Neutron secondary-confirmation guardrail blocks submission BEFORE confirming
    const neutronAlertVisible = await dialog
      .getByTestId("bulk-neutron-warning-alert")
      .waitFor({state: "visible", timeout: 5_000})
      .then(() => true, () => false);
    const submitBtn = dialog.getByTestId("bulk-adjudication-submit-btn");
    const guardrailBlockedBeforeConfirm = neutronAlertVisible && (await submitBtn.isDisabled());

    // Keep dialog open briefly so dwellSec is cleanly recorded (>= 1s)
    await sleep(1_100);

    const neutronCheckbox = dialog.getByTestId("bulk-neutron-confirm-checkbox").locator('input[type="checkbox"]').first();
    await neutronCheckbox.check({timeout: 5_000});
    const neutronConfirmChecked = await neutronCheckbox.isChecked();

    await poll(
      async () => !(await submitBtn.isDisabled()),
      Boolean,
      {timeoutMs: 5_000, intervalMs: 100, description: "bulk submit button enabled after Neutron confirmation"},
    );

    await submitBtn.click();
    await dialog.getByText("2 succeeded; 0 failed.", {exact: true}).waitFor({timeout: 30_000});
    await dialog.getByRole("button", {name: "Close", exact: true}).click();
    await dialog.waitFor({state: "hidden", timeout: 10_000});

    // Poll /operator-assessment?windowDays=1&includeBatches=true (bounded <= 10s) for rollup write
    let latestAssessmentPayload: unknown = null;
    await poll(
      async () => {
        const latest = await fetchAssessment();
        if (latest.status !== 200) return false;
        latestAssessmentPayload = latest.json;
        const snap = extractBulkProvenanceSnapshot(latest.json, this.config.oscarUsername);
        return (
          snap.valid &&
          snap.bulkUiCount - beforeSnapshot.bulkUiCount >= 2 &&
          snap.totalBulkBatches - beforeSnapshot.totalBulkBatches >= 1 &&
          snap.totalNeutronBulkCount - beforeSnapshot.totalNeutronBulkCount >= 1 &&
          snap.observedDwellSamples - beforeSnapshot.observedDwellSamples >= 2
        );
      },
      Boolean,
      {
        timeoutMs: 10_000,
        intervalMs: 500,
        description: "live BULK_UI rollup persistence in /operator-assessment",
      },
    ).catch(() => false);

    // Sentinel Non-Leak Proof on /event-details for the neutron event
    await this.goto(page, `/event-details?eventId=${encodeURIComponent(second.obsId)}`);
    await page.getByRole("heading", {name: "Event Details"}).waitFor({timeout: this.config.uiTimeoutMs});
    await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: this.config.uiTimeoutMs});
    const eventDetailsVisibleText = await poll(
      () => page.locator("body").innerText(),
      (text) => text.includes(BULK_PROVENANCE_NOTE),
      {timeoutMs: 15_000, intervalMs: 400, description: "bulk provenance clean note rendered on Event Details"},
    ).catch(() => page.locator("body").innerText());

    const assessment = assessBulkProvenanceDelta({
      before: beforeSnapshot,
      afterPayload: latestAssessmentPayload,
      username: this.config.oscarUsername,
      expectedMinActions: 2,
      expectedMinNeutron: 1,
      guardrailBlockedBeforeConfirm,
      neutronConfirmChecked,
      eventDetailsVisibleText,
      expectedNote: BULK_PROVENANCE_NOTE,
    });

    const evidence = assessment.passed
      ? ""
      : await this.screenshotOnFailure(page, "live-bulk-provenance-failed");
    return {
      passed: assessment.passed,
      observed:
        `targets=${first.kind}:${first.obsId}+${second.kind}:${second.obsId}` +
        `${gammaFallbackUsed ? "(eml-gamma-fallback)" : ""}; ${assessment.summary}` +
        (assessment.failures.length > 0 ? `; failures=${assessment.failures.join(" | ")}` : ""),
      evidence,
    };
  });
}

async function verifyOfflineLaneAdjudicationAndConSysPoolIsolation(
  this: ScenarioRunnerHost,
  page: Page,
  readObservationAdjudicatedIds: (obsId: string) => Promise<{count: number; ids: string[]}>,
  initialAlarmObsId?: string,
): Promise<void> {
  await runOfflineLaneAdjudicationAndPoolIsolation({
    laneLabel: this.config.testLaneLabel,
    runId: this.reporter.runId,
    uiTimeoutMs: this.config.uiTimeoutMs,
    eventTimeoutMs: this.config.eventTimeoutMs,
    request: page.context().request,
    viewerUrl: (path) => this.viewerUrl(path),
    ...(this.config.laneConfigOracle?.lanes ? {laneConfigLanes: this.config.laneConfigOracle.lanes} : {}),
    initialDisposableObsIds: [initialAlarmObsId],
    getAdditionalDisposableObsIds: () => [...this.generatedAlarmMedia.keys()],
    resolvedAlarmEventIds: this.resolvedAlarmEventIds,
    openAdminPage: () => this.browser.oscarPage(),
    navigateAdminPage: async (adminPage) => {
      await this.goto(adminPage as Page, "/admin/?tab=modules");
    },
    getPreStopClientCount: async () =>
      Math.max(1, (await this.emulator.statusOrNull(this.config.testRpmId))?.connected_clients ?? 1),
    triggerDisposableNeutronAlarm: async (label, laneOccupancyStreamIds) => {
      const trigger = await this.triggerAlarm("neutron", "adjudication");
      if (trigger === undefined) {
        throw new Error(`${label} trigger returned no occupancy identity`);
      }
      let obsId = await resolveDisposableLaneObsId({
        request: page.context().request,
        viewerUrl: (path) => this.viewerUrl(path),
        laneOccupancyStreamIds,
        expectedOccupancyCount: trigger.occupancyCount,
        initiatedAtEpochMs: trigger.initiatedAtEpochMs,
        excludeObsIds: this.resolvedAlarmEventIds,
        timeoutMs: Math.min(this.config.eventTimeoutMs, 25_000),
      });
      if (obsId) {
        this.resolvedAlarmEventIds.add(obsId);
      } else {
        const row = await this.findAlarmRow(page, /Neutron/i, trigger);
        obsId = await this.resolveAlarmEventUuid(page, row, "neutron", trigger.occupancyCount, "adjudication") ?? null;
      }
      if (!obsId) {
        throw new Error(`${label} trigger (${trigger.occupancyCount}) failed UUID resolution`);
      }
      await this.captureAlarmMedia(page, obsId, "neutron", trigger.occupancyCount, "adjudication");
      return {occupancyCount: trigger.occupancyCount, obsId};
    },
    readObservationAdjudicatedIds,
    waitForLaneOnlineAfterRestart: async (preStopClients) => {
      const reconnected = await this.emulator.waitForConnected(this.config.testRpmId, 60_000, 1);
      if (preStopClients > 1 && reconnected.connected_clients < preStopClients) {
        await this.emulator.waitForConnected(this.config.testRpmId, 20_000, preStopClients).catch(() => undefined);
      }
      const healthText = await this.waitHealthRpmConnection(page, "online", 60_000);
      await poll(
        () => this.healthRow(page).innerText().catch(() => ""),
        (text) => healthRowHasRpmConnectionState(text, "online") && !/\bOffline\b/i.test(text),
        {timeoutMs: 20_000, intervalMs: 500, description: `${this.config.testLaneLabel} RPM + camera online after restart`},
      ).catch(() => undefined);
      return healthRowHasRpmConnectionState(healthText, "online");
    },
    check: (meta, fn) => this.check(meta, fn),
    skip: (meta, reason) => this.skip(meta, reason),
    recordFailureOutcome: (meta, observed) => {
      this.reporter.outcome(
        meta.scenario, meta.category, meta.action, meta.target, meta.expected, observed, "incorrect", 0,
      );
    },
    reportError: (scenario, source, error) => this.reporter.error(scenario, source, error),
  });
}



export async function extendedOccupancy(this: ScenarioRunnerHost): Promise<void> {
  if (!this.originalRpmConfig) throw new Error("Original RPM configuration is unavailable");
  const quiet = this.emulator.quietConfig(this.originalRpmConfig);
  const page = await this.browser.oscarPage();
  try {
    await this.emulator.replaceConfig(
      this.config.testRpmId,
      this.emulator.extendedOccupancyConfig(this.originalRpmConfig, this.config.extendedOccupancySeconds),
    );
    await this.emulator.waitForStatus(this.config.testRpmId, (status) => status.state === "OCCUPIED", "forced extended occupancy to start", 30_000);
    await this.goto(page, "/health");
    await this.check({
      scenario: "extended-occupancy", category: "fault-detection", action: "detect extended occupancy",
      target: this.config.testLaneLabel, expected: "Extended occupancy: Fault after more than one minute",
    }, async () => {
      const text = await this.waitHealthText(page, "Extended occupancy: Fault", (this.config.extendedOccupancySeconds + 35) * 1_000);
      return {passed: text.includes("Extended occupancy: Fault"), observed: "Extended occupancy: Fault visible"};
    });
    await this.check({
      scenario: "extended-occupancy", category: "dashboard-health", action: "show extended occupancy on dashboard",
      target: this.config.testLaneLabel, expected: "extended-occupancy compact indicator becomes Active after the configured one-minute threshold",
    }, async () => {
      const count = await this.waitDashboardFaultState(
        page,
        "extended-occupancy",
        "active",
        (this.config.extendedOccupancySeconds + 35) * 1_000,
      );
      const label = await this.dashboardFault(page, "extended-occupancy").getAttribute("aria-label") ?? "";
      const passed = count === 1 && label === "Extended occupancy: Fault";
      const evidence = passed ? "" : await this.screenshotOnFailure(page, "dashboard-extended-occupancy-active");
      return {passed, observed: `active indicators=${count}; aria-label=${label}`, evidence};
    });
  } finally {
    await this.emulator.replaceConfig(this.config.testRpmId, quiet).catch((error) => this.reporter.error("extended-occupancy", "restore-quiet-config", error));
  }
  await this.check({
    scenario: "extended-occupancy", category: "fault-resolution", action: "resolve extended occupancy",
    target: this.config.testLaneLabel, expected: "Extended occupancy returns to Clear after occupancy ends",
  }, async () => {
    const text = await this.waitHealthText(page, "Extended occupancy: Clear", 60_000);
    return {passed: text.includes("Extended occupancy: Clear"), observed: "Extended occupancy: Clear visible"};
  });
  await this.check({
    scenario: "extended-occupancy", category: "dashboard-health", action: "clear extended occupancy from dashboard",
    target: this.config.testLaneLabel, expected: "extended-occupancy compact indicator disappears after occupancy ends",
  }, async () => {
    const count = await this.waitDashboardFaultState(page, "extended-occupancy", "clear", 60_000);
    return {passed: count === 0, observed: `remaining indicators=${count}`};
  });
  await page.close();
}
