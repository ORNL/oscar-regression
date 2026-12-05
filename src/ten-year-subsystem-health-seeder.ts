import {chmodSync, mkdirSync, renameSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {gzipSync} from "node:zlib";

/**
 * Deterministic 10-year synthetic Predictive Subsystem Health rollup shard and
 * service-annotation generator matching OSCAR v4.1.0 `SubsystemHealthModels`
 * (`<stateRoot>/subsystem-health/rollups/{lanes,mobile,host}/YYYY-MM.ndjson.gz`
 * + `<stateRoot>/subsystem-health/annotations.v1.json`).
 */

export interface FaultTickRecord {
  timestampUtc: string;
  category: "GAMMA_HIGH" | "TAMPER" | "RPM_OFFLINE" | "CAMERA_DOWN" | "GHOST_OCC" | "NEUTRON_HIGH";
  severity: "ADVISORY" | "MAINTENANCE" | "CRITICAL";
}

export interface LaneHourRollupRecord {
  bucketHourEpochSec: number;
  bucketHourUtc: string;
  laneUid: string;
  laneLabel: string;
  equipmentFamily: string;
  driverModel: string;
  operationalView: string;

  gammaSampleCount: number;
  gammaBgMean: number;
  gammaBgP50: number;
  gammaBgP95: number;
  gammaBgMin: number;
  gammaBgMax: number;
  gammaBgVariance: number;
  gammaFanoRatio: number;

  gammaChannelMeans: [number, number, number, number];
  gammaChannelMin: [number, number, number, number];
  gammaChannelMax: [number, number, number, number];
  gammaChannelFano: [number, number, number, number];
  gammaChannelBidirectionalSpikes: [number, number, number, number];

  neutronSampleCount: number;
  neutronBgMean: number;
  neutronBgP50: number;
  neutronBgP95: number;
  neutronBgMax: number;
  neutronBgVariance: number;
  neutronFanoRatio: number;

  neutronChannelMeans: [number, number, number, number];
  neutronChannelMax: [number, number, number, number];
  neutronChannelSpikes: [number, number, number, number];

  gammaHighCount: number;
  gammaLowCount: number;
  neutronHighCount: number;
  gammaHighQuickRecoveryCount: number;
  subThresholdGammaAlarmCount: number;
  bgSuppressionDipCount: number;
  masterOnlyGammaInducedNeutronAlarms: number;

  occupancyCount: number;
  gammaAlarmCount: number;
  neutronAlarmCount: number;
  gammaAndNeutronAlarmCount: number;
  ghostOccupancyLt1s: number;
  speedSampleCount: number;
  speedMissingOrZero: number;
  speedArtifactGt100Count: number;
  speedModeKph: number | null;

  tamperTransitionCount: number;
  tamperActiveSeconds: number;
  tamperMedianDwellSec: number | null;

  rpmDisconnectCount: number;
  rpmOfflineSeconds: number;
  cameraDisconnectCount: number;
  cameraOfflineSeconds: number;
  nightLowLumaPct: number | null;
  ocrAttemptCount: number;
  ocrSuccessCount: number;
  ocrConfidenceP50: number | null;
  webrelayErrorCount: number;

  faultTicks: FaultTickRecord[];
}

export interface MobileHourRollupRecord {
  bucketHourEpochSec: number;
  bucketHourUtc: string;
  deviceUid: string;
  label: string;
  deviceModel: string;
  firmwareVersion: string;
  equipmentFamily: string;

  batteryChargeMinPct: number;
  batteryChargeMaxPct: number;
  estimatedFullRuntimeMin: number;
  coldStartStabP50Sec: number;
  coldStartStabP95Sec: number;
  stabilizationLockLossCount: number;
  k40PeakDriftPct: number;
  energyResolutionFwhmPct: number;
  rtcClockSkewMaxSec: number;
  gpsFixSamples: number;
  gpsFixLostSamples: number;
  disconnectCount: number;
  offlineSeconds: number;
}

export interface HostHourRollupRecord {
  bucketHourEpochSec: number;
  bucketHourUtc: string;
  osFamily: string;
  ssdModel: string;

  nvmeWearPctUsed: number;
  nvmeAvailableSparePct: number;
  nvmeMediaErrors: number;
  nvmeUnsafeShutdowns: number;
  nvmeTempCMax: number;
  nvmeProjectedEnduranceYrs: number;
  usbBackupWearPctUsed: number;
  hoursSinceVerifiedBackup: number;
  backupEnabled: boolean;

  diskUsedPct: number;
  diskUsedBytes: number;
  diskTotalBytes: number;

  cpuTempCMax: number;
  cpuThermalThrottleDelta: number;
  cpuThermalThrottleCount: number;

  nicLinkSpeedMbps: number;
  nicRxTxErrorsDelta: number;
  nicRxDroppedDelta: number;
  nicCarrierChangesDelta: number;
  ntpMaxOffsetMs: number;
  ntpSynced: boolean;
  tlsCertDaysRemaining: number;

  upsStatus: string;
  upsOnBatteryEvents: number;
  upsBrownoutCount: number;
  upsReplaceBattery: boolean;
  upsFullChargeRuntimeMin: number;
  upsInputVoltageMin: number;

  uffSmbErrorCount: number;
  uffSmbLatencyP95Ms: number;
  tunnelDisconnectCount: number;

  jvmHeapUsedPct: number;
  jvmGcPauseMs: number;
  activeThreads: number;
}

export interface SeededServiceAnnotation {
  annotationId: string;
  scopeType: "LANE" | "MOBILE" | "NETWORK" | "HOST";
  targetUid: string;
  targetLabel: string;
  serviceTimeUtc: string;
  category:
    | "HARDWARE_REPLACE"
    | "CALIBRATION"
    | "CLEANING_ALIGNMENT"
    | "NETWORK_FIX"
    | "FIRMWARE_UPDATE"
    | "OTHER";
  summary: string;
  author: string;
  linkedIndicatorIds: string[];
}

export interface SubsystemHealthSeedOptions {
  stateRoot: string;
  /** Inclusive number of calendar days to seed ending at `endDateExclusive` (default 3652 for 10 years). */
  days?: number;
  /** Exclusive UTC end date in `YYYY-MM-DD` format (default `"2026-12-01"`). */
  endDateExclusive?: string;
  /** Number of RPM lanes (default 50; must be >= 24 to model Lanes 07, 12, 19, 24; >= 28 also models Lane28 seasonal/YoY degradation). */
  laneCount?: number;
  /** Deterministic PRNG seed (default 20261201). */
  seed?: number;
}

export interface SubsystemHealthSeedSummary {
  stateRoot: string;
  subsystemHealthDir: string;
  startDate: string;
  endDateExclusive: string;
  days: number;
  laneCount: number;
  laneMonthsWritten: string[];
  mobileMonthsWritten: string[];
  hostMonthsWritten: string[];
  laneRollupCount: number;
  mobileRollupCount: number;
  hostRollupCount: number;
  annotationCount: number;
  annotationsPath: string;
}

const DEFAULT_END_DATE_EXCLUSIVE = "2026-12-01";
const DEFAULT_DAYS = 3652;
const DEFAULT_LANE_COUNT = 50;
const DEFAULT_SEED = 20261201;

const OPERATIONAL_VIEWS_BY_BLOCK = [
  "east-gate",
  "west-gate",
  "north-gate",
  "south-gate",
  "cargo-portal",
] as const;

/** Fast deterministic 32-bit PRNG (Mulberry32). */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function parseUtcDateEpochSec(isoDate: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    throw new Error(`Invalid UTC date (expected YYYY-MM-DD): ${isoDate}`);
  }
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) throw new Error(`Invalid calendar date: ${isoDate}`);
  return Math.floor(ms / 1000);
}

