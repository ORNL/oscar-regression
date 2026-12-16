import {inflateRawSync} from "node:zlib";
import type {APIRequestContext, Locator, Page, Route} from "playwright";
import type {BrowserHarness} from "./browser.js";
import {validateUpsStatusPayload} from "./storage-oracles.js";
import {
  ADVERSARIAL_CONTAINS_QUERY,
  ADVERSARIAL_SEARCH_LIMIT,
  ADVERSARIAL_STARTS_WITH_QUERY,
  ADVERSARIAL_VEHICLE_SEARCH_BURST_MAX_MS,
  ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
  assessAdversarialVehicleSearchResponse,
  assessConcurrentVehicleSearchBurst,
  extractNormalizedPassVehicleIds,
} from "./hardening-oracles.js";
import {prepareBulkAdjudicationDialogForSubmit} from "./operator-assessment.js";
import type {ResultStatus, SuiteConfig} from "./types.js";
import {describeError, poll, sleep} from "./util.js";

export const TEN_YEAR_ARCHIVE_MIN_OBSERVATION_COUNT = 100_000;
export const TEN_YEAR_ARCHIVE_MIN_AGE_DAYS = 365;
export const PRESERVE_PRE_INDEXED_CARGO_UFF_MIN_COUNT = 1_000;
export const TEN_YEAR_ALL_VEHICLES_REPORT_MAX_MS = 90_000;
export const TEN_YEAR_SUPPORT_BUNDLE_MAX_MS = 30_000;
export const TEN_YEAR_UFF_SEARCH_MAX_MS = 3_000;
export const TEN_YEAR_EML_QUERY_MAX_MS = 3_000;
export const TEN_YEAR_OFFLINE_LANE_LATEST_MAX_MS = 1_500;
export const TEN_YEAR_ALARM_COUNT_MAX_MS = 3_000;
export const TEN_YEAR_SPATIAL_BBOX_MAX_MS = 5_000;
export const TEN_YEAR_MIN_JPEG_BYTES = 2_048;
export const TEN_YEAR_MIN_TIFF_BYTES = 50_000;
export const TEN_YEAR_MIN_SUPPORT_BUNDLE_BYTES = 2_048;

export interface HistoricalDecadeBand {
  label: string;
  date: string;
  lane: number;
}

export const TEN_YEAR_HISTORICAL_BANDS: readonly HistoricalDecadeBand[] = [
  {label: "Y1-2017", date: "2017-07-15", lane: 5},
  {label: "Y5-2021", date: "2021-07-15", lane: 15},
  {label: "Y8-2024", date: "2024-07-15", lane: 25},
  {label: "Y10-2026", date: "2026-07-15", lane: 35},
];

export interface ConSysDatastreamSummary {
  id: string;
  outputName: string;
  name?: string;
  systemUid?: string;
  phenomenonTimeStart?: string;
  phenomenonTimeEnd?: string;
}

export interface ConSysControlStreamSummary {
  id: string;
  inputName: string;
  name?: string;
  systemUid?: string;
}

export interface TenYearArchiveEligibilityInput {
  tenYearObservationCount: number;
  earliestTimestampIso?: string | null;
  nowMs?: number;
}

export interface TenYearArchiveEligibilityResult {
  eligible: boolean;
  archiveAgeDays: number | null;
  reason: string;
}

export function assessTenYearArchiveEligibility(
  input: TenYearArchiveEligibilityInput,
): TenYearArchiveEligibilityResult {
  const nowMs = input.nowMs ?? Date.now();
  const count = Number.isFinite(input.tenYearObservationCount) ? input.tenYearObservationCount : 0;
  let archiveAgeDays: number | null = null;
  if (input.earliestTimestampIso) {
    const parsed = Date.parse(input.earliestTimestampIso);
    if (Number.isFinite(parsed)) {
      archiveAgeDays = Math.floor((nowMs - parsed) / 86_400_000);
    }
  }
  const byCount = count > TEN_YEAR_ARCHIVE_MIN_OBSERVATION_COUNT;
  const byAge = archiveAgeDays !== null && archiveAgeDays >= TEN_YEAR_ARCHIVE_MIN_AGE_DAYS;
  const eligible = byCount || byAge;
  const reason = eligible
    ? `eligible (tenYearCount=${count}, archiveAgeDays=${archiveAgeDays ?? "unknown"})`
    : `fresh/small fixture (tenYearCount=${count} <= ${TEN_YEAR_ARCHIVE_MIN_OBSERVATION_COUNT}, archiveAgeDays=${archiveAgeDays ?? "unknown"} < ${TEN_YEAR_ARCHIVE_MIN_AGE_DAYS})`;
  return {eligible, archiveAgeDays, reason};
}

export interface PreIndexedCargoUffDecision {
  preserve: boolean;
  enabled: boolean;
  indexedCount: number;
  truncated: boolean | null;
}

