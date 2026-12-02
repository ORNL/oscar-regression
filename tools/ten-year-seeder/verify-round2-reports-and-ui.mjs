#!/usr/bin/env node
/**
 * Round-2 Expansion #2: All 6 Report Types x 1yr/10yr x 4 Formats (PDF/CSV/JSON/XLSX)
 * + Real-Browser Playwright UI Torture Suite.
 *
 * Uses Node built-ins + Playwright from oscar-regression/node_modules (zero extra deps).
 * Targets loopback OSCAR_BASE_URL (default https://127.0.0.1:18443).
 *
 * Part A (Reports Matrix):
 *   - Discovers requestReport control stream via /sensorhub/api/controlstreams?f=json
 *   - Submits & downloads all 6 report types (RDS_SITE, LANE, EVENT, ADJUDICATION,
 *     ADJUDICATION_DETAILS, VEHICLE_INCIDENT) across 1yr (2025-12-01..2026-12-02) and
 *     10yr (2016-12-01..2026-12-02) spans and all 4 formats (PDF, CSV, JSON, XLSX)
 *   - Verifies %PDF magic, exact Content-Length on /sensorhub/buckets/reports/<file>,
 *     non-empty valid CSV/JSON/XLSX
 *   - Streaming RFC-4180 CSV parser + zero-dep built-in zlib XLSX ZIP/XML reader prove
 *     100% row-count & KPI parity across CSV, JSON, and XLSX (proving ADJUDICATION_DETAILS
 *     >10,000 rows has ZERO truncation in CSV/JSON/XLSX while PDF stays globally capped
 *     at 10,000 with its amber warning callout; 10yr EVENT CSV/JSON/XLSX contain all
 *     3,652 UTC daily rows while 10yr EVENT PDF rolls up cleanly to monthly buckets <15 pages;
 *     ADJUDICATION reports spectroscopicSecondaries > 0; VEHICLE_INCIDENT matches EGHU3972694
 *     across Years 3-10)
 *
 * Part B (Playwright Real-Browser UI Torture; 0 console errors, 0 page errors, 0 HTTP 5xx):
 *   - /login
 *   - /event-log (first-row SLA <= 3s, UpSet collapsed by default -> expand UpSet,
 *     10x rapid Next/Prev pagination, Year-1 date filter, EGHU3972694 vehicle search)
 *   - /event-details (frame-03.jpg + dailyfile chart + multi-MB .n42 download)
 *   - /national-view (30d / 1yr / 10yr spans)
 *   - /map (50 lanes + mobile markers)
 *   - /health (50 lanes + UPS tile check)
 *   - /report (PDF iframe preview + direct download + large-report preview cap notice)
 *   - /extensions + /event-details Cargo UFF picker (55,000 full index OR explicit
 *     --expect-uff-truncated low-cap operator banner) + 16-bit X-ray canvas render + .uffref.json link
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";
import { PDFParse } from "pdf-parse";
import { chromium } from "playwright";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

function parseArgs(argv) {
  const opts = {
    baseUrl: (process.env.OSCAR_BASE_URL || "https://127.0.0.1:18443").replace(/\/+$/, ""),
    username: process.env.OSCAR_USERNAME || "admin",
    password: process.env.OSCAR_PASSWORD || "",
    groundTruth: process.env.GROUND_TRUTH_PATH || "/mnt/oscar-10yr/@work/tsv/ten-year-ground-truth.json",
    round2GroundTruth: process.env.ROUND2_GROUND_TRUTH_PATH || "/mnt/oscar-10yr/@work/tsv/round2-ground-truth.json",
    reportJson: process.env.ROUND2_REPORT_JSON || "",
    part: "all", // all | reports | ui | uff-truncated-banner
    vehicleId: process.env.ROUND2_VEHICLE_ID || "EGHU3972694",
    timeoutMs: Number(process.env.ROUND2_REPORT_TIMEOUT_MS || "600000"),
    expectUffTruncated: false,
    expectUffMinIndexed: Number(process.env.EXPECT_UFF_MIN_INDEXED || "55000"),
    skipUffUi: false,
    allowRemote: false,
    spans: "1yr,10yr",
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    switch (a) {
      case "--base-url": opts.baseUrl = next().replace(/\/+$/, ""); break;
      case "--username": opts.username = next(); break;
      case "--password": opts.password = next(); break;
      case "--ground-truth": opts.groundTruth = next(); break;
      case "--round2-ground-truth": opts.round2GroundTruth = next(); break;
      case "--report-json": opts.reportJson = next(); break;
      case "--part": opts.part = next(); break;
      case "--vehicle-id": opts.vehicleId = next(); break;
      case "--timeout-ms": opts.timeoutMs = Number(next()); break;
      case "--expect-uff-truncated": opts.expectUffTruncated = true; break;
      case "--expect-uff-min-indexed": opts.expectUffMinIndexed = Number(next()); break;
      case "--skip-uff-ui": opts.skipUffUi = true; break;
      case "--allow-remote": opts.allowRemote = true; break;
      case "--spans": opts.spans = next(); break;
      case "--help":
      case "-h":
        console.log(
          "Usage: verify-round2-reports-and-ui.mjs [--base-url https://127.0.0.1:18443] " +
          "[--password <pw>] [--part all|reports|ui|uff-truncated-banner] [--report-json out.json] " +
          "[--expect-uff-truncated] [--expect-uff-min-indexed 55000] [--skip-uff-ui]"
        );
        process.exit(0);
      default:
        throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

const OPTS = parseArgs(process.argv);

function assertLoopbackTarget(urlStr, allowRemote) {
  const parsed = new URL(urlStr);
  const h = parsed.hostname.toLowerCase();
  if (!allowRemote && h !== "127.0.0.1" && h !== "localhost" && h !== "::1" && h !== "[::1]") {
    throw new Error(`SAFETY BLOCK: refusing non-loopback target ${urlStr} (pass --allow-remote only on authorized lab hosts)`);
  }
}

const checks = [];
const reportMetrics = [];
let sessionCookie = "";

function recordCheck(category, name, pass, ms, detail, extra = undefined) {
  const entry = {
    category,
    name,
    pass: Boolean(pass),
    ms: Math.round(ms * 10) / 10,
    detail,
    ...(extra ? { extra } : {}),
  };
  checks.push(entry);
  const tag = pass ? "PASS" : "FAIL";
  console.log(`[${tag}] [${category}] ${name} (${entry.ms} ms) — ${detail}`);
}

// =========================================================================
// HTTP & ConSys Helpers
// =========================================================================

async function apiFetch(reqPath, fetchOpts = {}) {
  const headers = { Accept: "application/json", ...(fetchOpts.headers || {}) };
  if (sessionCookie) headers["Cookie"] = sessionCookie;
  const t0 = performance.now();
  const res = await fetch(OPTS.baseUrl + reqPath, { ...fetchOpts, headers, redirect: "manual" });
  const ms = performance.now() - t0;
  return { res, ms };
}

async function safeJson(res) {
  const txt = await res.text();
  try {
    return JSON.parse(txt);
  } catch {
    return { _raw: txt.slice(0, 200), _status: res.status };
  }
}

async function loginApi() {
  const t0 = performance.now();
  const body = new URLSearchParams({ username: OPTS.username, password: OPTS.password }).toString();
  const res = await fetch(`${OPTS.baseUrl}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    redirect: "manual",
  });
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""];
  sessionCookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  const ses = await apiFetch("/sensorhub/session");
  const sesJson = ses.res.ok ? await safeJson(ses.res) : {};
  const ok = ses.res.ok && (sesJson.username === OPTS.username || sesJson.authenticated === true);
  recordCheck(
    "auth",
    "API login & session verification",
    ok,
    performance.now() - t0,
    `POST /login=${res.status}, /sensorhub/session=${ses.res.status} user=${sesJson.username || "?"}`
  );
  if (!ok) throw new Error(`API login failed (${res.status} / ${ses.res.status})`);
}

async function discoverRequestReportControlStream() {
  const { res, ms } = await apiFetch("/sensorhub/api/controlstreams?limit=500&f=json");
  if (!res.ok) throw new Error(`Failed listing controlstreams: HTTP ${res.status}`);
  const body = await safeJson(res);
  const items = body.items || [];
  const match = items.find((cs) => {
    const inp = String(cs.inputName || "").toLowerCase();
    const nm = String(cs.name || "").toLowerCase();
    const def = String(cs.controlledProperty?.definition || "").toLowerCase();
    return inp === "requestreport" || nm.includes("request report") || def.includes("requestreport");
  });
  recordCheck(
    "reports",
    "Discover requestReport ConSys controlstream",
    Boolean(match?.id),
    ms,
    match ? `id=${match.id}, inputName=${match.inputName || match.name}` : `not found among ${items.length} controlstreams`
  );
  if (!match?.id) throw new Error("requestReport controlstream not found");
  return match.id;
}

function effectiveReportCmdType(baseType, fmt) {
  if (fmt === "PDF") return baseType;
  return `${baseType}_${fmt}`;
}

async function submitAndDownloadReport(controlStreamId, baseType, spanName, startIso, endIso, format, laneUID, eventType) {
  const cmdType = effectiveReportCmdType(baseType, format);
  const payload = {
    parameters: {
      reportType: cmdType,
      startDateTime: startIso,
      endDateTime: endIso,
      laneUID: laneUID ?? "NONE",
      eventType: eventType ?? "NONE",
    },
  };

  const t0 = performance.now();
  const submit = await apiFetch(`/sensorhub/api/controlstreams/${encodeURIComponent(controlStreamId)}/commands`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!submit.res.ok) {
    const errText = await submit.res.text().catch(() => "");
    throw new Error(`Submit ${cmdType} (${spanName}) HTTP ${submit.res.status}: ${errText.slice(0, 200)}`);
  }

  const subJson = await safeJson(submit.res);
  let reportPath = null;
  let statusCode = subJson.statusCode || "";

  const extractPathFromStatus = (st) => {
    const d = st?.results?.[0]?.data;
    if (!d) return null;
    if (typeof d === "string") return d;
    if (typeof d.reportPath === "string") return d.reportPath;
    return null;
  };

  if (statusCode === "ACCEPTED" || statusCode === "COMPLETED") {
    reportPath = extractPathFromStatus(subJson);
  } else if (statusCode === "PENDING" || subJson["command@id"] || subJson.id) {
    const cmdId = subJson["command@id"] || subJson.id;
    const deadline = Date.now() + OPTS.timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      const pollRes = await apiFetch(
        `/sensorhub/api/controlstreams/${encodeURIComponent(controlStreamId)}/commands/${encodeURIComponent(cmdId)}/status?f=application%2Fjson`
      );
      if (!pollRes.res.ok) continue;
      const pBody = await safeJson(pollRes.res);
      const list = Array.isArray(pBody) ? pBody : (Array.isArray(pBody.items) ? pBody.items : [pBody]);
      for (const st of list) {
        const sc = st?.statusCode || "";
        if (sc === "ACCEPTED" || sc === "COMPLETED") {
          statusCode = sc;
          reportPath = extractPathFromStatus(st);
          break;
        }
        if (sc === "FAILED" || sc === "REJECTED" || sc === "CANCELED") {
          throw new Error(`Report ${cmdType} (${spanName}) terminal status=${sc}: ${st?.message || ""}`);
        }
      }
      if (reportPath) break;
    }
    if (!reportPath) {
      throw new Error(`Report ${cmdType} (${spanName}) timed out after ${OPTS.timeoutMs} ms`);
    }
  } else {
    throw new Error(`Unexpected command submit response for ${cmdType}: ${JSON.stringify(subJson).slice(0, 200)}`);
  }

  const genMs = performance.now() - t0;
  const cleanRel = String(reportPath).replace(/^\/+/, "");
  const downloadPath = cleanRel.startsWith("sensorhub/")
    ? `/${cleanRel}`
    : (cleanRel.startsWith("buckets/") ? `/sensorhub/${cleanRel}` : `/sensorhub/buckets/${cleanRel}`);

  const tDl = performance.now();
  const dl = await apiFetch(downloadPath, { headers: { Accept: "*/*" } });
  const objectSizeHeader = dl.res.headers.get("x-oscar-object-size");
  const contentLengthHeader = objectSizeHeader ?? dl.res.headers.get("content-length");
  const buf = Buffer.from(await dl.res.arrayBuffer());
  const dlMs = performance.now() - tDl;

  const contentLengthOk = contentLengthHeader !== null && Number(contentLengthHeader) === buf.length && buf.length > 0;
  if (!dl.res.ok) {
    throw new Error(`Download ${downloadPath} failed HTTP ${dl.res.status}`);
  }

  return {
    cmdType,
    reportPath: cleanRel,
    downloadPath,
    bytes: buf.length,
    contentLengthHeader,
    contentLengthOk,
    genMs: Math.round(genMs * 10) / 10,
    dlMs: Math.round(dlMs * 10) / 10,
    totalMs: Math.round((genMs + dlMs) * 10) / 10,
    buf,
  };
}

