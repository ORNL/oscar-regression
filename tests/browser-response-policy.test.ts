import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import test from "node:test";
import {
  BrowserHarness,
  classifyViewerHttp404Action,
  isExpectedDisruptionUpsStatusMiss,
  isExpectedHistoricalClipMiss,
  isExpectedHistoricalOcrCropMiss,
  isExpectedRetainedMediaMiss,
} from "../src/browser.js";

const baseUrl = "https://example.invalid";

test("accepts only an exact same-origin retained-media GET 404", () => {
  assert.equal(isExpectedRetainedMediaMiss(
    baseUrl,
    "GET",
    404,
    "https://example.invalid/sensorhub/buckets/videos/media/0jss260",
  ), true);
  assert.equal(isExpectedRetainedMediaMiss(
    baseUrl,
    "GET",
    404,
    "https://example.invalid/sensorhub/buckets/videos/media/node-0.15303634153679013",
  ), true);
});

test("does not suppress failures outside the retained-media fallback contract", () => {
  const exactUrl = "https://example.invalid/sensorhub/buckets/videos/media/0jss260";
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "POST", 404, exactUrl), false);
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "GET", 500, exactUrl), false);
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "GET", 404, `${exactUrl}?probe=true`), false);
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "GET", 404, `${exactUrl}/frame-0.jpg`), false);
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "GET", 404,
    "https://other.test/sensorhub/buckets/videos/media/0jss260"), false);
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "GET", 404,
    "https://example.invalid/sensorhub/buckets/videos/media/%2e%2e%2fadmin"), false);
  assert.equal(isExpectedRetainedMediaMiss(baseUrl, "GET", 404,
    "https://example.invalid/sensorhub/buckets/videos/media/"), false);
});

test("accepts only scoped historical clip GET 404 matching the active date key", () => {
  const activeDates = new Set(["2026-10-26"]);
  const clipUrl = "https://example.invalid/sensorhub/buckets/videos/clips/urn-osh-sensor-ffmpeg-lane-lane-02-0/2026-10-26_01-43-05_530-g1.mp4";
  assert.equal(isExpectedHistoricalClipMiss(baseUrl, "GET", 404, clipUrl, activeDates), true);
  assert.equal(isExpectedHistoricalClipMiss(baseUrl, "GET", 404, clipUrl, new Set()), false);
  assert.equal(isExpectedHistoricalClipMiss(baseUrl, "GET", 404, clipUrl, new Set(["2026-11-18"])), false);
  assert.equal(isExpectedHistoricalClipMiss(baseUrl, "POST", 404, clipUrl, activeDates), false);
  assert.equal(isExpectedHistoricalClipMiss(baseUrl, "GET", 500, clipUrl, activeDates), false);
  assert.equal(isExpectedHistoricalClipMiss("https://other.local", "GET", 404, clipUrl, activeDates), false);
});

test("accepts only prior-day OCR crop GET 404 fallback probes while failing closed on current-day crops", () => {
  const priorCrop = `${baseUrl}/sensorhub/buckets/ocr/crops/2026-11-23/obs-MGphcnAxdDAwNA_d205d1c2-3615-40f9-a3e8-c03e9df670f5.jpg`;
  const todayCrop = `${baseUrl}/sensorhub/buckets/ocr/crops/2026-11-24/obs-MGphcnAxdDAwNA_d205d1c2-3615-40f9-a3e8-c03e9df670f5.jpg`;
  assert.equal(isExpectedHistoricalOcrCropMiss(baseUrl, "GET", 404, priorCrop, "2026-11-24"), true);
  assert.equal(isExpectedHistoricalOcrCropMiss(baseUrl, "GET", 404, todayCrop, "2026-11-24"), false);
  assert.equal(isExpectedHistoricalOcrCropMiss(baseUrl, "POST", 404, priorCrop, "2026-11-24"), false);
  assert.equal(isExpectedHistoricalOcrCropMiss(baseUrl, "GET", 500, priorCrop, "2026-11-24"), false);
  assert.equal(isExpectedHistoricalOcrCropMiss(baseUrl, "GET", 404, `${priorCrop}?x=1`, "2026-11-24"), false);
  assert.equal(isExpectedHistoricalOcrCropMiss("https://other.test", "GET", 404, priorCrop, "2026-11-24"), false);
});

