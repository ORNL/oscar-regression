import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createServer as createHttpServer} from "node:http";
import type {AddressInfo} from "node:net";
import {join, resolve} from "node:path";
import test from "node:test";
import {
  assessAcademyNoGhostSessionRespawn,
  assessCoachActiveLabPersistence,
  assessDistinctSpotlightLabels,
  assessFreshSandboxBootProgress,
  assessLab13LaneViewNavigation,
  assessTrainingCompletionPdf,
  assessWelcomePrimerAndFourTrackLayout,
  isV439AcademyRelease,
  parseCompletedCountPair,
  SANDBOX_PDF_WATERMARK_TEXT,
  verifyAcademyNoGhostSessionRespawn,
} from "../src/academy-oracles.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

function makeFakePdfBytes(size = 5120): Uint8Array {
  const buf = Buffer.alloc(size, 0x20);
  buf.write("%PDF-1.7\n", 0, "ascii");
  return buf;
}

test("v4.3.9 Academy release gate and progress parser handle boundary versions and formats", () => {
  assert.equal(isV439AcademyRelease("4.3.8"), false);
  assert.equal(isV439AcademyRelease("4.3.9-rc.1"), true);
  assert.equal(isV439AcademyRelease("4.3.9"), true);
  assert.equal(isV439AcademyRelease("4.4.0"), true);

  assert.deepEqual(parseCompletedCountPair("0 / 8 labs completed"), {completed: 0, total: 8});
  assert.deepEqual(parseCompletedCountPair("Overall: 4/23"), {completed: 4, total: 23});
  assert.deepEqual(parseCompletedCountPair("0 of 6 completed"), {completed: 0, total: 6});
  assert.equal(parseCompletedCountPair("No numeric count"), null);
});

test("assessFreshSandboxBootProgress enforces 0 completed/verified labs on fresh boot and catches 4/8 or 8/23 regressions", () => {
  const cleanFresh = assessFreshSandboxBootProgress({
    trackProgressValue: 0,
    trackProgressText: "Track Progress: 0 / 5",
    overallProgressText: "Overall: 0 / 23",
    verifiedOrCompletedChipCount: 0,
    activeLabStatusText: "In Progress",
  });
  assert.equal(cleanFresh.passed, true, cleanFresh.summary);

  const premature4of8 = assessFreshSandboxBootProgress({
    trackProgressValue: 4,
    trackProgressText: "Track Progress: 4 / 8",
    overallProgressText: "Overall: 8 / 23",
    verifiedOrCompletedChipCount: 4,
    activeLabStatusText: "Auto-Verified",
  });
  assert.equal(premature4of8.passed, false);
  assert.equal(premature4of8.failures.length, 5);
  assert.match(premature4of8.summary, /4\/8/);
  assert.match(premature4of8.summary, /8\/23/);
  assert.match(premature4of8.summary, /Auto-Verified/);
});

test("assessWelcomePrimerAndFourTrackLayout validates 3-step Welcome Primer and all 4 curriculum tracks", () => {
  const ok = assessWelcomePrimerAndFourTrackLayout({
    primerVisible: true,
    primerStepCount: 3,
    trackButtons: [
      {testId: "training-track-btn-operator", label: "Operator Core"},
      {testId: "training-track-btn-supervisor", label: "Supervisor Core"},
      {testId: "training-track-btn-administrator", label: "Admin Core"},
      {testId: "training-track-btn-specialty", label: "Optional Specialty"},
    ],
    perTrackLabCounts: {operator: 6, supervisor: 5, administrator: 6, specialty: 6},
    minTotalLabs: 23,
  });
  assert.equal(ok.passed, true, ok.summary);

  const missingPrimerAndSpecialty = assessWelcomePrimerAndFourTrackLayout({
    primerVisible: false,
    primerStepCount: 2,
    trackButtons: [
      {testId: "training-track-btn-operator", label: "Operator"},
      {testId: "training-track-btn-supervisor", label: "Supervisor"},
      {testId: "training-track-btn-administrator", label: "Administrator"},
    ],
  });
  assert.equal(missingPrimerAndSpecialty.passed, false);
  assert.ok(missingPrimerAndSpecialty.failures.some((f) => f.includes("Welcome Primer is not visible")));
  assert.ok(missingPrimerAndSpecialty.failures.some((f) => f.includes("expected >= 3 steps")));
  assert.ok(missingPrimerAndSpecialty.failures.some((f) => f.includes("expected exactly 4 curriculum track buttons")));
  assert.ok(missingPrimerAndSpecialty.failures.some((f) => f.includes("Optional Specialty")));
});

