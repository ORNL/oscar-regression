import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import test from "node:test";
import {
  ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT,
  ACADEMY_INFRA_CONTAINERS,
  ACADEMY_SPLASH_PHASES,
  MAX_PRESENCE_PARTICIPANTS,
  assessAcademyCapacityRejection,
  assessAcademyResetRecovery,
  assessAcademySplashTransition,
  assessAcademyTenantIsolation,
  assessAcademyZeroResidue,
  assessPresenceSecurityChecks,
  assessSharedPresenceTeardown,
  assessSharedSandboxPresenceSnapshot,
  hasSandboxPresenceFeature,
  isSameOriginAcademyPath,
  isV430Release,
  normalizeAndDeduplicateParticipants,
  parseAcademyDockerResidueInventory,
} from "../src/academy-oracles.js";
import {
  ALL_SCENARIOS,
  assertMutationAllowed,
  loadConfig,
  requiresRemoteSuiteLease,
  suiteReporterSecrets,
} from "../src/config.js";
import {RunReporter} from "../src/reporter.js";
import {EXECUTION_PHASES, PHASED_SCENARIOS} from "../src/scenarios/phases.js";
import {academyMultiTenant} from "../src/scenarios/academy-multi-tenant.js";
import type {ScenarioRunnerHost} from "../src/scenarios/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

const baseEnvironment = {
  OSCAR_BASE_URL: "https://192.0.2.10",
  OSCAR_USERNAME: "admin",
  OSCAR_PASSWORD: "test-only-password",
  OSCAR_TEST_TARGET_ACK: "192.0.2.10",
  RPM_EMULATOR_URL: "http://192.0.2.20:8000",
  RPM_EMULATOR_TARGET_ACK: "192.0.2.20",
  TEST_RPM_ID: "rpm-50",
  TEST_LANE_LABEL: "Lane50",
  RPM_LANE_MAPPING_ACK: "rpm-50:Lane50",
  OPERATIONAL_VIEW_WORKFLOW: "disabled",
  STORAGE_WORKFLOW: "disabled",
};

