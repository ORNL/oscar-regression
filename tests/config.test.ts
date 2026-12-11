import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import test from "node:test";
import {
  assertMutationAllowed,
  loadConfig,
  MIN_EXTENDED_OCCUPANCY_SECONDS,
  requiresRemoteSuiteLease,
  suiteReporterSecrets,
} from "../src/config.js";
import {RunReporter} from "../src/reporter.js";
import {
  expectedLiveOnlyOutputNames,
  expectedParquetPrimaryOutputNames,
  isReleaseAtLeast40,
  LIVE_ONLY_OUTPUT_NAMES_4_0,
  PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
  PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
  PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
  parquetPrimaryOutputNamesMatchRelease,
} from "../src/scenarios.js";

const baseEnvironment = {
  OSCAR_BASE_URL: "https://192.0.2.10",
  OSCAR_USERNAME: "admin",
  OSCAR_PASSWORD: "test-only",
  OSCAR_TEST_TARGET_ACK: "192.0.2.10",
  RPM_EMULATOR_URL: "http://192.0.2.20:8000",
  RPM_EMULATOR_TARGET_ACK: "192.0.2.20",
  TEST_RPM_ID: "rpm-50",
  TEST_LANE_LABEL: "Lane50",
  RPM_LANE_MAPPING_ACK: "rpm-50:Lane50",
  OPERATIONAL_VIEW_WORKFLOW: "auto",
  OSCAR_LANE_CONFIG_PATH: resolve("fixtures/oscar-50-lane-config.csv"),
  EVENT_UUID_WORKFLOW: "auto",
  ALARM_TRANSFER_CAMERA_WORKFLOW: "auto",
};

const configurationEnvironmentNames = [...readFileSync(resolve(".env.example"), "utf8")
  .matchAll(/^(?:#\s*)?([A-Z][A-Z0-9_]*)=/gm)]
  .map((match) => match[1])
  .filter((name): name is string => Boolean(name));

function withEnvironment(values: Record<string, string>, operation: () => void): void {
  const names = [...new Set([...configurationEnvironmentNames, ...Object.keys(values)])];
  const original = new Map(names.map((name) => [name, process.env[name]]));
  // Keep every documented key defined-but-empty so loadConfig() cannot refill
  // test state from a runner's private .env file.
  for (const name of names) process.env[name] = "";
  Object.assign(process.env, values);
  try { operation(); } finally {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("full profile requires exact OSCAR, emulator, and RPM/lane acknowledgements", () => {
  withEnvironment({...baseEnvironment,
    OSCAR_SSH_TARGET: "tester@192.0.2.10",
    OSCAR_RELEASE_DIR: "/opt/oscar-test"}, () => {
    const valid = loadConfig(["--profile", "full", "--scenario", "rpm-faults"]);
    assert.doesNotThrow(() => assertMutationAllowed(valid));

    assert.throws(
      () => assertMutationAllowed({...valid, rpmEmulatorAcknowledgement: "wrong-host"}),
      /RPM_EMULATOR_TARGET_ACK/,
    );
    assert.throws(
      () => assertMutationAllowed({...valid, rpmLaneMappingAcknowledgement: "rpm-49:Lane49"}),
      /RPM_LANE_MAPPING_ACK/,
    );
  });
});

test("configuration rejects unknown scenarios and partial integer values", () => {
  withEnvironment(baseEnvironment, () => {
    assert.throws(() => loadConfig(["--scenario", "rpm-fualts"]), /Unknown --scenario/);
    process.env.EXPECTED_LANE_COUNT = "50junk";
    assert.throws(() => loadConfig([]), /whole-number integer/);
    delete process.env.EXPECTED_LANE_COUNT;
  });
});

test("configuration accepts UUID workflow modes and the event-uuid scenario", () => {
  withEnvironment({...baseEnvironment, EVENT_UUID_WORKFLOW: "required"}, () => {
    const config = loadConfig(["--profile", "full", "--scenario", "event-uuid"]);
    assert.equal(config.eventUuidWorkflow, "required");
    assert.deepEqual([...config.scenarioFilter], ["event-uuid"]);
  });

  withEnvironment({...baseEnvironment, EVENT_UUID_WORKFLOW: "sometimes"}, () => {
    assert.throws(() => loadConfig([]), /EVENT_UUID_WORKFLOW must be auto, required, or disabled/);
  });
});

test("configuration accepts camera workflow modes and the alarm-transfer-camera scenario", () => {
  for (const mode of ["auto", "required", "disabled"] as const) {
    withEnvironment({...baseEnvironment, ALARM_TRANSFER_CAMERA_WORKFLOW: mode}, () => {
      const config = loadConfig(["--scenario", "alarm-transfer-camera"]);
      assert.equal(config.alarmTransferCameraWorkflow, mode);
      assert.deepEqual([...config.scenarioFilter], ["alarm-transfer-camera"]);
    });
  }

  withEnvironment({...baseEnvironment, ALARM_TRANSFER_CAMERA_WORKFLOW: "sometimes"}, () => {
    assert.throws(
      () => loadConfig([]),
      /ALARM_TRANSFER_CAMERA_WORKFLOW must be auto, required, or disabled/,
    );
  });
});

test("configuration accepts the dashboard-health scenario", () => {
  withEnvironment(baseEnvironment, () => {
    const config = loadConfig(["--scenario", "dashboard-health"]);
    assert.deepEqual([...config.scenarioFilter], ["dashboard-health"]);
  });
});

test("configuration accepts subsystem-diagnostics workflow modes, scenario filter, and remote suite lease", () => {
  for (const mode of ["auto", "required", "disabled"] as const) {
    withEnvironment({
      ...baseEnvironment,
      SUBSYSTEM_DIAGNOSTICS_WORKFLOW: mode,
      STORAGE_EXPECTED_RELEASE: "4.1.0",
    }, () => {
      const config = loadConfig(["--profile", "smoke", "--scenario", "subsystem-diagnostics"]);
      assert.equal(config.subsystemDiagnosticsWorkflow, mode);
      assert.equal(config.storageExpectedRelease, "4.1.0");
      assert.deepEqual([...config.scenarioFilter], ["subsystem-diagnostics"]);
      assert.equal(requiresRemoteSuiteLease(config), true);
    });
  }

  withEnvironment({...baseEnvironment, SUBSYSTEM_DIAGNOSTICS_WORKFLOW: "invalid"}, () => {
    assert.throws(
      () => loadConfig([]),
      /SUBSYSTEM_DIAGNOSTICS_WORKFLOW must be auto, required, or disabled/,
    );
  });
});

test("full storage lifecycle requires an exact disposable-storage acknowledgement", () => {
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: "required", OSCAR_SSH_TARGET: "tester@192.0.2.10",
    OSCAR_RELEASE_DIR: "/opt/oscar-test",
    OSCAR_STORAGE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|/opt/oscar-test|DISPOSABLE-STORAGE"}, () => {
    const config = loadConfig(["--profile", "full", "--scenario", "storage-lifecycle"]);
    assert.doesNotThrow(() => assertMutationAllowed(config));
    assert.throws(() => assertMutationAllowed({...config, storageTargetAcknowledgement: "wrong"}),
      /OSCAR_STORAGE_TARGET_ACK/);
  });
});

test("smoke storage probes require the exact Viewer, SSH, and canonical release acknowledgement", () => {
  const environment = {...baseEnvironment, STORAGE_WORKFLOW: "required",
    OSCAR_SSH_TARGET: "tester@192.0.2.10", OSCAR_RELEASE_DIR: "/opt/oscar-test",
    OSCAR_STORAGE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|/opt/oscar-test|DISPOSABLE-STORAGE"};
  withEnvironment(environment, () => {
    const config = loadConfig(["--profile", "smoke", "--scenario", "storage-health"]);
    assert.doesNotThrow(() => assertMutationAllowed(config));
    assert.throws(
      () => assertMutationAllowed({...config, storageTargetAcknowledgement:
        "192.0.2.10|wrong@192.0.2.10|/opt/oscar-test|DISPOSABLE-STORAGE"}),
      /OSCAR_STORAGE_TARGET_ACK/,
    );
    assert.throws(
      () => assertMutationAllowed({...config, storageTargetAcknowledgement: ""}),
      /OSCAR_STORAGE_TARGET_ACK/,
    );
  });
});

test("3.9.2 storage defaults to required while full runs always require the remote lease target", () => {
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: " "}, () => {
    const config = loadConfig(["--profile", "full"]);
    assert.equal(config.storageWorkflow, "required");
    assert.throws(() => assertMutationAllowed(config), /OSCAR_SSH_TARGET and OSCAR_RELEASE_DIR/);
  });
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: "auto"}, () => {
    const config = loadConfig(["--profile", "full"]);
    assert.throws(() => assertMutationAllowed(config), /remote suite lease/);
  });
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: "auto",
    OSCAR_SSH_TARGET: "tester@192.0.2.10", OSCAR_RELEASE_DIR: "/opt/oscar-test",
    OSCAR_STORAGE_TARGET_ACK:
      "192.0.2.10|tester@192.0.2.10|/opt/oscar-test|DISPOSABLE-STORAGE"}, () => {
    assert.doesNotThrow(() => assertMutationAllowed(
      loadConfig(["--profile", "full", "--scenario", "rpm-faults"]),
    ));
  });
});