test("assessLab13LaneViewNavigation passes for DemoLane01 on /lane-view and fails on 'Lane ID: null'", () => {
  const ok = assessLab13LaneViewNavigation({
    navigatedUrl: "https://sandbox.example.test:8444/lane-view?name=DemoLane01",
    pageText: "DemoLane01\nStatus: Online\nLive Gamma & Neutron Counts",
  });
  assert.equal(ok.passed, true, ok.summary);

  const nullBug = assessLab13LaneViewNavigation({
    navigatedUrl: "https://sandbox.example.test:8444/lane-view",
    pageText: "Lane View\nLane ID: null\nNo lane selected",
  });
  assert.equal(nullBug.passed, false);
  assert.ok(nullBug.failures.some((f) => f.includes("Lane ID: null")));
  assert.ok(nullBug.failures.some((f) => f.includes("DemoLane01")));

  const nullQueryBug = assessLab13LaneViewNavigation({
    navigatedUrl: "https://sandbox.example.test:8444/lane-view?laneId=null",
    pageText: "DemoLane01",
  });
  assert.equal(nullQueryBug.passed, false);
  assert.ok(nullQueryBug.failures.some((f) => f.includes("null lane identifier")));
});

test("assessDistinctSpotlightLabels validates 4 distinct sup-health labels and catches duplicate 'Highlight Status of Health Icon'", () => {
  const ok = assessDistinctSpotlightLabels({
    labId: "sup-health",
    labels: [
      "Highlight Status of Health Icon",
      "Highlight Issues & Diagnostics Tab",
      "Highlight Fleet Health Tab",
      "Highlight Infrastructure Tab",
    ],
    expectedCount: 4,
  });
  assert.equal(ok.passed, true, ok.summary);

  const okSix = assessDistinctSpotlightLabels({
    labId: "sup-health",
    labels: [
      "Highlight Status of Health Icon",
      "Highlight Issues & Diagnostics Tab",
      "Highlight Fleet Health Tab",
      "Highlight Infrastructure Tab",
      "Highlight National View Icon",
      "Highlight Help & Support Icon",
    ],
    expectedCount: 4,
  });
  assert.equal(okSix.passed, true, okSix.summary);

  const tooFew = assessDistinctSpotlightLabels({
    labId: "sup-health",
    labels: ["Highlight Status of Health Icon", "Highlight Issues & Diagnostics Tab"],
    expectedCount: 4,
  });
  assert.equal(tooFew.passed, false);

  const duplicateBug = assessDistinctSpotlightLabels({
    labId: "sup-health",
    labels: [
      "Highlight Status of Health Icon",
      "Highlight Status of Health Icon",
      "Highlight Status of Health Icon",
      "Highlight Status of Health Icon",
    ],
    expectedCount: 4,
  });
  assert.equal(duplicateBug.passed, false);
  assert.match(duplicateBug.summary, /duplicate spotlight button labels/);
  assert.match(duplicateBug.summary, /Highlight Status of Health Icon.*x4/);
});

test("assessCoachActiveLabPersistence verifies Lab 1.4 stays active across /event-details navigation and catches reset to Lab 1.1", () => {
  const ok = assessCoachActiveLabPersistence({
    expectedLabBadge: "1.4",
    forbiddenResetBadge: "1.1",
    beforeBadgeText: "Lab 1.4 · 5 min",
    beforeLabId: "op-2",
    navigatedPathname: "/event-details",
    afterBadgeText: "Lab 1.4 · 5 min",
    afterLabId: "op-2",
    coachVisibleAfterNav: true,
  });
  assert.equal(ok.passed, true, ok.summary);

  const resetBug = assessCoachActiveLabPersistence({
    expectedLabBadge: "1.4",
    forbiddenResetBadge: "1.1",
    beforeBadgeText: "Lab 1.4 · 5 min",
    beforeLabId: "op-2",
    navigatedPathname: "/event-details",
    afterBadgeText: "Lab 1.1 · 4 min",
    afterLabId: "op-0",
    coachVisibleAfterNav: true,
  });
  assert.equal(resetBug.passed, false);
  assert.ok(resetBug.failures.some((f) => f.includes("reset to Lab 1.1")));
  assert.ok(resetBug.failures.some((f) => f.includes('from "op-2" to "op-0"')));
});

