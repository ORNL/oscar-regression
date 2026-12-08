import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeHlsSegmentContinuity,
  assessCellularAbrDowngrade,
  assessClickDrivenMapJourney,
  assessDarkModeContrastSweep,
  assessMidStartupAbrStepDown,
  assessSustainedWanHlsPlayback,
  assessViewportSweep,
  assessWanHttpHygiene,
  compositeRgbaOver,
  computeRelativeLuminance,
  computeWcagContrastRatio,
  DARK_MODE_DESKTOP_VIEWPORT,
  DARK_MODE_MAX_SURFACE_LUMINANCE,
  DARK_MODE_MIN_CONTRAST_RATIO,
  DARK_MODE_MOBILE_VIEWPORT,
  detectDuplicateLaneTrendsRequests,
  extractMediaTypeEssence,
  findRenderedUiCorruptionTokens,
  findUncompressedGatewayTargets,
  GATEWAY_GZIP_MIN_BYTES,
  hasCompressedContentEncoding,
  isGatewayGzipTargetPath,
  isHlsManifestUrl,
  isLaneDiagnosticsTrendsUrl,
  isSensorhubPath,
  isValidHlsManifestContentType,
  isValidRfc9110ContentType,
  MAX_MASTER_PLAYLIST_404_RETRIES,
  parseCssColor,
  parseHlsSegmentSample,
  parseHlsSegmentSequence,
  resolveEffectiveBackground,
  resolveWanEmulationProfile,
  WAN_VIDEO_MAX_STARTUP_MS,
  type DarkModeRouteSample,
  type WanHttpResponseSample,
} from "../src/operator-journey-wan-oracle.js";

test("resolveWanEmulationProfile supports defaults, custom bounds, and real-WAN bypass", () => {
  const defaults = resolveWanEmulationProfile({});
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.latencyMs, 150);
  assert.equal(defaults.downloadBytesPerSec, 1_500_000);

  const custom = resolveWanEmulationProfile({
    OSCAR_WAN_LATENCY_MS: "250",
    OSCAR_WAN_DOWN_MBPS: "8",
    OSCAR_WAN_UP_MBPS: "2",
  });
  assert.equal(custom.latencyMs, 250);
  assert.equal(custom.downloadBytesPerSec, 1_000_000);
  assert.equal(custom.uploadBytesPerSec, 250_000);

  const direct = resolveWanEmulationProfile({OSCAR_WAN_EMULATE: "false"});
  assert.equal(direct.enabled, false);
});

test("parseHlsSegmentSequence and analyzeHlsSegmentContinuity detect WAN segment skips like Drew's live28->30 trace", () => {
  assert.equal(parseHlsSegmentSequence("https://hub.example/sensorhub/video-files/lane02/live42.ts?v=1"), 42);
  assert.equal(parseHlsSegmentSequence("https://hub.example/sensorhub/video-files/lane02/live.m3u8"), null);

  const clean = analyzeHlsSegmentContinuity([10, 11, 12, 13, 14, 15]);
  assert.equal(clean.skippedSegmentGaps, 0);
  assert.equal(clean.uniqueCount, 6);

  // Reproduces the exact pre-v4.3.2 WAN skip signature when hls_list_size=2
  const starved = analyzeHlsSegmentContinuity([28, 30, 39, 41, 42, 44]);
  assert.ok(starved.skippedSegmentGaps >= 3);
  assert.ok(starved.skippedTransitions.includes("28->30"));
  assert.ok(starved.skippedTransitions.includes("42->44"));
});

test("assessSustainedWanHlsPlayback passes clean 50s WAN playback and rejects stalls, skips, shallow playlists, or missing no-store", () => {
  const healthy = {
    auditDurationMs: 50_100,
    netPlaybackAdvanceSec: 47.2,
    tsRequestsObserved: 48,
    tsHttpErrorCount: 0,
    manifestHttpErrorCount: 0,
    skippedSegmentGaps: 0,
    postStartPreparingOverlayCount: 0,
    postStartErrorOverlayCount: 0,
    manifestNoStoreObserved: true,
    segmentNoStoreObserved: true,
    maxObservedPlaylistDepth: 6,
    pageErrorCount: 0,
  };
  assert.equal(assessSustainedWanHlsPlayback(healthy).passed, true);
  // Long-GOP cameras (e.g., 12 s GOP -> 4 segments over 50 s) still pass when playback advances smoothly
  assert.equal(assessSustainedWanHlsPlayback({...healthy, tsRequestsObserved: 4}).passed, true);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, tsRequestsObserved: 2}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, skippedSegmentGaps: 1}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, postStartPreparingOverlayCount: 1}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, postStartErrorOverlayCount: 1}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, maxObservedPlaylistDepth: 2}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, segmentNoStoreObserved: false}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...healthy, auditDurationMs: 20_000}).passed, false);
});