test("downgrades transient ups-status GET 404 to warning strictly during active disruption phases while keeping steady-state 404 as error", () => {
  const upsUrl = `${baseUrl}/sensorhub/oscar/diagnostics/ups-status`;
  const otherDiagUrl = `${baseUrl}/sensorhub/oscar/diagnostics/subsystems`;

  // Predicate contract
  assert.equal(isExpectedDisruptionUpsStatusMiss(baseUrl, "GET", 404, upsUrl, true), true);
  assert.equal(isExpectedDisruptionUpsStatusMiss(baseUrl, "GET", 404, upsUrl, false), false);
  assert.equal(isExpectedDisruptionUpsStatusMiss(baseUrl, "POST", 404, upsUrl, true), false);
  assert.equal(isExpectedDisruptionUpsStatusMiss(baseUrl, "GET", 500, upsUrl, true), false);
  assert.equal(isExpectedDisruptionUpsStatusMiss(baseUrl, "GET", 404, `${upsUrl}?x=1`, true), false);
  assert.equal(isExpectedDisruptionUpsStatusMiss(baseUrl, "GET", 404, otherDiagUrl, true), false);
  assert.equal(isExpectedDisruptionUpsStatusMiss("https://other.test", "GET", 404, upsUrl, true), false);

  // Full 404 severity classifier
  const baseParams = {
    allowedBaseUrls: [baseUrl],
    method: "GET",
    status: 404,
    expectedMissingObservationIds: new Set<string>(),
    expectedHistoricalClipDates: new Set<string>(),
  };
  assert.equal(
    classifyViewerHttp404Action({...baseParams, responseUrl: upsUrl, inDisruptionPhase: true}),
    "warning",
  );
  assert.equal(
    classifyViewerHttp404Action({...baseParams, responseUrl: upsUrl, inDisruptionPhase: false}),
    "error",
  );
  assert.equal(
    classifyViewerHttp404Action({...baseParams, responseUrl: otherDiagUrl, inDisruptionPhase: true}),
    "error",
  );
  assert.equal(
    classifyViewerHttp404Action({
      ...baseParams,
      responseUrl: `${baseUrl}/sensorhub/buckets/videos/media/0jss260`,
      inDisruptionPhase: false,
    }),
    "ignore",
  );
});

test("BrowserHarness.withExpectedDisruptionPhase unwinds depth on throw and storage.ts wraps restart disruption windows", async () => {
  const harness = new BrowserHarness({oscarBaseUrl: baseUrl} as never, {} as never);
  await assert.rejects(
    () => harness.withExpectedDisruptionPhase(async () => {
      throw new Error("simulated disruption error");
    }),
    /simulated disruption error/,
  );
  // After unwind, internal counter is back to 0 and subsequent healthy work succeeds cleanly
  const value = await harness.withExpectedDisruptionPhase(async () => "ok");
  assert.equal(value, "ok");

  const storageSrc = readFileSync(resolve(import.meta.dirname, "../src/scenarios/storage.ts"), "utf8");
  const matches = storageSrc.match(/this\.browser\.withExpectedDisruptionPhase\(/g) ?? [];
  assert.equal(
    matches.length,
    5,
    "expected storage.ts to wrap stage-lifecycle-witness, restart, backup, restore-drill, and windows-stop-quiescence disruption phases with withExpectedDisruptionPhase",
  );
});

test("isExpectedHistoricalClipMiss handles nested paths, ISO-T timestamps, +/-1 day pre-roll, and never masks same-day misses", () => {
  const expected = new Set<string>(["2025-11-15"]);
  const today = "2026-12-10";
  // Standard flat path and nested lane/camera path with ISO-T timestamp
  assert.equal(
    isExpectedHistoricalClipMiss(baseUrl, "GET", 404, `${baseUrl}/sensorhub/buckets/videos/clips/Lane01/2025-11-15_12-00-00.mp4`, expected, today),
    true,
  );
  assert.equal(
    isExpectedHistoricalClipMiss(baseUrl, "GET", 404, `${baseUrl}/sensorhub/buckets/videos/clips/Lane01/Cam01/2025-11-14T23-59-55Z.mp4`, expected, today),
    true,
  );
  // Outside +/-1 day window fails closed
  assert.equal(
    isExpectedHistoricalClipMiss(baseUrl, "GET", 404, `${baseUrl}/sensorhub/buckets/videos/clips/Lane01/2025-11-12_12-00-00.mp4`, expected, today),
    false,
  );
  // Same-day live clip miss NEVER masked even if today is in expected set
  assert.equal(
    isExpectedHistoricalClipMiss(baseUrl, "GET", 404, `${baseUrl}/sensorhub/buckets/videos/clips/Lane01/2026-12-10_08-00-00.mp4`, new Set<string>([today]), today),
    false,
  );
});