test("assessTrainingCompletionPdf validates PDF magic, watermark, absence of stale OSCAR 4.0.0, and zero raw Markdown backticks", () => {
  const goodPdf = assessTrainingCompletionPdf({
    httpStatus: 200,
    contentDisposition: 'attachment; filename="oscar-training-completion-record.pdf"',
    pdfBytes: makeFakePdfBytes(6000),
    extractedText:
      `OSCAR 4.3.9 Hands-On Training Completion Record\nTrainee: Regression Operator\n` +
      `${SANDBOX_PDF_WATERMARK_TEXT} | Zero Production Database / Parquet Impact\n` +
      `1.3 Live Lane DemoLane01 & NORM (Code 9999) VERIFIED`,
    expectedSubstrings: ["Regression Operator", "DemoLane01"],
  });
  assert.equal(goodPdf.passed, true, goodPdf.summary);

  const staleAndBackticks = assessTrainingCompletionPdf({
    httpStatus: 200,
    contentDisposition: 'attachment; filename="oscar-training-completion-record.pdf"',
    pdfBytes: makeFakePdfBytes(6000),
    extractedText:
      `OSCAR 4.0.0 Hands-On Training Completion Record\nTrainee: Regression Operator\n` +
      `${SANDBOX_PDF_WATERMARK_TEXT}\n` +
      "1.3 Live Lane `DemoLane01` & NORM (Code 9999) VERIFIED",
  });
  assert.equal(staleAndBackticks.passed, false);
  assert.ok(staleAndBackticks.failures.some((f) => f.includes("OSCAR 4.0.0")));
  assert.ok(staleAndBackticks.failures.some((f) => f.includes("Markdown backticks")));

  const missingWatermarkAndHeader = assessTrainingCompletionPdf({
    httpStatus: 200,
    pdfBytes: Buffer.from("NOT-A-PDF", "ascii"),
    extractedText: "OSCAR 4.3.9 Completion Record",
  });
  assert.equal(missingWatermarkAndHeader.passed, false);
  assert.ok(missingWatermarkAndHeader.failures.some((f) => f.includes("header mismatch")));
  assert.ok(missingWatermarkAndHeader.failures.some((f) => f.includes(SANDBOX_PDF_WATERMARK_TEXT)));
});