function formatUtcDate(epochSec: number): string {
  return new Date(epochSec * 1000).toISOString().slice(0, 10);
}

function formatUtcHourIso(epochSec: number): string {
  return new Date(epochSec * 1000).toISOString().replace(/\.000Z$/, "Z");
}

function yearMonthOf(epochSec: number): string {
  return new Date(epochSec * 1000).toISOString().slice(0, 7);
}

function laneLabelFor(laneNumber: number): string {
  return `Lane${String(laneNumber).padStart(2, "0")}`;
}

function laneUidFor(laneNumber: number): string {
  return `urn:osh:system:lane:lane-${String(laneNumber).padStart(2, "0")}`;
}

function operationalViewFor(laneNumber: number): string {
  const idx = Math.floor((laneNumber - 1) / 10) % OPERATIONAL_VIEWS_BY_BLOCK.length;
  return OPERATIONAL_VIEWS_BY_BLOCK[idx] ?? "east-gate";
}

/** Write a file atomically with strict 0600 permissions mirroring OSCAR state stores. */
function atomicWriteFile0600(targetPath: string, data: Buffer | string): void {
  const tempPath = `${targetPath}.tmp.${process.pid}.${Math.floor(Math.random() * 1_000_000)}`;
  writeFileSync(tempPath, data, {mode: 0o600});
  chmodSync(tempPath, 0o600);
  renameSync(tempPath, targetPath);
}

/**
 * Compute site-wide benign `Rn-222 -> Pb-214` 3-hour rainfall washout multiplier.
 * Always triggers 4 days before `endDateExclusive` at 09:00–11:00 UTC (+24% -> +18% -> +11%)
 * plus periodic historical rainstorms every 30 days on multi-month runs.
 */
export function rainfallWashoutGammaMultiplier(
  dayOffsetFromEnd: number,
  hourUtc: number,
): number {
  const isRecentWashoutDay = dayOffsetFromEnd === 4;
  const isHistoricalWashoutDay = dayOffsetFromEnd > 14 && dayOffsetFromEnd % 30 === 4;
  if (!isRecentWashoutDay && !isHistoricalWashoutDay) return 1.0;
  if (hourUtc === 9) return 1.24;
  if (hourUtc === 10) return 1.18;
  if (hourUtc === 11) return 1.11;
  return 1.0;
}

export const SEASONAL_DEGRADATION_LANE_NUMBER = 28;

/**
 * Compute site-wide benign annual seasonal gamma multiplier (±4% summer peak / winter trough,
 * peaking mid-July and troughing mid-January) shared across healthy lanes.
 */
export function benignAnnualSeasonalMultiplier(bucketHourEpochSec: number): number {
  const date = new Date(bucketHourEpochSec * 1000);
  const startOfYearSec = Date.UTC(date.getUTCFullYear(), 0, 1) / 1000;
  const dayOfYear = (bucketHourEpochSec - startOfYearSec) / 86_400;
  return 1.0 + 0.04 * Math.cos(((dayOfYear - 196) / 365.25) * 2 * Math.PI);
}

/**
 * Compute normalized multi-year degradation progression `[0, 1]` for Lane28 (`DIAG-GAMMA-SEASONAL`).
 * Returns `0.0` for single-year runs and in Year 1, rising smoothly on a wear-out curve to `1.0`
 * in the latest trailing year so both 2-year tests and 10-year scale runs exhibit a clear YoY step
 * (e.g., Year 1 Fano 1.04 -> Year N-1 ~1.49 -> Latest Year 1.95 during summer afternoons 12:00-16:00).
 */
