import test from "node:test";
import assert from "node:assert/strict";
import {readdirSync, readFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {assertMutationAllowed, loadConfig, requiresRemoteSuiteLease} from "../src/config.js";
import {
  EXECUTION_PHASES,
  PHASED_SCENARIOS,
  WINDOWS_ACCEPTANCE_SCENARIOS,
  includesStorageLifecycleByDefault,
  isMutatingProfile,
} from "../src/scenarios/phases.js";
import {assessGlobalActiveAlarmBanner} from "../src/subsystem-diagnostics.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

function withTempEnv<T>(overrides: Record<string, string | undefined>, fn: () => T): T {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const BASE_ENV: Record<string, string | undefined> = {
  OSCAR_BASE_URL: "https://192.0.2.10",
  OSCAR_USERNAME: "admin",
  OSCAR_PASSWORD: "secret",
  OSCAR_TEST_TARGET_ACK: "192.0.2.10",
  RPM_EMULATOR_URL: "http://192.0.2.20:8080",
  RPM_EMULATOR_TARGET_ACK: "192.0.2.20",
  RPM_LANE_MAPPING_ACK: "rpm-50:Lane50",
  OSCAR_SSH_TARGET: "tester@192.0.2.10",
  OSCAR_RELEASE_DIR: "/srv/oscar/4.1.2",
  OSCAR_STORAGE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|/srv/oscar/4.1.2|DISPOSABLE-STORAGE",
  OPERATIONAL_VIEW_WORKFLOW: "disabled",
  STORAGE_WORKFLOW: "",
  OSCAR_FAIL_FAST_PHASE: "",
};

test("Wave 3 profiles: candidate-fast and windows-acceptance load with proper safety gates and defaults", () => {
  withTempEnv(BASE_ENV, () => {
    const cf = loadConfig(["--profile", "candidate-fast", "--fail-fast-phase"]);
    assert.equal(cf.profile, "candidate-fast");
    assert.equal(cf.failFastPhase, true);
    assert.equal(isMutatingProfile(cf.profile), true);
    assert.equal(includesStorageLifecycleByDefault(cf.profile), false);
    assert.equal(requiresRemoteSuiteLease(cf), true);
    assert.doesNotThrow(() => assertMutationAllowed(cf));

    const win = loadConfig(["--profile", "windows-acceptance"]);
    assert.equal(win.profile, "windows-acceptance");
    assert.equal(win.storageWorkflow, "disabled");
    assert.equal(isMutatingProfile(win.profile), false);
    assert.equal(requiresRemoteSuiteLease(win), false);
    assert.doesNotThrow(() => assertMutationAllowed(win));
  });
});

test("Wave 3 modularization: src/scenarios/ decomposes monolith cleanly and covers every phased scenario", () => {
  const barrel = readFileSync(join(REPO_ROOT, "src/scenarios.ts"), "utf8").trim().split("\n");
  assert.ok(barrel.length <= 20, `src/scenarios.ts should be a thin barrel (got ${barrel.length} lines)`);

  const dir = join(REPO_ROOT, "src/scenarios");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts")).sort();
  assert.ok(files.length >= 10, `expected >= 10 modular files under src/scenarios/ (got ${files.length})`);
  for (const file of files) {
    const lines = readFileSync(join(dir, file), "utf8").split("\n").length;
    assert.ok(lines <= 3_500, `src/scenarios/${file} exceeds 3,500-line modular limit (${lines} lines)`);
  }

  assert.equal(EXECUTION_PHASES.length, 4);
  assert.deepEqual(EXECUTION_PHASES.map((p) => p.phase), [
    "read-only", "mutating-no-restart", "ephemeral-sandbox", "storage-lifecycle",
  ]);
  for (const requiredScenario of [
    "preflight", "subsystem-diagnostics", "runtime-extensions", "storage-health",
    "rpm-alarms", "adjudication", "training-sandbox", "storage-lifecycle",
  ]) {
    assert.ok(PHASED_SCENARIOS.has(requiredScenario), `missing scenario from EXECUTION_PHASES: ${requiredScenario}`);
  }
  assert.ok(WINDOWS_ACCEPTANCE_SCENARIOS.has("subsystem-diagnostics"));
  assert.ok(WINDOWS_ACCEPTANCE_SCENARIOS.has("runtime-extensions"));
  assert.ok(!WINDOWS_ACCEPTANCE_SCENARIOS.has("storage-lifecycle"));
});

test("GlobalActiveAlarmBanner oracle validates Stage 1 (Watch Live), Stage 2 (Inspect Alarm -> /event-details), and v4.1.2 legacy mode", () => {
  // Stage 1 (v4.1.3+): alarm still completing -> Watch Live only, no Alarm Queue
  const stage1 = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: true,
    openLaneHref: "/lane-view?name=Lane50",
    openQueueBtnVisible: false,
    openEventBtnVisible: false,
    requireEventDetailsMode: true,
    newPageErrors: 0,
  });
  assert.equal(stage1.passed, true, stage1.summary);

  // Stage 2 (v4.1.3+): alarm completed -> switches to Inspect Alarm (/event-details?eventId=...)
  const stage2 = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: false,
    openQueueBtnVisible: false,
    openEventBtnVisible: true,
    openEventHref: "/event-details?eventId=obs123&nodeId=node-1",
    requireEventDetailsMode: true,
    newPageErrors: 0,
  });
  assert.equal(stage2.passed, true, stage2.summary);

  // Stage 2 violation: redundant Alarm Queue button or leftover Watch Live button fails closed
  const badStage2 = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: true,
    openLaneHref: "/lane-view?name=Lane50",
    openQueueBtnVisible: true,
    openQueueHref: "/",
    openEventBtnVisible: true,
    openEventHref: "/event-details?eventId=obs123",
    requireEventDetailsMode: true,
    newPageErrors: 0,
  });
  assert.equal(badStage2.passed, false);
  assert.ok(badStage2.failures.length >= 2);

  // v4.5.7+ post-occupancy multi-pill mode: direct Event Details pills, no Watch Live, Settings toggle hides banner
  const postOccPass = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: false,
    openQueueBtnVisible: false,
    openEventBtnVisible: true,
    openEventHref: "/event-details/?eventId=obs457&nodeId=node-1",
    requireEventDetailsMode: true,
    requirePostOccupancyMultiPillMode: true,
    pillCount: 2,
    settingsTogglePresent: true,
    settingsToggleHidesBanner: true,
    newPageErrors: 0,
  });
  assert.equal(postOccPass.passed, true, postOccPass.summary);
  assert.match(postOccPass.summary, /pills=2/);
  assert.match(postOccPass.summary, /settingsToggle\(present=true,hidesBanner=true\)/);

  // v4.5.7+ violation: legacy Watch Live button or missing/broken Settings toggle fails closed
  const postOccFail = assessGlobalActiveAlarmBanner({
    bannerVisible: true,
    openLaneBtnVisible: true,
    openLaneHref: "/lane-view?name=Lane50",
    openQueueBtnVisible: false,
    openEventBtnVisible: false,
    requireEventDetailsMode: true,
    requirePostOccupancyMultiPillMode: true,
    pillCount: 0,
    settingsTogglePresent: false,
    settingsToggleHidesBanner: false,
    newPageErrors: 0,
  });
  assert.equal(postOccFail.passed, false);
  assert.ok(postOccFail.failures.some((f) => f.includes("Watch Live")));
  assert.ok(postOccFail.failures.some((f) => f.includes("toggle-alarm-banner")));
});
