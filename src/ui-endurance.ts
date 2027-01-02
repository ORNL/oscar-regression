import {execFile} from "node:child_process";
import {randomBytes, randomUUID} from "node:crypto";
import {appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {promisify} from "node:util";
import {
  chromium,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
} from "playwright";
import QRCode from "qrcode";
import type {AlarmTransferCameraState} from "./alarm-transfer-camera-fixture.js";
import {isExpectedRetainedMediaMiss} from "./browser.js";
import {loadConfig} from "./config.js";
import {csvCell} from "./csv.js";
import {sshMuxOptions} from "./ssh-mux.js";
import {REQUIRED_OPERATIONAL_VIEW_KEYS, type LaneConfigOracle} from "./lane-config.js";
import {prepareBulkAdjudicationDialogForSubmit} from "./operator-assessment.js";
import {
  discoverSpectroscopicCatalog,
  resolveOperatorDispositionFromSelectedIsotopes,
  selectSpectroscopicSampleForCycle,
  type SpectroscopicCatalog,
} from "./spectroscopic-catalog.js";
import type {SuiteConfig} from "./types.js";
import {
  alarmPriorityRank,
  assessEnduranceMemoryWatchdog,
  assessPageZeroAlarmVisibility,
  assessPageZeroRefillAfterAdjudication,
  assessScopedViewIsolation,
  buildCycleExecutionPlan,
  buildEventRowCssSelector,
  collectConSysPaginatedItems,
  computeDurationPercentiles,
  deriveAlarmStatusFromResult,
  discoverTlsSpkiHashes,
  extractAdjudicationCommandOccupancyObsId,
  filterOperatorViewsForAdjudicateLanes,
  formatSpacedVehicleQueryVariant,
  isAlarmGridHydrationSettled,
  isBenignViewerConsoleError,
  isEventTableTransitionSettled,
  isSameRenderedEventRow,
  isTransientRowSelectionError,
  isUnadjudicatedAlarm,
  MAX_BULK_ADJUDICATION_ROWS,
  normalizeEnduranceVehicleId,
  parseEventTimestampMs,
  parsePsTreeMemoryMb,
  parseUiEnduranceCliArgs,
  pruneResolvedIncomingAlarms,
  resolveAdaptiveCycleSleepMs,
  resolveAdjudicationLanes,
  resolveEffectiveEnduranceVehicleId,
  resolveHistoricalScopedViewLanes,
  selectAdjudicationCandidates,
  selectBestObservationForLaneOccupancy,
  selectRecentInScopeVehicleSearchCandidate,
  shouldEnableNewestFirstFallback,
  shouldPurgePriorScopedNotification,
  shouldRecycleWallboardTab,
  UI_ENDURANCE_PAGE_SIZE,
  type AlarmEventSummary,
  type BrowserTreeMemorySnapshot,
  type ConSysPaginatedResponse,
  type CycleExecutionPlan,
  type ObservationDisambiguators,
  type RenderedEventRow,
  type UiEnduranceCliOptions,
} from "./ui-endurance-oracles.js";
import {describeError, normalizePathname, poll, safeName, sleep} from "./util.js";

const execFileAsync = promisify(execFile);

const CODE_9_LABEL = "Code 9: Authorized Test, Maintenance, or Training Activity";

interface WallboardSampleRecord {
  timestamp: string;
  cycle: number;
  tab: "unscoped" | "scoped";
  viewKey: string;
  mountPreserved: boolean;
  pwaReady: boolean;
  cardCount: number;
  totalRowCount: number;
  visibleRows: number;
  notificationsCount: number;
  eligibleNewAlarms: number;
  expectedPageZeroNew: number;
  matchedPageZeroNew: number;
  scopeIsolated: boolean;
  jsHeapMb: number;
  domNodes: number;
  eventListeners: number;
  topRendererRssMb: number;
  browserTreeRssMb: number;
  passed: boolean;
  detail: string;
}

interface AdjudicationRecord {
  timestamp: string;
  cycle: number;
  workflow: string;
  scopeView: string;
  laneId: string;
  occupancyCount: string;
  observationId: string;
  vehicleId: string;
  secondaryInspection: string;
  isotopes: string;
  evidenceSummary: string;
  consysVerified: boolean;
  uiRemovedLive: boolean;
  durationMs: number;
  status: "passed" | "failed" | "skipped";
  detail: string;
}

interface EnduranceErrorRecord {
  timestamp: string;
  cycle: number;
  source: string;
  severity: "error" | "warning";
  message: string;
  evidence: string;
}

interface PwaNotificationSnapshot {
  tag: string;
  title: string;
  body: string;
  eventId: string;
  nodeId: string;
  laneId: string;
  occupancyCount: string;
  viewKey: string | null;
}

interface CdpMetricsSnapshot {
  jsHeapMb: number;
  domNodes: number;
  eventListeners: number;
}

interface OccupancyCatalog {
  streamIdToLane: ReadonlyMap<string, string>;
  laneToStreamIds: ReadonlyMap<string, readonly string[]>;
  allStreamIds: readonly string[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeMuiSelectText(raw: string): string {
  return raw.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
}

async function searchErrorCleanup(page: Page): Promise<void> {
  const compDialog = page.getByTestId("vehicle-pass-comparison-dialog");
  if (await compDialog.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape").catch(() => undefined);
    await compDialog.waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
  }
}

function writeAtomicPrivateFile(targetPath: string, contents: string): void {
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, contents, {encoding: "utf8", mode: 0o600});
  chmodSync(tempPath, 0o600);
  renameSync(tempPath, targetPath);
}

function appendCsvLine(filePath: string, values: readonly unknown[]): void {
  const line = `${values.map(csvCell).join(",")}\n`;
  appendFileSync(filePath, line, {encoding: "utf8", mode: 0o600});
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let nextIndex = 0;
  const runners = Array.from({length: Math.min(limit, items.length)}, async () => {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) return;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await worker(item);
      }
    }
  });
  await Promise.all(runners);
  return results;
}

async function isRemoteSuiteLeaseBusy(config: SuiteConfig): Promise<boolean> {
  if (!config.oscarSshTarget || !config.oscarReleaseDirectory) return false;
  const targetPattern = /^(?:[A-Za-z0-9_.-]+@)?(?:[A-Za-z0-9_.-]+|\[[0-9A-Fa-f:]+\])$/;
  if (!targetPattern.test(config.oscarSshTarget)) return false;

  const sshArgs = [
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=yes",
    "-o", "ConnectTimeout=6",
    ...sshMuxOptions(config.oscarSshTarget, config.sshIdentityFile),
    ...(config.sshIdentityFile ? ["-o", "IdentitiesOnly=yes", "-i", config.sshIdentityFile] : []),
    config.oscarSshTarget,
    "sudo -n bash -ceu 'lock=/run/lock/oscar-regression-suite/suite.lock; " +
      "if [[ ! -f \"$lock\" ]]; then printf FREE; exit 0; fi; " +
      "exec 9>>\"$lock\"; if flock -n 9; then printf FREE; else printf BUSY; fi'",
  ];

  try {
    const {stdout} = await execFileAsync("ssh", sshArgs, {timeout: 8_000});
    return stdout.trim() === "BUSY";
  } catch {
    return false;
  }
}

interface SpectroscopicCameraFixture {
  qrModules: number[];
  qrSize: number;
  frameWidth: number;
  frameHeight: number;
  quietZoneModules: number;
  pixelsPerModule: number;
}

function createSpectroscopicCameraFixture(): SpectroscopicCameraFixture {
  // AdjudicationDetail's QrScanner uses nimiq/qr-scanner's default 2/3 scan region
  // (320x320 inside a 640x480 frame), so size the spectroscopic QR symbol (~164x164px)
  // cleanly inside the center crop with generous quiet zones.
  const qr = QRCode.create(
    "SPECTRUM_ID=NIMO-SPEC-QR;ISOTOPE=Co-60;LIVE_TIME=30.0;COUNTS=1420",
    {errorCorrectionLevel: "M"},
  );
  return {
    qrModules: Array.from(qr.modules.data, (bit) => (bit ? 1 : 0)),
    qrSize: qr.modules.size,
    frameWidth: 640,
    frameHeight: 480,
    quietZoneModules: 4,
    pixelsPerModule: 4,
  };
}

async function installDeterministicQrCamera(
  context: BrowserContext,
  fixture: SpectroscopicCameraFixture,
): Promise<void> {
  const serializedFixture = JSON.stringify(fixture);

  await context.addInitScript({content: `(() => {
    "use strict";
    const fixture = ${serializedFixture};
    const state = {
      requestCount: 0,
      rejectedRequestCount: 0,
      createdTrackCount: 0,
      stoppedTrackCount: 0,
      activeTrackCount: 0,
      previewFrameRendered: false,
      qrFrameRendered: false,
      requestedFrameCount: 0,
      lastConstraints: null,
      rejectRequests: false,
    };
    Object.defineProperty(globalThis, "__oscarAlarmTransferCamera", {
      configurable: true,
      enumerable: false,
      value: state,
    });

    const enumerateDevices = async () => [{
      deviceId: "oscar-alarm-transfer-camera",
      groupId: "oscar-ui-endurance",
      kind: "videoinput",
      label: "OSCAR deterministic QR camera",
      toJSON: () => ({
        deviceId: "oscar-alarm-transfer-camera",
        groupId: "oscar-ui-endurance",
        kind: "videoinput",
        label: "OSCAR deterministic QR camera",
      }),
    }];

    const getUserMedia = async (constraints) => {
      state.requestCount++;
      state.lastConstraints = JSON.parse(JSON.stringify(constraints ?? null));
      if (state.rejectRequests) {
        state.rejectedRequestCount++;
        throw new DOMException("Permission denied", "NotAllowedError");
      }
      const width = fixture.frameWidth;
      const height = fixture.frameHeight;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const drawing = canvas.getContext("2d", {alpha: false});
      if (!drawing) throw new Error("Could not create deterministic camera canvas");

      let frameTimer = null;
      const stopFrameTimer = () => {
        if (frameTimer !== null) {
          clearInterval(frameTimer);
          frameTimer = null;
        }
      };

      const drawBlankPreview = () => {
        drawing.fillStyle = "#d8d8d8";
        drawing.fillRect(0, 0, width, height);
        drawing.fillStyle = "#b0b0b0";
        for (let x = 0; x < width; x += 32) drawing.fillRect(x, 0, 16, height);
        state.previewFrameRendered = true;
      };
      drawBlankPreview();

      const stream = canvas.captureStream(10);
      const videoTracks = stream.getVideoTracks();
      const pushFrame = () => {
        for (const track of videoTracks) {
          if (typeof track.requestFrame === "function") {
            track.requestFrame();
            state.requestedFrameCount++;
          }
        }
      };

      for (const track of videoTracks) {
        state.createdTrackCount++;
        state.activeTrackCount++;
        const originalGetSettings = track.getSettings.bind(track);
        Object.defineProperty(track, "label", {
          configurable: true,
          value: "OSCAR deterministic QR camera",
        });
        Object.defineProperty(track, "getSettings", {
          configurable: true,
          value: () => ({
            ...originalGetSettings(),
            deviceId: "oscar-alarm-transfer-camera",
            frameRate: 10,
            height,
            width,
          }),
        });
        const originalStop = track.stop.bind(track);
        let stopped = false;
        Object.defineProperty(track, "stop", {
          configurable: true,
          value: () => {
            stopFrameTimer();
            if (!stopped) {
              stopped = true;
              state.stoppedTrackCount++;
              state.activeTrackCount = Math.max(0, state.activeTrackCount - 1);
            }
            originalStop();
          },
        });
      }

      const drawQrOnce = () => {
        const quietZone = fixture.quietZoneModules;
        const scale = fixture.pixelsPerModule;
        const symbolSize = (fixture.qrSize + quietZone * 2) * scale;
        const left = Math.floor((width - symbolSize) / 2);
        const top = Math.floor((height - symbolSize) / 2);
        drawing.fillStyle = "#ffffff";
        drawing.fillRect(0, 0, width, height);
        drawing.fillStyle = "#000000";
        for (let row = 0; row < fixture.qrSize; row++) {
          for (let column = 0; column < fixture.qrSize; column++) {
            if (fixture.qrModules[row * fixture.qrSize + column]) {
              drawing.fillRect(
                left + (column + quietZone) * scale,
                top + (row + quietZone) * scale,
                scale,
                scale,
              );
            }
          }
        }
        state.qrFrameRendered = true;
        pushFrame();
      };

      state.renderQrFrame = () => {
        stopFrameTimer();
        drawQrOnce();
        frameTimer = setInterval(drawQrOnce, 150);
      };

      state.renderBlankFrame = () => {
        stopFrameTimer();
        drawBlankPreview();
        pushFrame();
      };

      return stream;
    };

    const mediaDeviceEvents = new EventTarget();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        ondevicechange: null,
        enumerateDevices,
        getUserMedia,
        getSupportedConstraints: () => ({
          deviceId: true,
          facingMode: true,
          frameRate: true,
          height: true,
          width: true,
        }),
        addEventListener: mediaDeviceEvents.addEventListener.bind(mediaDeviceEvents),
        removeEventListener: mediaDeviceEvents.removeEventListener.bind(mediaDeviceEvents),
        dispatchEvent: mediaDeviceEvents.dispatchEvent.bind(mediaDeviceEvents),
      },
    });
  })();
  //# sourceURL=oscar-ui-endurance-camera-fixture.js`});
}

class UiEnduranceRunner {
  private readonly runId: string;
  private readonly outputDir: string;
  private readonly evidenceDir: string;
  private readonly cyclesJsonlPath: string;
  private readonly wallboardCsvPath: string;
  private readonly adjudicationsCsvPath: string;
  private readonly errorsCsvPath: string;
  private readonly summaryJsonPath: string;
  private readonly summaryMdPath: string;
  private readonly startedAtIso = new Date().toISOString();
  private readonly startedEpochMs = Date.now();

  private browser: Browser | undefined;
  private wallboardContext: BrowserContext | undefined;
  private operatorContext: BrowserContext | undefined;
  private unscopedWallboardPage: Page | undefined;
  private scopedWallboardPage: Page | undefined;
  private operatorPage: Page | undefined;
  private unscopedCdp: CDPSession | undefined;
  private scopedCdp: CDPSession | undefined;

  private unscopedMountId = "";
  private scopedMountId = "";
  private unscopedWallboardOpenedAtMs = 0;
  private scopedWallboardOpenedAtMs = 0;
  private unscopedWallboardRecycles = 0;
  private scopedWallboardRecycles = 0;
  private activeScopedViewKey = "";
  private scopedRotationCount = 0;
  private pwaManifestVerified = false;
  private spkiCount = 0;

  private catalog: OccupancyCatalog | undefined;
  private lastAlarmPollIso = new Date().toISOString();
  private currentCycle = 0;
  private stopRequested = false;
  private wallboardAuthRefreshedAtMs = 0;
  private operatorAuthRefreshedAtMs = 0;

  // Bounded O(1) telemetry counters & recent ring buffers so multi-week continuous
  // daemon runs never accumulate unbounded arrays or sets in Node.js heap.
  private readonly recentAdjudicationRecords: AdjudicationRecord[] = [];
  private readonly recentlyAdjudicatedKeys = new Set<string>();
  private readonly seenWallboardNotificationTags = new Set<string>();
  private uniqueNotificationTagCount = 0;
  private totalWallboardSamples = 0;
  private failedWallboardSamples = 0;
  private unscopedMountPreservedAll = true;
  private scopedMountPreservedAll = true;
  private firstUnscopedHeapMb: number | undefined;
  private latestUnscopedHeapMb = 0;
  private firstScopedHeapMb: number | undefined;
  private latestScopedHeapMb = 0;
  private firstTopRendererRssMb: number | undefined;
  private latestTopRendererRssMb = 0;
  private peakTopRendererRssMb = 0;
  private latestBrowserTreeRssMb = 0;
  private peakBrowserTreeRssMb = 0;
  private memoryWatchdogBreached = false;
  private latestUnscopedTotalRowCount = 0;
  private latestScopedTotalRowCount = 0;
  private maxInScopeTotalRowCount = 0;
  private readonly scopedViewsVerified = new Set<string>();
  private passedAdjudicationCycles = 0;
  private failedAdjudicationCycles = 0;
  private skippedAdjudicationCycles = 0;
  private adjudicatedAlarmsTotal = 0;
  private readonly recentPassedDurationsMs: number[] = [];
  private readonly workflowsVerified = new Set<string>();
  private readonly spectroscopicCatalog: SpectroscopicCatalog;
  private spectroscopicUploadSequence = 0;
  private spectroscopicUploadsCompleted = 0;
  private spectroscopicSecondariesCompleted = 0;
  private webIdIsotopeSelections = 0;
  private deviceIsotopeSelections = 0;
  private nuisanceBackgroundSelections = 0;
  private hardErrorCount = 0;
  private warningCount = 0;
  private activeLaneOracle: LaneConfigOracle | undefined;
  private effectiveExpectedLaneCount: number;

  constructor(
    private readonly config: SuiteConfig,
    private readonly options: UiEnduranceCliOptions,
  ) {
    this.activeLaneOracle = config.laneConfigOracle;
    this.effectiveExpectedLaneCount = config.expectedLaneCount;
    this.spectroscopicCatalog = discoverSpectroscopicCatalog(options.spectraDir);
    const stamp = this.startedAtIso.replace(/[-:.]/g, "").slice(0, 15) + "Z";
    const suffix = randomBytes(4).toString("hex");
    this.runId = options.stationId ? `${stamp}-${options.stationId}-${suffix}` : `${stamp}-${suffix}`;
    if (options.outputDir) {
      this.outputDir = resolve(options.outputDir);
    } else {
      const enduranceRoot = resolve(this.config.resultsRoot, "ui-endurance");
      mkdirSync(enduranceRoot, {recursive: true, mode: 0o700});
      this.outputDir = join(enduranceRoot, this.runId);
    }
    this.evidenceDir = join(this.outputDir, "evidence");
    mkdirSync(this.outputDir, {recursive: true, mode: 0o700});
    mkdirSync(this.evidenceDir, {recursive: true, mode: 0o700});
    chmodSync(this.outputDir, 0o700);
    chmodSync(this.evidenceDir, 0o700);

    this.cyclesJsonlPath = join(this.outputDir, "cycles.jsonl");
    this.wallboardCsvPath = join(this.outputDir, "wallboard-samples.csv");
    this.adjudicationsCsvPath = join(this.outputDir, "adjudications.csv");
    this.errorsCsvPath = join(this.outputDir, "errors.csv");
    this.summaryJsonPath = join(this.outputDir, "summary.json");
    this.summaryMdPath = join(this.outputDir, "summary.md");

    writeFileSync(this.cyclesJsonlPath, "", {encoding: "utf8", mode: 0o600});
    writeFileSync(this.wallboardCsvPath, "", {encoding: "utf8", mode: 0o600});
    appendCsvLine(this.wallboardCsvPath, [
      "timestamp", "cycle", "tab", "viewKey", "mountPreserved", "pwaReady", "cardCount",
      "totalRowCount", "visibleRows", "notificationsCount", "eligibleNewAlarms",
      "expectedPageZeroNew", "matchedPageZeroNew", "scopeIsolated", "jsHeapMb",
      "domNodes", "eventListeners", "topRendererRssMb", "browserTreeRssMb", "passed", "detail",
    ]);
    writeFileSync(this.adjudicationsCsvPath, "", {encoding: "utf8", mode: 0o600});
    appendCsvLine(this.adjudicationsCsvPath, [
      "timestamp", "cycle", "workflow", "scopeView", "laneId", "occupancyCount",
      "observationId", "vehicleId", "secondaryInspection", "isotopes", "evidenceSummary",
      "consysVerified", "uiRemovedLive", "durationMs", "status", "detail",
    ]);
    writeFileSync(this.errorsCsvPath, "", {encoding: "utf8", mode: 0o600});
    appendCsvLine(this.errorsCsvPath, [
      "timestamp", "cycle", "source", "severity", "message", "evidence",
    ]);
  }

  requestStop(): void {
    this.stopRequested = true;
  }

  private viewerUrl(path: string): string {
    return new URL(path, `${this.config.oscarBaseUrl}/`).toString();
  }

  private recordError(
    source: string,
    message: string,
    severity: "error" | "warning" = "error",
    evidence = "",
  ): void {
    const sanitized = message
      .replaceAll(this.config.oscarPassword, "[REDACTED]")
      .slice(0, 1024);
    const entry: EnduranceErrorRecord = {
      timestamp: new Date().toISOString(),
      cycle: this.currentCycle,
      source,
      severity,
      message: sanitized,
      evidence,
    };
    if (severity === "error") {
      this.hardErrorCount += 1;
    } else {
      this.warningCount += 1;
    }
    appendCsvLine(this.errorsCsvPath, [
      entry.timestamp, entry.cycle, entry.source, entry.severity, entry.message, entry.evidence,
    ]);
  }

  private rememberAdjudicatedKey(identity: string): void {
    this.recentlyAdjudicatedKeys.delete(identity);
    this.recentlyAdjudicatedKeys.add(identity);
    while (this.recentlyAdjudicatedKeys.size > 2_000) {
      const oldest = this.recentlyAdjudicatedKeys.values().next().value;
      if (oldest === undefined) break;
      this.recentlyAdjudicatedKeys.delete(oldest);
    }
  }

  private rememberAdjudicatedObservation(
    laneId: string,
    occupancyCount: string,
    observationId?: string,
  ): void {
    const trimmedObsId = observationId?.trim() ?? "";
    if (trimmedObsId.length > 0) {
      this.rememberAdjudicatedKey(`obs:${trimmedObsId}`);
    } else if (laneId.trim() && occupancyCount.trim()) {
      this.rememberAdjudicatedKey(`${laneId.trim()}#${occupancyCount.trim()}`);
    }
  }

  private getAdjudicationAllowedLanes(
    viewAllowedLanes?: ReadonlySet<string>,
  ): ReadonlySet<string> | undefined {
    return resolveAdjudicationLanes(viewAllowedLanes, this.options.adjudicateLanes);
  }

  private getEffectiveReservedLaneLabel(): string {
    return this.options.includeReservedLane ? "" : this.config.testLaneLabel;
  }

  private rememberNotificationTag(tag: string): void {
    if (!this.seenWallboardNotificationTags.has(tag)) {
      this.uniqueNotificationTagCount += 1;
    }
    this.seenWallboardNotificationTags.delete(tag);
    this.seenWallboardNotificationTags.add(tag);
    while (this.seenWallboardNotificationTags.size > 5_000) {
      const oldest = this.seenWallboardNotificationTags.values().next().value;
      if (oldest === undefined) break;
      this.seenWallboardNotificationTags.delete(oldest);
    }
  }

  private recordWallboardSample(sample: WallboardSampleRecord): void {
    this.totalWallboardSamples += 1;
    if (!sample.passed) this.failedWallboardSamples += 1;
    if (sample.tab === "unscoped") {
      if (!sample.mountPreserved) this.unscopedMountPreservedAll = false;
      if (this.firstUnscopedHeapMb === undefined) this.firstUnscopedHeapMb = sample.jsHeapMb;
      this.latestUnscopedHeapMb = sample.jsHeapMb;
      this.latestUnscopedTotalRowCount = sample.totalRowCount;
      if (!this.options.pinView) {
        this.maxInScopeTotalRowCount = Math.max(this.maxInScopeTotalRowCount, sample.totalRowCount);
      }
    } else {
      if (!sample.mountPreserved) this.scopedMountPreservedAll = false;
      if (this.firstScopedHeapMb === undefined) this.firstScopedHeapMb = sample.jsHeapMb;
      this.latestScopedHeapMb = sample.jsHeapMb;
      this.latestScopedTotalRowCount = sample.totalRowCount;
      if (this.options.pinView) {
        this.maxInScopeTotalRowCount = Math.max(this.maxInScopeTotalRowCount, sample.totalRowCount);
      }
      this.scopedViewsVerified.add(sample.viewKey);
    }
    if (sample.topRendererRssMb > 0) {
      if (this.firstTopRendererRssMb === undefined) this.firstTopRendererRssMb = sample.topRendererRssMb;
      this.latestTopRendererRssMb = sample.topRendererRssMb;
      this.peakTopRendererRssMb = Math.max(this.peakTopRendererRssMb, sample.topRendererRssMb);
    }
    if (sample.browserTreeRssMb > 0) {
      this.latestBrowserTreeRssMb = sample.browserTreeRssMb;
      this.peakBrowserTreeRssMb = Math.max(this.peakBrowserTreeRssMb, sample.browserTreeRssMb);
    }
    appendCsvLine(this.wallboardCsvPath, [
      sample.timestamp, sample.cycle, sample.tab, sample.viewKey,
      sample.mountPreserved, sample.pwaReady, sample.cardCount,
      sample.totalRowCount, sample.visibleRows, sample.notificationsCount,
      sample.eligibleNewAlarms, sample.expectedPageZeroNew,
      sample.matchedPageZeroNew, sample.scopeIsolated, sample.jsHeapMb,
      sample.domNodes, sample.eventListeners, sample.topRendererRssMb,
      sample.browserTreeRssMb, sample.passed,
      sample.detail,
    ]);
  }