test("assessSustainedWanHlsPlayback enforces WAN startup latency and master.m3u8 404 bounds when supplied", () => {
  const base = {
    auditDurationMs: 50_100,
    netPlaybackAdvanceSec: 47.2,
    tsRequestsObserved: 48,
    tsHttpErrorCount: 0,
    manifestHttpErrorCount: 0,
    skippedSegmentGaps: 0,
    postStartPreparingOverlayCount: 0,
    postStartErrorOverlayCount: 0,
    manifestNoStoreObserved: true,
    segmentNoStoreObserved: true,
    maxObservedPlaylistDepth: 6,
    pageErrorCount: 0,
  };

  // Backward-compatible omission does not fail or clutter legacy summaries
  const legacy = assessSustainedWanHlsPlayback(base);
  assert.equal(legacy.passed, true);
  assert.doesNotMatch(legacy.summary, /startupMs=/);
  assert.doesNotMatch(legacy.summary, /master404=/);

  // Fast GOP-seeded WAN startup passes and surfaces startupMs + master404 in summary
  const fast = assessSustainedWanHlsPlayback({...base, startupMs: 1_850, master404Count: 0});
  assert.equal(fast.passed, true);
  assert.match(fast.summary, /startupMs=1850; master404=0;/);

  // Exact inclusive boundaries pass
  assert.equal(
    assessSustainedWanHlsPlayback({
      ...base,
      startupMs: WAN_VIDEO_MAX_STARTUP_MS,
      master404Count: MAX_MASTER_PLAYLIST_404_RETRIES,
    }).passed,
    true,
  );

  // Startup latency regression (e.g. liveSyncDurationCount=3 -> >6s) fails with explicit diagnostic
  const slowStart = assessSustainedWanHlsPlayback({
    ...base,
    startupMs: WAN_VIDEO_MAX_STARTUP_MS + 1,
    master404Count: 0,
  });
  assert.equal(slowStart.passed, false);
  assert.ok(slowStart.failures.some((f) => f.includes(`startupMs=${WAN_VIDEO_MAX_STARTUP_MS + 1} > ${WAN_VIDEO_MAX_STARTUP_MS}`)));
  assert.match(slowStart.summary, new RegExp(`startupMs=${WAN_VIDEO_MAX_STARTUP_MS + 1}; master404=0;`));

  // Multi-second master.m3u8 404 holdback (>2 retries) fails with explicit diagnostic
  const holdback404 = assessSustainedWanHlsPlayback({
    ...base,
    startupMs: 3_200,
    master404Count: MAX_MASTER_PLAYLIST_404_RETRIES + 1,
  });
  assert.equal(holdback404.passed, false);
  assert.ok(holdback404.failures.some((f) => f.includes(`master404Count=${MAX_MASTER_PLAYLIST_404_RETRIES + 1} > ${MAX_MASTER_PLAYLIST_404_RETRIES}`)));
  assert.match(holdback404.summary, new RegExp(`startupMs=3200; master404=${MAX_MASTER_PLAYLIST_404_RETRIES + 1};`));

  // Negative or NaN observations fail cleanly
  assert.equal(assessSustainedWanHlsPlayback({...base, startupMs: -10}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...base, startupMs: Number.NaN}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...base, master404Count: -1}).passed, false);
  assert.equal(assessSustainedWanHlsPlayback({...base, master404Count: Number.NaN}).passed, false);

  // Explicit custom option ceilings are honored
  assert.equal(
    assessSustainedWanHlsPlayback({...base, startupMs: 7_000, master404Count: 3}, {maxStartupMs: 8_000, maxMaster404Retries: 3}).passed,
    true,
  );
  assert.equal(
    assessSustainedWanHlsPlayback({...base, startupMs: 4_000}, {maxStartupMs: 3_000}).passed,
    false,
  );
});

test("findRenderedUiCorruptionTokens catches NaN, undefined, raw URN IDs, and untranslated i18n keys", () => {
  assert.deepEqual(findRenderedUiCorruptionTokens("Lane02 Status: Background · 99.8% uptime"), []);
  assert.deepEqual(
    findRenderedUiCorruptionTokens("Lane urn:ornl:oscar:system:lane02 wear NaN% liveVideoPreparing"),
    ["NaN", "raw-urn", "raw-i18n-key"],
  );
});

test("assessClickDrivenMapJourney and assessViewportSweep enforce live dwell survival and 360px tap targets", () => {
  assert.equal(assessClickDrivenMapJourney({
    dwellMs: 3_010,
    popupSurvivedDwell: true,
    clickedHref: "/lane-view/?name=Lane02",
    clickedLaneName: "Lane02",
    finalUrl: "https://oscar.example/lane-view/?name=Lane02",
  }).passed, true);

  assert.equal(assessClickDrivenMapJourney({
    dwellMs: 3_010,
    popupSurvivedDwell: false,
    clickedHref: null,
    clickedLaneName: null,
    finalUrl: "https://oscar.example/map/",
  }).passed, false);

  assert.equal(assessViewportSweep([
    {label: "phone", width: 360, height: 800, horizontalOverflowPx: 0, mobileLanguageSelectorVisible: true, mobileLanguageSelectorWidth: 44, mobileLanguageSelectorHeight: 44},
    {label: "tablet", width: 768, height: 1024, horizontalOverflowPx: 0},
    {label: "desktop", width: 1280, height: 800, horizontalOverflowPx: 0},
  ]).passed, true);

  assert.equal(assessViewportSweep([
    {label: "phone", width: 360, height: 800, horizontalOverflowPx: 24, mobileLanguageSelectorVisible: false},
    {label: "tablet", width: 768, height: 1024, horizontalOverflowPx: 0},
    {label: "desktop", width: 1280, height: 800, horizontalOverflowPx: 0},
  ]).passed, false);
});