const envExampleNames = [...readFileSync(resolve(REPO_ROOT, ".env.example"), "utf8")
  .matchAll(/^(?:#\s*)?([A-Z][A-Z0-9_]*)=/gm)]
  .map((match) => match[1])
  .filter((name): name is string => Boolean(name));

function withEnvironment(values: Record<string, string>, operation: () => void): void {
  const names = [...new Set([...envExampleNames, ...Object.keys(values)])];
  const original = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = "";
  Object.assign(process.env, values);
  try {
    operation();
  } finally {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("ACADEMY_WORKFLOW defaults to disabled (fail-safe) and rejects misconfiguration", () => {
  withEnvironment(baseEnvironment, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.academyWorkflow, "disabled");
    assert.equal(cfg.academyBaseUrl, undefined);
    assert.equal(cfg.academyAccessCode, undefined);
    assert.equal(cfg.academyMaxSessions, 2);
    assert.equal(cfg.academySshTarget, undefined);
    assert.equal(cfg.academyAgentCheck, false);
  });

  // Disabled-by-default even when explicit scenario is selected: never requires operational SSH lease
  withEnvironment(baseEnvironment, () => {
    const cfg = loadConfig(["--profile", "smoke", "--scenario", "academy-multi-tenant"]);
    assert.equal(cfg.academyWorkflow, "disabled");
    assert.ok(cfg.scenarioFilter.has("academy-multi-tenant"));
    assert.equal(requiresRemoteSuiteLease(cfg), false);
    assert.doesNotThrow(() => assertMutationAllowed(cfg));
  });

  // Invalid workflow values rejected
  for (const badMode of ["auto", "required", "true", "on", "maybe"]) {
    withEnvironment({...baseEnvironment, ACADEMY_WORKFLOW: badMode}, () => {
      assert.throws(() => loadConfig([]), /ACADEMY_WORKFLOW must be disabled or enabled/);
    });
  }

  // Enabled requires ACADEMY_BASE_URL
  withEnvironment({...baseEnvironment, ACADEMY_WORKFLOW: "enabled"}, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_WORKFLOW=enabled requires ACADEMY_BASE_URL/);
  });

  // Non-HTTPS, embedded credentials, and same-origin as OSCAR_BASE_URL are rejected
  withEnvironment({
    ...baseEnvironment,
    ACADEMY_WORKFLOW: "enabled",
    ACADEMY_BASE_URL: "http://127.0.0.1:8445",
  }, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_BASE_URL must use https/);
  });

  withEnvironment({
    ...baseEnvironment,
    ACADEMY_WORKFLOW: "enabled",
    ACADEMY_BASE_URL: "https://trainee:secret@academy.example.test",
  }, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_BASE_URL must not include embedded credentials/);
  });

  withEnvironment({
    ...baseEnvironment,
    ACADEMY_WORKFLOW: "enabled",
    ACADEMY_BASE_URL: "https://192.0.2.10:443/",
  }, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_BASE_URL must not have the same origin as OSCAR_BASE_URL/);
  });

  // Distinct port on same host (e.g. :8445 vs :443) or loopback :8445 is explicitly allowed
  withEnvironment({
    ...baseEnvironment,
    ACADEMY_WORKFLOW: "enabled",
    ACADEMY_BASE_URL: "https://127.0.0.1:8445/",
    ACADEMY_ACCESS_CODE: "CLASS-2026-ALPHA-CODE",
    ACADEMY_MAX_SESSIONS: "4",
    ACADEMY_AGENT_CHECK: "true",
  }, () => {
    const cfg = loadConfig(["--profile", "smoke", "--scenario", "academy-multi-tenant"]);
    assert.equal(cfg.academyWorkflow, "enabled");
    assert.equal(cfg.academyBaseUrl, "https://127.0.0.1:8445");
    assert.equal(cfg.academyAccessCode, "CLASS-2026-ALPHA-CODE");
    assert.equal(cfg.academyMaxSessions, 4);
    assert.equal(cfg.academySshTarget, undefined);
    assert.equal(cfg.academyAgentCheck, true);
    assert.equal(requiresRemoteSuiteLease(cfg), false);
    assert.doesNotThrow(() => assertMutationAllowed(cfg));
  });

  // ACADEMY_SSH_TARGET enables ACADEMY_AGENT_CHECK by default unless explicitly false
  withEnvironment({
    ...baseEnvironment,
    ACADEMY_WORKFLOW: "enabled",
    ACADEMY_BASE_URL: "https://academy.example.test",
    ACADEMY_SSH_TARGET: "oscar@198.51.100.12",
  }, () => {
    const cfg = loadConfig(["--profile", "smoke", "--scenario", "academy-multi-tenant"]);
    assert.equal(cfg.academySshTarget, "oscar@198.51.100.12");
    assert.equal(cfg.academyAgentCheck, true);
  });

  withEnvironment({
    ...baseEnvironment,
    ACADEMY_WORKFLOW: "enabled",
    ACADEMY_BASE_URL: "https://academy.example.test",
    ACADEMY_SSH_TARGET: "oscar@198.51.100.12",
    ACADEMY_AGENT_CHECK: "false",
  }, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.academyAgentCheck, false);
  });

  // Bounds and injection guards
  for (const badMax of ["0", "65", "-1", "2x"]) {
    withEnvironment({...baseEnvironment, ACADEMY_MAX_SESSIONS: badMax}, () => {
      assert.throws(() => loadConfig([]), /ACADEMY_MAX_SESSIONS/);
    });
  }
  withEnvironment({...baseEnvironment, ACADEMY_SSH_TARGET: "-oProxyCommand=evil"}, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_SSH_TARGET/);
  });
  withEnvironment({...baseEnvironment, ACADEMY_ACCESS_CODE: "bad\ncode"}, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_ACCESS_CODE must not contain control characters/);
  });
  withEnvironment({...baseEnvironment, ACADEMY_AGENT_CHECK: "sometimes"}, () => {
    assert.throws(() => loadConfig([]), /ACADEMY_AGENT_CHECK must be true or false/);
  });
});