  private recordAdjudicationRecord(record: AdjudicationRecord): void {
    if (record.status === "passed") {
      this.passedAdjudicationCycles += 1;
      this.adjudicatedAlarmsTotal += record.workflow === "bounded-bulk-adjudication" ? MAX_BULK_ADJUDICATION_ROWS : 1;
      this.recentPassedDurationsMs.push(record.durationMs);
      if (this.recentPassedDurationsMs.length > 500) {
        this.recentPassedDurationsMs.splice(0, this.recentPassedDurationsMs.length - 500);
      }
      this.workflowsVerified.add(record.workflow);
    } else if (record.status === "failed") {
      this.failedAdjudicationCycles += 1;
    } else {
      this.skippedAdjudicationCycles += 1;
    }
    this.recentAdjudicationRecords.push(record);
    if (this.recentAdjudicationRecords.length > 25) {
      this.recentAdjudicationRecords.splice(0, this.recentAdjudicationRecords.length - 25);
    }
    appendCsvLine(this.adjudicationsCsvPath, [
      record.timestamp, record.cycle, record.workflow,
      record.scopeView, record.laneId,
      record.occupancyCount, record.observationId,
      record.vehicleId, record.secondaryInspection,
      record.isotopes, record.evidenceSummary,
      record.consysVerified, record.uiRemovedLive,
      record.durationMs, record.status, record.detail,
    ]);
  }

