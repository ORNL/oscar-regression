import assert from "node:assert/strict";
import test from "node:test";
import {ALL_SCENARIOS, assertMutationAllowed, loadConfig, requiresRemoteSuiteLease} from "../src/config.js";
import {EXECUTION_PHASES, PHASED_SCENARIOS, WINDOWS_ACCEPTANCE_SCENARIOS} from "../src/scenarios/phases.js";
import {resolveMockWebRelayHost} from "../src/scenarios/sandbox-webrelay-federation.js";
import {
  assessStoppedHostContainerQuiescence,
  buildWindowsStartDeploymentCommand,
  buildWindowsStopQuiescenceCommand,
  classifyQuiescenceContainer,
  isActiveContainerState,
  parseDockerEventsJsonLines,
  parseDockerLabels,
  parseDockerPsJsonLines,
  parseWindowsStopQuiescenceOutput,
  WINDOWS_STOP_BRIDGE_PROJECTS,
  type HostContainerQuiescenceSnapshot,
} from "../src/windows-stop-quiescence.js";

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

const BASE_WINDOWS_ENV: Record<string, string | undefined> = {
  OSCAR_BASE_URL: "https://192.0.2.10",
  OSCAR_USERNAME: "admin",
  OSCAR_PASSWORD: "secret",
  OSCAR_TEST_TARGET_ACK: "192.0.2.10",
  RPM_EMULATOR_URL: "http://192.0.2.20:8000",
  RPM_EMULATOR_TARGET_ACK: "192.0.2.20",
  RPM_LANE_MAPPING_ACK: "rpm-50:Lane50",
  OSCAR_SSH_TARGET: "tester@192.0.2.10",
  OSCAR_RELEASE_DIR: "C:\\oscar\\4.3.7",
  OSCAR_STORAGE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|C:\\oscar\\4.3.7|DISPOSABLE-STORAGE",
  OPERATIONAL_VIEW_WORKFLOW: "disabled",
  STORAGE_WORKFLOW: "disabled",
  WINDOWS_STOP_QUIESCENCE_WORKFLOW: undefined,
  WINDOWS_STOP_QUIESCENCE_WINDOW_MS: undefined,
};

test("parseDockerLabels, parseDockerPsJsonLines, parseDockerEventsJsonLines, and classifyQuiescenceContainer identify primary, bridge, and unrelated containers", () => {
  assert.deepEqual(
    parseDockerLabels("com.docker.compose.project=oscar,com.docker.compose.service=gateway"),
    {"com.docker.compose.project": "oscar", "com.docker.compose.service": "gateway"},
  );

  const psOut = [
    JSON.stringify({
      ID: "aaa111",
      Names: "oscar-gateway-1",
      Image: "oscar-gateway:4.3.7",
      State: "exited",
      Status: "Exited (0) 4 seconds ago",
      Labels: "com.docker.compose.project=oscar,com.docker.compose.service=gateway",
    }),
    JSON.stringify({
      ID: "bbb222",
      Names: "friendly_helper",
      Image: "oscar:4.3.7",
      State: "running",
      Status: "Up 1 second",
      Labels: "com.docker.compose.project=oscar-host-admin-bridge",
    }),
    JSON.stringify({
      ID: "ccc333",
      Names: "unrelated-grafana",
      Image: "grafana/grafana:latest",
      State: "running",
      Status: "Up 2 days",
      Labels: "com.docker.compose.project=monitoring",
    }),
  ].join("\n");

  const parsed = parseDockerPsJsonLines(psOut);
  assert.equal(parsed.length, 3);
  assert.equal(classifyQuiescenceContainer(parsed[0]!), "primary-oscar");
  assert.equal(classifyQuiescenceContainer(parsed[1]!), "windows-bridge");
  assert.equal(classifyQuiescenceContainer(parsed[2]!), "unrelated");
  assert.equal(isActiveContainerState("running"), true);
  assert.equal(isActiveContainerState("restarting"), true);
  assert.equal(isActiveContainerState("created"), true);
  assert.equal(isActiveContainerState("exited"), false);
  assert.equal(isActiveContainerState("dead"), false);

  for (const bridge of WINDOWS_STOP_BRIDGE_PROJECTS) {
    assert.equal(classifyQuiescenceContainer({composeProject: bridge}), "windows-bridge");
    assert.equal(classifyQuiescenceContainer({name: `${bridge}-ephemeral-1`}), "windows-bridge");
  }

  const eventsOut = JSON.stringify({
    Action: "start",
    id: "bbb222",
    time: 1765200005,
    Actor: {
      ID: "bbb222",
      Attributes: {
        name: "ephemeral-bridge",
        "com.docker.compose.project": "oscar-usb-backup",
      },
    },
  });
  const events = parseDockerEventsJsonLines(eventsOut);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.action, "start");
  assert.equal(events[0]!.composeProject, "oscar-usb-backup");
  assert.equal(events[0]!.timeMs, 1765200005000);
});

