import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import test from "node:test";
import {loadConfig} from "../src/config.js";
import {isOsc40PlusRelease} from "../src/storage-oracles.js";
import {DIAGNOSTICS_ENDPOINTS} from "../src/subsystem-diagnostics.js";
import {isV420Release} from "../src/v420-analytics-and-admin.js";
import {
  assessCommandStatusBrinAndZeroSpill,
  assessGelato44StorageProbe,
  assessHostIpcBindMount,
  assessN42NginxAndZeroBaseUrlErrors,
  assessNationalStatisticsRefreshLatency,
  assessScadaHostHealthUi,
  assessShardedBucketAndMediaV2DualRead,
  assessWindowsGelatoRuntime,
  buildLinuxGelato44ReadOnlyProbeScript,
  buildWindowsGelatoRuntimeProbeCommand,
  findBaseUrlConsoleErrors,
  findNginxClientTempWarnings,
  inspectExplainJsonForMaterializeOrSpill,
  isRetainedMediaV1EventKey,
  isRetainedMediaV2EventKey,
  isV440Release,
  isYearMonthShardedKey,
  parseNginxSizeBytes,
  parseWindowsGelatoRuntimeProbeOutput,
  stripYearMonthPrefix,
  V440_COMMANDSTATUS_BRIN_INDEX_NAME,
  V440_GATEWAY_MIN_CLIENT_BODY_BUFFER_BYTES,
  V440_HOST_HEALTH_ENDPOINT,
  V440_HOST_IPC_ROOT,
  V440_NATIONAL_STATS_MAX_REFRESH_MS,
  V440_SCADA_METRIC_TESTIDS,
  validateHostHealthScadaPayload,
  type HostIpcBindMountProbe,
} from "../src/scada-runtime-oracles.js";