export function extractCargoUffIndexedCount(payload: unknown): number {
  if (!payload || typeof payload !== "object") return 0;
  const obj = payload as Record<string, unknown>;
  const raw = obj.indexedCount ?? obj.indexCount ?? obj.totalIndexed ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

export function shouldPreservePreIndexedCargoUff(
  activePayload: unknown,
  minArchiveCount = PRESERVE_PRE_INDEXED_CARGO_UFF_MIN_COUNT,
): PreIndexedCargoUffDecision {
  if (!activePayload || typeof activePayload !== "object") {
    return {preserve: false, enabled: false, indexedCount: 0, truncated: null};
  }
  const obj = activePayload as Record<string, unknown>;
  const enabled = obj.enabled === true;
  const indexedCount = extractCargoUffIndexedCount(obj);
  const truncated = typeof obj.truncated === "boolean" ? obj.truncated : null;
  return {
    preserve: enabled && indexedCount >= minArchiveCount,
    enabled,
    indexedCount,
    truncated,
  };
}

export function normalizeLaneMatchTokens(laneNameOrNumber: string | number): {
  paddedSlug: string;
  compactLower: string;
  rawLower: string;
} {
  if (typeof laneNameOrNumber === "number") {
    const padded = String(laneNameOrNumber).padStart(2, "0");
    return {
      paddedSlug: `lane-${padded}`,
      compactLower: `lane${padded}`,
      rawLower: `lane${laneNameOrNumber}`,
    };
  }
  const trimmed = laneNameOrNumber.trim();
  const numMatch = trimmed.match(/lane[\s_-]*(\d+)/i);
  if (numMatch?.[1]) {
    const num = Number(numMatch[1]);
    const padded = String(num).padStart(2, "0");
    return {
      paddedSlug: `lane-${padded}`,
      compactLower: `lane${padded}`,
      rawLower: trimmed.toLowerCase(),
    };
  }
  const lower = trimmed.toLowerCase();
  return {
    paddedSlug: lower,
    compactLower: lower.replaceAll(/[\s_-]+/g, ""),
    rawLower: lower,
  };
}

export function findDatastreamForLane(
  datastreams: readonly ConSysDatastreamSummary[],
  laneNameOrNumber: string | number,
  outputName: string,
): ConSysDatastreamSummary | undefined {
  const tokens = normalizeLaneMatchTokens(laneNameOrNumber);
  const targetOutput = outputName.toLowerCase();
  return datastreams.find((ds) => {
    if (ds.outputName.toLowerCase() !== targetOutput) return false;
    const uid = (ds.systemUid ?? "").toLowerCase();
    const name = (ds.name ?? "").toLowerCase();
    const compactUid = uid.replaceAll(/[\s_-]+/g, "");
    const compactName = name.replaceAll(/[\s_-]+/g, "");
    return uid.includes(tokens.paddedSlug) ||
      uid.includes(tokens.rawLower) ||
      compactUid.endsWith(tokens.compactLower) ||
      name.includes(tokens.rawLower) ||
      compactName.includes(tokens.compactLower);
  });
}

function extractPassesArray(payload: unknown): Array<Record<string, unknown>> {
  if (!payload || typeof payload !== "object") return [];
  const obj = payload as Record<string, unknown>;
  const raw = Array.isArray(obj.passes)
    ? obj.passes
    : Array.isArray(obj.items)
      ? obj.items
      : [];
  return raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
}

function passHasNonEmptyVehicleId(pass: Record<string, unknown>): boolean {
  const direct = [pass.vehicleId, pass.normalizedVehicleId, pass.formattedVehicleId];
  for (const candidate of direct) {
    if (typeof candidate === "string" && candidate.trim().length > 0) return true;
  }
  const ocr = pass.ocr;
  if (ocr && typeof ocr === "object") {
    const ocrObj = ocr as Record<string, unknown>;
    if (typeof ocrObj.normalizedValue === "string" && ocrObj.normalizedValue.trim().length > 0) return true;
    if (typeof ocrObj.value === "string" && ocrObj.value.trim().length > 0) return true;
  }
  return false;
}

export interface UnboundedVehicleSearchAssessment {
  passed: boolean;
  passCount: number;
  totalMatched: number;
  truncated: boolean;
  nonEmptyVehicleIdCount: number;
  reason: string;
}

export function assessUnboundedVehicleSearchResponse(
  status: number,
  payload: unknown,
  options: {expectedLimit: number; durationMs: number; maxMs: number; minTotalMatched?: number},
): UnboundedVehicleSearchAssessment {
  const minTotalMatched = options.minTotalMatched ?? 1_000;
  const obj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const passes = extractPassesArray(obj);
  const totalMatched = Number(obj.totalMatched ?? obj.totalMatchedBeforeLimit ?? 0);
  const truncated = obj.truncated === true;
  const nonEmptyVehicleIdCount = passes.filter(passHasNonEmptyVehicleId).length;
  const passed = status === 200 &&
    options.durationMs <= options.maxMs &&
    passes.length === options.expectedLimit &&
    truncated &&
    Number.isFinite(totalMatched) &&
    totalMatched >= minTotalMatched &&
    nonEmptyVehicleIdCount === passes.length;
  const reason = `HTTP ${status}; ms=${Math.round(options.durationMs)}/${options.maxMs}; ` +
    `passes=${passes.length}/${options.expectedLimit}; nonEmptyVehicleId=${nonEmptyVehicleIdCount}/${passes.length}; ` +
    `truncated=${String(truncated)}; totalMatched=${totalMatched}`;
  return {
    passed,
    passCount: passes.length,
    totalMatched: Number.isFinite(totalMatched) ? totalMatched : 0,
    truncated,
    nonEmptyVehicleIdCount,
    reason,
  };
}

export interface MultiPassVehicleSearchAssessment {
  passed: boolean;
  passCount: number;
  totalMatched: number;
  reason: string;
}

export function assessMultiPassVehicleSearchResponse(
  status: number,
  payload: unknown,
  options: {minPasses: number; durationMs: number; maxMs: number},
): MultiPassVehicleSearchAssessment {
  const obj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const passes = extractPassesArray(obj);
  const totalMatched = Number(obj.totalMatched ?? obj.totalMatchedBeforeLimit ?? 0);
  const passed = status === 200 &&
    options.durationMs <= options.maxMs &&
    passes.length >= options.minPasses &&
    Number.isFinite(totalMatched) &&
    totalMatched >= options.minPasses;
  const reason = `HTTP ${status}; ms=${Math.round(options.durationMs)}/${options.maxMs}; ` +
    `passes=${passes.length} (>=${options.minPasses}); totalMatched=${totalMatched}`;
  return {
    passed,
    passCount: passes.length,
    totalMatched: Number.isFinite(totalMatched) ? totalMatched : 0,
    reason,
  };
}

export function assessEmlSchemaEvolutionResponse(
  status: number,
  payload: unknown,
  durationMs: number,
  maxMs = TEN_YEAR_EML_QUERY_MAX_MS,
): {passed: boolean; itemCount: number; reason: string} {
  const hasItemsArray = Boolean(
    payload && typeof payload === "object" && Array.isArray((payload as {items?: unknown}).items),
  );
  const itemCount = hasItemsArray ? ((payload as {items: unknown[]}).items.length) : -1;
  const passed = status === 200 && durationMs < maxMs && hasItemsArray;
  return {
    passed,
    itemCount,
    reason: `HTTP ${status}; ms=${Math.round(durationMs)}/<${maxMs}; itemsArray=${hasItemsArray}; items=${itemCount}`,
  };
}

export function assessHistoricalLaneLatestResponse(
  status: number,
  payload: unknown,
  durationMs: number,
  maxMs = TEN_YEAR_OFFLINE_LANE_LATEST_MAX_MS,
): {passed: boolean; itemCount: number; phenomenonTime: string; reason: string} {
  const items = payload && typeof payload === "object" && Array.isArray((payload as {items?: unknown[]}).items)
    ? (payload as {items: Array<Record<string, unknown>>}).items
    : [];
  const phenomenonTime = typeof items[0]?.phenomenonTime === "string" ? items[0].phenomenonTime : "";
  const passed = status === 200 && items.length === 1 && durationMs < maxMs;
  return {
    passed,
    itemCount: items.length,
    phenomenonTime,
    reason: `HTTP ${status}; ms=${Math.round(durationMs)}/<${maxMs}; items=${items.length}; phenomenonTime=${phenomenonTime || "none"}`,
  };
}

export function extractRetainedMediaFramePath(manifestPayload: unknown): string | null {
  if (!manifestPayload || typeof manifestPayload !== "object") return null;
  const mediaSets = (manifestPayload as {mediaSets?: unknown}).mediaSets;
  if (!Array.isArray(mediaSets) || mediaSets.length === 0) return null;
  for (const rawSet of mediaSets) {
    if (!rawSet || typeof rawSet !== "object") continue;
    const assets = (rawSet as {assets?: unknown}).assets;
    if (!Array.isArray(assets) || assets.length === 0) continue;
    const candidatePath = (entry: unknown): string | null => {
      if (!entry || typeof entry !== "object") return null;
      const obj = entry as Record<string, unknown>;
      const raw = typeof obj.path === "string"
        ? obj.path
        : typeof obj.url === "string"
          ? obj.url
          : "";
      const cleaned = raw.trim().replace(/^\/+/, "");
      return cleaned || null;
    };
    const frame03 = assets
      .map(candidatePath)
      .find((p): p is string => Boolean(p && p.endsWith("frame-03.jpg")));
    if (frame03) return frame03;
    const first = assets.map(candidatePath).find((p): p is string => Boolean(p));
    if (first) return first;
  }
  return null;
}

export function hasValidJpegMagic(bytes: Buffer, minBytes = TEN_YEAR_MIN_JPEG_BYTES): boolean {
  return bytes.length > minBytes && bytes[0] === 0xff && bytes[1] === 0xd8;
}

export function hasValidTiffMagic(bytes: Buffer, minBytes = TEN_YEAR_MIN_TIFF_BYTES): boolean {
  if (bytes.length <= minBytes || bytes.length < 4) return false;
  const isLittleEndian = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
  const isBigEndian = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
  return isLittleEndian || isBigEndian;
}

export function hasValidPdfMagic(bytes: Buffer, minBytes = 100): boolean {
  return bytes.length > minBytes && bytes.subarray(0, 5).toString("ascii") === "%PDF-";
}

export function hasValidZipMagic(bytes: Buffer, minBytes = 100): boolean {
  return bytes.length > minBytes &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;
}

export function extractReportPathFromCommandStatus(statusPayload: unknown): string {
  if (!statusPayload || typeof statusPayload !== "object") return "";
  const obj = statusPayload as Record<string, unknown>;
  const results = obj.results;
  if (!Array.isArray(results) || results.length === 0) return "";
  const first = results[0];
  if (!first || typeof first !== "object") return "";
  const data = (first as Record<string, unknown>).data;
  if (typeof data === "string") return data.trim();
  if (data && typeof data === "object") {
    const reportPath = (data as Record<string, unknown>).reportPath;
    if (typeof reportPath === "string") return reportPath.trim();
  }
  return "";
}

export function normalizeReportBucketPath(reportPath: string): string {
  const trimmed = reportPath.trim().replace(/^\/+/, "");
  if (!trimmed) return "";
  if (trimmed.startsWith("sensorhub/")) return `/${trimmed}`;
  if (trimmed.startsWith("buckets/")) return `/sensorhub/${trimmed}`;
  if (/^reports\//i.test(trimmed)) return `/sensorhub/buckets/${trimmed}`;
  return `/sensorhub/buckets/reports/${trimmed}`;
}

export interface TenYearReportSpec {
  id: string;
  reportType: string;
  span: "1yr" | "10yr";
  format: "pdf" | "csv" | "json" | "xlsx";
  startDateTime: string;
  endDateTime: string;
  laneUID: string;
  eventType: string;
  requireNonEmptyPasses?: boolean;
  maxLatencyMs?: number;
}

export function buildTenYearMultiYearReportSpecs(options: {
  nowIso: string;
  laneUidForLaneReport: string;
}): TenYearReportSpec[] {
  const nowMs = Date.parse(options.nowIso);
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const endDateTime = new Date(safeNowMs).toISOString();
  const start1yr = new Date(safeNowMs - 365 * 86_400_000).toISOString();
  const start10yr = "2016-01-01T00:00:00Z";
  const allVehiclesSpec = JSON.stringify({vehicleId: "", matchMode: "is_not_empty"});

  return [
    {
      id: "EVENT_JSON_10yr",
      reportType: "EVENT_JSON",
      span: "10yr",
      format: "json",
      startDateTime: start10yr,
      endDateTime,
      laneUID: "NONE",
      eventType: "ALARMS",
    },
    {
      id: "LANE_CSV_1yr",
      reportType: "LANE_CSV",
      span: "1yr",
      format: "csv",
      startDateTime: start1yr,
      endDateTime,
      laneUID: options.laneUidForLaneReport || "urn:osh:system:lane:lane-01",
      eventType: "NONE",
    },
    {
      id: "RDS_SITE_PDF_1yr",
      reportType: "RDS_SITE",
      span: "1yr",
      format: "pdf",
      startDateTime: start1yr,
      endDateTime,
      laneUID: "NONE",
      eventType: "NONE",
    },
    {
      id: "RDS_SITE_PDF_10yr",
      reportType: "RDS_SITE",
      span: "10yr",
      format: "pdf",
      startDateTime: start10yr,
      endDateTime,
      laneUID: "NONE",
      eventType: "NONE",
    },
    {
      id: "ADJUDICATION_XLSX_1yr",
      reportType: "ADJUDICATION_XLSX",
      span: "1yr",
      format: "xlsx",
      startDateTime: start1yr,
      endDateTime,
      laneUID: "NONE",
      eventType: "NONE",
    },
    {
      id: "ADJUDICATION_DETAILS_CSV_1yr",
      reportType: "ADJUDICATION_DETAILS_CSV",
      span: "1yr",
      format: "csv",
      startDateTime: start1yr,
      endDateTime,
      laneUID: "NONE",
      eventType: "NONE",
    },
    {
      id: "ADJUDICATION_DETAILS_PDF_10yr",
      reportType: "ADJUDICATION_DETAILS",
      span: "10yr",
      format: "pdf",
      startDateTime: start10yr,
      endDateTime,
      laneUID: "NONE",
      eventType: "NONE",
    },
    {
      id: "VEHICLE_INCIDENT_JSON_10yr_ALL_VEHICLES",
      reportType: "VEHICLE_INCIDENT_JSON",
      span: "10yr",
      format: "json",
      startDateTime: start10yr,
      endDateTime,
      laneUID: allVehiclesSpec,
      eventType: "NONE",
      requireNonEmptyPasses: true,
      maxLatencyMs: TEN_YEAR_ALL_VEHICLES_REPORT_MAX_MS,
    },
  ];
}

export interface TenYearReportArtifactAssessment {
  passed: boolean;
  bytes: number;
  passesCount?: number;
  reason: string;
}

export function assessTenYearReportArtifact(
  spec: TenYearReportSpec,
  bytes: Buffer,
  durationMs: number,
): TenYearReportArtifactAssessment {
  if (bytes.length <= 100) {
    return {
      passed: false,
      bytes: bytes.length,
      reason: `${spec.id} artifact too small (${bytes.length} bytes)`,
    };
  }
  const latencyOk = spec.maxLatencyMs === undefined || durationMs < spec.maxLatencyMs;
  if (spec.format === "pdf") {
    const valid = hasValidPdfMagic(bytes, 100);
    return {
      passed: valid && latencyOk,
      bytes: bytes.length,
      reason: `pdfMagic=${valid}; bytes=${bytes.length}; ms=${Math.round(durationMs)}`,
    };
  }
  if (spec.format === "xlsx") {
    const valid = hasValidZipMagic(bytes, 100);
    return {
      passed: valid && latencyOk,
      bytes: bytes.length,
      reason: `zipMagic=${valid}; bytes=${bytes.length}; ms=${Math.round(durationMs)}`,
    };
  }
  if (spec.format === "csv") {
    const text = bytes.toString("utf8");
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const valid = lines.length >= 2 && lines[0]!.includes(",");
    return {
      passed: valid && latencyOk,
      bytes: bytes.length,
      reason: `csvLines=${lines.length}; bytes=${bytes.length}; ms=${Math.round(durationMs)}`,
    };
  }
  // JSON report validation
  try {
    const parsed = JSON.parse(bytes.toString("utf8")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") {
      return {passed: false, bytes: bytes.length, reason: "JSON report did not parse as an object"};
    }
    if (spec.requireNonEmptyPasses) {
      const passes = extractPassesArray(parsed);
      const passed = passes.length > 0 && latencyOk;
      return {
        passed,
        bytes: bytes.length,
        passesCount: passes.length,
        reason: `passes=${passes.length}; bytes=${bytes.length}; ms=${Math.round(durationMs)}/<${spec.maxLatencyMs ?? "unbounded"}`,
      };
    }
    return {
      passed: latencyOk,
      bytes: bytes.length,
      reason: `validJson=true; bytes=${bytes.length}; ms=${Math.round(durationMs)}`,
    };
  } catch (error) {
    return {
      passed: false,
      bytes: bytes.length,
      reason: `invalid JSON: ${describeError(error)}`,
    };
  }
}

export interface ExtractedZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  content: Buffer;
}

const MAX_ZIP_ENTRIES = 5_000;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

/**
 * Pure Node ZIP central-directory parser using built-in `zlib.inflateRawSync`
 * (zero external npm dependencies). Supports Stored (method 0) and Deflate
 * (method 8) entries with strict entry-count and decompressed-byte caps.
 */
export function extractZipEntries(
  zipBytes: Buffer,
  options: {maxEntries?: number; maxTotalBytes?: number} = {},
): ExtractedZipEntry[] {
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES;
  if (!hasValidZipMagic(zipBytes, 22)) {
    throw new Error("Input is not a valid ZIP archive (missing PK\\x03\\x04 header)");
  }

  // Locate End of Central Directory record (0x06054b50) scanning backward from end
  const minEocdOffset = Math.max(0, zipBytes.length - 65_557);
  let eocdOffset = -1;
  for (let offset = zipBytes.length - 22; offset >= minEocdOffset; offset--) {
    if (zipBytes.readUInt32LE(offset) === 0x06054b50) {
      const commentLength = zipBytes.readUInt16LE(offset + 20);
      if (offset + 22 + commentLength === zipBytes.length) {
        eocdOffset = offset;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error("ZIP archive is missing a valid End of Central Directory record");
  }

  const totalEntries = zipBytes.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zipBytes.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zipBytes.readUInt32LE(eocdOffset + 16);
  if (totalEntries > maxEntries) {
    throw new Error(`ZIP entry count ${totalEntries} exceeds safety limit ${maxEntries}`);
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error("ZIP central directory bounds exceed archive size");
  }

  const entries: ExtractedZipEntry[] = [];
  let cursor = centralDirOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > centralDirOffset + centralDirSize) {
      throw new Error(`ZIP central directory entry #${i} is truncated`);
    }
    if (zipBytes.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`ZIP central directory entry #${i} has invalid signature`);
    }
    const compressionMethod = zipBytes.readUInt16LE(cursor + 10);
    const compressedSize = zipBytes.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBytes.readUInt32LE(cursor + 24);
    const fileNameLen = zipBytes.readUInt16LE(cursor + 28);
    const extraLen = zipBytes.readUInt16LE(cursor + 30);
    const commentLen = zipBytes.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBytes.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd + extraLen + commentLen > centralDirOffset + centralDirSize) {
      throw new Error(`ZIP central directory metadata for entry #${i} exceeds bounds`);
    }
    const name = zipBytes.subarray(nameStart, nameEnd).toString("utf8");
    cursor = nameEnd + extraLen + commentLen;

    if (localHeaderOffset + 30 > zipBytes.length ||
        zipBytes.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`ZIP local file header for '${name}' is missing or corrupt`);
    }
    const localNameLen = zipBytes.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBytes.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBytes.length) {
      throw new Error(`ZIP compressed payload for '${name}' exceeds archive bounds`);
    }
    if (totalUncompressed + uncompressedSize > maxTotalBytes) {
      throw new Error(`ZIP uncompressed payload exceeds safety budget (${maxTotalBytes} bytes)`);
    }

    const rawSlice = zipBytes.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (compressionMethod === 0 || rawSlice.length === 0) {
      content = Buffer.from(rawSlice);
    } else if (compressionMethod === 8) {
      content = inflateRawSync(rawSlice, {maxOutputLength: Math.max(maxTotalBytes - totalUncompressed, 1)});
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for '${name}'`);
    }
    totalUncompressed += content.length;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error(`ZIP uncompressed payload exceeded safety budget (${maxTotalBytes} bytes)`);
    }
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize: content.length,
      content,
    });
  }
  return entries;
}

export interface SecretScanFinding {
  entryName: string;
  markerLabel: string;
}

export interface SupportBundleSecretScanResult {
  passed: boolean;
  entryCount: number;
  inspectedBytes: number;
  findings: SecretScanFinding[];
}

export const DEFAULT_FORBIDDEN_BUNDLE_MARKERS: ReadonlyArray<{label: string; value: string}> = [
  {label: "BEGIN PRIVATE KEY", value: "BEGIN PRIVATE KEY"},
  {label: "BEGIN RSA PRIVATE KEY", value: "BEGIN RSA PRIVATE KEY"},
  {label: "BEGIN EC PRIVATE KEY", value: "BEGIN EC PRIVATE KEY"},
  {label: "BEGIN OPENSSH PRIVATE KEY", value: "BEGIN OPENSSH PRIVATE KEY"},
  {label: "POSTGRES_PASSWORD=", value: "POSTGRES_PASSWORD="},
];

export function scanSupportBundleZipForSecrets(
  zipBytes: Buffer,
  configuredSecrets: ReadonlyArray<{label: string; value: string | undefined}>,
): SupportBundleSecretScanResult {
  const markers: Array<{label: string; needle: Buffer}> = [];
  for (const item of DEFAULT_FORBIDDEN_BUNDLE_MARKERS) {
    markers.push({label: item.label, needle: Buffer.from(item.value, "utf8")});
  }
  for (const secret of configuredSecrets) {
    if (secret.value && secret.value.length > 0) {
      markers.push({label: secret.label, needle: Buffer.from(secret.value, "utf8")});
    }
  }

  const entries = extractZipEntries(zipBytes);
  const findings: SecretScanFinding[] = [];
  let inspectedBytes = 0;

  for (const entry of entries) {
    inspectedBytes += entry.content.length;
    for (const marker of markers) {
      if (entry.content.includes(marker.needle)) {
        findings.push({entryName: entry.name, markerLabel: marker.label});
      }
    }
  }
  // Defense-in-depth scan over raw archive bytes (catches uncompressed comments/headers too)
  for (const marker of markers) {
    if (zipBytes.includes(marker.needle) &&
        !findings.some((f) => f.markerLabel === marker.label)) {
      findings.push({entryName: "<raw-zip-bytes>", markerLabel: marker.label});
    }
  }

  return {
    passed: entries.length >= 1 && findings.length === 0,
    entryCount: entries.length,
    inspectedBytes,
    findings,
  };
}

export function assessCargoUffScaleStatus(
  status: number,
  payload: unknown,
  expectUffMin: number,
): {
  action: "run" | "skip" | "fail";
  enabled: boolean;
  indexedCount: number;
  truncated: boolean | null;
  reason: string;
} {
  const decision = shouldPreservePreIndexedCargoUff(payload, Math.max(expectUffMin, 1));
  if (status !== 200) {
    if (expectUffMin === 0 && status === 404) {
      return {
        action: "skip",
        enabled: false,
        indexedCount: 0,
        truncated: null,
        reason: "Cargo UFF endpoint absent (HTTP 404) and TEN_YEAR_EXPECT_UFF_MIN=0",
      };
    }
    return {
      action: "fail",
      enabled: false,
      indexedCount: 0,
      truncated: null,
      reason: `Cargo UFF active endpoint returned HTTP ${status}`,
    };
  }
  if (!decision.enabled) {
    if (expectUffMin === 0) {
      return {
        action: "skip",
        enabled: false,
        indexedCount: decision.indexedCount,
        truncated: decision.truncated,
        reason: "Cargo UFF is disabled and TEN_YEAR_EXPECT_UFF_MIN=0",
      };
    }
    return {
      action: "fail",
      enabled: false,
      indexedCount: decision.indexedCount,
      truncated: decision.truncated,
      reason: `Cargo UFF is disabled but TEN_YEAR_EXPECT_UFF_MIN=${expectUffMin}`,
    };
  }
  const minRequired = expectUffMin > 0 ? expectUffMin : 1;
  if (decision.indexedCount < minRequired || decision.truncated !== false) {
    return {
      action: "fail",
      enabled: true,
      indexedCount: decision.indexedCount,
      truncated: decision.truncated,
      reason: `enabled=true; indexedCount=${decision.indexedCount} (min=${minRequired}); truncated=${String(decision.truncated)}`,
    };
  }
  return {
    action: "run",
    enabled: true,
    indexedCount: decision.indexedCount,
    truncated: decision.truncated,
    reason: `enabled=true; indexedCount=${decision.indexedCount}; truncated=false`,
  };
}

export function assessUnauthenticatedStatusMatrix(
  probes: ReadonlyArray<{path: string; status: number}>,
): {passed: boolean; failures: string[]; summary: string} {
  const failures: string[] = [];
  for (const probe of probes) {
    if (probe.status !== 401 && probe.status !== 403) {
      failures.push(`${probe.path}=HTTP ${probe.status}`);
    }
  }
  const summary = probes.map((p) => `${p.path}:${p.status}`).join(", ");
  return {passed: probes.length > 0 && failures.length === 0, failures, summary};
}

export function assessPathTraversalProbes(
  probes: ReadonlyArray<{path: string; status: number; bodyText?: string}>,
): {passed: boolean; failures: string[]; summary: string} {
  const failures: string[] = [];
  for (const probe of probes) {
    const allowedStatus = probe.status === 400 || probe.status === 403 || probe.status === 404;
    const leakedSensitive = Boolean(
      probe.bodyText && (/root:x:0:0:/i.test(probe.bodyText) || /"oscar"\s*:\s*\{/i.test(probe.bodyText)),
    );
    if (!allowedStatus || leakedSensitive) {
      failures.push(`${probe.path}=HTTP ${probe.status}${leakedSensitive ? " (SENSITIVE BODY)" : ""}`);
    }
  }
  const summary = probes.map((p) => `${p.path}:${p.status}`).join(", ");
  return {passed: probes.length > 0 && failures.length === 0, failures, summary};
}

export interface TenYearScaleCheckMetadata {
  scenario: string;
  category: string;
  action: string;
  target: string;
  expected: string;
}

export interface TenYearScaleProbeResult<T = undefined> {
  passed: boolean;
  observed: string;
  value?: T;
  evidence?: string;
}

export interface TenYearScaleContext {
  config: SuiteConfig;
  browser: BrowserHarness;
  viewerUrl: (path: string) => string;
  goto: (page: Page, path: string) => Promise<number>;
  screenshotOnFailure: (page: Page, name: string) => Promise<string>;
  applyLaneEventFilter: (
    page: Page,
    statusOption?: "Gamma" | "Neutron" | "Gamma & Neutron",
    laneLabel?: string,
  ) => Promise<void>;
  selectMui: (root: Page | Locator, label: string, value?: string) => Promise<void>;
  check: <T>(
    metadata: TenYearScaleCheckMetadata,
    probe: () => Promise<TenYearScaleProbeResult<T>>,
  ) => Promise<T | undefined>;
  skip: (metadata: TenYearScaleCheckMetadata, reason: string) => void;
  recordOutcome: (
    metadata: TenYearScaleCheckMetadata,
    observed: string,
    status: ResultStatus,
    durationMs?: number,
    evidence?: string,
    error?: string,
  ) => void;
}

async function timedJsonGet(
  request: APIRequestContext,
  url: string,
  timeoutMs = 45_000,
): Promise<{status: number; ok: boolean; durationMs: number; json: unknown; text: string}> {
  const started = performance.now();
  const response = await request.get(url, {
    headers: {Accept: "application/json"},
    timeout: timeoutMs,
  });
  try {
    const text = await response.text();
    const durationMs = performance.now() - started;
    let json: unknown = undefined;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return {status: response.status(), ok: response.ok(), durationMs, json, text};
  } finally {
    await response.dispose();
  }
}

async function timedBinaryGet(
  request: APIRequestContext,
  url: string,
  accept = "*/*",
  timeoutMs = 60_000,
): Promise<{status: number; ok: boolean; durationMs: number; body: Buffer}> {
  const started = performance.now();
  const response = await request.get(url, {
    headers: {Accept: accept},
    timeout: timeoutMs,
  });
  try {
    const body = await response.body();
    const durationMs = performance.now() - started;
    return {status: response.status(), ok: response.ok(), durationMs, body};
  } finally {
    await response.dispose();
  }
}

async function fetchDatastreamCatalog(
  request: APIRequestContext,
  viewerUrl: (path: string) => string,
): Promise<ConSysDatastreamSummary[]> {
  const collected: ConSysDatastreamSummary[] = [];
  const seenPaths = new Set<string>();
  let nextPath: string | null = "/sensorhub/api/datastreams?limit=1500&f=json";
  for (let pageIdx = 0; pageIdx < 10 && nextPath; pageIdx++) {
    if (seenPaths.has(nextPath)) break;
    seenPaths.add(nextPath);
    const res = await timedJsonGet(request, viewerUrl(nextPath), 45_000);
    if (!res.ok || !res.json || typeof res.json !== "object") break;
    const obj = res.json as {items?: unknown[]; links?: Array<{rel?: string; href?: string}>};
    const items = Array.isArray(obj.items) ? obj.items : [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const ds = raw as Record<string, unknown>;
      const id = typeof ds.id === "string" ? ds.id : "";
      const outputName = typeof ds.outputName === "string" ? ds.outputName : "";
      if (!id || !outputName) continue;
      const sysLink = ds["system@link"];
      const systemUid = sysLink && typeof sysLink === "object" &&
        typeof (sysLink as Record<string, unknown>).uid === "string"
        ? String((sysLink as Record<string, unknown>).uid)
        : undefined;
      const name = typeof ds.name === "string" ? ds.name : undefined;
      let phenomenonTimeStart: string | undefined;
      let phenomenonTimeEnd: string | undefined;
      if (Array.isArray(ds.phenomenonTime)) {
        if (typeof ds.phenomenonTime[0] === "string") phenomenonTimeStart = ds.phenomenonTime[0];
        if (typeof ds.phenomenonTime[1] === "string") phenomenonTimeEnd = ds.phenomenonTime[1];
      }
      collected.push({
        id,
        outputName,
        ...(name ? {name} : {}),
        ...(systemUid ? {systemUid} : {}),
        ...(phenomenonTimeStart ? {phenomenonTimeStart} : {}),
        ...(phenomenonTimeEnd ? {phenomenonTimeEnd} : {}),
      });
    }
    const nextLink = Array.isArray(obj.links)
      ? obj.links.find((l) => l?.rel === "next" && typeof l.href === "string")
      : undefined;
    if (!nextLink?.href) {
      nextPath = null;
    } else {
      try {
        const parsed = new URL(nextLink.href, viewerUrl("/"));
        nextPath = parsed.pathname.startsWith("/sensorhub/api/")
          ? `${parsed.pathname}${parsed.search}`
          : null;
      } catch {
        nextPath = null;
      }
    }
  }
  return collected;
}

async function fetchControlStreamCatalog(
  request: APIRequestContext,
  viewerUrl: (path: string) => string,
): Promise<ConSysControlStreamSummary[]> {
  const res = await timedJsonGet(request, viewerUrl("/sensorhub/api/controlstreams?limit=500&f=json"), 45_000);
  if (!res.ok || !res.json || typeof res.json !== "object") return [];
  const items = Array.isArray((res.json as {items?: unknown[]}).items)
    ? (res.json as {items: unknown[]}).items
    : [];
  const result: ConSysControlStreamSummary[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const cs = raw as Record<string, unknown>;
    const id = typeof cs.id === "string" ? cs.id : "";
    const inputName = typeof cs.inputName === "string" ? cs.inputName : "";
    if (!id || !inputName) continue;
    const sysLink = cs["system@link"];
    const systemUid = sysLink && typeof sysLink === "object" &&
      typeof (sysLink as Record<string, unknown>).uid === "string"
      ? String((sysLink as Record<string, unknown>).uid)
      : undefined;
    const name = typeof cs.name === "string" ? cs.name : undefined;
    result.push({
      id,
      inputName,
      ...(name ? {name} : {}),
      ...(systemUid ? {systemUid} : {}),
    });
  }
  return result;
}

export async function runTenYearScaleScenario(ctx: TenYearScaleContext): Promise<void> {
  const scenario = "ten-year-scale";
  const eligibilityMeta: TenYearScaleCheckMetadata = {
    scenario,
    category: "activation",
    action: "detect 10-year / multi-year archive baseline eligibility",
    target: "/sensorhub/api/observations/count",
    expected: `archive holds > ${TEN_YEAR_ARCHIVE_MIN_OBSERVATION_COUNT.toLocaleString()} observations or >= ${TEN_YEAR_ARCHIVE_MIN_AGE_DAYS} days of occupancy history`,
  };

  if (ctx.config.tenYearScaleWorkflow === "disabled") {
    ctx.skip(eligibilityMeta, "TEN_YEAR_SCALE_WORKFLOW=disabled");
    return;
  }

  const page = await ctx.browser.oscarPage();
  const request = page.context().request;

  try {
    const eligibilityStart = Date.now();
    const nowIso = new Date().toISOString();
    const [datastreams, controlStreams] = await Promise.all([
      fetchDatastreamCatalog(request, ctx.viewerUrl),
      fetchControlStreamCatalog(request, ctx.viewerUrl),
    ]);
    const occupancyStreams = datastreams.filter((ds) => ds.outputName.toLowerCase() === "occupancy");
    const occupancyIdsParam = occupancyStreams.map((ds) => ds.id).join(",");

    const countPath = occupancyIdsParam
      ? `/sensorhub/api/observations/count?dataStream=${encodeURIComponent(occupancyIdsParam)}&phenomenonTime=2016-01-01T00:00:00Z/${encodeURIComponent(nowIso)}&f=json`
      : `/sensorhub/api/observations/count?phenomenonTime=2016-01-01T00:00:00Z/${encodeURIComponent(nowIso)}&f=json`;
    const countRes = await timedJsonGet(request, ctx.viewerUrl(countPath), 30_000);
    const tenYearObservationCount = countRes.ok && countRes.json && typeof countRes.json === "object"
      ? Number((countRes.json as {count?: unknown}).count ?? 0)
      : 0;

    let earliestTimestampIso: string | null = null;
    for (const ds of occupancyStreams) {
      if (ds.phenomenonTimeStart && Number.isFinite(Date.parse(ds.phenomenonTimeStart))) {
        if (!earliestTimestampIso || Date.parse(ds.phenomenonTimeStart) < Date.parse(earliestTimestampIso)) {
          earliestTimestampIso = ds.phenomenonTimeStart;
        }
      }
    }
    if (!earliestTimestampIso && occupancyStreams[0]) {
      const oldestRes = await timedJsonGet(
        request,
        ctx.viewerUrl(
          `/sensorhub/api/datastreams/${encodeURIComponent(occupancyStreams[0].id)}/observations?phenomenonTime=2015-01-01T00:00:00Z/${encodeURIComponent(nowIso)}&limit=1&f=json`,
        ),
        15_000,
      );
      if (oldestRes.ok && oldestRes.json && typeof oldestRes.json === "object") {
        const first = (oldestRes.json as {items?: Array<{phenomenonTime?: unknown}>}).items?.[0];
        if (typeof first?.phenomenonTime === "string") earliestTimestampIso = first.phenomenonTime;
      }
    }

    const eligibility = assessTenYearArchiveEligibility({
      tenYearObservationCount,
      earliestTimestampIso,
    });
    if (!eligibility.eligible) {
      if (ctx.config.tenYearScaleWorkflow === "auto") {
        ctx.skip(eligibilityMeta, `10-year baseline absent (${eligibility.reason}); skipped in auto mode`);
      } else {
        ctx.recordOutcome(
          eligibilityMeta,
          `TEN_YEAR_SCALE_WORKFLOW=required but ${eligibility.reason}`,
          "incorrect",
          Date.now() - eligibilityStart,
        );
      }
      return;
    }
    ctx.recordOutcome(
      eligibilityMeta,
      `${eligibility.reason}; datastreams=${datastreams.length}; occupancyStreams=${occupancyStreams.length}; controlStreams=${controlStreams.length}`,
      "correct",
      Date.now() - eligibilityStart,
    );

    const searchTimeoutMs = Math.max(ctx.config.tenYearVehicleSearchMaxMs + 15_000, 60_000);

    // 1. IS_NOT_EMPTY Unbounded Vehicle Search (ORNL/osh-addons#40 + ORNL/osh-oakridge-modules#89)
    await ctx.check({
      scenario,
      category: "vehicle-search",
      action: "verify IS_NOT_EMPTY unbounded vehicle search pushdown (?limit=25 and ?limit=50 without startTime)",
      target: "/sensorhub/buckets/adjudication/vehicle-search",
      expected: `HTTP 200, latency <= ${ctx.config.tenYearVehicleSearchMaxMs}ms, passes=25 & 50, truncated=true, totalMatched >= 1000, all passes carry non-empty vehicleId`,
    }, async () => {
      const r25 = await timedJsonGet(
        request,
        ctx.viewerUrl("/sensorhub/buckets/adjudication/vehicle-search?limit=25"),
        searchTimeoutMs,
      );
      const a25 = assessUnboundedVehicleSearchResponse(r25.status, r25.json, {
        expectedLimit: 25,
        durationMs: r25.durationMs,
        maxMs: ctx.config.tenYearVehicleSearchMaxMs,
      });

      const r50 = await timedJsonGet(
        request,
        ctx.viewerUrl("/sensorhub/buckets/adjudication/vehicle-search?limit=50"),
        searchTimeoutMs,
      );
      const a50 = assessUnboundedVehicleSearchResponse(r50.status, r50.json, {
        expectedLimit: 50,
        durationMs: r50.durationMs,
        maxMs: ctx.config.tenYearVehicleSearchMaxMs,
      });

      return {
        passed: a25.passed && a50.passed,
        observed: `limit25=[${a25.reason}] | limit50=[${a50.reason}]`,
      };
    });

    // 2. 10-Year Multi-Pass Vehicle Search (EGHU)
    await ctx.check({
      scenario,
      category: "vehicle-search",
      action: "verify 10-year multi-pass normalized vehicle search (EGHU3972694)",
      target: "/sensorhub/buckets/adjudication/vehicle-search?vehicleId=EGHU3972694",
      expected: `HTTP 200, passes.length >= 3, totalMatched >= 3, latency <= ${ctx.config.tenYearVehicleSearchMaxMs}ms`,
    }, async () => {
      const res = await timedJsonGet(
        request,
        ctx.viewerUrl(
          "/sensorhub/buckets/adjudication/vehicle-search?vehicleId=EGHU3972694&matchMode=normalized&includeProfiles=false&limit=50",
        ),
        searchTimeoutMs,
      );
      const assessed = assessMultiPassVehicleSearchResponse(res.status, res.json, {
        minPasses: 3,
        durationMs: res.durationMs,
        maxMs: ctx.config.tenYearVehicleSearchMaxMs,
      });
      return {passed: assessed.passed, observed: assessed.reason};
    });

    // 2b. Deterministic Adversarial 10-Year Vehicle Search Gate (prefix startsWith, JSON-key-colliding contains, & 3-way concurrent burst)
    await ctx.check({
      scenario,
      category: "vehicle-search",
      action: "verify deterministic adversarial 10-year vehicle-search (OOLU startsWith, OLU0 contains, and 3-way concurrent burst)",
      target: "/sensorhub/buckets/adjudication/vehicle-search?vehicleId=OOLU|OLU0|isNotEmpty",
      expected:
        `OOLU startsWith&limit=${ADVERSARIAL_SEARCH_LIMIT} and OLU0 contains&limit=${ADVERSARIAL_SEARCH_LIMIT} return HTTP 200 <= ${ADVERSARIAL_VEHICLE_SEARCH_MAX_MS}ms with 0 false positives and exact truncation semantics; concurrent 3-way burst completes <= ${ADVERSARIAL_VEHICLE_SEARCH_BURST_MAX_MS}ms with 0 5xx/503/timeouts`,
    }, async () => {
      const startsWithUrl = ctx.viewerUrl(
        `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${ADVERSARIAL_STARTS_WITH_QUERY}&matchMode=startsWith&limit=${ADVERSARIAL_SEARCH_LIMIT}`,
      );
      const containsUrl = ctx.viewerUrl(
        `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${ADVERSARIAL_CONTAINS_QUERY}&matchMode=contains&limit=${ADVERSARIAL_SEARCH_LIMIT}`,
      );
      const isNotEmptyUrl = ctx.viewerUrl(
        "/sensorhub/buckets/adjudication/vehicle-search?matchMode=isNotEmpty&limit=50",
      );

      const rStartsWith = await timedJsonGet(request, startsWithUrl, searchTimeoutMs);
      const aStartsWith = assessAdversarialVehicleSearchResponse(rStartsWith.status, rStartsWith.json, {
        label: "startsWith:OOLU",
        query: ADVERSARIAL_STARTS_WITH_QUERY,
        matchMode: "startsWith",
        expectedLimit: ADVERSARIAL_SEARCH_LIMIT,
        durationMs: rStartsWith.durationMs,
        maxMs: ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
        requireNonEmpty: eligibility.eligible,
      });

      let effectiveContainsQuery: string = ADVERSARIAL_CONTAINS_QUERY;
      let effectiveContainsUrl = containsUrl;
      const rContainsPrimary = await timedJsonGet(request, containsUrl, searchTimeoutMs);
      let aContains = assessAdversarialVehicleSearchResponse(rContainsPrimary.status, rContainsPrimary.json, {
        label: `contains:${ADVERSARIAL_CONTAINS_QUERY}`,
        query: ADVERSARIAL_CONTAINS_QUERY,
        matchMode: "contains",
        expectedLimit: ADVERSARIAL_SEARCH_LIMIT,
        durationMs: rContainsPrimary.durationMs,
        maxMs: ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
        requireNonEmpty: eligibility.eligible,
      });

      // Pristine TenYearTimeline snapshots generate 6-digit serials via 100000 + rng.nextInt(899999)
      // (so OOLU1..OOLU9 exist while OOLU0 has 0 matches until endurance traffic adds OOLU0586898).
      // When OLU0 legitimately yields 0 matches with 0 false positives on a populated OOLU dataset,
      // keep the zero-false-positive check on OLU0 AND test a guaranteed-populated OLU<digit> substring.
      const primaryZeroClean =
        rContainsPrimary.status === 200 &&
        aContains.falsePositiveCount === 0 &&
        aContains.totalMatched === 0 &&
        rContainsPrimary.durationMs <= ADVERSARIAL_VEHICLE_SEARCH_MAX_MS;
      if (eligibility.eligible && primaryZeroClean && aStartsWith.passed && aStartsWith.passCount > 0) {
        const startsWithPasses =
          rStartsWith.json && typeof rStartsWith.json === "object" && Array.isArray((rStartsWith.json as {passes?: unknown}).passes)
            ? ((rStartsWith.json as {passes: unknown[]}).passes)
            : [];
        for (const p of startsWithPasses) {
          if (!p || typeof p !== "object") continue;
          const ids = extractNormalizedPassVehicleIds(p as Record<string, unknown>);
          const match = ids.find((id) => id.startsWith(ADVERSARIAL_STARTS_WITH_QUERY) && id.length >= 5);
          if (match) {
            effectiveContainsQuery = match.slice(1, 5);
            break;
          }
        }
        if (effectiveContainsQuery !== ADVERSARIAL_CONTAINS_QUERY) {
          effectiveContainsUrl = ctx.viewerUrl(
            `/sensorhub/buckets/adjudication/vehicle-search?vehicleId=${effectiveContainsQuery}&matchMode=contains&limit=${ADVERSARIAL_SEARCH_LIMIT}`,
          );
          const rContainsDerived = await timedJsonGet(request, effectiveContainsUrl, searchTimeoutMs);
          aContains = assessAdversarialVehicleSearchResponse(rContainsDerived.status, rContainsDerived.json, {
            label: `contains:${effectiveContainsQuery}`,
            query: effectiveContainsQuery,
            matchMode: "contains",
            expectedLimit: ADVERSARIAL_SEARCH_LIMIT,
            durationMs: rContainsDerived.durationMs,
            maxMs: ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
            requireNonEmpty: eligibility.eligible,
          });
        }
      }

      const burstStart = Date.now();
      const [bStartsWith, bContains, bNotEmpty] = await Promise.all([
        timedJsonGet(request, startsWithUrl, searchTimeoutMs),
        timedJsonGet(request, effectiveContainsUrl, searchTimeoutMs),
        timedJsonGet(request, isNotEmptyUrl, searchTimeoutMs),
      ]);
      const burstWallMs = Date.now() - burstStart;
      const burstAssessment = assessConcurrentVehicleSearchBurst(
        [
          assessAdversarialVehicleSearchResponse(bStartsWith.status, bStartsWith.json, {
            label: "burst:startsWith:OOLU",
            query: ADVERSARIAL_STARTS_WITH_QUERY,
            matchMode: "startsWith",
            expectedLimit: ADVERSARIAL_SEARCH_LIMIT,
            durationMs: bStartsWith.durationMs,
            maxMs: ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
            requireNonEmpty: eligibility.eligible,
          }),
          assessAdversarialVehicleSearchResponse(bContains.status, bContains.json, {
            label: `burst:contains:${effectiveContainsQuery}`,
            query: effectiveContainsQuery,
            matchMode: "contains",
            expectedLimit: ADVERSARIAL_SEARCH_LIMIT,
            durationMs: bContains.durationMs,
            maxMs: ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
            requireNonEmpty: eligibility.eligible,
          }),
          assessAdversarialVehicleSearchResponse(bNotEmpty.status, bNotEmpty.json, {
            label: "burst:isNotEmpty:50",
            query: "",
            matchMode: "isNotEmpty",
            expectedLimit: 50,
            durationMs: bNotEmpty.durationMs,
            maxMs: ADVERSARIAL_VEHICLE_SEARCH_MAX_MS,
            requireNonEmpty: eligibility.eligible,
          }),
        ],
        burstWallMs,
        ADVERSARIAL_VEHICLE_SEARCH_BURST_MAX_MS,
      );

      const passed = aStartsWith.passed && aContains.passed && burstAssessment.passed;
      const allFailures = [
        ...aStartsWith.failures.map((f) => `startsWith:${f}`),
        ...aContains.failures.map((f) => `contains:${f}`),
        ...burstAssessment.failures.map((f) => `burst:${f}`),
      ];
      return {
        passed,
        observed:
          `${aStartsWith.summary} | ${aContains.summary} | burst=[${burstAssessment.summary}]` +
          (allFailures.length > 0 ? ` | failures=${allFailures.join(" ; ")}` : ""),
      };
    });

    // 3. Archived emlAnalysis Schema-Evolution Deserialization (ORNL/osh-addons#38)
    await ctx.check({
      scenario,
      category: "schema-evolution",
      action: "verify archived emlAnalysis schema-evolution deserialization without ReaderException",
      target: "emlAnalysis datastream",
      expected: `HTTP 200 (never 500 ReaderException), latency < ${TEN_YEAR_EML_QUERY_MAX_MS}ms, valid JSON with items array`,
    }, async () => {
      const emlDs = findDatastreamForLane(datastreams, 50, "emlAnalysis") ??
        datastreams.find((ds) => ds.outputName.toLowerCase() === "emlanalysis");
      if (!emlDs) {
        return {passed: false, observed: "no emlAnalysis datastream found in catalog"};
      }
      const primary = await timedJsonGet(
        request,
        ctx.viewerUrl(
          `/sensorhub/api/observations?dataStream=${encodeURIComponent(emlDs.id)}&resultTime=2026-11-30T00:00:00Z/2026-11-30T23:59:59Z&limit=2&f=json`,
        ),
        15_000,
      );
      const primaryAssess = assessEmlSchemaEvolutionResponse(
        primary.status,
        primary.json,
        primary.durationMs,
      );

      let fallbackNote = "";
      let fallbackPassed = true;
      if (primaryAssess.passed && primaryAssess.itemCount === 0 && emlDs.phenomenonTimeStart) {
        const earliestDay = emlDs.phenomenonTimeStart.slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(earliestDay) && earliestDay !== "2026-11-30") {
          const fb = await timedJsonGet(
            request,
            ctx.viewerUrl(
              `/sensorhub/api/observations?dataStream=${encodeURIComponent(emlDs.id)}&phenomenonTime=${earliestDay}T00:00:00Z/${earliestDay}T23:59:59Z&limit=2&f=json`,
            ),
            15_000,
          );
          const fbAssess = assessEmlSchemaEvolutionResponse(fb.status, fb.json, fb.durationMs);
          fallbackPassed = fbAssess.passed;
          fallbackNote = ` | fallback(${earliestDay})=[${fbAssess.reason}]`;
        }
      }

      return {
        passed: primaryAssess.passed && fallbackPassed,
        observed: `ds=${emlDs.id}; primary(2026-11-30)=[${primaryAssess.reason}]${fallbackNote}`,
      };
    });

    // 4. 18-Month-Offline / Historical Lane resultTime=latest (Lane42)
    const offlineOccDs = findDatastreamForLane(datastreams, ctx.config.tenYearOfflineLaneName, "occupancy");
    await ctx.check({
      scenario,
      category: "historical-latest",
      action: `verify offline/historical lane (${ctx.config.tenYearOfflineLaneName}) resultTime=latest lookup`,
      target: `${ctx.config.tenYearOfflineLaneName} occupancy`,
      expected: `HTTP 200, items.length === 1, latency < ${TEN_YEAR_OFFLINE_LANE_LATEST_MAX_MS}ms`,
    }, async () => {
      if (!offlineOccDs) {
        return {
          passed: false,
          observed: `occupancy datastream for ${ctx.config.tenYearOfflineLaneName} not found`,
        };
      }
      const res = await timedJsonGet(
        request,
        ctx.viewerUrl(`/sensorhub/api/datastreams/${encodeURIComponent(offlineOccDs.id)}/observations?resultTime=latest&limit=1&f=json`),
        15_000,
      );
      const assessed = assessHistoricalLaneLatestResponse(res.status, res.json, res.durationMs);
      return {passed: assessed.passed, observed: `ds=${offlineOccDs.id}; ${assessed.reason}`};
    });

    // 5. Multi-Decade Historical Retrieval (Years 1, 5, 8, 10)
    for (const band of TEN_YEAR_HISTORICAL_BANDS) {
      const laneSlug = `Lane${String(band.lane).padStart(2, "0")}`;
      await ctx.check({
        scenario,
        category: "historical-retrieval",
        action: `verify ${band.label} (${band.date} ${laneSlug}) alarms, retained media JPEG, raw gammaCounts, and dailyfile slice`,
        target: `${band.date} ${laneSlug}`,
        expected: `alarm occupancies > 0, retained JPEG valid (0xFF 0xD8, > ${TEN_YEAR_MIN_JPEG_BYTES} bytes), raw gammaCounts > 0, dailyfile slice includes "GB,"`,
      }, async () => {
        const occDs = findDatastreamForLane(datastreams, band.lane, "occupancy");
        const gammaDs = findDatastreamForLane(datastreams, band.lane, "gammaCounts");
        if (!occDs || !gammaDs) {
          return {
            passed: false,
            observed: `missing datastream(s) for ${laneSlug}: occupancy=${Boolean(occDs)}, gammaCounts=${Boolean(gammaDs)}`,
          };
        }

        const alarmRes = await timedJsonGet(
          request,
          ctx.viewerUrl(
            `/sensorhub/api/datastreams/${encodeURIComponent(occDs.id)}/observations?phenomenonTime=${band.date}T00:00:00Z/${band.date}T23:59:59Z&filter=${encodeURIComponent("gammaAlarm = true OR neutronAlarm = true")}&limit=5&f=json`,
          ),
          30_000,
        );
        const alarmItems = alarmRes.ok && alarmRes.json && typeof alarmRes.json === "object" &&
          Array.isArray((alarmRes.json as {items?: unknown[]}).items)
          ? (alarmRes.json as {items: Array<{id?: unknown}>}).items
          : [];
        const alarmsOk = alarmRes.status === 200 && alarmItems.length > 0;

        let jpegOk = false;
        let jpegBytes = 0;
        let mediaObsId = "";
        let mediaStatus = 0;
        for (const candidate of alarmItems.slice(0, 3)) {
          const obsId = typeof candidate?.id === "string" ? candidate.id : "";
          if (!obsId) continue;
          const mRes = await timedJsonGet(
            request,
            ctx.viewerUrl(`/sensorhub/buckets/videos/media/${encodeURIComponent(obsId)}`),
            20_000,
          );
          mediaStatus = mRes.status;
          if (!mRes.ok) continue;
          const framePath = extractRetainedMediaFramePath(mRes.json);
          if (!framePath) continue;
          const imgRes = await timedBinaryGet(
            request,
            ctx.viewerUrl(`/sensorhub/buckets/videos/${framePath}`),
            "image/jpeg",
            20_000,
          );
          mediaObsId = obsId;
          jpegBytes = imgRes.body.length;
          jpegOk = imgRes.ok && hasValidJpegMagic(imgRes.body, TEN_YEAR_MIN_JPEG_BYTES);
          if (jpegOk) break;
        }

        const gammaRes = await timedJsonGet(
          request,
          ctx.viewerUrl(
            `/sensorhub/api/datastreams/${encodeURIComponent(gammaDs.id)}/observations?phenomenonTime=${band.date}T14:00:00Z/${band.date}T14:15:00Z&limit=50&f=json`,
          ),
          30_000,
        );
        const gammaItems = gammaRes.ok && gammaRes.json && typeof gammaRes.json === "object" &&
          Array.isArray((gammaRes.json as {items?: unknown[]}).items)
          ? (gammaRes.json as {items: unknown[]}).items
          : [];
        const gammaOk = gammaRes.status === 200 && gammaItems.length > 0;

        const laneUid = `urn:osh:system:lane:lane-${String(band.lane).padStart(2, "0")}`;
        const dfRes = await timedJsonGet(
          request,
          ctx.viewerUrl(
            `/sensorhub/buckets/dailyfiles/dailyfile-slice?laneUid=${encodeURIComponent(laneUid)}&startTime=${band.date}T00:00:00Z&endTime=${band.date}T01:00:00Z`,
          ),
          30_000,
        );
        const dfOk = dfRes.status === 200 && dfRes.text.includes("GB,");

        const passed = alarmsOk && jpegOk && gammaOk && dfOk;
        return {
          passed,
          observed: `alarms=${alarmItems.length}(HTTP ${alarmRes.status}); media=${jpegOk ? "OK" : `FAIL(HTTP ${mediaStatus})`}(obs=${mediaObsId || "none"}, bytes=${jpegBytes}); gamma=${gammaItems.length}(HTTP ${gammaRes.status}); dailyfile=${dfOk ? "GB," : `FAIL(HTTP ${dfRes.status})`}(${dfRes.text.length}B)`,
        };
      });
    }

    // 6. 10-Year Zero-Index SQL Alarm Count Pushdown
    await ctx.check({
      scenario,
      category: "sql-pushdown",
      action: "verify 10-year zero-index SQL alarm count pushdown across all occupancy datastreams",
      target: "/sensorhub/api/observations/count",
      expected: `HTTP 200, count > 100000, latency < ${TEN_YEAR_ALARM_COUNT_MAX_MS}ms`,
    }, async () => {
      const alarmCountPath = occupancyIdsParam
        ? `/sensorhub/api/observations/count?dataStream=${encodeURIComponent(occupancyIdsParam)}&phenomenonTime=2016-01-01T00:00:00Z/2027-01-01T00:00:00Z&filter=${encodeURIComponent("gammaAlarm = true OR neutronAlarm = true")}&f=json`
        : `/sensorhub/api/observations/count?phenomenonTime=2016-01-01T00:00:00Z/2027-01-01T00:00:00Z&filter=${encodeURIComponent("gammaAlarm = true OR neutronAlarm = true")}&f=json`;
      const res = await timedJsonGet(request, ctx.viewerUrl(alarmCountPath), 30_000);
      const count = res.ok && res.json && typeof res.json === "object"
        ? Number((res.json as {count?: unknown}).count ?? 0)
        : 0;
      const passed = res.status === 200 && count > 100_000 && res.durationMs < TEN_YEAR_ALARM_COUNT_MAX_MS;
      return {
        passed,
        observed: `HTTP ${res.status}; count=${count}; ms=${Math.round(res.durationMs)}/<${TEN_YEAR_ALARM_COUNT_MAX_MS}`,
      };
    });

    // 7. 6-Year Wide Spatial GPS Bounding-Box Query
    await ctx.check({
      scenario,
      category: "spatial-query",
      action: "verify 6-year wide spatial GPS bounding-box query across spatial datastreams",
      target: "/sensorhub/api/observations?bbox=-180,-90,180,90",
      expected: `HTTP 200, items.length > 0, latency < ${TEN_YEAR_SPATIAL_BBOX_MAX_MS}ms`,
    }, async () => {
      const bboxPath = `/sensorhub/api/observations?bbox=-180,-90,180,90&phenomenonTime=2020-01-01T00:00:00Z/2026-12-31T23:59:59Z&limit=20&f=json`;
      const res = await timedJsonGet(request, ctx.viewerUrl(bboxPath), 30_000);
      const items = res.ok && res.json && typeof res.json === "object" &&
        Array.isArray((res.json as {items?: unknown[]}).items)
        ? (res.json as {items: unknown[]}).items
        : [];
      const passed = res.status === 200 && items.length > 0 && res.durationMs < TEN_YEAR_SPATIAL_BBOX_MAX_MS;
      return {
        passed,
        observed: `HTTP ${res.status}; items=${items.length}; ms=${Math.round(res.durationMs)}/<${TEN_YEAR_SPATIAL_BBOX_MAX_MS}`,
      };
    });

    // 8. Multi-Year & All-Vehicles Report Generation Suite (8 combinations)
    const reportSuiteMeta: TenYearScaleCheckMetadata = {
      scenario,
      category: "multi-year-reports",
      action: "generate and download multi-year & All-Vehicles report suite",
      target: "requestReport controlstream",
      expected: "all 8 multi-year/format report combinations generate cleanly with valid binary/JSON/CSV headers",
    };
    if (!ctx.config.tenYearRunMultiYearReports) {
      ctx.skip(reportSuiteMeta, "TEN_YEAR_RUN_MULTI_YEAR_REPORTS=false");
    } else {
      const reportCs = controlStreams.find((c) => c.inputName === "requestReport");
      if (!reportCs) {
        ctx.recordOutcome(reportSuiteMeta, "requestReport controlstream not found", "incorrect", 0);
      } else {
        const lane01Ds = findDatastreamForLane(datastreams, 1, "occupancy") ?? occupancyStreams[0];
        const laneUidForLaneReport = lane01Ds?.systemUid || "urn:osh:system:lane:lane-01";
        const specs = buildTenYearMultiYearReportSpecs({
          nowIso,
          laneUidForLaneReport,
        });
        for (const spec of specs) {
          await ctx.check({
            scenario,
            category: "multi-year-reports",
            action: `generate & download ${spec.id} (${spec.format.toUpperCase()})`,
            target: `/sensorhub/api/controlstreams/${reportCs.id}/commands`,
            expected: spec.requireNonEmptyPasses
              ? `valid JSON with passes.length > 0 and latency < ${spec.maxLatencyMs}ms`
              : `valid ${spec.format.toUpperCase()} report downloaded within ${ctx.config.tenYearReportPollTimeoutMs}ms`,
          }, async () => {
            const started = performance.now();
            const submitRes = await request.post(
              ctx.viewerUrl(`/sensorhub/api/controlstreams/${encodeURIComponent(reportCs.id)}/commands`),
              {
                headers: {"Content-Type": "application/json", Accept: "application/json"},
                data: {
                  parameters: {
                    reportType: spec.reportType,
                    startDateTime: spec.startDateTime,
                    endDateTime: spec.endDateTime,
                    laneUID: spec.laneUID,
                    eventType: spec.eventType,
                  },
                },
                timeout: Math.min(120_000, ctx.config.tenYearReportPollTimeoutMs),
              },
            );
            let cmdJson: Record<string, unknown> = {};
            const submitStatus = submitRes.status();
            try {
              if (submitRes.ok() || submitStatus === 201) {
                cmdJson = (await submitRes.json()) as Record<string, unknown>;
              }
            } catch {
              cmdJson = {};
            } finally {
              await submitRes.dispose();
            }

            let reportPath = extractReportPathFromCommandStatus(cmdJson);
            const cmdId = typeof cmdJson["command@id"] === "string"
              ? cmdJson["command@id"]
              : typeof cmdJson.id === "string"
                ? cmdJson.id
                : typeof cmdJson.commandId === "string"
                  ? cmdJson.commandId
                  : "";
            let terminalStatus = "";
            if (!reportPath && cmdId) {
              const pollDeadline = Date.now() + ctx.config.tenYearReportPollTimeoutMs;
              while (Date.now() < pollDeadline) {
                await sleep(2_000);
                const stRes = await timedJsonGet(
                  request,
                  ctx.viewerUrl(
                    `/sensorhub/api/controlstreams/${encodeURIComponent(reportCs.id)}/commands/${encodeURIComponent(cmdId)}/status?f=application%2Fjson`,
                  ),
                  30_000,
                );
                if (!stRes.ok || !stRes.json) continue;
                const stItems: unknown[] = Array.isArray(stRes.json)
                  ? stRes.json
                  : Array.isArray((stRes.json as {items?: unknown[]}).items)
                    ? (stRes.json as {items: unknown[]}).items
                    : [stRes.json];
                const done = stItems.find((entry) => {
                  if (!entry || typeof entry !== "object") return false;
                  const code = String((entry as {statusCode?: unknown}).statusCode ?? "");
                  return ["COMPLETED", "ACCEPTED", "FAILED", "REJECTED", "CANCELED"].includes(code);
                }) as {statusCode?: string} | undefined;
                if (done) {
                  terminalStatus = String(done.statusCode ?? "");
                  reportPath = extractReportPathFromCommandStatus(done);
                  if (reportPath || ["FAILED", "REJECTED", "CANCELED"].includes(terminalStatus)) break;
                }
              }
            }

            if (!reportPath) {
              return {
                passed: false,
                observed: `submitHTTP=${submitStatus}; cmdId=${cmdId || "none"}; terminal=${terminalStatus || "timeout"}; reportPath=MISSING; ms=${Math.round(performance.now() - started)}`,
              };
            }

            const downloadPath = normalizeReportBucketPath(reportPath);
            const dlRes = await timedBinaryGet(request, ctx.viewerUrl(downloadPath), "*/*", 120_000);
            const totalMs = performance.now() - started;
            if (!dlRes.ok) {
              return {
                passed: false,
                observed: `reportPath=${reportPath}; downloadHTTP=${dlRes.status}; ms=${Math.round(totalMs)}`,
              };
            }
            const artifact = assessTenYearReportArtifact(spec, dlRes.body, totalMs);
            return {
              passed: artifact.passed,
              observed: `reportPath=${reportPath}; ${artifact.reason}`,
            };
          });
        }
      }
    }

    // 9. 55,000-Archive Cargo UFF Scale & 16-Bit TIFF Stream
    const uffActiveRes = await timedJsonGet(
      request,
      ctx.viewerUrl("/sensorhub/oscar/extensions/uff/active"),
      20_000,
    );
    const uffStatus = assessCargoUffScaleStatus(
      uffActiveRes.status,
      uffActiveRes.json,
      ctx.config.tenYearExpectUffMin,
    );
    const uffScaleMeta: TenYearScaleCheckMetadata = {
      scenario,
      category: "cargo-uff-scale",
      action: "verify large-scale Cargo UFF active index, fuzzy EGHU search, case inspect, and 16-bit TIFF stream",
      target: "/sensorhub/oscar/extensions/uff/*",
      expected: `truncated=false, indexedCount >= ${Math.max(ctx.config.tenYearExpectUffMin, 1)}, fuzzy search < ${TEN_YEAR_UFF_SEARCH_MAX_MS}ms with matches > 0, 16-bit TIFF > ${TEN_YEAR_MIN_TIFF_BYTES} bytes with II*\\0 or MM\\0* header`,
    };
    if (uffStatus.action === "skip") {
      ctx.skip(uffScaleMeta, uffStatus.reason);
    } else if (uffStatus.action === "fail") {
      ctx.recordOutcome(uffScaleMeta, uffStatus.reason, "incorrect", Math.round(uffActiveRes.durationMs));
    } else {
      await ctx.check(uffScaleMeta, async () => {
        const searchRes = await timedJsonGet(
          request,
          ctx.viewerUrl("/sensorhub/oscar/extensions/uff/search?vehicleId=EGHU3972694&fuzzy=true&limit=20"),
          20_000,
        );
        const searchObj = searchRes.json && typeof searchRes.json === "object"
          ? (searchRes.json as Record<string, unknown>)
          : {};
        const hitsRaw = Array.isArray(searchObj.items)
          ? searchObj.items
          : Array.isArray(searchObj.matches)
            ? searchObj.matches
            : Array.isArray(searchObj.results)
              ? searchObj.results
              : [];
        const hits = hitsRaw.filter((h): h is Record<string, unknown> => Boolean(h && typeof h === "object"));
        const searchOk = searchRes.status === 200 &&
          searchRes.durationMs < TEN_YEAR_UFF_SEARCH_MAX_MS &&
          hits.length > 0;

        let caseEntriesCount = 0;
        let caseOk = false;
        let tiffOk = false;
        let tiffBytes = 0;
        let tiffEntryName = "";
        let uffUuid = "";
        if (hits[0]) {
          uffUuid = String(hits[0].uffUuid ?? hits[0].uuid ?? hits[0].id ?? "");
          if (uffUuid) {
            const caseRes = await timedJsonGet(
              request,
              ctx.viewerUrl(`/sensorhub/oscar/extensions/uff/case?uffUuid=${encodeURIComponent(uffUuid)}`),
              20_000,
            );
            const caseObj = caseRes.json && typeof caseRes.json === "object"
              ? (caseRes.json as Record<string, unknown>)
              : {};
            const entriesRaw = Array.isArray(caseObj.xrayFiles)
              ? caseObj.xrayFiles
              : Array.isArray(caseObj.entries)
                ? caseObj.entries
                : Array.isArray(caseObj.images)
                  ? caseObj.images
                  : [];
            const entries = entriesRaw.filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"));
            caseEntriesCount = entries.length;
            caseOk = caseRes.status === 200 && caseEntriesCount > 0;
            const entryPathOf = (e: Record<string, unknown>): string =>
              String(e.entryPath ?? e.name ?? e.path ?? "");
            const tiffCandidate = entries.find((e) => /\.tiff?$/i.test(entryPathOf(e))) ??
              entries.find((e) => /\.(?:tif|tiff|png|jpg|jpeg)$/i.test(entryPathOf(e))) ??
              entries[0];
            if (tiffCandidate) {
              tiffEntryName = entryPathOf(tiffCandidate);
              const entryRes = await timedBinaryGet(
                request,
                ctx.viewerUrl(
                  `/sensorhub/oscar/extensions/uff/entry?uffUuid=${encodeURIComponent(uffUuid)}&entry=${encodeURIComponent(tiffEntryName)}`,
                ),
                "*/*",
                60_000,
              );
              tiffBytes = entryRes.body.length;
              tiffOk = entryRes.ok && hasValidTiffMagic(entryRes.body, TEN_YEAR_MIN_TIFF_BYTES);
            }
          }
        }

        const passed = searchOk && caseOk && tiffOk;
        return {
          passed,
          observed: `${uffStatus.reason}; searchHTTP=${searchRes.status}(${Math.round(searchRes.durationMs)}ms, matches=${hits.length}); case(uuid=${uffUuid || "none"}, entries=${caseEntriesCount}); tiff(entry=${tiffEntryName || "none"}, bytes=${tiffBytes}, validMagic=${tiffOk})`,
        };
      });
    }

    // 10. Support Bundle ZIP Generation & Secret-Hygiene Verification
    await ctx.check({
      scenario,
      category: "support-bundle",
      action: "download support bundle ZIP and verify secret hygiene across all inflated entries",
      target: "/sensorhub/buckets/reports/support-bundle",
      expected: `HTTP 200, latency < ${TEN_YEAR_SUPPORT_BUNDLE_MAX_MS}ms, valid PK\\x03\\x04 ZIP (> ${TEN_YEAR_MIN_SUPPORT_BUNDLE_BYTES} bytes) with zero leaked passwords, private keys, or POSTGRES_PASSWORD=`,
    }, async () => {
      let endpoint = "/sensorhub/buckets/reports/support-bundle?tailLines=100";
      let res = await timedBinaryGet(
        request,
        ctx.viewerUrl(endpoint),
        "application/zip",
        45_000,
      );
      if (res.status === 404) {
        endpoint = "/sensorhub/oscar/diagnostics/support-bundle?tailLines=100";
        res = await timedBinaryGet(request, ctx.viewerUrl(endpoint), "application/zip", 45_000);
      }
      const basicOk = res.status === 200 &&
        res.durationMs < TEN_YEAR_SUPPORT_BUNDLE_MAX_MS &&
        hasValidZipMagic(res.body, TEN_YEAR_MIN_SUPPORT_BUNDLE_BYTES);
      if (!basicOk) {
        return {
          passed: false,
          observed: `endpoint=${endpoint}; HTTP ${res.status}; ms=${Math.round(res.durationMs)}/<${TEN_YEAR_SUPPORT_BUNDLE_MAX_MS}; bytes=${res.body.length}; validZip=${hasValidZipMagic(res.body, TEN_YEAR_MIN_SUPPORT_BUNDLE_BYTES)}`,
        };
      }
      const scan = scanSupportBundleZipForSecrets(res.body, [
        {label: "configured OSCAR_PASSWORD", value: ctx.config.oscarPassword},
        {label: "configured CARGO_UFF_SMB_PASSWORD", value: ctx.config.cargoUffSmbPassword},
        {label: "configured OSCAR_FEDERATED_PEER_PASSWORD", value: ctx.config.oscarFederatedPeerPassword},
      ]);
      const findingsLabel = scan.findings.map((f) => `${f.entryName}:${f.markerLabel}`).join("; ");
      return {
        passed: scan.passed,
        observed: `endpoint=${endpoint}; HTTP ${res.status}; ms=${Math.round(res.durationMs)}; zipBytes=${res.body.length}; entries=${scan.entryCount}; inflatedBytes=${scan.inspectedBytes}; secretFindings=${scan.findings.length}${findingsLabel ? ` [${findingsLabel}]` : ""}`,
      };
    });

    // 11. Negative Auth, RBAC, Bucket Path-Traversal & TLS/UPS Diagnostics Guards
    await ctx.check({
      scenario,
      category: "security-and-diagnostics",
      action: "verify unauthenticated rejections (401/403), bucket path-traversal guards, and UPS/TLS diagnostics",
      target: "/sensorhub/* security & diagnostics endpoints",
      expected: "all unauthenticated probes return 401/403 (never 200), path-traversal probes return 400/403/404 (never 200), and authenticated ups-status/tls-status return valid JSON",
    }, async () => {
      const unauthPaths = [
        "/sensorhub/buckets/adjudication/vehicle-search?limit=5",
        "/sensorhub/buckets/reports/support-bundle?tailLines=50",
        "/sensorhub/oscar/diagnostics/ups-status",
        "/sensorhub/oscar/extensions/uff/active",
        "/sensorhub/api/systems?limit=1",
      ];
      const unauthResults: Array<{path: string; status: number}> = [];
      for (const path of unauthPaths) {
        const probe = await ctx.browser.unauthenticatedOscarGet(path);
        unauthResults.push({path, status: probe.status});
      }
      const unauthAssessment = assessUnauthenticatedStatusMatrix(unauthResults);

      const traversalPaths = [
        "/sensorhub/buckets/videos/..%2F..%2Fetc%2Fpasswd",
        "/sensorhub/buckets/reports/..%2Fconfig.json",
      ];
      const traversalResults: Array<{path: string; status: number; bodyText: string}> = [];
      for (const path of traversalPaths) {
        const res = await timedJsonGet(request, ctx.viewerUrl(path), 15_000);
        traversalResults.push({path, status: res.status, bodyText: res.text.slice(0, 512)});
      }
      const traversalAssessment = assessPathTraversalProbes(traversalResults);

      const upsRes = await timedJsonGet(request, ctx.viewerUrl("/sensorhub/oscar/diagnostics/ups-status"), 15_000);
      const upsValid = upsRes.status === 200 && validateUpsStatusPayload(upsRes.json).valid;

      const tlsRes = await timedJsonGet(request, ctx.viewerUrl("/sensorhub/oscar/diagnostics/tls-status"), 15_000);
      const tlsValid = (tlsRes.status === 200 && Boolean(tlsRes.json && typeof tlsRes.json === "object")) ||
        tlsRes.status === 404;

      const passed = unauthAssessment.passed && traversalAssessment.passed && upsValid && tlsValid;
      return {
        passed,
        observed: `unauth=[${unauthAssessment.summary}]; traversal=[${traversalAssessment.summary}]; ups=HTTP ${upsRes.status}(valid=${upsValid}); tls=HTTP ${tlsRes.status}(ok=${tlsValid})`,
      };
    });

    // 12. Offline / Historical Lane Bulk Adjudication Dialog Resilience (ORNL/oscar-viewer#77)
    const offlineUiMeta: TenYearScaleCheckMetadata = {
      scenario,
      category: "ui-resilience",
      action: `verify Bulk Adjudication dialog resilience on offline/historical lane (${ctx.config.tenYearOfflineLaneName}) without mutating operational state`,
      target: `/event-log (${ctx.config.tenYearOfflineLaneName})`,
      expected: "Bulk Adjudication dialog initializes 0 of N (never 0 of 0), keeps Cancel enabled while in-flight, and aborts/closes cleanly",
    };
    if (!offlineOccDs) {
      ctx.skip(offlineUiMeta, `offline lane ${ctx.config.tenYearOfflineLaneName} occupancy datastream not found`);
    } else {
      await runOfflineLaneBulkDialogResilienceCheck(ctx, page, offlineUiMeta);
    }
  } finally {
    await page.close().catch(() => {});
  }
}

async function applyUnadjudicatedAlarmEventFilter(
  page: Page,
  uiTimeoutMs: number,
  laneFilter?: {operator: "Equals" | "Does not equal"; laneLabel: string},
): Promise<void> {
  const stepTimeout = Math.min(uiTimeoutMs, 10_000);
  const filterBtn = page.getByRole("button", {name: /advanced filters/i}).first();
  await filterBtn.click({timeout: stepTimeout});
  const dialog = page.getByRole("dialog", {name: /advanced filters/i});
  await dialog.waitFor({state: "visible", timeout: stepTimeout});
  try {
    await dialog.getByRole("button", {name: /clear all/i}).click({timeout: stepTimeout});
    const boxes = dialog.getByRole("combobox");

    // Rule 1: Status Is any of [Gamma, Neutron, Gamma & Neutron] (default new rule is Status + Is any of)
    await dialog.getByRole("button", {name: /add condition/i}).click({timeout: stepTimeout});
    await boxes.nth(3).click({timeout: stepTimeout});
    await page.getByRole("option", {name: "Gamma", exact: true}).click({timeout: stepTimeout});
    await page.getByRole("option", {name: "Neutron", exact: true}).click({timeout: stepTimeout});
    await page.getByRole("option", {name: "Gamma & Neutron", exact: true}).click({timeout: stepTimeout});
    if (await page.getByRole("listbox").isVisible().catch(() => false)) {
      await page.keyboard.press("Escape");
    }

    // Optional Rule 2: Lane ID Equals / Does not equal <laneLabel>
    let adjBase = 4;
    if (laneFilter) {
      await dialog.getByRole("button", {name: /add condition/i}).click({timeout: stepTimeout});
      await boxes.nth(4).click({timeout: stepTimeout});
      await page.getByRole("option", {name: "Lane ID", exact: true}).click({timeout: stepTimeout});
      await poll(
        () => boxes.nth(4).innerText(),
        (val) => val.trim() === "Lane ID",
        {timeoutMs: stepTimeout, intervalMs: 100, description: "Lane ID field in unadjudicated filter"},
      );
      if (laneFilter.operator === "Does not equal") {
        await boxes.nth(5).click({timeout: stepTimeout});
        await page.getByRole("option", {name: "Does not equal", exact: true}).click({timeout: stepTimeout});
        await poll(
          () => boxes.nth(5).innerText(),
          (val) => val.trim() === "Does not equal",
          {timeoutMs: stepTimeout, intervalMs: 100, description: "Lane ID Does not equal operator"},
        );
      }
      await boxes.nth(6).click({timeout: stepTimeout});
      await page.getByRole("option", {name: laneFilter.laneLabel, exact: true}).click({timeout: stepTimeout});
      await poll(
        () => boxes.nth(6).innerText(),
        (val) => val.trim() === laneFilter.laneLabel,
        {timeoutMs: stepTimeout, intervalMs: 100, description: `Lane ID=${laneFilter.laneLabel} value`},
      );
      adjBase = 7;
    }

    // Final Rule: Adjudicated Is empty (server-side pushdown adjudicatedIdsCount=0; added last so earlier indices never shift)
    await dialog.getByRole("button", {name: /add condition/i}).click({timeout: stepTimeout});
    await boxes.nth(adjBase).click({timeout: stepTimeout});
    await page.getByRole("option", {name: "Adjudicated", exact: true}).click({timeout: stepTimeout});
    await poll(
      () => boxes.nth(adjBase).innerText(),
      (val) => val.trim() === "Adjudicated",
      {timeoutMs: stepTimeout, intervalMs: 100, description: "Adjudicated field in unadjudicated filter"},
    );
    await boxes.nth(adjBase + 1).click({timeout: stepTimeout});
    await page.getByRole("option", {name: "Is empty", exact: true}).click({timeout: stepTimeout});
    await poll(
      () => boxes.nth(adjBase + 1).innerText(),
      (val) => val.trim() === "Is empty",
      {timeoutMs: stepTimeout, intervalMs: 100, description: "Adjudicated Is empty operator"},
    );

    await dialog.getByRole("button", {name: /apply filters/i}).click({timeout: stepTimeout});
    await dialog.waitFor({state: "hidden", timeout: stepTimeout});
  } catch (err) {
    if (await page.getByRole("listbox").isVisible().catch(() => false)) {
      await page.keyboard.press("Escape").catch(() => {});
    }
    if (await dialog.isVisible().catch(() => false)) {
      await dialog.getByRole("button", {name: /cancel|close/i}).first().click({timeout: 2_000}).catch(async () => {
        await page.keyboard.press("Escape").catch(() => {});
      });
      await dialog.waitFor({state: "hidden", timeout: 3_000}).catch(() => {});
    }
    throw err;
  }
}

async function runOfflineLaneBulkDialogResilienceCheck(
  ctx: TenYearScaleContext,
  page: Page,
  meta: TenYearScaleCheckMetadata,
): Promise<void> {
  const laneLabel = ctx.config.tenYearOfflineLaneName;
  const started = Date.now();
  const heldRoutes: Array<{route: Route; timer: ReturnType<typeof setTimeout>}> = [];
  let interceptedSubmitCount = 0;

  const commandRoutePattern = "**/sensorhub/api/controlstreams/*/commands**";
  const commandInterceptor = async (route: Route): Promise<void> => {
    if (route.request().method().toUpperCase() !== "POST") {
      await route.continue().catch(() => {});
      return;
    }
    interceptedSubmitCount++;
    // Hold POST in-flight without ever reaching the server so operational state is never mutated,
    // deterministically exercising BulkAdjudicationDialog's `0 of 1` progress + live Cancel abort.
    const timer = setTimeout(() => {
      void route.abort("aborted").catch(() => {});
    }, 12_000);
    heldRoutes.push({route, timer});
  };

  try {
    await ctx.goto(page, "/event-log");
    await page.locator(".MuiDataGrid-root").first().waitFor({timeout: Math.min(ctx.config.uiTimeoutMs, 20_000)});

    const candidateLanes = [
      laneLabel,
      "Lane41", "Lane43", "Lane44", "Lane45", "Lane40", "Lane39", "Lane38",
    ].filter((name, idx, arr) =>
      name && name !== ctx.config.testLaneLabel && arr.indexOf(name) === idx,
    );
    const selectableCheckbox = page
      .locator('.MuiDataGrid-row [data-field="__check__"] input[type="checkbox"]:not([disabled])')
      .first();
    let chosenCheckbox = selectableCheckbox;
    let activeLaneLabel = laneLabel;
    let hasRow = false;
    let primaryFilterErr: unknown;

    const gridLoadingOverlay = page.locator(".MuiDataGrid-overlay").first();
    const waitForGridSettled = async (timeoutMs = 8_000): Promise<void> => {
      await gridLoadingOverlay.waitFor({state: "hidden", timeout: timeoutMs}).catch(() => undefined);
    };
    const selectableCheckboxForLane = (targetLane: string) => {
      const rows = page.locator(".MuiDataGrid-row");
      if (typeof rows.filter === "function") {
        return rows
          .filter({hasText: targetLane})
          .locator('[data-field="__check__"] input[type="checkbox"]:not([disabled])')
          .first();
      }
      return selectableCheckbox;
    };

    // Pass 1: Fast check on primary offline lane without additional filter conditions.
    if (candidateLanes.length > 0) {
      const primary = candidateLanes[0]!;
      try {
        await ctx.applyLaneEventFilter(page, undefined, primary);
        await waitForGridSettled();
        const primarySelectable = selectableCheckboxForLane(primary);
        const found = await primarySelectable.waitFor({state: "visible", timeout: 4_000})
          .then(() => true)
          .catch(() => false);
        if (found) {
          chosenCheckbox = primarySelectable;
          activeLaneLabel = primary;
          hasRow = true;
        }
      } catch (filterErr) {
        primaryFilterErr = filterErr;
      }
    }

    // Pass 2: Filter for unadjudicated alarms (`Status in [Gamma, Neutron, Gamma & Neutron]` +
    // `Adjudicated Is empty`) across candidate offline lanes so portals whose recent Page-0 rows
    // are already adjudicated still surface selectable historical rows deterministically.
    const hasAdvancedFilterUi = typeof page.getByRole === "function";
    if (!hasRow && hasAdvancedFilterUi) {
      for (const candidate of candidateLanes) {
        try {
          await applyUnadjudicatedAlarmEventFilter(page, ctx.config.uiTimeoutMs, {
            operator: "Equals",
            laneLabel: candidate,
          });
          await waitForGridSettled();
        } catch {
          continue;
        }
        const candidateSelectable = selectableCheckboxForLane(candidate);
        const found = await candidateSelectable.waitFor({
          state: "visible",
          timeout: candidate === laneLabel ? 8_000 : 4_000,
        }).then(() => true).catch(() => false);
        if (found) {
          chosenCheckbox = candidateSelectable;
          activeLaneLabel = candidate;
          hasRow = true;
          break;
        }
      }
    }

    // Pass 3: Fallback across all non-reserved lanes filtered to unadjudicated alarms.
    // The POST command route is intercepted and aborted, so zero operational state is mutated.
    if (!hasRow && hasAdvancedFilterUi) {
      let excludedReservedApplied = false;
      try {
        await applyUnadjudicatedAlarmEventFilter(page, ctx.config.uiTimeoutMs, {
          operator: "Does not equal",
          laneLabel: ctx.config.testLaneLabel,
        });
        excludedReservedApplied = true;
      } catch {
        excludedReservedApplied = false;
      }
      if (excludedReservedApplied) {
        await waitForGridSettled();
        const found = await selectableCheckbox.waitFor({state: "visible", timeout: 8_000})
          .then(() => true)
          .catch(() => false);
        if (found) {
          chosenCheckbox = selectableCheckbox;
          activeLaneLabel = `non-${ctx.config.testLaneLabel} (unadjudicated)`;
          hasRow = true;
        }
      }
      if (!hasRow) {
        try {
          await applyUnadjudicatedAlarmEventFilter(page, ctx.config.uiTimeoutMs);
          await waitForGridSettled();
          const anyFound = await selectableCheckbox.waitFor({state: "visible", timeout: 8_000})
            .then(() => true)
            .catch(() => false);
          if (anyFound) {
            const rows = page.locator(".MuiDataGrid-row");
            const rowCount = await rows.count();
            for (let idx = 0; idx < rowCount; idx++) {
              const row = rows.nth(idx);
              const rowLane = (await row.locator('[data-field="laneId"]').first().innerText().catch(() => "")).trim();
              if (rowLane === ctx.config.testLaneLabel) continue;
              const cb = row.locator('[data-field="__check__"] input[type="checkbox"]:not([disabled])').first();
              if (await cb.isVisible().catch(() => false)) {
                chosenCheckbox = cb;
                activeLaneLabel = rowLane || "unadjudicated-alarm";
                hasRow = true;
                break;
              }
            }
          }
        } catch {
          // fall through to skip only if every unadjudicated filter attempt fails
        }
      }
    }

    if (!hasRow) {
      if (primaryFilterErr !== undefined) {
        ctx.skip(meta, `offline lane ${laneLabel} unavailable in Event Log filter (${describeError(primaryFilterErr)})`);
      } else {
        ctx.skip(meta, `no selectable unadjudicated historical row visible across offline lanes (${candidateLanes.join(", ")}) or unfiltered unadjudicated alarms`);
      }
      return;
    }

    await page.route(commandRoutePattern, commandInterceptor);

    try {
      await chosenCheckbox.check({timeout: 8_000});
    } catch (checkErr) {
      if (!/Clicking the checkbox did not change its state/i.test(describeError(checkErr))) {
        throw checkErr;
      }
      await sleep(200);
      if (!(await chosenCheckbox.isChecked().catch(() => false))) {
        await chosenCheckbox.click({force: true, timeout: 5_000});
        await poll(
          () => chosenCheckbox.isChecked().catch(() => false),
          Boolean,
          {timeoutMs: 3_000, intervalMs: 150, description: "DataGrid row checkbox checked after retry"},
        );
      }
    }
    const bulkOpenBtn = page.getByRole("button", {name: /Adjudicate 1 selected/i}).first();
    await bulkOpenBtn.waitFor({state: "visible", timeout: 8_000});
    await bulkOpenBtn.click();

    const dialog = page.getByRole("dialog", {name: /Bulk adjudication/i});
    await dialog.waitFor({state: "visible", timeout: 8_000});

    const submitBtn = dialog.getByRole("button", {name: "Adjudicate 1", exact: true});
    const submitDisabledBeforeCode = await submitBtn.isDisabled();
    const initialProgressCount = await dialog.getByTestId("bulk-adjudication-progress").count();
    const cancelBtn = dialog.getByRole("button", {name: "Cancel", exact: true});
    const cancelEnabledBeforeSubmit = await cancelBtn.isEnabled();

    await ctx.selectMui(dialog, "Adjudicate", "Code 9: Authorized Test, Maintenance, or Training Activity");
    await prepareBulkAdjudicationDialogForSubmit(dialog, {
      notes: "10-year offline bulk dialog resilience probe (intercepted & cancelled)",
      submitButton: submitBtn,
    });
    await submitBtn.click();

    const progressEl = dialog.getByTestId("bulk-adjudication-progress");
    const closeBtn = dialog.getByRole("button", {name: "Close", exact: true});

    const outcome = await poll(
      async () => {
        if (await progressEl.isVisible().catch(() => false)) {
          const txt = (await progressEl.innerText().catch(() => "")).trim();
          const cancelEnabled = await cancelBtn.isEnabled().catch(() => false);
          return {kind: "running" as const, progressText: txt, cancelEnabled};
        }
        if (await closeBtn.isVisible().catch(() => false)) {
          return {kind: "summary" as const, progressText: "", cancelEnabled: true};
        }
        return null;
      },
      Boolean,
      {timeoutMs: 10_000, intervalMs: 100, description: "Bulk Adjudication dialog running progress or immediate summary"},
    );

    let stuckAtZeroOfZero = false;
    let cancelAbortedCleanly = false;
    let progressText = "";

    if (outcome?.kind === "running") {
      progressText = outcome.progressText;
      stuckAtZeroOfZero = /\b0\s+of\s+0\b/i.test(progressText);
      const showsOneTotal = /\b0\s+of\s+1\b/i.test(progressText);
      if (outcome.cancelEnabled) {
        await cancelBtn.click();
        cancelAbortedCleanly = await closeBtn.waitFor({state: "visible", timeout: 8_000})
          .then(() => true)
          .catch(() => false);
      }
      if (cancelAbortedCleanly) {
        await closeBtn.click();
        await dialog.waitFor({state: "hidden", timeout: 8_000});
      }
      const passed = submitDisabledBeforeCode &&
        initialProgressCount === 0 &&
        cancelEnabledBeforeSubmit &&
        !stuckAtZeroOfZero &&
        showsOneTotal &&
        outcome.cancelEnabled &&
        cancelAbortedCleanly;
      const evidence = passed ? "" : await ctx.screenshotOnFailure(page, "ten-year-offline-bulk-dialog-failed");
      ctx.recordOutcome(
        meta,
        `lane=${activeLaneLabel}; mode=running-cancel; disabledBeforeCode=${submitDisabledBeforeCode}; progress="${progressText}"; cancelEnabled=${outcome.cancelEnabled}; cancelAbortedCleanly=${cancelAbortedCleanly}; interceptedPosts=${interceptedSubmitCount}`,
        passed ? "correct" : "incorrect",
        Date.now() - started,
        evidence,
      );
    } else if (outcome?.kind === "summary") {
      await closeBtn.click();
      await dialog.waitFor({state: "hidden", timeout: 8_000});
      const passed = submitDisabledBeforeCode && initialProgressCount === 0 && cancelEnabledBeforeSubmit;
      const evidence = passed ? "" : await ctx.screenshotOnFailure(page, "ten-year-offline-bulk-dialog-failed");
      ctx.recordOutcome(
        meta,
        `lane=${activeLaneLabel}; mode=immediate-summary; disabledBeforeCode=${submitDisabledBeforeCode}; cancelEnabledBeforeSubmit=${cancelEnabledBeforeSubmit}; closedCleanly=true; interceptedPosts=${interceptedSubmitCount}`,
        passed ? "correct" : "incorrect",
        Date.now() - started,
        evidence,
      );
    } else {
      const evidence = await ctx.screenshotOnFailure(page, "ten-year-offline-bulk-dialog-timeout");
      ctx.recordOutcome(
        meta,
        "dialog neither surfaced progress nor summary within 10s",
        "incorrect",
        Date.now() - started,
        evidence,
      );
    }
  } catch (error) {
    const evidence = await ctx.screenshotOnFailure(page, "ten-year-offline-bulk-dialog-error");
    ctx.recordOutcome(
      meta,
      "operation failed",
      "incorrect",
      Date.now() - started,
      evidence,
      describeError(error),
    );
  } finally {
    for (const held of heldRoutes) {
      clearTimeout(held.timer);
      await held.route.abort("aborted").catch(() => {});
    }
    await page.unroute(commandRoutePattern, commandInterceptor).catch(() => {});
  }
}