test("assessStoppedHostContainerQuiescence passes steady stopped primary stack and catches running/flapping containers and all 4 Windows bridge spawns (ORNL/oscar#234)", () => {
  const stoppedSnapshots = (count = 5): HostContainerQuiescenceSnapshot[] =>
    Array.from({length: count}, (_, i) => ({
      capturedAtMs: 1_765_200_000_000 + i * 5_000,
      containers: [
        {id: "gw1", name: "oscar-gateway-1", state: "exited", composeProject: "oscar", composeService: "gateway"},
        {id: "app1", name: "oscar-oscar-1", state: "exited", composeProject: "oscar", composeService: "oscar"},
        {id: "pg1", name: "oscar-postgres-1", state: "exited", composeProject: "oscar", composeService: "postgres"},
        // Unrelated non-OSCAR host container may remain running without causing false failures.
        {id: "other1", name: "dev-redis", state: "running", composeProject: "dev-tools"},
      ],
    }));

  const clean = assessStoppedHostContainerQuiescence({
    stopCommandExitCode: 0,
    observationWindowMs: 20_000,
    snapshots: stoppedSnapshots(5),
    dockerEvents: [],
    restartSucceeded: true,
  });
  assert.equal(clean.passed, true);
  assert.deepEqual(clean.runningPrimaryContainers, []);
  assert.deepEqual(clean.spawnedBridgeContainers, []);
  assert.deepEqual(clean.flappingContainers, []);
  assert.match(clean.summary, /stopExit=0; window=20000ms; snapshots=5; activePrimary=0; flapping=0; spawnedBridges=0; restartOk=true/);

  // Primary container still running after oscar.bat stop -> FAIL
  const stillRunningSnaps = stoppedSnapshots(4);
  stillRunningSnaps[0]!.containers = [
    ...stillRunningSnaps[0]!.containers.slice(0, 2),
    {id: "pg1", name: "oscar-postgres-1", state: "running", composeProject: "oscar", composeService: "postgres"},
  ];
  const runningFail = assessStoppedHostContainerQuiescence({
    stopCommandExitCode: 0,
    observationWindowMs: 15_000,
    snapshots: stillRunningSnaps,
    restartSucceeded: true,
  });
  assert.equal(runningFail.passed, false);
  assert.ok(runningFail.runningPrimaryContainers.some((item) => item.includes("postgres(running@sample#0)")));
  assert.ok(runningFail.flappingContainers.some((item) => item.includes("postgres:running->exited@sample#1")));

  // Exact ORNL/oscar#234 flashing signature: exited -> running -> exited across idle polls
  const flapSnaps = stoppedSnapshots(4);
  flapSnaps[2]!.containers = [
    {id: "gw1", name: "oscar-gateway-1", state: "exited", composeProject: "oscar", composeService: "gateway"},
    {id: "app1", name: "oscar-oscar-1", state: "restarting", composeProject: "oscar", composeService: "oscar"},
    {id: "pg1", name: "oscar-postgres-1", state: "exited", composeProject: "oscar", composeService: "postgres"},
  ];
  const flapFail = assessStoppedHostContainerQuiescence({
    stopCommandExitCode: 0,
    observationWindowMs: 15_000,
    snapshots: flapSnaps,
    restartSucceeded: true,
  });
  assert.equal(flapFail.passed, false);
  assert.ok(flapFail.runningPrimaryContainers.some((item) => item.includes("oscar(restarting@sample#2)")));
  assert.ok(flapFail.flappingContainers.some((item) => item.includes("oscar:exited->restarting@sample#2")));

  // Every Windows bridge helper spawning either in a snapshot OR in docker events fails cleanly
  for (const bridge of WINDOWS_STOP_BRIDGE_PROJECTS) {
    const bridgeSnaps = stoppedSnapshots(3);
    bridgeSnaps[1]!.containers = [
      ...bridgeSnaps[1]!.containers,
      {id: `br-${bridge}`, name: `ephemeral-${bridge}`, state: "running", composeProject: bridge},
    ];
    const snapFail = assessStoppedHostContainerQuiescence({
      stopCommandExitCode: 0,
      observationWindowMs: 10_000,
      snapshots: bridgeSnaps,
      restartSucceeded: true,
    });
    assert.equal(snapFail.passed, false, `expected snapshot spawn of ${bridge} to fail`);
    assert.ok(snapFail.spawnedBridgeContainers.some((s) => s.includes(bridge)));

    // Sub-second --rm bridge container caught via docker events between snapshots
    const eventFail = assessStoppedHostContainerQuiescence({
      stopCommandExitCode: 0,
      observationWindowMs: 10_000,
      snapshots: stoppedSnapshots(3),
      dockerEvents: [
        {action: "create", containerId: `ev-${bridge}`, containerName: "elated_euler", composeProject: bridge},
        {action: "start", containerId: `ev-${bridge}`, containerName: "elated_euler", composeProject: bridge},
      ],
      restartSucceeded: true,
    });
    assert.equal(eventFail.passed, false, `expected docker event spawn of ${bridge} to fail`);
    assert.ok(eventFail.spawnedBridgeContainers.some((s) => s.includes(`${bridge}:event(create)`)));
  }

  // Non-zero stop exit, too few snapshots, short window, or failed restart fails
  assert.equal(
    assessStoppedHostContainerQuiescence({
      stopCommandExitCode: 1,
      observationWindowMs: 20_000,
      snapshots: stoppedSnapshots(4),
      restartSucceeded: true,
    }).passed,
    false,
  );
  assert.equal(
    assessStoppedHostContainerQuiescence({
      stopCommandExitCode: 0,
      observationWindowMs: 20_000,
      snapshots: stoppedSnapshots(2),
      restartSucceeded: true,
    }).passed,
    false,
  );
  assert.equal(
    assessStoppedHostContainerQuiescence({
      stopCommandExitCode: 0,
      observationWindowMs: 2_000,
      snapshots: stoppedSnapshots(4),
      restartSucceeded: true,
    }).passed,
    false,
  );
  assert.equal(
    assessStoppedHostContainerQuiescence({
      stopCommandExitCode: 0,
      observationWindowMs: 20_000,
      snapshots: stoppedSnapshots(4),
      restartSucceeded: false,
    }).passed,
    false,
  );
});