test("3.9.2 release certification is unfiltered and requires every release gate", () => {
  const releaseEnvironment = {
    ...baseEnvironment,
    OPERATIONAL_VIEW_WORKFLOW: "required",
    EVENT_UUID_WORKFLOW: "required",
    ALARM_TRANSFER_CAMERA_WORKFLOW: "required",
    STORAGE_WORKFLOW: "required",
    STORAGE_BACKUP_WORKFLOW: "required",
    OSCAR_BACKUP_MODE: "disabled",
    OSCAR_SSH_TARGET: "tester@192.0.2.10",
    OSCAR_RELEASE_DIR: "/opt/oscar-test",
    OSCAR_STORAGE_TARGET_ACK:
      "192.0.2.10|tester@192.0.2.10|/opt/oscar-test|DISPOSABLE-STORAGE",
    OSCAR_BUILD_LABEL: "oscar-3.9.2-candidate-abc123",
  };
  withEnvironment(releaseEnvironment, () => {
    const config = loadConfig(["--profile", "3.9.2-release"]);
    assert.equal(config.profile, "3.9.2-release");
    assert.equal(config.storageBackupMode, "disabled");
    assert.equal(config.releaseRestoreEvidenceDirectory, undefined);
    assert.equal(requiresRemoteSuiteLease(config), true);
    assert.doesNotThrow(() => assertMutationAllowed(config));
    assert.throws(
      () => loadConfig(["--profile", "3.9.2-release", "--scenario", "event-uuid"]),
      /unfiltered full certification/,
    );
  });
  for (const [name, value] of [
    ["OPERATIONAL_VIEW_WORKFLOW", "auto"],
    ["EVENT_UUID_WORKFLOW", "auto"],
    ["ALARM_TRANSFER_CAMERA_WORKFLOW", "disabled"],
    ["STORAGE_WORKFLOW", "auto"],
    ["STORAGE_BACKUP_WORKFLOW", "auto"],
  ] as const) {
    withEnvironment({...releaseEnvironment, [name]: value}, () => {
      assert.throws(() => loadConfig(["--profile", "3.9.2-release"]), /requires .* workflows/);
    });
  }
  withEnvironment({...releaseEnvironment, OSCAR_BUILD_LABEL: ""}, () => {
    assert.throws(() => loadConfig(["--profile", "3.9.2-release"]), /OSCAR_BUILD_LABEL/);
  });
  withEnvironment({...releaseEnvironment, OSCAR_BACKUP_MODE: "single",
    OSCAR_3_9_2_RESTORE_EVIDENCE_DIR: ""}, () => {
    assert.throws(() => loadConfig(["--profile", "3.9.2-release"]), /RESTORE_EVIDENCE_DIR/);
  });
  withEnvironment({...releaseEnvironment, OSCAR_BACKUP_MODE: "single",
    OSCAR_3_9_2_RESTORE_EVIDENCE_DIR: "/tmp/oscar-restore-evidence"}, () => {
    assert.equal(loadConfig(["--profile", "3.9.2-release"]).storageBackupMode, "single");
  });
  withEnvironment({...releaseEnvironment,
    OSCAR_BUILD_LABEL: "oscar-3.11.0-candidate-def456",
    EML_WORKFLOW: "auto"}, () => {
    assert.throws(() => loadConfig(["--profile", "3.11.0-release"]), /requires .* workflows/);
  });
  withEnvironment({...releaseEnvironment,
    OSCAR_BUILD_LABEL: "oscar-3.11.0-candidate-def456",
    EML_WORKFLOW: "required",
    OSCAR_EML_PLUGIN_PATH: ""}, () => {
    assert.throws(() => loadConfig(["--profile", "3.11.0-release"]), /OSCAR_EML_PLUGIN_PATH/);
  });
  withEnvironment({...releaseEnvironment,
    OSCAR_BUILD_LABEL: "oscar-3.11.0-candidate-def456",
    EML_WORKFLOW: "required",
    OSCAR_EML_PLUGIN_PATH: "fixtures/oscar-50-lane-config.csv"}, () => {
    assert.throws(() => loadConfig(["--profile", "3.11.0-release"]), /must end with \.jar/);
  });
  withEnvironment({...releaseEnvironment,
    EXPECTED_VEHICLE_OCR_CONTAINER: "NOT_AN_ISO_CODE"}, () => {
    assert.throws(() => loadConfig(["--profile", "smoke"]), /EXPECTED_VEHICLE_OCR_CONTAINER/);
  });
  const tempEmlDir = mkdtempSync(join(tmpdir(), "oscar-eml-cfg-"));
  const tempEmlJar = join(tempEmlDir, "synthetic-plugin.jar");
  writeFileSync(tempEmlJar, "PK\x03\x04");
  try {
    withEnvironment({...releaseEnvironment,
      OSCAR_BUILD_LABEL: "oscar-3.11.0-candidate-def456",
      EML_WORKFLOW: "required",
      OSCAR_EML_PLUGIN_PATH: tempEmlJar,
      VEHICLE_OCR_WORKFLOW: "auto"}, () => {
      assert.throws(() => loadConfig(["--profile", "3.11.0-release"]), /requires .* workflows/);
    });
    withEnvironment({...releaseEnvironment,
      OSCAR_BUILD_LABEL: "oscar-3.11.0-candidate-def456",
      EML_WORKFLOW: "required",
      OSCAR_EML_PLUGIN_PATH: tempEmlJar,
      VEHICLE_OCR_WORKFLOW: "required",
      OSCAR_BACKUP_MODE: "single",
      OSCAR_3_11_0_RESTORE_EVIDENCE_DIR: "/tmp/oscar-311-restore-evidence"}, () => {
      const config = loadConfig(["--profile", "3.11.0-release"]);
      assert.equal(config.profile, "3.11.0-release");
      assert.equal(config.emlWorkflow, "required");
      assert.equal(config.emlPluginPath, tempEmlJar);
      assert.equal(config.vehicleOcrWorkflow, "required");
      assert.equal(config.expectedVehicleOcrContainer, "EGHU3972694");
      assert.equal(config.releaseRestoreEvidenceDirectory, "/tmp/oscar-311-restore-evidence");
      assert.equal(requiresRemoteSuiteLease(config), true);
    });
  } finally {
    rmSync(tempEmlDir, {recursive: true, force: true});
  }
});

