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

export const DARK_MODE_MIN_CONTRAST_RATIO = 4.5;
export const DARK_MODE_MAX_SURFACE_LUMINANCE = 0.15;
export const DARK_MODE_MAX_OVERFLOW_PX = 2;
export const DARK_MODE_DESKTOP_VIEWPORT = {width: 1280, height: 800} as const;
export const DARK_MODE_MOBILE_VIEWPORT = {width: 412, height: 915} as const;

export const EXPECTED_HLS_MANIFEST_MEDIA_TYPE = "application/vnd.apple.mpegurl";
export const GATEWAY_GZIP_MIN_BYTES = 1024;
export const MAX_DIRECT_LANE_VIEW_TRENDS_REQUESTS = 1;

export const MID_STARTUP_ABR_INITIAL_DOWN_MBPS = 10;
export const MID_STARTUP_ABR_INITIAL_UP_MBPS = 5;
export const MID_STARTUP_ABR_INITIAL_LATENCY_MS = 25;
export const MID_STARTUP_ABR_STEPDOWN_DOWN_MBPS = CELLULAR_ABR_DOWN_MBPS;
export const MID_STARTUP_ABR_STEPDOWN_UP_MBPS = CELLULAR_ABR_UP_MBPS;
export const MID_STARTUP_ABR_STEPDOWN_LATENCY_MS = CELLULAR_ABR_LATENCY_MS;
export const MID_STARTUP_ABR_OBSERVATION_MS = 8_000;
export const MID_STARTUP_ABR_MIN_ADVANCE_SEC = 4;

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

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function parseRgbChannel(token: string, scale255 = true): number | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith("%")) {
    const pct = Number(trimmed.slice(0, -1));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
    return scale255 ? (pct / 100) * 255 : pct / 100;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  if (scale255) {
    if (num < 0 || num > 255) return null;
    return num;
  }
  if (num < 0 || num > 1) return null;
  return num;
}

function parseAlphaChannel(token: string): number | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith("%")) {
    const pct = Number(trimmed.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    return clampUnit(pct / 100);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return clampUnit(num);
}

/**
 * Parses hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), CSS `rgb(...)`/`rgba(...)`
 * (legacy comma or CSS Color 4 space/slash syntax), `color(srgb r g b [/ a])`,
 * and `transparent` into normalized 0..255 RGB + 0..1 alpha channels.
 */
export function parseCssColor(raw: string): RgbaColor | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "transparent") {
    return {r: 0, g: 0, b: 0, a: 0};
  }
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
      return {r, g, b, a};
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return {r, g, b, a};
    }
    return null;
  }

  const rgbMatch = /^rgba?\(\s*([^)]+?)\s*\)$/.exec(trimmed);
  if (rgbMatch?.[1]) {
    const body = rgbMatch[1];
    if (body.includes(",")) {
      const parts = body.split(",").map((part) => part.trim());
      if (parts.length !== 3 && parts.length !== 4) return null;
      const r = parseRgbChannel(parts[0]!, true);
      const g = parseRgbChannel(parts[1]!, true);
      const b = parseRgbChannel(parts[2]!, true);
      const a = parts.length === 4 ? parseAlphaChannel(parts[3]!) : 1;
      if (r === null || g === null || b === null || a === null) return null;
      return {r, g, b, a};
    }
    const [rgbPart, alphaPart] = body.split("/").map((part) => part.trim());
    const channels = (rgbPart ?? "").split(/\s+/).filter(Boolean);
    if (channels.length !== 3) return null;
    const r = parseRgbChannel(channels[0]!, true);
    const g = parseRgbChannel(channels[1]!, true);
    const b = parseRgbChannel(channels[2]!, true);
    const a = alphaPart !== undefined ? parseAlphaChannel(alphaPart) : 1;
    if (r === null || g === null || b === null || a === null) return null;
    return {r, g, b, a};
  }

  const srgbMatch = /^color\(\s*srgb\s+([^)]+?)\s*\)$/.exec(trimmed);
  if (srgbMatch?.[1]) {
    const [rgbPart, alphaPart] = srgbMatch[1].split("/").map((part) => part.trim());
    const channels = (rgbPart ?? "").split(/\s+/).filter(Boolean);
    if (channels.length !== 3) return null;
    const rUnit = parseRgbChannel(channels[0]!, false);
    const gUnit = parseRgbChannel(channels[1]!, false);
    const bUnit = parseRgbChannel(channels[2]!, false);
    const a = alphaPart !== undefined ? parseAlphaChannel(alphaPart) : 1;
    if (rUnit === null || gUnit === null || bUnit === null || a === null) return null;
    return {r: rUnit * 255, g: gUnit * 255, b: bUnit * 255, a};
  }

  return null;
}

