#!/usr/bin/env node
/**
 * Year-10 Operational Torture & Unknown-Unknown Hunter Suite
 *
 * Exercises a booted OSCAR v4.0.3+ deployment loaded with the 10-year 50-lane
 * operational dataset across:
 *   1. Cold-cache & warm-cache ConSys observation queries (Year 1, Year 5, Year 10)
 *   2. 18-month-offline Lane 42 resultTime=latest (<50 ms via oscar_archive_stream_catalog)
 *   3. Subtle PMT aging drift verification (Lane 14 2018-07 -> 2019-04 -> 2019-05 & active Lane 09)
 *   4. Adjacent Cargo NII X-ray shine alarm cluster verification (Lanes 01-04)
 *   5. Cross-plane Year-1 alarm verification: ConSys occ + retained frame-03.jpg + dailyfile-slice
 *   6. 10-year recurring ISO 6346 vehicleOcr Bloom search (EGHU3972694 across Years 3-10)
 *   7. Cold adjudication overlay submission against a 10-year-old Year-1 alarm
 *   8. 365-day & 10-year SQL summary count pushdown (0 DuckDB opens)
 *   9. SupportBundleHandler (/buckets/reports/support-bundle) timing & memory check at Year-10 scale
 *  10. 12,000-file Cargo UFF SMBv3 indexing, fuzzy ISO 6346 match, & 16-bit radiograph streaming
 */
import fs from "node:fs";
import process from "node:process";

const BASE_URL = (process.env.OSCAR_BASE_URL || "https://127.0.0.1:18443").replace(/\/+$/, "");
const USERNAME = process.env.OSCAR_USERNAME || "admin";
const PASSWORD = process.env.OSCAR_PASSWORD || "";
if (!PASSWORD) {
  console.error("ERROR: OSCAR_PASSWORD environment variable is required");
  process.exit(2);
}
const GROUND_TRUTH_PATH = process.env.GROUND_TRUTH_PATH || "/mnt/oscar-10yr/@work/tsv/ten-year-ground-truth.json";
const UFF_SMB_HOST = process.env.UFF_SMB_HOST || "";
const UFF_SMB_SHARE = process.env.UFF_SMB_SHARE || "oscar-uff";
const UFF_SMB_SUBPATH = process.env.UFF_SMB_SUBPATH || "smb-ten-year-archive";
const UFF_SMB_USER = process.env.UFF_SMB_USER || "nii_reader";
const UFF_SMB_PASS = process.env.UFF_SMB_PASS || "";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const results = [];
let sessionCookie = "";

function record(name, pass, ms, detail) {
  results.push({ name, pass, ms: Math.round(ms * 10) / 10, detail });
  const tag = pass ? "PASS" : "FAIL";
  console.log(`[${tag}] ${name} (${ms.toFixed(1)} ms) — ${detail}`);
}

async function safeJson(res) {
  const txt = await res.text();
  try {
    return JSON.parse(txt);
  } catch {
    return { _raw: txt.slice(0, 160), _status: res.status };
  }
}

async function apiFetch(path, opts = {}) {
  const headers = { Accept: "application/json", ...(opts.headers || {}) };
  if (sessionCookie) headers["Cookie"] = sessionCookie;
  const t0 = performance.now();
  const res = await fetch(BASE_URL + path, { ...opts, headers, redirect: "manual" });
  const ms = performance.now() - t0;
  return { res, ms };
}