test("parseHlsSegmentSample and analyzeHlsSegmentContinuity isolate ABR tier switches from dropped segments", () => {
  assert.deepEqual(
    parseHlsSegmentSample("https://oscar.example/sensorhub/video-files/streams/c1/live42.ts?v=1"),
    {tier: "live", seq: 42},
  );
  assert.deepEqual(
    parseHlsSegmentSample("https://oscar.example/sensorhub/video-files/streams/c1/low7.ts"),
    {tier: "low", seq: 7},
  );
  assert.equal(parseHlsSegmentSample("https://oscar.example/sensorhub/video-files/streams/c1/master.m3u8"), null);

  // Switching live15 -> low0 -> low1 -> low2 -> live22 -> live23 is a clean ABR switch, not a skip
  const cleanAbr = analyzeHlsSegmentContinuity([
    {tier: "live", seq: 14},
    {tier: "live", seq: 15},
    {tier: "low", seq: 0},
    {tier: "low", seq: 1},
    {tier: "low", seq: 2},
    {tier: "live", seq: 22},
    {tier: "live", seq: 23},
  ]);
  assert.equal(cleanAbr.skippedSegmentGaps, 0);
  assert.equal(cleanAbr.uniqueCount, 7);

  // Intra-tier skips within either live or low are still caught
  const skippedLow = analyzeHlsSegmentContinuity([
    {tier: "live", seq: 15},
    {tier: "low", seq: 0},
    {tier: "low", seq: 2},
  ]);
  assert.equal(skippedLow.skippedSegmentGaps, 1);
  assert.deepEqual(skippedLow.skippedTransitions, ["low:0->2"]);
});

test("assessCellularAbrDowngrade validates dual-stream cellular downgrade and single-stream fallback", () => {
  const healthyDual = {
    dualStreamAvailable: true,
    masterManifestObserved: true,
    lowPlaylistObserved: true,
    lowPlaylistNoStoreObserved: true,
    lowSegmentsObserved: 8,
    lowSegmentNoStoreObserved: true,
    qualitySelectorVisible: true,
    qualityOptionCount: 3,
    manualSelectLowWorked: true,
    manualRestoreAutoWorked: true,
    netPlaybackAdvanceSec: 18.4,
    postStartPreparingOverlayCount: 0,
    postStartErrorOverlayCount: 0,
    pageErrorCount: 0,
  };
  assert.equal(assessCellularAbrDowngrade(healthyDual).passed, true);
  assert.equal(assessCellularAbrDowngrade({...healthyDual, lowPlaylistObserved: false}).passed, false);
  assert.equal(assessCellularAbrDowngrade({...healthyDual, lowSegmentsObserved: 1}).passed, false);
  assert.equal(assessCellularAbrDowngrade({...healthyDual, lowSegmentNoStoreObserved: false}).passed, false);
  assert.equal(assessCellularAbrDowngrade({...healthyDual, qualitySelectorVisible: false}).passed, false);
  assert.equal(assessCellularAbrDowngrade({...healthyDual, postStartPreparingOverlayCount: 1}).passed, false);
  assert.equal(assessCellularAbrDowngrade({...healthyDual, netPlaybackAdvanceSec: 4}).passed, false);

  // Single-stream camera passes cleanly when no error/preparing overlays occur
  assert.equal(assessCellularAbrDowngrade({
    ...healthyDual,
    dualStreamAvailable: false,
    masterManifestObserved: false,
    lowPlaylistObserved: false,
    lowPlaylistNoStoreObserved: false,
    lowSegmentsObserved: 0,
    lowSegmentNoStoreObserved: false,
    qualitySelectorVisible: false,
    qualityOptionCount: 0,
    manualSelectLowWorked: false,
    manualRestoreAutoWorked: false,
  }).passed, true);

  // New ABR/buffering i18n keys are caught if untranslated
  assert.deepEqual(
    findRenderedUiCorruptionTokens("liveVideoBuffering liveVideoQualityAuto"),
    ["raw-i18n-key"],
  );
});