test("retained-media configuration accepts bounded OSCAR public observation identities", () => {
  withEnvironment({...baseEnvironment,
    STORAGE_RETAINED_EVENT_ID: "0i4d0ko",
    STORAGE_LEGACY_EVENT_ID: "obs/legacy"}, () => {
    assert.equal(loadConfig([]).storageRetainedEventId, "0i4d0ko");
    assert.equal(loadConfig([]).storageLegacyEventId, "obs/legacy");
  });
  withEnvironment({...baseEnvironment, STORAGE_RETAINED_EVENT_ID: "x".repeat(129)}, () => {
    assert.throws(() => loadConfig([]), /public observation ID/);
  });
});

test("remote suite lease covers full, restore, and every configured storage mutator", () => {
  withEnvironment(baseEnvironment, () => {
    assert.equal(requiresRemoteSuiteLease(loadConfig(["--profile", "smoke", "--scenario", "event-uuid"])), false);
  });
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: "required",
    OSCAR_SSH_TARGET: "tester@192.0.2.10", OSCAR_RELEASE_DIR: "/opt/oscar-test"}, () => {
    assert.equal(requiresRemoteSuiteLease(
      loadConfig(["--profile", "smoke", "--scenario", "storage-health"]),
    ), true);
  });
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: "disabled"}, () => {
    assert.equal(requiresRemoteSuiteLease(
      loadConfig(["--profile", "smoke", "--scenario", "map-national-servers"]),
    ), true);
    assert.equal(requiresRemoteSuiteLease(
      loadConfig(["--profile", "smoke", "--scenario", "lane-video"]),
    ), true);
    assert.equal(requiresRemoteSuiteLease(
      loadConfig(["--profile", "smoke", "--scenario", "runtime-extensions"]),
    ), true);
    assert.throws(
      () => assertMutationAllowed(loadConfig([
        "--profile", "smoke", "--scenario", "map-national-servers",
      ])),
      /every mutating run requires OSCAR_SSH_TARGET/,
    );
  });
});