export function lane28SeasonalDegradationProgress(
  dayOffsetFromEnd: number,
  totalDays: number,
): number {
  const totalYears = Math.max(1, Math.floor((totalDays + 180) / 365));
  if (totalYears <= 1) return 0;
  const yearsFromEnd = Math.min(totalYears - 1, Math.floor(Math.max(0, dayOffsetFromEnd - 1) / 365));
  if (yearsFromEnd === 0) return 1.0;
  if (yearsFromEnd >= totalYears - 1) return 0.0;
  const linear = (totalYears - 1 - yearsFromEnd) / (totalYears - 1);
  return round3(Math.pow(linear, 6));
}

/** Whether `(dayOffsetFromEnd, hourUtc)` is the correlated 5-lane network dropout burst. */
export function isCorrelatedNetworkBurstHour(
  dayOffsetFromEnd: number,
  hourUtc: number,
): boolean {
  return dayOffsetFromEnd === 2 && hourUtc === 14;
}

/** Build deterministic sample service annotations matching the modeled anomalies. */
export function buildSeededServiceAnnotations(
  endEpochSec: number,
  days: number,
): SeededServiceAnnotation[] {
  const clampOffset = (preferredDays: number) =>
    Math.min(Math.max(1, days - 1), preferredDays);
  const lane07CalSec = endEpochSec - clampOffset(14) * 86_400 + 14 * 3600;
  const lane19CleanSec = endEpochSec - clampOffset(12) * 86_400 + 11 * 3600;
  const netFixSec = endEpochSec - clampOffset(2) * 86_400 + 16 * 3600;
  const upsCheckSec = endEpochSec - clampOffset(9) * 86_400 + 15 * 3600;

  return [
    {
      annotationId: "00000000-0000-4100-8000-000000000007",
      scopeType: "LANE",
      targetUid: laneUidFor(7),
      targetLabel: laneLabelFor(7),
      serviceTimeUtc: formatUtcHourIso(lane07CalSec),
      category: "CALIBRATION",
      summary: "Aligned Lane07 g2/g4 via MCA8000D after cabinet door maintenance; baseline offset recovered",
      author: "maintenance-tech",
      linkedIndicatorIds: [],
    },
    {
      annotationId: "00000000-0000-4100-8000-000000000019",
      scopeType: "LANE",
      targetUid: laneUidFor(19),
      targetLabel: laneLabelFor(19),
      serviceTimeUtc: formatUtcHourIso(lane19CleanSec),
      category: "CLEANING_ALIGNMENT",
      summary: "Cleaned exit break-beam optics and scheduled Lane19 tamper reed switch replacement",
      author: "maintenance-tech",
      linkedIndicatorIds: [],
    },
    {
      annotationId: "00000000-0000-4100-8000-000000000101",
      scopeType: "NETWORK",
      targetUid: "network:east-switch",
      targetLabel: "East Gate Field Switch",
      serviceTimeUtc: formatUtcHourIso(netFixSec),
      category: "NETWORK_FIX",
      summary: "Reseated fiber SFP uplink after correlated 5-lane dropout burst on Lanes 01-05",
      author: "maintenance-tech",
      linkedIndicatorIds: [],
    },
    {
      annotationId: "00000000-0000-4100-8000-000000000201",
      scopeType: "HOST",
      targetUid: "host:local",
      targetLabel: "OSCAR Host & UPS",
      serviceTimeUtc: formatUtcHourIso(upsCheckSec),
      category: "HARDWARE_REPLACE",
      summary: "Logged UPS battery runtime decay inspection and NVMe SMART wear trend review",
      author: "maintenance-tech",
      linkedIndicatorIds: [],
    },
  ];
}