test("assessCellularAbrDowngrade enforces master.m3u8 404 and low-tier HTTP error budgets when supplied", () => {
  const healthyDual = {
    dualStreamAvailable: true,
    masterManifestObserved: true,
    lowPlaylistObserved: true,
    lowPlaylistNoStoreObserved: true,
    lowSegmentsObserved: 8,
    lowSegmentNoStoreObserved: true,
    qualitySelectorVisible: true,
    qualityOptionCount: 3,
    manualSelectLowWorked: true,
    manualRestoreAutoWorked: true,
    netPlaybackAdvanceSec: 18.4,
    postStartPreparingOverlayCount: 0,
    postStartErrorOverlayCount: 0,
    pageErrorCount: 0,
    master404Count: 0,
    lowPlaylistHttpErrorCount: 0,
    lowSegmentHttpErrorCount: 0,
  };

  const clean = assessCellularAbrDowngrade(healthyDual);
  assert.equal(clean.passed, true);
  assert.match(clean.summary, /master404=0/);
  assert.match(clean.summary, /lowM3u8Err=0; lowTsErr=0/);

  assert.equal(
    assessCellularAbrDowngrade({...healthyDual, master404Count: MAX_MASTER_PLAYLIST_404_RETRIES}).passed,
    true,
  );
  const master404Fail = assessCellularAbrDowngrade({
    ...healthyDual,
    master404Count: MAX_MASTER_PLAYLIST_404_RETRIES + 1,
  });
  assert.equal(master404Fail.passed, false);
  assert.ok(master404Fail.failures.some((f) => f.includes("master404Count=")));

  const lowPlaylistErr = assessCellularAbrDowngrade({...healthyDual, lowPlaylistHttpErrorCount: 1});
  assert.equal(lowPlaylistErr.passed, false);
  assert.ok(lowPlaylistErr.failures.some((f) => f.includes("lowPlaylistHttpErrorCount=1 > 0")));

  const lowSegmentErr = assessCellularAbrDowngrade({...healthyDual, lowSegmentHttpErrorCount: 1});
  assert.equal(lowSegmentErr.passed, false);
  assert.ok(lowSegmentErr.failures.some((f) => f.includes("lowSegmentHttpErrorCount=1 > 0")));

  // Single-stream fallback still passes with clean master404Count and rejects excessive master.m3u8 404s
  const singleStreamClean = assessCellularAbrDowngrade({
    ...healthyDual,
    dualStreamAvailable: false,
    masterManifestObserved: false,
    lowPlaylistObserved: false,
    lowPlaylistNoStoreObserved: false,
    lowSegmentsObserved: 0,
    lowSegmentNoStoreObserved: false,
    qualitySelectorVisible: false,
    qualityOptionCount: 0,
    manualSelectLowWorked: false,
    manualRestoreAutoWorked: false,
    master404Count: 0,
  });
  assert.equal(singleStreamClean.passed, true);
  assert.match(singleStreamClean.summary, /mode=single-stream; master404=0/);

  assert.equal(
    assessCellularAbrDowngrade({
      ...healthyDual,
      dualStreamAvailable: false,
      masterManifestObserved: false,
      lowPlaylistObserved: false,
      lowPlaylistNoStoreObserved: false,
      lowSegmentsObserved: 0,
      lowSegmentNoStoreObserved: false,
      qualitySelectorVisible: false,
      qualityOptionCount: 0,
      manualSelectLowWorked: false,
      manualRestoreAutoWorked: false,
      master404Count: MAX_MASTER_PLAYLIST_404_RETRIES + 1,
    }).passed,
    false,
  );
});

test("parseCssColor, compositeRgbaOver, resolveEffectiveBackground, and computeWcagContrastRatio compute exact WCAG 2.1 contrast", () => {
  assert.deepEqual(parseCssColor("#0f172a"), {r: 15, g: 23, b: 42, a: 1});
  assert.deepEqual(parseCssColor("#fff"), {r: 255, g: 255, b: 255, a: 1});
  assert.deepEqual(parseCssColor("rgb(144, 202, 249)"), {r: 144, g: 202, b: 249, a: 1});
  assert.deepEqual(parseCssColor("rgba(15, 23, 42, 0.5)"), {r: 15, g: 23, b: 42, a: 0.5});
  assert.deepEqual(parseCssColor("rgb(15 23 42 / 50%)"), {r: 15, g: 23, b: 42, a: 0.5});
  assert.deepEqual(parseCssColor("transparent"), {r: 0, g: 0, b: 0, a: 0});
  const srgb = parseCssColor("color(srgb 0 0.5 1)");
  assert.ok(srgb);
  assert.ok(Math.abs(srgb.r - 0) < 0.01 && Math.abs(srgb.g - 127.5) < 0.01 && Math.abs(srgb.b - 255) < 0.01);
  assert.equal(parseCssColor(""), null);
  assert.equal(parseCssColor("not-a-color"), null);
  assert.equal(parseCssColor("rgb(300, 0, 0)"), null);

  // Exact WCAG 2.1 extremes
  assert.ok(Math.abs(computeWcagContrastRatio("#ffffff", "#000000") - 21) < 0.01);
  assert.ok(Math.abs(computeWcagContrastRatio("#121212", "#121212") - 1) < 0.01);

  // v4.3.5 Leaflet dark-mode .popup-button defect: #0078a8 on #0f172a (~3.6:1) fails WCAG AA (< 4.5:1)
  const failingLeafletRatio = computeWcagContrastRatio("#0078a8", "#0f172a");
  assert.ok(failingLeafletRatio > 3.4 && failingLeafletRatio < 3.8, `expected ~3.6:1, got ${failingLeafletRatio}`);
  assert.ok(failingLeafletRatio < DARK_MODE_MIN_CONTRAST_RATIO);

  // v4.3.6 fixed dark-mode .popup-button: #90caf9 on #0f172a (~10.2:1) passes WCAG AA (>= 4.5:1)
  const passingLeafletRatio = computeWcagContrastRatio("#90caf9", "#0f172a");
  assert.ok(passingLeafletRatio > 10.0 && passingLeafletRatio < 10.4, `expected ~10.2:1, got ${passingLeafletRatio}`);
  assert.ok(passingLeafletRatio >= DARK_MODE_MIN_CONTRAST_RATIO);

  // Dark surface luminance checks (< 0.15)
  assert.ok(computeRelativeLuminance("#0f172a") < DARK_MODE_MAX_SURFACE_LUMINANCE);
  assert.ok(computeRelativeLuminance("#121212") < DARK_MODE_MAX_SURFACE_LUMINANCE);
  assert.ok(computeRelativeLuminance("#1e293b") < DARK_MODE_MAX_SURFACE_LUMINANCE);
  assert.ok(computeRelativeLuminance("#ffffff") >= DARK_MODE_MAX_SURFACE_LUMINANCE);
  assert.ok(computeRelativeLuminance("#fffcfd") >= DARK_MODE_MAX_SURFACE_LUMINANCE);

  // Alpha compositing stack: transparent element inherits opaque dark ancestor
  const effectiveDark = resolveEffectiveBackground(["rgba(0, 0, 0, 0)", "rgb(15, 23, 42)", "rgb(18, 18, 18)"]);
  assert.deepEqual(effectiveDark, {r: 15, g: 23, b: 42, a: 1});
  assert.ok(computeRelativeLuminance(effectiveDark) < DARK_MODE_MAX_SURFACE_LUMINANCE);

  // All-transparent stack falls back to light canvas so unstyled dark mode fails surface luminance
  const unstyled = resolveEffectiveBackground(["rgba(0, 0, 0, 0)", "transparent"]);
  assert.ok(computeRelativeLuminance(unstyled) >= DARK_MODE_MAX_SURFACE_LUMINANCE);

  // Semi-transparent overlay over dark surface composites cleanly
  const blended = compositeRgbaOver({r: 255, g: 255, b: 255, a: 0.5}, {r: 0, g: 0, b: 0, a: 1});
  assert.ok(Math.abs(blended.r - 127.5) < 0.01 && blended.a === 1);
  assert.ok(Number.isNaN(computeWcagContrastRatio("bogus", "#0f172a")));
});