test("restore drill is isolated from ordinary profiles and requires exact target, data-loss, and path acknowledgements", () => {
  const restoreEnvironment = {
    ...baseEnvironment,
    STORAGE_WORKFLOW: "required",
    STORAGE_BACKUP_WORKFLOW: "required",
    OSCAR_BACKUP_MODE: "single",
    OSCAR_SSH_TARGET: "tester@192.0.2.10",
    OSCAR_RELEASE_DIR: "/opt/oscar-restore-test",
    OSCAR_STORAGE_TARGET_ACK:
      "192.0.2.10|tester@192.0.2.10|/opt/oscar-restore-test|DISPOSABLE-STORAGE",
    OSCAR_RESTORE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|/opt/oscar-restore-test|ISOLATED-RESTORE",
    OSCAR_RESTORE_DISPOSABLE_ACK: "192.0.2.10:DISPOSABLE-NO-PRODUCTION-DATA",
    OSCAR_RESTORE_DATA_LOSS_ACK: "I-ACCEPT-DESTRUCTIVE-RESTORE",
    OSCAR_RESTORE_ARCHIVE_DIR: "/srv/oscar-restore/archive",
    OSCAR_RESTORE_BACKUP_DIR: "/srv/oscar-restore/backups",
    OSCAR_RESTORE_PATHS_ACK: "/srv/oscar-restore/archive|/srv/oscar-restore/backups|DEDICATED-RESTORE-PATHS",
  };
  withEnvironment(restoreEnvironment, () => {
    const config = loadConfig(["--profile", "restore-drill"]);
    assert.equal(config.profile, "restore-drill");
    assert.doesNotThrow(() => assertMutationAllowed(config));
    for (const [field, expected] of [
      ["restoreTargetAcknowledgement", /OSCAR_RESTORE_TARGET_ACK/],
      ["restoreDisposableAcknowledgement", /OSCAR_RESTORE_DISPOSABLE_ACK/],
      ["restoreDataLossAcknowledgement", /OSCAR_RESTORE_DATA_LOSS_ACK/],
      ["restorePathsAcknowledgement", /OSCAR_RESTORE_PATHS_ACK/],
    ] as const) {
      assert.throws(() => assertMutationAllowed({...config, [field]: "wrong"}), expected);
    }
    assert.throws(
      () => loadConfig(["--profile", "restore-drill", "--scenario", "storage-health"]),
      /may run only storage-restore-drill/,
    );
    assert.throws(
      () => loadConfig(["--profile", "full", "--scenario", "storage-restore-drill"]),
      /requires --profile restore-drill/,
    );
    assert.throws(() => assertMutationAllowed({
      ...config, restoreBackupDirectory: config.restoreArchiveDirectory!,
    }), /distinct, non-overlapping planes/);
    assert.throws(
      () => assertMutationAllowed({...config, storageBackupWorkflow: "auto"}),
      /STORAGE_BACKUP_WORKFLOW must be required/,
    );
  });
});

test("restore drill rejects noncanonical or root storage planes", () => {
  withEnvironment({...baseEnvironment, OSCAR_RESTORE_ARCHIVE_DIR: "/srv/oscar/../archive"}, () => {
    assert.throws(() => loadConfig(["--profile", "restore-drill"]), /parent-directory|canonical, non-root/);
  });
  withEnvironment({...baseEnvironment, OSCAR_RESTORE_BACKUP_DIR: "/"}, () => {
    assert.throws(() => loadConfig(["--profile", "restore-drill"]), /canonical, non-root/);
  });
});

test("storage paths, modes, and numeric bounds fail closed", () => {
  withEnvironment({...baseEnvironment, OSCAR_RELEASE_DIR: "relative/release"}, () => {
    assert.throws(() => loadConfig(["--scenario", "storage-health"]), /absolute remote POSIX path/);
  });
  withEnvironment({...baseEnvironment, STORAGE_WORKFLOW: "maybe"}, () => {
    assert.throws(() => loadConfig([]), /STORAGE_WORKFLOW must be auto, required, or disabled/);
  });
  withEnvironment({...baseEnvironment, OSCAR_BACKUP_MODE: "DISABLED"}, () => {
    assert.throws(() => loadConfig([]), /literal lowercase value disabled or single/);
  });
  withEnvironment(baseEnvironment, () => {
    const config = loadConfig([]);
    assert.equal(config.storageBackupMode, "disabled");
    assert.equal(config.storageHotRetentionDays, 1,
      "disposable lifecycle defaults to the documented accelerated one-day policy");
  });
  withEnvironment({...baseEnvironment, OSCAR_RELEASE_DIR: "/opt/oscar/./release"}, () => {
    assert.throws(() => loadConfig(["--scenario", "storage-health"]), /canonical, non-root/);
  });
  withEnvironment({...baseEnvironment, OSCAR_RELEASE_DIR: "/"}, () => {
    assert.throws(() => loadConfig(["--scenario", "storage-health"]), /canonical, non-root/);
  });
  withEnvironment({...baseEnvironment, STORAGE_HOT_RETENTION_DAYS: "0"}, () => {
    assert.throws(() => loadConfig([]), /STORAGE_HOT_RETENTION_DAYS must be an integer >= 1/);
  });
  withEnvironment(baseEnvironment, () => {
    const config = loadConfig([]);
    assert.equal(config.storageProbeTimeoutMs, 1_800_000);
    assert.equal(config.storageRestoreProbeTimeoutMs, 7_200_000);
  });
  withEnvironment({...baseEnvironment, STORAGE_RESTORE_PROBE_TIMEOUT_MS: "599999"}, () => {
    assert.throws(
      () => loadConfig([]),
      /STORAGE_RESTORE_PROBE_TIMEOUT_MS must be an integer >= 600000/,
    );
  });
  withEnvironment({...baseEnvironment, STORAGE_RESTORE_PROBE_TIMEOUT_MS: "28800001"}, () => {
    assert.throws(
      () => loadConfig([]),
      /STORAGE_RESTORE_PROBE_TIMEOUT_MS must be an integer between 600000 and 28800000/,
    );
  });
});

test("extended occupancy reserves reconnect and post-threshold observation time", () => {
  withEnvironment(baseEnvironment, () => {
    assert.equal(MIN_EXTENDED_OCCUPANCY_SECONDS, 150);
    assert.equal(loadConfig([]).extendedOccupancySeconds, 150);
  });
  withEnvironment({...baseEnvironment, EXTENDED_OCCUPANCY_SECONDS: "149"}, () => {
    assert.throws(
      () => loadConfig([]),
      /EXTENDED_OCCUPANCY_SECONDS must be an integer >= 150/,
    );
  });
  withEnvironment({...baseEnvironment, EXTENDED_OCCUPANCY_SECONDS: "180"}, () => {
    assert.equal(loadConfig([]).extendedOccupancySeconds, 180);
  });
});