test("assessAcademyNoGhostSessionRespawn and verifyAcademyNoGhostSessionRespawn enforce HTTP 503 and zero respawn on background presence after End Session", async () => {
  // 1. Pure oracle direct tests
  const pureOk = assessAcademyNoGhostSessionRespawn({
    endSessionStatus: 200,
    endSessionBody: {ok: true, status: "stopped", redirectUrl: "/_academy/ended"},
    presenceAfterEndStatus: 503,
    statusAfterPresenceHttpStatus: 200,
    statusAfterPresencePayload: {academyMode: true, status: "stopped", activeSessions: 0, maxSessions: 2},
    activeSessionsBeforeEnd: 1,
  });
  assert.equal(pureOk.passed, true, pureOk.summary);

  const pureRespawnBug = assessAcademyNoGhostSessionRespawn({
    endSessionStatus: 200,
    endSessionBody: {ok: true, status: "stopped"},
    presenceAfterEndStatus: 303,
    presenceAfterEndLocation: "/_academy/starting",
    statusAfterPresenceHttpStatus: 200,
    statusAfterPresencePayload: {academyMode: true, status: "starting", activeSessions: 1, maxSessions: 2},
    activeSessionsBeforeEnd: 1,
  });
  assert.equal(pureRespawnBug.passed, false);
  assert.equal(pureRespawnBug.failures.length, 4);

  // 2. Live HTTP server simulation — fixed v4.3.9 Academy proxy (returns 503 without respawning)
  let sessionRunning = true;
  let activeSessions = 1;
  let ensureCallsAfterEnd = 0;

  const fixedServer = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/_academy/api/session/end") {
      sessionRunning = false;
      activeSessions = 0;
      res.writeHead(200, {"Content-Type": "application/json"});
      res.end(JSON.stringify({ok: true, status: "stopped", redirectUrl: "/_academy/ended"}));
      return;
    }
    if (req.method === "POST" && url.pathname === "/sensorhub/oscar/sandbox/presence") {
      if (!sessionRunning) {
        // v4.3.9 fix: background presence must NOT call ensure or respawn a ghost container!
        res.writeHead(503, {"Content-Type": "application/json"});
        res.end(JSON.stringify({error: "session_not_running"}));
        return;
      }
      res.writeHead(200, {"Content-Type": "application/json"});
      res.end(JSON.stringify({activeBrowsers: 1}));
      return;
    }
    if (req.method === "GET" && url.pathname === "/_academy/api/status") {
      res.writeHead(200, {"Content-Type": "application/json"});
      res.end(JSON.stringify({
        academyMode: true,
        status: sessionRunning ? "ready" : "stopped",
        activeSessions,
        maxSessions: 2,
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolveListen) => fixedServer.listen(0, "127.0.0.1", resolveListen));
  try {
    const port = (fixedServer.address() as AddressInfo).port;
    const fixedResult = await verifyAcademyNoGhostSessionRespawn({
      academyBaseUrl: `http://127.0.0.1:${port}`,
      cookieHeader: "OSCAR_ACADEMY_SESSION=synthetic-test-cookie",
      activeSessionsBeforeEnd: 1,
    });
    assert.equal(fixedResult.passed, true, fixedResult.summary);
    assert.equal(ensureCallsAfterEnd, 0);
  } finally {
    await new Promise<void>((resolveClose) => fixedServer.close(() => resolveClose()));
  }

  // 3. Live HTTP server simulation — buggy pre-v4.3.9 Academy proxy (respawns ghost session on presence!)
  let buggySessionState: "ready" | "stopped" | "starting" = "ready";
  let buggyActiveSessions = 1;
  const buggyServer = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/_academy/api/session/end") {
      buggySessionState = "stopped";
      buggyActiveSessions = 0;
      res.writeHead(200, {"Content-Type": "application/json"});
      res.end(JSON.stringify({ok: true, status: "stopped", redirectUrl: "/_academy/ended"}));
      return;
    }
    if (req.method === "POST" && url.pathname === "/sensorhub/oscar/sandbox/presence") {
      // Buggy behavior: triggers ensure() and respawns a ghost session!
      ensureCallsAfterEnd += 1;
      buggySessionState = "starting";
      buggyActiveSessions = 1;
      res.writeHead(303, {Location: "/_academy/starting"});
      res.end();
      return;
    }
    if (req.method === "GET" && url.pathname === "/_academy/api/status") {
      res.writeHead(200, {"Content-Type": "application/json"});
      res.end(JSON.stringify({
        academyMode: true,
        status: buggySessionState,
        activeSessions: buggyActiveSessions,
        maxSessions: 2,
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolveListen) => buggyServer.listen(0, "127.0.0.1", resolveListen));
  try {
    const port = (buggyServer.address() as AddressInfo).port;
    const buggyResult = await verifyAcademyNoGhostSessionRespawn({
      academyBaseUrl: `http://127.0.0.1:${port}`,
      cookieHeader: "OSCAR_ACADEMY_SESSION=synthetic-test-cookie",
      activeSessionsBeforeEnd: 1,
    });
    assert.equal(buggyResult.passed, false);
    assert.ok(buggyResult.failures.some((f) => f.includes("expected HTTP 503")));
    assert.ok(buggyResult.failures.some((f) => f.includes("ghost session respawn")));
    assert.equal(ensureCallsAfterEnd, 1);
  } finally {
    await new Promise<void>((resolveClose) => buggyServer.close(() => resolveClose()));
  }
});

test("training-sandbox and academy-multi-tenant scenarios wire all v4.3.9 UX, PDF quality, and ghost-respawn checks", () => {
  const sandboxSrc = readFileSync(join(REPO_ROOT, "src/scenarios/sandbox-webrelay-federation.ts"), "utf8");
  assert.match(sandboxSrc, /assessFreshSandboxBootProgress/);
  assert.match(sandboxSrc, /assessWelcomePrimerAndFourTrackLayout/);
  assert.match(sandboxSrc, /assessLab13LaneViewNavigation/);
  assert.match(sandboxSrc, /assessDistinctSpotlightLabels/);
  assert.match(sandboxSrc, /assessCoachActiveLabPersistence/);
  assert.match(sandboxSrc, /assessTrainingCompletionPdf/);
  assert.match(sandboxSrc, /fresh-boot-zero-auto-verify-and-primer/);
  assert.match(sandboxSrc, /v439-academy-ux-correctness/);

  const academySrc = readFileSync(join(REPO_ROOT, "src/scenarios/academy-multi-tenant.ts"), "utf8");
  assert.match(academySrc, /verifyAcademyNoGhostSessionRespawn/);
  assert.match(academySrc, /no-ghost-session-respawn/);
});