function buildLaneHourRollup(
  laneNumber: number,
  bucketHourEpochSec: number,
  dayOffsetFromEnd: number,
  hourUtc: number,
  totalDays: number,
  rng: () => number,
): LaneHourRollupRecord {
  const bucketHourUtc = formatUtcHourIso(bucketHourEpochSec);
  const datePrefix = bucketHourUtc.slice(0, 10);
  const faultTicks: FaultTickRecord[] = [];

  // Nominal per-lane base counts (~120 cps gamma across 4 detectors, ~1.6 cps neutron)
  const baseGammaTotal = 114.0 + (laneNumber % 7) * 2.5;
  const baseNeutronTotal = 1.5 + (laneNumber % 5) * 0.12;
  const mildDiurnal = 1.0 + 0.015 * Math.sin(((hourUtc - 10) / 24) * 2 * Math.PI);
  const seasonalMult = benignAnnualSeasonalMultiplier(bucketHourEpochSec);
  const washoutMult = rainfallWashoutGammaMultiplier(dayOffsetFromEnd, hourUtc);

  let g1 = (baseGammaTotal * 0.25) * mildDiurnal * seasonalMult * washoutMult * (0.992 + rng() * 0.016);
  let g2 = (baseGammaTotal * 0.25) * mildDiurnal * seasonalMult * washoutMult * (0.992 + rng() * 0.016);
  let g3 = (baseGammaTotal * 0.25) * mildDiurnal * seasonalMult * washoutMult * (0.992 + rng() * 0.016);
  let g4 = (baseGammaTotal * 0.25) * mildDiurnal * seasonalMult * washoutMult * (0.992 + rng() * 0.016);

  let n1 = (baseNeutronTotal * 0.25) * (0.96 + rng() * 0.08);
  let n2 = (baseNeutronTotal * 0.25) * (0.96 + rng() * 0.08);
  let n3 = (baseNeutronTotal * 0.25) * (0.96 + rng() * 0.08);
  let n4 = (baseNeutronTotal * 0.25) * (0.96 + rng() * 0.08);

  const gammaChannelFano: [number, number, number, number] = [
    round3(0.98 + rng() * 0.12),
    round3(0.98 + rng() * 0.12),
    round3(0.98 + rng() * 0.12),
    round3(0.98 + rng() * 0.12),
  ];
  const gammaChannelBidirectionalSpikes: [number, number, number, number] = [0, 0, 0, 0];
  const neutronChannelSpikes: [number, number, number, number] = [0, 0, 0, 0];

  let gammaFanoRatio = round3(1.0 + rng() * 0.14);
  let neutronFanoRatio = round3(1.0 + rng() * 0.15);

  let gammaHighCount = 0;
  let gammaHighQuickRecoveryCount = 0;
  let neutronHighCount = 0;
  let tamperTransitionCount = 0;
  let tamperActiveSeconds = 0;
  let tamperMedianDwellSec: number | null = null;

  const isDaytime = hourUtc >= 6 && hourUtc <= 21;
  const occupancyCount = isDaytime ? 28 + Math.floor(rng() * 24) : 6 + Math.floor(rng() * 10);
  const gammaAlarmCount = rng() < 0.22 ? 1 : 0;
  const neutronAlarmCount = rng() < 0.02 ? 1 : 0;
  let ghostOccupancyLt1s = 0;
  let speedMissingOrZero = Math.floor(occupancyCount * 0.02);
  let speedModeKph: number | null = round1(8.2 + rng() * 2.4);

  let rpmDisconnectCount = 0;
  let rpmOfflineSeconds = 0;
  const cameraDisconnectCount = 0;
  const cameraOfflineSeconds = 0;
  const ocrAttemptCount = Math.max(1, Math.floor(occupancyCount * 0.85));
  const ocrSuccessCount = Math.floor(ocrAttemptCount * 0.94);
  const ocrConfidenceP50 = round3(0.91 + rng() * 0.06);

  // --- Anomaly 1: Lane07 diurnal 4-6 PM PMT thermal oscillation (>25% swing on g2/g4)
  //                + post-tamper alignment shift + service annotation recovery ---
  if (laneNumber === 7) {
    const postTamperStartDay = Math.min(totalDays - 1, 21);
    const recoveryDay = Math.min(totalDays - 1, 14);
    if (totalDays >= 18 && dayOffsetFromEnd === postTamperStartDay && hourUtc === 10) {
      tamperTransitionCount = 1;
      tamperActiveSeconds = 420;
      tamperMedianDwellSec = 420.0;
      faultTicks.push({
        timestampUtc: `${datePrefix}T10:15:00Z`,
        category: "TAMPER",
        severity: "ADVISORY",
      });
    }
    const inPostTamperWindow = totalDays >= 18 && (
      (dayOffsetFromEnd < postTamperStartDay && dayOffsetFromEnd > recoveryDay) ||
      (dayOffsetFromEnd === postTamperStartDay && hourUtc >= 12) ||
      (dayOffsetFromEnd === recoveryDay && hourUtc < 14)
    );
    if (inPostTamperWindow) {
      g2 *= 1.28;
      g4 *= 1.24;
    }

    // Active diurnal 4-6 PM (16:00-18:00 UTC) PMT oscillation (>25% swing on g2 & g4)
    const inDiurnalWindow = dayOffsetFromEnd <= recoveryDay || (dayOffsetFromEnd % 90 < 14);
    if (inDiurnalWindow) {
      let g2Boost = 1.0;
      let g4Boost = 1.0;
      if (hourUtc === 15) {
        g2Boost = 1.18;
        g4Boost = 1.14;
      } else if (hourUtc === 16) {
        g2Boost = 1.36;
        g4Boost = 1.30;
      } else if (hourUtc === 17) {
        g2Boost = 1.44;
        g4Boost = 1.36;
      } else if (hourUtc === 18) {
        g2Boost = 1.34;
        g4Boost = 1.28;
      } else if (hourUtc === 19) {
        g2Boost = 1.14;
        g4Boost = 1.10;
      }
      g2 *= g2Boost;
      g4 *= g4Boost;
    }
  }

  // --- Anomaly 2: Lane12 recurring shift-hour Gamma High bursts (08:00-17:00 UTC, X-ray/NII) ---
  if (laneNumber === 12) {
    const inRecentShiftPattern = dayOffsetFromEnd <= 14 || (dayOffsetFromEnd % 60 < 10);
    if (inRecentShiftPattern && hourUtc >= 8 && hourUtc <= 17 && washoutMult === 1.0) {
      if ((hourUtc + dayOffsetFromEnd) % 3 === 0) {
        gammaHighCount = 1 + ((dayOffsetFromEnd + hourUtc) % 2);
        gammaHighQuickRecoveryCount = gammaHighCount;
        faultTicks.push({
          timestampUtc: `${datePrefix}T${String(hourUtc).padStart(2, "0")}:23:10Z`,
          category: "GAMMA_HIGH",
          severity: "ADVISORY",
        });
      }
    }
  }

  // --- Anomaly 3: Lane19 chattering tamper switch + ghost occupancy bursts + missing speed ---
  if (laneNumber === 19) {
    const inChatterWindow = dayOffsetFromEnd <= 10 || (dayOffsetFromEnd % 75 < 7);
    if (inChatterWindow) {
      if (hourUtc % 2 === 0) {
        tamperTransitionCount = 1 + (hourUtc % 4 === 0 ? 1 : 0);
        const dwell = round1(10.0 + (hourUtc % 9));
        tamperMedianDwellSec = dwell;
        tamperActiveSeconds = Math.round(tamperTransitionCount * dwell);
        faultTicks.push({
          timestampUtc: `${datePrefix}T${String(hourUtc).padStart(2, "0")}:11:05Z`,
          category: "TAMPER",
          severity: "ADVISORY",
        });
      }
      if (isDaytime) {
        ghostOccupancyLt1s = 2 + (hourUtc % 3);
        faultTicks.push({
          timestampUtc: `${datePrefix}T${String(hourUtc).padStart(2, "0")}:34:19Z`,
          category: "GHOST_OCC",
          severity: "ADVISORY",
        });
      }
      speedMissingOrZero = Math.max(1, Math.round(occupancyCount * 0.65));
      speedModeKph = null;
    }
  }

  // --- Anomaly 4: Lane24 early-morning ~06:00 UTC neutron HV corona + single-channel HV short ---
  if (laneNumber === 24) {
    const inCoronaWindow = dayOffsetFromEnd <= 10 || (dayOffsetFromEnd % 80 < 8);
    if (inCoronaWindow) {
      if (hourUtc === 5) {
        n1 *= 3.4;
        neutronChannelSpikes[0] = 2;
      } else if (hourUtc === 6) {
        n1 *= 5.8;
        neutronChannelSpikes[0] = 5;
        neutronHighCount = 1;
        neutronFanoRatio = round3(3.6 + rng() * 0.6);
        faultTicks.push({
          timestampUtc: `${datePrefix}T06:08:44Z`,
          category: "NEUTRON_HIGH",
          severity: "MAINTENANCE",
        });
      } else if (hourUtc === 7) {
        n1 *= 3.0;
        neutronChannelSpikes[0] = 2;
      }
    }
    // Single-channel HV shorting spikes on g3 (high Fano > 3.0 + bidirectional spikes >= 8h/24h)
    if (dayOffsetFromEnd <= 4 && hourUtc % 2 === 0) {
      gammaChannelBidirectionalSpikes[2] = 4 + (hourUtc % 3);
      gammaChannelFano[2] = round3(4.8 + rng() * 0.9);
      gammaFanoRatio = round3(3.9 + rng() * 0.7);
      g3 *= 1.12;
    }
  }

  // --- Anomaly 5: Correlated 5-lane network dropout burst (Lanes 01-05) ---
  if (laneNumber >= 1 && laneNumber <= 5 && isCorrelatedNetworkBurstHour(dayOffsetFromEnd, hourUtc)) {
    rpmDisconnectCount = 1;
    rpmOfflineSeconds = 18;
    faultTicks.push({
      timestampUtc: `${datePrefix}T14:22:01Z`,
      category: "RPM_OFFLINE",
      severity: "CRITICAL",
    });
  }

  // --- Anomaly 6: Lane28 multi-year summer-afternoon within-hour Fano degradation (1.04 -> 1.95
  //                during 12:00-16:00) + mild YoY seasonal widening (DIAG-GAMMA-SEASONAL) ---
  if (laneNumber === SEASONAL_DEGRADATION_LANE_NUMBER) {
    const degradation = lane28SeasonalDegradationProgress(dayOffsetFromEnd, totalDays);
    const date = new Date(bucketHourEpochSec * 1000);
    const monthOfYear = date.getUTCMonth() + 1;
    const startOfYearSec = Date.UTC(date.getUTCFullYear(), 0, 1) / 1000;
    const dayOfYear = (bucketHourEpochSec - startOfYearSec) / 86_400;
    const seasonalCos = Math.cos(((dayOfYear - 196) / 365.25) * 2 * Math.PI);

    // Mild YoY seasonal widening on top of the shared ±4% benign wave (Year 1: ±4% -> Latest: ±13%)
    if (degradation > 0) {
      const widenedSeasonalMult = (1.0 + (0.04 + 0.09 * degradation) * seasonalCos) / seasonalMult;
      g1 *= widenedSeasonalMult;
      g2 *= widenedSeasonalMult;
      g3 *= widenedSeasonalMult;
      g4 *= widenedSeasonalMult;
    }

    // Summer-afternoon (12:00-16:00) within-hour Fano degradation: 1.04 in Year 1 -> 1.95 in latest year
    const summerWeight = monthOfYear >= 6 && monthOfYear <= 8
      ? 1.0
      : (monthOfYear === 5 || monthOfYear === 9 ? 0.45 : 0.0);
    if (summerWeight > 0 && hourUtc >= 12 && hourUtc <= 16) {
      const fanoJitter = (gammaFanoRatio - 1.07) * 0.43;
      const targetFano = round3(1.04 + 0.91 * degradation * summerWeight + fanoJitter);
      gammaFanoRatio = targetFano;
      gammaChannelFano[1] = round3(Math.max(gammaChannelFano[1], targetFano));
      gammaChannelFano[3] = round3(Math.max(gammaChannelFano[3], targetFano));
    }
  }

  const gammaChannelMeans: [number, number, number, number] = [
    round2(g1),
    round2(g2),
    round2(g3),
    round2(g4),
  ];
  const gammaChannelMin: [number, number, number, number] = [
    round2(g1 * (gammaChannelBidirectionalSpikes[0] > 0 ? 0.52 : 0.91)),
    round2(g2 * (gammaChannelBidirectionalSpikes[1] > 0 ? 0.52 : 0.91)),
    round2(g3 * (gammaChannelBidirectionalSpikes[2] > 0 ? 0.45 : 0.91)),
    round2(g4 * (gammaChannelBidirectionalSpikes[3] > 0 ? 0.52 : 0.91)),
  ];
  const gammaChannelMax: [number, number, number, number] = [
    round2(g1 * (gammaChannelBidirectionalSpikes[0] > 0 ? 1.75 : 1.09)),
    round2(g2 * (gammaChannelBidirectionalSpikes[1] > 0 ? 1.75 : 1.09)),
    round2(g3 * (gammaChannelBidirectionalSpikes[2] > 0 ? 1.92 : 1.09)),
    round2(g4 * (gammaChannelBidirectionalSpikes[3] > 0 ? 1.75 : 1.09)),
  ];

  const gammaBgMean = round2(g1 + g2 + g3 + g4);
  const gammaBgVariance = round2(gammaBgMean * gammaFanoRatio);
  const gammaStd = Math.sqrt(Math.max(1, gammaBgVariance));

  const neutronChannelMeans: [number, number, number, number] = [
    round3(n1),
    round3(n2),
    round3(n3),
    round3(n4),
  ];
  const neutronChannelMax: [number, number, number, number] = [
    round3(n1 * (neutronChannelSpikes[0] > 0 ? 2.6 : 1.45)),
    round3(n2 * 1.45),
    round3(n3 * 1.45),
    round3(n4 * 1.45),
  ];
  const neutronBgMean = round3(n1 + n2 + n3 + n4);
  const neutronBgVariance = round3(neutronBgMean * neutronFanoRatio);

  return {
    bucketHourEpochSec,
    bucketHourUtc,
    laneUid: laneUidFor(laneNumber),
    laneLabel: laneLabelFor(laneNumber),
    equipmentFamily: "RAPISCAN_RPM",
    driverModel: "Rapiscan TSA VM-250",
    operationalView: operationalViewFor(laneNumber),

    gammaSampleCount: 3600,
    gammaBgMean,
    gammaBgP50: round2(gammaBgMean * 0.996),
    gammaBgP95: round2(gammaBgMean + 1.645 * gammaStd),
    gammaBgMin: round2(Math.max(1, gammaBgMean - 2.4 * gammaStd)),
    gammaBgMax: round2(gammaBgMean + 2.8 * gammaStd),
    gammaBgVariance,
    gammaFanoRatio,

    gammaChannelMeans,
    gammaChannelMin,
    gammaChannelMax,
    gammaChannelFano,
    gammaChannelBidirectionalSpikes,

    neutronSampleCount: 3600,
    neutronBgMean,
    neutronBgP50: round3(neutronBgMean * 0.97),
    neutronBgP95: round3(neutronBgMean * 1.65),
    neutronBgMax: round3(neutronBgMean * (neutronChannelSpikes[0] > 0 ? 3.2 : 2.1)),
    neutronBgVariance,
    neutronFanoRatio,

    neutronChannelMeans,
    neutronChannelMax,
    neutronChannelSpikes,

    gammaHighCount,
    gammaLowCount: 0,
    neutronHighCount,
    gammaHighQuickRecoveryCount,
    subThresholdGammaAlarmCount: 0,
    bgSuppressionDipCount: 0,
    masterOnlyGammaInducedNeutronAlarms: 0,

    occupancyCount,
    gammaAlarmCount,
    neutronAlarmCount,
    gammaAndNeutronAlarmCount: 0,
    ghostOccupancyLt1s,
    speedSampleCount: Math.max(0, occupancyCount - speedMissingOrZero),
    speedMissingOrZero,
    speedArtifactGt100Count: 0,
    speedModeKph,

    tamperTransitionCount,
    tamperActiveSeconds,
    tamperMedianDwellSec,

    rpmDisconnectCount,
    rpmOfflineSeconds,
    cameraDisconnectCount,
    cameraOfflineSeconds,
    nightLowLumaPct: hourUtc < 5 || hourUtc > 21 ? round1(4.0 + rng() * 6.0) : null,
    ocrAttemptCount,
    ocrSuccessCount,
    ocrConfidenceP50,
    webrelayErrorCount: 0,

    faultTicks,
  };
}