test("ACADEMY_ACCESS_CODE is included in suiteReporterSecrets and redacted across RunReporter outputs", () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "oscar-academy-redact-"));
  try {
    withEnvironment({
      ...baseEnvironment,
      ACADEMY_WORKFLOW: "enabled",
      ACADEMY_BASE_URL: "https://academy.example.test",
      ACADEMY_ACCESS_CODE: "ULTRA-SECRET-CLASS-CODE-9876",
    }, () => {
      const cfg = loadConfig(["--profile", "smoke", "--scenario", "academy-multi-tenant"]);
      const secrets = suiteReporterSecrets(cfg);
      assert.ok(secrets.includes("ULTRA-SECRET-CLASS-CODE-9876"));

      const reporter = new RunReporter("academy-redact-test", tempRoot, secrets, {
        suiteVersion: "1.1.0",
        suiteGitCommit: "0".repeat(40),
        profile: cfg.profile,
        scenarioFilter: [...cfg.scenarioFilter],
        nodeVersion: process.version,
        platform: process.platform,
        architecture: process.arch,
        browser: "chromium",
        oscarBaseUrl: cfg.oscarBaseUrl,
        oscarBuildLabel: "4.3.0-test",
        rpmEmulatorUrl: cfg.rpmEmulatorUrl,
        emulatorBuildLabel: "test",
        testRpmId: cfg.testRpmId,
        testLaneLabel: cfg.testLaneLabel,
        expectedLaneCount: cfg.expectedLaneCount,
        expectedCameraCount: cfg.expectedCameraCount,
        operationalViewWorkflow: cfg.operationalViewWorkflow,
        oscarLaneConfigPath: cfg.oscarLaneConfigPath,
        eventUuidWorkflow: cfg.eventUuidWorkflow,
        alarmTransferCameraWorkflow: cfg.alarmTransferCameraWorkflow,
        academyWorkflow: cfg.academyWorkflow,
        ...(cfg.academyBaseUrl ? {academyBaseUrl: cfg.academyBaseUrl} : {}),
        academyMaxSessions: cfg.academyMaxSessions,
        storageWorkflow: cfg.storageWorkflow,
        storageExpectedRelease: cfg.storageExpectedRelease,
        storageBackupWorkflow: cfg.storageBackupWorkflow,
        storageBackupMode: cfg.storageBackupMode,
        storageProbeTimeoutMs: cfg.storageProbeTimeoutMs,
        storageRestoreProbeTimeoutMs: cfg.storageRestoreProbeTimeoutMs,
        remoteMetricsExpected: false,
      });
      reporter.outcome(
        "academy-multi-tenant",
        "multi-tenant-boot",
        "redaction probe",
        "https://academy.example.test",
        "redacts access code",
        "code=ULTRA-SECRET-CLASS-CODE-9876",
        "correct",
        10,
      );
      const finalized = reporter.finalize(new Date());
      for (const file of ["run.json", "functional-results.csv", "summary.md", "junit.xml"]) {
        const text = readFileSync(join(finalized.outputDir, file), "utf8");
        assert.ok(!text.includes("ULTRA-SECRET-CLASS-CODE-9876"), `${file} leaked ACADEMY_ACCESS_CODE`);
      }
    });
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
});

test("v4.3.0 release gating and feature-detection cleanly skip v4.2.0 builds lacking presence", () => {
  assert.equal(isV430Release("4.2.0"), false);
  assert.equal(isV430Release("4.2.9"), false);
  assert.equal(isV430Release("4.3.0-rc.1"), true);
  assert.equal(isV430Release("4.3.0"), true);
  assert.equal(isV430Release("4.4.0"), true);

  assert.equal(hasSandboxPresenceFeature({sandboxMode: false}), false);
  assert.equal(hasSandboxPresenceFeature({sandboxMode: true}), false);
  assert.equal(hasSandboxPresenceFeature({sandboxMode: true, presence: null}), false);
  assert.equal(
    hasSandboxPresenceFeature({
      sandboxMode: true,
      presence: {sessionMode: "shared", activeBrowsers: 1, activeUsers: 1, participants: [], ttlSeconds: 45},
    }),
    true,
  );

  assert.equal(isSameOriginAcademyPath("/_academy/api/session"), true);
  assert.equal(isSameOriginAcademyPath("/_academy/starting"), true);
  assert.equal(isSameOriginAcademyPath("https://evil.example/_academy/api/session"), false);
  assert.equal(isSameOriginAcademyPath("//evil.example/_academy/api/session"), false);
  assert.equal(isSameOriginAcademyPath("/sensorhub/oscar/sandbox"), false);
  assert.equal(isSameOriginAcademyPath(null), false);
});

