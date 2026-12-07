import {
  assessMapPopupLaneNavigation,
  LIVE_HLS_MIN_PLAYLIST_SEGMENTS,
  MAX_MASTER_PLAYLIST_404_RETRIES,
  WAN_VIDEO_MAX_STARTUP_MS,
} from "./coverage-oracles.js";

export {MAX_MASTER_PLAYLIST_404_RETRIES, WAN_VIDEO_MAX_STARTUP_MS};

export const OPERATOR_JOURNEY_WAN_DEFAULT_LATENCY_MS = 150;
export const OPERATOR_JOURNEY_WAN_DEFAULT_DOWN_MBPS = 12;
export const OPERATOR_JOURNEY_WAN_DEFAULT_UP_MBPS = 5;
export const OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS = 48_000;
export const OPERATOR_JOURNEY_HLS_MIN_ADVANCE_SEC = 30;
export const OPERATOR_JOURNEY_POPUP_DWELL_MS = 3_000;
export const OPERATOR_JOURNEY_HEALTH_DWELL_MS = 2_000;
export const CELLULAR_ABR_LATENCY_MS = 180;
export const CELLULAR_ABR_DOWN_MBPS = 1.2;
export const CELLULAR_ABR_UP_MBPS = 0.5;
export const CELLULAR_ABR_AUDIT_MS = 26_000;
export const CELLULAR_ABR_MIN_ADVANCE_SEC = 10;

export interface WanEmulationProfile {
  enabled: boolean;
  latencyMs: number;
  downloadBytesPerSec: number;
  uploadBytesPerSec: number;
}