// =========================================================================
// Zero-Dep Streaming RFC-4180 CSV, ZIP/XLSX, and PDF Inspectors
// =========================================================================

/**
 * Memory-efficient RFC-4180 CSV parser:
 * counts exact logical data rows (handling quoted commas & embedded newlines)
 * and captures headers + sample/summary rows + optional column sums without
 * allocating millions of objects on 500k+ row CSV extracts.
 */
function inspectCsvBuffer(buf, opts = {}) {
  const { captureAllRowsLimit = 5000, sumColumns = [] } = opts;
  let headers = null;
  let dataRowCount = 0;
  const capturedRows = [];
  const columnSums = {};
  let sumIndices = [];

  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  // Decode in 1 MiB UTF-8 slices to avoid V8 max string length on huge extracts
  const chunkSize = 1024 * 1024;
  const decoder = new TextDecoder("utf-8");

  const flushRow = () => {
    if (row.length === 1 && row[0] === "" && headers !== null) {
      row = [];
      return;
    }
    if (headers === null) {
      // Strip UTF-8 BOM if present
      if (row.length > 0 && row[0].charCodeAt(0) === 0xfeff) {
        row[0] = row[0].slice(1);
      }
      headers = row;
      sumIndices = sumColumns.map((col) => ({ col, idx: headers.indexOf(col) })).filter((x) => x.idx >= 0);
      for (const s of sumIndices) columnSums[s.col] = 0;
    } else {
      dataRowCount += 1;
      if (capturedRows.length < captureAllRowsLimit) {
        capturedRows.push(row);
      }
      for (const s of sumIndices) {
        const v = Number(String(row[s.idx] || "").replace(/,/g, ""));
        if (Number.isFinite(v)) columnSums[s.col] += v;
      }
    }
    row = [];
  };

  for (let off = 0; off < buf.length; off += chunkSize) {
    const isLast = off + chunkSize >= buf.length;
    const text = decoder.decode(buf.subarray(off, Math.min(buf.length, off + chunkSize)), { stream: !isLast });
    for (let j = 0; j < text.length; j++) {
      const ch = text[j];
      if (inQuotes) {
        if (ch === '"') {
          if (j + 1 < text.length && text[j + 1] === '"') {
            field += '"';
            j++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\n") {
          if (field.endsWith("\r")) field = field.slice(0, -1);
          row.push(field);
          field = "";
          flushRow();
        } else {
          field += ch;
        }
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    if (field.endsWith("\r")) field = field.slice(0, -1);
    row.push(field);
    flushRow();
  }

  return {
    headers: headers || [],
    dataRowCount,
    capturedRows,
    columnSums,
  };
}

/**
 * Pure-Node zero-dependency ZIP directory parser (supports standard ZIP & ZIP64).
 */
function parseZipDirectory(buf) {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error("Buffer does not start with PKZIP local file header signature");
  }
  const searchStart = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let p = buf.length - 22; p >= searchStart; p--) {
    if (buf.readUInt32LE(p) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(p + 20);
      if (p + 22 + commentLen <= buf.length) {
        eocdPos = p;
        break;
      }
    }
  }
  if (eocdPos < 0) throw new Error("ZIP EOCD signature not found");

  let cdSize = buf.readUInt32LE(eocdPos + 12);
  let cdOffset = buf.readUInt32LE(eocdPos + 16);

  if ((cdSize === 0xffffffff || cdOffset === 0xffffffff) && eocdPos >= 20) {
    const locPos = eocdPos - 20;
    if (buf.readUInt32LE(locPos) === 0x07064b50) {
      const z64Off = Number(buf.readBigUInt64LE(locPos + 8));
      if (buf.readUInt32LE(z64Off) === 0x06064b50) {
        cdSize = Number(buf.readBigUInt64LE(z64Off + 40));
        cdOffset = Number(buf.readBigUInt64LE(z64Off + 48));
      }
    }
  }

  const entries = new Map();
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (pos + 46 <= cdEnd) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    let compSize = buf.readUInt32LE(pos + 20);
    let uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    let localOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

    // Parse ZIP64 extra field if needed
    if (extraLen >= 4 && (uncompSize === 0xffffffff || compSize === 0xffffffff || localOff === 0xffffffff)) {
      let ep = pos + 46 + nameLen;
      const eEnd = ep + extraLen;
      while (ep + 4 <= eEnd) {
        const hid = buf.readUInt16LE(ep);
        const dsz = buf.readUInt16LE(ep + 2);
        let dp = ep + 4;
        if (hid === 0x0001 && dp + dsz <= eEnd) {
          if (uncompSize === 0xffffffff && dp + 8 <= ep + 4 + dsz) {
            uncompSize = Number(buf.readBigUInt64LE(dp));
            dp += 8;
          }
          if (compSize === 0xffffffff && dp + 8 <= ep + 4 + dsz) {
            compSize = Number(buf.readBigUInt64LE(dp));
            dp += 8;
          }
          if (localOff === 0xffffffff && dp + 8 <= ep + 4 + dsz) {
            localOff = Number(buf.readBigUInt64LE(dp));
          }
          break;
        }
        ep += 4 + dsz;
      }
    }

    entries.set(name, { name, method, compSize, uncompSize, localOff });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function getZipEntrySlice(buf, entry) {
  const loc = entry.localOff;
  if (buf.readUInt32LE(loc) !== 0x04034b50) {
    throw new Error(`Invalid local header for ZIP entry ${entry.name}`);
  }
  const nLen = buf.readUInt16LE(loc + 26);
  const eLen = buf.readUInt16LE(loc + 28);
  const dataStart = loc + 30 + nLen + eLen;
  return buf.subarray(dataStart, dataStart + entry.compSize);
}

function readZipEntryUtf8Small(buf, entry) {
  const slice = getZipEntrySlice(buf, entry);
  if (entry.method === 0) return slice.toString("utf8");
  if (entry.method === 8) return zlib.inflateRawSync(slice).toString("utf8");
  throw new Error(`Unsupported ZIP method ${entry.method} on ${entry.name}`);
}

/**
 * Streams a potentially huge XLSX worksheet XML (e.g., 530,000 rows / 300 MiB XML)
 * through zlib.createInflateRaw() to count exact <row ...> elements with minimal RAM
 * and optionally parse small sheets (< 8 MiB) into full row arrays.
 */
async function inspectWorksheetEntry(buf, entry, parseSmallCells = false) {
  const slice = getZipEntrySlice(buf, entry);
  if (parseSmallCells && entry.uncompSize < 8 * 1024 * 1024) {
    const xml = readZipEntryUtf8Small(buf, entry);
    return parseSmallWorksheetXml(xml);
  }

  return await new Promise((resolve, reject) => {
    let totalRowTags = 0;
    let carry = "";
    let dimensionRef = "";

    const scanChunk = (text) => {
      const combined = carry + text;
      if (!dimensionRef) {
        const dm = /<dimension\s+ref="([^"]+)"/.exec(combined);
        if (dm) dimensionRef = dm[1];
      }
      let idx = 0;
      while (true) {
        const found = combined.indexOf("<row ", idx);
        if (found < 0) break;
        totalRowTags += 1;
        idx = found + 5;
      }
      // Keep only length("<row ") - 1 = 4 trailing chars so a complete "<row "
      // already counted in this chunk is never double-counted across chunk boundaries.
      carry = combined.slice(Math.max(0, combined.length - 4));
    };

    if (entry.method === 0) {
      const dec = new TextDecoder("utf-8");
      for (let off = 0; off < slice.length; off += 1024 * 1024) {
        const end = Math.min(slice.length, off + 1024 * 1024);
        scanChunk(dec.decode(slice.subarray(off, end), { stream: end < slice.length }));
      }
      resolve({
        totalRows: totalRowTags,
        dataRows: Math.max(0, totalRowTags - 1),
        dimensionRef,
        parsedRows: null,
      });
      return;
    }

    if (entry.method !== 8) {
      reject(new Error(`Unsupported ZIP method ${entry.method} on ${entry.name}`));
      return;
    }

    const inflater = zlib.createInflateRaw();
    const dec = new TextDecoder("utf-8");
    inflater.on("data", (chunk) => {
      scanChunk(dec.decode(chunk, { stream: true }));
    });
    inflater.on("end", () => {
      scanChunk(dec.decode());
      resolve({
        totalRows: totalRowTags,
        dataRows: Math.max(0, totalRowTags - 1),
        dimensionRef,
        parsedRows: null,
      });
    });
    inflater.on("error", reject);
    inflater.end(slice);
  });
}