test("configuration loads the lane membership oracle and operational-view workflow mode", () => {
  withEnvironment({...baseEnvironment, OPERATIONAL_VIEW_WORKFLOW: "required"}, () => {
    const config = loadConfig(["--scenario", "operational-views"]);
    assert.equal(config.operationalViewWorkflow, "required");
    assert.equal(config.oscarLaneConfigPath, resolve("fixtures/oscar-50-lane-config.csv"));
    assert.ok(config.laneConfigOracle);
    assert.equal(config.laneConfigOracle.lanes.length, 50);
    assert.deepEqual(config.laneConfigOracle.lanesByView.get("east-gate"),
      Array.from({length: 10}, (_, index) => `Lane${String(index + 1).padStart(2, "0")}`));
  });

  withEnvironment({...baseEnvironment, OPERATIONAL_VIEW_WORKFLOW: "sometimes"}, () => {
    assert.throws(() => loadConfig([]), /OPERATIONAL_VIEW_WORKFLOW must be auto, required, or disabled/);
  });
});

test("operational-view modes default to a required gate and preserve explicit legacy behavior", () => {
  withEnvironment({...baseEnvironment, OPERATIONAL_VIEW_WORKFLOW: " "}, () => {
    assert.equal(loadConfig([]).operationalViewWorkflow, "required");
  });

  withEnvironment({
    ...baseEnvironment,
    OPERATIONAL_VIEW_WORKFLOW: "disabled",
    OSCAR_LANE_CONFIG_PATH: resolve("fixtures/does-not-exist.csv"),
    EXPECTED_LANE_COUNT: "10",
  }, () => {
    const config = loadConfig([]);
    assert.equal(config.operationalViewWorkflow, "disabled");
    assert.equal(config.laneConfigOracle, undefined);
  });

  const root = mkdtempSync(join(tmpdir(), "oscar-noncanonical-config-"));
  const legacyFixture = join(root, "ten-lanes.csv");
  const canonicalLines = readFileSync(resolve("fixtures/oscar-50-lane-config.csv"), "utf8")
    .trimEnd().split(/\r?\n/);
  writeFileSync(legacyFixture, `${canonicalLines.slice(0, 11).join("\n")}\n`);
  withEnvironment({
    ...baseEnvironment,
    OPERATIONAL_VIEW_WORKFLOW: "auto",
    OSCAR_LANE_CONFIG_PATH: legacyFixture,
    EXPECTED_LANE_COUNT: "10",
  }, () => {
    const config = loadConfig([]);
    assert.equal(config.operationalViewWorkflow, "auto");
    assert.equal(config.laneConfigOracle?.lanes.length, 10);
    assert.deepEqual([...config.laneConfigOracle?.lanesByView.keys() ?? []].sort(),
      ["east-gate", "entrance", "exit"]);
  });
});

test("configuration rejects missing and empty CLI flag values", () => {
  withEnvironment(baseEnvironment, () => {
    for (const args of [
      ["--profile"],
      ["--scenario"],
      ["--scenario", ""],
      ["--scenario", "   "],
      ["--scenario", ","],
      ["--profile", "--scenario", "rpm-faults"],
    ]) {
      assert.throws(() => loadConfig(args), /requires/);
    }
  });
});

test("configuration rejects duplicate CLI flags", () => {
  withEnvironment(baseEnvironment, () => {
    assert.throws(
      () => loadConfig(["--profile", "full", "--profile", "smoke"]),
      /Duplicate argument --profile/,
    );
    assert.throws(
      () => loadConfig(["--scenario", "rpm-faults", "--scenario", "adjudication"]),
      /Duplicate argument --scenario/,
    );
  });
});

test("configuration rejects unknown flags and positional arguments", () => {
  withEnvironment(baseEnvironment, () => {
    assert.throws(
      () => loadConfig(["--scenaro", "rpm-faults"]),
      /Unknown argument --scenaro/,
    );
    assert.throws(
      () => loadConfig(["rpm-faults"]),
      /Unexpected positional argument rpm-faults/,
    );
    assert.throws(
      () => loadConfig(["--scenario=rpm-faults"]),
      /Unknown argument --scenario=rpm-faults/,
    );
  });
});

test("configuration requires HTTPS for OSCAR", () => {
  withEnvironment({...baseEnvironment, OSCAR_BASE_URL: "http://192.0.2.10"}, () => {
    assert.throws(() => loadConfig([]), /OSCAR_BASE_URL must use https/);
  });
});

test("configuration rejects embedded OSCAR and emulator URL credentials", () => {
  withEnvironment({...baseEnvironment, OSCAR_BASE_URL: "https://admin:secret@192.0.2.10"}, () => {
    assert.throws(() => loadConfig([]), /OSCAR_BASE_URL must not include embedded credentials/);
  });
  withEnvironment({...baseEnvironment, RPM_EMULATOR_URL: "http://operator:secret@192.0.2.20:8000"}, () => {
    assert.throws(() => loadConfig([]), /RPM_EMULATOR_URL must not include embedded credentials/);
  });
});

test("configuration supports cargo-uff scenario filter and bundled uff-samples directory", () => {
  withEnvironment(baseEnvironment, () => {
    const cfg = loadConfig(["--profile", "full", "--scenario", "cargo-uff"]);
    assert.equal(cfg.cargoUffWorkflow, "auto");
    assert.ok(cfg.cargoUffSamplesDirectory.endsWith("uff-samples"));
    assert.ok(cfg.scenarioFilter.has("cargo-uff"));
  });
});

test("configuration supports training-sandbox scenario filter and STORAGE_EXPECTED_RELEASE=3.11.3", () => {
  withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: "3.11.3", TRAINING_SANDBOX_WORKFLOW: "required"}, () => {
    const cfg = loadConfig(["--profile", "full", "--scenario", "training-sandbox"]);
    assert.equal(cfg.storageExpectedRelease, "3.11.3");
    assert.equal(cfg.trainingSandboxWorkflow, "required");
    assert.ok(cfg.scenarioFilter.has("training-sandbox"));
  });
});

test("configuration supports STORAGE_EXPECTED_RELEASE=3.11.11", () => {
  withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: "3.11.11"}, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.storageExpectedRelease, "3.11.11");
  });
});

test("configuration supports STORAGE_EXPECTED_RELEASE=3.11.12", () => {
  withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: "3.11.12"}, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.storageExpectedRelease, "3.11.12");
  });
});