test("shared sandbox presence oracle validates participant deduplication, counts, truncation, and spoof rejection", () => {
  // Valid 2-browser, 1-user shared presence
  const okSingleUser = assessSharedSandboxPresenceSnapshot(
    {
      sandboxMode: true,
      sessionMode: "shared",
      presence: {
        sessionMode: "shared",
        activeBrowsers: 2,
        activeUsers: 1,
        participants: [{username: "admin", browserCount: 2, activeTrack: "operator"}],
        truncatedParticipants: 0,
        ttlSeconds: 45,
      },
    },
    {expectedMinBrowsers: 2, expectedUsername: "admin", forbiddenUsernames: ["spoofed-evil-admin"]},
  );
  assert.equal(okSingleUser.passed, true, okSingleUser.summary);

  // Valid 3-browser, 2-user shared presence
  const okTwoUsers = assessSharedSandboxPresenceSnapshot(
    {
      sandboxMode: true,
      sessionMode: "shared",
      presence: {
        sessionMode: "shared",
        activeBrowsers: 3,
        activeUsers: 2,
        participants: [
          {username: "admin", browserCount: 2, activeTrack: "operator"},
          {username: "operator2", browserCount: 1, activeTrack: "supervisor"},
        ],
        truncatedParticipants: 0,
        ttlSeconds: 45,
      },
    },
    {expectedMinBrowsers: 2, expectedUsername: "admin"},
  );
  assert.equal(okTwoUsers.passed, true, okTwoUsers.summary);

  // Valid truncated participant list (> 8 distinct users capped at MAX_PRESENCE_PARTICIPANTS)
  const tenUsers = Array.from({length: MAX_PRESENCE_PARTICIPANTS}, (_, idx) => ({
    username: `user-${String(idx + 1).padStart(2, "0")}`,
    browserCount: 1,
    activeTrack: "operator",
  }));
  const okTruncated = assessSharedSandboxPresenceSnapshot(
    {
      sandboxMode: true,
      sessionMode: "shared",
      presence: {
        sessionMode: "shared",
        activeBrowsers: 12,
        activeUsers: 10,
        participants: tenUsers,
        truncatedParticipants: 2,
        ttlSeconds: 45,
      },
    },
    {expectedMinBrowsers: 2},
  );
  assert.equal(okTruncated.passed, true, okTruncated.summary);

  // Participant deduplication catches duplicate usernames
  const dupNorm = normalizeAndDeduplicateParticipants([
    {username: "admin", browserCount: 1, activeTrack: "operator"},
    {username: "admin", browserCount: 1, activeTrack: "operator"},
  ]);
  assert.deepEqual(dupNorm.duplicateUsernames, ["admin"]);
  assert.equal(dupNorm.distinctUsers, 1);
  assert.equal(dupNorm.totalBrowsers, 2);

  const badDup = assessSharedSandboxPresenceSnapshot(
    {
      sandboxMode: true,
      sessionMode: "shared",
      presence: {
        sessionMode: "shared",
        activeBrowsers: 2,
        activeUsers: 1,
        participants: [
          {username: "admin", browserCount: 1, activeTrack: "operator"},
          {username: "admin", browserCount: 1, activeTrack: "operator"},
        ],
        truncatedParticipants: 0,
        ttlSeconds: 45,
      },
    },
    {expectedMinBrowsers: 2, expectedUsername: "admin"},
  );
  assert.equal(badDup.passed, false);
  assert.match(badDup.summary, /duplicate participants/);

  // Spoofed username & wrong sessionMode fail closed
  const badSpoof = assessSharedSandboxPresenceSnapshot(
    {
      sandboxMode: true,
      sessionMode: "dedicated",
      presence: {
        sessionMode: "dedicated",
        activeBrowsers: 2,
        activeUsers: 2,
        participants: [
          {username: "admin", browserCount: 1},
          {username: "spoofed-evil-admin", browserCount: 1},
        ],
        truncatedParticipants: 0,
        ttlSeconds: 45,
      },
    },
    {expectedMinBrowsers: 2, expectedUsername: "admin", forbiddenUsernames: ["spoofed-evil-admin"]},
  );
  assert.equal(badSpoof.passed, false);
  assert.match(badSpoof.summary, /forbidden spoofed username/);
  assert.match(badSpoof.summary, /sessionMode=shared/);
});