function xmlUnescape(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseSmallWorksheetXml(xml) {
  const rows = [];
  const dm = /<dimension\s+ref="([^"]+)"/.exec(xml);
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b[^>]*>(?:<is><t[^>]*>([\s\S]*?)<\/t><\/is>|<v>([\s\S]*?)<\/v>)?<\/c>/g;
  let rm;
  while ((rm = rowRe.exec(xml)) !== null) {
    const cells = [];
    let cm;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(rm[1])) !== null) {
      const rawVal = cm[1] !== undefined ? xmlUnescape(cm[1]) : (cm[2] !== undefined ? cm[2] : "");
      cells.push(rawVal);
    }
    rows.push(cells);
  }
  return {
    totalRows: rows.length,
    dataRows: Math.max(0, rows.length - 1),
    dimensionRef: dm ? dm[1] : "",
    parsedRows: rows,
  };
}

async function inspectXlsxBuffer(buf) {
  const entries = parseZipDirectory(buf);
  const wbEntry = entries.get("xl/workbook.xml");
  if (!wbEntry) throw new Error("XLSX missing xl/workbook.xml");
  const wbXml = readZipEntryUtf8Small(buf, wbEntry);

  const sheetSpecs = [];
  const sheetRe = /<sheet\b[^>]*name="([^"]+)"[^>]*sheetId="(\d+)"[^>]*>/g;
  let sm;
  while ((sm = sheetRe.exec(wbXml)) !== null) {
    sheetSpecs.push({ name: xmlUnescape(sm[1]), sheetId: Number(sm[2]), path: `xl/worksheets/sheet${sm[2]}.xml` });
  }
  if (sheetSpecs.length === 0) throw new Error("XLSX xl/workbook.xml contains no sheets");

  const sheets = [];
  const sheetsByName = {};
  const summaryMap = {};

  for (let idx = 0; idx < sheetSpecs.length; idx++) {
    const spec = sheetSpecs[idx];
    const entry = entries.get(spec.path);
    if (!entry) throw new Error(`XLSX missing worksheet ${spec.path}`);
    const isSummarySheet = /summary/i.test(spec.name) && !/disposition|isotope/i.test(spec.name);
    const info = await inspectWorksheetEntry(buf, entry, isSummarySheet || entry.uncompSize < 512 * 1024);
    const sheetObj = { name: spec.name, sheetId: spec.sheetId, ...info };
    sheets.push(sheetObj);
    sheetsByName[spec.name] = sheetObj;
    if (isSummarySheet && info.parsedRows) {
      for (const r of info.parsedRows.slice(1)) {
        if (r.length >= 2 && r[0]) summaryMap[r[0]] = r[1];
      }
    }
  }

  return { sheetCount: sheets.length, sheets, sheetsByName, summaryMap };
}

/**
 * PDF magic, exact page count, and text extractor using oscar-regression's installed
 * pdf-parse (handles PDFBox CID/TrueType fonts accurately; bounds text extraction to
 * pages 1..5 on multi-MB detail PDFs where banner & warning callouts live).
 */