test("configuration supports STORAGE_EXPECTED_RELEASE=3.11.13", () => {
  withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: "3.11.13"}, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.storageExpectedRelease, "3.11.13");
  });
});

test("configuration supports STORAGE_EXPECTED_RELEASE=3.11.14", () => {
  withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: "3.11.14"}, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.storageExpectedRelease, "3.11.14");
  });
});

test("configuration supports STORAGE_EXPECTED_RELEASE=3.11.15", () => {
  withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: "3.11.15"}, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.storageExpectedRelease, "3.11.15");
    assert.equal(isReleaseAtLeast40(cfg.storageExpectedRelease), false);
    assert.equal(expectedParquetPrimaryOutputNames(cfg.storageExpectedRelease).length, 22);
    assert.deepEqual(expectedLiveOnlyOutputNames(cfg.storageExpectedRelease), []);
    assert.equal(PARQUET_PRIMARY_OUTPUT_NAMES_3_11.at(-1), "vehicleOcr");
    assert.equal(
      parquetPrimaryOutputNamesMatchRelease(
        PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
        cfg.storageExpectedRelease,
        PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
        [],
        [],
      ),
      true,
    );
    assert.equal(
      parquetPrimaryOutputNamesMatchRelease(
        PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
        cfg.storageExpectedRelease,
        PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
        [],
        [],
      ),
      true,
    );
    assert.equal(
      parquetPrimaryOutputNamesMatchRelease(
        PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
        cfg.storageExpectedRelease,
        PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
        ["dailyFile"],
        [],
      ),
      false,
    );
  });
});

test("configuration supports STORAGE_EXPECTED_RELEASE=3.12.x and 4.0+ live-only dailyFile stream routing", () => {
  for (const rel312 of ["3.12.0", "3.12.2"] as const) {
    withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: rel312}, () => {
      const cfg = loadConfig(["--profile", "smoke"]);
      assert.equal(cfg.storageExpectedRelease, rel312);
      assert.equal(isReleaseAtLeast40(cfg.storageExpectedRelease), false);
      const expected = expectedParquetPrimaryOutputNames(cfg.storageExpectedRelease);
      assert.equal(expected.length, 26);
      assert.equal(expected.includes("dailyFile"), true);
      assert.deepEqual(expectedLiveOnlyOutputNames(cfg.storageExpectedRelease), []);
      assert.deepEqual(expected.slice(0, 22), PARQUET_PRIMARY_OUTPUT_NAMES_3_11);
      assert.deepEqual(expected.slice(22), [
        "location",
        "alarm",
        "KromekDetectorRadiometricsV1Report",
        "KromekSerialRadiometricStatusReport",
      ]);
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          [],
          [],
        ),
        true,
      );
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
        ),
        false,
      );
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
        ),
        false,
      );
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          ["dailyFile"],
          [],
        ),
        false,
      );
    });
  }

  for (const invalid of ["3.10.0", "3.13.0", "3.12", "4.0"]) {
    withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: invalid}, () => {
      assert.throws(() => loadConfig([]), /STORAGE_EXPECTED_RELEASE must match/);
    });
  }

  for (const rel of ["4.0.0-dev.1", "4.0.0"] as const) {
    withEnvironment({...baseEnvironment, STORAGE_EXPECTED_RELEASE: rel}, () => {
      const cfg = loadConfig(["--profile", "smoke"]);
      assert.equal(cfg.storageExpectedRelease, rel);
      assert.equal(isReleaseAtLeast40(cfg.storageExpectedRelease), true);
      const expected = expectedParquetPrimaryOutputNames(cfg.storageExpectedRelease);
      assert.equal(expected.length, 25);
      assert.equal(expected.includes("dailyFile"), false);
      assert.deepEqual(expected, PARQUET_PRIMARY_OUTPUT_NAMES_4_0);
      assert.deepEqual(
        expectedLiveOnlyOutputNames(cfg.storageExpectedRelease),
        LIVE_ONLY_OUTPUT_NAMES_4_0,
      );
      // Native 4.0 config (25 persisted + liveOnlyOutputNames: ["dailyFile"])
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
        ),
        true,
      );
      // Unmodified 3.12 on-disk config auto-migrated in memory on 4.0 startup, with 4.0 packaged defaults
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          [],
          LIVE_ONLY_OUTPUT_NAMES_4_0,
        ),
        true,
      );
      // Reject packaged 4.0 defaults that still carry 26 persisted streams or empty liveOnlyOutputNames
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
        ),
        false,
      );
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
          [],
        ),
        false,
      );
      // Reject mismatched live combinations (25 streams with empty liveOnlyOutputNames, or 26 with duplicate dailyFile)
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          [],
          LIVE_ONLY_OUTPUT_NAMES_4_0,
        ),
        false,
      );
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_3_12,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
        ),
        false,
      );
      assert.equal(
        parquetPrimaryOutputNamesMatchRelease(
          PARQUET_PRIMARY_OUTPUT_NAMES_3_11,
          cfg.storageExpectedRelease,
          PARQUET_PRIMARY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
          LIVE_ONLY_OUTPUT_NAMES_4_0,
        ),
        false,
      );
    });
  }
});