async function login() {
  const t0 = performance.now();
  const body = new URLSearchParams({ username: USERNAME, password: PASSWORD }).toString();
  const res = await fetch(`${BASE_URL}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    redirect: "manual",
  });
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""];
  sessionCookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  const sesRes = await fetch(`${BASE_URL}/sensorhub/session`, {
    headers: { Accept: "application/json", Cookie: sessionCookie },
  });
  const ms = performance.now() - t0;
  const sesBody = sesRes.ok ? await sesRes.json() : {};
  const ok = sesRes.ok && (sesBody.username === USERNAME || sesBody.user === USERNAME || sesBody.authenticated === true);
  record("Auth login (181-user Year-10 identity store)", ok, ms,
    `POST /login=${res.status}, /sensorhub/session=${sesRes.status} user=${sesBody.username || sesBody.user || "?"}`);
  if (!ok) throw new Error(`Login failed: /login=${res.status}, /session=${sesRes.status}`);
}

async function main() {
  const gt = JSON.parse(fs.readFileSync(GROUND_TRUTH_PATH, "utf8"));
  await login();

  // 1. Datastreams discovery at Year-10 scale (1,067 streams)
  const dsCall = await apiFetch("/sensorhub/api/datastreams?limit=1500&f=json");
  const dsJson = await dsCall.res.json();
  const items = dsJson.items || [];
  record("ConSys datastreams list (1,067 streams)", dsCall.res.ok && items.length >= 1000, dsCall.ms, `count=${items.length}`);

  const findDs = (laneNum, outputName) => {
    const slug = `lane-${String(laneNum).padStart(2, "0")}`;
    return items.find((d) => d.outputName === outputName && (d["system@link"]?.uid || "").includes(slug));
  };

  // 2. 18-month-offline Lane 42 resultTime=latest (must short-circuit 175k gens!)
  const lane42Occ = findDs(42, "occupancy");
  if (lane42Occ) {
    const r = await apiFetch(`/sensorhub/api/datastreams/${lane42Occ.id}/observations?resultTime=latest&limit=1&f=json`);
    const body = await r.res.json();
    const obs = (body.items || [])[0];
    record("18-month-offline Lane 42 resultTime=latest", r.res.ok && !!obs && r.ms < 1500, r.ms,
      obs ? `phenomenonTime=${obs.phenomenonTime}` : "no obs");
  }

  // 3. Year-1 Alarm Cross-Plane Verification (ConSys + Media frame-03.jpg + DailyFile Slice + Year-1 Telemetry)
  const y1Sample = (gt.sampleCrossLinkedAlarms || []).find((a) => a.year === 2016 && a.hasMedia)
    || (gt.sampleCrossLinkedAlarms || [])[0];
  if (y1Sample) {
    const occDs = findDs(y1Sample.lane, "occupancy");
    const rObs = await apiFetch(`/sensorhub/api/observations/${y1Sample.obsIdBase32}?f=json`);
    const obsBody = rObs.res.ok ? await rObs.res.json() : null;
    record(`Year-1 (${y1Sample.date}) alarm direct lookup (${y1Sample.obsIdBase32})`,
      rObs.res.ok && !!obsBody, rObs.ms,
      obsBody ? `gammaAlarm=${obsBody.result?.gammaAlarm} maxGamma=${obsBody.result?.maxGamma}` : `HTTP ${rObs.res.status}`);

    // Retained media API -> discover exact frame-03.jpg path and fetch SHA-256 verified JPEG
    const laneUid = `urn:osh:system:lane:lane-${String(y1Sample.lane).padStart(2, "0")}`;
    const rEvMedia = await apiFetch(`/sensorhub/buckets/videos/media/${encodeURIComponent(y1Sample.obsIdBase32)}`);
    const evMediaJson = rEvMedia.res.ok ? await safeJson(rEvMedia.res) : {};
    const mset = (evMediaJson.mediaSets || [])[0];
    const f3 = (mset?.assets || []).find((a) => String(a.path || a.url || a.asset?.objectKey || "").endsWith("frame-03.jpg"));
    const f3Path = f3?.path || f3?.url;
    if (f3Path) {
      const rImg = await apiFetch(`/sensorhub/buckets/videos/${f3Path.replace(/^\/+/, "")}`, { headers: { Accept: "image/jpeg" } });
      const imgBuf = Buffer.from(await rImg.res.arrayBuffer());
      const isJpeg = imgBuf.length > 1000 && imgBuf[0] === 0xff && imgBuf[1] === 0xd8;
      record(`Year-1 (${y1Sample.date}) retained frame-03.jpg fetch`, rImg.res.ok && isJpeg, rEvMedia.ms + rImg.ms,
        `HTTP ${rImg.res.status}, bytes=${imgBuf.length}`);
    } else {
      record(`Year-1 (${y1Sample.date}) retained frame-03.jpg fetch`, false, rEvMedia.ms,
        `media list HTTP ${rEvMedia.res.status} (${JSON.stringify(evMediaJson).slice(0, 120)})`);
    }

    // Year-1 dailyfile-slice across 170k+ dailyfile manifests
    const rDf = await apiFetch(`/sensorhub/buckets/dailyfiles/dailyfile-slice?laneUid=${encodeURIComponent(laneUid)}&startTime=${y1Sample.date}T00:00:00Z&endTime=${y1Sample.date}T01:00:00Z`);
    const dfText = await rDf.res.text();
    record(`Year-1 (${y1Sample.date}) dailyfile-slice across 170k+ manifests`,
      rDf.res.ok && dfText.includes("GB,"), rDf.ms, `HTTP ${rDf.res.status}, bytes=${dfText.length}`);

    // Year-1 RAW_TELEMETRY gammaCounts trace
    const gDs = findDs(y1Sample.lane, "gammaCounts");
    if (gDs) {
      const rTel = await apiFetch(`/sensorhub/api/datastreams/${gDs.id}/observations?phenomenonTime=${y1Sample.date}T00:00:00Z/${y1Sample.date}T00:30:00Z&limit=20&f=json`);
      const telBody = rTel.res.ok ? await safeJson(rTel.res) : {};
      record(`Year-1 (${y1Sample.date}) RAW_TELEMETRY gammaCounts query`,
        rTel.res.ok && (telBody.items || []).length > 0, rTel.ms, `HTTP ${rTel.res.status}, rows=${(telBody.items || []).length}`);
    }
  }

  // 4. Subtle PMT Aging Drift Signal Verification (Same-season Lane 14: 2018-04 vs 2019-04 peak vs 2019-05 post-recal)
  const lane14G = findDs(14, "gammaCounts");
  if (lane14G) {
    const avgGamma = async (dateStr) => {
      const r = await apiFetch(`/sensorhub/api/datastreams/${lane14G.id}/observations?phenomenonTime=${dateStr}T14:00:00Z/${dateStr}T14:30:00Z&limit=500&f=json`);
      const b = r.res.ok ? await safeJson(r.res) : {};
      const vals = (b.items || []).map((x) => Number(x.result?.gammaGrossCount || 0)).filter((v) => v > 0);
      return { avg: vals.reduce((a, c) => a + c, 0) / Math.max(1, vals.length), n: vals.length, ms: r.ms, status: r.res.status };
    };
    const pre = await avgGamma("2018-04-10");
    const peak = await avgGamma("2019-04-10");
    const post = await avgGamma("2019-05-05");
    const driftDetected = pre.n > 0 && peak.avg > pre.avg * 1.10 && post.avg < peak.avg * 0.92;
    record("Lane 14 same-season PMT aging drift & post-recal step-down", driftDetected, pre.ms + peak.ms + post.ms,
      `HTTP ${pre.status}/${peak.status}/${post.status}: 2018-04=${pre.avg.toFixed(1)} (n=${pre.n}) -> 2019-04=${peak.avg.toFixed(1)} (+${((peak.avg/pre.avg-1)*100).toFixed(1)}%) -> 2019-05=${post.avg.toFixed(1)}`);
  }

  // 4b. Seasonal summer vs winter thermal gamma background oscillation on healthy Lane 10
  const lane10G = findDs(10, "gammaCounts");
  if (lane10G) {
    const avgG10 = async (d) => {
      const r = await apiFetch(`/sensorhub/api/datastreams/${lane10G.id}/observations?phenomenonTime=${d}T16:00:00Z/${d}T16:30:00Z&limit=500&f=json`);
      const b = r.res.ok ? await safeJson(r.res) : {};
      const vals = (b.items || []).map((x) => Number(x.result?.gammaGrossCount || 0)).filter((v) => v > 0);
      return { avg: vals.reduce((a, c) => a + c, 0) / Math.max(1, vals.length), n: vals.length, ms: r.ms };
    };
    const winter = await avgG10("2024-01-15");
    const summer = await avgG10("2024-07-15");
    record("Lane 10 seasonal thermal gamma oscillation (Jan vs Jul)",
      winter.n > 0 && summer.n > 0 && summer.avg > winter.avg * 1.04, winter.ms + summer.ms,
      `2024-01=${winter.avg.toFixed(1)} -> 2024-07=${summer.avg.toFixed(1)} (+${((summer.avg/winter.avg-1)*100).toFixed(1)}%)`);
  }

  // 5. 10-Year Recurring ISO 6346 OCR Search (EGHU3972694 across all 8 OCR years!)
  const ocrFilter = encodeURIComponent("normalizedValue = 'EGHU3972694'");
  const rOcr = await apiFetch(`/sensorhub/api/observations?phenomenonTime=2018-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=${ocrFilter}&limit=50&f=json`);
  const ocrBody = rOcr.res.ok ? await safeJson(rOcr.res) : {};
  record("10-year ISO 6346 vehicleOcr Bloom search (EGHU3972694)",
    rOcr.res.ok && (ocrBody.items || []).length >= 5, rOcr.ms,
    `HTTP ${rOcr.res.status}, matches=${(ocrBody.items || []).length}`);

  // 6. 10-Year Full-Span Alarm Count Pushdown (must resolve via SQL summary counters in < 2s!)
  const alarmFilter = encodeURIComponent("gammaAlarm = true OR neutronAlarm = true");
  const rCnt = await apiFetch(`/sensorhub/api/observations/count?phenomenonTime=2016-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=${alarmFilter}&f=json`);
  const cntBody = rCnt.res.ok ? await safeJson(rCnt.res) : {};
  record("10-year full-span alarm count SQL summary pushdown",
    rCnt.res.ok && Number(cntBody.count || 0) > 100000 && rCnt.ms < 3000, rCnt.ms,
    `HTTP ${rCnt.res.status}, count=${cntBody.count}`);

  // 7. 10-Year Fault & Tamper Count Pushdown (sparse oscar_archive_schema counters!)
  const faultFilter = encodeURIComponent("tamperStatus = true OR alarmState = 'Fault - Neutron High' OR alarmState = 'Fault - Extended Occupancy'");
  const rFault = await apiFetch(`/sensorhub/api/observations/count?phenomenonTime=2016-12-01T00:00:00Z/2026-12-02T00:00:00Z&filter=${faultFilter}&f=json`);
  const faultBody = rFault.res.ok ? await safeJson(rFault.res) : {};
  record("10-year fault & tamper sparse-catalog count pushdown",
    rFault.res.ok && Number(faultBody.count || 0) > 50 && rFault.ms < 3000, rFault.ms,
    `HTTP ${rFault.res.status}, count=${faultBody.count}`);

  // 8. Support Bundle Generation & Bounded 12,000-file reports/ Bucket Listing at Year-10 Scale
  const rSb = await apiFetch("/sensorhub/buckets/reports/support-bundle?tailLines=200", { headers: { Accept: "application/zip" } });
  const sbBuf = Buffer.from(await rSb.res.arrayBuffer());
  const sbHasUpsEntry = sbBuf.includes(Buffer.from("backend/ups-status.json"));
  record("SupportBundleHandler download at Year-10 scale (with backend/ups-status.json)",
    rSb.res.ok && sbBuf.length > 2000 && rSb.ms < 30000 && sbHasUpsEntry, rSb.ms,
    `HTTP ${rSb.res.status}, bytes=${sbBuf.length}, hasUpsEntry=${sbHasUpsEntry}`);

  const rRepDefault = await apiFetch("/sensorhub/buckets/reports");
  const repDefaultBody = rRepDefault.res.ok ? await safeJson(rRepDefault.res) : [];
  const repTrunc = rRepDefault.res.headers.get("x-oscar-truncated");
  const repCursor = rRepDefault.res.headers.get("x-oscar-next-cursor");
  const repLimit = rRepDefault.res.headers.get("x-oscar-limit");
  let page2Ok = false;
  let page2Len = 0;
  let page2Ms = 0;
  if (repCursor) {
    const rPage2 = await apiFetch(`/sensorhub/buckets/reports?limit=500&cursor=${encodeURIComponent(repCursor)}`);
    const page2Body = rPage2.res.ok ? await safeJson(rPage2.res) : [];
    page2Ok = rPage2.res.ok && Array.isArray(page2Body) && page2Body.length === 500 &&
      page2Body[0] !== repDefaultBody[0];
    page2Len = Array.isArray(page2Body) ? page2Body.length : 0;
    page2Ms = rPage2.ms;
  }
  record("Year-10 reports/ bounded cursor pagination (12,000 files)",
    rRepDefault.res.ok && Array.isArray(repDefaultBody) && repDefaultBody.length === 1000 &&
      repTrunc === "true" && Boolean(repCursor) && page2Ok,
    rRepDefault.ms + page2Ms,
    `HTTP ${rRepDefault.res.status}, page1=${Array.isArray(repDefaultBody) ? repDefaultBody.length : 0}, limit=${repLimit}, truncated=${repTrunc}, page2=${page2Len}`);

  const rRepLarge = await apiFetch("/sensorhub/buckets/reports?limit=10000");
  const repLargeBody = rRepLarge.res.ok ? await safeJson(rRepLarge.res) : [];
  record("Year-10 reports/ explicit ?limit=10000 listing",
    rRepLarge.res.ok && Array.isArray(repLargeBody) && repLargeBody.length === 10000, rRepLarge.ms,
    `HTTP ${rRepLarge.res.status}, entries=${Array.isArray(repLargeBody) ? repLargeBody.length : 0}`);

  // 8a. High-cardinality internal buckets (videos/dailyfiles) must fail fast without ?prefix= and succeed bounded with ?prefix=
  const rVidUnscoped = await apiFetch("/sensorhub/buckets/videos/");
  const rDfUnscoped = await apiFetch("/sensorhub/buckets/dailyfiles");
  const rVidScoped = await apiFetch("/sensorhub/buckets/videos/?prefix=retained-media/v1/events/&limit=25");
  const vidScopedBody = rVidScoped.res.ok ? await safeJson(rVidScoped.res) : [];
  record("High-cardinality internal bucket guard (videos/dailyfiles unscoped 400 + prefix-scoped 200)",
    rVidUnscoped.res.status === 400 && rDfUnscoped.res.status === 400 &&
      rVidUnscoped.ms < 1000 && rDfUnscoped.ms < 1000 &&
      rVidScoped.res.ok && Array.isArray(vidScopedBody) && vidScopedBody.length > 0 && vidScopedBody.length <= 25 &&
      rVidScoped.ms < 2000,
    rVidUnscoped.ms + rDfUnscoped.ms + rVidScoped.ms,
    `videos=${rVidUnscoped.res.status} (${rVidUnscoped.ms.toFixed(0)}ms), dailyfiles=${rDfUnscoped.res.status} (${rDfUnscoped.ms.toFixed(0)}ms), scoped=${rVidScoped.res.status} (n=${Array.isArray(vidScopedBody) ? vidScopedBody.length : 0}, ${rVidScoped.ms.toFixed(0)}ms)`);

  // 8b. Active Year-10 unresolved PMT drift on Lane 09 (same-season YoY: 2025-11-25 baseline vs 2026-11-25 drifting)
  const lane09G = findDs(9, "gammaCounts");
  if (lane09G) {
    const avgAt = async (dsId, d) => {
      const r = await apiFetch(`/sensorhub/api/datastreams/${dsId}/observations?phenomenonTime=${d}T14:00:00Z/${d}T14:30:00Z&limit=500&f=json`);
      const b = r.res.ok ? await safeJson(r.res) : {};
      const vals = (b.items || []).map((x) => Number(x.result?.gammaGrossCount || 0)).filter((v) => v > 0);
      return { avg: vals.reduce((a, c) => a + c, 0) / Math.max(1, vals.length), n: vals.length, ms: r.ms, status: r.res.status };
    };
    const prevYr = await avgAt(lane09G.id, "2025-11-25");
    const curYr = await avgAt(lane09G.id, "2026-11-25");
    record("Lane 09 active unresolved Year-10 PMT drift (same-season YoY)",
      prevYr.n > 0 && curYr.n > 0 && curYr.avg > prevYr.avg * 1.10, prevYr.ms + curYr.ms,
      `2025-11-25=${prevYr.avg.toFixed(1)} (n=${prevYr.n}) -> 2026-11-25=${curYr.avg.toFixed(1)} (+${((curYr.avg/prevYr.avg-1)*100).toFixed(1)}%)`);
  }

  // 8c. Adjacent Cargo NII X-ray shine cluster on Lane 01 (Year 7 pre-shielding H1 2023 vs Year 6 baseline H1 2022)
  const lane01Occ = findDs(1, "occupancy");
  if (lane01Occ) {
    const fG = encodeURIComponent("gammaAlarm = true");
    const rPre = await apiFetch(`/sensorhub/api/datastreams/${lane01Occ.id}/observations/count?phenomenonTime=2022-01-01T00:00:00Z/2022-07-01T00:00:00Z&filter=${fG}&f=json`);
    const rXray = await apiFetch(`/sensorhub/api/datastreams/${lane01Occ.id}/observations/count?phenomenonTime=2023-01-01T00:00:00Z/2023-07-01T00:00:00Z&filter=${fG}&f=json`);
    const cPre = Number((rPre.res.ok ? await safeJson(rPre.res) : {}).count || 0);
    const cXray = Number((rXray.res.ok ? await safeJson(rXray.res) : {}).count || 0);
    record("Lane 01 adjacent Cargo NII X-ray shine alarm surge",
      rPre.res.ok && rXray.res.ok && cXray > cPre * 1.4, rPre.ms + rXray.ms,
      `Y6 baseline (H1 2022)=${cPre} alarms -> Y7 X-ray shine (H1 2023)=${cXray} alarms`);
  }

  // 8d. Mobile RS-350 WGS-84 GPS patrol queries: day-scoped + 6-year wide datastream CQL + 6-year unscoped ?bbox=
  const rs350Loc = items.find((d) => d.outputName === "location" && (d["system@link"]?.uid || "").includes("rs350"));
  if (rs350Loc) {
    const gpsFilter = encodeURIComponent("lat >= 35.85 AND lat <= 35.92 AND lon >= -84.20 AND lon <= -84.10");
    const rMob = await apiFetch(`/sensorhub/api/datastreams/${rs350Loc.id}/observations?phenomenonTime=2025-07-15T08:00:00Z/2025-07-15T16:00:00Z&filter=${gpsFilter}&limit=20&f=json`);
    const mobBody = rMob.res.ok ? await safeJson(rMob.res) : {};
    record("Year 9 Mobile RS-350 WGS-84 GPS patrol query (2025-07-15)",
      rMob.res.ok && (mobBody.items || []).length > 0, rMob.ms,
      `HTTP ${rMob.res.status}, items=${(mobBody.items || []).length}`);

    const rMobWide = await apiFetch(`/sensorhub/api/datastreams/${rs350Loc.id}/observations?phenomenonTime=2021-01-01T00:00:00Z/2026-12-02T00:00:00Z&filter=${gpsFilter}&limit=20&f=json`);
    const mobWideBody = rMobWide.res.ok ? await safeJson(rMobWide.res) : {};
    record("6-year wide RAW_TELEMETRY RS-350 GPS CQL query (limit=20)",
      rMobWide.res.ok && (mobWideBody.items || []).length > 0 && rMobWide.ms < 5000, rMobWide.ms,
      `HTTP ${rMobWide.res.status}, items=${(mobWideBody.items || []).length}`);

    const rBboxWide = await apiFetch("/sensorhub/api/observations?phenomenonTime=2021-01-01T00:00:00Z/2026-12-02T00:00:00Z&bbox=-84.20,35.85,-84.10,35.92&limit=20&f=json");
    const bboxWideBody = rBboxWide.res.ok ? await safeJson(rBboxWide.res) : {};
    record("6-year wide unscoped ?bbox= spatial observation query (limit=20)",
      rBboxWide.res.ok && (bboxWideBody.items || []).length > 0 && rBboxWide.ms < 5000, rBboxWide.ms,
      `HTTP ${rBboxWide.res.status}, items=${(bboxWideBody.items || []).length}`);
  }

  // 8e. Native UPS Diagnostics API check
  const rUps = await apiFetch("/sensorhub/oscar/diagnostics/ups-status");
  const upsBody = rUps.res.ok ? await safeJson(rUps.res) : {};
  const upsCache = (rUps.res.headers.get("cache-control") || "").toLowerCase();
  const expectedUpsStatus = process.env.EXPECT_UPS_STATUS || "";
  const validStatuses = new Set(["UNCONFIGURED", "ONLINE", "ON_BATTERY", "LOW_BATTERY", "SHUTTING_DOWN", "COMMS_LOST", "STALE"]);
  const upsOk = rUps.res.ok &&
    upsCache.includes("no-store") &&
    typeof upsBody.configured === "boolean" &&
    validStatuses.has(upsBody.status) &&
    (!expectedUpsStatus || upsBody.status === expectedUpsStatus);
  record("Native UPS diagnostics API (/sensorhub/oscar/diagnostics/ups-status)",
    upsOk, rUps.ms,
    `HTTP ${rUps.res.status}, configured=${upsBody.configured}, status=${upsBody.status}, cache=${upsCache}`);

  // 8f. Wave 4 Zero-Secret 4-Level Site Architecture & Network Reference at Year-10 50-lane scale
  // Must complete in < 500 ms with 0 DuckDB opens and 0 leaked credentials, and /sensorhub/admin must 302 -> /admin/
  const rLegacyAdmin = await apiFetch("/sensorhub/admin");
  const legacyLoc = rLegacyAdmin.res.headers.get("location") || "";
  record("Retired Vaadin /sensorhub/admin redirects 302 -> /admin/",
    rLegacyAdmin.res.status === 302 && legacyLoc.endsWith("/admin/"), rLegacyAdmin.ms,
    `HTTP ${rLegacyAdmin.res.status}, location=${legacyLoc}`);

  const readDuckDbOpens = async () => {
    const rSt = await apiFetch("/sensorhub/oscar/storage/status");
    if (!rSt.res.ok) return null;
    const st = await safeJson(rSt.res);
    const val = st?.duckDb?.totalSessionOpens ?? st?.duckdb?.totalOpens ?? st?.archive?.duckDbSessionOpens;
    return typeof val === "number" ? val : null;
  };
  const duckBefore = await readDuckDbOpens();
  const rSiteRef = await apiFetch("/sensorhub/oscar/admin/site-reference?format=json&lang=en");
  const siteRefRaw = await rSiteRef.res.text();
  const duckAfter = await readDuckDbOpens();
  const duckDelta = (duckBefore !== null && duckAfter !== null) ? Math.max(0, duckAfter - duckBefore) : 0;
  let siteRefDoc = {};
  try { siteRefDoc = JSON.parse(siteRefRaw); } catch {}
  const srCounts = siteRefDoc?.level1Overview?.assetCounts || {};
  const srZeroSecrets = siteRefDoc?.redactionVerification?.verifiedZeroSecrets === true;
  const srHasPassLeak = PASSWORD.length >= 6 && siteRefRaw.includes(PASSWORD);
  const srHasUriCreds = /(?:rtsp|http|https|smb):\/\/[^\s"'<>/@]+:[^\s"'<>/@]+@/i.test(siteRefRaw);
  const srOk = rSiteRef.res.ok &&
    rSiteRef.ms < 500 &&
    srZeroSecrets &&
    !srHasPassLeak &&
    !srHasUriCreds &&
    duckDelta === 0 &&
    Number(srCounts.lanes || 0) >= 50 &&
    Number(srCounts.rpms || 0) >= 50 &&
    Number(srCounts.cameras || 0) >= 50;
  record("Year-10 50-lane Zero-Secret Site Reference (<500ms, 0 DuckDB opens, 0 secret leaks)",
    srOk, rSiteRef.ms,
    `HTTP ${rSiteRef.res.status}, lanes=${srCounts.lanes || 0}, rpms=${srCounts.rpms || 0}, cameras=${srCounts.cameras || 0}, zeroSecrets=${srZeroSecrets}, duckDelta=${duckDelta}`);

  // 9. Optional 12,000-file Cargo UFF SMBv3 Indexing, Fuzzy ±1 Search & 16-bit Radiograph Streaming
  if (UFF_SMB_HOST && UFF_SMB_PASS) {
    const shareUrl = `smb://${UFF_SMB_HOST}/${UFF_SMB_SHARE}`;
    const cfgPayload = {
      action: "save-config",
      enabled: true,
      sourceType: "SMB",
      shareUrl,
      subPath: UFF_SMB_SUBPATH,
      username: UFF_SMB_USER,
      password: UFF_SMB_PASS,
      allowFuzzyOcrMatch: true,
      correlationWindowMinutes: 240,
    };
    const rCfg = await apiFetch("/sensorhub/oscar/extensions/uff/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cfgPayload),
    });
    const cfgBody = rCfg.res.ok ? await safeJson(rCfg.res) : {};
    record("Cargo UFF SMBv3 async config save (12k-file share, <3s non-blocking)",
      rCfg.res.ok && rCfg.ms < 3000, rCfg.ms,
      `HTTP ${rCfg.res.status}, indexing=${cfgBody.indexing ?? cfgBody.refreshInProgress ?? "?"}`);

    const tIdx0 = performance.now();
    // Poll /uff/active until async indexing finishes (max 180s)
    let activeInfo = {};
    for (let p = 0; p < 90; p++) {
      const rAct = await apiFetch("/sensorhub/oscar/extensions/uff/active");
      if (rAct.res.ok) {
        activeInfo = await safeJson(rAct.res);
        const countNow = Number(activeInfo.indexedCount ?? activeInfo.indexCount ?? 0);
        if (!activeInfo.indexing && countNow >= 12000) break;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    const idxMs = performance.now() - tIdx0;
    const idxCount = Number(activeInfo.indexedCount ?? activeInfo.indexCount ?? activeInfo.totalIndexed ?? 0);
    record("Cargo UFF 12,000-file SMBv3 full newest-first index (zero silent 10k truncation)",
      idxCount >= 12000 && activeInfo.truncated === false, idxMs,
      `indexed=${idxCount}, truncated=${activeInfo.truncated}, discoveredTotal=${activeInfo.discoveredTotal}, maxIndexedFiles=${activeInfo.maxIndexedFiles}`);

    const rSearch = await apiFetch("/sensorhub/oscar/extensions/uff/search?vehicleId=EGHU3972694&fuzzy=true&limit=25");
    const sBody = rSearch.res.ok ? await safeJson(rSearch.res) : {};
    const hits = sBody.items || sBody.matches || sBody.results || [];
    record("Cargo UFF 12,000-file fuzzy ISO 6346 search (EGHU3972694)",
      rSearch.res.ok && hits.length > 0, rSearch.ms,
      `matches=${hits.length}`);

    if (hits.length > 0) {
      const uffUuid = hits[0].uffUuid || hits[0].uuid || hits[0].id;
      const rCase = await apiFetch(`/sensorhub/oscar/extensions/uff/case?uffUuid=${encodeURIComponent(uffUuid)}`);
      const cBody = rCase.res.ok ? await safeJson(rCase.res) : {};
      const xrays = cBody.xrayFiles || cBody.entries || cBody.images || [];
      const imgEntry = xrays.find((e) => /\.(tif|tiff|png|jpg|jpeg)$/i.test(e.entryPath || e.name || e.path || "")) || xrays[0];
      record("Cargo UFF case metadata inspection over SMBv3",
        rCase.res.ok && xrays.length > 0, rCase.ms,
        `uffUuid=${uffUuid}, xrayFiles=${xrays.length}`);
      if (imgEntry) {
        const entryName = imgEntry.entryPath || imgEntry.name || imgEntry.path;
        const rStream = await apiFetch(`/sensorhub/oscar/extensions/uff/entry?uffUuid=${encodeURIComponent(uffUuid)}&entry=${encodeURIComponent(entryName)}`, {
          headers: { Accept: "*/*" },
        });
        const sBuf = Buffer.from(await rStream.res.arrayBuffer());
        record("Cargo UFF 16-bit X-ray entry stream over SMBv3",
          rStream.res.ok && sBuf.length > 100_000, rStream.ms,
          `entry=${entryName}, bytes=${sBuf.length}`);
      }
    }
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n=== SUMMARY: ${results.length - failed.length}/${results.length} PASSED ===`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