test("buildWindowsStopQuiescenceCommand, buildWindowsStartDeploymentCommand, and parseWindowsStopQuiescenceOutput round-trip cleanly", () => {
  const stopCmd = buildWindowsStopQuiescenceCommand("C:\\oscar\\4.3.7", {windowMs: 15_000, pollIntervalMs: 2_000});
  assert.match(stopCmd, /^powershell -NoProfile -NonInteractive -EncodedCommand [A-Za-z0-9+/=]+$/);
  const decodedStop = Buffer.from(stopCmd.split(" ").at(-1)!, "base64").toString("utf16le");
  assert.match(decodedStop, /oscar\.bat/);
  assert.match(decodedStop, /docker ps --all --no-trunc --format/);
  assert.match(decodedStop, /docker events --since/);

  const startCmd = buildWindowsStartDeploymentCommand("C:\\oscar\\4.3.7");
  const decodedStart = Buffer.from(startCmd.split(" ").at(-1)!, "base64").toString("utf16le");
  assert.match(decodedStart, /oscar\.bat.*start/s);

  // Rejects POSIX paths
  assert.throws(() => buildWindowsStopQuiescenceCommand("/opt/oscar/4.3.7"), /Expected canonical Windows release directory/);
  assert.throws(() => buildWindowsStartDeploymentCommand("/opt/oscar/4.3.7"), /Expected canonical Windows release directory/);

  const rawOutput = [
    "__STOP_EXIT__\t0",
    "__SNAPSHOT__\t1765200000000",
    JSON.stringify({ID: "gw1", Names: "oscar-gateway-1", State: "exited", Labels: "com.docker.compose.project=oscar,com.docker.compose.service=gateway"}),
    "__SNAPSHOT__\t1765200005000",
    JSON.stringify({ID: "gw1", Names: "oscar-gateway-1", State: "exited", Labels: "com.docker.compose.project=oscar,com.docker.compose.service=gateway"}),
    "__SNAPSHOT__\t1765200010000",
    JSON.stringify({ID: "gw1", Names: "oscar-gateway-1", State: "exited", Labels: "com.docker.compose.project=oscar,com.docker.compose.service=gateway"}),
    "__WINDOW_MS__\t10025",
    "__EVENTS__",
    "__END__",
  ].join("\n");

  const parsed = parseWindowsStopQuiescenceOutput(rawOutput);
  assert.equal(parsed.stopCommandExitCode, 0);
  assert.equal(parsed.observationWindowMs, 10_025);
  assert.equal(parsed.snapshots.length, 3);
  assert.equal(parsed.dockerEvents?.length, 0);
  assert.equal(assessStoppedHostContainerQuiescence({...parsed, restartSucceeded: true}).passed, true);
});