test("configuration validates FEDERATION_WORKFLOW, peer URL constraints, credential fallback, and secret redaction", () => {
  withEnvironment(baseEnvironment, () => {
    const cfg = loadConfig(["--profile", "smoke"]);
    assert.equal(cfg.federationWorkflow, "auto");
    assert.equal(cfg.oscarFederatedPeerBaseUrl, undefined);
    assert.equal(cfg.oscarFederatedPeerUsername, undefined);
    assert.equal(cfg.oscarFederatedPeerPassword, undefined);
  });

  withEnvironment({...baseEnvironment, FEDERATION_WORKFLOW: "required"}, () => {
    assert.throws(
      () => loadConfig(["--profile", "full"]),
      /FEDERATION_WORKFLOW=required requires OSCAR_FEDERATED_PEER_BASE_URL/,
    );
  });

  withEnvironment({
    ...baseEnvironment,
    OSCAR_FEDERATED_PEER_BASE_URL: "http://peer-portal.example.org",
  }, () => {
    assert.throws(() => loadConfig([]), /OSCAR_FEDERATED_PEER_BASE_URL must use https/);
  });

  withEnvironment({
    ...baseEnvironment,
    OSCAR_FEDERATED_PEER_BASE_URL: "https://operator:secret@peer-portal.example.org",
  }, () => {
    assert.throws(
      () => loadConfig([]),
      /OSCAR_FEDERATED_PEER_BASE_URL must not include embedded credentials/,
    );
  });

  for (const sameOriginUrl of ["https://192.0.2.10", "https://192.0.2.10:443/"]) {
    withEnvironment({
      ...baseEnvironment,
      OSCAR_FEDERATED_PEER_BASE_URL: sameOriginUrl,
    }, () => {
      assert.throws(
        () => loadConfig([]),
        /OSCAR_FEDERATED_PEER_BASE_URL must not have the same origin as OSCAR_BASE_URL/,
      );
    });
  }

  withEnvironment({
    ...baseEnvironment,
    OSCAR_FEDERATED_PEER_BASE_URL: "https://peer-portal.example.org/",
  }, () => {
    const cfg = loadConfig(["--profile", "full", "--scenario", "multi-node-federation"]);
    assert.equal(cfg.oscarFederatedPeerBaseUrl, "https://peer-portal.example.org");
    assert.equal(cfg.oscarFederatedPeerUsername, "admin");
    assert.equal(cfg.oscarFederatedPeerPassword, "test-only");
    assert.equal(requiresRemoteSuiteLease(cfg), true);
  });

  const tempResults = mkdtempSync(join(tmpdir(), "oscar-fed-redact-"));
  try {
    withEnvironment({
      ...baseEnvironment,
      FEDERATION_WORKFLOW: "required",
      OSCAR_FEDERATED_PEER_BASE_URL: "https://198.51.100.20",
      OSCAR_FEDERATED_PEER_USERNAME: "peer-admin",
      OSCAR_FEDERATED_PEER_PASSWORD: "peer-ultra-secret-pw",
    }, () => {
      const cfg = loadConfig(["--profile", "full", "--scenario", "multi-node-federation"]);
      assert.equal(cfg.federationWorkflow, "required");
      assert.equal(cfg.oscarFederatedPeerBaseUrl, "https://198.51.100.20");
      assert.equal(cfg.oscarFederatedPeerUsername, "peer-admin");
      assert.equal(cfg.oscarFederatedPeerPassword, "peer-ultra-secret-pw");

      const secrets = suiteReporterSecrets(cfg);
      assert.ok(secrets.includes("peer-ultra-secret-pw"));
      assert.ok(secrets.includes("test-only"));

      const reporter = new RunReporter("fed-redact-check", tempResults, secrets, {
        suiteVersion: "1.1.0",
        suiteGitCommit: "0".repeat(40),
        profile: cfg.profile,
        scenarioFilter: [...cfg.scenarioFilter],
        nodeVersion: process.version,
        platform: process.platform,
        architecture: process.arch,
        browser: "playwright-managed-chromium",
        oscarBaseUrl: cfg.oscarBaseUrl,
        oscarBuildLabel: "3.12.0-test",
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
        federationWorkflow: cfg.federationWorkflow,
        federationPeerConfigured: Boolean(cfg.oscarFederatedPeerBaseUrl),
        oscarFederatedPeerBaseUrl: cfg.oscarFederatedPeerBaseUrl,
        storageWorkflow: cfg.storageWorkflow,
        storageExpectedRelease: cfg.storageExpectedRelease,
        storageBackupWorkflow: cfg.storageBackupWorkflow,
        storageBackupMode: cfg.storageBackupMode,
        storageProbeTimeoutMs: cfg.storageProbeTimeoutMs,
        storageRestoreProbeTimeoutMs: cfg.storageRestoreProbeTimeoutMs,
        remoteMetricsExpected: false,
      });
      reporter.outcome(
        "multi-node-federation",
        "federation",
        "probe redaction",
        "https://198.51.100.20",
        "redacts peer password and bearer tokens",
        "pw=peer-ultra-secret-pw hdr=Authorization: Bearer oscar_fed_abcdef123456_secretToken99",
        "correct",
        5,
      );
      const finalized = reporter.finalize(new Date());
      const runJsonText = readFileSync(join(finalized.outputDir, "run.json"), "utf8");
      const csvText = readFileSync(join(finalized.outputDir, "functional-results.csv"), "utf8");
      assert.ok(!runJsonText.includes("peer-ultra-secret-pw"));
      assert.ok(!csvText.includes("peer-ultra-secret-pw"));
      assert.ok(!csvText.includes("secretToken99"));
      assert.match(csvText, /\[REDACTED\]/);
    });
  } finally {
    rmSync(tempResults, {recursive: true, force: true});
  }
});