function buildMobileHourRollups(
  bucketHourEpochSec: number,
  progressFrac: number,
  dayIndex: number,
  hourUtc: number,
  rng: () => number,
): MobileHourRollupRecord[] {
  // Mobile patrol shifts run 07:00-19:00 UTC
  if (hourUtc < 7 || hourUtc > 19) return [];
  const bucketHourUtc = formatUtcHourIso(bucketHourEpochSec);
  const shiftFrac = (hourUtc - 7) / 12;

  // RS350-Unit01: gradual Li-ion runtime decay (580 -> 350 min) + cold-start stabilization drift (115 -> 340s)
  const rs350Runtime = round1(580.0 - 230.0 * progressFrac + (rng() - 0.5) * 4.0);
  const rs350P50 = round1(58.0 + 92.0 * progressFrac + (rng() - 0.5) * 3.0);
  const rs350P95 = round1(115.0 + 225.0 * progressFrac + (rng() - 0.5) * 6.0);
  const rs350LockLoss = progressFrac > 0.75 && hourUtc === 7 && dayIndex % 2 === 0 ? 1 : 0;

  // KromekD5-Unit02: Li-ion runtime decay (540 -> 385 min) + cold-start drift + K-40/FWHM drift
  const d5Runtime = round1(540.0 - 155.0 * progressFrac + (rng() - 0.5) * 4.0);
  const d5P50 = round1(62.0 + 74.0 * progressFrac + (rng() - 0.5) * 3.0);
  const d5P95 = round1(120.0 + 198.0 * progressFrac + (rng() - 0.5) * 5.0);
  const d5K40 = round2(0.2 + 2.15 * progressFrac + (rng() - 0.5) * 0.08);
  const d5Fwhm = round2(6.8 + 1.75 * progressFrac + (rng() - 0.5) * 0.06);

  return [
    {
      bucketHourEpochSec,
      bucketHourUtc,
      deviceUid: "urn:osh:mobile:rs350-01",
      label: "RS350-Unit01",
      deviceModel: "RS-350",
      firmwareVersion: "2.4.1",
      equipmentFamily: "MOBILE_SPECTROSCOPIC",
      batteryChargeMinPct: round1(Math.max(15, 95 - shiftFrac * 62)),
      batteryChargeMaxPct: round1(Math.min(100, 99 - shiftFrac * 55)),
      estimatedFullRuntimeMin: rs350Runtime,
      coldStartStabP50Sec: rs350P50,
      coldStartStabP95Sec: rs350P95,
      stabilizationLockLossCount: rs350LockLoss,
      k40PeakDriftPct: round2(0.25 + 0.55 * progressFrac),
      energyResolutionFwhmPct: round2(6.9 + 0.4 * progressFrac),
      rtcClockSkewMaxSec: round2(0.8 + 1.4 * progressFrac),
      gpsFixSamples: 60,
      gpsFixLostSamples: rng() < 0.05 ? 1 : 0,
      disconnectCount: 0,
      offlineSeconds: 0,
    },
    {
      bucketHourEpochSec,
      bucketHourUtc,
      deviceUid: "urn:osh:mobile:kromek-d5-02",
      label: "KromekD5-Unit02",
      deviceModel: "Kromek D5",
      firmwareVersion: "3.1.0",
      equipmentFamily: "MOBILE_SPECTROSCOPIC",
      batteryChargeMinPct: round1(Math.max(18, 96 - shiftFrac * 58)),
      batteryChargeMaxPct: round1(Math.min(100, 99 - shiftFrac * 52)),
      estimatedFullRuntimeMin: d5Runtime,
      coldStartStabP50Sec: d5P50,
      coldStartStabP95Sec: d5P95,
      stabilizationLockLossCount: progressFrac > 0.8 && hourUtc === 8 && dayIndex % 3 === 0 ? 1 : 0,
      k40PeakDriftPct: d5K40,
      energyResolutionFwhmPct: d5Fwhm,
      rtcClockSkewMaxSec: round2(0.6 + 1.1 * progressFrac),
      gpsFixSamples: 60,
      gpsFixLostSamples: rng() < 0.06 ? 1 : 0,
      disconnectCount: 0,
      offlineSeconds: 0,
    },
  ];
}