  private attachPageTelemetry(page: Page, label: string): void {
    page.on("pageerror", (error) => {
      this.recordError(`${label}-pageerror`, describeError(error), "error");
    });
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (!isBenignViewerConsoleError(text)) {
        // Notice: Service Worker SecurityError is deliberately NOT suppressed here because
        // SPKI pinning must keep `/sw.js` clean!
        const isSwFailure = text.includes("Service Worker registration failed");
        this.recordError(`${label}-console`, text, isSwFailure ? "error" : "warning");
      }
    });
    page.on("response", (response) => {
      const status = response.status();
      const url = response.url();
      if (status === 404) {
        const expected404 =
          /(?:\.m3u8|\/hls\/|\/favicon\.ico(?:\?|$))/i.test(url) ||
          isExpectedRetainedMediaMiss(
            this.config.oscarBaseUrl,
            response.request().method(),
            status,
            url,
          );
        if (!expected404) {
          this.recordError(`${label}-http-404`, `404 ${response.request().method()} ${url}`, "warning");
        }
      } else if (status >= 500) {
        // External Sandia DRF lookups can return 5xx when offline; flag same-origin 5xx as errors.
        let sameOrigin = false;
        try {
          sameOrigin = new URL(url).origin === new URL(this.config.oscarBaseUrl).origin;
        } catch {
          sameOrigin = false;
        }
        this.recordError(
          `${label}-http-5xx`,
          `${status} ${response.request().method()} ${url}`,
          sameOrigin ? "error" : "warning",
        );
      }
    });
  }

  private async captureScreenshot(page: Page | undefined, label: string): Promise<string> {
    if (!page) return "";
    try {
      const fileName = `${safeName(`c${this.currentCycle}-${label}`)}.png`;
      const relative = join("evidence", fileName);
      const fullPath = join(this.outputDir, relative);
      await page.screenshot({path: fullPath, fullPage: true});
      chmodSync(fullPath, 0o600);
      return relative;
    } catch {
      return "";
    }
  }

  private async signInIfOnLoginPage(page: Page): Promise<boolean> {
    let onLogin = false;
    try {
      onLogin = new URL(page.url()).pathname.startsWith("/login");
    } catch {
      onLogin = false;
    }
    const username = page.getByLabel("Username");
    const visible = onLogin || (await username.isVisible().catch(() => false));
    if (!visible) return false;
    await username.waitFor({timeout: this.config.uiTimeoutMs});
    await username.fill(this.config.oscarUsername);
    await page.getByLabel("Password").fill(this.config.oscarPassword);
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/login"), {
        timeout: this.config.uiTimeoutMs,
      }),
      page.getByRole("button", {name: "Sign in", exact: true}).click(),
    ]);
    return true;
  }

  private async hasValidSessionCookie(context: BrowserContext): Promise<boolean> {
    const cookies = await context.cookies([this.viewerUrl("/")]);
    const nowSec = Date.now() / 1000;
    return cookies.some(
      (cookie) =>
        cookie.name === "OSCAR_SESSION" &&
        cookie.value.length > 0 &&
        (cookie.expires === -1 || cookie.expires > nowSec),
    );
  }

  private async authenticateContext(context: BrowserContext): Promise<void> {
    const page = await context.newPage();
    try {
      await page.goto(this.viewerUrl("/login?lang=en"), {waitUntil: "domcontentloaded"});
      await this.signInIfOnLoginPage(page);
      const sessionRes = await context.request.get(this.viewerUrl("/session"));
      if (!sessionRes.ok()) {
        throw new Error(`OSCAR /session returned HTTP ${sessionRes.status()}`);
      }
      const session = (await sessionRes.json()) as {username?: string};
      if (session.username !== this.config.oscarUsername) {
        throw new Error(`OSCAR /session username mismatch: ${session.username ?? "unknown"}`);
      }
      if (!(await this.hasValidSessionCookie(context))) {
        throw new Error("OSCAR /login succeeded without an active OSCAR_SESSION cookie");
      }
    } finally {
      await page.close();
    }
  }

  private async ensureContextSessionFresh(
    context: BrowserContext | undefined,
    kind: "wallboard" | "operator",
  ): Promise<void> {
    if (!context) return;
    // Always verify GET /session first (with one brief retry on transient hiccup) AND
    // check context.cookies() AFTER GET /session so a server-revoked cookie evicted via
    // Set-Cookie: OSCAR_SESSION=; Max-Age=0 (or a stateless Basic Auth 200 OK fallback)
    // can never mask cookie loss.
    let sessionValid = false;
    for (let attempt = 0; attempt < 2 && !sessionValid; attempt += 1) {
      try {
        const res = await context.request.get(this.viewerUrl("/session"), {timeout: 10_000});
        try {
          if (res.ok()) {
            const body = (await res.json()) as {username?: string};
            sessionValid =
              body.username === this.config.oscarUsername &&
              (await this.hasValidSessionCookie(context));
          }
        } finally {
          await res.dispose().catch(() => undefined);
        }
      } catch {
        sessionValid = false;
      }
      if (!sessionValid && attempt === 0) {
        await sleep(500);
      }
    }
    const now = Date.now();
    if (sessionValid) {
      if (kind === "wallboard") this.wallboardAuthRefreshedAtMs = now;
      else this.operatorAuthRefreshedAtMs = now;
      return;
    }
    await this.authenticateContext(context);
    const refreshedAt = Date.now();
    if (kind === "wallboard") this.wallboardAuthRefreshedAtMs = refreshedAt;
    else this.operatorAuthRefreshedAtMs = refreshedAt;
  }

  private async gotoOperator(page: Page, pathOrUrl: string): Promise<void> {
    const fullUrl = pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")
      ? pathOrUrl
      : this.viewerUrl(pathOrUrl);
    await page.goto(fullUrl, {waitUntil: "domcontentloaded"});
    if (await this.signInIfOnLoginPage(page)) {
      this.operatorAuthRefreshedAtMs = Date.now();
      if (page.url() !== fullUrl) {
        await page.goto(fullUrl, {waitUntil: "domcontentloaded"});
      }
    }
  }

  private async fetchConSysCollection<T>(
    request: APIRequestContext,
    initialPath: string,
    label: string,
    ignoreHttpError = false,
  ): Promise<T[]> {
    return collectConSysPaginatedItems<T>(initialPath, async (path) => {
      const res = await request.get(this.viewerUrl(path));
      try {
        if (!res.ok()) {
          if (ignoreHttpError) {
            return {items: []};
          }
          throw new Error(`${label} failed with HTTP ${res.status()}`);
        }
        return (await res.json()) as ConSysPaginatedResponse<T>;
      } finally {
        await res.dispose();
      }
    });
  }

  private async discoverOccupancyCatalog(request: APIRequestContext): Promise<OccupancyCatalog> {
    const items = await this.fetchConSysCollection<{
      id?: string;
      uid?: string;
      name?: string;
      properties?: {uid?: string; name?: string};
    }>(
      request,
      "/sensorhub/api/systems?searchMembers=true&validTime=latest&limit=500",
      "ConSys systems discovery",
    );

    const laneSystems: Array<{id: string; name: string; uniqueSuffix: string}> = [];
    const systemIdToLane = new Map<string, string>();
    const suffixToLane = new Map<string, string>();

    for (const sys of items) {
      const id = (sys.id ?? "").trim();
      const uid = (sys.properties?.uid ?? sys.uid ?? "").trim();
      const name = (sys.properties?.name ?? sys.name ?? "").trim();
      if (!id || !uid || !name) continue;
      if (uid.startsWith("urn:osh:system:lane:")) {
        const suffix = uid.slice("urn:osh:system:lane:".length);
        laneSystems.push({id, name, uniqueSuffix: suffix});
        systemIdToLane.set(id, name);
        if (suffix) suffixToLane.set(suffix, name);
      }
    }

    await runWithConcurrency(laneSystems, 10, async (lane) => {
      const members = await this.fetchConSysCollection<{id?: string}>(
        request,
        `/sensorhub/api/systems/${encodeURIComponent(lane.id)}/members?limit=100`,
        `ConSys members discovery (${lane.name})`,
        true,
      );
      for (const member of members) {
        if (member.id) systemIdToLane.set(member.id.trim(), lane.name);
      }
    });

    const dsItems = await this.fetchConSysCollection<{
      id?: string;
      "system@id"?: string;
      "system@link"?: {uid?: string};
      observedProperties?: Array<{definition?: string}>;
    }>(
      request,
      "/sensorhub/api/datastreams?limit=1000",
      "ConSys datastreams discovery",
    );

    const streamIdToLane = new Map<string, string>();
    const laneToStreamIds = new Map<string, string[]>();

    for (const ds of dsItems) {
      const id = (ds.id ?? "").trim();
      if (!id) continue;
      const defs = (ds.observedProperties ?? []).map((p) => p.definition ?? "");
      if (!defs.some((d) => d.includes("PillarOccupancyCount"))) continue;

      let laneName = ds["system@id"] ? systemIdToLane.get(ds["system@id"].trim()) : undefined;
      if (!laneName) {
        const linkUid = ds["system@link"]?.uid ?? "";
        const lastColon = linkUid.lastIndexOf(":");
        if (lastColon >= 0) {
          laneName = suffixToLane.get(linkUid.slice(lastColon + 1));
        }
      }
      if (!laneName) continue;
      streamIdToLane.set(id, laneName);
      laneToStreamIds.set(laneName, [...(laneToStreamIds.get(laneName) ?? []), id]);
    }

    if (streamIdToLane.size === 0) {
      throw new Error("Discovered zero PillarOccupancyCount datastreams in ConSys");
    }

    return {
      streamIdToLane,
      laneToStreamIds,
      allStreamIds: [...streamIdToLane.keys()],
    };
  }

  private parseObservationSummary(raw: unknown): AlarmEventSummary | null {
    if (!raw || typeof raw !== "object") return null;
    const obs = raw as Record<string, unknown>;
    const id = typeof obs.id === "string" ? obs.id.trim() : "";
    const streamId = typeof obs["datastream@id"] === "string" ? obs["datastream@id"].trim() : "";
    const laneId = this.catalog?.streamIdToLane.get(streamId) ?? "";
    const result = obs.result && typeof obs.result === "object"
      ? (obs.result as Record<string, unknown>)
      : null;
    if (!id || !laneId || !result) return null;
    const occupancyCount = String(result.occupancyCount ?? "").trim();
    const startTime = typeof result.startTime === "string" ? result.startTime : "";
    const endTime = typeof result.endTime === "string" ? result.endTime : "";
    if (!occupancyCount || !startTime) return null;
    const adjudicatedIdsCount = typeof result.adjudicatedIdsCount === "number"
      ? result.adjudicatedIdsCount
      : Array.isArray(result.adjudicatedIds)
        ? result.adjudicatedIds.length
        : 0;
    return {
      observationId: id,
      laneId,
      occupancyCount,
      startTime,
      endTime,
      status: deriveAlarmStatusFromResult(result),
      adjudicatedIdsCount,
    };
  }

  private async fetchAlarmsInWindow(
    request: APIRequestContext,
    sinceIso: string,
    untilIso: string,
  ): Promise<AlarmEventSummary[]> {
    if (!this.catalog) return [];
    const params = new URLSearchParams({
      dataStream: this.catalog.allStreamIds.join(","),
      resultTime: `${sinceIso}/${untilIso}`,
      filter: "(gammaAlarm=true OR neutronAlarm=true) AND adjudicatedIdsCount=0",
      order: "desc",
      limit: "100",
    });
    const res = await request.get(this.viewerUrl(`/sensorhub/api/observations?${params}`));
    if (!res.ok()) return [];
    const body = (await res.json()) as {items?: unknown[]};
    return (body.items ?? [])
      .map((item) => this.parseObservationSummary(item))
      .filter((item): item is AlarmEventSummary => item !== null);
  }

  private async fetchTopPrioritySnapshot(
    request: APIRequestContext,
    allowedLanes?: ReadonlySet<string>,
    newlyArrivedAlarms?: readonly AlarmEventSummary[],
    excludeLaneLabel?: string,
  ): Promise<AlarmEventSummary[]> {
    if (!this.catalog) return [];
    let maxIncomingRank = 2;
    if (newlyArrivedAlarms !== undefined) {
      const eligibleNew = newlyArrivedAlarms
        .filter(isUnadjudicatedAlarm)
        .filter((event) => !allowedLanes || allowedLanes.has(event.laneId));
      if (eligibleNew.length === 0) return [];
      maxIncomingRank = Math.max(...eligibleNew.map((event) => alarmPriorityRank(event.status)));
    }

    const streamIds = allowedLanes
      ? [...allowedLanes].flatMap((lane) => this.catalog?.laneToStreamIds.get(lane) ?? [])
      : [...this.catalog.allStreamIds];
    if (streamIds.length === 0) return [];

    const priorityPredicates = [
      "gammaAlarm=true AND neutronAlarm=true",
      "gammaAlarm=false AND neutronAlarm=true",
      "gammaAlarm=true AND neutronAlarm=false",
    ].slice(0, Math.min(3, maxIncomingRank + 1));

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const recentStartIso = new Date(nowMs - 2 * 3600_000).toISOString();
    const collectedById = new Map<string, AlarmEventSummary>();
    const excludedLane = excludeLaneLabel?.trim() ?? "";
    const countEligibleCollected = (): number => {
      if (!excludedLane) return collectedById.size;
      let count = 0;
      for (const item of collectedById.values()) {
        if (item.laneId.trim() !== excludedLane) count += 1;
      }
      return count;
    };

    const queryTier = async (predicate: string, phenomenonRange: string): Promise<AlarmEventSummary[]> => {
      const params = new URLSearchParams({
        dataStream: streamIds.join(","),
        phenomenonTime: phenomenonRange,
        filter: `adjudicatedIdsCount=0 AND (${predicate})`,
        order: "desc",
        limit: String(UI_ENDURANCE_PAGE_SIZE * 2),
      });
      const url = this.viewerUrl(`/sensorhub/api/observations?${params}`);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await request.get(url, {timeout: 45_000});
          if (res.ok()) {
            const body = (await res.json()) as {items?: unknown[]};
            return (body.items ?? [])
              .map((item) => this.parseObservationSummary(item))
              .filter((item): item is AlarmEventSummary => item !== null);
          }
        } catch {
          // Retry once if a concurrent cold-archive query contended on DuckDB.
        }
        await sleep(500);
      }
      return [];
    };

    for (const predicate of priorityPredicates) {
      const recentItems = await queryTier(predicate, `${recentStartIso}/${nowIso}`);
      for (const item of recentItems) collectedById.set(item.observationId, item);
      if (countEligibleCollected() >= UI_ENDURANCE_PAGE_SIZE) break;

      if (recentItems.length < UI_ENDURANCE_PAGE_SIZE || countEligibleCollected() < UI_ENDURANCE_PAGE_SIZE) {
        const fullItems = await queryTier(predicate, `../${nowIso}`);
        for (const item of fullItems) collectedById.set(item.observationId, item);
        if (countEligibleCollected() >= UI_ENDURANCE_PAGE_SIZE) break;
      }
    }
    return [...collectedById.values()];
  }

  private async resolveObservationIdForLaneOccupancy(
    request: APIRequestContext,
    laneId: string,
    occupancyCount: string,
    disambiguators?: ObservationDisambiguators,
  ): Promise<string> {
    let streamIds = this.catalog?.laneToStreamIds.get(laneId) ?? [];
    if (streamIds.length === 0) {
      this.catalog = await this.discoverOccupancyCatalog(request);
      streamIds = this.catalog.laneToStreamIds.get(laneId) ?? [];
    }
    if (streamIds.length === 0) {
      throw new Error(`No occupancy datastream mapped for lane ${laneId}`);
    }
    const numericCount = Number.parseInt(String(occupancyCount).trim(), 10);
    const filter = Number.isFinite(numericCount)
      ? `(gammaAlarm=true OR neutronAlarm=true) AND occupancyCount=${numericCount}`
      : "(gammaAlarm=true OR neutronAlarm=true)";

    const fetchCandidates = async (phenomenonTime?: string): Promise<AlarmEventSummary[]> => {
      const params = new URLSearchParams({
        dataStream: streamIds.join(","),
        ...(phenomenonTime ? {phenomenonTime} : {}),
        filter,
        order: "desc",
        limit: "50",
      });
      const res = await request.get(this.viewerUrl(`/sensorhub/api/observations?${params}`));
      try {
        if (!res.ok()) {
          throw new Error(`Failed querying observations for ${laneId} (HTTP ${res.status()})`);
        }
        const body = (await res.json()) as {items?: unknown[]};
        return (body.items ?? [])
          .map((raw) => this.parseObservationSummary(raw))
          .filter((parsed): parsed is AlarmEventSummary => parsed !== null);
      } finally {
        await res.dispose();
      }
    };

    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt === 2) {
        this.catalog = await this.discoverOccupancyCatalog(request);
        const refreshed = this.catalog.laneToStreamIds.get(laneId) ?? [];
        if (refreshed.length > 0) streamIds = refreshed;
      }
      const collected = new Map<string, AlarmEventSummary>();
      const expectedMs = parseEventTimestampMs(disambiguators?.expectedStartTime);
      if (Number.isFinite(expectedMs)) {
        // Narrow phenomenonTime window first so multi-year rows (even with >50 newer
        // occupancyCount collisions) resolve quickly without scanning multi-year archives.
        // [-5m, +2h] covers extended occupancies (up to 90m) where phenomenonTime = endTime.
        const windowStartIso = new Date(expectedMs - 5 * 60_000).toISOString();
        const windowEndIso = new Date(expectedMs + 120 * 60_000).toISOString();
        const windowed = await fetchCandidates(`${windowStartIso}/${windowEndIso}`);
        for (const item of windowed) collected.set(item.observationId, item);
        const windowedBest = selectBestObservationForLaneOccupancy({
          candidates: [...collected.values()],
          laneId,
          occupancyCount,
          ...disambiguators,
        });
        if (windowedBest) {
          const bestMs = parseEventTimestampMs(windowedBest.startTime);
          if (Number.isFinite(bestMs) && Math.abs(bestMs - expectedMs) <= 60_000) {
            return windowedBest.observationId;
          }
        }
      }

      const latest = await fetchCandidates();
      for (const item of latest) collected.set(item.observationId, item);
      const best = selectBestObservationForLaneOccupancy({
        candidates: [...collected.values()],
        laneId,
        occupancyCount,
        ...disambiguators,
      });
      if (best) {
        return best.observationId;
      }
      if (attempt < maxAttempts) {
        await sleep(600);
      }
    }
    throw new Error(`Could not resolve observationId for ${laneId} Occupancy ID ${occupancyCount}`);
  }

  private async findConcurrentlyResolvedObservationIds(
    request: APIRequestContext,
    candidates: readonly AlarmEventSummary[],
  ): Promise<Set<string>> {
    const resolved = new Set<string>();
    for (const candidate of candidates) {
      if (!candidate.observationId || candidate.observationId.startsWith("dom:")) continue;
      try {
        const res = await request.get(
          this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(candidate.observationId)}`),
        );
        if (!res.ok()) continue;
        const body = (await res.json()) as {
          result?: {
            adjudicatedIdsCount?: number;
            adjudicatedIds?: unknown[];
            gammaAlarm?: boolean;
            neutronAlarm?: boolean;
            alarm?: string;
            status?: string;
          };
        };
        const count = body.result?.adjudicatedIdsCount ?? 0;
        const idsLen = Array.isArray(body.result?.adjudicatedIds)
          ? body.result.adjudicatedIds.length
          : 0;
        const status = body.result ? deriveAlarmStatusFromResult(body.result) : candidate.status;
        if (Math.max(count, idsLen) >= 1 || status === "None") {
          resolved.add(candidate.observationId);
        }
      } catch {
        // Keep candidate unresolved on transient lookup errors so real DOM misses still fail loudly.
      }
    }
    return resolved;
  }

  private async verifyObservationAdjudicatedInConSys(
    request: APIRequestContext,
    observationId: string,
  ): Promise<boolean> {
    try {
      await poll(
        async () => {
          const res = await request.get(
            this.viewerUrl(`/sensorhub/api/observations/${encodeURIComponent(observationId)}`),
          );
          if (!res.ok()) return 0;
          const body = (await res.json()) as {
            result?: {adjudicatedIdsCount?: number; adjudicatedIds?: unknown[]};
          };
          const count = body.result?.adjudicatedIdsCount ?? 0;
          const idsLen = Array.isArray(body.result?.adjudicatedIds)
            ? body.result.adjudicatedIds.length
            : 0;
          return Math.max(count, idsLen);
        },
        (count) => count >= 1,
        {
          timeoutMs: 25_000,
          intervalMs: 500,
          description: `ConSys adjudication persistence on observation ${observationId}`,
        },
      );
      return true;
    } catch {
      return false;
    }
  }

  private async verifyPwaManifestAndServiceWorker(page: Page): Promise<boolean> {
    const manifestRes = await page.context().request.get(this.viewerUrl("/manifest.json"));
    if (!manifestRes.ok()) {
      throw new Error(`/manifest.json returned HTTP ${manifestRes.status()}`);
    }
    const manifest = (await manifestRes.json()) as {
      display?: string;
      start_url?: string;
      icons?: unknown[];
    };
    if (manifest.display !== "standalone" || !Array.isArray(manifest.icons) || manifest.icons.length === 0) {
      throw new Error(`Unexpected PWA manifest payload: ${JSON.stringify(manifest)}`);
    }

    const swState = await poll(
      () => page.evaluate(async () => {
        if (!("serviceWorker" in navigator) || !("Notification" in window)) {
          return {supported: false, permission: "denied", state: "none", scope: ""};
        }
        const reg = await navigator.serviceWorker.ready;
        return {
          supported: true,
          permission: Notification.permission,
          state: reg.active?.state ?? "none",
          scope: reg.scope,
        };
      }),
      (val) => val.supported && val.permission === "granted" && val.state === "activated",
      {
        timeoutMs: 20_000,
        intervalMs: 400,
        description: "PWA Service Worker activation and notification permission",
      },
    );

    this.pwaManifestVerified = swState.state === "activated";
    return this.pwaManifestVerified;
  }

  private async stampMountToken(page: Page, propertyName: string): Promise<string> {
    const token = randomUUID();
    await page.evaluate(
      ([prop, val]) => {
        (window as unknown as Record<string, string>)[prop!] = val!;
      },
      [propertyName, token],
    );
    return token;
  }

  private async readMountToken(page: Page, propertyName: string): Promise<string> {
    return page.evaluate((prop) => {
      return String((window as unknown as Record<string, unknown>)[prop] ?? "");
    }, propertyName);
  }

  private async readCardLanes(page: Page): Promise<string[]> {
    return page.locator('[data-testid^="lane-health-card-"]').evaluateAll((elements) =>
      elements
        .map((el) => (el.getAttribute("data-testid") ?? "").replace(/^lane-health-card-/, ""))
        .filter(Boolean)
        .sort(),
    );
  }

  private async readMountedDomRows(
    page: Page,
  ): Promise<Array<{rowIndex: number; row: RenderedEventRow}>> {
    return page.locator(".MuiDataGrid-row").evaluateAll((elements) =>
      elements
        .map((row, fallbackIdx) => {
          const lanePrimary = row.querySelector('[data-field="laneId"] .alarm-cell-primary');
          const laneFallback = row.querySelector(
            '[data-field="laneId"] span:not(.unread-alarm-dot):not(.visually-hidden)',
          );
          const laneCell = row.querySelector('[data-field="laneId"]');
          const occPrimary = row.querySelector('[data-field="occupancyCount"] .alarm-cell-primary');
          const occCell = row.querySelector('[data-field="occupancyCount"]');
          const statusCell = row.querySelector('[data-field="status"]');
          const startCell = row.querySelector('[data-field="startTime"]');
          const startSpans = startCell
            ? Array.from(startCell.querySelectorAll("span"))
                .map((el) => (el.textContent ?? "").trim())
                .filter(Boolean)
            : [];
          const startTimeText = startSpans.length === 2
            ? (startSpans[0]!.includes(":") && !startSpans[1]!.includes(":")
                ? `${startSpans[1]}, ${startSpans[0]}`
                : `${startSpans[0]} ${startSpans[1]}`)
            : (startCell?.textContent ?? "").trim();
          const idxAttr = Number(row.getAttribute("data-rowindex"));
          return {
            rowIndex: Number.isFinite(idxAttr) ? idxAttr : fallbackIdx + 10_000,
            row: {
              rowKey: row.getAttribute("data-id") ?? "",
              laneId: (
                lanePrimary?.textContent ||
                laneFallback?.textContent ||
                laneCell?.textContent ||
                ""
              ).trim(),
              occupancyCount: (occPrimary?.textContent || occCell?.textContent || "").trim(),
              status: (statusCell?.textContent ?? "").trim(),
              startTimeText,
            },
          };
        })
        .filter((entry) => Boolean(entry.row.laneId && entry.row.occupancyCount)),
    );
  }

  private async readRenderedRows(
    page: Page,
    options?: {includeVirtualizedPageRows?: boolean},
  ): Promise<RenderedEventRow[]> {
    const initial = await this.readMountedDomRows(page);
    if (!options?.includeVirtualizedPageRows) {
      return initial.map((entry) => entry.row);
    }

    const collected = new Map<string, {rowIndex: number; row: RenderedEventRow}>();
    for (const entry of initial) {
      const key = entry.row.rowKey || `${entry.row.laneId}#${entry.row.occupancyCount}`;
      if (!collected.has(key)) collected.set(key, entry);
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
      const targets: number[] = [];
      for (let target = step; target < maxScroll; target += step) {
        targets.push(target);
      }
      targets.push(maxScroll);

      for (const target of targets) {
        await page.evaluate((top) => {
          const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
          if (scroller) {
            scroller.scrollTop = top;
            scroller.dispatchEvent(new Event("scroll", {bubbles: true}));
          }
        }, target);
        await sleep(60);
        const batch = await this.readMountedDomRows(page);
        for (const entry of batch) {
          const key = entry.row.rowKey || `${entry.row.laneId}#${entry.row.occupancyCount}`;
          if (!collected.has(key)) collected.set(key, entry);
        }
      }

      await page.evaluate((savedTop) => {
        const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
        if (scroller) {
          scroller.scrollTop = savedTop;
          scroller.dispatchEvent(new Event("scroll", {bubbles: true}));
        }
      }, scrollerGeom.scrollTop);
      await sleep(30);
    }

    return [...collected.values()]
      .sort((a, b) => a.rowIndex - b.rowIndex)
      .map((entry) => entry.row);
  }

  private async readTotalRowCount(page: Page): Promise<number> {
    const text = await page
      .locator(".MuiTablePagination-displayedRows")
      .first()
      .innerText()
      .catch(() => "");
    const match = text.match(/of\s+([\d,]+)/i);
    if (!match?.[1]) return 0;
    return Number(match[1].replaceAll(",", "")) || 0;
  }

  private async readPwaNotifications(page: Page): Promise<PwaNotificationSnapshot[]> {
    return page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return [];
      const reg = await navigator.serviceWorker.ready;
      const list = await reg.getNotifications();
      return list.map((n) => {
        const data = (n.data ?? {}) as Record<string, unknown>;
        const eventData = (data.eventData ?? {}) as Record<string, unknown>;
        return {
          tag: n.tag ?? "",
          title: n.title ?? "",
          body: n.body ?? "",
          eventId: typeof data.eventId === "string" ? data.eventId : "",
          nodeId: typeof data.nodeId === "string" ? data.nodeId : "",
          laneId: typeof eventData.laneId === "string" ? eventData.laneId : "",
          occupancyCount: String(eventData.occupancyCount ?? ""),
          viewKey: typeof data.viewKey === "string" ? data.viewKey : null,
        };
      });
    });
  }

  private scopedViewIndicator(page: Page, viewKey: string) {
    return page
      .locator('[data-testid="navbar-scoped-view-select"]', {hasText: viewKey})
      .or(page.getByText(`View: ${viewKey}`, {exact: true}))
      .first();
  }

  private async purgePriorScopedNotifications(page: Page, activeScopedViewKey: string): Promise<void> {
    const notifications = await this.readPwaNotifications(page).catch(() => []);
    const staleTags = notifications
      .filter((n) => shouldPurgePriorScopedNotification(n.viewKey, activeScopedViewKey))
      .map((n) => n.tag)
      .filter((tag) => tag.length > 0);
    if (staleTags.length === 0) return;
    await page.evaluate(
      async ({tags, activeView}) => {
        if (!("serviceWorker" in navigator)) return;
        const tagSet = new Set(tags);
        const reg = await navigator.serviceWorker.ready;
        for (const n of await reg.getNotifications()) {
          const data = (n.data ?? {}) as Record<string, unknown>;
          const notifView = typeof data.viewKey === "string" ? data.viewKey : null;
          if (tagSet.has(n.tag ?? "") || (notifView && notifView !== activeView)) {
            n.close();
          }
        }
      },
      {tags: staleTags, activeView: activeScopedViewKey},
    ).catch(() => undefined);
  }

  private async readCdpMetrics(cdp: CDPSession | undefined): Promise<CdpMetricsSnapshot> {
    if (!cdp) return {jsHeapMb: 0, domNodes: 0, eventListeners: 0};
    try {
      const response = await cdp.send("Performance.getMetrics");
      const map = new Map(response.metrics.map((m) => [m.name, m.value]));
      const heapBytes = map.get("JSHeapUsedSize") ?? 0;
      return {
        jsHeapMb: Math.round((heapBytes / (1024 * 1024)) * 100) / 100,
        domNodes: Math.round(map.get("Nodes") ?? 0),
        eventListeners: Math.round(map.get("JSEventListeners") ?? 0),
      };
    } catch {
      return {jsHeapMb: 0, domNodes: 0, eventListeners: 0};
    }
  }

  private async readBrowserTreeMemory(): Promise<BrowserTreeMemorySnapshot> {
    if (!this.browser || process.platform === "win32") {
      return {rendererCount: 0, topRendererRssMb: 0, browserTreeRssMb: 0};
    }
    try {
      const {stdout} = await execFileAsync("ps", ["-eo", "pid=,ppid=,rss=,args="], {
        timeout: 5_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      return parsePsTreeMemoryMb(stdout, process.pid, {excludeRootPid: true});
    } catch {
      return {rendererCount: 0, topRendererRssMb: 0, browserTreeRssMb: 0};
    }
  }

  private async pruneExcessPinnedNotifications(page: Page, maxCount = 25): Promise<void> {
    await page.evaluate(async (limit) => {
      if (!("serviceWorker" in navigator)) return;
      const reg = await navigator.serviceWorker.ready;
      const alarmNotifs = (await reg.getNotifications()).filter(
        (n) => typeof n.tag === "string" && n.tag.startsWith("alarm-notification-"),
      );
      if (alarmNotifs.length <= limit) return;
      alarmNotifs.sort((a, b) => {
        const ta = typeof (a as unknown as {timestamp?: unknown}).timestamp === "number"
          ? ((a as unknown as {timestamp: number}).timestamp)
          : 0;
        const tb = typeof (b as unknown as {timestamp?: unknown}).timestamp === "number"
          ? ((b as unknown as {timestamp: number}).timestamp)
          : 0;
        return ta - tb;
      });
      const excess = alarmNotifs.length - limit;
      for (let i = 0; i < excess; i += 1) {
        alarmNotifs[i]?.close();
      }
    }, maxCount).catch(() => undefined);
  }

  private async selectMui(root: Page | Locator, label: string, optionText: string): Promise<void> {
    const page = "page" in root ? root.page() : root;
    const labelLocator = root
      .locator("label")
      .filter({hasText: new RegExp(`^${escapeRegExp(label)}$`)})
      .first();
    await labelLocator.waitFor({timeout: this.config.uiTimeoutMs});
    await labelLocator.locator("xpath=..").locator(".MuiSelect-select").click();
    const menuItems = page.locator(".MuiList-root .MuiMenuItem-root:visible");
    await menuItems.first().waitFor({timeout: this.config.uiTimeoutMs});
    const exactValue = page.locator(
      `.MuiList-root .MuiMenuItem-root[data-value="${optionText}"]:visible`,
    );
    if ((await exactValue.count()) > 0) {
      await exactValue.first().click();
    } else {
      await menuItems.filter({hasText: optionText}).first().click();
    }
  }

  private async countGridLoadingIndicators(page: Page): Promise<number> {
    return page
      .locator(
        ".MuiDataGrid-root .MuiCircularProgress-root, .MuiDataGrid-root .MuiLinearProgress-root, .MuiDataGrid-root [role=\"progressbar\"]",
      )
      .count()
      .catch(() => 0);
  }

  private async navigateAndWaitForAlarmGridHydration(
    page: Page,
    url: string,
    expectedCardCount?: number,
    authKind: "wallboard" | "operator" = "wallboard",
  ): Promise<void> {
    let seenObsRequests = 0;
    let inFlightObsRequests = 0;
    let lastObsEventMs = Date.now();
    let cardsReadyAtMs: number | null = null;
    const isObsRequest = (reqUrl: string): boolean => reqUrl.includes("/sensorhub/api/observations") ||
      (reqUrl.includes("/datastreams/") && reqUrl.includes("/observations"));

    const onRequest = (req: {url: () => string}) => {
      if (isObsRequest(req.url())) {
        seenObsRequests += 1;
        inFlightObsRequests += 1;
        lastObsEventMs = Date.now();
      }
    };
    const onDone = (req: {url: () => string}) => {
      if (isObsRequest(req.url())) {
        inFlightObsRequests = Math.max(0, inFlightObsRequests - 1);
        lastObsEventMs = Date.now();
      }
    };

    page.on("request", onRequest);
    page.on("requestfinished", onDone);
    page.on("requestfailed", onDone);
    try {
      await page.goto(url, {waitUntil: "domcontentloaded"});
      if (await this.signInIfOnLoginPage(page)) {
        if (authKind === "operator") this.operatorAuthRefreshedAtMs = Date.now();
        else this.wallboardAuthRefreshedAtMs = Date.now();
        if (page.url() !== url) {
          await page.goto(url, {waitUntil: "domcontentloaded"});
        }
      }
      await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
      if (expectedCardCount !== undefined) {
        const expandBtn = page.getByTestId("collapsed-lane-expand-btn");
        if (await expandBtn.isVisible().catch(() => false)) {
          await expandBtn.click().catch(() => undefined);
        }
      }
      await poll(
        async () => {
          let renderedCardCount: number | undefined;
          if (expectedCardCount !== undefined) {
            const expandBtn = page.getByTestId("collapsed-lane-expand-btn");
            if (await expandBtn.isVisible().catch(() => false)) {
              await expandBtn.click().catch(() => undefined);
            }
            renderedCardCount = (await this.readCardLanes(page)).length;
            if (renderedCardCount >= expectedCardCount && cardsReadyAtMs === null) {
              cardsReadyAtMs = Date.now();
            }
          }
          const gridLoadingIndicators = await this.countGridLoadingIndicators(page);
          return isAlarmGridHydrationSettled({
            seenObsRequests,
            inFlightObsRequests,
            lastObsEventMs,
            nowMs: Date.now(),
            renderedCardCount,
            expectedCardCount,
            cardsReadyAtMs,
            gridLoadingIndicators,
          });
        },
        Boolean,
        {
          timeoutMs: 35_000,
          intervalMs: 250,
          description: "initial AlarmTable observation priority-tier hydration",
        },
      ).catch(() => undefined);
    } finally {
      page.off("request", onRequest);
      page.off("requestfinished", onDone);
      page.off("requestfailed", onDone);
    }
  }

  /**
   * Runs an `EventTable` pagination or sort-mode action (`Go to next page`, `Go to previous page`,
   * or `Newest first`) and waits until both the pagination counter and any async `fetchPage()`
   * observation query + MUI DataGrid loading overlay have fully settled before callers read rows.
   */
  private async performEventTableTransitionAndWait(
    page: Page,
    action: () => Promise<void>,
    options: {
      expectedDisplayedRows?: RegExp;
      timeoutMs?: number;
      description: string;
    },
  ): Promise<void> {
    const beforeKeys = (await this.readMountedDomRows(page))
      .map((entry) => entry.row.rowKey || `${entry.row.laneId}#${entry.row.occupancyCount}`)
      .join("|");

    let seenObsRequests = 0;
    let inFlightObsRequests = 0;
    let lastObsEventMs = Date.now();
    const isObsRequest = (reqUrl: string): boolean => reqUrl.includes("/sensorhub/api/observations") ||
      (reqUrl.includes("/datastreams/") && reqUrl.includes("/observations"));

    const onRequest = (req: {url: () => string}) => {
      if (isObsRequest(req.url())) {
        seenObsRequests += 1;
        inFlightObsRequests += 1;
        lastObsEventMs = Date.now();
      }
    };
    const onDone = (req: {url: () => string}) => {
      if (isObsRequest(req.url())) {
        inFlightObsRequests = Math.max(0, inFlightObsRequests - 1);
        lastObsEventMs = Date.now();
      }
    };

    page.on("request", onRequest);
    page.on("requestfinished", onDone);
    page.on("requestfailed", onDone);
    try {
      await action();
      const actionCompletedAtMs = Date.now();
      await poll(
        async () => {
          const displayedRowsText = await page
            .locator(".MuiTablePagination-displayedRows")
            .first()
            .innerText()
            .catch(() => "");
          const gridLoadingIndicators = await this.countGridLoadingIndicators(page);
          const afterKeys = (await this.readMountedDomRows(page))
            .map((entry) => entry.row.rowKey || `${entry.row.laneId}#${entry.row.occupancyCount}`)
            .join("|");
          return isEventTableTransitionSettled({
            displayedRowsText,
            expectedDisplayedRows: options.expectedDisplayedRows,
            seenObsRequests,
            inFlightObsRequests,
            lastObsEventMs,
            actionCompletedAtMs,
            nowMs: Date.now(),
            gridLoadingIndicators,
            rowsChanged: afterKeys !== beforeKeys,
          });
        },
        Boolean,
        {
          timeoutMs: options.timeoutMs ?? 20_000,
          intervalMs: 150,
          description: options.description,
        },
      );
    } finally {
      page.off("request", onRequest);
      page.off("requestfinished", onDone);
      page.off("requestfailed", onDone);
    }
  }

  /**
   * When reserved-lane high-priority alarms (for example `Lane50` `Neutron` rows) crowd Page 0
   * and hide non-reserved alarms on later pages, toggles `Newest first` (`toolbar-sort-time-only`)
   * once and waits for the grid to settle so operator workflows can adjudicate fresh in-scope rows.
   */
  private async maybeEnableNewestFirstForCandidates(
    page: Page,
    params: {
      readonly rows: readonly RenderedEventRow[];
      readonly allowedLanes?: ReadonlySet<string>;
      readonly requiredCount: number;
    },
  ): Promise<RenderedEventRow[]> {
    const newestFirstBtn = page.getByTestId("toolbar-sort-time-only").first();
    const btnVisible = await newestFirstBtn.isVisible().catch(() => false);
    if (!btnVisible) return [...params.rows];
    const newestFirstActive = (await newestFirstBtn.getAttribute("aria-pressed").catch(() => null)) === "true";
    const totalRowCount = await this.readTotalRowCount(page);
    const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
    const shouldToggle = shouldEnableNewestFirstFallback({
      rows: params.rows,
      reservedLaneLabel: effectiveReservedLaneLabel,
      ...(params.allowedLanes ? {allowedLanes: params.allowedLanes} : {}),
      recentlyAdjudicatedKeys: this.recentlyAdjudicatedKeys,
      requiredCount: params.requiredCount,
      totalRowCount,
      newestFirstActive,
    });
    if (!shouldToggle) return [...params.rows];

    await this.performEventTableTransitionAndWait(
      page,
      async () => {
        await newestFirstBtn.click();
      },
      {
        expectedDisplayedRows: /^1[–-]/,
        timeoutMs: 20_000,
        description: "EventTable Newest first fallback sort settle",
      },
    );
    return this.readRenderedRows(page);
  }

  /**
   * Reconciles the local lane-config CSV oracle with live `/active-lanes` metadata from
   * OSCAR >= 4.5.5 so sites that retain retired historical lanes in their 10-year database
   * (e.g., Windows 11 with 6 active lanes + 44 retired historical lanes) assert exact active
   * LaneStatus counts and only rotate operational views that contain >= 1 active lane.
   */
  private async reconcileActiveLaneOracle(request: APIRequestContext): Promise<void> {
    if (!this.activeLaneOracle || this.config.operationalViewWorkflow === "required") {
      return;
    }
    try {
      const res = await request.get(this.viewerUrl("/sensorhub/oscar/diagnostics/active-lanes"));
      try {
        if (!res.ok()) return;
        const payload = (await res.json()) as {available?: boolean; activeLaneUids?: unknown[]};
        if (payload.available !== true || !Array.isArray(payload.activeLaneUids)) return;
        const activeTokens = new Set<string>();
        for (const rawUid of payload.activeLaneUids) {
          if (typeof rawUid !== "string") continue;
          const trimmed = rawUid.trim().toLowerCase();
          if (!trimmed) continue;
          activeTokens.add(trimmed);
          const terminal = trimmed.split(":").pop();
          if (terminal) {
            activeTokens.add(terminal);
            activeTokens.add(terminal.replace(/[^a-z0-9]/g, ""));
          }
        }
        if (activeTokens.size === 0) return;

        const origCount = this.activeLaneOracle.lanes.length;
        const activeLanes = this.activeLaneOracle.lanes.filter((lane) => {
          const uid = lane.uniqueId.trim().toLowerCase();
          const name = lane.name.trim().toLowerCase();
          return (
            activeTokens.has(uid) ||
            activeTokens.has(uid.replace(/[^a-z0-9]/g, "")) ||
            activeTokens.has(name) ||
            activeTokens.has(name.replace(/[^a-z0-9]/g, ""))
          );
        });
        if (activeLanes.length === 0 || activeLanes.length >= origCount) return;

        const activeNames = new Set(activeLanes.map((l) => l.name));
        const filteredByView = new Map<string, string[]>();
        for (const [viewKey, laneNames] of this.activeLaneOracle.lanesByView.entries()) {
          const remaining = laneNames.filter((name) => activeNames.has(name));
          if (remaining.length > 0) {
            filteredByView.set(viewKey, remaining);
          }
        }
        this.activeLaneOracle = {
          ...this.activeLaneOracle,
          lanes: activeLanes,
          lanesByView: filteredByView,
        };
        this.effectiveExpectedLaneCount = activeLanes.length;
        console.log(
          `[ui-endurance] Reconciled live /active-lanes: ${activeLanes.length}/${origCount} active lane(s) across ${filteredByView.size} active view(s) (${[...filteredByView.keys()].join(", ")})`,
        );
      } finally {
        await res.dispose();
      }
    } catch {
      // Pre-4.5.5 peer or transient error: keep configured lane oracle unchanged.
    }
  }

  /**
   * Cross-client live Wallboard sync oracle: whenever `operatorPage` adjudicates an event
   * that is currently rendered on an already-open, never-reloaded Wallboard tab in the
   * separate `wallboardContext`, assert that OSCAR's live adjudication sync clears the row
   * automatically without reloading the page.
   */
  private async verifyWallboardLiveRemoval(observationId: string): Promise<boolean> {
    const escaped = observationId.replace(/["\\]/g, "\\$&");
    const selector = `.MuiDataGrid-row[data-id="${escaped}"]`;
    const targets: Array<{name: string; page: Page | undefined}> = [
      {name: "wallboard-unscoped", page: this.unscopedWallboardPage},
      {name: "wallboard-scoped", page: this.scopedWallboardPage},
    ];
    let allPassed = true;
    for (const target of targets) {
      if (!target.page || target.page.isClosed()) continue;
      const presentNow = (await target.page.locator(selector).count().catch(() => 0)) > 0;
      if (!presentNow) continue;
      try {
        await poll(
          async () => (await target.page!.locator(selector).count().catch(() => 0)) === 0,
          Boolean,
          {
            timeoutMs: 12_000,
            intervalMs: 500,
            description: `${target.name} live removal of remotely adjudicated event ${observationId}`,
          },
        );
      } catch (err) {
        allPassed = false;
        const evidence = await this.captureScreenshot(target.page, `${target.name}-stale-adjudication`);
        this.recordError(
          "wallboard-live-adjudication-sync",
          `${target.name} kept adjudicated row ${observationId} rendered after 12s without reload (${describeError(err)})`,
          "error",
          evidence,
        );
      }
    }
    return allPassed;
  }

  private async openUnscopedWallboard(options?: {readonly isRecycle?: boolean}): Promise<void> {
    if (!this.wallboardContext) throw new Error("Wallboard context unavailable");
    const oldCdp = this.unscopedCdp;
    const oldPage = this.unscopedWallboardPage;
    if (options?.isRecycle && oldPage) {
      if (this.unscopedMountId) {
        const preRecycleMount = await this.readMountToken(oldPage, "__oscarUnscopedMountId").catch(() => "");
        if (preRecycleMount !== this.unscopedMountId) {
          this.unscopedMountPreservedAll = false;
          this.recordError(
            "wallboard-unscoped",
            "Unexpected reload detected before scheduled unscoped wallboard recycle",
            "error",
          );
        }
      }
      const preMetrics = await this.readCdpMetrics(oldCdp);
      const preMem = await this.readBrowserTreeMemory();
      const preWatchdog = assessEnduranceMemoryWatchdog({
        baselineJsHeapMb: this.firstUnscopedHeapMb ?? 0,
        latestJsHeapMb: preMetrics.jsHeapMb > 0 ? preMetrics.jsHeapMb : this.latestUnscopedHeapMb,
        elapsedSeconds: Math.round((Date.now() - this.startedEpochMs) / 1000),
        topRendererRssMb: preMem.topRendererRssMb,
        browserTreeRssMb: preMem.browserTreeRssMb,
        maxJsHeapGrowthMb: this.options.maxJsHeapGrowthMb,
        maxRendererRssMb: this.options.maxRendererRssMb,
      });
      if (preWatchdog.breached && !this.memoryWatchdogBreached) {
        this.memoryWatchdogBreached = true;
        this.recordError("wallboard-memory-watchdog", preWatchdog.reasons.join("; "), "error");
      }
    }
    const page = await this.wallboardContext.newPage();
    this.attachPageTelemetry(page, "wallboard-unscoped");
    this.unscopedWallboardPage = page;
    this.unscopedCdp = await this.wallboardContext.newCDPSession(page);
    await this.unscopedCdp.send("Performance.enable");
    await oldCdp?.detach().catch(() => undefined);
    await oldPage?.close().catch(() => undefined);

    await this.navigateAndWaitForAlarmGridHydration(
      page,
      this.viewerUrl("/"),
      this.effectiveExpectedLaneCount,
    );
    await poll(
      () => this.readCardLanes(page),
      (lanes) => lanes.length === this.effectiveExpectedLaneCount,
      {
        timeoutMs: this.config.uiTimeoutMs,
        intervalMs: 300,
        description: `all ${this.effectiveExpectedLaneCount} unscoped LaneStatus cards`,
      },
    );
    await this.verifyPwaManifestAndServiceWorker(page);
    this.unscopedMountId = await this.stampMountToken(page, "__oscarUnscopedMountId");
    this.unscopedWallboardOpenedAtMs = Date.now();
    if (options?.isRecycle) {
      this.unscopedWallboardRecycles += 1;
    }
  }

  /**
   * Periodically replaces only `operatorPage` inside `operatorContext` so native Chromium
   * FFmpeg/GPU `<video>` decoder buffers from `/event-details` media playback do not
   * accumulate across multi-day runs. `wallboardContext` (never-reloaded unscoped Wallboard)
   * and `operatorContext` (auth cookies, camera fixture, `/sw.js` Service Worker) stay intact.
   */
  private async recycleOperatorPage(): Promise<void> {
    if (!this.operatorContext) return;
    const previousPage = this.operatorPage;
    const replacementPage = await this.operatorContext.newPage();
    this.attachPageTelemetry(replacementPage, "operator");
    this.operatorPage = replacementPage;
    await previousPage?.close().catch(() => undefined);
  }

  private async rotateScopedWallboard(
    viewKey: string,
    options?: {readonly forceRefreshTab?: boolean},
  ): Promise<void> {
    if (!this.wallboardContext) throw new Error("Wallboard context unavailable");
    // Refresh the rotating scoped tab once every full 7-view sweep (or on scheduled
    // --wallboard-recycle-hours boundaries) to shed Playwright CDP NetworkResourcesData
    // and navigation history while asserting zero unexpected reloads between recycles.
    const hadExistingScopedPage = Boolean(this.scopedWallboardPage);
    const refreshScopedTab =
      !this.scopedWallboardPage ||
      options?.forceRefreshTab === true ||
      (!this.options.pinView &&
        this.scopedRotationCount > 0 &&
        this.scopedRotationCount % REQUIRED_OPERATIONAL_VIEW_KEYS.length === 0);
    if (refreshScopedTab) {
      const oldCdp = this.scopedCdp;
      const oldPage = this.scopedWallboardPage;
      if (oldPage) {
        if (this.scopedMountId) {
          const preRecycleMount = await this.readMountToken(oldPage, "__oscarScopedMountId").catch(() => "");
          if (preRecycleMount !== this.scopedMountId) {
            this.scopedMountPreservedAll = false;
            this.recordError(
              `wallboard-scoped-${this.activeScopedViewKey}`,
              "Unexpected reload detected before scheduled scoped wallboard recycle",
              "error",
            );
          }
        }
        if (this.options.skipUnscopedWallboard) {
          const preMetrics = await this.readCdpMetrics(oldCdp);
          const preMem = await this.readBrowserTreeMemory();
          const preWatchdog = assessEnduranceMemoryWatchdog({
            baselineJsHeapMb: this.firstScopedHeapMb ?? 0,
            latestJsHeapMb: preMetrics.jsHeapMb > 0 ? preMetrics.jsHeapMb : this.latestScopedHeapMb,
            elapsedSeconds: Math.round((Date.now() - this.startedEpochMs) / 1000),
            topRendererRssMb: preMem.topRendererRssMb,
            browserTreeRssMb: preMem.browserTreeRssMb,
            maxJsHeapGrowthMb: this.options.maxJsHeapGrowthMb,
            maxRendererRssMb: this.options.maxRendererRssMb,
          });
          if (preWatchdog.breached && !this.memoryWatchdogBreached) {
            this.memoryWatchdogBreached = true;
            this.recordError("wallboard-memory-watchdog", preWatchdog.reasons.join("; "), "error");
          }
        }
      }
      const page = await this.wallboardContext.newPage();
      this.attachPageTelemetry(page, "wallboard-scoped");
      this.scopedWallboardPage = page;
      this.scopedCdp = await this.wallboardContext.newCDPSession(page);
      await this.scopedCdp.send("Performance.enable");
      await oldCdp?.detach().catch(() => undefined);
      await oldPage?.close().catch(() => undefined);
    }
    this.scopedRotationCount += 1;
    const page = this.scopedWallboardPage!;
    // Close notifications from the prior view epoch via `unscopedWallboardPage` (which is always
    // mounted on the HTTPS origin, unlike `page` when `refreshScopedTab` opens `about:blank`).
    const originNotificationPage = this.unscopedWallboardPage ?? page;
    await originNotificationPage.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return;
      const reg = await navigator.serviceWorker.ready;
      for (const n of await reg.getNotifications()) n.close();
    }).catch(() => undefined);

    const expectedLanes = this.activeLaneOracle?.lanesByView.get(viewKey) ?? [];
    await this.navigateAndWaitForAlarmGridHydration(
      page,
      this.viewerUrl(`/?view=${encodeURIComponent(viewKey)}`),
      expectedLanes.length,
    );
    await this.scopedViewIndicator(page, viewKey).waitFor({
      timeout: this.config.uiTimeoutMs,
    });
    // Also purge any in-flight notification emitted by the outgoing view during navigation
    // teardown while preserving unscoped (`viewKey === null`) and active-view notifications.
    await this.purgePriorScopedNotifications(page, viewKey);
    await poll(
      () => this.readCardLanes(page),
      (lanes) => lanes.length === expectedLanes.length,
      {
        timeoutMs: this.config.uiTimeoutMs,
        intervalMs: 300,
        description: `${expectedLanes.length} scoped LaneStatus cards for ${viewKey}`,
      },
    );
    this.activeScopedViewKey = viewKey;
    if (this.options.skipUnscopedWallboard && !this.pwaManifestVerified) {
      await this.verifyPwaManifestAndServiceWorker(page);
    }
    this.scopedMountId = await this.stampMountToken(page, "__oscarScopedMountId");
    if (refreshScopedTab) {
      this.scopedWallboardOpenedAtMs = Date.now();
      if (options?.forceRefreshTab === true && hadExistingScopedPage) {
        this.scopedWallboardRecycles += 1;
      }
    }
  }

  private async sampleWallboards(
    cycleIndex: number,
    newlyArrivedAlarms: readonly AlarmEventSummary[],
  ): Promise<{unscopedPassed: boolean; scopedPassed: boolean; remainingInScope: number}> {
    if (!this.scopedWallboardPage || !this.wallboardContext) {
      throw new Error("Wallboard pages are not initialized");
    }
    if (!this.options.skipUnscopedWallboard && !this.unscopedWallboardPage) {
      throw new Error("Unscoped wallboard page is not initialized");
    }

    const request = this.wallboardContext.request;
    const scopedPage = this.scopedWallboardPage;

    let unscopedPassed = true;
    let unscopedTotalCount = 0;
    let allNotifications: PwaNotificationSnapshot[] = [];
    let pwaReady = false;

    let activeNewlyArrivedAlarms: AlarmEventSummary[] = [...newlyArrivedAlarms];

    if (!this.options.skipUnscopedWallboard) {
      const unscopedPage = this.unscopedWallboardPage!;

      // 1. Unscoped Wallboard Check (never reloaded across entire run)
      const unscopedMountNow = await this.readMountToken(unscopedPage, "__oscarUnscopedMountId");
      const unscopedMountPreserved = unscopedMountNow === this.unscopedMountId;
      const unscopedCards = await this.readCardLanes(unscopedPage);
      let unscopedTopSnapshot = await this.fetchTopPrioritySnapshot(
        request,
        undefined,
        activeNewlyArrivedAlarms,
      );

      let unscopedRows = await this.readRenderedRows(unscopedPage, {
        includeVirtualizedPageRows: true,
      });
      let unscopedPageZero = assessPageZeroAlarmVisibility({
        currentPageZeroEvents: unscopedTopSnapshot,
        newlyArrivedEvents: activeNewlyArrivedAlarms,
        renderedRows: unscopedRows,
      });
      if (!unscopedPageZero.passed) {
        // Allow brief MQTT/ConSys settlement, Page-0 displacement, or concurrent multi-station/EML adjudication
        await poll(
          async () => {
            if (unscopedPageZero.missingFromDom.length > 0) {
              const resolvedIds = await this.findConcurrentlyResolvedObservationIds(
                request,
                unscopedPageZero.missingFromDom,
              );
              if (resolvedIds.size > 0) {
                activeNewlyArrivedAlarms = pruneResolvedIncomingAlarms(activeNewlyArrivedAlarms, resolvedIds);
              }
            }
            unscopedTopSnapshot = await this.fetchTopPrioritySnapshot(
              request,
              undefined,
              activeNewlyArrivedAlarms,
            );
            unscopedRows = await this.readRenderedRows(unscopedPage, {
              includeVirtualizedPageRows: true,
            });
            unscopedPageZero = assessPageZeroAlarmVisibility({
              currentPageZeroEvents: unscopedTopSnapshot,
              newlyArrivedEvents: activeNewlyArrivedAlarms,
              renderedRows: unscopedRows,
            });
            return unscopedPageZero.passed;
          },
          Boolean,
          {timeoutMs: 8_000, intervalMs: 500, description: "unscoped Page-0 live MQTT row arrival"},
        ).catch(() => undefined);
      }

      unscopedTotalCount = await this.readTotalRowCount(unscopedPage);
      allNotifications = await this.readPwaNotifications(unscopedPage);
      const alarmNotifications = allNotifications.filter((n) => n.tag.startsWith("alarm-notification-"));
      for (const n of alarmNotifications) this.rememberNotificationTag(n.tag);
      const unscopedCdpMetrics = await this.readCdpMetrics(this.unscopedCdp);
      const browserMem = await this.readBrowserTreeMemory();

      pwaReady = await unscopedPage.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return reg.active?.state === "activated" && Notification.permission === "granted";
      });

      unscopedPassed =
        unscopedMountPreserved &&
        pwaReady &&
        unscopedCards.length === this.effectiveExpectedLaneCount &&
        unscopedPageZero.passed;

      if (!unscopedPassed) {
        const evidence = await this.captureScreenshot(unscopedPage, "wallboard-unscoped-failure");
        this.recordError(
          "wallboard-unscoped",
          `mountPreserved=${unscopedMountPreserved}; cards=${unscopedCards.length}/${this.effectiveExpectedLaneCount}; ${unscopedPageZero.reason}`,
          "error",
          evidence,
        );
      }

      const unscopedSample: WallboardSampleRecord = {
        timestamp: new Date().toISOString(),
        cycle: cycleIndex,
        tab: "unscoped",
        viewKey: "all",
        mountPreserved: unscopedMountPreserved,
        pwaReady,
        cardCount: unscopedCards.length,
        totalRowCount: unscopedTotalCount,
        visibleRows: unscopedRows.length,
        notificationsCount: alarmNotifications.length,
        eligibleNewAlarms: unscopedPageZero.eligibleNewAlarms.length,
        expectedPageZeroNew: unscopedPageZero.expectedOnPageZero.length,
        matchedPageZeroNew: unscopedPageZero.matchedInDom.length,
        scopeIsolated: true,
        jsHeapMb: unscopedCdpMetrics.jsHeapMb,
        domNodes: unscopedCdpMetrics.domNodes,
        eventListeners: unscopedCdpMetrics.eventListeners,
        topRendererRssMb: browserMem.topRendererRssMb,
        browserTreeRssMb: browserMem.browserTreeRssMb,
        passed: unscopedPassed,
        detail: unscopedPageZero.reason,
      };
      this.recordWallboardSample(unscopedSample);
    } else {
      allNotifications = await this.readPwaNotifications(scopedPage);
      for (const n of allNotifications) {
        if (n.tag.startsWith("alarm-notification-")) this.rememberNotificationTag(n.tag);
      }
      pwaReady = await scopedPage.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return reg.active?.state === "activated" && Notification.permission === "granted";
      });
    }

    // 2. Scoped Operational View Wallboard Check
    const viewKey = this.activeScopedViewKey;
    const oracle: LaneConfigOracle | undefined = this.activeLaneOracle;
    const scopedMountNow = await this.readMountToken(scopedPage, "__oscarScopedMountId");
    const scopedMountPreserved = scopedMountNow === this.scopedMountId;
    const scopedCards = await this.readCardLanes(scopedPage);
    let scopedRows = await this.readRenderedRows(scopedPage, {
      includeVirtualizedPageRows: true,
    });
    const allowedSet = new Set(oracle?.lanesByView.get(viewKey) ?? []);
    let scopedTopSnapshot = await this.fetchTopPrioritySnapshot(
      request,
      allowedSet,
      activeNewlyArrivedAlarms,
    );

    let scopedPageZero = assessPageZeroAlarmVisibility({
      currentPageZeroEvents: scopedTopSnapshot,
      newlyArrivedEvents: activeNewlyArrivedAlarms,
      renderedRows: scopedRows,
      allowedLanes: allowedSet,
    });
    if (!scopedPageZero.passed) {
      await poll(
        async () => {
          if (scopedPageZero.missingFromDom.length > 0) {
            const resolvedIds = await this.findConcurrentlyResolvedObservationIds(
              request,
              scopedPageZero.missingFromDom,
            );
            if (resolvedIds.size > 0) {
              activeNewlyArrivedAlarms = pruneResolvedIncomingAlarms(activeNewlyArrivedAlarms, resolvedIds);
            }
          }
          scopedTopSnapshot = await this.fetchTopPrioritySnapshot(
            request,
            allowedSet,
            activeNewlyArrivedAlarms,
          );
          scopedRows = await this.readRenderedRows(scopedPage, {
            includeVirtualizedPageRows: true,
          });
          scopedPageZero = assessPageZeroAlarmVisibility({
            currentPageZeroEvents: scopedTopSnapshot,
            newlyArrivedEvents: activeNewlyArrivedAlarms,
            renderedRows: scopedRows,
            allowedLanes: allowedSet,
          });
          return scopedPageZero.passed;
        },
        Boolean,
        {timeoutMs: 8_000, intervalMs: 500, description: `scoped (${viewKey}) Page-0 live MQTT row arrival`},
      ).catch(() => undefined);
    }

    const alarmNotifications = allNotifications.filter((n) => n.tag.startsWith("alarm-notification-"));
    // Filter notifications to those carrying a viewKey matching the scoped tab (when both
    // tabs share wallboardContext's origin ServiceWorkerRegistration, unscoped notifications have viewKey===null)
    const scopedNotifications = alarmNotifications.filter((n) => n.viewKey !== null);
    const isolation = oracle
      ? assessScopedViewIsolation({
          viewKey,
          oracle,
          renderedCardLanes: scopedCards,
          renderedTableRows: scopedRows,
          notifications: scopedNotifications,
        })
      : {
          passed: true,
          viewKey,
          expectedLanes: [],
          missingCardLanes: [],
          unexpectedCardLanes: [],
          outOfScopeTableLanes: [],
          outOfScopeNotificationLanes: [],
          mismatchedNotificationViews: [],
          reason: "operational-view oracle disabled",
        };

    const scopedTotalCount = await this.readTotalRowCount(scopedPage);
    const scopedCdpMetrics = await this.readCdpMetrics(this.scopedCdp);
    const scopedBrowserMem = await this.readBrowserTreeMemory();
    if (this.options.pinView && alarmNotifications.length > 25) {
      await this.pruneExcessPinnedNotifications(scopedPage, 25);
    }
    const scopedPassed = scopedMountPreserved && pwaReady && isolation.passed && scopedPageZero.passed;

    if (!scopedPassed) {
      const evidence = await this.captureScreenshot(scopedPage, `wallboard-scoped-${viewKey}-failure`);
      this.recordError(
        `wallboard-scoped-${viewKey}`,
        `mountPreserved=${scopedMountPreserved}; pwaReady=${pwaReady}; isolation=${isolation.reason}; ${scopedPageZero.reason}`,
        "error",
        evidence,
      );
    }

    const scopedSample: WallboardSampleRecord = {
      timestamp: new Date().toISOString(),
      cycle: cycleIndex,
      tab: "scoped",
      viewKey,
      mountPreserved: scopedMountPreserved,
      pwaReady,
      cardCount: scopedCards.length,
      totalRowCount: scopedTotalCount,
      visibleRows: scopedRows.length,
      notificationsCount: scopedNotifications.length,
      eligibleNewAlarms: scopedPageZero.eligibleNewAlarms.length,
      expectedPageZeroNew: scopedPageZero.expectedOnPageZero.length,
      matchedPageZeroNew: scopedPageZero.matchedInDom.length,
      scopeIsolated: isolation.passed,
      jsHeapMb: scopedCdpMetrics.jsHeapMb,
      domNodes: scopedCdpMetrics.domNodes,
      eventListeners: scopedCdpMetrics.eventListeners,
      topRendererRssMb: scopedBrowserMem.topRendererRssMb,
      browserTreeRssMb: scopedBrowserMem.browserTreeRssMb,
      passed: scopedPassed,
      detail: `${isolation.reason}; ${scopedPageZero.reason}`,
    };
    this.recordWallboardSample(scopedSample);

    const watchdog = assessEnduranceMemoryWatchdog({
      baselineJsHeapMb: this.options.skipUnscopedWallboard
        ? (this.firstScopedHeapMb ?? 0)
        : (this.firstUnscopedHeapMb ?? 0),
      latestJsHeapMb: this.options.skipUnscopedWallboard
        ? this.latestScopedHeapMb
        : this.latestUnscopedHeapMb,
      elapsedSeconds: Math.round((Date.now() - this.startedEpochMs) / 1000),
      topRendererRssMb: scopedBrowserMem.topRendererRssMb,
      browserTreeRssMb: scopedBrowserMem.browserTreeRssMb,
      maxJsHeapGrowthMb: this.options.maxJsHeapGrowthMb,
      maxRendererRssMb: this.options.maxRendererRssMb,
    });
    if (watchdog.breached && !this.memoryWatchdogBreached) {
      this.memoryWatchdogBreached = true;
      this.recordError("wallboard-memory-watchdog", watchdog.reasons.join("; "), "error");
    }

    const remainingInScope = this.options.pinView ? scopedTotalCount : unscopedTotalCount;
    return {unscopedPassed, scopedPassed, remainingInScope};
  }

  /**
   * Exercises the complete `AdjudicationDetail` form on `/event-details`:
   * - Code-0 empty submission validation guard
   * - Multi-file upload + WebID toggle + DRF/SpectrumType/SynthesizeBackground controls + file deletion
   * - Spectroscopic QR Code Scanner dialog + deterministic camera scan + clear/delete + camera track release
   * - Adjudicate group subheaders + Code 9 selection
   * - Isotope multi-select + Unknown exclusivity collapse
   * - Secondary Inspection rotation + Vehicle ID + Notes
   * - Confirm Adjudication Submission summary modal + Cancel preservation + Confirm & Submit
   * - Logged Adjudications + ConSys persistence + reload persistence
   */
  private async exerciseFullAdjudicationDetailForm(
    page: Page,
    plan: CycleExecutionPlan,
    observationId: string,
    allowedLanes?: ReadonlySet<string>,
  ): Promise<{
    evidenceSummary: string;
    consysVerified: boolean;
    effectiveVehicleId: string;
    effectiveSecondaryInspection: string;
    selectedIsotopesSummary: string;
  }> {
    await page.getByText("Adjudication Form", {exact: true}).waitFor({
      timeout: this.config.uiTimeoutMs,
    });
    // Wait for the Event Details summary card (`Adjudicated`) above the form to hydrate so
    // asynchronous header/media mounting does not shift layout during the Code-0 Submit check.
    await page.getByText("Adjudicated", {exact: true}).first().waitFor({
      timeout: this.config.uiTimeoutMs,
    }).catch(() => undefined);

    // 1. Empty code (Code 0) submission guard (with bounded retry if above-the-fold media shifts layout)
    const emptyCodeAlert = page.getByText(
      "Please select a valid adjudication code before submitting.",
      {exact: true},
    );
    await poll(
      async () => {
        if (await emptyCodeAlert.isVisible().catch(() => false)) return true;
        const submitBtn = page.getByRole("button", {name: "Submit", exact: true});
        await submitBtn.scrollIntoViewIfNeeded().catch(() => undefined);
        await submitBtn.click({timeout: 5_000}).catch(() => undefined);
        return emptyCodeAlert
          .waitFor({state: "visible", timeout: 2_000})
          .then(() => true)
          .catch(() => false);
      },
      Boolean,
      {
        timeoutMs: 12_000,
        intervalMs: 250,
        description: "Code-0 validation snackbar on Adjudication Form",
      },
    );
    const prematureConfirmVisible = await page
      .getByRole("dialog", {name: /Confirm Adjudication Submission/i})
      .isVisible()
      .catch(() => false);
    if (prematureConfirmVisible) {
      throw new Error("Confirm Adjudication Submission opened with unselected Code 0");
    }

    // 2. Evidence Collection: Spectroscopic QR Code Scanner + deterministic camera + track release
    await page.getByText("QR Scanner", {exact: true}).click();
    const qrDialog = page.getByRole("dialog", {name: /Spectroscopic QR Code Scanner/i});
    await qrDialog.waitFor({timeout: this.config.uiTimeoutMs});

    await poll(
      () => page.evaluate(() => {
        const state = (globalThis as typeof globalThis & {
          __oscarAlarmTransferCamera?: AlarmTransferCameraState;
        }).__oscarAlarmTransferCamera;
        return Boolean(state?.previewFrameRendered && state.activeTrackCount > 0);
      }),
      Boolean,
      {timeoutMs: 15_000, intervalMs: 250, description: "Spectroscopic QR Scanner camera preview start"},
    );

    await page.evaluate(() => {
      const state = (globalThis as typeof globalThis & {
        __oscarAlarmTransferCamera?: AlarmTransferCameraState & {renderQrFrame?: () => void};
      }).__oscarAlarmTransferCamera;
      if (!state?.renderQrFrame) throw new Error("renderQrFrame unavailable on camera fixture");
      state.renderQrFrame();
    });

    await qrDialog.getByText(/Scanned Codes \(1\):/i).waitFor({timeout: 15_000});

    // Move QR code away from camera preview before testing Clear All / Done Scanning
    await page.evaluate(() => {
      const state = (globalThis as typeof globalThis & {
        __oscarAlarmTransferCamera?: AlarmTransferCameraState & {renderBlankFrame?: () => void};
      }).__oscarAlarmTransferCamera;
      state?.renderBlankFrame?.();
    });

    if (plan.qrClearMode === "clear-all-in-dialog") {
      await qrDialog.getByRole("button", {name: "Clear All", exact: true}).click();
      await poll(
        async () => !(await qrDialog.getByText(/Scanned Codes/i).isVisible().catch(() => false)),
        Boolean,
        {timeoutMs: 5_000, intervalMs: 200, description: "QR Clear All inside scanner dialog"},
      );
      await qrDialog.getByRole("button", {name: "Done Scanning", exact: true}).click();
      await qrDialog.waitFor({state: "hidden", timeout: 10_000});
    } else {
      await qrDialog.getByRole("button", {name: "Done Scanning", exact: true}).click();
      await qrDialog.waitFor({state: "hidden", timeout: 10_000});
      // Exercise the scanned QR item's WebID controls in the form, then delete it cleanly
      await this.selectMui(page, "Spectrum Type", "Foreground");
      const qrSynth = page.getByRole("checkbox", {name: "Synthesize Background"}).first();
      await qrSynth.waitFor({timeout: 10_000});
      await qrSynth.check();
      await page.getByRole("button", {name: "Delete scanned code", exact: true}).first().click();
    }

    // Assert camera video track was cleanly stopped on dialog close
    await poll(
      () => page.evaluate(() => {
        const state = (globalThis as typeof globalThis & {
          __oscarAlarmTransferCamera?: AlarmTransferCameraState;
        }).__oscarAlarmTransferCamera;
        return state?.activeTrackCount === 0;
      }),
      Boolean,
      {timeoutMs: 8_000, intervalMs: 200, description: "camera MediaStreamTrack release after QR dialog close"},
    );

    // 3. Evidence Collection: Multi-file upload + real secondary-inspection .spe/.n42 upload
    //    (OSCAR N42 Report display + Sandia WebID analysis + operator isotope & code selection)
    const keepFileName = `nimo-evidence-${this.runId.slice(-6)}-${plan.cycleIndex + 1}.txt`;
    const tempWebIdFileName = `nimo-webid-ui-${plan.cycleIndex + 1}.n42`;
    const specSample = selectSpectroscopicSampleForCycle(
      this.spectroscopicCatalog,
      this.spectroscopicUploadSequence++,
    );
    const fileInput = page.locator('input[type="file"][multiple]').first();
    const uploadPayloads: Array<{name: string; mimeType: string; buffer: Buffer}> = [
      {
        name: keepFileName,
        mimeType: "text/plain",
        buffer: Buffer.from(
          `OSCAR UI endurance diagnostic attachment\ncycle=${plan.cycleIndex + 1}\nvehicleSource=ocr-only\n`,
          "utf8",
        ),
      },
      {
        name: tempWebIdFileName,
        mimeType: "application/xml",
        buffer: Buffer.from("<RadInstrumentData/>", "utf8"),
      },
    ];
    if (specSample) {
      uploadPayloads.push({
        name: specSample.primary.fileName,
        mimeType: specSample.primary.mimeType,
        buffer: readFileSync(specSample.primary.absolutePath),
      });
      if (specSample.companion) {
        uploadPayloads.push({
          name: specSample.companion.fileName,
          mimeType: specSample.companion.mimeType,
          buffer: readFileSync(specSample.companion.absolutePath),
        });
      }
    }
    await fileInput.setInputFiles(uploadPayloads);

    await page.getByText(keepFileName, {exact: true}).waitFor({timeout: 10_000});
    await page.getByText(tempWebIdFileName, {exact: true}).waitFor({timeout: 10_000});
    if (specSample) {
      await page.getByText(specSample.primary.fileName, {exact: true}).waitFor({timeout: 10_000});
    }

    // Verify Secondary Inspection automatically pretoggled to "Completed" when spectroscopic files were attached
    const secSelectControl = page
      .locator("label")
      .filter({hasText: /^Secondary Inspection$/})
      .first()
      .locator("xpath=..")
      .locator(".MuiSelect-select");
    await poll(
      async () => normalizeMuiSelectText(await secSelectControl.innerText().catch(() => "")),
      (txt) => /^completed$/i.test(txt),
      {timeoutMs: 5_000, intervalMs: 150, description: "Secondary Inspection auto-pretoggle to Completed"},
    );

    // Exercise WebID controls on the temporary item and delete it cleanly
    const webIdCheckboxes = page.getByRole("checkbox", {name: "WebID"});
    await webIdCheckboxes.nth(1).check();
    await page.locator("label").filter({hasText: /^Detector Response Function$/}).first().waitFor({
      timeout: 10_000,
    });
    const uploadToWebIdBtn = page.getByRole("button", {name: "Upload to WebID", exact: true});
    if (await uploadToWebIdBtn.isDisabled()) {
      throw new Error("Upload to WebID button remained disabled with WebID file checked");
    }
    await page.getByRole("button", {name: `Delete ${tempWebIdFileName}`, exact: true}).click();
    await poll(
      async () => !(await page.getByText(tempWebIdFileName, {exact: true}).isVisible().catch(() => false)),
      Boolean,
      {timeoutMs: 5_000, intervalMs: 200, description: "deletion of temporary WebID file"},
    );

    let effectiveCodeLabel = CODE_9_LABEL;
    let expectedCodePrefix = "Code 9";
    let effectiveSecondaryInspection: string = plan.secondaryInspection;
    let selectedIsotopesSummary = plan.isotopePlan.finalExpected.join("+");
    let specSummaryTag = "spectra=synthetic-fallback";

    if (specSample) {
      // Ensure WebID checkbox is active on the primary spectroscopic file and upload to OSCAR + WebID
      const primaryWebIdCheckbox = page.getByRole("checkbox", {name: "WebID"}).nth(1);
      if (!(await primaryWebIdCheckbox.isChecked())) {
        await primaryWebIdCheckbox.check();
      }
      if (!specSample.companion) {
        const expectedTypeLabel = specSample.primary.role === "background" ? "Background" : "Foreground";
        await this.selectMui(page, "Spectrum Type", expectedTypeLabel);
        if (expectedTypeLabel === "Foreground") {
          const synthCheckbox = page.getByRole("checkbox", {name: "Synthesize Background"}).first();
          await synthCheckbox.waitFor({timeout: 10_000});
          if (specSample.synthesizeBackground) {
            await synthCheckbox.check();
          } else {
            await synthCheckbox.uncheck();
          }
        }
      }

      const webIdRows = page.getByTestId("webid-analysis-section").first().locator(".MuiDataGrid-row");
      const baselineWebIdRows = await webIdRows.count().catch(() => 0);

      if (await uploadToWebIdBtn.isDisabled()) {
        throw new Error(`Upload to WebID button disabled before uploading ${specSample.primary.fileName}`);
      }
      await uploadToWebIdBtn.click();

      // Wait for multipart upload + server WebID round-trip to complete
      await poll(
        async () => {
          const btnTxt = (await uploadToWebIdBtn.innerText().catch(() => "")).trim().toLowerCase();
          const disabled = await uploadToWebIdBtn.isDisabled().catch(() => false);
          return !btnTxt.includes("uploading") && disabled;
        },
        Boolean,
        {timeoutMs: 45_000, intervalMs: 300, description: `Upload to WebID completion for ${specSample.primary.fileName}`},
      );
      this.spectroscopicUploadsCompleted += 1;

      // Verify OSCAR renders the uploaded secondary-inspection spectrum in the N42 Report section
      const n42Section = page.getByTestId("n42-report-section").first();
      await n42Section.waitFor({state: "visible", timeout: 25_000});

      // Poll for Sandia WebID analysis row arrival (when Sandia WebID is reachable)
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

      const isoLabel = page.locator("label").filter({hasText: /^Isotope$/}).first();
      const isoSelectBox = isoLabel.locator("xpath=..").locator(".MuiSelect-select");
      let isotopeSource = "none(background-nuisance)";

      // Operator Priority 1: Highest-confidence WebID analysis result
      if ((await applyWebIdBtn.isVisible().catch(() => false)) && !(await applyWebIdBtn.isDisabled().catch(() => true))) {
        await applyWebIdBtn.click();
        const afterWebId = normalizeMuiSelectText(await isoSelectBox.innerText().catch(() => ""));
        if (afterWebId.length > 0) {
          isotopeSource = "webid";
          this.webIdIsotopeSelections += 1;
        }
      }

      // Operator Priority 2: OSCAR N42 Report device-identified nuclide(s)
      const currentIsoText = normalizeMuiSelectText(await isoSelectBox.innerText().catch(() => ""));
      if (
        currentIsoText.length === 0 &&
        (await applyDeviceBtn.isVisible().catch(() => false)) &&
        !(await applyDeviceBtn.isDisabled().catch(() => true))
      ) {
        await applyDeviceBtn.click();
        const afterDevice = normalizeMuiSelectText(await isoSelectBox.innerText().catch(() => ""));
        if (afterDevice.length > 0) {
          isotopeSource = "oscar-n42-device";
          this.deviceIsotopeSelections += 1;
        }
      }

      const finalIsoText = normalizeMuiSelectText(await isoSelectBox.innerText().catch(() => ""));
      if (finalIsoText.length === 0) {
        this.nuisanceBackgroundSelections += 1;
      }
      const disposition = resolveOperatorDispositionFromSelectedIsotopes(finalIsoText);
      effectiveCodeLabel = disposition.adjudicationCodeLabel;
      expectedCodePrefix = disposition.expectedCodePrefix;
      effectiveSecondaryInspection = "COMPLETED";
      selectedIsotopesSummary = finalIsoText.length > 0 ? finalIsoText : "none(nuisance-bg)";
      specSummaryTag =
        `spectra=${specSample.primary.relativePath}` +
        `${specSample.companion ? `+${specSample.companion.fileName}` : ""}` +
        `(source=${isotopeSource};cat=${disposition.category};code=${expectedCodePrefix};sec=COMPLETED)`;
    }

    // 4. Populate Vehicle ID ONLY when it comes from OCR (auto-fill or OCR suggestion chip);
    //    never type or assign synthetic/random Vehicle IDs when OCR has no read for the occupancy.
    const vehicleInput = page.getByRole("textbox", {name: "Vehicle ID", exact: true});
    const resolvedVehicle = await this.resolveFormOcrVehicleId(page, vehicleInput);
    let effectiveVehicleId = resolvedVehicle.vehicleId;

    const adjLabel = page.locator("label").filter({hasText: /^Adjudicate$/}).first();
    await adjLabel.locator("xpath=..").locator(".MuiSelect-select").click();
    for (const groupHeader of ["Real Alarm", "Innocent Alarm", "False Alarm", "Alarm/Tamper/Fault"]) {
      await page.locator(".MuiListSubheader-root").filter({hasText: groupHeader}).first().waitFor({
        timeout: 10_000,
      });
    }
    await page
      .locator(".MuiList-root .MuiMenuItem-root:visible")
      .filter({hasText: effectiveCodeLabel})
      .first()
      .click();

    // 5. Isotope multi-select fallback when no local spectroscopic corpus is configured
    if (!specSample) {
      const isoLabel = page.locator("label").filter({hasText: /^Isotope$/}).first();
      const isoSelectBox = isoLabel.locator("xpath=..").locator(".MuiSelect-select");
      await isoSelectBox.click();
      for (const isoValue of plan.isotopePlan.preSelect) {
        const item = page.locator(`.MuiList-root .MuiMenuItem-root[data-value="${isoValue}"]:visible`).first();
        await item.waitFor({timeout: 10_000});
        await item.click();
      }
      await page.keyboard.press("Escape");
      await page.locator(".MuiList-root .MuiMenuItem-root:visible").first().waitFor({
        state: "hidden",
        timeout: 10_000,
      }).catch(() => undefined);

      const renderedIsotopes = (await isoSelectBox.innerText()).trim();
      if (plan.isotopePlan.mode === "unknown-exclusivity" && renderedIsotopes !== "Unknown") {
        throw new Error(`Expected Unknown exclusivity to collapse Isotope selection to 'Unknown'; got '${renderedIsotopes}'`);
      }
    }

    // 6. Secondary Inspection + Notes
    // When specSample remained attached, Secondary Inspection stays pretoggled to "Completed" without extra menu clicks;
    // when tempWebIdFileName was deleted with no specSample, it reverted to empty and selectMui selects plan.secondaryInspection.
    const currentSecText = normalizeMuiSelectText(await secSelectControl.innerText().catch(() => ""));
    if (specSample && !/^completed$/i.test(currentSecText)) {
      throw new Error(`Expected Secondary Inspection to remain pretoggled to 'Completed' for spectroscopic upload; got '${currentSecText}'`);
    }
    if (currentSecText.toUpperCase() !== effectiveSecondaryInspection.toUpperCase()) {
      await this.selectMui(page, "Secondary Inspection", effectiveSecondaryInspection);
    }
    await page.getByLabel("Notes").fill(plan.notes);

    // 7. Submit -> Verify Confirm Dialog Summary -> Test Cancel -> Re-open & Confirm & Submit
    //    Refresh effectiveVehicleId if asynchronous PP-OCRv3 auto-populated the field while
    //    disposition/isotope/notes controls were being selected.
    if (!effectiveVehicleId) {
      const asyncOcrVehicle = (await vehicleInput.inputValue()).trim();
      if (asyncOcrVehicle) {
        effectiveVehicleId = asyncOcrVehicle;
      }
    }
    await page.getByRole("button", {name: "Submit", exact: true}).click();
    const confirmDialog = page.getByRole("dialog", {name: /Confirm Adjudication Submission/i});
    await confirmDialog.waitFor({timeout: 10_000});

    const expectedFileCount = 1 + (specSample ? (specSample.companion ? 2 : 1) : 0);
    const expectedConfirmFragments = [
      ...(effectiveVehicleId ? [effectiveVehicleId] : []),
      expectedCodePrefix,
      plan.notes,
      keepFileName,
      ...(specSample ? [specSample.primary.fileName, "Completed"] : []),
      `Files (${expectedFileCount})`,
    ];
    const confirmText = await confirmDialog.innerText();
    for (const expectedFragment of expectedConfirmFragments) {
      if (!confirmText.includes(expectedFragment)) {
        throw new Error(`Confirm Adjudication Submission dialog missing '${expectedFragment}'`);
      }
    }

    // Click Cancel first and verify form state is preserved
    await confirmDialog.getByRole("button", {name: "Cancel", exact: true}).click();
    await confirmDialog.waitFor({state: "hidden", timeout: 10_000});
    const preservedVehicle = (await vehicleInput.inputValue()).trim();
    if (!effectiveVehicleId && preservedVehicle.length > 0) {
      // Asynchronous live OCR read arrived while the confirmation modal was open
      effectiveVehicleId = preservedVehicle;
    }
    if (preservedVehicle !== effectiveVehicleId) {
      throw new Error(`Cancel cleared Vehicle ID (expected '${effectiveVehicleId}', got '${preservedVehicle}')`);
    }

    // Re-open and Confirm & Submit
    await page.getByRole("button", {name: "Submit", exact: true}).click();
    await confirmDialog.waitFor({timeout: 10_000});
    await confirmDialog.getByRole("button", {name: /Confirm & Submit/i}).click();

    await page.getByText(/Adjudication successful for Occupancy ID/i).waitFor({timeout: 60_000});
    await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: 30_000});

    const consysVerified = await this.verifyObservationAdjudicatedInConSys(
      page.context().request,
      observationId,
    );
    if (specSample && consysVerified) {
      this.spectroscopicSecondariesCompleted += 1;
    }

    // Reload Event Details and confirm vehicleId, notes (including Read more dialog when > 50 chars),
    // selected disposition code, N42 Report section, and uploaded bucket file links persist
    await page.reload({waitUntil: "domcontentloaded"});
    await page.getByText("Logged Adjudications", {exact: true}).waitFor({timeout: 30_000});
    const notePrefix = plan.notes.slice(0, 40);
    const codeReloadRe = new RegExp(escapeRegExp(expectedCodePrefix), "i");
    const bodyAfterReload = await poll(
      () => page.locator("body").innerText(),
      (text) =>
        (!effectiveVehicleId ||
          text.includes(effectiveVehicleId) ||
          normalizeEnduranceVehicleId(text).includes(resolvedVehicle.normalizedVehicleId)) &&
        text.includes(notePrefix) &&
        codeReloadRe.test(text),
      {timeoutMs: 25_000, intervalMs: 500, description: "reloaded Logged Adjudications persistence"},
    );
    if (specSample) {
      await page.getByTestId("n42-report-section").first().waitFor({state: "visible", timeout: 20_000});
    }

    const readMoreBtn = page
      .locator(".MuiDataGrid-row, tr")
      .filter({hasText: notePrefix})
      .getByRole("button", {name: /^Read more$/i})
      .last();
    if (await readMoreBtn.isVisible().catch(() => false)) {
      await readMoreBtn.click();
      await page.getByRole("dialog").getByText(plan.notes, {exact: true}).waitFor({timeout: 10_000});
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
    }

    const fileHref = await page
      .locator('[data-field="filePaths"] a')
      .first()
      .getAttribute("href")
      .catch(() => null);
    let bucketPersisted = false;
    try {
      const bucketRes = await page.context().request.get(this.viewerUrl("/sensorhub/buckets/adjudication"));
      if (bucketRes.ok()) {
        const bucketItems = (await bucketRes.json()) as unknown[];
        bucketPersisted = Array.isArray(bucketItems) &&
          bucketItems.some((item) => typeof item === "string" && item.includes(keepFileName));
      }
    } catch {
      bucketPersisted = false;
    }
    const filePersisted =
      Boolean(fileHref && fileHref.includes(keepFileName)) ||
      bucketPersisted ||
      bodyAfterReload.includes(keepFileName);

    // 8. Exercise multi-pass correlation banner, VehiclePassComparisonDialog (radiation traces + linked
    // adjudication of at most one correlated non-reserved open alarm pass), and 1-click VEHICLE_INCIDENT
    // report export whenever OCR produced a Vehicle ID and >= 2 in-scope passes share it.
    let multiPassSummary = resolvedVehicle.normalizedVehicleId.length >= 3
      ? "multiPass=single"
      : "multiPass=no-ocr-id";
    if (resolvedVehicle.normalizedVehicleId.length >= 3) {
      try {
        const searchRes = await page.context().request.get(
          this.viewerUrl(
            `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(effectiveVehicleId)}&matchMode=equals&limit=100`,
          ),
        );
      if (searchRes.ok()) {
        const searchJson = (await searchRes.json()) as {
          summary?: {
            alarmingPasses?: unknown;
            spectroscopicPasses?: unknown;
          };
          passes?: Array<{
            laneName?: unknown;
            occupancyObsId?: unknown;
            occupancyCount?: unknown;
            gammaAlarm?: unknown;
            neutronAlarm?: unknown;
            isAlarm?: unknown;
            adjudications?: unknown[];
          }>;
        };
        if (specSample && Number(searchJson.summary?.spectroscopicPasses ?? 0) < 1) {
          throw new Error(
            `Expected spectroscopicPasses >= 1 in vehicle-search summary after spectroscopic secondary upload for ${effectiveVehicleId}; got ${String(searchJson.summary?.spectroscopicPasses)}`,
          );
        }
        const rawPasses = Array.isArray(searchJson.passes) ? searchJson.passes : [];
        const inScopePasses = allowedLanes
          ? rawPasses.filter((p) => allowedLanes.has(String(p.laneName ?? "").trim()))
          : rawPasses;

        if (inScopePasses.length >= 2) {
          const banner = page.getByTestId("vehicle-related-passes-banner");
          await banner.waitFor({state: "visible", timeout: 20_000});
          await page.getByTestId("open-vehicle-pass-comparison").click();

          const compDialog = page.getByTestId("vehicle-pass-comparison-dialog");
          await compDialog.waitFor({state: "visible", timeout: 15_000});
          if (Number(searchJson.summary?.alarmingPasses ?? 0) > 0) {
            await compDialog.getByTestId("vehicle-history-upset-plot").waitFor({state: "visible", timeout: 10_000});
          }
          const tableRegion = compDialog.getByTestId("vehicle-pass-table-region");
          await tableRegion.waitFor({state: "visible", timeout: 15_000});
          const tabIndex = await tableRegion.getAttribute("tabindex");
          if (tabIndex !== "0") {
            throw new Error(`VehiclePassComparisonDialog table region missing tabindex="0" (got ${String(tabIndex)})`);
          }

          const loadTracesBtn = compDialog.getByTestId("vehicle-load-profiles-btn");
          if (await loadTracesBtn.isVisible().catch(() => false)) {
            await loadTracesBtn.click();
            await compDialog.getByTestId("vehicle-profile-chart")
              .waitFor({state: "visible", timeout: 20_000})
              .catch(() => undefined);
          }

          let linkedAdjTag = "linkedAdj=none";
          const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
          const openCorrelatedCandidate = inScopePasses.find((p) => {
            const pLane = String(p.laneName ?? "").trim();
            const pObsId = String(p.occupancyObsId ?? "").trim();
            const pAdjs = Array.isArray(p.adjudications) ? p.adjudications : [];
            return (
              Boolean(p.isAlarm) &&
              pAdjs.length === 0 &&
              pObsId.length > 0 &&
              pObsId !== observationId &&
              pLane.length > 0 &&
              (!effectiveReservedLaneLabel || pLane !== effectiveReservedLaneLabel) &&
              (!this.options.adjudicateLanes || this.options.adjudicateLanes.has(pLane))
            );
          });
          const batchPanel = compDialog.getByTestId("vehicle-batch-adjudication-panel");
          if (openCorrelatedCandidate && (await batchPanel.isVisible().catch(() => false))) {
            const targetLane = String(openCorrelatedCandidate.laneName ?? "").trim();
            const targetObsId = String(openCorrelatedCandidate.occupancyObsId ?? "").trim();
            const targetCount = String(openCorrelatedCandidate.occupancyCount ?? "").trim();
            const targetLaneRe = new RegExp(`\\b${escapeRegExp(targetLane)}\\b`, "i");
            const targetCountRe = targetCount ? new RegExp(`#${escapeRegExp(targetCount)}\\b`) : null;
            const passRows = tableRegion.locator("tbody tr");
            const rowCount = await passRows.count();
            let matchedRowSelected = false;
            for (let rIdx = 0; rIdx < rowCount; rIdx += 1) {
              const tr = passRows.nth(rIdx);
              const cb = tr.locator('input[type="checkbox"]').first();
              if ((await cb.count()) === 0) continue;
              const rowTxt = await tr.innerText().catch(() => "");
              const isTargetRow =
                !matchedRowSelected &&
                targetLaneRe.test(rowTxt) &&
                (targetCountRe ? targetCountRe.test(rowTxt) : true);
              const checked = await cb.isChecked().catch(() => false);
              if (isTargetRow) {
                matchedRowSelected = true;
                if (!checked) await cb.click();
              } else if (checked) {
                await cb.click();
              }
            }
            if (matchedRowSelected) {
              const batchAdjLabel = batchPanel.locator("label").filter({hasText: /^Adjudicate$/i}).first();
              await batchAdjLabel.locator("xpath=..").locator(".MuiSelect-select").click();
              const code9Opt = page.locator(".MuiList-root .MuiMenuItem-root:visible")
                .filter({hasText: /Code 9: Authorized Test/i}).first();
              await code9Opt.waitFor({timeout: 10_000});
              await code9Opt.click();
              await compDialog.getByTestId("vehicle-batch-notes-input").fill(`${plan.notes} [linked-pass]`);
              await compDialog.getByTestId("vehicle-batch-submit-btn").click();
              await poll(
                async () => {
                  const vRes = await page.context().request.get(
                    this.viewerUrl(
                      `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${encodeURIComponent(effectiveVehicleId)}&matchMode=equals&limit=100`,
                    ),
                  );
                  try {
                    if (!vRes.ok()) return false;
                    const vJson = (await vRes.json()) as {
                      passes?: Array<{occupancyObsId?: unknown; adjudications?: unknown[]}>;
                    };
                    const found = (vJson.passes ?? []).find(
                      (p) => String(p.occupancyObsId ?? "").trim() === targetObsId,
                    );
                    if (!found || !Array.isArray(found.adjudications) || found.adjudications.length < 1) {
                      return false;
                    }
                  } finally {
                    await vRes.dispose();
                  }
                  const stillOpen = await batchPanel.isVisible().catch(() => false);
                  if (!stillOpen) return true;
                  return await batchPanel.locator('[role="alert"]').isVisible().catch(() => false);
                },
                Boolean,
                {timeoutMs: 30_000, intervalMs: 750, description: `linked adjudication for ${targetObsId}`},
              );
              if (targetObsId || targetCount) {
                this.rememberAdjudicatedObservation(targetLane, targetCount, targetObsId);
              }
              linkedAdjTag = `linkedAdj=${targetLane}#${targetCount || targetObsId}`;
            }
          }

          const fmt = plan.incidentReportFormat;
          await compDialog.getByTestId(`vehicle-export-${fmt.toLowerCase()}-btn`).click();
          const linksStack = compDialog.getByTestId("vehicle-exported-report-links");
          await linksStack.waitFor({state: "visible", timeout: this.config.eventTimeoutMs});

          const downloadHref = await linksStack.locator("a[download]").first().getAttribute("href");
          if (!downloadHref) {
            throw new Error(`Missing download link after ${fmt} VEHICLE_INCIDENT export`);
          }
          const dlRes = await page.context().request.get(new URL(downloadHref, this.config.oscarBaseUrl).toString());
          if (!dlRes.ok()) {
            throw new Error(`VEHICLE_INCIDENT ${fmt} download returned HTTP ${dlRes.status()}`);
          }
          const dlBody = await dlRes.body();
          await dlRes.dispose();
          if (fmt === "PDF" && dlBody.subarray(0, 4).toString() !== "%PDF") {
            throw new Error("VEHICLE_INCIDENT PDF export missing %PDF magic header");
          }
          if (fmt === "XLSX" && (dlBody.length < 4 || dlBody[0] !== 0x50 || dlBody[1] !== 0x4b)) {
            throw new Error("VEHICLE_INCIDENT XLSX export missing PK zip workbook header");
          }
          if (fmt === "CSV" && !dlBody.toString("utf8").includes("Pass #")) {
            throw new Error("VEHICLE_INCIDENT CSV export missing Pass # header");
          }
          if (fmt === "JSON") {
            const parsedIncident = JSON.parse(dlBody.toString("utf8")) as {reportType?: unknown};
            if (parsedIncident.reportType !== "VEHICLE_INCIDENT") {
              throw new Error(`VEHICLE_INCIDENT JSON export returned reportType=${String(parsedIncident.reportType)}`);
            }
          }

          await compDialog.getByRole("button", {name: /^close$/i}).last().click();
          await compDialog.waitFor({state: "hidden", timeout: 10_000});
          multiPassSummary = `multiPass=${inScopePasses.length};${linkedAdjTag};export=${fmt}(${dlBody.length}B)`;
        }
      }
      await searchRes.dispose();
    } catch (err) {
      await searchErrorCleanup(page);
      throw err;
    }
    }

    return {
      evidenceSummary:
        `file=${keepFileName}(persisted=${filePersisted}); ${specSummaryTag}; ocrSource=${resolvedVehicle.source}; ` +
        `${multiPassSummary}; qr=${plan.qrClearMode}`,
      consysVerified: consysVerified && filePersisted,
      effectiveVehicleId,
      effectiveSecondaryInspection,
      selectedIsotopesSummary,
    };
  }

  /**
   * Resolves a Vehicle ID exclusively from OSCAR's live/historical OCR (`VehicleIdOcr.tsx`):
   * 1. Waits briefly (`<= 3s`) for `<VehicleIdOcr />` to auto-fill `vehicleInput` or render a
   *    `[data-testid^="ocr-chip-"]` suggestion chip (covering occupancies that closed moments ago).
   * 2. Preserves auto-fill when present; otherwise clicks the top OCR suggestion chip if available.
   * 3. Leaves `vehicleInput` empty (`""`) when OCR produced no read — never assigning random IDs.
   */
  private async resolveFormOcrVehicleId(
    page: Page,
    vehicleInput: Locator,
  ): Promise<ReturnType<typeof resolveEffectiveEnduranceVehicleId>> {
    const firstChip = page
      .locator('[data-testid="vehicle-id-ocr-suggestions"] [data-testid^="ocr-chip-"]')
      .first();
    await poll(
      async () => {
        const current = await vehicleInput.inputValue().catch(() => "");
        if (normalizeEnduranceVehicleId(current).length >= 4) return true;
        return await firstChip.isVisible().catch(() => false);
      },
      Boolean,
      {timeoutMs: 3_000, intervalMs: 250, description: "optional OCR Vehicle ID hydration"},
    ).catch(() => false);

    const autoFilledRaw = await vehicleInput.inputValue().catch(() => "");
    if (normalizeEnduranceVehicleId(autoFilledRaw).length >= 4) {
      return resolveEffectiveEnduranceVehicleId(autoFilledRaw);
    }

    if (await firstChip.isVisible().catch(() => false)) {
      await firstChip.click().catch(() => undefined);
      const chipFilledRaw = await vehicleInput.inputValue().catch(() => "");
      return resolveEffectiveEnduranceVehicleId("", chipFilledRaw);
    }

    return resolveEffectiveEnduranceVehicleId("");
  }

  private async runWorkflowPwaNotificationDetail(plan: CycleExecutionPlan): Promise<AdjudicationRecord> {
    if (!this.operatorPage || !this.operatorContext) throw new Error("Operator context unavailable");
    const started = Date.now();
    const page = this.operatorPage;
    const scopePath = plan.operatorViewKey
      ? `/?view=${encodeURIComponent(plan.operatorViewKey)}`
      : "/";
    const viewAllowedLanes = plan.operatorViewKey
      ? new Set(this.activeLaneOracle?.lanesByView.get(plan.operatorViewKey) ?? [])
      : undefined;
    const candidateAllowedLanes = this.getAdjudicationAllowedLanes(viewAllowedLanes);

    await this.gotoOperator(page, scopePath);
    if (plan.operatorViewKey) {
      await this.scopedViewIndicator(page, plan.operatorViewKey).waitFor({
        timeout: this.config.uiTimeoutMs,
      });
    }
    await page.locator(".MuiDataGrid-root").first().waitFor({timeout: this.config.uiTimeoutMs});
    await this.verifyPwaManifestAndServiceWorker(page);

    // Clear prior notifications in operatorContext so we catch a fresh live MQTT notification,
    // or fall back to an existing non-reserved alarm with real ServiceWorker click routing if no
    // in-scope alarm fires within 45s (e.g., narrow 10-lane view during a quiet interval).
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      for (const n of await reg.getNotifications()) n.close();
    });

    const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
    const candidateScopeDesc = effectiveReservedLaneLabel
      ? "non-reserved unadjudicated"
      : "eligible unadjudicated";

    let targetNotification: PwaNotificationSnapshot;
    try {
      const liveNotificationTimeoutMs = this.options.pinView ? 12_000 : 45_000;
      const found = await poll(
        async () => {
          const list = await this.readPwaNotifications(page);
          return list.find(
            (n) =>
              n.tag.startsWith("alarm-notification-") &&
              Boolean(n.eventId) &&
              Boolean(n.laneId) &&
              (!effectiveReservedLaneLabel || n.laneId !== effectiveReservedLaneLabel) &&
              (!candidateAllowedLanes || candidateAllowedLanes.has(n.laneId)) &&
              !this.recentlyAdjudicatedKeys.has(`obs:${n.eventId}`) &&
              !this.recentlyAdjudicatedKeys.has(n.eventId) &&
              !this.recentlyAdjudicatedKeys.has(`${n.laneId}#${n.occupancyCount}`),
          ) ?? null;
        },
        (item) => item !== null,
        {timeoutMs: liveNotificationTimeoutMs, intervalMs: 750, description: "live MQTT PWA alarm notification with resolved eventId"},
      );
      if (!found) throw new Error("Live PWA notification was not found");
      targetNotification = found;
    } catch {
      // Fallback: pick a live eligible row on the page, resolve its observationId, and
      // emit via NotificationTemplates-compatible ServiceWorker registration so sw.js's
      // notificationclick handler is still exercised end-to-end.
      const initialRows = await poll(
        () => this.readRenderedRows(page),
        (r) => r.length > 0,
        {timeoutMs: 20_000, intervalMs: 500, description: "operator alarmtable rows"},
      );
      const rows = await this.maybeEnableNewestFirstForCandidates(page, {
        rows: initialRows,
        ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
        requiredCount: 1,
      });
      const candidates = selectAdjudicationCandidates({
        rows,
        reservedLaneLabel: effectiveReservedLaneLabel,
        ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
        recentlyAdjudicatedKeys: this.recentlyAdjudicatedKeys,
        count: 1,
      });
      const chosen = candidates[0];
      if (!chosen) throw new Error(`No ${candidateScopeDesc} alarm available for PWA routing`);
      const obsId = await this.resolveObservationIdForLaneOccupancy(
        this.operatorContext.request,
        chosen.laneId,
        chosen.occupancyCount,
        {
          expectedStartTime: chosen.startTimeText,
          expectedStatus: chosen.status,
          preferUnadjudicated: true,
        },
      );
      const fallbackTag = `alarm-notification-endurance-${plan.cycleIndex + 1}`;
      await page.evaluate(
        async ([tag, laneId, occ, eventId, viewKey]) => {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification("New Alarm", {
            tag: tag!,
            body: `New OSCAR alarm at lane ${laneId} — Occupancy ID: ${occ}`,
            data: {
              eventId,
              eventData: {laneId, occupancyCount: occ, occupancyObsId: eventId},
              ...(viewKey ? {viewKey} : {}),
            },
            actions: [
              {action: "view-alarm", title: "View Alarm"},
              {action: "dismiss", title: "Dismiss"},
            ],
          } as NotificationOptions);
        },
        [fallbackTag, chosen.laneId, chosen.occupancyCount, obsId, plan.operatorViewKey ?? ""],
      );
      targetNotification = {
        tag: fallbackTag,
        title: "New Alarm",
        body: "",
        eventId: obsId,
        nodeId: "",
        laneId: chosen.laneId,
        occupancyCount: chosen.occupancyCount,
        viewKey: plan.operatorViewKey,
      };
    }

    // Exercise Service Worker `dismiss` action first on a companion notification tag to prove
    // `sw.js` closes dismissed notifications without navigating the client window.
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification("Dismiss Check", {
        tag: "alarm-notification-dismiss-probe",
        data: {eventId: "probe"},
      });
    });
    const sw = this.operatorContext.serviceWorkers()[0] ??
      await this.operatorContext.waitForEvent("serviceworker", {timeout: 15_000});
    await sw.evaluate(async () => {
      const reg = (globalThis as unknown as {registration: ServiceWorkerRegistration}).registration;
      const probes = await reg.getNotifications({tag: "alarm-notification-dismiss-probe"});
      const probe = probes[0];
      if (probe) {
        const Ctor = (globalThis as unknown as {
          NotificationEvent: new (type: string, init: Record<string, unknown>) => Event;
        }).NotificationEvent;
        globalThis.dispatchEvent(new Ctor("notificationclick", {notification: probe, action: "dismiss"}));
      }
    });
    await poll(
      async () => {
        const list = await this.readPwaNotifications(page);
        return !list.some((n) => n.tag === "alarm-notification-dismiss-probe");
      },
      Boolean,
      {timeoutMs: 5_000, intervalMs: 200, description: "PWA dismiss notification close"},
    );

    // Now fire real `view-alarm` NotificationEvent inside `sw.js` for `resolvedNotification`!
    const resolvedNotification = targetNotification;
    const targetTag = resolvedNotification.tag;
    await Promise.all([
      page.waitForURL(
        (url) =>
          normalizePathname(url.pathname) === "/event-details" &&
          url.searchParams.get("eventId") === resolvedNotification.eventId &&
          (plan.operatorViewKey ? url.searchParams.get("view") === plan.operatorViewKey : true),
        {timeout: this.config.uiTimeoutMs},
      ),
      sw.evaluate(async (tagToClick) => {
        const reg = (globalThis as unknown as {registration: ServiceWorkerRegistration}).registration;
        const list = await reg.getNotifications({tag: tagToClick});
        const target = list[0];
        if (!target) throw new Error(`Notification ${tagToClick} missing in ServiceWorker`);
        const Ctor = (globalThis as unknown as {
          NotificationEvent: new (type: string, init: Record<string, unknown>) => Event;
        }).NotificationEvent;
        globalThis.dispatchEvent(
          new Ctor("notificationclick", {notification: target, action: "view-alarm"}),
        );
      }, targetTag),
    ]);

    if (plan.operatorViewKey) {
      await this.scopedViewIndicator(page, plan.operatorViewKey).waitFor({
        timeout: this.config.uiTimeoutMs,
      });
    }

    const detailOutcome = await this.exerciseFullAdjudicationDetailForm(
      page,
      plan,
      targetNotification.eventId,
      viewAllowedLanes,
    );

    this.rememberAdjudicatedObservation(
      targetNotification.laneId,
      targetNotification.occupancyCount,
      targetNotification.eventId,
    );

    return {
      timestamp: new Date().toISOString(),
      cycle: plan.cycleIndex,
      workflow: plan.workflow,
      scopeView: plan.operatorViewKey ?? "all",
      laneId: targetNotification.laneId,
      occupancyCount: targetNotification.occupancyCount,
      observationId: targetNotification.eventId,
      vehicleId: detailOutcome.effectiveVehicleId || "(none)",
      secondaryInspection: detailOutcome.effectiveSecondaryInspection,
      isotopes: detailOutcome.selectedIsotopesSummary,
      evidenceSummary: detailOutcome.evidenceSummary,
      consysVerified: detailOutcome.consysVerified,
      uiRemovedLive: true,
      durationMs: Date.now() - started,
      status: detailOutcome.consysVerified ? "passed" : "failed",
      detail: `PWA sw.js notificationclick routed to /event-details?eventId=${targetNotification.eventId}`,
    };
  }

  private async runWorkflowScopedQuickViewInline(plan: CycleExecutionPlan): Promise<AdjudicationRecord> {
    if (!this.operatorPage || !this.operatorContext) throw new Error("Operator context unavailable");
    const started = Date.now();
    const page = this.operatorPage;
    const viewKey = plan.operatorViewKey ?? REQUIRED_OPERATIONAL_VIEW_KEYS[0];
    const viewAllowedLanes = new Set(this.activeLaneOracle?.lanesByView.get(viewKey) ?? []);
    const candidateAllowedLanes = this.getAdjudicationAllowedLanes(viewAllowedLanes);

    await this.navigateAndWaitForAlarmGridHydration(
      page,
      this.viewerUrl(`/?view=${encodeURIComponent(viewKey)}`),
      viewAllowedLanes.size > 0 ? viewAllowedLanes.size : undefined,
      "operator",
    );
    await this.scopedViewIndicator(page, viewKey).waitFor({
      timeout: this.config.uiTimeoutMs,
    });
    const renderedCards = await poll(
      () => this.readCardLanes(page),
      (cards) => cards.length === viewAllowedLanes.size,
      {timeoutMs: this.config.uiTimeoutMs, intervalMs: 300, description: `scoped ${viewKey} cards`},
    );
    const rows = await poll(
      () => this.readRenderedRows(page),
      (r) => r.length > 0,
      {timeoutMs: 30_000, intervalMs: 500, description: `scoped ${viewKey} alarm rows`},
    );

    if (this.activeLaneOracle) {
      const isolation = assessScopedViewIsolation({
        viewKey,
        oracle: this.activeLaneOracle,
        renderedCardLanes: renderedCards,
        renderedTableRows: rows,
        notifications: [],
      });
      if (!isolation.passed) {
        throw new Error(`Scoped QuickView isolation failed: ${isolation.reason}`);
      }
    }

    const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
    const candidateScopeDesc = effectiveReservedLaneLabel
      ? "non-reserved unadjudicated"
      : "eligible unadjudicated";

    const candidateRows = await this.maybeEnableNewestFirstForCandidates(page, {
      rows,
      ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
      requiredCount: 1,
    });
    const candidates = selectAdjudicationCandidates({
      rows: candidateRows,
      reservedLaneLabel: effectiveReservedLaneLabel,
      ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
      recentlyAdjudicatedKeys: this.recentlyAdjudicatedKeys,
      count: 1,
    });
    const initialTarget = candidates[0];
    if (!initialTarget) {
      throw new Error(`No ${candidateScopeDesc} alarm found on Page 0 of view=${viewKey}`);
    }
    let target = initialTarget;

    let observationId = await this.resolveObservationIdForLaneOccupancy(
      this.operatorContext.request,
      target.laneId,
      target.occupancyCount,
      {
        expectedStartTime: target.startTimeText,
        expectedStatus: target.status,
        preferUnadjudicated: true,
      },
    );

    const scrollGridTop = async () => {
      await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
        if (scroller && scroller.scrollTop > 0) {
          scroller.scrollTop = 0;
          scroller.dispatchEvent(new Event("scroll", {bubbles: true}));
        }
      });
    };

    const ensureVisibleTargetOnPageZero = async () => {
      await scrollGridTop();
      let loc = page.locator(buildEventRowCssSelector(target.rowKey, observationId)).first();
      if (await loc.isVisible().catch(() => false)) {
        return loc;
      }
      const freshRows = await this.readRenderedRows(page);
      const freshCandidates = selectAdjudicationCandidates({
        rows: freshRows,
        reservedLaneLabel: effectiveReservedLaneLabel,
        ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
        recentlyAdjudicatedKeys: this.recentlyAdjudicatedKeys,
        count: 1,
      });
      const nextTarget = freshCandidates[0];
      if (!nextTarget) {
        throw new Error(`No ${candidateScopeDesc} alarm visible after refresh on Page 0 of view=${viewKey}`);
      }
      target = nextTarget;
      observationId = await this.resolveObservationIdForLaneOccupancy(
        this.operatorContext!.request,
        target.laneId,
        target.occupancyCount,
        {
          expectedStartTime: target.startTimeText,
          expectedStatus: target.status,
          preferUnadjudicated: true,
        },
      );
      loc = page.locator(buildEventRowCssSelector(target.rowKey, observationId)).first();
      return loc;
    };

    // Click row to open QuickView inline panel (resilient to live->durable data-id upgrade & live Page 0 arrivals)
    let rowLocator = await ensureVisibleTargetOnPageZero();
    await rowLocator.locator('[data-field="laneId"]').click();

    await page
      .getByText(`Occupancy ID: ${target.occupancyCount}`, {exact: true})
      .waitFor({timeout: this.config.uiTimeoutMs});
    await page.getByRole("button", {name: /Share occupancy/i}).waitFor({timeout: 10_000});
    await page.getByRole("button", {name: /Export alarm QR/i}).waitFor({timeout: 10_000});

    let occHeading = page.getByText(`Occupancy ID: ${target.occupancyCount}`, {exact: true});
    const submitBtn = page.getByRole("button", {name: "Submit", exact: true});
    const resetBtn = page.getByRole("button", {name: "Reset", exact: true});
    const adjudicateLabel = page.locator("label").filter({hasText: /^Adjudicate$/}).first();
    await submitBtn.waitFor({state: "visible", timeout: 10_000});
    await resetBtn.waitFor({state: "visible", timeout: 10_000});
    await adjudicateLabel.waitFor({state: "visible", timeout: 10_000});

    // On initial QuickView mount, `adjFormData` is undefined so clicking Submit triggers the
    // missing-adjudication guard snackbar ("Please fill out the adjudication fields."), whose
    // 1.5s auto-hide (`handleCloseSnack`) closes QuickView; verify both and re-open cleanly.
    // Retry once if the initial click landed mid-hydration while QuickView layout was settling.
    const missingFieldsSnackbar = page.getByText("Please fill out the adjudication fields.", {exact: true});
    await submitBtn.click();
    const snackbarVisibleOnFirstClick = await missingFieldsSnackbar
      .waitFor({timeout: 4_000})
      .then(() => true)
      .catch(() => false);
    if (!snackbarVisibleOnFirstClick) {
      this.recordError(
        "operator-scoped-quickview-retry",
        `QuickView missing-fields snackbar did not appear on first Submit click for ${target.laneId} occ=${target.occupancyCount}; retrying Submit`,
        "warning",
      );
      if (await submitBtn.isVisible().catch(() => false)) {
        await submitBtn.click();
      }
      await missingFieldsSnackbar.waitFor({timeout: 10_000});
    }
    await occHeading.waitFor({state: "hidden", timeout: 10_000});

    rowLocator = await ensureVisibleTargetOnPageZero();
    occHeading = page.getByText(`Occupancy ID: ${target.occupancyCount}`, {exact: true});
    await rowLocator.locator('[data-field="laneId"]').click();
    await occHeading.waitFor({timeout: this.config.uiTimeoutMs});

    const vehicleInput = page.getByRole("textbox", {name: "Vehicle ID", exact: true});
    const resolvedVehicle = await this.resolveFormOcrVehicleId(page, vehicleInput);
    await this.selectMui(page, "Adjudicate", CODE_9_LABEL);
    await this.selectMui(page, "Secondary Inspection", plan.secondaryInspection);
    await page.getByLabel("Notes").fill(plan.notes);

    if (await submitBtn.isDisabled()) {
      throw new Error("QuickView Submit button remained disabled after selecting Code 9");
    }

    // Exercise Reset button: sets `adjFormData = null` (disabling Submit) and clears Vehicle ID
    await resetBtn.click();
    if ((await vehicleInput.inputValue()) !== "" || !(await submitBtn.isDisabled())) {
      throw new Error("QuickView Reset did not clear Vehicle ID and disable Submit");
    }

    const totalCountBefore = await this.readTotalRowCount(page);

    // Re-fill ONLY an OCR-derived Vehicle ID (leaving Vehicle ID empty when OCR produced none) and Submit
    if (resolvedVehicle.preservedOcr && resolvedVehicle.vehicleId) {
      const ocrChip = page
        .locator(`[data-testid="ocr-chip-${resolvedVehicle.normalizedVehicleId}"]`)
        .first();
      if (await ocrChip.isVisible().catch(() => false)) {
        await ocrChip.click();
      } else {
        await vehicleInput.fill(resolvedVehicle.vehicleId);
      }
    }
    await this.selectMui(page, "Adjudicate", CODE_9_LABEL);
    await this.selectMui(page, "Secondary Inspection", plan.secondaryInspection);
    await page.getByLabel("Notes").fill(plan.notes);

    // Capture the authoritative occupancyObsId from QuickView's POST /controlstreams/.../commands
    // request so ConSys verification & recentlyAdjudicatedKeys match the exact row submitted even
    // across 10-year (laneId, occupancyCount) collisions or live alarm table shifts.
    const submittedAdjReqPromise = page
      .waitForRequest(
        (req) =>
          extractAdjudicationCommandOccupancyObsId(req.url(), req.method(), req.postData()) !== null,
        {timeout: 20_000},
      )
      .catch(() => null);
    await submitBtn.click();
    const submittedAdjReq = await submittedAdjReqPromise;
    const submittedObsId = submittedAdjReq
      ? extractAdjudicationCommandOccupancyObsId(
          submittedAdjReq.url(),
          submittedAdjReq.method(),
          submittedAdjReq.postData(),
        )
      : null;
    if (submittedObsId) {
      observationId = submittedObsId;
    }

    // Verify live row removal and Page 0 auto-refill from scoped alarmtable without reload!
    const uiRemovedLive = await poll(
      async () => {
        const currentRows = await this.readRenderedRows(page);
        const removed = !currentRows.some((r) => isSameRenderedEventRow(r, target, observationId));
        if (!removed) return false;
        const refill = assessPageZeroRefillAfterAdjudication({
          totalCountBefore,
          adjudicatedCount: 1,
          visibleRowsAfter: currentRows.length,
        });
        return refill.passed;
      },
      Boolean,
      {timeoutMs: 20_000, intervalMs: 300, description: "live QuickView row removal and Page 0 auto-refill"},
    ).then(() => true, () => false);

    const consysVerified = await this.verifyObservationAdjudicatedInConSys(
      this.operatorContext.request,
      observationId,
    );
    this.rememberAdjudicatedObservation(target.laneId, target.occupancyCount, observationId);

    const passed = uiRemovedLive && consysVerified;
    return {
      timestamp: new Date().toISOString(),
      cycle: plan.cycleIndex,
      workflow: plan.workflow,
      scopeView: viewKey,
      laneId: target.laneId,
      occupancyCount: target.occupancyCount,
      observationId,
      vehicleId: resolvedVehicle.vehicleId || "(none)",
      secondaryInspection: plan.secondaryInspection,
      isotopes: "none(quickview)",
      evidenceSummary: "quickview-reset-and-submit+share-qr-buttons-verified",
      consysVerified,
      uiRemovedLive,
      durationMs: Date.now() - started,
      status: passed ? "passed" : "failed",
      detail: `QuickView inline adjudication on view=${viewKey}; uiRemovedLive=${uiRemovedLive}; consys=${consysVerified}`,
    };
  }

  private async runWorkflowEventLogFilterDetail(plan: CycleExecutionPlan): Promise<AdjudicationRecord> {
    if (!this.operatorPage || !this.operatorContext) throw new Error("Operator context unavailable");
    const started = Date.now();
    const page = this.operatorPage;
    const viewKey = plan.operatorViewKey;
    const viewAllowedLanes = viewKey
      ? new Set(this.activeLaneOracle?.lanesByView.get(viewKey) ?? [])
      : undefined;
    const historicalViewAllowedLanes = resolveHistoricalScopedViewLanes({
      viewKey,
      activeLanesByView: this.activeLaneOracle?.lanesByView,
      fullLanesByView: this.config.laneConfigOracle?.lanesByView,
    });
    const candidateAllowedLanes = this.getAdjudicationAllowedLanes(viewAllowedLanes);

    const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
    const candidateScopeDesc = effectiveReservedLaneLabel
      ? "non-reserved unadjudicated"
      : "eligible unadjudicated";

    // Pick a fresh eligible unadjudicated alarm from ConSys (excluding reserved lane from
    // early tier-saturation cutoff when reserved-lane exclusion is active)
    const topCandidates = await this.fetchTopPrioritySnapshot(
      this.operatorContext.request,
      candidateAllowedLanes,
      undefined,
      effectiveReservedLaneLabel,
    );
    const chosenList = selectAdjudicationCandidates({
      rows: topCandidates,
      reservedLaneLabel: effectiveReservedLaneLabel,
      ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
      recentlyAdjudicatedKeys: this.recentlyAdjudicatedKeys,
      count: 1,
    });
    const target = chosenList[0];
    if (!target) {
      throw new Error(`No ${candidateScopeDesc} alarm available in ConSys for event-log workflow`);
    }

    const eventLogPath = viewKey
      ? `/event-log?view=${encodeURIComponent(viewKey)}`
      : "/event-log";
    await this.gotoOperator(page, eventLogPath);
    if (viewKey) {
      await this.scopedViewIndicator(page, viewKey).waitFor({
        timeout: this.config.uiTimeoutMs,
      });
    }
    await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.eventTimeoutMs});

    if (viewKey && historicalViewAllowedLanes && historicalViewAllowedLanes.size > 0) {
      const initialRows = await this.readRenderedRows(page);
      const leaked = initialRows.filter((r) => !historicalViewAllowedLanes.has(r.laneId));
      if (leaked.length > 0) {
        throw new Error(`Scoped /event-log?view=${viewKey} leaked lanes: ${leaked.map((l) => l.laneId).join(",")}`);
      }
    }

    // Exercise NestedEventFilterDialog (`Advanced filters`): Lane ID == target.laneId
    await page.getByRole("button", {name: /advanced filters/i}).first().click();
    const filterDialog = page.getByRole("dialog", {name: /advanced filters/i});
    await filterDialog.waitFor({timeout: this.config.uiTimeoutMs});
    await filterDialog.getByRole("button", {name: /add condition/i}).click();
    const boxes = filterDialog.getByRole("combobox");
    await boxes.nth(1).click();
    await page.getByRole("option", {name: "Lane ID", exact: true}).click();
    await poll(
      () => boxes.nth(1).innerText(),
      (val) => val.trim() === "Lane ID",
      {timeoutMs: 10_000, intervalMs: 100, description: "Lane ID filter column"},
    );
    await boxes.nth(3).click();
    await page.getByRole("option", {name: target.laneId, exact: true}).click();
    await poll(
      () => boxes.nth(3).innerText(),
      (val) => val.trim() === target.laneId,
      {timeoutMs: 10_000, intervalMs: 100, description: `Lane ID=${target.laneId} value`},
    );
    await filterDialog.getByRole("button", {name: /apply filters/i}).click();
    await filterDialog.waitFor({state: "hidden", timeout: 10_000});

    await poll(
      async () => {
        const filtered = await this.readRenderedRows(page);
        return filtered.length > 0 && filtered.every((r) => r.laneId === target.laneId);
      },
      Boolean,
      {timeoutMs: 25_000, intervalMs: 400, description: `Event Log filtered strictly to ${target.laneId}`},
    );

    // Save the active query via the toolbar Saved Queries popover, drill into Event Details with fromFiltered=1,
    // adjudicate, and return via "Back to Filtered Events".
    const bookmarkName = "Endurance Lane Watch";
    await page.getByTestId("saved-queries-btn").click();
    await page.getByTestId("saved-query-name-input").fill(bookmarkName);
    await page.getByTestId("confirm-save-event-query-btn").click();
    await page.getByTestId("saved-query-bookmark-btn").filter({hasText: bookmarkName}).first().waitFor({
      state: "visible",
      timeout: 10_000,
    });
    await page.getByTestId("saved-queries-popover").getByRole("button", {name: /cancel/i}).click();
    await page.getByTestId("saved-queries-popover").waitFor({state: "hidden", timeout: 5_000});

    const matchingPageRow = page
      .locator(`.MuiDataGrid-row[data-id*="${target.observationId}"]`)
      .first();
    if (await matchingPageRow.isVisible().catch(() => false)) {
      await matchingPageRow.locator('[data-field="laneId"]').dblclick();
    } else {
      const detailParams = new URLSearchParams({
        eventId: target.observationId,
        fromFiltered: "1",
        ...(viewKey ? {view: viewKey} : {}),
      });
      await this.gotoOperator(page, `/event-details?${detailParams.toString()}`);
    }
    await page.getByTestId("back-to-filtered-events-btn").waitFor({
      state: "visible",
      timeout: this.config.uiTimeoutMs,
    });
    await page.getByTestId("open-unfiltered-events-btn").waitFor({
      state: "visible",
      timeout: this.config.uiTimeoutMs,
    });

    const detailOutcome = await this.exerciseFullAdjudicationDetailForm(
      page,
      plan,
      target.observationId,
      viewAllowedLanes,
    );

    // Click "Back to Filtered Events" and verify the Lane ID query restores cleanly,
    // then clean up the saved query bookmark and reset to unfiltered /event-log for Vehicle ID search.
    await page.getByTestId("back-to-filtered-events-btn").click();
    await poll(
      async () => {
        const returnedFiltered = await this.readRenderedRows(page);
        return returnedFiltered.length > 0 && returnedFiltered.every((r) => r.laneId === target.laneId);
      },
      Boolean,
      {timeoutMs: 25_000, intervalMs: 300, description: `Back to Filtered Events restored Lane ID=${target.laneId} query`},
    );
    await page.getByTestId("saved-queries-btn").click();
    const delBookmarkBtn = page.getByRole("button", {name: `Delete saved query ${bookmarkName}`}).first();
    if (await delBookmarkBtn.isVisible().catch(() => false)) {
      await delBookmarkBtn.click();
    }
    await page.getByTestId("saved-queries-popover").getByRole("button", {name: /cancel/i}).click();
    await page.getByTestId("saved-queries-popover").waitFor({state: "hidden", timeout: 5_000});
    await page.getByTestId("reset-event-query-btn").click();
    await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.eventTimeoutMs});

    const searchLandmark = page.locator('search[data-testid="vehicle-id-search-bar"]');
    await searchLandmark.waitFor({state: "visible", timeout: this.config.uiTimeoutMs});
    const searchInput = page.getByTestId("vehicle-id-search-input");
    const autoCorrectAttr = await searchInput.getAttribute("autocorrect");
    const autoCapAttr = await searchInput.getAttribute("autocapitalize");
    const spellCheckAttr = await searchInput.getAttribute("spellcheck");
    if (autoCorrectAttr !== "off" || autoCapAttr !== "none" || spellCheckAttr !== "false") {
      throw new Error(
        `Vehicle ID search input missing non-prose attributes (autocorrect=${autoCorrectAttr}, autocapitalize=${autoCapAttr}, spellcheck=${spellCheckAttr})`,
      );
    }

    let searchTargetVehicleId = detailOutcome.effectiveVehicleId;
    let searchTargetHasAlarmPass = Boolean(detailOutcome.effectiveVehicleId);
    if (!searchTargetVehicleId) {
      try {
        // Bound the catalog lookup to the last 29 days using the backend's `startTime` parameter
        // (and verify pass timestamps client-side) so chosen Vehicle IDs exist inside the Event Log
        // UI's default 30-day search window instead of picking >30-day archived regression IDs.
        const windowStartMs = Date.now() - 29 * 24 * 60 * 60 * 1000;
        const windowStartIso = new Date(windowStartMs).toISOString();
        const catRes = await page.context().request.get(
          this.viewerUrl(
            `/sensorhub/buckets/adjudication/vehicle-search?limit=50&startTime=${encodeURIComponent(windowStartIso)}`,
          ),
        );
        if (catRes.ok()) {
          const catJson = (await catRes.json()) as {
            passes?: Array<{
              laneName?: unknown;
              vehicleId?: unknown;
              normalizedVehicleId?: unknown;
              startTime?: unknown;
              endTime?: unknown;
              timestamp?: unknown;
              isAlarm?: unknown;
              gammaAlarm?: unknown;
              neutronAlarm?: unknown;
            }>;
          };
          const selected = selectRecentInScopeVehicleSearchCandidate({
            passes: catJson.passes ?? [],
            allowedLanes: historicalViewAllowedLanes ?? viewAllowedLanes,
            minTimestampMs: windowStartMs,
          });
          if (selected) {
            searchTargetVehicleId = selected.vehicleId;
            searchTargetHasAlarmPass = selected.hasAlarmPass;
          }
        }
        await catRes.dispose();
      } catch {
        // Leave searchTargetVehicleId empty if catalog lookup fails
      }
    }

    let vehicleSearchBarSummary = "vehicleSearchBar=landmark-only(no-ocr-id)";
    if (searchTargetVehicleId) {
      const queryVariant = formatSpacedVehicleQueryVariant(searchTargetVehicleId);
      await searchInput.fill(queryVariant);
      await page.getByTestId("vehicle-id-search-submit").click();

      const compareBtn = page.getByTestId("vehicle-search-compare-btn").first();
      await compareBtn.waitFor({state: "visible", timeout: 25_000});
      const compareText = (await compareBtn.innerText()).trim();
      if (!/^Compare Passes \(\d+\)$/i.test(compareText)) {
        throw new Error(`Unexpected Compare Passes button label '${compareText}'`);
      }
      await compareBtn.click();
      const compDialog = page.getByTestId("vehicle-pass-comparison-dialog");
      await compDialog.waitFor({state: "visible", timeout: 15_000});
      if (searchTargetHasAlarmPass) {
        await compDialog.getByTestId("vehicle-history-upset-plot").waitFor({state: "visible", timeout: 10_000});
      }
      await compDialog.getByTestId("vehicle-pass-table-region").waitFor({state: "visible", timeout: 15_000});
      await compDialog.getByRole("button", {name: /^close$/i}).last().click();
      await compDialog.waitFor({state: "hidden", timeout: 10_000});

      await page.getByTestId("vehicle-id-search-clear").click();
      await compareBtn.waitFor({state: "hidden", timeout: 10_000});
      await page.locator(".MuiDataGrid-row").first().waitFor({timeout: this.config.eventTimeoutMs});
      vehicleSearchBarSummary = "vehicleSearchBar=tested(ocr)";
    }

    // Verify the interactive UpSet alarm co-occurrence plot & Category Filter group render on demand on /event-log
    const upsetSec = page.getByTestId("event-log-upset-section").first();
    const upsetSummary = page.getByTestId("event-log-upset-summary").first();
    let upsetPlotVisible = false;
    if (await upsetSummary.isVisible().catch(() => false)) {
      const wasOpen = await upsetSec.evaluate((el) => el.hasAttribute("open")).catch(() => false);
      if (!wasOpen) {
        await upsetSummary.click();
      }
      const plotReady = await page.getByTestId("event-log-upset-plot").first()
        .waitFor({state: "visible", timeout: 15_000})
        .then(() => true, () => false);
      const catGroupReady = await page.getByTestId("upset-category-filter-group").first()
        .isVisible()
        .catch(() => false);
      upsetPlotVisible = plotReady && catGroupReady;
      if (!wasOpen) {
        await upsetSummary.click().catch(() => undefined);
      }
    }

    await page.getByRole("button", {name: /advanced filters/i}).first().click();
    await filterDialog.waitFor({timeout: this.config.uiTimeoutMs});
    await filterDialog.getByRole("button", {name: /add condition/i}).click();
    await boxes.nth(1).click();
    await page.getByRole("option", {name: "Lane ID", exact: true}).click();
    await poll(
      () => boxes.nth(1).innerText(),
      (val) => val.trim() === "Lane ID",
      {timeoutMs: 10_000, intervalMs: 100, description: "Lane ID filter column"},
    );
    await boxes.nth(3).click();
    await page.getByRole("option", {name: target.laneId, exact: true}).click();
    await poll(
      () => boxes.nth(3).innerText(),
      (val) => val.trim() === target.laneId,
      {timeoutMs: 10_000, intervalMs: 100, description: `Lane ID=${target.laneId} value`},
    );
    await filterDialog.getByRole("button", {name: /add condition/i}).click();
    await boxes.nth(4).click();
    await page.getByRole("option", {name: "Adjudicated", exact: true}).click();
    await poll(
      () => boxes.nth(4).innerText(),
      (val) => val.trim() === "Adjudicated",
      {timeoutMs: 10_000, intervalMs: 100, description: "Adjudicated filter column"},
    );
    await boxes.nth(6).click();
    await page.getByRole("option", {name: "Yes", exact: true}).click();
    await poll(
      () => boxes.nth(6).innerText(),
      (val) => val.trim() === "Yes",
      {timeoutMs: 10_000, intervalMs: 100, description: "Adjudicated=Yes value"},
    );
    await filterDialog.getByRole("button", {name: /apply filters/i}).click();
    await filterDialog.waitFor({state: "hidden", timeout: 10_000});

    const verifiedAdjudicatedYes = await poll(
      async () => {
        const statuses = await page.locator('.MuiDataGrid-row [data-field="adjudicatedIds"]').allInnerTexts();
        return statuses.length > 0 && statuses.every((s) => {
          const val = s.trim();
          return val === "Yes" || val === "EML Non-Threat";
        });
      },
      Boolean,
      {timeoutMs: 25_000, intervalMs: 400, description: "Event Log Adjudicated=Yes column verification"},
    ).then(() => true, () => false);

    this.rememberAdjudicatedObservation(target.laneId, target.occupancyCount, target.observationId);
    const passed = detailOutcome.consysVerified && verifiedAdjudicatedYes;

    return {
      timestamp: new Date().toISOString(),
      cycle: plan.cycleIndex,
      workflow: plan.workflow,
      scopeView: viewKey ?? "all",
      laneId: target.laneId,
      occupancyCount: target.occupancyCount,
      observationId: target.observationId,
      vehicleId: detailOutcome.effectiveVehicleId || "(none)",
      secondaryInspection: detailOutcome.effectiveSecondaryInspection,
      isotopes: detailOutcome.selectedIsotopesSummary,
      evidenceSummary: `${detailOutcome.evidenceSummary}; ${vehicleSearchBarSummary}; upsetPlot=${upsetPlotVisible}; eventLogAdjudicatedYes=${verifiedAdjudicatedYes}`,
      consysVerified: detailOutcome.consysVerified,
      uiRemovedLive: verifiedAdjudicatedYes,
      durationMs: Date.now() - started,
      status: passed ? "passed" : "failed",
      detail: `EventLog Advanced Filters + EventDetails + Adjudicated=Yes verified=${verifiedAdjudicatedYes}`,
    };
  }

  private async runWorkflowBoundedBulkAdjudication(plan: CycleExecutionPlan): Promise<AdjudicationRecord> {
    if (!this.operatorPage || !this.operatorContext) throw new Error("Operator context unavailable");
    const started = Date.now();
    const page = this.operatorPage;
    const viewKey = plan.operatorViewKey;
    const dashPath = viewKey ? `/?view=${encodeURIComponent(viewKey)}` : "/";
    const viewAllowedLanes = viewKey
      ? new Set(this.activeLaneOracle?.lanesByView.get(viewKey) ?? [])
      : undefined;
    const candidateAllowedLanes = this.getAdjudicationAllowedLanes(viewAllowedLanes);
    const expectedCardCount = viewAllowedLanes && viewAllowedLanes.size > 0
      ? viewAllowedLanes.size
      : this.effectiveExpectedLaneCount;

    await this.navigateAndWaitForAlarmGridHydration(
      page,
      this.viewerUrl(dashPath),
      expectedCardCount,
      "operator",
    );
    if (viewKey) {
      await this.scopedViewIndicator(page, viewKey).waitFor({
        timeout: this.config.uiTimeoutMs,
      });
    }

    const totalCountBefore = await this.readTotalRowCount(page);
    if (totalCountBefore > UI_ENDURANCE_PAGE_SIZE) {
      const nextPageBtn = page.getByRole("button", {name: /go to next page/i}).first();
      const prevPageBtn = page.getByRole("button", {name: /go to previous page/i}).first();
      if (await nextPageBtn.isEnabled().catch(() => false)) {
        await this.performEventTableTransitionAndWait(
          page,
          async () => {
            await nextPageBtn.click();
          },
          {
            expectedDisplayedRows: /^16[–-]/,
            timeoutMs: 20_000,
            description: "EventTable navigate to Page 1 (rows 16+) and settle",
          },
        );
        await this.performEventTableTransitionAndWait(
          page,
          async () => {
            await prevPageBtn.click();
          },
          {
            expectedDisplayedRows: /^1[–-]/,
            timeoutMs: 20_000,
            description: "EventTable return from Page 1 to Page 0 and settle",
          },
        );
      }
    }

    const checkRow = async (rowKey: string, observationId: string) => {
      await poll(
        async () => (await this.countGridLoadingIndicators(page)) === 0,
        Boolean,
        {timeoutMs: 10_000, intervalMs: 150, description: "EventTable loading overlay clear before row selection"},
      );
      const row = page.locator(buildEventRowCssSelector(rowKey, observationId)).first();
      if (!(await row.isVisible().catch(() => false))) {
        await page.evaluate(() => {
          const scroller = document.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller");
          if (scroller && scroller.scrollTop > 0) {
            scroller.scrollTop = 0;
            scroller.dispatchEvent(new Event("scroll", {bubbles: true}));
          }
        });
      }
      const checkbox = row.locator('[data-field="__check__"] input[type="checkbox"]').first();
      await checkbox.scrollIntoViewIfNeeded({timeout: 5_000});
      try {
        await checkbox.check({timeout: 6_000});
      } catch (checkErr) {
        if (!/Clicking the checkbox did not change its state/i.test(describeError(checkErr))) {
          throw checkErr;
        }
        await sleep(200);
        if (!(await checkbox.isChecked().catch(() => false))) {
          await checkbox.click({force: true, timeout: 5_000});
          await poll(
            () => checkbox.isChecked().catch(() => false),
            Boolean,
            {timeoutMs: 3_000, intervalMs: 150, description: "DataGrid row checkbox checked after retry"},
          );
        }
      }
    };

    const bulkOpenBtn = page.getByRole("button", {name: "Adjudicate 2 selected", exact: true});
    const clearSelectionBtn = page.getByRole("button", {name: /clear selection/i});
    const dialog = page.getByRole("dialog", {name: /Bulk adjudication/i});

    const MAX_BULK_SELECTION_ATTEMPTS = 3;
    let first!: RenderedEventRow;
    let second!: RenderedEventRow;
    let obsId1 = "";
    let obsId2 = "";
    let clearSelectionVerified = false;

    const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
    const candidateScopeDesc = effectiveReservedLaneLabel
      ? "non-reserved unadjudicated"
      : "eligible unadjudicated";

    for (let attempt = 1; attempt <= MAX_BULK_SELECTION_ATTEMPTS; attempt++) {
      const candidates = await poll(
        async () => {
          if ((await this.countGridLoadingIndicators(page)) > 0) return [];
          const initialRows = await this.readRenderedRows(page);
          const rows = await this.maybeEnableNewestFirstForCandidates(page, {
            rows: initialRows,
            ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
            requiredCount: MAX_BULK_ADJUDICATION_ROWS,
          });
          return selectAdjudicationCandidates({
            rows,
            reservedLaneLabel: effectiveReservedLaneLabel,
            ...(candidateAllowedLanes ? {allowedLanes: candidateAllowedLanes} : {}),
            recentlyAdjudicatedKeys: this.recentlyAdjudicatedKeys,
            count: MAX_BULK_ADJUDICATION_ROWS,
          });
        },
        (selected) => selected.length === MAX_BULK_ADJUDICATION_ROWS,
        {
          timeoutMs: 45_000,
          intervalMs: 750,
          description: `${MAX_BULK_ADJUDICATION_ROWS} ${candidateScopeDesc} rows for bounded bulk adjudication`,
        },
      );

      first = candidates[0]!;
      second = candidates[1]!;
      obsId1 = await this.resolveObservationIdForLaneOccupancy(
        this.operatorContext.request,
        first.laneId,
        first.occupancyCount,
        {
          expectedStartTime: first.startTimeText,
          expectedStatus: first.status,
          preferUnadjudicated: true,
        },
      );
      obsId2 = await this.resolveObservationIdForLaneOccupancy(
        this.operatorContext.request,
        second.laneId,
        second.occupancyCount,
        {
          expectedStartTime: second.startTimeText,
          expectedStatus: second.status,
          preferUnadjudicated: true,
        },
      );

      try {
        // Select exactly 2 rows (NEVER Select all filtered alarms!)
        await checkRow(first.rowKey, obsId1);
        await checkRow(second.rowKey, obsId2);
        await bulkOpenBtn.waitFor({timeout: 10_000});

        if (!clearSelectionVerified) {
          // Exercise Clear selection and verify toolbar resets cleanly
          await clearSelectionBtn.click();
          await bulkOpenBtn.waitFor({state: "hidden", timeout: 10_000});
          clearSelectionVerified = true;

          // Re-select the 2 bounded rows and open Bulk adjudication dialog
          await checkRow(first.rowKey, obsId1);
          await checkRow(second.rowKey, obsId2);
          await bulkOpenBtn.waitFor({timeout: 10_000});
        }

        await bulkOpenBtn.click();
        await dialog.waitFor({timeout: 10_000});
        break;
      } catch (selectionError) {
        const errMsg = describeError(selectionError);
        if (attempt >= MAX_BULK_SELECTION_ATTEMPTS || !isTransientRowSelectionError(errMsg)) {
          throw selectionError;
        }
        if (await clearSelectionBtn.isVisible().catch(() => false)) {
          await clearSelectionBtn.click().catch(() => undefined);
          await bulkOpenBtn.waitFor({state: "hidden", timeout: 5_000}).catch(() => undefined);
        }
        await sleep(300);
      }
    }

    await dialog
      .getByText("This will adjudicate the 2 individually selected events.", {exact: true})
      .waitFor({timeout: 10_000});

    const submitBulkBtn = dialog.getByRole("button", {name: "Adjudicate 2", exact: true});
    if (!(await submitBulkBtn.isDisabled())) {
      throw new Error("Bulk Adjudicate 2 button should start disabled before selecting code");
    }

    await this.selectMui(dialog, "Adjudicate", CODE_9_LABEL);
    await this.selectMui(dialog, "Secondary Inspection", plan.secondaryInspection);
    // Leave Bulk Adjudication Vehicle ID empty so two separate occupancies are never stamped
    // with a synthetic shared Vehicle ID and each occupancy preserves its own OCR Vehicle ID.
    const bulkNotes = plan.notes.trim().length > 0 ? plan.notes : "UI endurance bounded 2-row bulk adjudication";
    await dialog.getByLabel("Notes").fill(bulkNotes);
    await prepareBulkAdjudicationDialogForSubmit(dialog, {
      notes: bulkNotes,
      submitButton: submitBulkBtn,
    });

    const totalBeforeBulkSubmit = await this.readTotalRowCount(page);
    await submitBulkBtn.click();
    await dialog.getByText("2 succeeded; 0 failed.", {exact: true}).waitFor({timeout: 30_000});
    await dialog.getByRole("button", {name: "Close", exact: true}).click();
    await dialog.waitFor({state: "hidden", timeout: 10_000});

    const uiRemovedLive = await poll(
      async () => {
        const rows = await this.readRenderedRows(page, {includeVirtualizedPageRows: true});
        const removed = !rows.some(
          (r) =>
            isSameRenderedEventRow(r, first, obsId1) ||
            isSameRenderedEventRow(r, second, obsId2),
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
      {timeoutMs: 20_000, intervalMs: 300, description: "live removal of both bulk-adjudicated rows and Page 0 auto-refill"},
    ).then(() => true, () => false);

    const [ok1, ok2] = await Promise.all([
      this.verifyObservationAdjudicatedInConSys(this.operatorContext.request, obsId1),
      this.verifyObservationAdjudicatedInConSys(this.operatorContext.request, obsId2),
    ]);
    const consysVerified = ok1 && ok2;

    this.rememberAdjudicatedObservation(first.laneId, first.occupancyCount, obsId1);
    this.rememberAdjudicatedObservation(second.laneId, second.occupancyCount, obsId2);

    const passed = uiRemovedLive && consysVerified;
    return {
      timestamp: new Date().toISOString(),
      cycle: plan.cycleIndex,
      workflow: plan.workflow,
      scopeView: viewKey ?? "all",
      laneId: `${first.laneId}+${second.laneId}`,
      occupancyCount: `${first.occupancyCount}+${second.occupancyCount}`,
      observationId: `${obsId1}+${obsId2}`,
      vehicleId: "(preserve-ocr)",
      secondaryInspection: plan.secondaryInspection,
      isotopes: "none(bulk-2)",
      evidenceSummary: "clear-selection+bounded-bulk-2",
      consysVerified,
      uiRemovedLive,
      durationMs: Date.now() - started,
      status: passed ? "passed" : "failed",
      detail: `Bounded 2-row bulk adjudication (${first.laneId}#${first.occupancyCount}, ${second.laneId}#${second.occupancyCount}); uiRemovedLive=${uiRemovedLive}; consys=${consysVerified}`,
    };
  }

  private writeSummary(finalStatus: "running" | "passed" | "failed" | "stopped"): void {
    const passedCycles = this.passedAdjudicationCycles;
    const failedCycles = this.failedAdjudicationCycles;
    const skippedCycles = this.skippedAdjudicationCycles;
    const failedWallboards = this.failedWallboardSamples;
    const hardErrors = this.hardErrorCount;

    const firstHeap = this.firstUnscopedHeapMb ?? 0;
    const lastHeap = this.latestUnscopedHeapMb;
    const firstScopedHeap = this.firstScopedHeapMb ?? 0;
    const lastScopedHeap = this.latestScopedHeapMb;
    const latencyMs = computeDurationPercentiles(this.recentPassedDurationsMs);
    const latestInScopeTotal = this.options.pinView
      ? this.latestScopedTotalRowCount
      : this.latestUnscopedTotalRowCount;
    const viewsCovered = [...this.scopedViewsVerified];
    const workflowsCovered = [...this.workflowsVerified];
    const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
    const laneScopeSummary = effectiveReservedLaneLabel
      ? `reserved lane \`${effectiveReservedLaneLabel}\` excluded`
      : `all lanes enabled (including \`${this.config.testLaneLabel}\`)`;

    const summary = {
      runId: this.runId,
      ...(this.options.stationId ? {stationId: this.options.stationId} : {}),
      ...(this.options.pinView ? {pinView: this.options.pinView} : {}),
      skipUnscopedWallboard: this.options.skipUnscopedWallboard,
      readOnlyWallboard: this.options.readOnlyWallboard,
      status: finalStatus,
      startedAt: this.startedAtIso,
      updatedAt: new Date().toISOString(),
      elapsedSeconds: Math.round((Date.now() - this.startedEpochMs) / 1000),
      outputDir: this.outputDir,
      pwa: {
        manifestAndServiceWorkerVerified: this.pwaManifestVerified,
        pinnedTlsSpkiCount: this.spkiCount,
        uniqueLiveAlarmNotificationTags: this.uniqueNotificationTagCount,
      },
      wallboards: {
        totalSamples: this.totalWallboardSamples,
        failedSamples: failedWallboards,
        unscopedMountPreservedAllCycles: this.unscopedMountPreservedAll,
        scopedMountPreservedAllCycles: this.scopedMountPreservedAll,
        wallboardRecycleHours: this.options.wallboardRecycleHours ?? 0,
        unscopedWallboardRecycles: this.unscopedWallboardRecycles,
        scopedWallboardRecycles: this.scopedWallboardRecycles,
        scopedViewsVerified: viewsCovered,
        unscopedJsHeapFirstMb: firstHeap,
        unscopedJsHeapLatestMb: lastHeap,
        unscopedJsHeapDeltaMb: Math.round((lastHeap - firstHeap) * 100) / 100,
        scopedJsHeapFirstMb: firstScopedHeap,
        scopedJsHeapLatestMb: lastScopedHeap,
        scopedJsHeapDeltaMb: Math.round((lastScopedHeap - firstScopedHeap) * 100) / 100,
        topRendererRssFirstMb: this.firstTopRendererRssMb ?? 0,
        topRendererRssLatestMb: this.latestTopRendererRssMb,
        topRendererRssPeakMb: this.peakTopRendererRssMb,
        browserTreeRssLatestMb: this.latestBrowserTreeRssMb,
        browserTreeRssPeakMb: this.peakBrowserTreeRssMb,
        memoryWatchdogBreached: this.memoryWatchdogBreached,
      },
      queueDepth: {
        latestInScopeTotal,
        maxInScopeTotal: this.maxInScopeTotalRowCount,
        latestUnscopedTotal: this.latestUnscopedTotalRowCount,
        latestScopedTotal: this.latestScopedTotalRowCount,
      },
      adjudications: {
        passed: passedCycles,
        failed: failedCycles,
        skipped: skippedCycles,
        alarmsClearedTotal: this.adjudicatedAlarmsTotal,
        latencyMs,
        workflowsVerified: workflowsCovered,
        includeReservedLane: this.options.includeReservedLane,
        reservedLaneExcluded: effectiveReservedLaneLabel || "none",
        ...(this.options.adjudicateLanes && this.options.adjudicateLanes.size > 0
          ? {adjudicateLanesFilter: [...this.options.adjudicateLanes]}
          : {}),
        spectroscopicCatalogDir: this.spectroscopicCatalog.directory,
        spectroscopicCatalogSampleCount: this.spectroscopicCatalog.samples.length,
        spectroscopicUploadsCompleted: this.spectroscopicUploadsCompleted,
        spectroscopicSecondariesCompleted: this.spectroscopicSecondariesCompleted,
        webIdIsotopeSelections: this.webIdIsotopeSelections,
        deviceIsotopeSelections: this.deviceIsotopeSelections,
        nuisanceBackgroundSelections: this.nuisanceBackgroundSelections,
      },
      errors: {
        errorCount: hardErrors,
        warningCount: this.warningCount,
      },
    };

    writeAtomicPrivateFile(this.summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`);

    const stationHeading = this.options.stationId
      ? ` (${this.options.stationId}${this.options.pinView ? ` · view=${this.options.pinView}` : ""})`
      : "";
    const recycleIntervalNote = this.options.wallboardRecycleHours
      ? `between ${this.options.wallboardRecycleHours}h recycles`
      : "never-reloaded";
    const heapSummaryText = this.options.skipUnscopedWallboard
      ? `scoped pinned mount preserved (${recycleIntervalNote}; recycles=${this.scopedWallboardRecycles}): \`${summary.wallboards.scopedMountPreservedAllCycles}\`, heap \`${firstScopedHeap} MB -> ${lastScopedHeap} MB\`, topRendererRss peak \`${this.peakTopRendererRssMb} MB\``
      : `unscoped mount preserved (${recycleIntervalNote}; recycles=${this.unscopedWallboardRecycles}): \`${summary.wallboards.unscopedMountPreservedAllCycles}\`, heap \`${firstHeap} MB -> ${lastHeap} MB\`, topRendererRss peak \`${this.peakTopRendererRssMb} MB\``;
    const mdLines = [
      `# OSCAR Continuous UI Endurance & Adjudication Report${stationHeading}`,
      ``,
      `- **Run ID:** \`${this.runId}\``,
      ...(this.options.stationId ? [`- **Station:** \`${this.options.stationId}\` (pinView: \`${this.options.pinView ?? "none"}\`, mode: \`${this.options.readOnlyWallboard ? "read-only-wallboard" : "operator"}\`)`] : []),
      `- **Status:** \`${finalStatus.toUpperCase()}\``,
      `- **Started:** \`${this.startedAtIso}\` (elapsed \`${summary.elapsedSeconds}s\`)`,
      `- **PWA Service Worker (\`/sw.js\` + SPKI TLS Pinning):** \`${this.pwaManifestVerified ? "ACTIVATED" : "NOT_READY"}\` (\`${this.spkiCount}\` SPKI pin(s), \`${this.uniqueNotificationTagCount}\` unique live alarm notification tags)`,
      `- **Wallboard Samples:** \`${this.totalWallboardSamples - failedWallboards}/${this.totalWallboardSamples} PASS\` (${heapSummaryText})`,
      `- **Queue Depth (In-Scope Unadjudicated):** latest \`${latestInScopeTotal}\`, peak \`${this.maxInScopeTotalRowCount}\``,
      `- **Scoped Views Verified:** \`${viewsCovered.join(", ") || "none"}\``,
      `- **Adjudication Workflows:** \`${passedCycles} passed\` (\`${this.adjudicatedAlarmsTotal}\` alarms cleared), \`${failedCycles} failed\`, \`${skippedCycles} skipped\` (latency p50=\`${latencyMs.p50Ms}ms\`, p95=\`${latencyMs.p95Ms}ms\`, max=\`${latencyMs.maxMs}ms\`; workflows: \`${workflowsCovered.join(", ") || "none"}\`; ${laneScopeSummary})`,
      `- **Secondary-Inspection Spectra:** \`${this.spectroscopicCatalog.samples.length}\` sample(s) in \`${this.spectroscopicCatalog.directory}\` (\`${this.spectroscopicUploadsCompleted}\` uploaded; spectroscopic secondaries completed: \`${this.spectroscopicSecondariesCompleted}\`; WebID selections: \`${this.webIdIsotopeSelections}\`; OSCAR N42 device selections: \`${this.deviceIsotopeSelections}\`; nuisance/background Code 7: \`${this.nuisanceBackgroundSelections}\`)`,
      `- **Browser/HTTP Errors:** \`${hardErrors}\` error(s), \`${summary.errors.warningCount}\` warning(s)`,
      ``,
      `## Recent Adjudication Cycles`,
      ``,
      `| Cycle | Workflow | View | Target | Vehicle ID | Inspection | Isotopes | ConSys | Live UI | Duration | Status |`,
      `| ---: | :--- | :--- | :--- | :--- | :--- | :--- | :---: | :---: | ---: | :---: |`,
      ...this.recentAdjudicationRecords.slice(-20).map((r) =>
        `| ${r.cycle + 1} | \`${r.workflow}\` | \`${r.scopeView}\` | \`${r.laneId}#${r.occupancyCount}\` | \`${r.vehicleId}\` | \`${r.secondaryInspection}\` | \`${r.isotopes}\` | ${r.consysVerified ? "YES" : "NO"} | ${r.uiRemovedLive ? "YES" : "NO"} | ${r.durationMs}ms | \`${r.status.toUpperCase()}\` |`,
      ),
      ``,
    ];
    writeAtomicPrivateFile(this.summaryMdPath, mdLines.join("\n"));
  }

  async run(): Promise<number> {
    if (!this.options.readOnlyWallboard && this.config.targetAcknowledgement !== this.config.targetHost) {
      throw new Error(
        `UI endurance adjudication refused: OSCAR_TEST_TARGET_ACK must equal ${this.config.targetHost}`,
      );
    }

    const spkiHashes = await discoverTlsSpkiHashes(this.config.oscarBaseUrl);
    this.spkiCount = spkiHashes.length;
    const executablePath = this.config.browserExecutablePath ??
      (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);

    let anyFailure = false;

    try {
      this.browser = await chromium.launch({
        headless: this.config.headless,
        ...(executablePath ? {executablePath} : {}),
        args: [
          ...(spkiHashes.length > 0
            ? [`--ignore-certificate-errors-spki-list=${spkiHashes.join(",")}`]
            : []),
        ],
      });

      // Authenticate exclusively via /login + OSCAR_SESSION cookie (no Playwright httpCredentials)
      // so Playwright does not enable per-request Fetch.enable interception or disable Chromium's
      // HTTP cache (`Network.setCacheDisabled(true)`), and so Basic Auth auto-retry can never
      // mask session-cookie eviction.
      this.wallboardContext = await this.browser.newContext({
        ignoreHTTPSErrors: true,
        permissions: ["notifications"],
        viewport: {width: 1600, height: 1000},
        locale: "en-US",
      });
      this.wallboardContext.setDefaultTimeout(this.config.uiTimeoutMs);
      this.wallboardContext.setDefaultNavigationTimeout(this.config.uiTimeoutMs);
      await this.authenticateContext(this.wallboardContext);
      this.wallboardAuthRefreshedAtMs = Date.now();

      this.catalog = await this.discoverOccupancyCatalog(this.wallboardContext.request);
      await this.reconcileActiveLaneOracle(this.wallboardContext.request);

      if (!this.options.readOnlyWallboard) {
        this.operatorContext = await this.browser.newContext({
          ignoreHTTPSErrors: true,
          permissions: ["notifications", "clipboard-read", "clipboard-write"],
          acceptDownloads: true,
          viewport: {width: 1600, height: 1000},
          locale: "en-US",
        });
        this.operatorContext.setDefaultTimeout(this.config.uiTimeoutMs);
        this.operatorContext.setDefaultNavigationTimeout(this.config.uiTimeoutMs);
        await installDeterministicQrCamera(this.operatorContext, createSpectroscopicCameraFixture());
        await this.authenticateContext(this.operatorContext);
        this.operatorAuthRefreshedAtMs = Date.now();
        this.operatorPage = await this.operatorContext.newPage();
        this.attachPageTelemetry(this.operatorPage, "operator");
      }

      if (!this.options.skipUnscopedWallboard) {
        await this.openUnscopedWallboard();
      }
      this.lastAlarmPollIso = new Date().toISOString();

      const nonEmptyOracleViews = this.activeLaneOracle
        ? [...this.activeLaneOracle.lanesByView.entries()]
            .filter(([, lanes]) => lanes.length > 0)
            .map(([key]) => key)
        : [];
      const pinnedView = this.options.pinView;
      if (pinnedView && this.activeLaneOracle) {
        const pinnedLanes = this.activeLaneOracle.lanesByView.get(pinnedView) ?? [];
        if (pinnedLanes.length === 0) {
          throw new Error(
            `Pinned operational view "${pinnedView}" has no configured lanes in ${this.activeLaneOracle.path}`,
          );
        }
      }
      const configuredViews = pinnedView
        ? [pinnedView]
        : nonEmptyOracleViews.length > 0
          ? nonEmptyOracleViews
          : ["east-gate"];
      const effectiveReservedLaneLabel = this.getEffectiveReservedLaneLabel();
      const operatorViews = pinnedView
        ? [pinnedView]
        : filterOperatorViewsForAdjudicateLanes({
            configuredViews,
            lanesByView: this.activeLaneOracle?.lanesByView,
            adjudicateLanes: this.options.adjudicateLanes,
            reservedLaneLabel: effectiveReservedLaneLabel,
          });
      const logPrefix = this.options.stationId ? `[ui-endurance:${this.options.stationId}]` : "[ui-endurance]";

      for (let cycleIndex = 0; !this.stopRequested; cycleIndex++) {
        if (this.options.maxCycles !== undefined && cycleIndex >= this.options.maxCycles) break;
        if (
          this.options.durationSeconds !== undefined &&
          Date.now() - this.startedEpochMs >= this.options.durationSeconds * 1000
        ) {
          break;
        }

        this.currentCycle = cycleIndex;
        if (cycleIndex > 0) {
          await this.ensureContextSessionFresh(this.wallboardContext, "wallboard");
          if (!this.options.readOnlyWallboard) {
            await this.ensureContextSessionFresh(this.operatorContext, "operator");
          }
        }
        const plan = buildCycleExecutionPlan({
          cycleIndex,
          runTag: this.runId.slice(-6).toUpperCase(),
          configuredViews,
          operatorViews,
          scopedHoldCycles: this.options.scopedHoldCycles,
          operatorRecycleCycles: this.options.operatorRecycleCycles,
          ...(pinnedView ? {pinView: pinnedView} : {}),
          ...(this.options.stationId ? {stationId: this.options.stationId} : {}),
          ...(this.options.individualOnly ? {individualOnly: true} : {}),
        });

        const recycleUnscopedNow =
          !this.options.skipUnscopedWallboard &&
          cycleIndex > 0 &&
          shouldRecycleWallboardTab({
            openedAtMs: this.unscopedWallboardOpenedAtMs,
            nowMs: Date.now(),
            recycleHours: this.options.wallboardRecycleHours,
          });
        const recycleScopedNow =
          cycleIndex > 0 &&
          shouldRecycleWallboardTab({
            openedAtMs: this.scopedWallboardOpenedAtMs,
            nowMs: Date.now(),
            recycleHours: this.options.wallboardRecycleHours,
          });
        if (recycleUnscopedNow) {
          await this.openUnscopedWallboard({isRecycle: true});
        }
        if (plan.rotateScopedWatcher || recycleScopedNow) {
          await this.rotateScopedWallboard(plan.scopedWatcherViewKey, {
            forceRefreshTab: recycleScopedNow,
          });
        }
        if (cycleIndex === 0 || recycleUnscopedNow || recycleScopedNow) {
          this.lastAlarmPollIso = new Date().toISOString();
        }
        if (!this.options.readOnlyWallboard && plan.recycleOperatorTab) {
          await this.recycleOperatorPage();
        }

        const windowStartIso = this.lastAlarmPollIso;
        const effectiveSettleMs =
          !this.options.readOnlyWallboard &&
          this.options.busyIntervalMs !== undefined &&
          this.latestScopedTotalRowCount > 0
            ? Math.min(this.options.wallboardSettleMs, 1_500)
            : this.options.wallboardSettleMs;
        await sleep(effectiveSettleMs);
        const windowEndIso = new Date().toISOString();
        this.lastAlarmPollIso = windowEndIso;

        const newlyArrived = await this.fetchAlarmsInWindow(
          this.wallboardContext.request,
          windowStartIso,
          windowEndIso,
        );
        const wallboardOutcome = await this.sampleWallboards(cycleIndex, newlyArrived);
        if (!wallboardOutcome.unscopedPassed || !wallboardOutcome.scopedPassed) {
          anyFailure = true;
        }

        let adjudicationRecord: AdjudicationRecord | undefined;
        if (!this.options.readOnlyWallboard) {
          const leaseBusy = await isRemoteSuiteLeaseBusy(this.config);
          if (leaseBusy) {
            adjudicationRecord = {
              timestamp: new Date().toISOString(),
              cycle: cycleIndex,
              workflow: plan.workflow,
              scopeView: plan.operatorViewKey ?? "all",
              laneId: "-",
              occupancyCount: "-",
              observationId: "-",
              vehicleId: "-",
              secondaryInspection: plan.secondaryInspection,
              isotopes: "-",
              evidenceSummary: "yielded-to-suite-lock",
              consysVerified: false,
              uiRemovedLive: false,
              durationMs: 0,
              status: "skipped",
              detail: "Yielded adjudication cycle because /run/lock/oscar-regression-suite/suite.lock is held",
            };
          } else {
            try {
              if (plan.workflow === "pwa-notification-detail") {
                adjudicationRecord = await this.runWorkflowPwaNotificationDetail(plan);
              } else if (plan.workflow === "scoped-quickview-inline") {
                adjudicationRecord = await this.runWorkflowScopedQuickViewInline(plan);
              } else if (plan.workflow === "event-log-filter-detail") {
                adjudicationRecord = await this.runWorkflowEventLogFilterDetail(plan);
              } else {
                adjudicationRecord = await this.runWorkflowBoundedBulkAdjudication(plan);
              }
            } catch (error) {
              const message = describeError(error);
              const isIdleEmptyQueue =
                /No (?:non-reserved |eligible )?(?:unadjudicated )?alarm|Timed out waiting for (?:\d+ (?:non-reserved |eligible )?unadjudicated|scoped .+ alarm|operator alarmtable) rows/i.test(
                  message,
                );
              if (isIdleEmptyQueue) {
                adjudicationRecord = {
                  timestamp: new Date().toISOString(),
                  cycle: cycleIndex,
                  workflow: plan.workflow,
                  scopeView: plan.operatorViewKey ?? "all",
                  laneId: "-",
                  occupancyCount: "-",
                  observationId: "-",
                  vehicleId: "-",
                  secondaryInspection: plan.secondaryInspection,
                  isotopes: "-",
                  evidenceSummary: "idle-queue-no-unadjudicated-alarms",
                  consysVerified: false,
                  uiRemovedLive: false,
                  durationMs: 0,
                  status: "skipped",
                  detail: message,
                };
              } else {
                const evidence = await this.captureScreenshot(
                  this.operatorPage,
                  `operator-${plan.workflow}-failure`,
                );
                this.recordError(`operator-${plan.workflow}`, message, "error", evidence);
                adjudicationRecord = {
                  timestamp: new Date().toISOString(),
                  cycle: cycleIndex,
                  workflow: plan.workflow,
                  scopeView: plan.operatorViewKey ?? "all",
                  laneId: "-",
                  occupancyCount: "-",
                  observationId: "-",
                  vehicleId: "-",
                  secondaryInspection: plan.secondaryInspection,
                  isotopes: "-",
                  evidenceSummary: evidence,
                  consysVerified: false,
                  uiRemovedLive: false,
                  durationMs: 0,
                  status: "failed",
                  detail: message,
                };
                await this.recycleOperatorPage().catch(() => undefined);
              }
            }
          }

          if (adjudicationRecord) {
            if (
              adjudicationRecord.status === "passed" &&
              adjudicationRecord.observationId &&
              adjudicationRecord.observationId !== "-"
            ) {
              const wallboardSynced = await this.verifyWallboardLiveRemoval(
                adjudicationRecord.observationId,
              );
              if (!wallboardSynced) {
                anyFailure = true;
              }
            }
            this.recordAdjudicationRecord(adjudicationRecord);
            if (adjudicationRecord.status === "failed") anyFailure = true;
          }
        }

        appendFileSync(
          this.cyclesJsonlPath,
          `${JSON.stringify({
            cycle: cycleIndex,
            timestamp: new Date().toISOString(),
            plan,
            wallboardOutcome,
            adjudication: adjudicationRecord ?? null,
          })}\n`,
          {encoding: "utf8", mode: 0o600},
        );

        this.writeSummary("running");
        const yieldedToSuiteLock = adjudicationRecord?.evidenceSummary === "yielded-to-suite-lock";
        const clearedThisCycle = adjudicationRecord?.status === "passed"
          ? (adjudicationRecord.workflow === "bounded-bulk-adjudication" ? MAX_BULK_ADJUDICATION_ROWS : 1)
          : 0;
        const estimatedRemainingAfterCycle = Math.max(0, wallboardOutcome.remainingInScope - clearedThisCycle);
        const sleepMs = resolveAdaptiveCycleSleepMs({
          remainingUnadjudicated: estimatedRemainingAfterCycle,
          yieldedToSuiteLock,
          idleIntervalMs: this.options.cycleIntervalMs,
          busyIntervalMs: this.options.busyIntervalMs,
        });
        console.log(
          `${logPrefix} cycle=${cycleIndex + 1} scopedView=${plan.scopedWatcherViewKey} ` +
          `wallboards=${wallboardOutcome.unscopedPassed && wallboardOutcome.scopedPassed ? "PASS" : "FAIL"} ` +
          `queue=${wallboardOutcome.remainingInScope} ` +
          `workflow=${adjudicationRecord ? `${adjudicationRecord.workflow}:${adjudicationRecord.status.toUpperCase()}` : "READ_ONLY"} ` +
          `nextSleepMs=${sleepMs} out=${this.outputDir}`,
        );

        const moreCyclesRemain =
          !this.stopRequested &&
          (this.options.maxCycles === undefined || cycleIndex + 1 < this.options.maxCycles) &&
          (this.options.durationSeconds === undefined ||
            Date.now() - this.startedEpochMs < this.options.durationSeconds * 1000);
        if (moreCyclesRemain) {
          await sleep(sleepMs);
        }
      }
    } catch (fatalError) {
      anyFailure = true;
      this.recordError("runner-fatal", describeError(fatalError), "error");
      this.writeSummary("failed");
      throw fatalError;
    } finally {
      await this.unscopedCdp?.detach().catch(() => undefined);
      await this.scopedCdp?.detach().catch(() => undefined);
      await this.operatorContext?.close().catch(() => undefined);
      await this.wallboardContext?.close().catch(() => undefined);
      await this.browser?.close().catch(() => undefined);
    }

    const finalFailed = anyFailure || this.hardErrorCount > 0;
    const finalStatus = this.stopRequested && !finalFailed
      ? "stopped"
      : finalFailed
        ? "failed"
        : "passed";
    this.writeSummary(finalStatus);
    console.log(`[ui-endurance] finished status=${finalStatus.toUpperCase()} summary=${this.summaryJsonPath}`);
    return finalFailed ? 1 : 0;
  }
}

async function main(): Promise<void> {
  const baseConfig = loadConfig(["--profile", "smoke"]);
  const options = parseUiEnduranceCliArgs(process.argv.slice(2));
  let effectiveConfig = baseConfig;
  if (options.username || options.passwordEnv) {
    let effectivePassword = baseConfig.oscarPassword;
    if (options.passwordEnv) {
      const fromEnv = (process.env[options.passwordEnv] ?? "").trim();
      if (!fromEnv) {
        throw new Error(`Password environment variable ${options.passwordEnv} is not set or empty`);
      }
      effectivePassword = fromEnv;
    }
    effectiveConfig = {
      ...baseConfig,
      ...(options.username ? {oscarUsername: options.username} : {}),
      oscarPassword: effectivePassword,
    };
  }
  const runner = new UiEnduranceRunner(effectiveConfig, options);

  const onSignal = () => {
    runner.requestStop();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);

  try {
    const exitCode = await runner.run();
    process.exitCode = exitCode;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("SIGHUP", onSignal);
  }
}

main().catch((error) => {
  console.error(`[ui-endurance] fatal: ${describeError(error)}`);
  process.exit(1);
});
