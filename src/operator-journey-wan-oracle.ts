import {assessMapPopupLaneNavigation, LIVE_HLS_MIN_PLAYLIST_SEGMENTS} from "./coverage-oracles.js";

export const OPERATOR_JOURNEY_WAN_DEFAULT_LATENCY_MS = 150;
export const OPERATOR_JOURNEY_WAN_DEFAULT_DOWN_MBPS = 12;
export const OPERATOR_JOURNEY_WAN_DEFAULT_UP_MBPS = 5;
export const OPERATOR_JOURNEY_HLS_MIN_AUDIT_MS = 48_000;
export const OPERATOR_JOURNEY_HLS_MIN_ADVANCE_SEC = 30;
export const OPERATOR_JOURNEY_POPUP_DWELL_MS = 3_000;
export const OPERATOR_JOURNEY_HEALTH_DWELL_MS = 2_000;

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

/** Extracts trailing numeric sequence index from live HLS transport segment URLs (e.g. live42.ts -> 42). */
export function parseHlsSegmentSequence(url: string): number | null {
  const clean = url.split("?")[0] ?? url;
  const match = clean.match(/(\d+)\.ts$/i);
  if (!match?.[1]) return null;
  const seq = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(seq) && seq >= 0 ? seq : null;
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
 */
export function analyzeHlsSegmentContinuity(sequences: readonly number[]): HlsSequenceContinuitySummary {
  const unique = new Set<number>();
  let prev: number | null = null;
  let skippedSegmentGaps = 0;
  let maxGap = 0;
  const skippedTransitions: string[] = [];

  for (const seq of sequences) {
    if (!Number.isSafeInteger(seq) || seq < 0) continue;
    unique.add(seq);
    if (prev !== null && seq > prev + 1) {
      const missed = seq - prev - 1;
      skippedSegmentGaps += missed;
      if (missed > maxGap) maxGap = missed;
      if (skippedTransitions.length < 6) {
        skippedTransitions.push(`${prev}->${seq}`);
      }
    }
    prev = seq;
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
}

export interface OracleAssessment {
  passed: boolean;
  failures: string[];
  summary: string;
}

export function assessSustainedWanHlsPlayback(obs: SustainedWanHlsObservation): OracleAssessment {
  const failures: string[] = [];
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
  return {
    passed: failures.length === 0,
    failures,
    summary: `duration=${Math.round(obs.auditDurationMs / 1000)}s; advance=${obs.netPlaybackAdvanceSec.toFixed(1)}s; ` +
      `tsReq=${obs.tsRequestsObserved}; tsErr=${obs.tsHttpErrorCount}; skips=${obs.skippedSegmentGaps}; ` +
      `depth=${obs.maxObservedPlaylistDepth}; rebufferFlashes=${obs.postStartPreparingOverlayCount}; ` +
      `errOverlays=${obs.postStartErrorOverlayCount}; noStore=${obs.manifestNoStoreObserved && obs.segmentNoStoreObserved}`,
  };
}

const UI_CORRUPTION_PATTERNS: ReadonlyArray<{readonly label: string; readonly regex: RegExp}> = [
  {label: "NaN", regex: /\bNaN\b/},
  {label: "undefined", regex: /\bundefined\b/},
  {label: "[object Object]", regex: /\[object Object\]/},
  {label: "raw-urn", regex: /\burn:ornl:oscar:/i},
  {label: "raw-i18n-key", regex: /\b(?:liveVideoPreparing|liveVideoPlaybackError|diagRuleTitle_[a-z0-9_]+)\b/},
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