function buildHostHourRollup(
  bucketHourEpochSec: number,
  progressFrac: number,
  dayOffsetFromEnd: number,
  hourUtc: number,
  rng: () => number,
): HostHourRollupRecord {
  const bucketHourUtc = formatUtcHourIso(bucketHourEpochSec);

  // Gradual NVMe SMART wear (2% -> 83%) & spare depletion (100% -> 13%)
  const nvmeWearPctUsed = round1(2.0 + 81.0 * progressFrac);
  const nvmeAvailableSparePct = round1(Math.max(10.0, 100.0 - 87.0 * progressFrac));
  const nvmeProjectedEnduranceYrs = round2(Math.max(0.4, 12.5 * (1.0 - 0.93 * progressFrac)));
  const nvmeMediaErrors = dayOffsetFromEnd <= 7 ? 2 : 0;

  // Gradual UPS full-charge runtime decay (54 -> 34 min) + recurring brownouts (>=6 in trailing 30d)
  const upsFullChargeRuntimeMin = round1(54.0 - 20.0 * progressFrac);
  const isRecentBrownout =
    dayOffsetFromEnd <= 28 &&
    dayOffsetFromEnd > 0 &&
    dayOffsetFromEnd % 4 === 1 &&
    hourUtc === 15;
  const isHistoricalBrownout =
    dayOffsetFromEnd > 28 && dayOffsetFromEnd % 35 === 3 && hourUtc === 16;
  const isBrownout = isRecentBrownout || isHistoricalBrownout;

  const isBurstHour = isCorrelatedNetworkBurstHour(dayOffsetFromEnd, hourUtc);
  const diskUsedPct = round1(24.0 + 54.0 * progressFrac);
  const diskTotalBytes = 1_000_000_000_000;
  const diskUsedBytes = Math.round((diskUsedPct / 100.0) * diskTotalBytes);

  return {
    bucketHourEpochSec,
    bucketHourUtc,
    osFamily: "Ubuntu 24.04 LTS",
    ssdModel: "Enterprise NVMe PM9A3",

    nvmeWearPctUsed,
    nvmeAvailableSparePct,
    nvmeMediaErrors,
    nvmeUnsafeShutdowns: Math.floor(1 + 9 * progressFrac),
    nvmeTempCMax: round1(38.0 + 8.0 * progressFrac + (hourUtc >= 14 && hourUtc <= 18 ? 4.0 : 0.0)),
    nvmeProjectedEnduranceYrs,
    usbBackupWearPctUsed: round1(1.0 + 24.0 * progressFrac),
    hoursSinceVerifiedBackup: round1((hourUtc % 24) + 0.4),
    backupEnabled: true,

    diskUsedPct,
    diskUsedBytes,
    diskTotalBytes,

    cpuTempCMax: round1(49.0 + (hourUtc >= 14 && hourUtc <= 18 ? 9.0 : 0.0) + rng() * 4.0),
    cpuThermalThrottleDelta: 0,
    cpuThermalThrottleCount: 0,

    nicLinkSpeedMbps: 1000,
    nicRxTxErrorsDelta: isBurstHour ? 14 : 0,
    nicRxDroppedDelta: isBurstHour ? 42 : 0,
    nicCarrierChangesDelta: isBurstHour ? 1 : 0,
    ntpMaxOffsetMs: round2(1.1 + rng() * 1.8),
    ntpSynced: true,
    tlsCertDaysRemaining: Math.max(15, 365 - ((3650 - dayOffsetFromEnd) % 330)),

    upsStatus: isBrownout ? "ON_BATTERY" : "ONLINE",
    upsOnBatteryEvents: isBrownout ? 1 : 0,
    upsBrownoutCount: isBrownout ? 1 : 0,
    upsReplaceBattery: dayOffsetFromEnd <= 7,
    upsFullChargeRuntimeMin,
    upsInputVoltageMin: isBrownout ? round1(99.5 + rng() * 4.0) : round1(119.2 + rng() * 1.5),

    uffSmbErrorCount: 0,
    uffSmbLatencyP95Ms: round1(18.0 + rng() * 12.0),
    tunnelDisconnectCount: 0,

    jvmHeapUsedPct: round1(38.0 + rng() * 12.0),
    jvmGcPauseMs: Math.round(14 + rng() * 18),
    activeThreads: Math.round(92 + rng() * 16),
  };
}