test("configuration supports ten-year-scale scenario and TEN_YEAR_* options with fail-closed bounds", () => {
  withEnvironment(baseEnvironment, () => {
    const defaults = loadConfig(["--profile", "smoke", "--scenario", "ten-year-scale"]);
    assert.deepEqual([...defaults.scenarioFilter], ["ten-year-scale"]);
    assert.equal(defaults.tenYearScaleWorkflow, "auto");
    assert.equal(defaults.tenYearVehicleSearchMaxMs, 25_000);
    assert.equal(defaults.tenYearReportPollTimeoutMs, 320_000);
    assert.equal(defaults.tenYearExpectUffMin, 0);
    assert.equal(defaults.tenYearOfflineLaneName, "Lane42");
    assert.equal(defaults.tenYearRunMultiYearReports, true);
    assert.equal(requiresRemoteSuiteLease(defaults), false);
  });

  withEnvironment({
    ...baseEnvironment,
    TEN_YEAR_SCALE_WORKFLOW: "required",
    TEN_YEAR_VEHICLE_SEARCH_MAX_MS: "18000",
    TEN_YEAR_REPORT_POLL_TIMEOUT_MS: "420000",
    TEN_YEAR_EXPECT_UFF_MIN: "55000",
    TEN_YEAR_OFFLINE_LANE_NAME: "Lane41",
    TEN_YEAR_RUN_MULTI_YEAR_REPORTS: "false",
  }, () => {
    const custom = loadConfig(["--profile", "smoke", "--scenario", "ten-year-scale"]);
    assert.equal(custom.tenYearScaleWorkflow, "required");
    assert.equal(custom.tenYearVehicleSearchMaxMs, 18_000);
    assert.equal(custom.tenYearReportPollTimeoutMs, 420_000);
    assert.equal(custom.tenYearExpectUffMin, 55_000);
    assert.equal(custom.tenYearOfflineLaneName, "Lane41");
    assert.equal(custom.tenYearRunMultiYearReports, false);
  });

  withEnvironment({...baseEnvironment, TEN_YEAR_SCALE_WORKFLOW: "invalid"}, () => {
    assert.throws(() => loadConfig([]), /TEN_YEAR_SCALE_WORKFLOW must be auto, required, or disabled/);
  });
  withEnvironment({...baseEnvironment, TEN_YEAR_VEHICLE_SEARCH_MAX_MS: "500"}, () => {
    assert.throws(() => loadConfig([]), /TEN_YEAR_VEHICLE_SEARCH_MAX_MS must be an integer >= 1000/);
  });
  withEnvironment({...baseEnvironment, TEN_YEAR_REPORT_POLL_TIMEOUT_MS: "5000"}, () => {
    assert.throws(() => loadConfig([]), /TEN_YEAR_REPORT_POLL_TIMEOUT_MS must be an integer >= 10000/);
  });
  withEnvironment({...baseEnvironment, TEN_YEAR_EXPECT_UFF_MIN: "bad"}, () => {
    assert.throws(() => loadConfig([]), /TEN_YEAR_EXPECT_UFF_MIN must be a whole-number integer/);
  });
  withEnvironment({...baseEnvironment, TEN_YEAR_OFFLINE_LANE_NAME: "Lane42\nInjected"}, () => {
    assert.throws(() => loadConfig([]), /TEN_YEAR_OFFLINE_LANE_NAME must not contain control characters/);
  });
  withEnvironment({...baseEnvironment, TEN_YEAR_RUN_MULTI_YEAR_REPORTS: "maybe"}, () => {
    assert.throws(() => loadConfig([]), /TEN_YEAR_RUN_MULTI_YEAR_REPORTS must be true or false/);
  });
});

test("loopback full regression remains refused unless OSCAR_SSH_TARGET=local and exact OSCAR_LOCAL_LOOPBACK_ACK are provided", () => {
  const loopbackEnv = {
    ...baseEnvironment,
    OSCAR_BASE_URL: "https://127.0.0.1:18443",
    OSCAR_TEST_TARGET_ACK: "127.0.0.1",
    RPM_EMULATOR_URL: "http://127.0.0.1:18000",
    RPM_EMULATOR_TARGET_ACK: "127.0.0.1",
    OSCAR_SSH_TARGET: "local",
    OSCAR_RELEASE_DIR: "/tmp/oscar-local-cert/release/oscar-4.3.1",
    STORAGE_WORKFLOW: "disabled",
  };
  withEnvironment(loopbackEnv, () => {
    const config = loadConfig(["--profile", "full"]);
    assert.throws(() => assertMutationAllowed(config), /Full regression refused for a loopback target/);
  });
  withEnvironment({...loopbackEnv, OSCAR_LOCAL_LOOPBACK_ACK: "127.0.0.1|DISPOSABLE-LOCAL-CERT"}, () => {
    const config = loadConfig(["--profile", "full"]);
    assert.doesNotThrow(() => assertMutationAllowed(config));
  });
});

test("skip-redundant-backup-reverify defaults to false, supports CLI/env opt-in, and is refused by release certification profiles", () => {
  withEnvironment(baseEnvironment, () => {
    assert.equal(loadConfig(["--profile", "smoke"]).skipRedundantBackupReverify, false);
    assert.equal(loadConfig(["--profile", "full"]).skipRedundantBackupReverify, false);
    assert.equal(
      loadConfig(["--profile", "full", "--skip-redundant-backup-reverify"]).skipRedundantBackupReverify,
      true,
    );
    assert.throws(
      () => loadConfig(["--profile", "full", "--skip-redundant-backup-reverify", "--skip-redundant-backup-reverify"]),
      /Duplicate argument --skip-redundant-backup-reverify/,
    );
  });
  withEnvironment({...baseEnvironment, OSCAR_REGRESSION_SKIP_REDUNDANT_BACKUP_REVERIFY: "true"}, () => {
    assert.equal(loadConfig(["--profile", "full"]).skipRedundantBackupReverify, true);
    assert.equal(loadConfig(["--profile", "candidate-fast"]).skipRedundantBackupReverify, true);
  });
  const releaseEnv = {
    ...baseEnvironment,
    OPERATIONAL_VIEW_WORKFLOW: "required",
    EVENT_UUID_WORKFLOW: "required",
    ALARM_TRANSFER_CAMERA_WORKFLOW: "required",
    STORAGE_WORKFLOW: "required",
    STORAGE_BACKUP_WORKFLOW: "required",
    OSCAR_BACKUP_MODE: "disabled",
    OSCAR_SSH_TARGET: "tester@192.0.2.10",
    OSCAR_RELEASE_DIR: "/opt/oscar-test",
    OSCAR_STORAGE_TARGET_ACK: "192.0.2.10|tester@192.0.2.10|/opt/oscar-test|DISPOSABLE-STORAGE",
    OSCAR_BUILD_LABEL: "oscar-4.4.6-candidate-abc123",
  };
  withEnvironment(releaseEnv, () => {
    assert.throws(
      () => loadConfig(["--profile", "3.9.2-release", "--skip-redundant-backup-reverify"]),
      /does not permit --skip-redundant-backup-reverify/,
    );
    assert.throws(
      () => loadConfig(["--profile", "3.11.0-release", "--skip-redundant-backup-reverify"]),
      /does not permit --skip-redundant-backup-reverify/,
    );
  });
  withEnvironment({...releaseEnv, OSCAR_REGRESSION_SKIP_REDUNDANT_BACKUP_REVERIFY: "true"}, () => {
    assert.throws(
      () => loadConfig(["--profile", "3.9.2-release"]),
      /does not permit --skip-redundant-backup-reverify/,
    );
  });
});