test("assessDarkModeContrastSweep passes clean desktop+412x915 dark sweep and rejects low popup contrast, light surfaces, or mobile overflow", () => {
  const buildHealthyRoutes = (): DarkModeRouteSample[] => {
    const routes = ["/", "/map", "/event-log/", "/lane-view/", "/health"];
    const out: DarkModeRouteSample[] = [];
    for (const vp of [
      {label: "desktop" as const, width: DARK_MODE_DESKTOP_VIEWPORT.width, height: DARK_MODE_DESKTOP_VIEWPORT.height},
      {label: "mobile" as const, width: DARK_MODE_MOBILE_VIEWPORT.width, height: DARK_MODE_MOBILE_VIEWPORT.height},
    ]) {
      for (const route of routes) {
        out.push({
          route,
          viewportLabel: vp.label,
          width: vp.width,
          height: vp.height,
          surfaceBackgroundStack: ["rgba(0, 0, 0, 0)", "rgb(18, 18, 18)"],
          horizontalOverflowPx: 0,
          ...(route === "/map"
            ? {
                mapPopupButton: {
                  found: true,
                  foregroundColor: "rgb(144, 202, 249)", // #90caf9
                  backgroundStack: ["rgb(15, 23, 42)", "rgb(30, 41, 59)"], // #0f172a on #1e293b
                  popupSurfaceBackgroundStack: ["rgb(30, 41, 59)", "rgb(18, 18, 18)"],
                },
              }
            : {}),
          corruptionTokens: [],
        });
      }
    }
    return out;
  };

  const clean = assessDarkModeContrastSweep({
    routes: buildHealthyRoutes(),
    pageErrorCount: 0,
    http5xxCount: 0,
  });
  assert.equal(clean.passed, true);
  assert.match(clean.summary, /routes=10 \(desktop=5, mobile=5\)/);
  assert.match(clean.summary, /minPopupContrast=10\.20:1/);
  assert.match(clean.summary, /maxMobileOverflow=0px/);

  // Regressed Leaflet popup button color (#0078a8 on #0f172a -> ~3.61:1 < 4.5:1) fails
  const badPopupColorRoutes = buildHealthyRoutes();
  badPopupColorRoutes[1]!.mapPopupButton!.foregroundColor = "#0078a8";
  const badPopupContrast = assessDarkModeContrastSweep({
    routes: badPopupColorRoutes,
    pageErrorCount: 0,
    http5xxCount: 0,
  });
  assert.equal(badPopupContrast.passed, false);
  assert.ok(badPopupContrast.failures.some((f) => f.includes("popup-button contrast=") && f.includes("< 4.5:1")));

  // Regressed light-mode popup button surface (#fffcfd) fails dark surface luminance (< 0.15)
  const lightPopupRoutes = buildHealthyRoutes();
  lightPopupRoutes[1]!.mapPopupButton!.backgroundStack = ["#fffcfd", "#ffffff"];
  const lightPopupFail = assessDarkModeContrastSweep({
    routes: lightPopupRoutes,
    pageErrorCount: 0,
    http5xxCount: 0,
  });
  assert.equal(lightPopupFail.passed, false);
  assert.ok(lightPopupFail.failures.some((f) => f.includes("popup-button dark surface luminance=")));

  // Regressed light-mode body surface fails dark surface luminance (< 0.15)
  const lightBodyRoutes = buildHealthyRoutes();
  lightBodyRoutes[0]!.surfaceBackgroundStack = ["rgb(255, 255, 255)"];
  const lightBodyFail = assessDarkModeContrastSweep({
    routes: lightBodyRoutes,
    pageErrorCount: 0,
    http5xxCount: 0,
  });
  assert.equal(lightBodyFail.passed, false);
  assert.ok(lightBodyFail.failures.some((f) => f.includes("dark surface luminance=")));

  // Mobile 412x915 horizontal overflow > 2px fails (while <= 2px passes)
  const overflowRoutes = buildHealthyRoutes();
  overflowRoutes[7]!.horizontalOverflowPx = 18; // mobile /event-log/
  const overflowFail = assessDarkModeContrastSweep({
    routes: overflowRoutes,
    pageErrorCount: 0,
    http5xxCount: 0,
  });
  assert.equal(overflowFail.passed, false);
  assert.ok(overflowFail.failures.some((f) => f.includes("horizontalOverflowPx=18 > 2")));

  const toleranceRoutes = buildHealthyRoutes();
  toleranceRoutes[7]!.horizontalOverflowPx = 2;
  assert.equal(
    assessDarkModeContrastSweep({routes: toleranceRoutes, pageErrorCount: 0, http5xxCount: 0}).passed,
    true,
  );
});