/**
 * Generate deterministic monthly gzipped NDJSON subsystem health rollup shards
 * (`rollups/{lanes,mobile,host}/YYYY-MM.ndjson.gz`) and `annotations.v1.json`
 * under `<stateRoot>/subsystem-health/`.
 */
export function generateTenYearSubsystemHealth(
  options: SubsystemHealthSeedOptions,
): SubsystemHealthSeedSummary {
  const days = options.days ?? DEFAULT_DAYS;
  const endDateExclusive = options.endDateExclusive ?? DEFAULT_END_DATE_EXCLUSIVE;
  const laneCount = options.laneCount ?? DEFAULT_LANE_COUNT;
  const seed = options.seed ?? DEFAULT_SEED;

  if (!Number.isInteger(days) || days < 1 || days > 36520) {
    throw new Error(`days must be an integer between 1 and 36520, got ${days}`);
  }
  if (!Number.isInteger(laneCount) || laneCount < 24 || laneCount > 250) {
    throw new Error(`laneCount must be an integer between 24 and 250, got ${laneCount}`);
  }

  const endEpochSec = parseUtcDateEpochSec(endDateExclusive);
  const startEpochSec = endEpochSec - days * 86_400;
  const startDate = formatUtcDate(startEpochSec);

  const subsystemHealthDir = join(options.stateRoot, "subsystem-health");
  const lanesDir = join(subsystemHealthDir, "rollups", "lanes");
  const mobileDir = join(subsystemHealthDir, "rollups", "mobile");
  const hostDir = join(subsystemHealthDir, "rollups", "host");
  mkdirSync(lanesDir, {recursive: true});
  mkdirSync(mobileDir, {recursive: true});
  mkdirSync(hostDir, {recursive: true});

  const laneMonthsWritten: string[] = [];
  const mobileMonthsWritten: string[] = [];
  const hostMonthsWritten: string[] = [];
  let laneRollupCount = 0;
  let mobileRollupCount = 0;
  let hostRollupCount = 0;

  let currentMonth = "";
  let laneLines: string[] = [];
  let mobileLines: string[] = [];
  let hostLines: string[] = [];

  const flushMonth = (ym: string) => {
    if (!ym) return;
    if (laneLines.length > 0) {
      atomicWriteFile0600(join(lanesDir, `${ym}.ndjson.gz`), gzipSync(Buffer.from(laneLines.join(""), "utf8")));
      laneMonthsWritten.push(ym);
      laneLines = [];
    }
    if (mobileLines.length > 0) {
      atomicWriteFile0600(join(mobileDir, `${ym}.ndjson.gz`), gzipSync(Buffer.from(mobileLines.join(""), "utf8")));
      mobileMonthsWritten.push(ym);
      mobileLines = [];
    }
    if (hostLines.length > 0) {
      atomicWriteFile0600(join(hostDir, `${ym}.ndjson.gz`), gzipSync(Buffer.from(hostLines.join(""), "utf8")));
      hostMonthsWritten.push(ym);
      hostLines = [];
    }
  };

  for (let dayIndex = 0; dayIndex < days; dayIndex++) {
    const dayEpochSec = startEpochSec + dayIndex * 86_400;
    const dayOffsetFromEnd = days - dayIndex; // 1 = final day before endDateExclusive
    const progressFrac = days <= 1 ? 1.0 : dayIndex / (days - 1);
    const ym = yearMonthOf(dayEpochSec);
    if (currentMonth && ym !== currentMonth) {
      flushMonth(currentMonth);
    }
    currentMonth = ym;

    const rng = mulberry32((seed ^ Math.imul(dayIndex + 1, 2654435761)) >>> 0);
    for (let hourUtc = 0; hourUtc < 24; hourUtc++) {
      const bucketHourEpochSec = dayEpochSec + hourUtc * 3600;

      for (let lane = 1; lane <= laneCount; lane++) {
        const rec = buildLaneHourRollup(lane, bucketHourEpochSec, dayOffsetFromEnd, hourUtc, days, rng);
        laneLines.push(`${JSON.stringify(rec)}\n`);
        laneRollupCount++;
      }

      const mobiles = buildMobileHourRollups(bucketHourEpochSec, progressFrac, dayIndex, hourUtc, rng);
      for (const m of mobiles) {
        mobileLines.push(`${JSON.stringify(m)}\n`);
        mobileRollupCount++;
      }

      const host = buildHostHourRollup(bucketHourEpochSec, progressFrac, dayOffsetFromEnd, hourUtc, rng);
      hostLines.push(`${JSON.stringify(host)}\n`);
      hostRollupCount++;
    }
  }
  flushMonth(currentMonth);

  const annotations = buildSeededServiceAnnotations(endEpochSec, days);
  const annotationsPath = join(subsystemHealthDir, "annotations.v1.json");
  const annotationsDocument = {
    schemaVersion: 1,
    updatedAt: formatUtcHourIso(endEpochSec),
    annotations,
  };
  atomicWriteFile0600(annotationsPath, `${JSON.stringify(annotationsDocument, null, 2)}\n`);

  return {
    stateRoot: options.stateRoot,
    subsystemHealthDir,
    startDate,
    endDateExclusive,
    days,
    laneCount,
    laneMonthsWritten,
    mobileMonthsWritten,
    hostMonthsWritten,
    laneRollupCount,
    mobileRollupCount,
    hostRollupCount,
    annotationCount: annotations.length,
    annotationsPath,
  };
}