/** Alpha-composites a foreground RGBA color over a background RGBA color (Porter-Duff source-over). */
export function compositeRgbaOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  const outA = fg.a + bg.a * (1 - fg.a);
  if (outA <= 0) return {r: 0, g: 0, b: 0, a: 0};
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / outA,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / outA,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / outA,
    a: outA,
  };
}

/**
 * Resolves a DOM element-to-root CSS `backgroundColor` stack (index 0 = innermost element,
 * last = document root) into an effective opaque color. Defaults to a white canvas fallback so
 * an unstyled all-transparent dark-mode surface fails the dark luminance `< 0.15` gate loudly.
 */
export function resolveEffectiveBackground(
  backgroundStack: readonly string[],
  fallback: RgbaColor = {r: 255, g: 255, b: 255, a: 1},
): RgbaColor {
  let acc: RgbaColor = {...fallback};
  for (let i = backgroundStack.length - 1; i >= 0; i--) {
    const parsed = parseCssColor(backgroundStack[i] ?? "");
    if (!parsed || parsed.a <= 0) continue;
    acc = compositeRgbaOver(parsed, acc);
  }
  return acc;
}

/** Computes WCAG 2.1 relative luminance (0 = black, 1 = white). Returns NaN for unparseable colors. */
export function computeRelativeLuminance(color: string | RgbaColor): number {
  const parsed = typeof color === "string" ? parseCssColor(color) : color;
  if (!parsed) return Number.NaN;
  const linearize = (channel255: number): number => {
    const s = clampUnit(channel255 / 255);
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(parsed.r) + 0.7152 * linearize(parsed.g) + 0.0722 * linearize(parsed.b);
}

/**
 * Computes the WCAG 2.1 contrast ratio (1.0 .. 21.0) between foreground and background colors.
 * Semi-transparent foregrounds are alpha-composited over the effective background first.
 */
export function computeWcagContrastRatio(
  foreground: string | RgbaColor,
  background: string | RgbaColor,
): number {
  const fg = typeof foreground === "string" ? parseCssColor(foreground) : foreground;
  const bg = typeof background === "string" ? parseCssColor(background) : background;
  if (!fg || !bg) return Number.NaN;
  const opaqueBg = bg.a < 1 ? compositeRgbaOver(bg, {r: 255, g: 255, b: 255, a: 1}) : bg;
  const effectiveFg = fg.a < 1 ? compositeRgbaOver(fg, opaqueBg) : fg;
  const lum1 = computeRelativeLuminance(effectiveFg);
  const lum2 = computeRelativeLuminance(opaqueBg);
  if (!Number.isFinite(lum1) || !Number.isFinite(lum2)) return Number.NaN;
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface DarkModePopupButtonSample {
  found: boolean;
  foregroundColor: string;
  backgroundStack: readonly string[];
  popupSurfaceBackgroundStack?: readonly string[];
}

export interface DarkModeRouteSample {
  route: string;
  viewportLabel: "desktop" | "mobile";
  width: number;
  height: number;
  surfaceBackgroundStack: readonly string[];
  horizontalOverflowPx: number;
  mapPopupButton?: DarkModePopupButtonSample;
  corruptionTokens?: readonly string[];
}

export interface DarkModeContrastObservation {
  routes: readonly DarkModeRouteSample[];
  pageErrorCount: number;
  http5xxCount: number;
}

export function assessDarkModeContrastSweep(
  obs: DarkModeContrastObservation,
  options?: {
    minContrastRatio?: number;
    maxSurfaceLuminance?: number;
    maxMobileOverflowPx?: number;
  },
): OracleAssessment {
  const minContrastRatio = options?.minContrastRatio ?? DARK_MODE_MIN_CONTRAST_RATIO;
  const maxSurfaceLuminance = options?.maxSurfaceLuminance ?? DARK_MODE_MAX_SURFACE_LUMINANCE;
  const maxMobileOverflowPx = options?.maxMobileOverflowPx ?? DARK_MODE_MAX_OVERFLOW_PX;
  const failures: string[] = [];

  if (obs.routes.length === 0) {
    failures.push("no dark-mode routes sampled");
  }

  let maxObservedSurfaceLum = 0;
  let maxObservedMobileOverflow = 0;
  let minObservedPopupContrast = Number.POSITIVE_INFINITY;
  let mapPopupChecks = 0;
  let desktopCount = 0;
  let mobileCount = 0;

  for (const sample of obs.routes) {
    const tag = `${sample.viewportLabel}(${sample.width}x${sample.height}) ${sample.route}`;
    if (sample.viewportLabel === "desktop") desktopCount++;
    if (sample.viewportLabel === "mobile") mobileCount++;

    const surfaceColor = resolveEffectiveBackground(sample.surfaceBackgroundStack);
    const surfaceLum = computeRelativeLuminance(surfaceColor);
    if (!Number.isFinite(surfaceLum)) {
      failures.push(`${tag} surface luminance could not be computed`);
    } else {
      if (surfaceLum > maxObservedSurfaceLum) maxObservedSurfaceLum = surfaceLum;
      if (surfaceLum >= maxSurfaceLuminance) {
        failures.push(`${tag} dark surface luminance=${surfaceLum.toFixed(3)} >= ${maxSurfaceLuminance}`);
      }
    }

    if (sample.viewportLabel === "mobile" || sample.width <= 480) {
      if (!Number.isFinite(sample.horizontalOverflowPx)) {
        failures.push(`${tag} invalid horizontalOverflowPx`);
      } else {
        if (sample.horizontalOverflowPx > maxObservedMobileOverflow) {
          maxObservedMobileOverflow = sample.horizontalOverflowPx;
        }
        if (sample.horizontalOverflowPx > maxMobileOverflowPx) {
          failures.push(`${tag} horizontalOverflowPx=${sample.horizontalOverflowPx} > ${maxMobileOverflowPx}`);
        }
      }
    }

    if (sample.corruptionTokens && sample.corruptionTokens.length > 0) {
      failures.push(`${tag} UI corruption tokens=${sample.corruptionTokens.join(",")}`);
    }

    if (sample.mapPopupButton) {
      mapPopupChecks++;
      if (!sample.mapPopupButton.found) {
        failures.push(`${tag} .leaflet-popup-content .popup-button not found`);
      } else {
        const btnBg = resolveEffectiveBackground(sample.mapPopupButton.backgroundStack);
        const btnBgLum = computeRelativeLuminance(btnBg);
        const contrast = computeWcagContrastRatio(sample.mapPopupButton.foregroundColor, btnBg);
        if (!Number.isFinite(btnBgLum)) {
          failures.push(`${tag} popup-button background luminance could not be computed`);
        } else {
          if (btnBgLum > maxObservedSurfaceLum) maxObservedSurfaceLum = btnBgLum;
          if (btnBgLum >= maxSurfaceLuminance) {
            failures.push(`${tag} popup-button dark surface luminance=${btnBgLum.toFixed(3)} >= ${maxSurfaceLuminance}`);
          }
        }
        if (sample.mapPopupButton.popupSurfaceBackgroundStack?.length) {
          const wrapperBg = resolveEffectiveBackground(sample.mapPopupButton.popupSurfaceBackgroundStack);
          const wrapperLum = computeRelativeLuminance(wrapperBg);
          if (!Number.isFinite(wrapperLum) || wrapperLum >= maxSurfaceLuminance) {
            failures.push(
              `${tag} popup wrapper dark surface luminance=${Number.isFinite(wrapperLum) ? wrapperLum.toFixed(3) : "NaN"} >= ${maxSurfaceLuminance}`,
            );
          } else if (wrapperLum > maxObservedSurfaceLum) {
            maxObservedSurfaceLum = wrapperLum;
          }
        }
        if (!Number.isFinite(contrast)) {
          failures.push(`${tag} popup-button contrast ratio could not be computed (fg="${sample.mapPopupButton.foregroundColor}")`);
        } else {
          if (contrast < minObservedPopupContrast) minObservedPopupContrast = contrast;
          if (contrast < minContrastRatio) {
            failures.push(
              `${tag} popup-button contrast=${contrast.toFixed(2)}:1 < ${minContrastRatio}:1 (fg="${sample.mapPopupButton.foregroundColor}")`,
            );
          }
        }
      }
    }
  }

  if (desktopCount === 0) {
    failures.push("missing desktop dark-mode samples");
  }
  if (mobileCount === 0) {
    failures.push("missing mobile dark-mode samples");
  }
  if (mapPopupChecks === 0) {
    failures.push("missing /map Leaflet popup-button contrast sample");
  }
  if (obs.pageErrorCount > 0) {
    failures.push(`pageErrorCount=${obs.pageErrorCount} > 0`);
  }
  if (obs.http5xxCount > 0) {
    failures.push(`http5xxCount=${obs.http5xxCount} > 0`);
  }

  const popupContrastText = Number.isFinite(minObservedPopupContrast)
    ? `${minObservedPopupContrast.toFixed(2)}:1`
    : "none";
  return {
    passed: failures.length === 0,
    failures,
    summary: `routes=${obs.routes.length} (desktop=${desktopCount}, mobile=${mobileCount}); ` +
      `maxSurfaceLum=${maxObservedSurfaceLum.toFixed(3)}; minPopupContrast=${popupContrastText}; ` +
      `maxMobileOverflow=${maxObservedMobileOverflow}px; pageErrors=${obs.pageErrorCount}; http5xx=${obs.http5xxCount}`,
  };
}

const RFC9110_MEDIA_TYPE_ESSENCE_PATTERN = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i;
const SUPPORTED_COMPRESSED_ENCODINGS = new Set(["gzip", "br", "zstd"]);

/** Extracts lowercased `type/subtype` media-type essence before any `; parameters`. */
export function extractMediaTypeEssence(contentType: string | undefined | null): string {
  if (!contentType) return "";
  return (contentType.trim().split(";")[0] ?? "").trim().toLowerCase();
}

/**
 * Validates HTTP `Content-Type` header against RFC 9110 `type/subtype` syntax
 * (`/^[a-z0-9.+-]+\/[a-z0-9.+-]+/i` on the media-type essence before optional `; params`).
 * Rejects bogus upstream values like literal `"auto"` or empty strings.
 */
export function isValidRfc9110ContentType(contentType: string | undefined | null): boolean {
  const essence = extractMediaTypeEssence(contentType);
  return RFC9110_MEDIA_TYPE_ESSENCE_PATTERN.test(essence);
}

/** Returns true iff `Content-Type` media-type essence is canonical HLS `application/vnd.apple.mpegurl`. */
export function isValidHlsManifestContentType(contentType: string | undefined | null): boolean {
  return extractMediaTypeEssence(contentType) === EXPECTED_HLS_MANIFEST_MEDIA_TYPE;
}

/** Returns true if `Content-Encoding` contains `gzip`, `br`, or `zstd`. */
export function hasCompressedContentEncoding(contentEncoding: string | undefined | null): boolean {
  if (!contentEncoding) return false;
  return contentEncoding
    .toLowerCase()
    .split(",")
    .map((token) => token.trim())
    .some((token) => SUPPORTED_COMPRESSED_ENCODINGS.has(token));
}

function extractPathname(urlOrPath: string): string {
  try {
    return new URL(urlOrPath).pathname;
  } catch {
    return (urlOrPath.split("?")[0] ?? urlOrPath).split("#")[0] ?? urlOrPath;
  }
}

export function isSensorhubPath(urlOrPath: string): boolean {
  return extractPathname(urlOrPath).startsWith("/sensorhub/");
}

export function isHlsManifestUrl(urlOrPath: string): boolean {
  return /\.m3u8$/i.test(extractPathname(urlOrPath));
}

export function isGatewayGzipTargetPath(urlOrPath: string): boolean {
  const pathname = extractPathname(urlOrPath);
  return /\/datastreams\/[^/]+\/schema\/?$/i.test(pathname) ||
    /\/diagnostics\/(?:.+\/)?trends\/?$/i.test(pathname);
}

export function isLaneDiagnosticsTrendsUrl(urlOrPath: string): boolean {
  return /\/diagnostics\/lanes\/[^/]+\/trends\/?$/i.test(extractPathname(urlOrPath));
}

export interface WanHttpResponseSample {
  url: string;
  status: number;
  contentType: string;
  contentEncoding?: string;
  uncompressedBytes?: number;
  wireBytes?: number;
  fromCache?: boolean;
}

export interface DuplicateLaneTrendsSummary {
  count: number;
  urls: string[];
  duplicate: boolean;
}

/**
 * Counts completed HTTP 200 `/diagnostics/lanes/.../trends` responses during a single
 * direct `/lane-view/?name=<lane>` load + hydration cycle (regardless of whether the path
 * used the lane label or canonical URN) so label -> URN double-fetches are caught immediately.
 */
export function detectDuplicateLaneTrendsRequests(
  responses: readonly Pick<WanHttpResponseSample, "url" | "status">[],
  maxAllowed = MAX_DIRECT_LANE_VIEW_TRENDS_REQUESTS,
): DuplicateLaneTrendsSummary {
  const urls: string[] = [];
  for (const response of responses) {
    if (response.status === 200 && isLaneDiagnosticsTrendsUrl(response.url)) {
      urls.push(response.url);
    }
  }
  return {
    count: urls.length,
    urls,
    duplicate: urls.length > maxAllowed,
  };
}

export interface UncompressedGatewayTargetViolation {
  url: string;
  effectiveBytes: number;
  contentEncoding: string;
}

/**
 * Returns every HTTPS `/datastreams/.../schema` or `/diagnostics/.../trends` HTTP 200
 * response with uncompressed or wire size `>= minBytes` served without `gzip`/`br`/`zstd`.
 */
export function findUncompressedGatewayTargets(
  responses: readonly WanHttpResponseSample[],
  minBytes = GATEWAY_GZIP_MIN_BYTES,
): UncompressedGatewayTargetViolation[] {
  const violations: UncompressedGatewayTargetViolation[] = [];
  for (const response of responses) {
    if (response.status !== 200) continue;
    if (response.fromCache) continue;
    if (!response.url.toLowerCase().startsWith("https://")) continue;
    if (!isGatewayGzipTargetPath(response.url)) continue;
    const uncompressed = Number.isFinite(response.uncompressedBytes) ? (response.uncompressedBytes ?? 0) : 0;
    const wire = Number.isFinite(response.wireBytes) ? (response.wireBytes ?? 0) : 0;
    const effectiveBytes = Math.max(uncompressed, wire);
    if (effectiveBytes < minBytes) continue;
    if (!hasCompressedContentEncoding(response.contentEncoding)) {
      violations.push({
        url: response.url,
        effectiveBytes,
        contentEncoding: response.contentEncoding ?? "",
      });
    }
  }
  return violations;
}

export interface WanHttpHygieneObservation {
  initialResponses: readonly WanHttpResponseSample[];
  initialPageErrorCount: number;
  initialHttp5xxCount: number;
  reloadCompleted: boolean;
  reloadResponses?: readonly WanHttpResponseSample[];
  reloadPageErrorCount: number;
  reloadHttp5xxCount: number;
  reloadMetadataErrorCount: number;
  expectHlsManifests?: boolean;
}

export function assessWanHttpHygiene(
  obs: WanHttpHygieneObservation,
  options?: {
    gzipMinBytes?: number;
    maxDirectTrendsRequests?: number;
  },
): OracleAssessment {
  const gzipMinBytes = options?.gzipMinBytes ?? GATEWAY_GZIP_MIN_BYTES;
  const maxDirectTrendsRequests = options?.maxDirectTrendsRequests ?? MAX_DIRECT_LANE_VIEW_TRENDS_REQUESTS;
  const failures: string[] = [];

  const allResponses = [
    ...obs.initialResponses,
    ...(obs.reloadResponses ?? []),
  ];

  const sensorhub200 = allResponses.filter((r) => r.status === 200 && isSensorhubPath(r.url));
  if (sensorhub200.length === 0) {
    failures.push("no /sensorhub/ HTTP 200 responses observed during /lane-view load");
  }

  let invalidContentTypeCount = 0;
  const invalidContentTypes: string[] = [];
  for (const response of sensorhub200) {
    if (!isValidRfc9110ContentType(response.contentType)) {
      invalidContentTypeCount++;
      if (invalidContentTypes.length < 6) {
        invalidContentTypes.push(`${extractPathname(response.url)}="${response.contentType}"`);
      }
    }
  }
  if (invalidContentTypeCount > 0) {
    failures.push(`invalid /sensorhub/ Content-Type (${invalidContentTypeCount}): ${invalidContentTypes.join(", ")}`);
  }

  const m3u8Responses = allResponses.filter((r) => r.status === 200 && isHlsManifestUrl(r.url));
  let badM3u8MimeCount = 0;
  const badM3u8Mimes: string[] = [];
  for (const response of m3u8Responses) {
    if (!isValidHlsManifestContentType(response.contentType)) {
      badM3u8MimeCount++;
      if (badM3u8Mimes.length < 6) {
        badM3u8Mimes.push(`${extractPathname(response.url)}="${response.contentType}"`);
      }
    }
  }
  if (obs.expectHlsManifests !== false && m3u8Responses.length === 0) {
    failures.push("no .m3u8 HTTP 200 responses observed to verify HLS MIME hygiene");
  }
  if (badM3u8MimeCount > 0) {
    failures.push(`invalid .m3u8 Content-Type (${badM3u8MimeCount}): ${badM3u8Mimes.join(", ")}`);
  }

  const gzipTargetsEvaluated = allResponses.filter((r) => {
    if (r.status !== 200 || r.fromCache) return false;
    if (!r.url.toLowerCase().startsWith("https://")) return false;
    if (!isGatewayGzipTargetPath(r.url)) return false;
    const effectiveBytes = Math.max(
      Number.isFinite(r.uncompressedBytes) ? (r.uncompressedBytes ?? 0) : 0,
      Number.isFinite(r.wireBytes) ? (r.wireBytes ?? 0) : 0,
    );
    return effectiveBytes >= gzipMinBytes;
  }).length;

  const uncompressedViolations = findUncompressedGatewayTargets(allResponses, gzipMinBytes);
  if (uncompressedViolations.length > 0) {
    const sample = uncompressedViolations
      .slice(0, 6)
      .map((v) => `${extractPathname(v.url)}(${v.effectiveBytes}B, enc="${v.contentEncoding || "none"}")`)
      .join(", ");
    failures.push(`uncompressed HTTPS gateway responses >=${gzipMinBytes}B (${uncompressedViolations.length}): ${sample}`);
  }

  const directTrends = detectDuplicateLaneTrendsRequests(obs.initialResponses, maxDirectTrendsRequests);
  if (directTrends.duplicate) {
    const sample = directTrends.urls.slice(0, 4).map((u) => extractPathname(u)).join(", ");
    failures.push(
      `duplicate /diagnostics/lanes/.../trends on direct /lane-view load: count=${directTrends.count} > ${maxDirectTrendsRequests} (${sample})`,
    );
  }

  if (obs.initialPageErrorCount > 0) {
    failures.push(`initialPageErrorCount=${obs.initialPageErrorCount} > 0`);
  }
  if (obs.initialHttp5xxCount > 0) {
    failures.push(`initialHttp5xxCount=${obs.initialHttp5xxCount} > 0`);
  }
  if (!obs.reloadCompleted) {
    failures.push("second /lane-view reload in same session did not complete cleanly");
  }
  if (obs.reloadPageErrorCount > 0) {
    failures.push(`reloadPageErrorCount=${obs.reloadPageErrorCount} > 0`);
  }
  if (obs.reloadHttp5xxCount > 0) {
    failures.push(`reloadHttp5xxCount=${obs.reloadHttp5xxCount} > 0`);
  }
  if (obs.reloadMetadataErrorCount > 0) {
    failures.push(`reloadMetadataErrorCount=${obs.reloadMetadataErrorCount} > 0`);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary: `sensorhub200=${sensorhub200.length}; invalidCT=${invalidContentTypeCount}; ` +
      `m3u8=${m3u8Responses.length}(badMime=${badM3u8MimeCount}); ` +
      `gzipChecked=${gzipTargetsEvaluated}(uncompressed=${uncompressedViolations.length}); ` +
      `directTrends=${directTrends.count}; reloadOk=${obs.reloadCompleted}; ` +
      `reloadMetaErr=${obs.reloadMetadataErrorCount}; pageErr=${obs.initialPageErrorCount + obs.reloadPageErrorCount}; ` +
      `http5xx=${obs.initialHttp5xxCount + obs.reloadHttp5xxCount}`,
  };
}

export interface MidStartupAbrStepDownObservation {
  dualStreamLane: boolean;
  stepDownTriggered: boolean;
  startupSucceeded: boolean;
  finalPaused: boolean;
  finalReadyState: number;
  wedgedReadyState4PausedSamples: number;
  observationDurationMs: number;
  netPlaybackAdvanceSec: number;
  lowPlaylistObserved: boolean;
  lowSegmentsObserved: number;
  fatalErrorOverlayCount: number;
  pageErrorCount: number;
  http5xxCount: number;
}

export function assessMidStartupAbrStepDown(
  obs: MidStartupAbrStepDownObservation,
  options?: {
    minObservationMs?: number;
    minAdvanceSec?: number;
  },
): OracleAssessment {
  const minObservationMs = options?.minObservationMs ?? (MID_STARTUP_ABR_OBSERVATION_MS - 500);
  // Dual-stream lanes step down to low.m3u8 (~350-450 kbps) and sustain >= 4 s advance over 8 s;
  // single-stream lanes (~2.2 Mbps High with no low tier) under a 1.2 Mbps throttle are
  // bandwidth-limited by physics but must still start unpaused, advance >= 1.5 s, and never wedge.
  const minAdvanceSec = options?.minAdvanceSec ?? (obs.dualStreamLane ? MID_STARTUP_ABR_MIN_ADVANCE_SEC : 1.5);
  const failures: string[] = [];

  if (!obs.stepDownTriggered) {
    failures.push("mid-startup CDP step-down was never triggered (master.m3u8 / live.m3u8 HTTP 200 not observed)");
  }
  if (!obs.startupSucceeded) {
    failures.push("video failed to start playing after mid-startup bandwidth step-down");
  }
  if (obs.finalPaused) {
    failures.push(`video ended paused (readyState=${obs.finalReadyState})`);
  }
  if (!Number.isFinite(obs.finalReadyState) || obs.finalReadyState < 2) {
    failures.push(`finalReadyState=${obs.finalReadyState} < 2`);
  }
  if (obs.wedgedReadyState4PausedSamples > 0) {
    failures.push(`wedgedReadyState4PausedSamples=${obs.wedgedReadyState4PausedSamples} > 0 (readyState=4, paused=true stall)`);
  }
  if (!Number.isFinite(obs.observationDurationMs) || obs.observationDurationMs < minObservationMs) {
    failures.push(`observationDurationMs=${obs.observationDurationMs} < ${minObservationMs}`);
  }
  if (!Number.isFinite(obs.netPlaybackAdvanceSec) || obs.netPlaybackAdvanceSec < minAdvanceSec) {
    failures.push(`netPlaybackAdvanceSec=${obs.netPlaybackAdvanceSec.toFixed(1)} < ${minAdvanceSec}`);
  }
  if (obs.fatalErrorOverlayCount > 0) {
    failures.push(`fatalErrorOverlayCount=${obs.fatalErrorOverlayCount} > 0`);
  }
  if (obs.pageErrorCount > 0) {
    failures.push(`pageErrorCount=${obs.pageErrorCount} > 0`);
  }
  if (obs.http5xxCount > 0) {
    failures.push(`http5xxCount=${obs.http5xxCount} > 0`);
  }

  return {
    passed: failures.length === 0,
    failures,
    summary: `mode=${obs.dualStreamLane ? "dual-stream" : "single-stream"}; ` +
      `stepDown=${obs.stepDownTriggered}; started=${obs.startupSucceeded}; ` +
      `paused=${obs.finalPaused}; readyState=${obs.finalReadyState}; ` +
      `wedged4Paused=${obs.wedgedReadyState4PausedSamples}; ` +
      `advance=${obs.netPlaybackAdvanceSec.toFixed(1)}s/${Math.round(obs.observationDurationMs / 1000)}s; ` +
      `lowM3u8=${obs.lowPlaylistObserved}; lowTs=${obs.lowSegmentsObserved}; ` +
      `errOverlays=${obs.fatalErrorOverlayCount}; pageErr=${obs.pageErrorCount}; http5xx=${obs.http5xxCount}`,
  };
}