export function resolveWanEmulationProfile(env: NodeJS.ProcessEnv = process.env): WanEmulationProfile {
  const rawEnabled = (env.OSCAR_WAN_EMULATE ?? "true").trim().toLowerCase();
  const enabled = !["0", "false", "no", "off", "disabled"].includes(rawEnabled);
  const parsePositive = (raw: string | undefined, fallback: number): number => {
    if (!raw || raw.trim().length === 0) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  const latencyMs = parsePositive(env.OSCAR_WAN_LATENCY_MS, OPERATOR_JOURNEY_WAN_DEFAULT_LATENCY_MS);
  const downMbps = parsePositive(env.OSCAR_WAN_DOWN_MBPS, OPERATOR_JOURNEY_WAN_DEFAULT_DOWN_MBPS);
  const upMbps = parsePositive(env.OSCAR_WAN_UP_MBPS, OPERATOR_JOURNEY_WAN_DEFAULT_UP_MBPS);
  return {
    enabled,
    latencyMs,
    downloadBytesPerSec: Math.round((downMbps * 1_000_000) / 8),
    uploadBytesPerSec: Math.round((upMbps * 1_000_000) / 8),
  };
}

export interface HlsSegmentSample {
  tier: string;
  seq: number;
}

/**
 * Extracts variant tier prefix + trailing numeric sequence index from live HLS transport
 * segment URLs (e.g. `live42.ts` -> `{tier: "live", seq: 42}`, `low7.ts` -> `{tier: "low", seq: 7}`).
 */
export function parseHlsSegmentSample(url: string): HlsSegmentSample | null {
  const clean = url.split("?")[0] ?? url;
  const match = clean.match(/(?:^|\/)([a-z0-9_-]*?)(\d+)\.ts$/i);
  if (!match?.[2]) return null;
  const seq = Number.parseInt(match[2], 10);
  if (!Number.isSafeInteger(seq) || seq < 0) return null;
  const tier = (match[1] ?? "").toLowerCase() || "default";
  return {tier, seq};
}

/** Extracts trailing numeric sequence index from live HLS transport segment URLs (e.g. live42.ts -> 42). */
export function parseHlsSegmentSequence(url: string): number | null {
  return parseHlsSegmentSample(url)?.seq ?? null;
}

export interface HlsSequenceContinuitySummary {
  uniqueCount: number;
  skippedSegmentGaps: number;
  maxGap: number;
  skippedTransitions: string[];
}

/**
 * Evaluates consecutive `.ts` segment downloads for dropped/skipped sequence numbers
 * (e.g. live28.ts -> live30.ts, the exact WAN starvation signature when hls_list_size=2).
 *
 * When tier-tagged {@link HlsSegmentSample} entries are supplied, transitions across ABR tiers
 * (e.g. `live15.ts` -> `low0.ts` or `low8.ts` -> `live22.ts`) reset the active-tier cursor so an
 * intentional ABR quality switch is never miscounted as a dropped segment, while intra-tier skips
 * (e.g. `live28` -> `live30` or `low4` -> `low6`) are still flagged.
 */
export function analyzeHlsSegmentContinuity(
  sequences: readonly (number | HlsSegmentSample)[],
): HlsSequenceContinuitySummary {
  const unique = new Set<string>();
  let prevTier: string | null = null;
  let prevSeq: number | null = null;
  let skippedSegmentGaps = 0;
  let maxGap = 0;
  const skippedTransitions: string[] = [];

  for (const item of sequences) {
    const tier = typeof item === "number" ? "default" : (item.tier || "default");
    const seq = typeof item === "number" ? item : item.seq;
    if (!Number.isSafeInteger(seq) || seq < 0) continue;
    unique.add(`${tier}:${seq}`);
    if (prevSeq !== null && prevTier === tier && seq > prevSeq + 1) {
      const missed = seq - prevSeq - 1;
      skippedSegmentGaps += missed;
      if (missed > maxGap) maxGap = missed;
      if (skippedTransitions.length < 6) {
        skippedTransitions.push(
          tier === "default" ? `${prevSeq}->${seq}` : `${tier}:${prevSeq}->${seq}`,
        );
      }
    }
    prevTier = tier;
    prevSeq = seq;
  }

  return {
    uniqueCount: unique.size,
    skippedSegmentGaps,
    maxGap,
    skippedTransitions,
  };
}

export interface SustainedWanHlsObservation {
  auditDurationMs: number;
  netPlaybackAdvanceSec: number;
  tsRequestsObserved: number;
  tsHttpErrorCount: number;
  manifestHttpErrorCount: number;
  skippedSegmentGaps: number;
  postStartPreparingOverlayCount: number;
  postStartErrorOverlayCount: number;
  manifestNoStoreObserved: boolean;
  segmentNoStoreObserved: boolean;
  maxObservedPlaylistDepth: number;
  pageErrorCount: number;
  /** Optional cold-start latency (ms) from lane video wait start until ready & preparing hidden. */
  startupMs?: number;
  /** Optional count of HTTP 404 responses on `master.m3u8` during startup and playback. */
  master404Count?: number;
}

export interface OracleAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export function assessSustainedWanHlsPlayback(
  obs: SustainedWanHlsObservation,
  options?: {
    maxStartupMs?: number;
    maxMaster404Retries?: number;
  },
): OracleAssessment {
  const maxStartupMs = options?.maxStartupMs ?? WAN_VIDEO_MAX_STARTUP_MS;
  const maxMaster404Retries = options?.maxMaster404Retries ?? MAX_MASTER_PLAYLIST_404_RETRIES;
  const failures: string[] = [];
  if (obs.startupMs !== undefined) {
    if (!Number.isFinite(obs.startupMs) || obs.startupMs < 0) {
      failures.push(`startupMs=${obs.startupMs} invalid`);
    } else if (obs.startupMs > maxStartupMs) {
      failures.push(`startupMs=${obs.startupMs} > ${maxStartupMs}`);
    }
  }
  if (obs.master404Count !== undefined) {
    if (!Number.isFinite(obs.master404Count) || obs.master404Count < 0) {
      failures.push(`master404Count=${obs.master404Count} invalid`);
    } else if (obs.master404Count > maxMaster404Retries) {
      failures.push(`master404Count=${obs.master404Count} > ${maxMaster404Retries}`);
    }
  }
  if (obs.auditDurationMs < OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS) {
    failures.push(`auditDurationMs=${obs.auditDurationMs} < ${OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS}`);
  }
  if (!Number.isFinite(obs.netPlaybackAdvanceSec) || obs.netPlaybackAdvanceSec < OPERATOR_JOURNEY_HLS_MIN_ADVANCE_SEC) {
    failures.push(`netPlaybackAdvanceSec=${obs.netPlaybackAdvanceSec.toFixed(1)} < ${OPERATOR_JOURNEY_HLS_MIN_ADVANCE_SEC}`);
  }
  if (obs.tsRequestsObserved < LIVE_HLS_MIN_PLAYLIST_SEGMENTS) {
    failures.push(`tsRequestsObserved=${obs.tsRequestsObserved} < ${LIVE_HLS_MIN_PLAYLIST_SEGMENTS}`);
  }
  if (obs.tsHttpErrorCount > 0) {
    failures.push(`tsHttpErrorCount=${obs.tsHttpErrorCount} > 0`);
  }
  if (obs.manifestHttpErrorCount > 0) {
    failures.push(`manifestHttpErrorCount=${obs.manifestHttpErrorCount} > 0`);
  }
  if (obs.skippedSegmentGaps > 0) {
    failures.push(`skippedSegmentGaps=${obs.skippedSegmentGaps} > 0`);
  }
  if (obs.postStartPreparingOverlayCount > 0) {
    failures.push(`postStartPreparingOverlayCount=${obs.postStartPreparingOverlayCount} > 0`);
  }
  if (obs.postStartErrorOverlayCount > 0) {
    failures.push(`postStartErrorOverlayCount=${obs.postStartErrorOverlayCount} > 0`);
  }
  if (!obs.manifestNoStoreObserved) {
    failures.push("missing Cache-Control: no-store on .m3u8");
  }
  if (!obs.segmentNoStoreObserved) {
    failures.push("missing Cache-Control: no-store on .ts");
  }
  if (obs.maxObservedPlaylistDepth < LIVE_HLS_MIN_PLAYLIST_SEGMENTS) {
    failures.push(`maxObservedPlaylistDepth=${obs.maxObservedPlaylistDepth} < ${LIVE_HLS_MIN_PLAYLIST_SEGMENTS}`);
  }
  if (obs.pageErrorCount > 0) {
    failures.push(`pageErrorCount=${obs.pageErrorCount} > 0`);
  }
  const summaryParts: string[] = [];
  if (obs.startupMs !== undefined) {
    summaryParts.push(`startupMs=${Number.isFinite(obs.startupMs) ? Math.round(obs.startupMs) : obs.startupMs}`);
  }
  if (obs.master404Count !== undefined) {
    summaryParts.push(`master404=${obs.master404Count}`);
  }
  summaryParts.push(
    `duration=${Math.round(obs.auditDurationMs / 1000)}s`,
    `advance=${obs.netPlaybackAdvanceSec.toFixed(1)}s`,
    `tsReq=${obs.tsRequestsObserved}`,
    `tsErr=${obs.tsHttpErrorCount}`,
    `skips=${obs.skippedSegmentGaps}`,
    `depth=${obs.maxObservedPlaylistDepth}`,
    `rebufferFlashes=${obs.postStartPreparingOverlayCount}`,
    `errOverlays=${obs.postStartErrorOverlayCount}`,
    `noStore=${obs.manifestNoStoreObserved && obs.segmentNoStoreObserved}`,
  );
  return {
    passed: failures.length === 0,
    failures,
    summary: summaryParts.join("; "),
  };
}

export interface CellularAbrObservation {
  dualStreamAvailable: boolean;
  masterManifestObserved: boolean;
  lowPlaylistObserved: boolean;
  lowPlaylistNoStoreObserved: boolean;
  lowSegmentsObserved: number;
  lowSegmentNoStoreObserved: boolean;
  qualitySelectorVisible: boolean;
  qualityOptionCount: number;
  manualSelectLowWorked: boolean;
  manualRestoreAutoWorked: boolean;
  netPlaybackAdvanceSec: number;
  postStartPreparingOverlayCount: number;
  postStartErrorOverlayCount: number;
  pageErrorCount: number;
  /** Optional count of HTTP 404 responses on `master.m3u8` during the cellular ABR window. */
  master404Count?: number;
  /** Optional count of HTTP >= 400 responses on `low.m3u8` during the cellular ABR window. */
  lowPlaylistHttpErrorCount?: number;
  /** Optional count of HTTP >= 400 responses on `low*.ts` during the cellular ABR window. */
  lowSegmentHttpErrorCount?: number;
}

export function assessCellularAbrDowngrade(
  obs: CellularAbrObservation,
  options?: {
    maxMaster404Retries?: number;
  },
): OracleAssessment {
  const maxMaster404Retries = options?.maxMaster404Retries ?? MAX_MASTER_PLAYLIST_404_RETRIES;
  const failures: string[] = [];
  if (obs.master404Count !== undefined) {
    if (!Number.isFinite(obs.master404Count) || obs.master404Count < 0) {
      failures.push(`master404Count=${obs.master404Count} invalid`);
    } else if (obs.master404Count > maxMaster404Retries) {
      failures.push(`master404Count=${obs.master404Count} > ${maxMaster404Retries}`);
    }
  }
  if (obs.postStartPreparingOverlayCount > 0) {
    failures.push(`postStartPreparingOverlayCount=${obs.postStartPreparingOverlayCount} > 0`);
  }
  if (obs.postStartErrorOverlayCount > 0) {
    failures.push(`postStartErrorOverlayCount=${obs.postStartErrorOverlayCount} > 0`);
  }
  if (obs.pageErrorCount > 0) {
    failures.push(`pageErrorCount=${obs.pageErrorCount} > 0`);
  }
  const master404Suffix = obs.master404Count !== undefined ? `; master404=${obs.master404Count}` : "";
  if (!obs.dualStreamAvailable) {
    return {
      passed: failures.length === 0,
      failures,
      summary: `mode=single-stream${master404Suffix}; advance=${obs.netPlaybackAdvanceSec.toFixed(1)}s; ` +
        `preparingFlashes=${obs.postStartPreparingOverlayCount}; errOverlays=${obs.postStartErrorOverlayCount}`,
    };
  }
  if (!obs.masterManifestObserved) {
    failures.push("master.m3u8 multivariant playlist not observed");
  }
  if (!obs.lowPlaylistObserved) {
    failures.push("low.m3u8 substream playlist not loaded under 1.2 Mbps cellular throttle");
  }
  if (obs.lowPlaylistObserved && !obs.lowPlaylistNoStoreObserved) {
    failures.push("missing Cache-Control: no-store on low.m3u8");
  }
  if (obs.lowPlaylistHttpErrorCount !== undefined) {
    if (!Number.isFinite(obs.lowPlaylistHttpErrorCount) || obs.lowPlaylistHttpErrorCount < 0) {
      failures.push(`lowPlaylistHttpErrorCount=${obs.lowPlaylistHttpErrorCount} invalid`);
    } else if (obs.lowPlaylistHttpErrorCount > 0) {
      failures.push(`lowPlaylistHttpErrorCount=${obs.lowPlaylistHttpErrorCount} > 0`);
    }
  }
  if (obs.lowSegmentsObserved < 2) {
    failures.push(`lowSegmentsObserved=${obs.lowSegmentsObserved} < 2`);
  }
  if (obs.lowSegmentsObserved > 0 && !obs.lowSegmentNoStoreObserved) {
    failures.push("missing Cache-Control: no-store on low*.ts");
  }
  if (obs.lowSegmentHttpErrorCount !== undefined) {
    if (!Number.isFinite(obs.lowSegmentHttpErrorCount) || obs.lowSegmentHttpErrorCount < 0) {
      failures.push(`lowSegmentHttpErrorCount=${obs.lowSegmentHttpErrorCount} invalid`);
    } else if (obs.lowSegmentHttpErrorCount > 0) {
      failures.push(`lowSegmentHttpErrorCount=${obs.lowSegmentHttpErrorCount} > 0`);
    }
  }
  if (!obs.qualitySelectorVisible) {
    failures.push("live-video-quality-select not visible for dual-stream camera");
  }
  if (obs.qualityOptionCount < 3) {
    failures.push(`qualityOptionCount=${obs.qualityOptionCount} < 3`);
  }
  if (!obs.manualSelectLowWorked) {
    failures.push("manual Low quality selection did not update selector value");
  }
  if (!obs.manualRestoreAutoWorked) {
    failures.push("manual Auto quality restore did not return selector to -1");
  }
  if (!Number.isFinite(obs.netPlaybackAdvanceSec) || obs.netPlaybackAdvanceSec < CELLULAR_ABR_MIN_ADVANCE_SEC) {
    failures.push(`netPlaybackAdvanceSec=${obs.netPlaybackAdvanceSec.toFixed(1)} < ${CELLULAR_ABR_MIN_ADVANCE_SEC}`);
  }
  const lowErrSuffix = (obs.lowPlaylistHttpErrorCount !== undefined || obs.lowSegmentHttpErrorCount !== undefined)
    ? `; lowM3u8Err=${obs.lowPlaylistHttpErrorCount ?? 0}; lowTsErr=${obs.lowSegmentHttpErrorCount ?? 0}`
    : "";
  return {
    passed: failures.length === 0,
    failures,
    summary: `mode=dual-stream-abr${master404Suffix}; master=${obs.masterManifestObserved}; ` +
      `lowM3u8=${obs.lowPlaylistObserved}; lowTs=${obs.lowSegmentsObserved}${lowErrSuffix}; ` +
      `qualityOpts=${obs.qualityOptionCount}; advance=${obs.netPlaybackAdvanceSec.toFixed(1)}s; ` +
      `preparingFlashes=${obs.postStartPreparingOverlayCount}; errOverlays=${obs.postStartErrorOverlayCount}`,
  };
}

const UI_CORRUPTION_PATTERNS: ReadonlyArray<{readonly label: string; readonly regex: RegExp}> = [
  {label: "NaN", regex: /\bNaN\b/},
  {label: "undefined", regex: /\bundefined\b/},
  {label: "[object Object]", regex: /\[object Object\]/},
  {label: "raw-urn", regex: /\burn:ornl:oscar:/i},
  {
    label: "raw-i18n-key",
    regex: /\b(?:liveVideoPreparing|liveVideoBuffering|liveVideoPlaybackError|liveVideoQuality(?:Auto|AutoActive|High|Low)?|diagRuleTitle_[a-z0-9_]+)\b/,
  },
];

/** Scans visible page copy for rendered contract leaks (NaN, undefined, raw URN IDs, raw i18n keys). */
export function findRenderedUiCorruptionTokens(visibleText: string): string[] {
  const hits: string[] = [];
  for (const {label, regex} of UI_CORRUPTION_PATTERNS) {
    if (regex.test(visibleText)) {
      hits.push(label);
    }
  }
  return hits;
}

export interface ViewportSweepSample {
  label: string;
  width: number;
  height: number;
  horizontalOverflowPx: number;
  mobileLanguageSelectorVisible?: boolean;
  mobileLanguageSelectorWidth?: number;
  mobileLanguageSelectorHeight?: number;
}

export function assessViewportSweep(samples: readonly ViewportSweepSample[]): OracleAssessment {
  const failures: string[] = [];
  if (samples.length < 3) {
    failures.push(`expected >= 3 viewport samples, got ${samples.length}`);
  }
  for (const sample of samples) {
    if (!Number.isFinite(sample.horizontalOverflowPx) || sample.horizontalOverflowPx > 2) {
      failures.push(`${sample.label} (${sample.width}x${sample.height}) horizontalOverflowPx=${sample.horizontalOverflowPx}`);
    }
    if (sample.width <= 480) {
      if (!sample.mobileLanguageSelectorVisible) {
        failures.push(`${sample.label} missing visible navbar-language-selector at ${sample.width}px`);
      } else if (
        (sample.mobileLanguageSelectorWidth ?? 0) < 40 ||
        (sample.mobileLanguageSelectorHeight ?? 0) < 40
      ) {
        failures.push(
          `${sample.label} language tap target too small (${sample.mobileLanguageSelectorWidth ?? 0}x${sample.mobileLanguageSelectorHeight ?? 0})`,
        );
      }
    }
  }
  return {
    passed: failures.length === 0,
    failures,
    summary: samples.map((s) => `${s.label}:${s.width}x${s.height}(overflow=${s.horizontalOverflowPx}px)`).join(", "),
  };
}

export function assessClickDrivenMapJourney(input: {
  dwellMs: number;
  popupSurvivedDwell: boolean;
  clickedHref: string | null;
  clickedLaneName: string | null;
  finalUrl: string;
}): OracleAssessment {
  const failures: string[] = [];
  if (input.dwellMs < OPERATOR_JOURNEY_POPUP_DWELL_MS - 250) {
    failures.push(`dwellMs=${input.dwellMs} < ${OPERATOR_JOURNEY_POPUP_DWELL_MS - 250}`);
  }
  if (!input.popupSurvivedDwell) {
    failures.push("map popup disappeared or detached during live-telemetry dwell");
  }
  if (!assessMapPopupLaneNavigation({
    clickedHref: input.clickedHref,
    clickedLaneName: input.clickedLaneName,
    finalUrl: input.finalUrl,
  })) {
    failures.push(`invalid navigation target (href=${input.clickedHref ?? "null"}, lane=${input.clickedLaneName ?? "null"}, finalUrl=${input.finalUrl})`);
  }
  return {
    passed: failures.length === 0,
    failures,
    summary: `dwell=${input.dwellMs}ms; lane=${input.clickedLaneName ?? "none"}; href=${input.clickedHref ?? "none"}; finalUrl=${input.finalUrl}`,
  };
}