test("isValidRfc9110ContentType and isValidHlsManifestContentType reject literal 'auto', empty strings, and octet-stream", () => {
  assert.equal(isValidRfc9110ContentType("application/json; charset=utf-8"), true);
  assert.equal(isValidRfc9110ContentType("application/vnd.apple.mpegurl"), true);
  assert.equal(isValidRfc9110ContentType("application/swe+json"), true);
  assert.equal(isValidRfc9110ContentType("application/om+json; charset=UTF-8"), true);
  assert.equal(isValidRfc9110ContentType("video/mp2t"), true);
  assert.equal(isValidRfc9110ContentType("text/plain"), true);

  assert.equal(isValidRfc9110ContentType("auto"), false);
  assert.equal(isValidRfc9110ContentType("auto; charset=utf-8"), false);
  assert.equal(isValidRfc9110ContentType(""), false);
  assert.equal(isValidRfc9110ContentType("   "), false);
  assert.equal(isValidRfc9110ContentType("application/"), false);
  assert.equal(isValidRfc9110ContentType("/json"), false);
  assert.equal(isValidRfc9110ContentType("application/json garbage"), false);
  assert.equal(isValidRfc9110ContentType(null), false);
  assert.equal(isValidRfc9110ContentType(undefined), false);

  assert.equal(extractMediaTypeEssence("Application/VND.Apple.MpegURL; charset=utf-8"), "application/vnd.apple.mpegurl");
  assert.equal(isValidHlsManifestContentType("application/vnd.apple.mpegurl"), true);
  assert.equal(isValidHlsManifestContentType("application/vnd.apple.mpegurl; charset=utf-8"), true);
  assert.equal(isValidHlsManifestContentType("application/octet-stream"), false);
  assert.equal(isValidHlsManifestContentType("application/x-mpegurl"), false);
  assert.equal(isValidHlsManifestContentType("auto"), false);
  assert.equal(isValidHlsManifestContentType(""), false);
});

