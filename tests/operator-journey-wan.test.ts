import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeHlsSegmentContinuity,
  assessCellularAbrDowngrade,
  assessClickDrivenMapJourney,
  assessSustainedWanHlsPlayback,
  assessViewportSweep,
  findRenderedUiCorruptionTokens,
  MAX_MASTER_PLAYLIST_404_RETRIES,
  parseHlsSegmentSample,
  parseHlsSegmentSequence,
  resolveWanEmulationProfile,
  WAN_VIDEO_MAX_STARTUP_MS,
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