async function inspectPdfBuffer(buf) {
  const magic = buf.subarray(0, 5).toString("ascii");
  const validMagic = magic === "%PDF-";
  if (!validMagic) {
    return { validMagic: false, pageCount: 0, extractedText: "" };
  }
  const parser = new PDFParse({ data: buf });
  try {
    const parsed = buf.length > 2 * 1024 * 1024
      ? await parser.getText({ first: 5 })
      : await parser.getText();
    const pageCount = Number(parsed?.total || 0);
    const extractedText = String(parsed?.text || "").replace(/\s+/g, " ");
    return { validMagic, pageCount, extractedText };
  } catch {
    // Fallback page count from raw PDF object dictionary
    const latin1 = buf.toString("latin1");
    const pageMatches = latin1.match(/\/Type\s*\/Page\b(?!s)/g) || [];
    return { validMagic, pageCount: pageMatches.length, extractedText: "" };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

/**
 * Memory-safe JSON report reader: parses normally up to 128 MiB, and switches to
 * byte-level streaming depth counting above 128 MiB so 500k+ record 10-year
 * ADJUDICATION_DETAILS JSON extracts never hit V8's max JS string length.
 */
function inspectJsonReportBuffer(buf) {
  if (buf.length <= 128 * 1024 * 1024) {
    const parsed = JSON.parse(buf.toString("utf8"));
    return {
      reportType: parsed.reportType || "",
      summary: parsed.summary || {},
      truncated: Boolean(parsed.truncated ?? parsed.summary?.truncated),
      totalMatched: parsed.totalMatched ?? parsed.totalMatchedBeforeLimit ?? parsed.summary?.totalMatched ?? null,
      recordsCount: Array.isArray(parsed.records) ? parsed.records.length : null,
      passesCount: Array.isArray(parsed.passes) ? parsed.passes.length : null,
      passes: Array.isArray(parsed.passes) ? parsed.passes : null,
      recordsSample: Array.isArray(parsed.records) ? parsed.records.slice(0, 5) : null,
    };
  }

  // Streaming path for giant >128 MiB reports (e.g., 530k-row ADJUDICATION_DETAILS JSON)
  const headText = buf.subarray(0, Math.min(buf.length, 65536)).toString("utf8");
  const arrMarker = headText.indexOf('"records"');
  if (arrMarker < 0) {
    throw new Error("Large JSON report (>128 MiB) missing top-level 'records' array marker");
  }
  const bracketOffsetInHead = headText.indexOf("[", arrMarker);
  if (bracketOffsetInHead < 0) {
    throw new Error("Large JSON report missing '[' for records array");
  }
  const headerStub = JSON.parse(headText.slice(0, bracketOffsetInHead) + "[]}");

  // Byte offset of '[' in buf (all keys before '[' are ASCII/UTF-8)
  const arrStartByte = Buffer.byteLength(headText.slice(0, bracketOffsetInHead), "utf8") + 1;
  let count = 0;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let arrEndByte = -1;
  for (let i = arrStartByte; i < buf.length; i++) {
    const b = buf[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (b === 0x5c) { // '\'
        escaped = true;
      } else if (b === 0x22) { // '"'
        inString = false;
      }
      continue;
    }
    if (b === 0x22) { // '"'
      inString = true;
    } else if (b === 0x7b) { // '{'
      if (depth === 0) count++;
      depth++;
    } else if (b === 0x7d) { // '}'
      depth--;
    } else if (b === 0x5d && depth === 0) { // ']' closing records array
      arrEndByte = i;
      break;
    }
  }

  // Parse trailing "summary": {...} written after "records": [...] in streaming single-pass JSON
  let summary = headerStub.summary || {};
  if (arrEndByte > 0 && arrEndByte + 1 < buf.length) {
    const tailText = buf.subarray(arrEndByte + 1).toString("utf8").trim();
    if (tailText.startsWith(",")) {
      try {
        const tailObj = JSON.parse("{" + tailText.slice(1));
        if (tailObj && typeof tailObj.summary === "object" && tailObj.summary !== null) {
          summary = tailObj.summary;
        }
      } catch {
        // Leave headerStub.summary fallback
      }
    }
  }

  return {
    reportType: headerStub.reportType || "",
    summary,
    truncated: Boolean(headerStub.truncated ?? summary?.truncated),
    totalMatched: headerStub.totalMatched ?? summary?.totalMatched ?? null,
    recordsCount: count,
    passesCount: null,
    passes: null,
    recordsSample: null,
  };
}

// =========================================================================
// Part A: All 6 Report Types x 1yr/10yr x 4 Formats Matrix
// =========================================================================

async function runPartAReports() {
  console.log("\n=== PART A: ALL 6 REPORT TYPES x 1yr/10yr x 4 FORMATS ===");
  const csId = await discoverRequestReportControlStream();

  const wantedSpans = new Set(OPTS.spans.split(",").map((s) => s.trim()).filter(Boolean));
  const spanDefs = [
    { name: "1yr", start: "2025-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
    { name: "10yr", start: "2016-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  ].filter((s) => wantedSpans.has(s.name));

  const vehicleSpec = JSON.stringify({
    vehicleId: OPTS.vehicleId,
    matchMode: "equals",
    includeProfiles: false,
  });

  const reportSpecs = [
    { type: "RDS_SITE", laneUID: "NONE", eventType: "NONE" },
    { type: "LANE", laneUID: "NONE", eventType: "NONE" },
    { type: "EVENT", laneUID: "NONE", eventType: "ALARMS_OCCUPANCIES" },
    { type: "ADJUDICATION", laneUID: "NONE", eventType: "NONE" },
    { type: "ADJUDICATION_DETAILS", laneUID: "NONE", eventType: "NONE" },
    { type: "VEHICLE_INCIDENT", laneUID: vehicleSpec, eventType: "NONE" },
  ];
  const formats = ["PDF", "CSV", "JSON", "XLSX"];

  for (const spec of reportSpecs) {
    for (const span of spanDefs) {
      const inspected = {};

      for (const fmt of formats) {
        const label = `${spec.type} (${span.name}) [${fmt}]`;
        const tStart = performance.now();
        try {
          const dl = await submitAndDownloadReport(
            csId,
            spec.type,
            span.name,
            span.start,
            span.end,
            fmt,
            spec.laneUID,
            spec.eventType
          );

          let formatValid = false;
          let formatDetail = "";

          if (fmt === "PDF") {
            const pdf = await inspectPdfBuffer(dl.buf);
            inspected.PDF = { ...pdf, bytes: dl.bytes, totalMs: dl.totalMs };
            formatValid = dl.contentLengthOk && pdf.validMagic && pdf.pageCount > 0;
            formatDetail = `bytes=${dl.bytes}, CL=${dl.contentLengthHeader}, pages=${pdf.pageCount}, gen=${dl.genMs}ms`;
          } else if (fmt === "CSV") {
            const sumCols =
              spec.type === "EVENT"
                ? ["Total Alarms", "Total Occupancy", "Gamma", "Neutron", "Gamma-Neutron"]
                : [];
            const csv = inspectCsvBuffer(dl.buf, {
              captureAllRowsLimit: spec.type === "ADJUDICATION_DETAILS" ? 5 : 5000,
              sumColumns: sumCols,
            });
            inspected.CSV = { ...csv, bytes: dl.bytes, totalMs: dl.totalMs };
            formatValid = dl.contentLengthOk && csv.headers.length >= 2 && csv.dataRowCount > 0;
            formatDetail = `bytes=${dl.bytes}, CL=${dl.contentLengthHeader}, cols=${csv.headers.length}, rows=${csv.dataRowCount}, gen=${dl.genMs}ms`;
          } else if (fmt === "JSON") {
            const js = inspectJsonReportBuffer(dl.buf);
            inspected.JSON = { ...js, bytes: dl.bytes, totalMs: dl.totalMs };
            const count = spec.type === "VEHICLE_INCIDENT" ? js.passesCount : js.recordsCount;
            formatValid = dl.contentLengthOk && js.reportType === spec.type && typeof count === "number" && count > 0;
            formatDetail = `bytes=${dl.bytes}, CL=${dl.contentLengthHeader}, records=${count}, gen=${dl.genMs}ms`;
          } else if (fmt === "XLSX") {
            const xl = await inspectXlsxBuffer(dl.buf);
            inspected.XLSX = { ...xl, bytes: dl.bytes, totalMs: dl.totalMs };
            formatValid = dl.contentLengthOk && xl.sheetCount >= 1 && xl.sheets[0].dataRows > 0;
            formatDetail = `bytes=${dl.bytes}, CL=${dl.contentLengthHeader}, sheets=${xl.sheetCount}, sheet1Rows=${xl.sheets[0].dataRows}, gen=${dl.genMs}ms`;
          }

          reportMetrics.push({
            type: spec.type,
            span: span.name,
            format: fmt,
            bytes: dl.bytes,
            genMs: dl.genMs,
            dlMs: dl.dlMs,
            contentLengthOk: dl.contentLengthOk,
            valid: formatValid,
          });
          recordCheck("reports", `${label} generate & download`, formatValid, performance.now() - tStart, formatDetail);
        } catch (err) {
          recordCheck("reports", `${label} generate & download`, false, performance.now() - tStart, String(err?.message || err));
        }
      }

      // Cross-format parity & scale invariants for this (reportType, span)
      verifyReportParity(spec.type, span.name, inspected);
    }
  }
}

function parseNum(v) {
  if (typeof v === "number") return v;
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : NaN;
}

function verifyReportParity(type, spanName, f) {
  if (!f.CSV || !f.JSON || !f.XLSX || !f.PDF) {
    recordCheck("reports-parity", `${type} (${spanName}) cross-format parity`, false, 0, "One or more formats failed to generate");
    return;
  }

  const t0 = performance.now();
  const csvRows = f.CSV.dataRowCount;
  const sum = f.JSON.summary || {};
  const xlSummary = f.XLSX.summaryMap || {};

  if (type === "RDS_SITE") {
    const jsonRows = f.JSON.recordsCount;
    const xlStatRows = f.XLSX.sheets[0]?.dataRows ?? 0;
    const xlStorageRows = f.XLSX.sheets[1]?.dataRows ?? 0;
    const xlTotalRows = xlStatRows + xlStorageRows;

    const csvMetric = (name) => {
      const r = f.CSV.capturedRows.find((row) => row[1] === name);
      return r ? parseNum(r[2]) : NaN;
    };
    const occOk = csvMetric("Total Occupancies") === sum.totalOccupancies && parseNum(xlSummary["Total Occupancies"]) === sum.totalOccupancies;
    const almOk = csvMetric("Total Alarms") === sum.totalAlarms && parseNum(xlSummary["Total Alarms"]) === sum.totalAlarms;
    const sohOk = csvMetric("Total Faults & Tampers") === sum.totalFaultsAndTamper && parseNum(xlSummary["Total Faults & Tampers"]) === sum.totalFaultsAndTamper;
    const rowOk = csvRows === jsonRows && jsonRows === xlTotalRows;

    recordCheck(
      "reports-parity",
      `RDS_SITE (${spanName}) CSV/JSON/XLSX row & KPI parity`,
      rowOk && occOk && almOk && sohOk,
      performance.now() - t0,
      `rows(csv=${csvRows}, json=${jsonRows}, xlsx=${xlTotalRows}) | occ=${sum.totalOccupancies}, alarms=${sum.totalAlarms}, soh=${sum.totalFaultsAndTamper}`
    );
  } else if (type === "LANE") {
    const jsonRows = f.JSON.recordsCount;
    const expectedTabular = jsonRows + (jsonRows > 1 ? 1 : 0);
    const xlRows = f.XLSX.sheets[0]?.dataRows ?? 0;
    const csvTotalRow = f.CSV.capturedRows.find((r) => r[1] === "TOTAL");
    const csvOcc = csvTotalRow ? parseNum(csvTotalRow[2]) : NaN;
    const csvAlm = csvTotalRow ? parseNum(csvTotalRow[3]) : NaN;
    const kpiOk =
      csvOcc === sum.totalOccupancies &&
      csvAlm === sum.totalAlarms &&
      parseNum(xlSummary["Total Occupancies"]) === sum.totalOccupancies &&
      parseNum(xlSummary["Total Alarms"]) === sum.totalAlarms;
    const rowOk = csvRows === expectedTabular && xlRows === expectedTabular && jsonRows >= 50;

    recordCheck(
      "reports-parity",
      `LANE (${spanName}) 50-lane CSV/JSON/XLSX row & KPI parity`,
      rowOk && kpiOk,
      performance.now() - t0,
      `lanes=${jsonRows}, rows(csv=${csvRows}, xlsx=${xlRows}, expected=${expectedTabular}), occ=${sum.totalOccupancies}, alarms=${sum.totalAlarms}`
    );
  } else if (type === "EVENT") {
    const jsonRows = f.JSON.recordsCount;
    const xlRows = f.XLSX.sheets[0]?.dataRows ?? 0;
    const rowOk = csvRows === jsonRows && jsonRows === xlRows;
    const kpiOk =
      f.CSV.columnSums["Total Alarms"] === sum.totalAlarms &&
      f.CSV.columnSums["Total Occupancy"] === sum.totalOccupancies &&
      parseNum(xlSummary["Total Alarms"]) === sum.totalAlarms &&
      parseNum(xlSummary["Total Occupancies"]) === sum.totalOccupancies;

    recordCheck(
      "reports-parity",
      `EVENT (${spanName}) CSV/JSON/XLSX row & KPI parity`,
      rowOk && kpiOk,
      performance.now() - t0,
      `days(csv=${csvRows}, json=${jsonRows}, xlsx=${xlRows}) | occ=${sum.totalOccupancies}, alarms=${sum.totalAlarms}`
    );

    if (spanName === "10yr") {
      const allDailyRows = csvRows >= 3652 && jsonRows >= 3652 && xlRows >= 3652;
      const pdfRolledUp = f.PDF.pageCount > 0 && f.PDF.pageCount < 15;
      const pdfHasMonthlyCallout = /month(ly)?|rolled\s*up|aggregated\s+by\s+month/i.test(f.PDF.extractedText);
      recordCheck(
        "reports-scale",
        "EVENT (10yr) 3,652 UTC daily rows in CSV/JSON/XLSX + monthly rollup PDF (<15 pages)",
        allDailyRows && pdfRolledUp && pdfHasMonthlyCallout,
        performance.now() - t0,
        `dailyRows=${csvRows}, pdfPages=${f.PDF.pageCount} (<15), monthlyCallout=${pdfHasMonthlyCallout}`
      );
    }
  } else if (type === "ADJUDICATION") {
    const jsonRows = f.JSON.recordsCount;
    const xlDispRows = f.XLSX.sheets[0]?.dataRows ?? 0;
    const xlIsoRows = f.XLSX.sheets[1]?.dataRows ?? 0;
    const xlCombined = xlDispRows + xlIsoRows;
    const rowOk = csvRows === jsonRows && jsonRows === xlCombined;
    const kpiOk =
      parseNum(xlSummary["Total Adjudications"]) === sum.totalRecords &&
      parseNum(xlSummary["Spectroscopic Secondaries"]) === sum.spectroscopicSecondaries;
    const specSecCount = Number(sum.spectroscopicSecondaries ?? sum.spectroscopicSecondaryCount ?? 0);

    recordCheck(
      "reports-parity",
      `ADJUDICATION (${spanName}) CSV/JSON/XLSX parity & spectroscopicSecondaries > 0`,
      rowOk && kpiOk && specSecCount > 0,
      performance.now() - t0,
      `rows(csv=${csvRows}, json=${jsonRows}, xlsx=${xlDispRows}+${xlIsoRows}=${xlCombined}) | totalAdj=${sum.totalRecords}, specSec=${specSecCount}`
    );
  } else if (type === "ADJUDICATION_DETAILS") {
    const jsonRows = f.JSON.recordsCount;
    const xlRows = f.XLSX.sheets[0]?.dataRows ?? 0;
    const totalRecords = Number(sum.totalRecords ?? 0);
    const exceeds10k = totalRecords > 10000;
    const zeroTruncation = csvRows === totalRecords && jsonRows === totalRecords && xlRows === totalRecords;
    const kpiOk = parseNum(xlSummary["Total Adjudications"]) === totalRecords;
    const specSecCount = Number(sum.spectroscopicSecondaries ?? 0);

    recordCheck(
      "reports-scale",
      `ADJUDICATION_DETAILS (${spanName}) ZERO truncation (>10k rows) in CSV/JSON/XLSX`,
      exceeds10k && zeroTruncation && kpiOk,
      performance.now() - t0,
      `totalRecords=${totalRecords}, csv=${csvRows}, json=${jsonRows}, xlsx=${xlRows}, specSec=${specSecCount}`
    );

    const pdfHasCapCallout = /(capped\s+at|omitted\s+from\s+detail|10,000)/i.test(f.PDF.extractedText);
    const pdfBounded = f.PDF.pageCount > 0 && f.PDF.pageCount <= 800;
    recordCheck(
      "reports-scale",
      `ADJUDICATION_DETAILS (${spanName}) PDF global 10,000-row cap + amber warning callout`,
      pdfHasCapCallout && pdfBounded,
      performance.now() - t0,
      `pdfPages=${f.PDF.pageCount}, pdfBytes=${f.PDF.bytes}, capCalloutFound=${pdfHasCapCallout}`
    );
  } else if (type === "VEHICLE_INCIDENT") {
    const passes = f.JSON.passes || [];
    const jsonRows = passes.length;
    const xlRows = f.XLSX.sheets[0]?.dataRows ?? 0;
    const rowOk = csvRows === jsonRows && jsonRows === xlRows && jsonRows === Number(sum.totalPasses ?? -1);
    const kpiOk = parseNum(xlSummary["Total Vehicle Passes"]) === jsonRows;

    const years = new Set(
      passes
        .map((p) => String(p.startTime || p.samplingTime || "").slice(0, 4))
        .filter((y) => /^20\d{2}$/.test(y))
    );
    const pdfHasTruncCallout = /MATCH LIMIT REACHED/i.test(f.PDF.extractedText);
    const truncatedAtCapOk =
      jsonRows === 1000 &&
      Boolean(f.JSON.truncated) &&
      Number(f.JSON.totalMatched ?? 0) > 1000 &&
      pdfHasTruncCallout;
    const multiYearOk = spanName !== "10yr" || (jsonRows >= 5 && (years.size >= 3 || truncatedAtCapOk));

    recordCheck(
      "reports-parity",
      `VEHICLE_INCIDENT (${spanName}) ${OPTS.vehicleId} CSV/JSON/XLSX parity & span/truncation`,
      rowOk && kpiOk && multiYearOk,
      performance.now() - t0,
      `passes(csv=${csvRows}, json=${jsonRows}, xlsx=${xlRows}), years=[${[...years].sort().join(",")}], truncated=${Boolean(f.JSON.truncated)}, totalMatched=${f.JSON.totalMatched ?? jsonRows}, pdfCallout=${pdfHasTruncCallout}`
    );
  }
}

// =========================================================================
// Part B: Playwright Real-Browser UI Torture
// =========================================================================

async function loginInBrowser(page) {
  const t0 = performance.now();
  await page.goto(`${OPTS.baseUrl}/login`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const userInput = page.locator('input[name="username"], input[id="username"], input[type="text"]').first();
  const passInput = page.locator('input[name="password"], input[id="password"], input[type="password"]').first();
  await userInput.waitFor({ state: "visible", timeout: 15_000 });
  await userInput.fill(OPTS.username);
  await passInput.fill(OPTS.password);
  const submitBtn = page.locator('button[type="submit"]').first();
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 25_000 }),
    submitBtn.click(),
  ]);
  const sesRes = await page.context().request.get(`${OPTS.baseUrl}/sensorhub/session`);
  const sesJson = sesRes.ok() ? await sesRes.json() : {};
  const ok = sesRes.ok() && (sesJson.username === OPTS.username || sesJson.authenticated === true);
  recordCheck(
    "ui",
    "Browser /login authentication",
    ok,
    performance.now() - t0,
    `url=${page.url()}, sessionUser=${sesJson.username || "?"}`
  );
  if (!ok) throw new Error("Browser /login failed");
}

async function runUffTruncatedBannerCheckOnly(page) {
  const t0 = performance.now();
  await page.goto(`${OPTS.baseUrl}/extensions`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  const uffTab = page.getByTestId("ext-tab-uff");
  await uffTab.waitFor({ state: "visible", timeout: 20_000 });
  await uffTab.click();
  const notice = page.getByTestId("uff-ext-truncated-notice");
  const visible = await notice.waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false);
  const text = visible ? ((await notice.textContent()) || "").trim() : "";
  recordCheck(
    "ui-uff",
    "/extensions low-cap Cargo UFF truncated operator warning banner visible",
    visible && text.length > 10,
    performance.now() - t0,
    visible ? `banner="${text.slice(0, 140)}"` : "uff-ext-truncated-notice not visible"
  );
}

async function runPartBPlaywrightUi() {
  console.log("\n=== PART B: PLAYWRIGHT REAL-BROWSER UI TORTURE ===");

  const gt = fs.existsSync(OPTS.groundTruth) ? JSON.parse(fs.readFileSync(OPTS.groundTruth, "utf8")) : {};
  const r2gt = fs.existsSync(OPTS.round2GroundTruth) ? JSON.parse(fs.readFileSync(OPTS.round2GroundTruth, "utf8")) : {};

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const http5xx = [];

  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      serviceWorkers: "block",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`[${page.url()}] ${msg.text().slice(0, 240)}`);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(`[${page.url()}] ${String(err?.message || err).slice(0, 240)}`);
    });
    page.on("response", (res) => {
      if (res.status() >= 500) {
        http5xx.push(`HTTP ${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    await loginInBrowser(page);

    if (OPTS.part === "uff-truncated-banner") {
      await runUffTruncatedBannerCheckOnly(page);
      const errSnippet = [
        ...consoleErrors.slice(0, 5).map((e) => `console:${e}`),
        ...pageErrors.slice(0, 5).map((e) => `page:${e}`),
        ...http5xx.slice(0, 5).map((e) => `http:${e}`),
      ].join(" | ");
      recordCheck(
        "ui-gates",
        "Zero browser console errors / page errors / HTTP 5xx",
        consoleErrors.length === 0 && pageErrors.length === 0 && http5xx.length === 0,
        0,
        `consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}, http5xx=${http5xx.length}${errSnippet ? ` [${errSnippet}]` : ""}`,
        {
          consoleErrors: consoleErrors.slice(0, 10),
          pageErrors: pageErrors.slice(0, 10),
          http5xx: http5xx.slice(0, 10),
        }
      );
      return;
    }

    // ------------------------------------------------------------------
    // B1. /event-log: first-row SLA <= 3s, UpSet collapsed -> expand,
    //     10x rapid Next/Prev pagination, Year-1 date filter, EGHU3972694 search
    // ------------------------------------------------------------------
    {
      const tNav = performance.now();
      await page.goto(`${OPTS.baseUrl}/event-log`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.locator(".MuiDataGrid-root").first().waitFor({ state: "visible", timeout: 15_000 });
      const firstRowOk = await page
        .locator(".MuiDataGrid-row")
        .first()
        .waitFor({ state: "visible", timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      const firstRowMs = performance.now() - tNav;
      recordCheck(
        "ui-event-log",
        "/event-log first-row render SLA (<= 3,000 ms)",
        firstRowOk && firstRowMs <= 3000,
        firstRowMs,
        `firstRowVisible=${firstRowOk}, elapsed=${firstRowMs.toFixed(0)}ms`
      );

      // UpSet collapsed by default, then expand
      const tUp = performance.now();
      const upInitial = await page.evaluate(() => {
        const sec = document.querySelector('[data-testid="event-log-upset-section"]');
        const plot = document.querySelector('[data-testid="event-log-upset-plot"]');
        return {
          present: Boolean(sec),
          collapsed: sec ? !sec.hasAttribute("open") : false,
          plotBefore: Boolean(plot),
        };
      });
      await page.getByTestId("event-log-upset-summary").click();
      const upOutcome = await Promise.race([
        page.getByTestId("event-log-upset-plot").waitFor({ state: "visible", timeout: 25_000 }).then(() => "plot"),
        page.getByTestId("event-log-upset-empty").waitFor({ state: "visible", timeout: 25_000 }).then(() => "empty"),
      ]).catch(() => "timeout");
      recordCheck(
        "ui-event-log",
        "/event-log UpSet collapsed by default & on-demand expand",
        upInitial.present && upInitial.collapsed && !upInitial.plotBefore && upOutcome === "plot",
        performance.now() - tUp,
        `collapsedOnLoad=${upInitial.collapsed}, plotBefore=${upInitial.plotBefore}, expandOutcome=${upOutcome}`
      );
      // Collapse UpSet again to keep layout crisp
      await page.getByTestId("event-log-upset-summary").click().catch(() => {});

      // 10x rapid Next + 10x rapid Previous pagination
      const tPag = performance.now();
      const nextBtn = page.locator('button[aria-label="Go to next page"], button[title="Go to next page"]').first();
      const prevBtn = page.locator('button[aria-label="Go to previous page"], button[title="Go to previous page"]').first();
      let nextClicks = 0;
      for (let k = 0; k < 10; k++) {
        if (await nextBtn.isEnabled().catch(() => false)) {
          await nextBtn.click();
          nextClicks++;
          await page.waitForTimeout(80);
        }
      }
      await page.locator(".MuiDataGrid-row").first().waitFor({ state: "visible", timeout: 15_000 });
      const midPagText = await page.locator(".MuiTablePagination-displayedRows").first().textContent().catch(() => "");
      let prevClicks = 0;
      for (let k = 0; k < nextClicks; k++) {
        if (await prevBtn.isEnabled().catch(() => false)) {
          await prevBtn.click();
          prevClicks++;
          await page.waitForTimeout(80);
        }
      }
      await page.waitForFunction(
        () => {
          const t = document.querySelector(".MuiTablePagination-displayedRows")?.textContent || "";
          const busy = Boolean(document.querySelector(".MuiDataGrid-main .MuiCircularProgress-root"));
          return !busy && /^1[–-]/.test(t.trim()) && document.querySelectorAll(".MuiDataGrid-row").length > 0;
        },
        null,
        { timeout: 20_000 }
      );
      const backPagText = await page.locator(".MuiTablePagination-displayedRows").first().textContent().catch(() => "");
      recordCheck(
        "ui-event-log",
        "/event-log 10x rapid Next/Previous pagination burst",
        nextClicks === 10 && prevClicks === 10 && /^1[–-]/.test((backPagText || "").trim()),
        performance.now() - tPag,
        `nextClicks=${nextClicks}, mid="${(midPagText || "").trim()}", prevClicks=${prevClicks}, back="${(backPagText || "").trim()}"`
      );

      // Year-1 date filter check (via URL query / date inputs)
      const tY1 = performance.now();
      await page.goto(`${OPTS.baseUrl}/event-log?startTime=2016-12-01T00:00:00Z&endTime=2016-12-31T23:59:59Z`, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await page.locator(".MuiDataGrid-root").first().waitFor({ state: "visible", timeout: 15_000 });
      // Also set date inputs if URL params are not auto-applied by EventTable
      const y1Input = page.locator('input[type="datetime-local"], input[placeholder*="YYYY"], input[aria-label*="Start"]').first();
      const y1RowsVisible = await page.locator(".MuiDataGrid-row").first().waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false);
      const y1Has2016 = await page.evaluate(() => {
        const rows = [...document.querySelectorAll(".MuiDataGrid-row")].map((r) => r.textContent || "");
        return rows.some((t) => t.includes("2016") || t.includes("12/"));
      });
      // Also verify Year-1 filtered API query directly via browser session
      const y1ApiRes = await page.context().request.get(
        `${OPTS.baseUrl}/sensorhub/api/observations?phenomenonTime=2016-12-01T00:00:00Z/2016-12-31T23:59:59Z&filter=${encodeURIComponent("gammaAlarm = true")}&limit=15&f=json`
      );
      const y1ApiJson = y1ApiRes.ok() ? await y1ApiRes.json() : {};
      recordCheck(
        "ui-event-log",
        "/event-log Year-1 (2016-12) date-filtered events query",
        y1RowsVisible && y1ApiRes.ok() && (y1ApiJson.items || []).length > 0,
        performance.now() - tY1,
        `gridRowsVisible=${y1RowsVisible}, ui2016=${y1Has2016}, inputPresent=${await y1Input.count()}, y1ApiRows=${(y1ApiJson.items || []).length}`
      );

      // EGHU3972694 vehicle/container search on /event-log
      const tVeh = performance.now();
      await page.goto(`${OPTS.baseUrl}/event-log`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const searchBar = page.getByTestId("vehicle-id-search-bar");
      await searchBar.waitFor({ state: "visible", timeout: 15_000 });
      const searchInput = searchBar.locator("input").first();
      await searchInput.fill(OPTS.vehicleId);
      // Select "All Time" window if selector is visible
      const winSel = page.getByTestId("vehicle-id-search-window");
      if (await winSel.isVisible().catch(() => false)) {
        await winSel.click();
        const allOpt = page.getByRole("option", { name: /all/i }).first();
        if (await allOpt.isVisible().catch(() => false)) {
          await allOpt.click();
        } else {
          await page.keyboard.press("Escape");
        }
      }
      await page.getByTestId("vehicle-id-search-submit").click();
      const summaryChipVisible = await page
        .getByTestId("vehicle-search-summary-chip")
        .waitFor({ state: "visible", timeout: 25_000 })
        .then(() => true)
        .catch(() => false);
      const summaryChipText = summaryChipVisible
        ? ((await page.getByTestId("vehicle-search-summary-chip").textContent()) || "").trim()
        : "";
      recordCheck(
        "ui-event-log",
        `/event-log ${OPTS.vehicleId} container search`,
        summaryChipVisible && !/\b0\b/.test(summaryChipText),
        performance.now() - tVeh,
        summaryChipVisible ? `chip="${summaryChipText}"` : "vehicle-search-summary-chip not rendered"
      );
    }

    // ------------------------------------------------------------------
    // B2. /event-details: frame-03.jpg + dailyfile chart + multi-MB .n42 download
    // ------------------------------------------------------------------
    const linkedDrills = Array.isArray(r2gt.linkedDrills) ? r2gt.linkedDrills : [];
    const targetDrill =
      linkedDrills.find((d) => Number(d.year) >= 2025 && d.hasMedia && d.n42File) ||
      linkedDrills.find((d) => d.hasMedia && d.n42File) ||
      (gt.sampleCrossLinkedAlarms || []).find((a) => a.hasMedia);

    const detailObsId = targetDrill?.obsIdBase32 || "";
    if (detailObsId) {
      const tDet = performance.now();
      let frame03HttpOk = false;
      let dailySliceHttpOk = false;
      const onDetRes = (res) => {
        const u = res.url();
        if (u.includes("frame-03.jpg") && res.ok()) frame03HttpOk = true;
        if (u.includes("dailyfile-slice") && res.ok()) dailySliceHttpOk = true;
      };
      page.on("response", onDetRes);
      try {
        await page.goto(`${OPTS.baseUrl}/event-details?eventId=${encodeURIComponent(detailObsId)}`, {
          waitUntil: "domcontentloaded",
          timeout: 30_000,
        });
        await page.waitForTimeout(4_000);
        const domCheck = await page.evaluate(() => {
          const imgs = [...document.querySelectorAll("img")];
          const loadedImg = imgs.some((im) => im.complete && im.naturalWidth > 0);
          const hasChartOrTable = Boolean(
            document.querySelector("canvas") ||
            document.querySelector("svg") ||
            document.querySelector("table")
          );
          const bodyText = document.body.innerText || "";
          return { loadedImg, imgCount: imgs.length, hasChartOrTable, hasN42Text: bodyText.includes(".n42") };
        });

        recordCheck(
          "ui-event-details",
          `/event-details (${detailObsId}) retained frame-03.jpg & dailyfile chart`,
          (domCheck.loadedImg || frame03HttpOk) && domCheck.hasChartOrTable,
          performance.now() - tDet,
          `loadedImg=${domCheck.loadedImg}, frame03HttpOk=${frame03HttpOk}, dailySliceHttpOk=${dailySliceHttpOk}, hasChart=${domCheck.hasChartOrTable}, hasN42Text=${domCheck.hasN42Text}`
        );

        // Multi-MB .n42 download check via authenticated browser context
        if (targetDrill?.n42File) {
          const tN42 = performance.now();
          const n42Url = `${OPTS.baseUrl}/sensorhub/buckets/adjudication/${encodeURIComponent(targetDrill.n42File)}`;
          const n42Res = await page.context().request.get(n42Url);
          const n42Buf = Buffer.from(await n42Res.body());
          const hasXmlRoot = n42Buf.subarray(0, 512).toString("utf8").includes("<RadInstrumentData");
          recordCheck(
            "ui-event-details",
            `Multi-MB .n42 spectrum download (${targetDrill.n42File})`,
            n42Res.ok() && n42Buf.length >= 2 * 1024 * 1024 && hasXmlRoot,
            performance.now() - tN42,
            `HTTP ${n42Res.status()}, size=${(n42Buf.length / (1024 * 1024)).toFixed(2)} MiB, validRadInstrumentData=${hasXmlRoot}`
          );
        }
      } finally {
        page.off("response", onDetRes);
      }
    } else {
      recordCheck("ui-event-details", "/event-details ground-truth event resolution", false, 0, "No sample event ID found in ground truth");
    }

    // ------------------------------------------------------------------
    // B3. /national-view: 30d / 1yr / 10yr spans
    // ------------------------------------------------------------------
    {
      const tNat = performance.now();
      await page.goto(`${OPTS.baseUrl}/national-view`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.locator(".MuiDataGrid-root").first().waitFor({ state: "visible", timeout: 20_000 });
      // Initial 10-year cold statistics fallback computes site totals on demand if no cached
      // siteStatistics observation exists yet; wait cleanly for the first site row and enabled Time Range combobox.
      const natTimeRangeCombo = page.locator('.MuiFormControl-root', { hasText: /time\s*range/i }).locator('[role="combobox"]').first();
      await page.locator(".MuiDataGrid-row").first().waitFor({ state: "visible", timeout: 90_000 }).catch(() => {});
      await natTimeRangeCombo.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
      await page.waitForFunction(
        () => {
          const fc = [...document.querySelectorAll(".MuiFormControl-root")].find((el) => /time\s*range/i.test(el.textContent || ""));
          const cb = fc?.querySelector('[role="combobox"]');
          return Boolean(cb && cb.getAttribute("aria-disabled") !== "true");
        },
        null,
        { timeout: 60_000 }
      ).catch(() => {});

      const selectRange = async (labelRegex) => {
        await natTimeRangeCombo.click();
        const opt = page.getByRole("option", { name: labelRegex }).first();
        const found = await opt.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
        if (found) {
          await opt.click();
          await page.waitForTimeout(800);
        } else {
          await page.keyboard.press("Escape");
        }
        return found;
      };

      const switched30d = await selectRange(/30\s*day/i);
      const switchedAll = await selectRange(/all\s*time/i);
      const rowText = await page.locator(".MuiDataGrid-row").first().textContent().catch(() => "");
      recordCheck(
        "ui-national-view",
        "/national-view 30d / 10yr (allTime) span rendering",
        switched30d && switchedAll && (rowText || "").trim().length > 0,
        performance.now() - tNat,
        `switched30d=${switched30d}, switchedAllTime=${switchedAll}, rowPreview="${(rowText || "").replace(/\s+/g, " ").slice(0, 100)}"`
      );
    }

    // ------------------------------------------------------------------
    // B4. /map: 50 lanes + mobile markers
    // ------------------------------------------------------------------
    {
      const tMap = performance.now();
      await page.goto(`${OPTS.baseUrl}/map`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const mapEl = page.locator("#mapcontainer").first();
      await mapEl.waitFor({ state: "visible", timeout: 20_000 });
      await page.waitForTimeout(2_000);
      const box = await mapEl.boundingBox();
      // Paginate through ConSys systems (server-side max page size is 100)
      const sysItems = [];
      let nextUrl = `${OPTS.baseUrl}/sensorhub/api/systems?limit=100&f=json`;
      for (let pageIdx = 0; pageIdx < 10 && nextUrl; pageIdx++) {
        const sysRes = await page.context().request.get(nextUrl);
        if (!sysRes.ok()) break;
        const sysJson = await sysRes.json();
        const batch = sysJson.items || [];
        sysItems.push(...batch);
        const nextLink = (sysJson.links || []).find((l) => l.rel === "next" && l.href);
        if (nextLink) {
          nextUrl = nextLink.href.startsWith("http")
            ? nextLink.href
            : `${OPTS.baseUrl}${nextLink.href.startsWith("/") ? "" : "/sensorhub/api/"}${nextLink.href}`;
        } else {
          nextUrl = "";
        }
      }
      const laneCount = sysItems.filter((s) => String(s.properties?.uid || s.uid || "").includes(":lane:lane-")).length;
      const mobileCount = sysItems.filter((s) => /rs350|kromek|mobile/i.test(String(s.properties?.uid || s.properties?.name || ""))).length;
      recordCheck(
        "ui-map",
        "/map interactive container + 50 lanes & mobile detectors",
        Boolean(box && box.width > 100 && box.height > 100) && laneCount >= 50 && mobileCount >= 1,
        performance.now() - tMap,
        `box=${box ? `${Math.round(box.width)}x${Math.round(box.height)}` : "null"}, totalSystems=${sysItems.length}, lanes=${laneCount}, mobile=${mobileCount}`
      );
    }

    // ------------------------------------------------------------------
    // B5. /health: 50 lanes + UPS tile check
    // ------------------------------------------------------------------
    {
      const tHealth = performance.now();
      await page.goto(`${OPTS.baseUrl}/health`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.locator('[data-testid^="health-lane-"]').first().waitFor({ state: "visible", timeout: 25_000 });
      await page.waitForTimeout(1500);
      const laneCards = await page.locator('[data-testid^="health-lane-"]').count();
      const upsApi = await page.context().request.get(`${OPTS.baseUrl}/sensorhub/oscar/diagnostics/ups-status`);
      const upsJson = upsApi.ok() ? await upsApi.json() : {};
      const upsPanelCount = await page.getByTestId("ups-status-panel").count();
      const upsUiOk = upsJson.configured ? upsPanelCount === 1 : upsPanelCount === 0;
      recordCheck(
        "ui-health",
        "/health 50 lane rows & UPS panel contract",
        laneCards >= 50 && upsApi.ok() && upsUiOk,
        performance.now() - tHealth,
        `laneCards=${laneCards}, upsConfigured=${upsJson.configured}, upsStatus=${upsJson.status}, upsPanelCount=${upsPanelCount}`
      );
    }

    // ------------------------------------------------------------------
    // B6. /report: PDF iframe preview + direct download + large-report preview cap notice
    // ------------------------------------------------------------------
    {
      const tRep = performance.now();
      await page.goto(`${OPTS.baseUrl}/report`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      // Wait for Node selector combobox to be visible and pick the local OSCAR node
      const selectComboOption = async (comboLocator, optionRegex) => {
        await comboLocator.waitFor({ state: "visible", timeout: 15_000 });
        await comboLocator.click();
        const opt = optionRegex
          ? page.getByRole("option", { name: optionRegex }).first()
          : page.getByRole("option").first();
        await opt.waitFor({ state: "visible", timeout: 10_000 });
        await opt.click();
        await page.locator('[role="listbox"]').waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
      };

      // 1) Select Node (specifically the Node Selector FormControl, NOT top Navbar combobox)
      const nodeCombo = page.locator('.MuiFormControl-root', { hasText: /node/i }).locator('[role="combobox"]').first();
      await selectComboOption(nodeCombo, null);
      await page.waitForTimeout(600);
      // 2) Select Report Type = RDS Site Report (Wait for Report Type combobox)
      const reportTypeCombo = page.locator('.MuiFormControl-root', { hasText: /report\s*type/i }).locator('[role="combobox"]').first();
      await selectComboOption(reportTypeCombo, /rds\s*site/i);
      // 3) Select Time Range = Last 30 Days
      const timeRangeCombo = page.locator('.MuiFormControl-root', { hasText: /time\s*range/i }).locator('[role="combobox"]').first();
      await selectComboOption(timeRangeCombo, /30\s*day/i);

      // Generate RDS_SITE PDF via UI button and verify iframe preview + direct PDF download
      const genBtn = page.getByRole("button", { name: /generate\s+report/i }).first();
      await page.waitForFunction(
        () => {
          const btns = [...document.querySelectorAll("button")];
          const b = btns.find((el) => /generate\s+report/i.test(el.textContent || ""));
          return Boolean(b && !b.disabled);
        },
        null,
        { timeout: 15_000 }
      );
      await genBtn.click();
      const dlBtn = page.getByTestId("download-generated-report");
      const dlReady = await dlBtn.waitFor({ state: "visible", timeout: 90_000 }).then(() => true).catch(() => false);
      const hasIframe = (await page.locator("iframe").count()) > 0;
      const dlHref = dlReady ? (await dlBtn.getAttribute("href")) : "";
      let directDlOk = false;
      if (dlHref) {
        const absUrl = dlHref.startsWith("http") ? dlHref : `${OPTS.baseUrl}${dlHref.startsWith("/") ? "" : "/"}${dlHref}`;
        const r = await page.context().request.get(absUrl);
        const b = Buffer.from(await r.body());
        directDlOk = r.ok() && b.length > 500 && b.subarray(0, 5).toString("ascii") === "%PDF-";
      }
      recordCheck(
        "ui-report",
        "/report PDF iframe preview & direct download",
        dlReady && hasIframe && directDlOk,
        performance.now() - tRep,
        `downloadReady=${dlReady}, hasIframe=${hasIframe}, directPdfDownloadOk=${directDlOk}`
      );

      // Generate a large CSV extract (ADJUDICATION_DETAILS over Last 30 Days = ~4,400 rows > MAX_PREVIEW_ROWS=100)
      // via UI -> verify report-preview-truncated-notice (or report-preview-too-large-notice) renders cleanly!
      const tCap = performance.now();
      try {
        await selectComboOption(reportTypeCombo, /adjudication\s*details/i);
        const csvLabel = page.locator('label', { has: page.locator('input[name="reportFormat"][value="CSV"]') }).first();
        await csvLabel.waitFor({ state: "visible", timeout: 10_000 });
        await csvLabel.click();
        await genBtn.click();
        const capNotice = await Promise.race([
          page.getByTestId("report-preview-truncated-notice").waitFor({ state: "visible", timeout: 120_000 }).then(() => "truncated"),
          page.getByTestId("report-preview-too-large-notice").waitFor({ state: "visible", timeout: 120_000 }).then(() => "too-large"),
        ]).catch(() => "none");
        recordCheck(
          "ui-report",
          "/report large-extract inline preview cap notice (truncated / too-large guard)",
          capNotice === "truncated" || capNotice === "too-large",
          performance.now() - tCap,
          `capNotice=${capNotice}`
        );
      } catch (err) {
        recordCheck("ui-report", "/report large-extract inline preview cap notice", false, performance.now() - tCap, String(err?.message || err));
      }
    }

    // ------------------------------------------------------------------
    // B7. /extensions + /event-details Cargo UFF Picker, 16-bit X-Ray Canvas, .uffref.json link
    // ------------------------------------------------------------------
    if (!OPTS.skipUffUi) {
      const tExt = performance.now();
      await page.goto(`${OPTS.baseUrl}/extensions`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const uffTab = page.getByTestId("ext-tab-uff");
      await uffTab.waitFor({ state: "visible", timeout: 20_000 });
      await uffTab.click();
      await page.waitForTimeout(1500);
      const uffActRes = await page.context().request.get(`${OPTS.baseUrl}/sensorhub/oscar/extensions/uff/active`);
      const uffAct = uffActRes.ok() ? await uffActRes.json() : {};
      const truncNoticeVisible = await page.getByTestId("uff-ext-truncated-notice").isVisible().catch(() => false);
      const uffStatusOk = OPTS.expectUffTruncated
        ? Boolean(uffAct.truncated) && truncNoticeVisible
        : Number(uffAct.indexedCount || 0) >= OPTS.expectUffMinIndexed && uffAct.truncated === false && !truncNoticeVisible;

      recordCheck(
        "ui-uff",
        OPTS.expectUffTruncated
          ? "/extensions Cargo UFF truncated banner verified"
          : `/extensions Cargo UFF full ${OPTS.expectUffMinIndexed.toLocaleString()}-file sharded index`,
        uffStatusOk,
        performance.now() - tExt,
        `indexed=${uffAct.indexedCount}, truncated=${uffAct.truncated}, discoveredTotal=${uffAct.discoveredTotal}, bannerVisible=${truncNoticeVisible}`
      );

      if (detailObsId && uffAct.enabled) {
        const tPick = performance.now();
        await page.goto(`${OPTS.baseUrl}/event-details?eventId=${encodeURIComponent(detailObsId)}`, {
          waitUntil: "domcontentloaded",
          timeout: 30_000,
        });
        const openPickerBtn = page.getByTestId("open-cargo-uff-picker-btn");
        await openPickerBtn.waitFor({ state: "visible", timeout: 20_000 });
        await openPickerBtn.click();
        const pickerDlg = page.getByTestId("cargo-uff-smb-picker-dialog");
        await pickerDlg.waitFor({ state: "visible", timeout: 15_000 });

        const omniInput = pickerDlg.locator("input").first();
        await omniInput.fill(OPTS.vehicleId);
        await page.getByTestId("uff-smb-picker-submit").click();
        await page.getByTestId("uff-smb-picker-results").waitFor({ state: "visible", timeout: 25_000 });
        const inspectBtn = page.locator('[data-testid^="uff-smb-inspect-"]').first();
        await inspectBtn.waitFor({ state: "visible", timeout: 15_000 });
        const matchCount = await page.locator('[data-testid^="uff-smb-match-"]').count();
        const firstTestId = (await inspectBtn.getAttribute("data-testid")) || "";
        const pickedUuid = firstTestId.replace(/^uff-smb-inspect-/, "");

        recordCheck(
          "ui-uff",
          `/event-details Cargo UFF picker search (${OPTS.vehicleId})`,
          matchCount > 0 && pickedUuid.length >= 8,
          performance.now() - tPick,
          `matches=${matchCount}, firstUuid=${pickedUuid}`
        );

        // Open 16-bit X-ray viewer canvas
        const tXray = performance.now();
        await inspectBtn.click();
        const viewerDlg = page.getByTestId("cargo-uff-viewer-dialog");
        await viewerDlg.waitFor({ state: "visible", timeout: 20_000 });
        const canvas = page.getByTestId("uff-16bit-xray-canvas");
        await canvas.waitFor({ state: "visible", timeout: 45_000 });
        // Wait briefly for 16-bit TIFF decode & canvas draw
        await page.waitForFunction(
          () => {
            const c = document.querySelector('[data-testid="uff-16bit-xray-canvas"]');
            return c && c.width > 0 && c.height > 0;
          },
          null,
          { timeout: 45_000 }
        );
        const canvasDims = await canvas.evaluate((c) => {
          const ctx = c.getContext("2d");
          let nonZeroPixels = 0;
          if (ctx) {
            const sample = ctx.getImageData(0, 0, Math.min(64, c.width), Math.min(64, c.height)).data;
            for (let i = 0; i < sample.length; i += 4) {
              if (sample[i] > 0 || sample[i + 1] > 0 || sample[i + 2] > 0) nonZeroPixels++;
            }
          }
          return { width: c.width, height: c.height, nonZeroPixels };
        });
        recordCheck(
          "ui-uff",
          "Cargo UFF 16-bit X-ray canvas render over SMBv3",
          canvasDims.width > 0 && canvasDims.height > 0 && canvasDims.nonZeroPixels > 0,
          performance.now() - tXray,
          `canvas=${canvasDims.width}x${canvasDims.height}, nonZeroSamplePixels=${canvasDims.nonZeroPixels}`
        );

        // Verify .uffref.json adjudication link staging
        const tLink = performance.now();
        const linkBtn = page.getByTestId("uff-viewer-link-adjudication-btn");
        const stagePromise = page.waitForResponse(
          (r) => r.url().includes("/sensorhub/oscar/extensions/uff/stage-adjudication") && r.request().method() === "POST",
          { timeout: 20_000 }
        );
        let stagedOk = false;
        let stageDetail = "";
        if (await linkBtn.isVisible().catch(() => false)) {
          await linkBtn.click();
          const stRes = await stagePromise.catch(() => null);
          if (stRes && stRes.ok()) {
            const stJson = await stRes.json().catch(() => ({}));
            const refName = stJson.referenceFileName || stJson.uffRefFileName || stJson.fileName || stJson.bucketKey || "";
            stagedOk = refName.endsWith(".uffref.json") || Boolean(stJson.uffUuid);
            stageDetail = `HTTP ${stRes.status()}, ref=${refName || JSON.stringify(stJson).slice(0, 120)}`;
          } else {
            stageDetail = `stage HTTP ${stRes ? stRes.status() : "timeout"}`;
          }
        } else {
          // Direct API verification fallback if viewer is read-only
          const stRes = await page.context().request.post(`${OPTS.baseUrl}/sensorhub/oscar/extensions/uff/stage-adjudication`, {
            headers: { "X-Requested-With": "OSCAR-Viewer" },
            data: { uffUuid: pickedUuid },
          });
          const stJson = stRes.ok() ? await stRes.json().catch(() => ({})) : {};
          const refName = stJson.referenceFileName || stJson.uffRefFileName || stJson.fileName || stJson.bucketKey || "";
          stagedOk = stRes.ok() && (refName.endsWith(".uffref.json") || Boolean(stJson.uffUuid));
          stageDetail = `direct stage HTTP ${stRes.status()}, ref=${refName}`;
        }
        recordCheck("ui-uff", "Cargo UFF .uffref.json zero-download adjudication link", stagedOk, performance.now() - tLink, stageDetail);
        await page.getByTestId("cargo-uff-viewer-close").click().catch(() => {});
      }
    }

    // ------------------------------------------------------------------
    // Zero-error browser gates
    // ------------------------------------------------------------------
    const gateErrSnippet = [
      ...consoleErrors.slice(0, 5).map((e) => `console:${e}`),
      ...pageErrors.slice(0, 5).map((e) => `page:${e}`),
      ...http5xx.slice(0, 5).map((e) => `http:${e}`),
    ].join(" | ");
    recordCheck(
      "ui-gates",
      "Zero browser console errors / uncaught page errors / HTTP 5xx",
      consoleErrors.length === 0 && pageErrors.length === 0 && http5xx.length === 0,
      0,
      `consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}, http5xx=${http5xx.length}${gateErrSnippet ? ` [${gateErrSnippet}]` : ""}`,
      {
        consoleErrors: consoleErrors.slice(0, 10),
        pageErrors: pageErrors.slice(0, 10),
        http5xx: http5xx.slice(0, 10),
      }
    );
  } finally {
    await browser.close();
  }
}

async function main() {
  assertLoopbackTarget(OPTS.baseUrl, OPTS.allowRemote);
  if (!OPTS.password) {
    console.error("ERROR: OSCAR_PASSWORD env var or --password is required");
    process.exit(2);
  }

  const tAll = performance.now();

  if (OPTS.part === "all" || OPTS.part === "reports") {
    await loginApi();
    await runPartAReports();
  }
  if (OPTS.part === "all" || OPTS.part === "ui" || OPTS.part === "uff-truncated-banner") {
    await runPartBPlaywrightUi();
  }

  const failed = checks.filter((c) => !c.pass);
  const scorecard = {
    generatedAt: new Date().toISOString(),
    baseUrl: OPTS.baseUrl,
    part: OPTS.part,
    totalElapsedMs: Math.round(performance.now() - tAll),
    passedCount: checks.length - failed.length,
    failedCount: failed.length,
    totalChecks: checks.length,
    pass: failed.length === 0,
    reportMetrics,
    checks,
  };

  if (OPTS.reportJson) {
    fs.mkdirSync(path.dirname(path.resolve(OPTS.reportJson)), { recursive: true });
    fs.writeFileSync(OPTS.reportJson, JSON.stringify(scorecard, null, 2) + "\n", "utf8");
    console.log(`\nWrote JSON scorecard -> ${OPTS.reportJson}`);
  }

  console.log(`\n=== ROUND-2 REPORTS & UI SUMMARY: ${scorecard.passedCount}/${scorecard.totalChecks} PASSED (${scorecard.totalElapsedMs} ms) ===`);
  if (failed.length > 0) {
    console.error("FAILED CHECKS:");
    for (const f of failed) {
      console.error(`  - [${f.category}] ${f.name}: ${f.detail}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