function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => T): T {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const STREAMING_DIRECT_JOIN_PLAN = [
  {
    Plan: {
      "Node Type": "Limit",
      Plans: [
        {
          "Node Type": "Sort",
          "Sort Space Type": "Memory",
          Plans: [
            {
              "Node Type": "Nested Loop",
              "Join Type": "Left",
              Plans: [
                {
                  "Node Type": "Bitmap Heap Scan",
                  "Relation Name": "commandstatus",
                  Plans: [
                    {
                      "Node Type": "Bitmap Index Scan",
                      "Index Name": "commandstatus_reporttime_brin_idx",
                    },
                  ],
                },
                {
                  "Node Type": "Index Scan",
                  "Relation Name": "cmd",
                  "Index Name": "cmd_pkey",
                },
              ],
            },
          ],
        },
      ],
    },
  },
];

const HEALTHY_HOST_IPC_PROBE: HostIpcBindMountProbe = {
  hostIpcMounted: true,
  mountType: "bind",
  mountDestination: V440_HOST_IPC_ROOT,
  mountReadWrite: true,
  rootExists: true,
  rootIsDirectory: true,
  rootIsSymlink: false,
  controlDirs: {
    "usb-backup-control": {exists: true, isDirectory: true, isSymlink: false},
    "sandbox-control": {exists: true, isDirectory: true, isSymlink: false},
    "host-admin-control": {exists: true, isDirectory: true, isSymlink: false},
    "update-control": {exists: true, isDirectory: true, isSymlink: false},
  },
  hostAdminStatusHttp: 200,
};

test("STORAGE_EXPECTED_RELEASE=4.4.0 parses cleanly and gates v4.4.0 vs v4.3.x", () => {
  assert.equal(isV440Release("4.4.0"), true);
  assert.equal(isV440Release("4.4.0-rc.1"), true);
  assert.equal(isV440Release("4.4.1"), true);
  assert.equal(isV440Release("4.5.0"), true);
  assert.equal(isV440Release("4.3.9"), false);
  assert.equal(isV440Release("4.0.4"), false);
  assert.equal(isV440Release("3.12.2"), false);
  assert.equal(isOsc40PlusRelease("4.4.0"), true);
  assert.equal(isV420Release("4.4.0"), true);
  assert.equal(DIAGNOSTICS_ENDPOINTS.hostHealth, V440_HOST_HEALTH_ENDPOINT);

  withEnv(
    {
      OSCAR_BASE_URL: "https://portal.example.test",
      OSCAR_TEST_TARGET_ACK: "portal.example.test",
      OSCAR_USERNAME: "admin",
      OSCAR_PASSWORD: "synthetic-test-password",
      RPM_EMULATOR_URL: "http://emu.example.test:8080",
      STORAGE_WORKFLOW: "disabled",
      STORAGE_EXPECTED_RELEASE: "4.4.0",
    },
    () => {
      const cfg = loadConfig(["--profile", "smoke"]);
      assert.equal(cfg.storageExpectedRelease, "4.4.0");
    },
  );
});

test("#259 PG 19 commandstatus BRIN & zero-spill EXPLAIN oracle passes streaming direct-join and rejects Materialize/CTE/disk spill or growing indexes", () => {
  const validPlan = inspectExplainJsonForMaterializeOrSpill(STREAMING_DIRECT_JOIN_PLAN);
  assert.equal(validPlan.valid, true);
  assert.equal(validPlan.hasMaterializeBarrier, false);
  assert.equal(validPlan.hasCteScanBarrier, false);
  assert.equal(validPlan.hasTempDiskSpill, false);

  const ok = assessCommandStatusBrinAndZeroSpill({
    brinIndexPresent: true,
    brinIndexDef:
      "CREATE INDEX commandstatus_reporttime_brin_idx ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range='32')",
    brinIndexBytes: 32_768,
    forbiddenGrowingObsOverlayIndexes: [],
    explainPlan: STREAMING_DIRECT_JOIN_PLAN,
  });
  assert.equal(ok.passed, true, ok.summary);

  // Reject missing BRIN
  assert.equal(
    assessCommandStatusBrinAndZeroSpill({
      brinIndexPresent: false,
      brinIndexDef: "",
      brinIndexBytes: 0,
      forbiddenGrowingObsOverlayIndexes: [],
      explainPlan: STREAMING_DIRECT_JOIN_PLAN,
    }).passed,
    false,
  );

  // Reject forbidden growing index on obs / oscar_obs_overlay
  const growingIdx = assessCommandStatusBrinAndZeroSpill({
    brinIndexPresent: true,
    brinIndexDef:
      "CREATE INDEX commandstatus_reporttime_brin_idx ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range='32')",
    brinIndexBytes: 32_768,
    forbiddenGrowingObsOverlayIndexes: ["oscar_obs_overlay_result_gin_idx"],
    explainPlan: STREAMING_DIRECT_JOIN_PLAN,
  });
  assert.equal(growingIdx.passed, false);
  assert.match(growingIdx.summary, /oscar_obs_overlay_result_gin_idx/);

  // Reject Materialize / matched_cs CTE barrier
  const cteMaterializePlan = [
    {
      Plan: {
        "Node Type": "Hash Join",
        Plans: [
          {"Node Type": "CTE Scan", "CTE Name": "matched_cs"},
          {"Node Type": "Materialize", "Subplan Name": "CTE matched_cs"},
        ],
      },
    },
  ];
  const badPlan = assessCommandStatusBrinAndZeroSpill({
    brinIndexPresent: true,
    brinIndexDef:
      "CREATE INDEX commandstatus_reporttime_brin_idx ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range='32')",
    brinIndexBytes: 32_768,
    forbiddenGrowingObsOverlayIndexes: [],
    explainPlan: cteMaterializePlan,
  });
  assert.equal(badPlan.passed, false);
  assert.match(badPlan.summary, /Materialize|CTE Scan/);

  // Reject Sort Disk spill or Temp Written Blocks > 0
  const diskSpillPlan = [
    {
      Plan: {
        "Node Type": "Sort",
        "Sort Space Type": "Disk",
        "Temp Written Blocks": 4096,
      },
    },
  ];
  assert.equal(
    assessCommandStatusBrinAndZeroSpill({
      brinIndexPresent: true,
      brinIndexDef:
        "CREATE INDEX commandstatus_reporttime_brin_idx ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range='32')",
      brinIndexBytes: 32_768,
      forbiddenGrowingObsOverlayIndexes: [],
      explainPlan: diskSpillPlan,
    }).passed,
    false,
  );
});

test("#255 Sharded YYYY/MM/ bucket & retained-media/v2 dual-read oracle validates sharded keys, dual-read parity, and zero legacy v2 wrappers", () => {
  assert.equal(isYearMonthShardedKey("2026/12/node_event_2026.pdf"), true);
  assert.equal(isYearMonthShardedKey("2026/13/bad-month.pdf"), false);
  assert.equal(isYearMonthShardedKey("flat-report.pdf"), false);
  assert.equal(stripYearMonthPrefix("2026/12/node_event_2026.pdf"), "node_event_2026.pdf");
  assert.equal(stripYearMonthPrefix("flat-report.pdf"), null);

  assert.equal(isRetainedMediaV2EventKey("retained-media/v2/events/2026/12/ZXZ0/bG4/Y20/frame-03.jpg"), true);
  assert.equal(isRetainedMediaV2EventKey("retained-media/v1/events/ZXZ0/lanes/bG4/cameras/Y20/frame-03.jpg"), false);
  assert.equal(isRetainedMediaV1EventKey("retained-media/v1/events/ZXZ0/lanes/bG4/cameras/Y20/frame-03.jpg"), true);

  const ok = assessShardedBucketAndMediaV2DualRead({
    bucketSamples: [
      {
        bucket: "reports",
        shardedKey: "2026/12/oscar_event_20261209.pdf",
        flatKey: "oscar_event_20261209.pdf",
        shardedStatus: 200,
        flatStatus: 200,
        shardedBytes: 42_100,
        flatBytes: 42_100,
      },
      {
        bucket: "adjudication",
        shardedKey: "2026/12/spectrum_1001.n42",
        flatKey: "spectrum_1001.n42",
        shardedStatus: 200,
        flatStatus: 200,
        shardedBytes: 128_000,
        flatBytes: 128_000,
      },
    ],
    dailyfileSliceStatus: 200,
    retainedMediaApiStatus: 200,
    retainedMediaApiAssetCount: 5,
    retainedMediaV2Checked: true,
    retainedMediaV2RootPresent: true,
    retainedMediaV2SymlinkCount: 0,
    retainedMediaV2WrapperDirViolations: 0,
    shardedQueueInvalidShardDirs: 0,
    requireAtLeastOneBucketSample: true,
  });
  assert.equal(ok.passed, true, ok.summary);

  // Reject broken dual-read fallback (404 on flat alias)
  const brokenDualRead = assessShardedBucketAndMediaV2DualRead({
    bucketSamples: [
      {
        bucket: "reports",
        shardedKey: "2026/12/oscar_event_20261209.pdf",
        flatKey: "oscar_event_20261209.pdf",
        shardedStatus: 200,
        flatStatus: 404,
      },
    ],
  });
  assert.equal(brokenDualRead.passed, false);
  assert.match(brokenDualRead.summary, /HTTP 404/);

  // Reject legacy lanes/cameras wrappers or symlinks under retained-media/v2
  assert.equal(
    assessShardedBucketAndMediaV2DualRead({
      bucketSamples: [],
      retainedMediaV2Checked: true,
      retainedMediaV2WrapperDirViolations: 2,
    }).passed,
    false,
  );
  assert.equal(
    assessShardedBucketAndMediaV2DualRead({
      bucketSamples: [],
      retainedMediaV2Checked: true,
      shardedQueueInvalidShardDirs: 1,
    }).passed,
    false,
  );
});

test("#256 Bind-mounted /run/oscar-host-ipc oracle verifies non-symlink bind directories and rejects symlinks or missing subdirs", () => {
  const ok = assessHostIpcBindMount(HEALTHY_HOST_IPC_PROBE, {requireBindMount: true});
  assert.equal(ok.passed, true, ok.summary);

  // Reject symlinked control subdir
  const symlinked = assessHostIpcBindMount(
    {
      ...HEALTHY_HOST_IPC_PROBE,
      controlDirs: {
        ...HEALTHY_HOST_IPC_PROBE.controlDirs,
        "host-admin-control": {exists: true, isDirectory: false, isSymlink: true},
      },
    },
    {requireBindMount: true},
  );
  assert.equal(symlinked.passed, false);
  assert.match(symlinked.summary, /must never be a symlink/);

  // Reject read-only mount or missing bind mount when required
  assert.equal(
    assessHostIpcBindMount({...HEALTHY_HOST_IPC_PROBE, mountReadWrite: false}, {requireBindMount: true}).passed,
    false,
  );
  assert.equal(
    assessHostIpcBindMount(
      {
        ...HEALTHY_HOST_IPC_PROBE,
        hostIpcMounted: false,
        mountType: "",
        mountDestination: "",
      },
      {requireBindMount: true},
    ).passed,
    false,
  );

  // Allow non-mounted legacy container when requireBindMount is false (and zero symlinks)
  assert.equal(
    assessHostIpcBindMount(
      {
        hostIpcMounted: false,
        mountType: "",
        mountDestination: "",
        mountReadWrite: false,
        rootExists: false,
        rootIsDirectory: false,
        rootIsSymlink: false,
        controlDirs: {},
        hostAdminStatusHttp: 200,
      },
      {requireBindMount: false},
    ).passed,
    true,
  );
});

test("#260/#257 Extended SCADA /health telemetry oracle validates Linux additive fields, rejects Linux VHDX clutter, and supports Windows WSL telemetry", () => {
  const linuxPayload = {
    configured: true,
    available: true,
    stale: false,
    osFamily: "linux",
    inodeUsedPct: 14.2,
    inodeUsedCount: 1_200_000,
    inodeTotalCount: 8_450_000,
    maxFlatDirEntries: 2_048,
    backupLastVerifiedAt: "2026-12-09T06:00:00Z",
    backupVerifyPassed: true,
    backupVerifyMessage: "Verified 120 archives",
    containerRuntime: "docker-ce",
    hostWatchdogActive: true,
  };
  const payloadRes = validateHostHealthScadaPayload(linuxPayload);
  assert.equal(payloadRes.valid, true, payloadRes.violations.join("; "));
  assert.ok(payloadRes.presentScadaFields.includes("inodeUsedPct"));
  assert.ok(payloadRes.presentScadaFields.includes("containerRuntime"));
  assert.ok(payloadRes.presentScadaFields.includes("hostWatchdogActive"));

  const linuxUiOk = assessScadaHostHealthUi({
    httpStatus: 200,
    apiPayload: linuxPayload,
    renderedMetricTestIds: [
      V440_SCADA_METRIC_TESTIDS.inodes,
      V440_SCADA_METRIC_TESTIDS.flatDir,
      V440_SCADA_METRIC_TESTIDS.backupVerify,
      V440_SCADA_METRIC_TESTIDS.watchdog,
      V440_SCADA_METRIC_TESTIDS.runtime,
    ],
    visibleHealthPageText: "Host Hardware Health Inode Usage 14.2% Host Watchdog Active Container Runtime Linux Docker CE",
    consoleErrors: [],
    pageErrors: [],
    expectLinuxNoWindowsVhdxClutter: true,
  });
  assert.equal(linuxUiOk.passed, true, linuxUiOk.summary);

  // Reject Windows VHDX clutter rendered on Linux /health
  const linuxVhdxClutter = assessScadaHostHealthUi({
    httpStatus: 200,
    apiPayload: linuxPayload,
    renderedMetricTestIds: [
      V440_SCADA_METRIC_TESTIDS.inodes,
      V440_SCADA_METRIC_TESTIDS.flatDir,
      V440_SCADA_METRIC_TESTIDS.watchdog,
      V440_SCADA_METRIC_TESTIDS.runtime,
      V440_SCADA_METRIC_TESTIDS.wslVhdx,
    ],
    visibleHealthPageText: "WSL 2 Virtual Disk 32.0 GiB",
    consoleErrors: [],
    pageErrors: [],
    expectLinuxNoWindowsVhdxClutter: true,
  });
  assert.equal(linuxVhdxClutter.passed, false);
  assert.match(linuxVhdxClutter.summary, /host-health-metric-wsl-vhdx/);

  // Reject Linux API leaking wslVhdxBytes
  assert.equal(
    validateHostHealthScadaPayload({...linuxPayload, wslVhdxBytes: 1024 * 1024 * 1024}).valid,
    false,
  );

  // Accept Windows host with WSL 2 VHDX / vmmemWsl / Docker backend RSS telemetry
  const windowsPayload = {
    configured: true,
    available: true,
    stale: false,
    osFamily: "windows",
    containerRuntime: "wsl-native",
    wslVhdxBytes: 40_000_000_000,
    wslVhdxSparse: true,
    vmmemWslBytes: 4_000_000_000,
    dockerBackendRssBytes: 256_000_000,
  };
  assert.equal(validateHostHealthScadaPayload(windowsPayload).valid, true);

  // Reject console errors on /health
  assert.equal(
    assessScadaHostHealthUi({
      httpStatus: 200,
      apiPayload: linuxPayload,
      renderedMetricTestIds: [
        V440_SCADA_METRIC_TESTIDS.inodes,
        V440_SCADA_METRIC_TESTIDS.flatDir,
        V440_SCADA_METRIC_TESTIDS.watchdog,
        V440_SCADA_METRIC_TESTIDS.runtime,
      ],
      visibleHealthPageText: "Host Hardware Health",
      consoleErrors: ["TypeError: Cannot read properties of undefined (reading 'baseUrl')"],
      pageErrors: [],
      expectLinuxNoWindowsVhdxClutter: true,
    }).passed,
    false,
  );
});

test("#261 Retired-lane N42, nginx client_body_buffer_size, and zero 503 baseUrl console error oracle", () => {
  assert.equal(parseNginxSizeBytes("512k"), V440_GATEWAY_MIN_CLIENT_BODY_BUFFER_BYTES);
  assert.equal(parseNginxSizeBytes("1m"), 1024 * 1024);
  assert.equal(parseNginxSizeBytes("262144"), 262_144);
  assert.equal(parseNginxSizeBytes("bad"), null);

  assert.equal(
    findBaseUrlConsoleErrors([
      "ordinary warning",
      "TypeError: Cannot read properties of undefined (reading 'baseUrl')",
    ]).length,
    1,
  );
  assert.equal(
    findNginxClientTempWarnings([
      "2026/12/09 10:00:00 [warn] 12#12: *99 a client request body is buffered to a temporary file /tmp/client_temp/0000000001",
    ]).length,
    1,
  );

  const ok = assessN42NginxAndZeroBaseUrlErrors({
    gatewayClientBodyBufferSizeBytes: 512 * 1024,
    nginxLogLines: ["2026/12/09 10:00:00 [notice] 1#1: start worker processes"],
    consoleErrors: [],
    pageErrors: [],
    n42UploadChecked: true,
    n42UploadSucceeded: true,
    n42PersistedOnReload: true,
    retiredLaneN42Checked: true,
    retiredLaneN42Rendered: true,
    retiredLaneN42Http5xxCount: 0,
  });
  assert.equal(ok.passed, true, ok.summary);

  // Reject /tmp/client_temp buffering warning
  assert.equal(
    assessN42NginxAndZeroBaseUrlErrors({
      gatewayClientBodyBufferSizeBytes: 512 * 1024,
      nginxLogLines: ["[warn] a client request body is buffered to a temporary file /tmp/client_temp/0000000007"],
      consoleErrors: [],
    }).passed,
    false,
  );

  // Reject baseUrl undefined error
  assert.equal(
    assessN42NginxAndZeroBaseUrlErrors({
      consoleErrors: ["Unhandled rejection: Cannot read properties of undefined (reading 'baseUrl')"],
    }).passed,
    false,
  );

  // Reject under-sized nginx buffer (< 512k)
  assert.equal(
    assessN42NginxAndZeroBaseUrlErrors({
      gatewayClientBodyBufferSizeBytes: 16 * 1024,
      consoleErrors: [],
    }).passed,
    false,
  );
});

test("#248 National Statistics refresh latency oracle enforces strict < 15 s SLO", () => {
  assert.equal(V440_NATIONAL_STATS_MAX_REFRESH_MS, 15_000);
  const fast = assessNationalStatisticsRefreshLatency({
    commandSubmittedOk: true,
    completed: true,
    renderedExactObservation: true,
    durationMs: 2_850,
    consoleErrors: [],
  });
  assert.equal(fast.passed, true, fast.summary);

  const boundaryPass = assessNationalStatisticsRefreshLatency({
    commandSubmittedOk: true,
    completed: true,
    renderedExactObservation: true,
    durationMs: 14_999,
  });
  assert.equal(boundaryPass.passed, true);

  const boundaryFail = assessNationalStatisticsRefreshLatency({
    commandSubmittedOk: true,
    completed: true,
    renderedExactObservation: true,
    durationMs: 15_000,
  });
  assert.equal(boundaryFail.passed, false);
  assert.match(boundaryFail.summary, /< 15000 ms/);

  const slowFail = assessNationalStatisticsRefreshLatency({
    commandSubmittedOk: true,
    completed: true,
    renderedExactObservation: true,
    durationMs: 22_400,
  });
  assert.equal(slowFail.passed, false);
});

test("Combined scada-storage-health storage probe parser/assessor and static probe/scenario/seeder contracts", () => {
  const combined = assessGelato44StorageProbe(
    {
      commandStatusBrinIndexPresent: true,
      commandStatusBrinIndexDef:
        "CREATE INDEX commandstatus_reporttime_brin_idx ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range='32')",
      commandStatusBrinIndexBytes: 32_768,
      forbiddenGrowingObsOverlayIndexes: [],
      commandStatusExplainPlan: STREAMING_DIRECT_JOIN_PLAN,
      hostIpcMounted: true,
      hostIpcMountType: "bind",
      hostIpcMountDestination: V440_HOST_IPC_ROOT,
      hostIpcMountReadWrite: true,
      hostIpcRootExists: true,
      hostIpcRootIsDirectory: true,
      hostIpcRootIsSymlink: false,
      hostIpcControlDirs: HEALTHY_HOST_IPC_PROBE.controlDirs,
      retainedMediaV2RootPresent: true,
      retainedMediaV2SymlinkCount: 0,
      retainedMediaV2WrapperDirViolations: 0,
      shardedQueueInvalidShardDirs: 0,
      gatewayClientBodyBufferSizeBytes: 512 * 1024,
      gatewayClientTempWarningCount: 0,
    },
    {requireHostIpcBindMount: true, hostAdminStatusHttp: 200},
  );
  assert.equal(combined.passed, true, combined.summary);

  // Static read-only contract on scripts/oscar-storage-regression-probe.sh scada-storage-health
  const probeScript = readFileSync(resolve("scripts/oscar-storage-regression-probe.sh"), "utf8");
  const start = probeScript.indexOf("  scada-storage-health)");
  const end = probeScript.indexOf("  backup-preflight)", start);
  assert.ok(start > 0 && end > start, "missing scada-storage-health probe action");
  const block = probeScript.slice(start, end);
  assert.ok(block.includes(V440_COMMANDSTATUS_BRIN_INDEX_NAME));
  assert.ok(block.includes("EXPLAIN (FORMAT JSON)"));
  assert.ok(block.includes("/run/oscar-host-ipc"));
  assert.ok(block.includes("retained-media/v2"));
  assert.ok(block.includes("client_body_buffer_size"));
  assert.doesNotMatch(block, /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/);

  // Static scenario wiring verification (all version-gated via isV440Release)
  for (const [relPath, requiredToken] of [
    ["src/scenarios/storage.ts", "scada-storage-health"],
    ["src/scenarios/diagnostics.ts", "runGelato44DiagnosticsChecks"],
    ["src/scenarios/scada-and-runtime-diagnostics.ts", "assessScadaHostHealthUi"],
    ["src/scenarios/scada-and-runtime-diagnostics.ts", "assessGelato44StorageProbe"],
    ["src/scenarios/scada-and-runtime-diagnostics.ts", "assessWindowsGelatoRuntime"],
    ["src/scenarios/events-and-reporting.ts", "assessShardedBucketAndMediaV2DualRead"],
    ["src/scenarios/navigation-and-health.ts", "assessNationalStatisticsRefreshLatency"],
    ["src/scenarios/rpm-and-adjudication.ts", "assessN42NginxAndZeroBaseUrlErrors"],
  ] as const) {
    const src = readFileSync(resolve(relPath), "utf8");
    if (relPath !== "src/scenarios/scada-and-runtime-diagnostics.ts") {
      assert.ok(src.includes("isV440Release"), `${relPath} must version-gate v4.4.0 checks with isV440Release`);
    }
    assert.ok(src.includes(requiredToken), `${relPath} missing expected v4.4.0 oracle ${requiredToken}`);
  }

  // Static Invariant #13 ten-year-seeder verification
  const storageLayoutJava = readFileSync(
    resolve("tools/ten-year-seeder/src/org/ornl/oscar/seeder/StorageLayout.java"),
    "utf8",
  );
  assert.ok(storageLayoutJava.includes("retained-media/v2/events/"));
  assert.ok(storageLayoutJava.includes("retained-media/v1/catalog-queue/items/"));
  assert.ok(storageLayoutJava.includes("retained-media/v1/pressure-queue/items/"));

  const pgLoaderJava = readFileSync(
    resolve("tools/ten-year-seeder/src/org/ornl/oscar/seeder/PostgresLoaderAndChurn.java"),
    "utf8",
  );
  assert.ok(pgLoaderJava.includes("CREATE INDEX IF NOT EXISTS commandstatus_reporttime_brin_idx"));
  assert.ok(pgLoaderJava.includes("ON oscar.commandstatus USING brin (reporttime) WITH (pages_per_range = 32)"));

  const eventGenJava = readFileSync(
    resolve("tools/ten-year-seeder/src/org/ornl/oscar/seeder/EventAndBucketsGenerator.java"),
    "utf8",
  );
  assert.doesNotMatch(eventGenJava, /Files\.createLink\s*\(/, "ten-year-seeder must never emit POSIX hardlinks");
});

test("snapshot metadata-stats aggregates both retained-media/v1/events and retained-media/v2/events cleanly", () => {
  const probe = readFileSync(resolve("scripts/oscar-storage-regression-probe.sh"), "utf8");
  const snapStart = probe.indexOf("  snapshot)");
  const marker = "metadata_stats=$(compose exec -T oscar sh -eu -c '\n";
  const scriptStart = probe.indexOf(marker, snapStart);
  assert.ok(scriptStart >= 0, "missing metadata-stats embedded shell");
  const contentStart = scriptStart + marker.length;
  const contentEnd = probe.indexOf("\n    ' metadata-stats)", contentStart);
  assert.ok(contentEnd >= 0, "missing metadata-stats embedded shell terminator");
  const embedded = probe.slice(contentStart, contentEnd);

  const tempRoot = mkdtempSync(resolve(tmpdir(), "oscar-v440-snap-meta-"));
  try {
    const v1 = resolve(tempRoot, "retained-media/v1");
    const v2 = resolve(tempRoot, "retained-media/v2");
    mkdirSync(resolve(v1, "events/ev-legacy/lanes/lane-1/cameras/cam-1"), {recursive: true});
    mkdirSync(resolve(v2, "events/2026/05/ev-v2/lane-1/cam-1"), {recursive: true});
    writeFileSync(resolve(v1, "events/ev-legacy/lanes/lane-1/cameras/cam-1/manifest.json"), "{}");
    writeFileSync(resolve(v1, "events/ev-legacy/lanes/lane-1/cameras/cam-1/frame-01.jpg"), "a");
    writeFileSync(resolve(v2, "events/2026/05/ev-v2/lane-1/cam-1/manifest.json"), "{}");
    writeFileSync(resolve(v2, "events/2026/05/ev-v2/lane-1/cam-1/frame-02.jpg"), "b");
    writeFileSync(resolve(v2, "events/2026/05/ev-v2/lane-1/cam-1/frame-05.jpg"), "c");
    writeFileSync(resolve(v2, "events/2026/05/ev-v2/lane-1/cam-1/.deleted.json"), "{}");

    const rewritten = embedded.replace(
      "root=/var/lib/oscar/files/videos/retained-media/v1",
      `root=${JSON.stringify(v1)}`,
    );
    const actualParts = execFileSync("sh", ["-eu", "-c", rewritten, "metadata-stats"], {
      encoding: "utf8",
    }).trim().split("|");
    assert.equal(actualParts.length, 10);
    assert.equal(actualParts.slice(0, 9).join("|"), "2|3|0|0|0|0|0|1|0");
    assert.ok(Number(actualParts[9]) > 0, `expected fused retainedMediaBytes > 0, got ${actualParts[9]}`);

    // Also verify v2-only deployments (no v1/events directory yet) succeed cleanly under set -eu
    rmSync(resolve(v1, "events"), {recursive: true, force: true});
    const v2OnlyParts = execFileSync("sh", ["-eu", "-c", rewritten, "metadata-stats"], {
      encoding: "utf8",
    }).trim().split("|");
    assert.equal(v2OnlyParts.length, 10);
    assert.equal(v2OnlyParts.slice(0, 9).join("|"), "1|2|0|0|0|0|0|1|0");
    assert.ok(Number(v2OnlyParts[9]) > 0 && Number(v2OnlyParts[9]) < Number(actualParts[9]));
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
});

test("Linux distro osFamily and linux-dockerd runtime enforce zero Windows VHDX clutter", () => {
  const cleanLinux = validateHostHealthScadaPayload({
    configured: true,
    available: true,
    stale: false,
    osFamily: "Ubuntu 26.04.1 LTS",
    containerRuntime: "linux-dockerd",
    inodeUsedPct: 5.2,
    inodeUsedCount: 54_408,
    inodeTotalCount: 1_048_576,
    hostWatchdogActive: false,
  });
  assert.equal(cleanLinux.valid, true, cleanLinux.violations.join(" | "));

  const leakyLinux = validateHostHealthScadaPayload({
    configured: true,
    available: true,
    stale: false,
    osFamily: "Ubuntu 26.04.1 LTS",
    containerRuntime: "linux-dockerd",
    wslVhdxBytes: 1_073_741_824,
  });
  assert.equal(leakyLinux.valid, false);
  assert.ok(leakyLinux.violations.some((v) => v.includes("wslVhdxBytes")));
});

test("buildLinuxGelato44ReadOnlyProbeScript emits valid read-only bash covering #259, #256, #255, and #261", () => {
  const script = buildLinuxGelato44ReadOnlyProbeScript();
  assert.ok(script.includes("commandstatus_reporttime_brin_idx"));
  assert.ok(script.includes("EXPLAIN (FORMAT JSON)"));
  assert.ok(script.includes("/run/oscar-host-ipc"));
  assert.ok(script.includes("retained-media/v2"));
  assert.ok(script.includes("client_body_buffer_size"));
  assert.doesNotMatch(script, /docker\.sock/);
  assert.doesNotMatch(script, /CREATE\s+INDEX|ALTER\s+TABLE|DROP\s+TABLE|DELETE\s+FROM/i);
  assert.doesNotMatch(script, /find\s+"\$v2_root"\s+-xdev\s+-type\s+l/, "must not run unbounded full-tree find on retained-media/v2");
  // Syntax-check with local bash -n
  execFileSync("bash", ["-n"], {input: script, encoding: "utf8"});
});

test("scada-storage-health bounded retained-media/v2 check avoids full-tree walks and detects symlinks and legacy wrappers", () => {
  const extractMediaV2Shell = (source: string, label: string): string => {
    const marker = "media_v2_stats=$(docker exec \"$oscar_cid\" sh -eu -c '\n";
    const start = source.indexOf(marker);
    assert.ok(start >= 0, `missing media_v2_stats shell block in ${label}`);
    const bodyStart = start + marker.length;
    const end = source.indexOf("\n    ')\n", bodyStart);
    const altEnd = source.indexOf("\n')\n", bodyStart);
    const closeIdx = end >= 0 && (altEnd < 0 || end < altEnd) ? end : altEnd;
    assert.ok(closeIdx > bodyStart, `missing media_v2_stats closing quote in ${label}`);
    return source.slice(bodyStart, closeIdx);
  };

  const probeScript = readFileSync(resolve("scripts/oscar-storage-regression-probe.sh"), "utf8");
  const scadaStart = probeScript.indexOf("  scada-storage-health)");
  const scadaEnd = probeScript.indexOf("  backup-preflight)", scadaStart);
  const probeBlock = probeScript.slice(scadaStart, scadaEnd);
  assert.doesNotMatch(probeBlock, /find\s+"\$v2_root"\s+-xdev\s+-mindepth\s+1\s+-printf/, "probe must not walk all Year-10 v2 files");
  assert.doesNotMatch(probeBlock, /find\s+"\$v2_root"\s+-xdev\s+-type\s+l/, "probe must not run unbounded full-tree find on v2");

  const blocks = [
    {label: "buildLinuxGelato44ReadOnlyProbeScript", body: extractMediaV2Shell(buildLinuxGelato44ReadOnlyProbeScript(), "ts")},
    {label: "oscar-storage-regression-probe.sh", body: extractMediaV2Shell(probeBlock, "probe.sh")},
  ];

  const tempRoot = mkdtempSync(resolve(tmpdir(), "oscar-v440-bounded-v2-"));
  try {
    const mediaRoot = resolve(tempRoot, "retained-media");
    const v1 = resolve(mediaRoot, "v1");
    const v2 = resolve(mediaRoot, "v2");
    mkdirSync(resolve(v1, "catalog-queue/items/0a"), {recursive: true});
    mkdirSync(resolve(v1, "pressure-queue/items/ff"), {recursive: true});
    for (const ym of ["2016/12", "2021/06", "2026/11", "2026/12"]) {
      const count = ym === "2026/12" ? 80 : 3;
      for (let i = 0; i < count; i++) {
        const dir = resolve(v2, "events", ym, `ev-${String(i).padStart(4, "0")}`, "lane-01", "cam-01");
        mkdirSync(dir, {recursive: true});
        writeFileSync(resolve(dir, "frame-03.jpg"), "jpeg");
      }
    }

    const runSnippet = (body: string): string => {
      const rewritten = body
        .replace("/var/lib/oscar/files/videos/retained-media/v2", v2)
        .replaceAll("/var/lib/oscar/files/videos/retained-media/v1", v1);
      return execFileSync("sh", ["-eu", "-c", rewritten], {encoding: "utf8"}).trim();
    };

    // 1. Clean multi-year tree passes with 0 symlinks, 0 wrappers, 0 bad queue shards
    for (const {label, body} of blocks) {
      assert.equal(runSnippet(body), "true|0|0|0", `${label} clean tree mismatch`);
    }

    // 2. Fresh event symlink + legacy lanes/cameras wrapper in active month are both caught
    const badEvent = resolve(v2, "events/2026/12/ev-zzzz-bad/lanes/lane-01/cameras/cam-01");
    mkdirSync(badEvent, {recursive: true});
    writeFileSync(resolve(badEvent, "frame-01.jpg"), "jpeg");
    symlinkSync(resolve(badEvent, "frame-01.jpg"), resolve(badEvent, "frame-link.jpg"));
    for (const {label, body} of blocks) {
      const [present, links, wrappers, badQ] = runSnippet(body).split("|");
      assert.equal(present, "true", label);
      assert.ok(Number(links) >= 1, `${label} should detect symlink inside active event`);
      assert.ok(Number(wrappers) >= 2, `${label} should detect legacy lanes/ and cameras/ wrappers`);
      assert.equal(badQ, "0", label);
    }

    // 3. Top-level symlink under retained-media/v2 is caught even after removing badEvent
    rmSync(resolve(v2, "events/2026/12/ev-zzzz-bad"), {recursive: true, force: true});
    symlinkSync(v1, resolve(v2, "escape-link"));
    for (const {label, body} of blocks) {
      const [present, links, wrappers] = runSnippet(body).split("|");
      assert.equal(present, "true", label);
      assert.ok(Number(links) >= 1, `${label} should detect top-level symlink`);
      assert.equal(wrappers, "0", label);
    }
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
});

test("#257 Windows Gelato runtime probe command, parser, and assessor enforce wsl-native hardening and S4U tasks", () => {
  const encoded = buildWindowsGelatoRuntimeProbeCommand("C:\\OSCAR\\oscar-4.4.0");
  assert.ok(encoded.startsWith("powershell -NoProfile -NonInteractive -EncodedCommand "));
  const decoded = Buffer.from(encoded.split("-EncodedCommand ")[1]!, "base64").toString("utf16le");
  assert.ok(decoded.includes("runtime.json"));
  assert.ok(decoded.includes("OSCAR-WslMaintenance"));
  assert.ok(decoded.includes("OSCAR-WSL-BootStart"));
  assert.ok(decoded.includes("SparseFile"));
  assert.ok(decoded.includes("BUILTIN\\USERS"));
  assert.ok(decoded.includes("/etc/wsl.conf"));
  assert.ok(decoded.includes("/etc/docker/daemon.json"));

  const validWslNativeJson = JSON.stringify({
    runtimeJsonPresent: true,
    runtime: "wsl-native",
    wslDistro: "OSCAR-Linux",
    installDir: "C:\\ProgramData\\OSCAR\\wsl\\OSCAR-Linux",
    wslMaintenanceTaskPresent: true,
    wslMaintenanceTaskState: "Ready",
    wslMaintenanceTaskUserId: "LABHOST\\oscar-admin",
    wslBootStartTaskPresent: true,
    wslBootStartTaskState: "Ready",
    wslBootStartTaskUserId: "LABHOST\\oscar-admin",
    vhdxPathPresent: true,
    vhdxSparse: false,
    vhdxUsersAcePresent: false,
    vhdxAclReadError: null,
    wslConfInteropDisabled: true,
    wslConfSystemdEnabled: true,
    dockerDaemonIccFalse: true,
  });
  const parsed = parseWindowsGelatoRuntimeProbeOutput(`noise\n${validWslNativeJson}\n`);
  const passRes = assessWindowsGelatoRuntime({
    ...parsed,
    hostHealthAvailable: true,
    hostHealthContainerRuntime: "windows-wsl-native",
    hostHealthWslVhdxBytes: 24 * 1024 ** 3,
    hostHealthWslVhdxSparse: false,
    hostHealthVmmemWslBytes: 3 * 1024 ** 3,
    renderedMetricTestIds: [
      V440_SCADA_METRIC_TESTIDS.runtime,
      V440_SCADA_METRIC_TESTIDS.wslVhdx,
      V440_SCADA_METRIC_TESTIDS.vmmemWsl,
    ],
  });
  assert.equal(passRes.passed, true, passRes.summary);

  // Rejects SYSTEM principal, unsafe sparse VHDX, BUILTIN\Users ACE, interop enabled, icc=true, and runtime mismatch
  const failRes = assessWindowsGelatoRuntime({
    ...parsed,
    wslMaintenanceTaskUserId: "NT AUTHORITY\\SYSTEM",
    wslBootStartTaskUserId: "SYSTEM",
    vhdxSparse: true,
    vhdxUsersAcePresent: true,
    wslConfInteropDisabled: false,
    dockerDaemonIccFalse: false,
    hostHealthAvailable: true,
    hostHealthContainerRuntime: "windows-docker-desktop",
    hostHealthWslVhdxBytes: 24 * 1024 ** 3,
    hostHealthWslVhdxSparse: true,
    renderedMetricTestIds: [V440_SCADA_METRIC_TESTIDS.runtime],
  });
  assert.equal(failRes.passed, false);
  assert.ok(failRes.failures.some((f) => f.includes("OSCAR-WslMaintenance")));
  assert.ok(failRes.failures.some((f) => f.includes("OSCAR-WSL-BootStart")));
  assert.ok(failRes.failures.some((f) => f.includes("SparseFile")));
  assert.ok(failRes.failures.some((f) => f.includes("BUILTIN\\Users")));
  assert.ok(failRes.failures.some((f) => f.includes("[interop] enabled=false")));
  assert.ok(failRes.failures.some((f) => f.includes("\"icc\": false")));
  assert.ok(failRes.failures.some((f) => f.includes("windows-wsl-native")));
  assert.ok(failRes.failures.some((f) => f.includes(V440_SCADA_METRIC_TESTIDS.wslVhdx)));

  // Clean docker-desktop host passes without demanding OSCAR-Linux VHDX or /etc/wsl.conf
  const ddPass = assessWindowsGelatoRuntime({
    runtimeJsonPresent: false,
    runtime: "docker-desktop",
    wslDistro: "OSCAR-Linux",
    installDir: null,
    wslMaintenanceTaskPresent: true,
    wslMaintenanceTaskState: "Ready",
    wslMaintenanceTaskUserId: "LABHOST\\oscar-admin",
    wslBootStartTaskPresent: false,
    wslBootStartTaskState: null,
    wslBootStartTaskUserId: null,
    vhdxPathPresent: false,
    vhdxSparse: null,
    vhdxUsersAcePresent: null,
    vhdxAclReadError: null,
    wslConfInteropDisabled: null,
    wslConfSystemdEnabled: null,
    dockerDaemonIccFalse: null,
    hostHealthAvailable: true,
    hostHealthContainerRuntime: "windows-docker-desktop",
    hostHealthWslVhdxBytes: 42 * 1024 ** 3,
    hostHealthWslVhdxSparse: true,
    hostHealthVmmemWslBytes: 4 * 1024 ** 3,
    renderedMetricTestIds: [
      V440_SCADA_METRIC_TESTIDS.runtime,
      V440_SCADA_METRIC_TESTIDS.wslVhdx,
      V440_SCADA_METRIC_TESTIDS.vmmemWsl,
    ],
  });
  assert.equal(ddPass.passed, true, ddPass.summary);
});

test("Windows metrics & stop-quiescence SSH commands route docker through OSCAR-Linux when runtime.json is wsl-native", async () => {
  const {buildWindowsOscarMetricsCommand, buildWindowsEncodedDockerCommand} = await import("../src/metrics.js");
  const {buildWindowsStopQuiescenceCommand} = await import("../src/windows-stop-quiescence.js");

  for (const cmd of [
    buildWindowsOscarMetricsCommand(),
    buildWindowsEncodedDockerCommand(["docker ps"]),
    buildWindowsStopQuiescenceCommand("C:\\oscar\\4.4.0\\oscar-4.4.0"),
  ]) {
    assert.match(cmd, /^powershell -NoProfile -NonInteractive -EncodedCommand [A-Za-z0-9+/=]+$/);
    const decoded = Buffer.from(cmd.split(" ").at(-1)!, "base64").toString("utf16le");
    assert.ok(decoded.includes("OSCAR\\runtime.json"), "missing runtime.json lookup");
    assert.ok(decoded.includes("$rtObj.runtime -eq 'wsl-native'"), "missing runtime.json .runtime check");
    assert.ok(decoded.includes("wsl-native"), "missing wsl-native branch");
    assert.ok(decoded.includes("wsl.exe -d $script:OscarWslDistro -u root -- docker"), "missing wsl.exe -u root docker routing");
    assert.ok(decoded.includes("^[A-Za-z0-9._-]{1,64}$"), "missing distro name validation");
  }

  // Verify buildWindowsOscarMetricsCommand batches wsl-native Docker inspection into one wsl.exe call
  const metricsDecoded = Buffer.from(buildWindowsOscarMetricsCommand().split(" ").at(-1)!, "base64").toString("utf16le");
  assert.ok(
    metricsDecoded.includes("if ($script:OscarDockerMode -eq 'wsl-native')"),
    "expected wsl-native single-call batch branch in metrics command",
  );
  assert.ok(
    metricsDecoded.includes("base64 -d | sh"),
    "expected base64-encoded shell batch in wsl-native metrics command",
  );
});

test("#271 assessWindowsGelatoRuntime validates wslVhdxExt4UsedBytes and wslVhdxSlackBytes", () => {
  const okRes = assessWindowsGelatoRuntime({
    runtimeJsonPresent: true,
    runtime: "wsl-native",
    wslDistro: "OSCAR-Linux",
    installDir: "C:\\oscar\\4.4.3\\oscar-4.4.3",
    wslMaintenanceTaskPresent: true,
    wslMaintenanceTaskState: "Ready",
    wslMaintenanceTaskUserId: "LABHOST\\oscar-admin",
    wslBootStartTaskPresent: true,
    wslBootStartTaskState: "Running",
    wslBootStartTaskUserId: "LABHOST\\oscar-admin",
    vhdxPathPresent: true,
    vhdxSparse: false,
    vhdxUsersAcePresent: false,
    vhdxAclReadError: null,
    wslConfInteropDisabled: true,
    wslConfSystemdEnabled: true,
    dockerDaemonIccFalse: true,
    hostHealthAvailable: true,
    hostHealthContainerRuntime: "windows-wsl-native",
    hostHealthWslVhdxBytes: 88 * 1024 ** 3,
    hostHealthWslVhdxSparse: false,
    hostHealthWslVhdxExt4UsedBytes: 24 * 1024 ** 3,
    hostHealthWslVhdxSlackBytes: 64 * 1024 ** 3,
    hostHealthVmmemWslBytes: 4 * 1024 ** 3,
  });
  assert.equal(okRes.passed, true, okRes.failures.join(" | "));

  const badExt4 = assessWindowsGelatoRuntime({
    runtimeJsonPresent: true,
    runtime: "wsl-native",
    wslDistro: "OSCAR-Linux",
    installDir: "C:\\oscar\\4.4.3\\oscar-4.4.3",
    wslMaintenanceTaskPresent: true,
    wslMaintenanceTaskState: "Ready",
    wslMaintenanceTaskUserId: "LABHOST\\oscar-admin",
    wslBootStartTaskPresent: true,
    wslBootStartTaskState: "Running",
    wslBootStartTaskUserId: "LABHOST\\oscar-admin",
    vhdxPathPresent: true,
    vhdxSparse: false,
    vhdxUsersAcePresent: false,
    vhdxAclReadError: null,
    wslConfInteropDisabled: true,
    wslConfSystemdEnabled: true,
    dockerDaemonIccFalse: true,
    hostHealthAvailable: true,
    hostHealthContainerRuntime: "windows-wsl-native",
    hostHealthWslVhdxBytes: 88 * 1024 ** 3,
    hostHealthWslVhdxSparse: false,
    hostHealthWslVhdxExt4UsedBytes: 0,
    hostHealthWslVhdxSlackBytes: -5,
    hostHealthVmmemWslBytes: 4 * 1024 ** 3,
  });
  assert.equal(badExt4.passed, false);
  assert.ok(badExt4.failures.some((f) => f.includes("wslVhdxExt4UsedBytes")));
});

test("#274 validateHostHealthScadaPayload & assessScadaHostHealthUi enforce WSL guest maintenance hygiene", () => {
  const winValid = validateHostHealthScadaPayload({
    configured: true,
    available: true,
    stale: false,
    osFamily: "Windows",
    containerRuntime: "windows-wsl-native",
    wslVhdxBytes: 24 * 1024 ** 3,
    wslVhdxSparse: false,
    wslGuestRebootRequired: true,
    wslGuestPendingSecurityUpdates: 3,
    wslGuestLastPatchedAt: "2026-12-01T12:00:00Z",
  });
  assert.equal(winValid.valid, true, winValid.violations.join(" | "));

  const winInvalid = validateHostHealthScadaPayload({
    configured: true,
    available: true,
    stale: false,
    osFamily: "Windows",
    containerRuntime: "windows-wsl-native",
    wslGuestRebootRequired: "yes",
    wslGuestPendingSecurityUpdates: -2,
    wslGuestLastPatchedAt: "not-a-timestamp",
  });
  assert.equal(winInvalid.valid, false);
  assert.ok(winInvalid.violations.some((v) => v.includes("wslGuestRebootRequired")));
  assert.ok(winInvalid.violations.some((v) => v.includes("wslGuestPendingSecurityUpdates")));
  assert.ok(winInvalid.violations.some((v) => v.includes("wslGuestLastPatchedAt")));

  const linuxLeak = validateHostHealthScadaPayload({
    configured: true,
    available: true,
    stale: false,
    osFamily: "Linux",
    containerRuntime: "linux-dockerd",
    wslGuestRebootRequired: false,
  });
  assert.equal(linuxLeak.valid, false);
  assert.ok(linuxLeak.violations.some((v) => v.includes("wslGuestRebootRequired")));

  const linuxCardLeak = assessScadaHostHealthUi({
    httpStatus: 200,
    apiPayload: {
      configured: true,
      available: true,
      stale: false,
      osFamily: "Linux",
      containerRuntime: "linux-dockerd",
    },
    renderedMetricTestIds: [
      V440_SCADA_METRIC_TESTIDS.runtime,
      V440_SCADA_METRIC_TESTIDS.windowsMaintenanceCard,
    ],
    visibleHealthPageText: "Host Infrastructure",
    consoleErrors: [],
    pageErrors: [],
    expectLinuxNoWindowsVhdxClutter: true,
  });
  assert.equal(linuxCardLeak.passed, false);
  assert.ok(linuxCardLeak.failures.some((f) => f.includes("windows-host-maintenance-guidance-card")));
});