test("detectDuplicateLaneTrendsRequests, findUncompressedGatewayTargets, and assessWanHttpHygiene enforce MIME, gzip, single trends, and reload hygiene", () => {
  assert.equal(isSensorhubPath("https://oscar.example/sensorhub/api/datastreams/ds1/schema"), true);
  assert.equal(isSensorhubPath("https://oscar.example/lane-view/?name=Lane05"), false);
  assert.equal(isHlsManifestUrl("https://oscar.example/sensorhub/video-files/streams/c1/low.m3u8?v=1"), true);
  assert.equal(isHlsManifestUrl("https://oscar.example/sensorhub/video-files/streams/c1/low0.ts"), false);
  assert.equal(isGatewayGzipTargetPath("https://oscar.example/sensorhub/api/datastreams/abc123/schema"), true);
  assert.equal(isGatewayGzipTargetPath("https://oscar.example/sensorhub/oscar/diagnostics/lanes/Lane05/trends?days=30"), true);
  assert.equal(isGatewayGzipTargetPath("https://oscar.example/sensorhub/oscar/diagnostics/host/trends?days=30"), true);
  assert.equal(isGatewayGzipTargetPath("https://oscar.example/sensorhub/video-files/streams/c1/live0.ts"), false);
  assert.equal(isLaneDiagnosticsTrendsUrl("https://oscar.example/sensorhub/oscar/diagnostics/lanes/Lane05/trends?days=30"), true);
  assert.equal(isLaneDiagnosticsTrendsUrl("https://oscar.example/sensorhub/oscar/diagnostics/lanes/urn%3Aornl%3Aoscar%3Asystem%3Alane05/trends?days=30"), true);
  assert.equal(isLaneDiagnosticsTrendsUrl("https://oscar.example/sensorhub/oscar/diagnostics/host/trends?days=30"), false);

  assert.equal(hasCompressedContentEncoding("gzip"), true);
  assert.equal(hasCompressedContentEncoding("br"), true);
  assert.equal(hasCompressedContentEncoding("zstd"), true);
  assert.equal(hasCompressedContentEncoding("identity, gzip"), true);
  assert.equal(hasCompressedContentEncoding(""), false);
  assert.equal(hasCompressedContentEncoding("identity"), false);
  assert.equal(hasCompressedContentEncoding(undefined), false);

  // Duplicate trends detector catches exact v4.3.5 label -> URN double-fetch bug
  const singleTrend = detectDuplicateLaneTrendsRequests([
    {url: "https://oscar.example/sensorhub/oscar/diagnostics/lanes/Lane05/trends?days=30", status: 200},
    {url: "https://oscar.example/sensorhub/api/datastreams/ds1/schema", status: 200},
  ]);
  assert.equal(singleTrend.count, 1);
  assert.equal(singleTrend.duplicate, false);

  const dupTrend = detectDuplicateLaneTrendsRequests([
    {url: "https://oscar.example/sensorhub/oscar/diagnostics/lanes/Lane05/trends?days=30", status: 200},
    {url: "https://oscar.example/sensorhub/oscar/diagnostics/lanes/urn%3Aornl%3Aoscar%3Asystem%3Alane05/trends?days=30", status: 200},
  ]);
  assert.equal(dupTrend.count, 2);
  assert.equal(dupTrend.duplicate, true);

  // Gateway gzip detector enforces >= 1024B HTTPS schemas & trends, skips < 1024B and cached/HTTP responses
  const gzipViolations = findUncompressedGatewayTargets([
    {
      url: "https://oscar.example/sensorhub/api/datastreams/ds1/schema",
      status: 200,
      contentType: "application/swe+json",
      contentEncoding: "gzip",
      uncompressedBytes: 3_400,
      wireBytes: 620,
    },
    {
      url: "https://oscar.example/sensorhub/api/datastreams/ds2/schema",
      status: 200,
      contentType: "application/swe+json",
      contentEncoding: "",
      uncompressedBytes: GATEWAY_GZIP_MIN_BYTES - 1,
      wireBytes: GATEWAY_GZIP_MIN_BYTES - 1,
    },
    {
      url: "https://oscar.example/sensorhub/api/datastreams/ds3/schema",
      status: 200,
      contentType: "auto",
      contentEncoding: "",
      uncompressedBytes: 2_800,
      wireBytes: 2_800,
    },
    {
      url: "https://oscar.example/sensorhub/oscar/diagnostics/lanes/Lane05/trends?days=30",
      status: 200,
      contentType: "application/json",
      contentEncoding: "",
      wireBytes: 362_600,
    },
    {
      url: "http://127.0.0.1:8181/sensorhub/api/datastreams/ds4/schema",
      status: 200,
      contentType: "application/swe+json",
      contentEncoding: "",
      uncompressedBytes: 4_000,
    },
  ]);
  assert.equal(gzipViolations.length, 2);
  assert.ok(gzipViolations.some((v) => v.url.includes("/ds3/schema")));
  assert.ok(gzipViolations.some((v) => v.url.includes("/Lane05/trends")));

  const healthyInitial: WanHttpResponseSample[] = [
    {
      url: "https://oscar.example/sensorhub/api/datastreams/ds1/schema",
      status: 200,
      contentType: "application/swe+json",
      contentEncoding: "gzip",
      uncompressedBytes: 2_450,
      wireBytes: 540,
    },
    {
      url: "https://oscar.example/sensorhub/oscar/diagnostics/lanes/Lane05/trends?days=30",
      status: 200,
      contentType: "application/json; charset=utf-8",
      contentEncoding: "gzip",
      uncompressedBytes: 362_600,
      wireBytes: 18_400,
    },
    {
      url: "https://oscar.example/sensorhub/video-files/streams/cam1/master.m3u8",
      status: 200,
      contentType: "application/vnd.apple.mpegurl",
      contentEncoding: "",
      uncompressedBytes: 260,
    },
    {
      url: "https://oscar.example/sensorhub/video-files/streams/cam1/low.m3u8",
      status: 200,
      contentType: "application/vnd.apple.mpegurl",
      contentEncoding: "",
      uncompressedBytes: 310,
    },
  ];

  const cleanHygiene = assessWanHttpHygiene({
    initialResponses: healthyInitial,
    initialPageErrorCount: 0,
    initialHttp5xxCount: 0,
    reloadCompleted: true,
    reloadResponses: healthyInitial,
    reloadPageErrorCount: 0,
    reloadHttp5xxCount: 0,
    reloadMetadataErrorCount: 0,
  });
  assert.equal(cleanHygiene.passed, true);
  assert.match(cleanHygiene.summary, /invalidCT=0; m3u8=4\(badMime=0\); gzipChecked=4\(uncompressed=0\); directTrends=1; reloadOk=true/);

  // Catches literal Content-Type: auto on ConSys schema
  const autoCtFail = assessWanHttpHygiene({
    initialResponses: [
      {...healthyInitial[0]!, contentType: "auto", contentEncoding: ""},
      ...healthyInitial.slice(1),
    ],
    initialPageErrorCount: 0,
    initialHttp5xxCount: 0,
    reloadCompleted: true,
    reloadPageErrorCount: 0,
    reloadHttp5xxCount: 0,
    reloadMetadataErrorCount: 0,
  });
  assert.equal(autoCtFail.passed, false);
  assert.ok(autoCtFail.failures.some((f) => f.includes('invalid /sensorhub/ Content-Type') && f.includes('"auto"')));
  assert.ok(autoCtFail.failures.some((f) => f.includes("uncompressed HTTPS gateway responses")));

  // Catches low.m3u8 emitted as application/octet-stream
  const badM3u8Fail = assessWanHttpHygiene({
    initialResponses: [
      ...healthyInitial.slice(0, 3),
      {...healthyInitial[3]!, contentType: "application/octet-stream"},
    ],
    initialPageErrorCount: 0,
    initialHttp5xxCount: 0,
    reloadCompleted: true,
    reloadPageErrorCount: 0,
    reloadHttp5xxCount: 0,
    reloadMetadataErrorCount: 0,
  });
  assert.equal(badM3u8Fail.passed, false);
  assert.ok(badM3u8Fail.failures.some((f) => f.includes('invalid .m3u8 Content-Type') && f.includes("application/octet-stream")));

  // Catches duplicate label -> URN /diagnostics/lanes/.../trends fetch on direct load
  const dupTrendsFail = assessWanHttpHygiene({
    initialResponses: [
      ...healthyInitial,
      {
        url: "https://oscar.example/sensorhub/oscar/diagnostics/lanes/urn%3Aornl%3Aoscar%3Asystem%3Alane05/trends?days=30",
        status: 200,
        contentType: "application/json",
        contentEncoding: "gzip",
        uncompressedBytes: 362_600,
        wireBytes: 18_400,
      },
    ],
    initialPageErrorCount: 0,
    initialHttp5xxCount: 0,
    reloadCompleted: true,
    reloadPageErrorCount: 0,
    reloadHttp5xxCount: 0,
    reloadMetadataErrorCount: 0,
  });
  assert.equal(dupTrendsFail.passed, false);
  assert.ok(dupTrendsFail.failures.some((f) => f.includes("duplicate /diagnostics/lanes/.../trends") && f.includes("count=2 > 1")));

  // Catches reload-cache metadata hydration failure
  const reloadFail = assessWanHttpHygiene({
    initialResponses: healthyInitial,
    initialPageErrorCount: 0,
    initialHttp5xxCount: 0,
    reloadCompleted: true,
    reloadPageErrorCount: 0,
    reloadHttp5xxCount: 0,
    reloadMetadataErrorCount: 2,
  });
  assert.equal(reloadFail.passed, false);
  assert.ok(reloadFail.failures.some((f) => f.includes("reloadMetadataErrorCount=2 > 0")));
});