test("presence security and teardown oracles enforce CSRF 403, tabId 400, server-derived username, operational :443 403, and badge hide", () => {
  const secPass = assessPresenceSecurityChecks({
    missingCsrfStatus: 403,
    invalidTabIdStatus: 400,
    spoofPostStatus: 200,
    spoofSnapshot: {
      sessionMode: "shared",
      activeBrowsers: 2,
      activeUsers: 1,
      participants: [{username: "admin", browserCount: 2, activeTrack: "operator"}],
      truncatedParticipants: 0,
      ttlSeconds: 45,
    },
    expectedUsername: "admin",
    spoofedUsername: "spoofed-evil-admin",
    operationalActiveStatus: 200,
    operationalActiveBody: {sandboxMode: false},
    operationalPresencePostStatus: 403,
  });
  assert.equal(secPass.passed, true, secPass.summary);

  const secFail = assessPresenceSecurityChecks({
    missingCsrfStatus: 200,
    invalidTabIdStatus: 200,
    spoofPostStatus: 200,
    spoofSnapshot: {
      participants: [{username: "spoofed-evil-admin", browserCount: 1}],
    },
    expectedUsername: "admin",
    spoofedUsername: "spoofed-evil-admin",
    operationalActiveStatus: 200,
    operationalActiveBody: {sandboxMode: false, presence: {activeBrowsers: 0}},
    operationalPresencePostStatus: 200,
  });
  assert.equal(secFail.passed, false);
  assert.ok(secFail.failures.length >= 5, `expected >= 5 failures, got ${secFail.failures.length}`);

  const teardownOk = assessSharedPresenceTeardown({
    activeBrowsersAfterClose: 1,
    badgeHiddenAfterClose: true,
    alertHiddenAfterClose: true,
  });
  assert.equal(teardownOk.passed, true, teardownOk.summary);

  const teardownFail = assessSharedPresenceTeardown({
    activeBrowsersAfterClose: 2,
    badgeHiddenAfterClose: false,
    alertHiddenAfterClose: false,
  });
  assert.equal(teardownFail.passed, false);
  assert.equal(teardownFail.failures.length, 3);
});