test("WINDOWS_STOP_QUIESCENCE_WORKFLOW defaults to disabled and enforces Windows disposable safety interlocks", () => {
  assert.ok(ALL_SCENARIOS.includes("windows-stop-quiescence"));
  assert.ok(PHASED_SCENARIOS.has("windows-stop-quiescence"));
  const phase4 = EXECUTION_PHASES.find((p) => p.phase === "storage-lifecycle");
  assert.ok(phase4?.scenarios.includes("windows-stop-quiescence"));
  assert.ok(!WINDOWS_ACCEPTANCE_SCENARIOS.has("windows-stop-quiescence"));

  // Default disabled: never disrupts standard Linux or windows-acceptance runs
  withTempEnv(BASE_WINDOWS_ENV, () => {
    const cfg = loadConfig(["--profile", "windows-acceptance"]);
    assert.equal(cfg.windowsStopQuiescenceWorkflow, "disabled");
    assert.equal(cfg.windowsStopQuiescenceWindowMs, 20_000);
    assert.equal(requiresRemoteSuiteLease(cfg), false);
    assert.doesNotThrow(() => assertMutationAllowed(cfg));
  });

  // Required mode on disposable Windows host with matching DISPOSABLE-STORAGE ACK passes and holds lease
  withTempEnv({
    ...BASE_WINDOWS_ENV,
    WINDOWS_STOP_QUIESCENCE_WORKFLOW: "required",
    WINDOWS_STOP_QUIESCENCE_WINDOW_MS: "15000",
  }, () => {
    const cfg = loadConfig(["--profile", "windows-acceptance", "--scenario", "windows-stop-quiescence"]);
    assert.equal(cfg.windowsStopQuiescenceWorkflow, "required");
    assert.equal(cfg.windowsStopQuiescenceWindowMs, 15_000);
    assert.equal(requiresRemoteSuiteLease(cfg), true);
    assert.doesNotThrow(() => assertMutationAllowed(cfg));
  });

  // Required mode on Linux path or missing ACK is refused
  withTempEnv({
    ...BASE_WINDOWS_ENV,
    OSCAR_RELEASE_DIR: "/opt/oscar/4.3.7",
    OSCAR_STORAGE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|/opt/oscar/4.3.7|DISPOSABLE-STORAGE",
    WINDOWS_STOP_QUIESCENCE_WORKFLOW: "required",
  }, () => {
    const cfg = loadConfig(["--profile", "windows-acceptance", "--scenario", "windows-stop-quiescence"]);
    assert.throws(() => assertMutationAllowed(cfg), /requires OSCAR_SSH_TARGET and a Windows OSCAR_RELEASE_DIR/);
  });

  withTempEnv({
    ...BASE_WINDOWS_ENV,
    OSCAR_STORAGE_TARGET_ACK: "",
    WINDOWS_STOP_QUIESCENCE_WORKFLOW: "required",
  }, () => {
    const cfg = loadConfig(["--profile", "windows-acceptance", "--scenario", "windows-stop-quiescence"]);
    assert.throws(() => assertMutationAllowed(cfg), /OSCAR_STORAGE_TARGET_ACK must exactly equal/);
  });

  // Auto mode on Linux path passes config validation cleanly without requiring Windows target or lease
  withTempEnv({
    ...BASE_WINDOWS_ENV,
    OSCAR_RELEASE_DIR: "/opt/oscar/4.3.7",
    OSCAR_STORAGE_TARGET_ACK: "",
    WINDOWS_STOP_QUIESCENCE_WORKFLOW: "auto",
  }, () => {
    const cfg = loadConfig(["--profile", "windows-acceptance", "--scenario", "windows-stop-quiescence"]);
    assert.equal(requiresRemoteSuiteLease(cfg), false);
    assert.doesNotThrow(() => assertMutationAllowed(cfg));
  });
});

test("resolveMockWebRelayHost honors MOCK_WEBRELAY_HOST override and falls back cleanly when unset", async () => {
  let outboundCalls = 0;
  const resolveOutbound = async (host: string) => {
    outboundCalls++;
    return `detected-for-${host}`;
  };

  assert.equal(
    await resolveMockWebRelayHost("198.51.100.10", resolveOutbound, {MOCK_WEBRELAY_HOST: "  198.51.100.1  "}),
    "198.51.100.1",
  );
  assert.equal(outboundCalls, 0);

  assert.equal(
    await resolveMockWebRelayHost("198.51.100.10", resolveOutbound, {}),
    "detected-for-198.51.100.10",
  );
  assert.equal(outboundCalls, 1);

  assert.equal(
    await resolveMockWebRelayHost("portal.example.test", resolveOutbound, {MOCK_WEBRELAY_HOST: "   "}),
    "detected-for-portal.example.test",
  );
  assert.equal(outboundCalls, 2);
});
