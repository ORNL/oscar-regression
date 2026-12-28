import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import test from "node:test";
import {
  assessAcademyCapacityGauge,
  assessAcademyCapacityRejection,
  assessAcademyColdStartTiming,
  assessAcademyLiveSeatCounter,
  assessAcademyWaitingRoom,
  assessCertificateSha256Provenance,
  isV464Release,
} from "../src/academy-oracles.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

test("v4.6.4 release gate distinguishes 4.6.3 vs 4.6.4+", () => {
  assert.equal(isV464Release("4.6.3"), false);
  assert.equal(isV464Release("4.6.4-rc.1"), true);
  assert.equal(isV464Release("4.6.4"), true);
  assert.equal(isV464Release("4.7.0"), true);
});

test("assessAcademyCapacityGauge validates multi-resource gauge invariants and catches invalid states", () => {
  const healthy = assessAcademyCapacityGauge({
    effectiveMaxSessions: 4,
    configuredMaxSessions: 8,
    limitingFactor: "ram",
  });
  assert.equal(healthy.passed, true, healthy.summary);

  const exceeding = assessAcademyCapacityGauge({
    effectiveMaxSessions: 10,
    configuredMaxSessions: 4,
    limitingFactor: "configured",
  });
  assert.equal(exceeding.passed, false);
  assert.match(exceeding.summary, /exceeded configuredMaxSessions/);

  const badFactor = assessAcademyCapacityGauge({
    effectiveMaxSessions: 2,
    configuredMaxSessions: 2,
    limitingFactor: "magic",
  });
  assert.equal(badFactor.passed, false);
  assert.match(badFactor.summary, /unexpected limitingFactor/);
});

test("assessAcademyWaitingRoom enforces FIFO queue position and blocks raw MiB leaks in public HTML", () => {
  const cleanWaiting = assessAcademyWaitingRoom({
    statusPayload: {
      status: "capacity_full",
      activeSessions: 2,
      maxSessions: 2,
      effectiveMaxSessions: 2,
      queuePosition: 1,
      waitingCount: 2,
    },
    pageText: "Academy capacity reached\nYou are #1 in line (2 waiting). Seats in use: 2 / 2.",
  });
  assert.equal(cleanWaiting.passed, true, cleanWaiting.summary);

  const leaky = assessAcademyWaitingRoom({
    statusPayload: {
      status: "capacity_full",
      queuePosition: 1,
      waitingCount: 1,
    },
    pageText: "Academy capacity reached: only 1240 MiB free on host",
  });
  assert.equal(leaky.passed, false);
  assert.match(leaky.summary, /leaked internal host MiB/);

  const missingQueue = assessAcademyWaitingRoom({
    statusPayload: {
      status: "capacity_full",
      queuePosition: 0,
      waitingCount: 0,
    },
    pageText: "Academy capacity reached",
  });
  assert.equal(missingQueue.passed, false);
  assert.equal(missingQueue.failures.length, 2);
});

test("assessAcademyCapacityRejection respects clamped effectiveMaxSessions cleanly", () => {
  const clamped = assessAcademyCapacityRejection({
    httpStatus: 503,
    retryAfterHeader: "10",
    statusPayload: {
      status: "capacity_full",
      activeSessions: 2,
      maxSessions: 2,
      configuredMaxSessions: 4,
      effectiveMaxSessions: 2,
      limitingFactor: "ram",
      queuePosition: 1,
      waitingCount: 1,
    },
    pageText: "Academy capacity reached",
    expectedMaxSessions: 4,
    existingUsersHealthy: true,
  });
  assert.equal(clamped.passed, true, clamped.summary);
});

test("assessAcademyLiveSeatCounter parses Seats in use X / Y and catches overflows", () => {
  const ok = assessAcademyLiveSeatCounter({
    visible: true,
    text: "Seats in use: 2 / 4",
    expectedMinActive: 2,
    expectedEffectiveMax: 4,
  });
  assert.equal(ok.passed, true, ok.summary);

  const overflow = assessAcademyLiveSeatCounter({
    visible: true,
    text: "Seats in use: 5 / 4",
    expectedMinActive: 2,
    expectedEffectiveMax: 4,
  });
  assert.equal(overflow.passed, false);
  assert.match(overflow.summary, /> effective max/);
});

test("assessCertificateSha256Provenance verifies 64-hex header digest matches PDF fingerprint", () => {
  const digest = "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0";
  const ok = assessCertificateSha256Provenance({
    headerDigest: digest,
    extractedPdfText: `TRAINING SANDBOX — NON-OPERATIONAL | SHA-256: ${digest.slice(0, 16)}\nDigest: sha256:${digest}`,
  });
  assert.equal(ok.passed, true, ok.summary);

  const mismatch = assessCertificateSha256Provenance({
    headerDigest: digest,
    extractedPdfText: "TRAINING SANDBOX — NON-OPERATIONAL | SHA-256: 0000000000000000",
  });
  assert.equal(mismatch.passed, false);
  assert.match(mismatch.summary, /missing SHA-256 prefix/);
});

test("assessAcademyColdStartTiming formats and bounds cold-start telemetry", () => {
  const fast = assessAcademyColdStartTiming({userABootSec: 18.4, userBBootSec: 21.7});
  assert.equal(fast.passed, true, fast.summary);
  assert.match(fast.summary, /userA=18\.40s,userB=21\.70s/);

  const tooSlow = assessAcademyColdStartTiming({userABootSec: 300, userBBootSec: 12, maxAllowedBootSec: 240});
  assert.equal(tooSlow.passed, false);
});

test("v4.6.4 scenarios wire capacity gauge, waiting room, seat counter, SHA-256 certificate, and specialty drills", () => {
  const academySrc = readFileSync(join(REPO_ROOT, "src/scenarios/academy-multi-tenant.ts"), "utf8");
  const sandboxSrc = readFileSync(join(REPO_ROOT, "src/scenarios/sandbox-webrelay-federation.ts"), "utf8");

  assert.match(academySrc, /assessAcademyCapacityGauge/);
  assert.match(academySrc, /assessAcademyWaitingRoom/);
  assert.match(academySrc, /assessAcademyLiveSeatCounter/);
  assert.match(academySrc, /assessAcademyColdStartTiming/);
  assert.match(sandboxSrc, /assessCertificateSha256Provenance/);
  assert.match(sandboxSrc, /v464-ups-health-mystery-drills/);
  assert.match(sandboxSrc, /training-inject-ups_on_battery/);
  assert.match(sandboxSrc, /training-inject-seed_health_demo/);
  assert.match(sandboxSrc, /training-inject-mystery_triage/);
});