test("Academy splash transition, tenant isolation, capacity rejection, and reset recovery oracles enforce all v4.3.0 invariants", () => {
  const bootOk = assessAcademySplashTransition({
    observedPhases: [...ACADEMY_SPLASH_PHASES],
    landedPathname: "/",
    activeStatus: {
      sandboxMode: true,
      academyMode: true,
      sessionMode: "dedicated",
      academyOwner: "trainee-a",
      idleTtlMinutes: 30,
      academyControlBase: "/_academy/api/session",
      presence: {sessionMode: "dedicated", activeBrowsers: 1, activeUsers: 1, participants: [], ttlSeconds: 45},
    },
    academyBadgeVisible: true,
    sharedPresenceBadgeVisible: false,
    expectedOwner: "trainee-a",
  });
  assert.equal(bootOk.passed, true, bootOk.summary);

  const bootBad = assessAcademySplashTransition({
    observedPhases: ["starting_oscar", "queued", "bogus_phase"],
    landedPathname: "/_academy/login",
    activeStatus: {
      sandboxMode: true,
      academyMode: false,
      sessionMode: "shared",
      academyOwner: "trainee-b",
      academyControlBase: "https://evil.example/_academy/api/session",
    },
    academyBadgeVisible: false,
    sharedPresenceBadgeVisible: true,
    expectedOwner: "trainee-a",
  });
  assert.equal(bootBad.passed, false);
  assert.ok(bootBad.failures.length >= 6);

  const isoOk = assessAcademyTenantIsolation({
    userAGammaDelta: 1,
    userAOccupancyDelta: 1,
    userATrack: "supervisor",
    userAEventLogHasAlarm: true,
    userBGammaDelta: 0,
    userBOccupancyDelta: 0,
    userBTrack: "operator",
    userBLeakedObservationIds: [],
  });
  assert.equal(isoOk.passed, true, isoOk.summary);

  const isoBad = assessAcademyTenantIsolation({
    userAGammaDelta: 1,
    userAOccupancyDelta: 1,
    userATrack: "supervisor",
    userAEventLogHasAlarm: true,
    userBGammaDelta: 1,
    userBOccupancyDelta: 1,
    userBTrack: "supervisor",
    userBLeakedObservationIds: ["obs-1|2026-12-06T00:00:00Z"],
  });
  assert.equal(isoBad.passed, false);
  assert.equal(isoBad.failures.length, 4);

  const capOk = assessAcademyCapacityRejection({
    httpStatus: 503,
    retryAfterHeader: "10",
    statusPayload: {
      academyMode: true,
      status: "capacity_full",
      activeSessions: 2,
      maxSessions: 2,
      retryAfterSeconds: 10,
    },
    pageText: "Academy capacity reached\nActive sessions: 2 / 2",
    expectedMaxSessions: 2,
    existingUsersHealthy: true,
  });
  assert.equal(capOk.passed, true, capOk.summary);

  const capLocalizedOk = assessAcademyCapacityRejection({
    httpStatus: 503,
    retryAfterHeader: "5",
    pageText: "Εξαντλήθηκε η χωρητικότητα του Academy",
    expectedMaxSessions: 2,
    existingUsersHealthy: true,
  });
  assert.equal(capLocalizedOk.passed, true, capLocalizedOk.summary);

  const capBad = assessAcademyCapacityRejection({
    httpStatus: 200,
    retryAfterHeader: "not-a-number",
    statusPayload: {status: "starting", activeSessions: 1, maxSessions: 4},
    pageText: "Starting",
    expectedMaxSessions: 2,
    existingUsersHealthy: false,
  });
  assert.equal(capBad.passed, false);
  assert.ok(capBad.failures.length >= 5);

  const resetOk = assessAcademyResetRecovery({
    sawStartingSplashOrRedirect: true,
    sawLoginPromptAfterReset: false,
    recoveredPathname: "/",
    activeStatusAfterReset: {
      sandboxMode: true,
      academyMode: true,
      sessionMode: "dedicated",
      activeTrack: "operator",
    },
    preResetObservationIdsRemaining: 0,
    userBStillHealthy: true,
  });
  assert.equal(resetOk.passed, true, resetOk.summary);

  const resetBad = assessAcademyResetRecovery({
    sawStartingSplashOrRedirect: false,
    sawLoginPromptAfterReset: true,
    recoveredPathname: "/_academy/login",
    activeStatusAfterReset: {
      sandboxMode: true,
      academyMode: true,
      sessionMode: "dedicated",
      activeTrack: "supervisor",
    },
    preResetObservationIdsRemaining: 2,
    userBStillHealthy: false,
  });
  assert.equal(resetBad.passed, false);
  assert.equal(resetBad.failures.length, 6);
});