test("assessMidStartupAbrStepDown validates dual-stream and single-stream continuity and catches readyState=4/paused=true wedge", () => {
  const healthyDual = {
    dualStreamLane: true,
    stepDownTriggered: true,
    startupSucceeded: true,
    finalPaused: false,
    finalReadyState: 4,
    wedgedReadyState4PausedSamples: 0,
    observationDurationMs: 8_050,
    netPlaybackAdvanceSec: 7.4,
    lowPlaylistObserved: true,
    lowSegmentsObserved: 3,
    fatalErrorOverlayCount: 0,
    pageErrorCount: 0,
    http5xxCount: 0,
  };
  const passDual = assessMidStartupAbrStepDown(healthyDual);
  assert.equal(passDual.passed, true);
  assert.match(passDual.summary, /mode=dual-stream; stepDown=true; started=true; paused=false; readyState=4; wedged4Paused=0/);

  // Single-stream camera passes cleanly under the exact same mid-startup drop (never skips),
  // including when a ~2.2 Mbps single-tier stream under 1.2 Mbps throttling advances ~2.7s/8s
  // without wedging or throwing errors.
  const passSingle = assessMidStartupAbrStepDown({
    ...healthyDual,
    dualStreamLane: false,
    lowPlaylistObserved: false,
    lowSegmentsObserved: 0,
    netPlaybackAdvanceSec: 2.7,
  });
  assert.equal(passSingle.passed, true);
  assert.match(passSingle.summary, /mode=single-stream;/);
  const failSingleStalled = assessMidStartupAbrStepDown({
    ...healthyDual,
    dualStreamLane: false,
    lowPlaylistObserved: false,
    lowSegmentsObserved: 0,
    netPlaybackAdvanceSec: 0.5,
  });
  assert.equal(failSingleStalled.passed, false);
  assert.ok(failSingleStalled.failures.some((f) => f.includes("netPlaybackAdvanceSec=0.5 < 1.5")));

  // Exact v4.3.5 High -> Low startup wedge: readyState=4, paused=true, 0s advance
  const wedged = assessMidStartupAbrStepDown({
    ...healthyDual,
    startupSucceeded: false,
    finalPaused: true,
    finalReadyState: 4,
    wedgedReadyState4PausedSamples: 8,
    netPlaybackAdvanceSec: 0,
  });
  assert.equal(wedged.passed, false);
  assert.ok(wedged.failures.some((f) => f.includes("wedgedReadyState4PausedSamples=8 > 0")));
  assert.ok(wedged.failures.some((f) => f.includes("video ended paused")));
  assert.ok(wedged.failures.some((f) => f.includes("netPlaybackAdvanceSec=0.0 < 4")));

  // Step-down never triggered or fatal overlay fails cleanly
  assert.equal(assessMidStartupAbrStepDown({...healthyDual, stepDownTriggered: false}).passed, false);
  assert.equal(assessMidStartupAbrStepDown({...healthyDual, fatalErrorOverlayCount: 1}).passed, false);
  assert.equal(assessMidStartupAbrStepDown({...healthyDual, finalReadyState: 1}).passed, false);
  assert.equal(assessMidStartupAbrStepDown({...healthyDual, pageErrorCount: 1}).passed, false);
  assert.equal(assessMidStartupAbrStepDown({...healthyDual, http5xxCount: 1}).passed, false);
});