test("zero-residue Docker inventory parser & oracle allow infra containers/networks while failing on any trainee residue", () => {
  assert.ok(ACADEMY_INFRA_CONTAINERS.has("oscar-academy-proxy"));
  assert.ok(ACADEMY_INFRA_CONTAINERS.has("oscar-academy-tunnel"));
  assert.match(ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT, /---CONTAINERS---/);
  assert.match(ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT, /---VOLUMES---/);
  assert.match(ACADEMY_DOCKER_INVENTORY_SHELL_SCRIPT, /---NETWORKS---/);

  const cleanOutput = [
    "---CONTAINERS---",
    "oscar-gateway",
    "oscar-oscar",
    "oscar-postgres",
    "oscar-academy-proxy",
    "oscar-academy-tunnel",
    "---VOLUMES---",
    "oscar_oscar_state",
    "oscar_postgres_data",
    "---NETWORKS---",
    "bridge",
    "oscar_academy_edge_net",
    "oscar_default",
  ].join("\n");
  const cleanInventory = parseAcademyDockerResidueInventory(cleanOutput);
  assert.equal(cleanInventory.containers.length, 5);
  assert.equal(cleanInventory.volumes.length, 2);
  assert.equal(cleanInventory.networks.length, 3);
  const cleanResult = assessAcademyZeroResidue(cleanInventory);
  assert.equal(cleanResult.passed, true, cleanResult.summary);

  const dirtyOutput = [
    "---CONTAINERS---",
    "oscar-academy-proxy",
    "oscar-academy-oscar-a1b2c3d4e5f6",
    "oscar-academy-pg-a1b2c3d4e5f6",
    "---VOLUMES---",
    "oscar_academy_state_a1b2c3d4e5f6",
    "oscar_academy_pg_a1b2c3d4e5f6",
    "---NETWORKS---",
    "oscar_academy_edge_net",
    "oscar_academy_s_a1b2c3d4e5f6",
  ].join("\n");
  const dirtyInventory = parseAcademyDockerResidueInventory(dirtyOutput);
  const dirtyResult = assessAcademyZeroResidue(dirtyInventory);
  assert.equal(dirtyResult.passed, false);
  assert.equal(dirtyResult.failures.length, 3);
  assert.match(dirtyResult.summary, /oscar-academy-oscar-a1b2c3d4e5f6/);
  assert.match(dirtyResult.summary, /oscar_academy_state_a1b2c3d4e5f6/);
  assert.match(dirtyResult.summary, /oscar_academy_s_a1b2c3d4e5f6/);
});

test("scenario registration and static wiring enforce v4.3.0 Part A feature-detection and Part B opt-in gates", () => {
  assert.ok(ALL_SCENARIOS.includes("academy-multi-tenant"));
  assert.ok(PHASED_SCENARIOS.has("academy-multi-tenant"));
  const sandboxPhase = EXECUTION_PHASES.find((phase) => phase.phase === "ephemeral-sandbox");
  assert.ok(sandboxPhase?.scenarios.includes("training-sandbox"));
  assert.ok(sandboxPhase?.scenarios.includes("academy-multi-tenant"));

  const partASource = readFileSync(
    join(REPO_ROOT, "src/scenarios/sandbox-webrelay-federation.ts"),
    "utf8",
  );
  assert.match(partASource, /hasSandboxPresenceFeature/);
  assert.match(partASource, /navbar-sandbox-presence-badge/);
  assert.match(partASource, /coach-shared-presence-alert/);
  assert.match(partASource, /\/sensorhub\/oscar\/sandbox\/presence/);

  const partBSource = readFileSync(
    join(REPO_ROOT, "src/scenarios/academy-multi-tenant.ts"),
    "utf8",
  );
  assert.match(partBSource, /academyWorkflow === "disabled"/);
  assert.match(partBSource, /navbar-academy-session-badge/);
  assert.match(partBSource, /academy-reset-session-btn/);
  assert.match(partBSource, /academy-end-session-btn/);
  assert.match(partBSource, /academy-confirm-action-btn/);
  assert.match(partBSource, /\/_academy\/starting/);
  assert.match(partBSource, /\/_academy\/ended/);
});

test("academyMultiTenant scenario fails safe and skips cleanly without touching browser when ACADEMY_WORKFLOW=disabled", async () => {
  const skippedCalls: Array<{scenario: string; reason: string}> = [];
  let browserTouched = false;
  const mockHost = {
    config: {
      academyWorkflow: "disabled",
      academyBaseUrl: undefined,
      academyMaxSessions: 2,
      academyAgentCheck: false,
    },
    browser: {
      playwrightBrowser() {
        browserTouched = true;
        throw new Error("browser should never be touched when ACADEMY_WORKFLOW=disabled");
      },
    },
    skip(meta: {scenario: string}, reason: string) {
      skippedCalls.push({scenario: meta.scenario, reason});
    },
  } as unknown as ScenarioRunnerHost;

  await academyMultiTenant.call(mockHost);
  assert.equal(browserTouched, false);
  assert.equal(skippedCalls.length, 1);
  assert.equal(skippedCalls[0]?.scenario, "academy-multi-tenant");
  assert.match(skippedCalls[0]?.reason ?? "", /ACADEMY_WORKFLOW=disabled/);
});

