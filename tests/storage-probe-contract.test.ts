import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import test from "node:test";

const probePath = resolve("scripts/oscar-storage-regression-probe.sh");
const probe = readFileSync(probePath, "utf8");
const scenarios = [
  readFileSync(resolve("src/scenarios.ts"), "utf8"),
  ...readdirSync(resolve("src/scenarios"))
    .filter((f) => f.endsWith(".ts"))
    .sort()
    .map((f) => readFileSync(join(resolve("src/scenarios"), f), "utf8")),
].join("\n");
const storageClient = readFileSync(resolve("src/storage-probe.ts"), "utf8");

function scenarioBlock(name: string): string {
  const patterns = [
    new RegExp(`^export (?:async )?function ${name}\\b`, "m"),
    new RegExp(`^  (?:async )?${name}\\(`, "m"),
  ];
  for (const re of patterns) {
    const m = re.exec(scenarios);
    if (m) {
      const start = m.index;
      const rest = scenarios.slice(start + m[0].length);
      const next = /\n(?:export (?:async )?function |  (?:async )?[a-zA-Z0-9_]+\()/m.exec(rest);
      return next ? scenarios.slice(start, start + m[0].length + next.index) : scenarios.slice(start);
    }
  }
  return "";
}


function embeddedComposeShell(functionName: string, argumentZero: string): string {
  const functionStart = probe.indexOf(`${functionName}() {`);
  assert.ok(functionStart >= 0, `missing ${functionName}`);
  const marker = "compose exec -T oscar sh -eu -c '\n";
  const scriptStart = probe.indexOf(marker, functionStart);
  assert.ok(scriptStart >= 0, `missing embedded shell for ${functionName}`);
  const contentStart = scriptStart + marker.length;
  const contentEnd = probe.indexOf(`\n  ' ${argumentZero}`, contentStart);
  assert.ok(contentEnd >= 0, `missing embedded shell terminator for ${functionName}`);
  return probe.slice(contentStart, contentEnd);
}

function entrypointContractAccepts(entrypoint: string): boolean {
  const helper = probe.match(/^entrypoint_has_managed_tmp_contract\(\) \{\n[\s\S]*?^\}/mu)?.[0];
  assert.ok(helper, "missing entrypoint temp-contract helper");
  try {
    execFileSync("bash", ["-c", `set -Eeuo pipefail
${helper}
candidate=$(mktemp)
trap 'rm -f -- "$candidate"' EXIT
cat >"$candidate"
entrypoint_has_managed_tmp_contract "$candidate"`], {
      input: entrypoint,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return true;
  } catch {
    return false;
  }
}

function runProbeQueryHelpers(helperSource: string): string {
  return execFileSync("bash", ["-c", `set -Eeuo pipefail
psql_admin() {
  local quiet=false argument query
  for argument in "$@"; do [[ $argument == --quiet ]] && quiet=true; done
  query=\${!#}
  if [[ $query == *json* ]]; then printf '%s\\n' '{"ok":true}'
  else printf '%s\\n' '1'; fi
  $quiet || printf '%s\\n' 'UPDATE 1'
}
${helperSource}
scalar_value=$(scalar 'UPDATE fixture SET value=1 RETURNING 1')
json_value=$(json_query 'UPDATE fixture SET value=1 RETURNING json')
printf '%s\\t%s' "$scalar_value" "$json_value"`], {encoding: "utf8"});
}

function runHoldOutputParser(
  output: string,
  storeKey = "obs",
  idScope = "4",
  resolution = "GENERATION_EXACT",
): string {
  const validUuid = probe.match(/^valid_uuid\(\) \{[^\n]+\}$/mu)?.[0];
  const parser = probe.match(/^retention_hold_id_from_output\(\) \{\n[\s\S]*?^\}/mu)?.[0];
  assert.ok(validUuid && parser, "missing retention-hold output parser");
  return execFileSync("bash", ["-c", `set -Eeuo pipefail
${validUuid}
${parser}
retention_hold_id_from_output "$1" "$2" "$3" "$4"`,
  "hold-parser", output, storeKey, idScope, resolution], {
    encoding: "utf8",
  });
}

function structuralStorageFixtureAccepted(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const object = (candidate: unknown): candidate is Record<string, unknown> =>
    Boolean(candidate) && typeof candidate === "object" && !Array.isArray(candidate);
  const exactly = (className: string) => value.filter(candidate =>
    object(candidate) && candidate.objClass === className);
  const daily = exactly("com.botts.impl.service.dailyfile.DailyFileJournalServiceConfig");
  const oscar = exactly("com.botts.impl.service.oscar.OSCARServiceConfig");
  const databases = exactly("org.sensorhub.impl.database.system.SystemDriverDatabaseConfig");
  if (daily.length !== 1 || oscar.length !== 1 || databases.length !== 1) return false;
  const media = object(oscar[0]!.videoRetentionConfig) ? oscar[0]!.videoRetentionConfig : undefined;
  const db = object(databases[0]!.dbConfig) ? databases[0]!.dbConfig : undefined;
  const archive = object(db) && object(db.archive) ? db.archive : undefined;
  return object(media) && object(db) && object(archive) &&
    typeof media.enableFrameRetention === "boolean" &&
    typeof media.frameRetentionCount === "number" &&
    typeof db.useBatch === "boolean" && db.useBatch === true &&
    archive.storageMode === "PARQUET_PRIMARY" &&
    typeof archive.parquetPrimaryArchiveDelayMinutes === "number" &&
    typeof archive.immutableStageWindowMinutes === "number" &&
    typeof archive.maximumFuturePhenomenonSkewMinutes === "number" &&
    typeof archive.parquetPrimaryIntervalMinutes === "number" &&
    typeof archive.maximumStagePartitionsPerCycle === "number" &&
    typeof archive.maximumGenerationsPerCycle === "number" &&
    typeof archive.maximumVerificationsPerCycle === "number" &&
    typeof archive.maximumDeletionsPerCycle === "number" &&
    Array.isArray(archive.outputNames) && archive.outputNames.length === 5 &&
    (archive.liveOnlyOutputNames === undefined || (
      Array.isArray(archive.liveOnlyOutputNames) &&
      archive.liveOnlyOutputNames.every(item => typeof item === "string")
    )) &&
    typeof archive.hotRetentionDays === "number" &&
    typeof archive.deleteHotAfterArchive === "boolean" &&
    typeof daily[0]!.maxSegmentBytes === "number";
}

test("query helpers suppress DML command tags before parsing scalar and JSON rows", () => {
  const scalarHelper = probe.match(/^scalar\(\) \{[^\n]+\}$/mu)?.[0];
  const jsonHelper = probe.match(/^json_query\(\) \{[^\n]+\}$/mu)?.[0];
  assert.ok(scalarHelper && jsonHelper, "missing storage query helpers");
  const helpers = `${scalarHelper}\n${jsonHelper}`;
  assert.match(scalarHelper, /psql_admin --quiet --tuples-only --no-align/);
  assert.match(jsonHelper, /psql_admin --quiet --tuples-only --no-align/);
  assert.match(scalarHelper, /<\/dev\/null/);
  assert.match(jsonHelper, /<\/dev\/null/);
  assert.equal(runProbeQueryHelpers(helpers), '1\t{"ok":true}');

  const legacyHelpers = helpers.replaceAll(" --quiet", "");
  assert.equal(runProbeQueryHelpers(legacyHelpers), "1UPDATE1\tUPDATE 1");
});

test("retention-hold parser accepts the canonical scoped CLI line and rejects ambiguity", () => {
  const id = "ee6dda6f-af28-4f9c-951f-97b80c231cd5";
  const canonical = `Retention hold created: ${id} (store=obs, id-scope=4, resolution=GENERATION_EXACT)`;
  assert.equal(runHoldOutputParser(`administrative preface\n${canonical}\n`), id);
  assert.throws(() => runHoldOutputParser(canonical, "other_store", "4"));
  assert.throws(() => runHoldOutputParser(canonical, "obs", "5"));
  assert.throws(() => runHoldOutputParser(canonical, "obs", "4", "HOT_EXACT"));
  assert.throws(() => runHoldOutputParser(`Retention hold created: ${id}`));
  assert.throws(() => runHoldOutputParser(
    `Retention hold created: ${id} (store=obs, id-scope=4, resolution=UNKNOWN)`,
  ));
  assert.throws(() => runHoldOutputParser(
    `Retention hold created: ${id} (store=obs, id-scope=4, resolution=LEGACY_UNKNOWN)`,
  ));
  assert.throws(() => runHoldOutputParser(`${canonical}\n${canonical}`));
  assert.throws(() => runHoldOutputParser(canonical.toUpperCase()));
});

test("shell UUID validation enforces canonical version and variant bits", () => {
  const helper = probe.match(/^valid_uuid\(\) \{[^\n]+\}$/mu)?.[0];
  assert.ok(helper);
  const accepted = execFileSync("bash", ["-c", `set -Eeuo pipefail
${helper}
valid_uuid "$1"
printf accepted`, "uuid", "123e4567-e89b-42d3-a456-426614174000"], {encoding: "utf8"});
  assert.equal(accepted, "accepted");
  for (const value of [
    "123E4567-E89B-42D3-A456-426614174000",
    "123e4567-e89b-02d3-a456-426614174000",
    "123e4567-e89b-42d3-7456-426614174000",
    "00000000-0000-0000-0000-000000000000",
  ]) assert.throws(() => execFileSync("bash", ["-c", `${helper}; valid_uuid "$1"`, "uuid", value]));
});

test("storage probe remains valid Bash and gates exact 3.9.2 image identity", () => {
  assert.doesNotThrow(() => execFileSync("bash", ["-n", probePath]));
  for (const required of [
    "expected_release=3.11.0",
    "org.opencontainers.image.version",
    "com.botts.oscar.storage-profile",
    "nginxinc/nginx-unprivileged:",
    "containerImageId",
    "repoDigests",
    "oscar-storage-profile",
  ]) assert.ok(probe.includes(required), `missing probe identity contract: ${required}`);
  assert.match(probe, /docker compose --project-name oscar --env-file \.env --file compose\.yaml/);
  assert.match(probe, /env -u OSCAR_ARCHIVE_DIR/);
  assert.doesNotMatch(probe, /lock_directory=\$\{OSCAR_STORAGE_LOCK_DIR/);
});

test("DuckDB scratch health and restart inventories are valid target POSIX shell", () => {
  for (const [functionName, argumentZero, hereDocument] of [
    ["archive_scratch_json", "scratch-health", "OSCAR_SCRATCH_CLASSIFIER"],
    ["archive_scratch_inventory", "scratch-inventory", "OSCAR_SCRATCH_CHILD"],
  ] as const) {
    const embedded = embeddedComposeShell(functionName, argumentZero);
    assert.doesNotThrow(
      () => execFileSync("sh", ["-n"], {input: embedded, stdio: ["pipe", "pipe", "pipe"]}),
      `${functionName} must parse under the same POSIX sh used in the OSCAR container`,
    );
    const payloadStartMarker = `<<\\${hereDocument}\n`;
    const payloadStart = embedded.indexOf(payloadStartMarker);
    const payloadEnd = embedded.indexOf(`\n${hereDocument}\n`, payloadStart + payloadStartMarker.length);
    assert.ok(payloadStart >= 0 && payloadEnd > payloadStart, `missing ${hereDocument}`);
    const payload = embedded.slice(payloadStart + payloadStartMarker.length, payloadEnd);
    assert.doesNotThrow(
      () => execFileSync("sh", ["-n"], {input: payload, stdio: ["pipe", "pipe", "pipe"]}),
      `${hereDocument} must parse under the same POSIX sh used in the OSCAR container`,
    );
  }
});

test("alarm-media probe scopes a no-replace baseline and removes every temporary marker", () => {
  const start = probe.indexOf("  alarm-media-baseline)");
  const end = probe.indexOf("  platform)", start);
  const block = probe.slice(start, end);
  assert.ok(start > 0 && end > start, "missing alarm-media probe actions");
  for (const required of [
    "alarm-media-baseline)",
    "alarm-media-cleanup)",
    "alarm-media-source-status)",
    "alarm-media-ledger)",
    "alarm-media-forensics)",
    "alarm_all_camera_artifacts",
    "baseline-final",
    "baseline-partial",
    "new-final",
    "newFinalizedOrphans",
    "newPartialArtifacts",
    "expectedAlreadyPresentAtBaseline",
  ]) assert.ok(block.includes(required), `missing alarm-media forensic contract: ${required}`);
  assert.match(block, /ln -- "\$marker_tmp" "\$marker"/);
  assert.doesNotMatch(block, /mv -- "\$marker_tmp" "\$marker"/);
  assert.match(block, /chmod 600 "\$marker_tmp"/);
  assert.match(block, /version\\t2/);
  assert.match(block, /file_owner_id "\$marker"/);
  assert.match(block, /file_mode "\$marker"/);
  assert.match(block, /cut -d\/ -f3 "\$forensic_tmp\/expected"/);
  assert.match(block, /camera\[path\[3\]\]/);
  assert.match(block, /comm -13 "\$forensic_tmp\/baseline-final" "\$forensic_tmp\/current-final"/);
  assert.match(block, /rm -f -- "\$marker"/);
  assert.match(block, /trap cleanup_alarm_baseline EXIT/);
  assert.match(block, /trap cleanup_alarm_forensics EXIT/);
  assert.match(block, /printf "MISSING\\\\n"/);
  assert.match(block, /printf '\{"exists":true,"ledger":%s\}\\n'/);
  assert.doesNotMatch(block, /printf "\{\\\\"exists/);
  assert.match(probe, /-g\[1-9\]\[0-9\]\*\\\.mp4/);
});

test("generated alarm-media scenario binds public observations, MP4 metadata, manifests, and ledgers", () => {
  const block = [
    scenarioBlock("configuredAlarmCameraUids"),
    scenarioBlock("configuredAlarmLaneUid"),
    scenarioBlock("ensureAlarmMediaBaseline"),
    scenarioBlock("resolveAlarmEventUuid"),
    scenarioBlock("browserMp4Metadata"),
    scenarioBlock("captureAlarmMedia"),
    scenarioBlock("triggerAlarm"),
    scenarioBlock("findAlarmRow"),
    scenarioBlock("alarms"),
    scenarioBlock("eventUuidWorkflow"),
    scenarioBlock("adjudicationAndAlarmTransfer"),
    scenarioBlock("verifyGeneratedAlarmRetention"),
  ].join("\n");
  assert.ok(block.length > 0, "missing generated alarm-media scenario coverage");
  for (const required of [
    "/sensorhub/api/observations/",
    "/sensorhub/api/systems?searchMembers=true",
    "cameraUidsForSystemComponents",
    "laneUidForSystemName",
    "assessAlarmVideoObservation",
    "assertAlarmVideoAssociationUnique",
    "loadedmetadata",
    "alarm-media-source-status",
    "/sensorhub/buckets/videos/media/",
    "assessRetainedMediaResponse",
    "sourceByCamera.get(mediaSet.cameraUid) !== mediaSet.sourceObjectKey",
    "mediaSet.laneUid !== expectedLaneUid",
    "alarm-media-ledger",
    'ledger.attempts === 1',
    'ledger.failure === ""',
    "alarm-media-forensics",
    "alarmMediaForensicsPassed",
  ]) assert.ok(block.includes(required), `missing generated alarm-media assertion: ${required}`);
  const metadataBlock = scenarioBlock("browserMp4Metadata");
  assert.doesNotMatch(metadataBlock, /const finish\s*=/,
    "browser-evaluated callbacks must not capture the tsx __name helper");
  assert.match(block, /Buffer\.from\(item\.association\.eventId, "utf8"\)\.toString\("base64url"\)/);
  assert.match(block, /generated\.flatMap\(item =>[\s\S]*item\.association\.paths/);
  assert.doesNotMatch(block, /new Set\(generated\.flatMap/);
  assert.match(block, /"alarm-media-baseline", \[this\.alarmMediaRunKey\(\)\]\)/);
  assert.match(block, /if \(!this\.selected\("storage-lifecycle"\)/);
  assert.doesNotMatch(block, /baselineCreated:[\s\S]{0,120}cameras:/);
  assert.doesNotMatch(block, /originalRpmConfig\?\.camera_ids/);
});

test("storage probe client registers privileged alarm baseline cleanup before an uncertain remote outcome", () => {
  const client = storageClient;
  const register = client.indexOf(
    'if (action === "alarm-media-baseline" && alarmRun) this.alarmBaselineRuns.add(alarmRun)',
  );
  const remote = client.indexOf('await execFileAsync("ssh"', register);
  assert.ok(register > 0 && remote > register);
  const cleanup = client.slice(client.indexOf("async cleanup(): Promise<void>"));
  assert.match(cleanup, /for \(const run of this\.alarmBaselineRuns\)/);
  assert.match(cleanup, /"sudo", "-n", "bash", this\.remoteScript/);
  assert.match(cleanup, /"alarm-media-cleanup", run/);
  assert.match(cleanup, /baselineCleanupError \?\?= error/);
  assert.match(cleanup, /Unable to remove a privileged alarm-media baseline marker/);
  assert.match(cleanup, /removeRemoteWorkspace/);
  assert.doesNotMatch(cleanup, /rm -f -- \/tmp\/oscar-alarm-media/);
  assert.match(cleanup, /this\.alarmBaselineRuns\.clear\(\)/);
});

test("stage ownership witness receives the archive deadline plus a bounded transport margin", () => {
  const run = storageClient.slice(
    storageClient.indexOf("async runJson<T>"),
    storageClient.indexOf("async cleanup(): Promise<void>"),
  );
  assert.match(run, /action === "stage-lifecycle-witness"/);
  assert.match(run, /this\.config\.storageArchiveTimeoutMs \+ 60_000/);
  assert.match(run, /Math\.max\([\s\S]*this\.config\.storageProbeTimeoutMs/);
});

test("restore control state is pre-armed, descendant-aware, and fail-closed", () => {
  const state = storageClient.slice(
    storageClient.indexOf("private async waitForRestoreTermination"),
    storageClient.indexOf("private async restoreCommand"),
  );
  const wrapper = storageClient.slice(
    storageClient.indexOf("private async restoreCommand"),
    storageClient.indexOf("async install()"),
  );
  for (const required of [
    '[ -e \\"$control_path\\" ] || [ -L \\"$control_path\\" ]',
    "0:0:600",
    "ready + active + cancelled",
    'mv -T -- \\"$ready_path\\" \\"$cancelled_path\\"',
    "complete:%s",
    "ps -eo pid=,pgid=,sid=",
    "$2 == pgid || $3 == sid",
  ]) assert.ok(state.includes(required), `missing fail-closed restore state contract: ${required}`);
  assert.doesNotMatch(state, /not-started/);
  assert.ok(state.indexOf("ps -eo pid=,pgid=,sid=") < state.lastIndexOf("complete:%s"),
    "terminal status must not outrank exact session-member discovery");
  for (const required of [
    "oscar-storage-restore-arm",
    "not-launched",
    'mv -T -- \\"$ready_path\\" \\"$active_path\\"',
    "setsid --fork --wait",
    "wait_for_session_quiet",
    "trap finalize_wrapper EXIT",
    "publish_status",
  ]) assert.ok(wrapper.includes(required), `missing restore wrapper lifecycle contract: ${required}`);
  assert.ok(wrapper.indexOf("mv -fT --") < wrapper.indexOf('exec \\"${command[@]}\\"'),
    "session identity must be published before the product restore can execute");
});

test("platform probe binds roots, the stable lock, and exact helper provenance and behavior", () => {
  const block = probe.slice(probe.indexOf("  platform)"), probe.indexOf("  snapshot)"));
  for (const required of [
    "OSCAR_DEPLOYMENT_ID",
    "OSCAR_BACKUP_MODE",
    "archive_identity",
    "backup_identity",
    "/run/lock/oscar-storage",
    "$deployment_id.lock",
    'flock -w "${OSCAR_STORAGE_LOCK_WAIT_SECONDS:-300}" 8',
    "Another OSCAR storage administration command is already running.",
    "/usr/local/bin/oscar-archive-object",
    "/usr/local/bin/oscar-prepare-restore",
    "/usr/local/bin/oscar-atomic-publish",
    "/usr/local/share/oscar-atomic-publish.source.sha256",
    "archive_command_inactive",
    "external_wal_mount_absent",
    "legacyWalArchive",
    "packagedSha256",
    "deployedSha256",
    "archive_export_helper_wired",
    "archive_purge_helper_wired",
    "cliExportIntegrated",
    "cliPurgeIntegrated",
    "packagedSourceSha256",
    "deployedSourceSha256",
    "deployedBinarySha256",
    "collisionRejected",
    "sourcePreserved",
    "destinationPreserved",
    "appBackupRootAbsent",
    "postgresBackupRootAbsent",
    "isolatedBasebackupWired",
  ]) assert.ok(block.includes(required), `missing platform hardening contract: ${required}`);
  assert.match(block, /archive_object_helper copy "\\\$relative" "\\\$expected_sha" ro "\\\$partial"/);
  assert.match(block,
    /archive_object_helper delete "\\\$relative" "\\\$expected_sha" rw <\/dev\/null/);
  assert.match(block, /oscar-atomic-publish "\$root" source published/);
  assert.match(block, /oscar-atomic-publish "\$root" challenger published/);
  assert.match(block, /test "\$status" -ne 0/);
  assert.match(block, /--network "container:\$postgres_container"/);
  assert.match(block, /--volume "\$work\/postgres:\/backup"/);
  assert.match(block, /grep -Fqx \/var\/lib\/oscar\/backups/);
  assert.match(block, /grep -Fqx \/var\/lib\/postgresql\/backups/);
  for (const required of [".oscar-storage-root", "format=oscar-storage-root-identity", "version=1",
    "root_kind=$expected_kind"]) {
    assert.ok(probe.includes(required), `missing root-marker contract: ${required}`);
  }
  assert.match(block, /archive_mode=\$\(scalar 'SHOW archive_mode;'\)/);
  assert.match(block, /archive_timeout=\$\(scalar 'SHOW archive_timeout;'\)/);
});

test("platform probe verifies the live split native and untrusted-data temp contract", () => {
  const block = probe.slice(probe.indexOf("  platform)"), probe.indexOf("  snapshot)"));
  for (const required of [
    "/proc/self/mountinfo",
    "packaged_entrypoint=docker/oscar/entrypoint.sh",
    "/usr/local/bin/oscar-entrypoint",
    "packagedEntrypointSha256",
    "deployedEntrypointSha256",
    "containerEntrypointExact",
    "managedPropertiesAfterJavaOpts",
    "native_path=/run/oscar-native",
    "mount_has_option /tmp noexec",
    'mount_has_option "$native_path" noexec',
    'stat -c "%u:%g:%a" "$native_path"',
    'stat -f -c "%S:%b" "$native_path"',
    'cp /bin/true "$exec_probe"',
    'readlink "$process/exe"',
    '-Djava.io.tmpdir=*',
    '-Dorg.bytedeco.javacpp.cachedir=*',
    '-Doscar.data.tmpdir=*',
    'effective_java_tmp=${argument#-Djava.io.tmpdir=}',
    'effective_javacpp_cache=${argument#-Dorg.bytedeco.javacpp.cachedir=}',
    'effective_data_tmp=${argument#-Doscar.data.tmpdir=}',
    '"nativeRuntime"',
    '"nativeNoexecAbsent"',
    '"nativeSizeBytes"',
    '"javaTmpPropertyCount"',
    '"javaCppCachePropertyCount"',
    '"dataTmpPropertyCount"',
  ]) assert.ok(block.includes(required), `missing live JVM temp contract: ${required}`);
  assert.match(block, /rm -f -- "\$exec_probe"/);
  assert.ok(!block.includes('mount_has_option "$native_path" exec'));
});

test("entrypoint contract requires one managed property tail after JAVA_OPTS", () => {
  const valid = `NATIVE_TMP_DIR=/run/oscar-native
readonly NATIVE_TMP_DIR
exec java \${JAVA_OPTS:-} \\
  -Djava.io.tmpdir="\${NATIVE_TMP_DIR}" \\
  -Dorg.bytedeco.javacpp.cachedir="\${NATIVE_TMP_DIR}/javacpp" \\
  -Doscar.data.tmpdir=/tmp \\
  com.example.Main
`;
  assert.equal(entrypointContractAccepts(valid), true);
  assert.equal(entrypointContractAccepts(valid.replace(
    "exec java ${JAVA_OPTS:-} \\\n  -Djava.io.tmpdir=\"${NATIVE_TMP_DIR}\"",
    "-Djava.io.tmpdir=\"${NATIVE_TMP_DIR}\" \\\nexec java ${JAVA_OPTS:-}",
  )), false);
  assert.equal(entrypointContractAccepts(valid.replace(
    "-Dorg.bytedeco.javacpp.cachedir=\"${NATIVE_TMP_DIR}/javacpp\" \\\n  -Doscar.data.tmpdir=/tmp",
    "-Doscar.data.tmpdir=/tmp \\\n  -Dorg.bytedeco.javacpp.cachedir=\"${NATIVE_TMP_DIR}/javacpp\"",
  )), false);
  assert.equal(entrypointContractAccepts(valid.replace(
    "  -Dorg.bytedeco.javacpp.cachedir=\"${NATIVE_TMP_DIR}/javacpp\" \\\n",
    "",
  )), false);
  assert.equal(entrypointContractAccepts(valid.replace(
    "  -Doscar.data.tmpdir=/tmp \\",
    "  -Doscar.data.tmpdir=/tmp \\\n  -Doscar.data.tmpdir=/tmp \\",
  )), false);
});

test("platform config uses structural JSON extraction and rejects decoys, duplicates, and type mismatch", () => {
  const block = probe.slice(probe.indexOf("  platform)"), probe.indexOf("  snapshot)"));
  const helper = probe.match(/^platform_config_fields\(\) \{\n[\s\S]*?^\}/mu)?.[0];
  assert.ok(helper, "missing structural config helper");
  const configContract = `${helper}\n${block}`;
  for (const required of [
    "json_array_elements", "json_each", "json_typeof", "WITH ORDINALITY",
    "count(*) FROM candidates WHERE kind = 'daily'", "count(*) FROM candidates WHERE kind = 'oscar'",
    "count(*) FROM candidates WHERE kind = 'database'", "GROUP BY key HAVING count(*) <> 1",
    "OscarTieredObsSystemDatabaseConfig", "useBatch", "videoRetentionConfig",
  ]) assert.ok(helper.includes(required), `missing structural config contract: ${required}`);
  assert.doesNotMatch(block, /config_text_matches|daily_config_text|oscar_config_text/);
  assert.doesNotMatch(block, /sed -n 's\/\.\*"(?:intervalMinutes|frameRetentionCount|maxSegmentBytes)/);
  for (const field of [
    "timeToRetention", "videoQueryPeriod", "maximumCatchUpHours", "lateArrivalOverlapHours",
    "lateArrivalScanPeriodMinutes", "lateArrivalCatchUpHours", "reconciliationCatchUpHours",
    "reconciliationPeriodHours", "occupancyStreamRefreshMinutes",
    "enableFrameRetention", "frameRetentionCount", "jpegQuality",
    "sourceRollbackGraceHours", "maintenanceWorkLimit", "metadataReclamationWorkLimit",
    "duckDbMemoryLimitMegabytes", "duckDbThreads", "duckDbMaximumTemporaryMegabytes",
    "duckDbMaximumConcurrentSessions", "duckDbSessionAcquireTimeoutSeconds",
    "duckDbTemporaryDirectory", "archiveResources", "schemaChecksum", "archiveScratch",
    "archiveEnabled", "storageMode", "PARQUET_PRIMARY", "parquetPrimaryArchiveDelayMinutes",
    "immutableStageWindowMinutes", "maximumFuturePhenomenonSkewMinutes",
    "parquetPrimaryIntervalMinutes", "maximumStagePartitionsPerCycle",
    "maximumGenerationsPerCycle", "maximumVerificationsPerCycle", "maximumDeletionsPerCycle",
    "outputNames", "liveOnlyOutputNames", "observationIndexes", "genericPayloadGinAbsent", "obs_data_idx",
    "obs_result_path_ops_idx", "numericEventIndexesExact",
    "hotRetentionDays", "packagedDefaults", "/opt/oscar/config.json",
    "dailyJournal", "rootDirectory", "journalDirectory", "publicationDirectory",
    "dailyFileObservationMode", "fsyncIntervalMillis", "maxUnforcedRecords", "maxUnforcedBytes",
    "maxSegmentBytes", "maxSegmentAgeSeconds", "maxRecordBytes", "sealedJournalRetentionDays",
    "requireBackupBeforeSealedJournalDeletion",
    "delegateObservationLifecycleToDatabase", "dailyFilePurgeWorkLimit",
  ]) assert.ok(configContract.includes(field), `missing bounded-storage preflight field: ${field}`);
  assert.match(block, /config=\/var\/lib\/oscar\/config[.]json/);
  assert.match(block, /test -f "\$path" && test ! -L "\$path"/);
  assert.match(block, /size.*-le 16777216/);
  assert.match(block, /WHERE version=5/);
  assert.match(block, /archive_scratch_json "\$duck_temp_dir" \/var\/lib\/oscar\/archive/);

  const daily = {objClass: "com.botts.impl.service.dailyfile.DailyFileJournalServiceConfig",
    moduleClass: "com.botts.impl.service.dailyfile.DailyFileJournalService", maxSegmentBytes: 67_108_864};
  const oscar = {objClass: "com.botts.impl.service.oscar.OSCARServiceConfig",
    moduleClass: "com.botts.impl.service.oscar.OSCARServiceModule",
    videoRetentionConfig: {enableFrameRetention: true, frameRetentionCount: 5}};
  const database = {objClass: "org.sensorhub.impl.database.system.SystemDriverDatabaseConfig",
    moduleClass: "org.sensorhub.impl.database.system.SystemDriverDatabase",
    dbConfig: {objClass: "org.sensorhub.impl.datastore.postgis.database.OscarTieredObsSystemDatabaseConfig",
      useBatch: true, archive: {storageMode: "PARQUET_PRIMARY",
        parquetPrimaryArchiveDelayMinutes: 5, immutableStageWindowMinutes: 30,
        maximumFuturePhenomenonSkewMinutes: 5, parquetPrimaryIntervalMinutes: 1,
        maximumStagePartitionsPerCycle: 8, maximumGenerationsPerCycle: 2,
        maximumVerificationsPerCycle: 2, maximumDeletionsPerCycle: 2,
        outputNames: ["gammaCounts", "gammaThreshold", "neutronCounts", "setupGamma", "setupNeutron"],
        hotRetentionDays: 2, deleteHotAfterArchive: true}}};
  const valid = [daily, oscar, database];
  assert.equal(structuralStorageFixtureAccepted(valid), true);
  assert.equal(structuralStorageFixtureAccepted([
    {objClass: "decoy", frameRetentionCount: 999, deleteHotAfterArchive: true}, ...valid,
  ]), true, "an unrelated decoy cannot supply scoped values");
  assert.equal(structuralStorageFixtureAccepted([...valid, structuredClone(daily)]), false,
    "a duplicate expected module must fail");
  const wrongType = structuredClone(valid);
  (wrongType[1] as typeof oscar).videoRetentionConfig.frameRetentionCount = "5" as unknown as number;
  assert.equal(structuralStorageFixtureAccepted(wrongType), false,
    "a shape-compatible string cannot satisfy a numeric storage field");
  const valid40 = structuredClone(valid);
  ((valid40[2] as typeof database).dbConfig.archive as Record<string, unknown>).liveOnlyOutputNames = ["dailyFile"];
  assert.equal(structuralStorageFixtureAccepted(valid40), true,
    "4.0 liveOnlyOutputNames string array must be accepted");
  const badLiveOnly = structuredClone(valid);
  ((badLiveOnly[2] as typeof database).dbConfig.archive as Record<string, unknown>).liveOnlyOutputNames = "dailyFile";
  assert.equal(structuralStorageFixtureAccepted(badLiveOnly), false,
    "a non-array liveOnlyOutputNames field must be rejected");
  assert.ok(block.includes("AND query ~ '[)][[:space:]]*,[[:space:]]*[(]'"));
  assert.match(block, /SELECT oid AS dbid FROM pg_database WHERE datname = current_database\(\)/);
  assert.match(block, /JOIN current_db USING \(dbid\)/);
  assert.match(block, /\$batch_rows -gt \$batch_calls/);
  assert.doesNotMatch(block, /reWriteBatchedInserts|OscarTieredObsSystemDatabase\|/);
});

test("archive health aggregates generations independently from archive objects", () => {
  const block = probe.slice(probe.indexOf("  archive-health)"), probe.indexOf("  journal-status)"));
  assert.match(block, /WITH generations AS/);
  assert.match(block, /objects AS/);
  assert.match(block, /incomplete AS/);
  assert.doesNotMatch(block, /FROM oscar_archive_generation g LEFT JOIN oscar_archive_object/);
  assert.match(block, /archivePartialArtifacts/);
  assert.match(block, /walPartialArtifacts/);
  assert.equal(block.match(/'activeHolds'/g)?.length, 1, "archive-health JSON must contain activeHolds once");
});

test("storage gates require the shipped Parquet-primary policy and fresh index catalog", () => {
  const block = `${scenarioBlock("storageHealth")}\n${scenarioBlock("storageLifecycle")}`;
  for (const required of [
    'storageMode: "PARQUET_PRIMARY"',
    "parquetPrimaryArchiveDelayMinutes: 5",
    "immutableStageWindowMinutes: 30",
    "maximumFuturePhenomenonSkewMinutes: 5",
    "parquetPrimaryIntervalMinutes: 1",
    "maximumStagePartitionsPerCycle: 8",
    "archiveIntervalMinutes: 60",
    "rollbackGraceDays: 3",
    "maximumGenerationsPerCycle: 2",
    "maximumVerificationsPerCycle: 2",
    "maximumDeletionsPerCycle: 2",
    '"gammaCounts"', '"gammaThreshold"', '"neutronCounts"', '"setupGamma"', '"setupNeutron"',
    '"speed"', '"backgroundReport"', '"foregroundReport"', '"status"',
    '"emlContextual"', '"emlScanContextual"', '"emlAnalysis"', '"dailyFile"',
    '"connectionStatus"', '"occupancyStatus"', '"tamper"', '"occupancy"',
    '"adjudication"', '"report"', '"siteStatistics"', '"nationalSummary"', '"vehicleOcr"',
    "REGRESSION_ARCHIVE_POLICY", "PARQUET_PRIMARY_OUTPUT_NAMES",
    "genericPayloadGinAbsent", "requiredPresent === indexes.requiredCount",
    "eventPathGinExact", "numericEventIndexesExact", "assessImmutableStageHealth",
    "immutableStageHealthIsSafe",
  ]) assert.ok(block.includes(required) || scenarios.includes(required),
    `missing Parquet-primary release gate: ${required}`);
  assert.doesNotMatch(block, /rollbackGraceDays:\s*1[\s\S]{0,100}SHIPPING_STORAGE_POLICY/);
});

test("adjudication scenario exercises re-adjudication of already-adjudicated alarms and adjudication of old alarms", () => {
  const block = scenarioBlock("adjudicationAndAlarmTransfer");
  for (const required of [
    'action: "re-adjudicate already-adjudicated alarm"',
    'action: "filter re-adjudicated alarm by updated Adjudication Code on Event Log"',
    'action: "adjudicate and re-adjudicate an old unadjudicated alarm"',
    "Code 4: NORM Found",
    "Code 6: Physical Inspection Negative",
    "Code 3: Medical Isotope Found",
    'order: "asc"',
    '(gammaAlarm=true OR neutronAlarm=true) AND adjudicatedIdsCount=0',
  ]) {
    assert.ok(block.includes(required), `missing adjudication scenario coverage: ${required}`);
  }
});

test("stage health is read-only, mode-aware, and reports exact short-stage invariants", () => {
  const block = probe.slice(probe.indexOf("  stage-health)"), probe.indexOf("  archive-health)"));
  for (const required of [
    "PARQUET_PRIMARY", "HOT_RETENTION", "attachedChildCount", "detachedChildCount",
    "received_at", "stagingSloSeconds\":3600", "exactSidecarOwnerCount",
    "attachedUnownedRowCount", "detachedUnownedRowCount", "orphanRegistryOwnerCount",
    "orphanGenerationOwnerCount", "ownersMissingPhysicalRowCount", "archivegenerationid IS NOT NULL",
    "markerNonNullRowCount", "parentImmutableRowCount", "ONLY obs", "route.immutable",
    "missingRelationCount", "inheritanceMismatchCount", "sampleConsistent",
    "relpersistence='p'", "extract(epoch FROM window_start)::bigint % ($stage_window*60)=0",
  ]) assert.ok(block.includes(required), `missing immutable-stage health field: ${required}`);
  assert.doesNotMatch(block, /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/);
});

test("primary lifecycle samples natural whole-child retirement without product mutation", () => {
  const block = probe.slice(
    probe.indexOf("  stage-lifecycle-select)"), probe.indexOf("  fixture-create)"));
  for (const required of [
    "Stage lifecycle selection requires PARQUET_PRIMARY", "state='ATTACHED'",
    "window_end<=clock_timestamp()", "make_interval(mins=>$archive_delay)", "received_at",
    "relpersistence='p'", "extract(epoch FROM window_start)::bigint % ($stage_window*60)=0",
    "oscar_obs_stage_owner", "archivegenerationid IS NOT NULL",
    "stage-lifecycle-witness)", "LOCK TABLE $child_table IN ACCESS SHARE MODE",
    "unowned_stage_rows=0", "missing_physical_owners=0",
    "fullOwnershipObserved", "ownerGenerationCount", "invalidOwnerGenerationCount",
    "ownerGenerationRowCount", "generationIds", "pg_sleep(0.1)",
    "stage-lifecycle-status)", "oscar_archive_id_block", "oscar_archive_schema",
    "generation.state IN ('ACTIVE','SEALED')", "parityVerified", "generationRowCount",
    "windowGenerations", "nonSealedGenerationCount", "profile IN ('RAW_GATED','RAW_EVENTS','RAW_TELEMETRY')",
    "pg_inherits", "coldHotPresent", "sampleConsistent", "stage-lifecycle-hot)",
    "partition.state='ATTACHED'", "observation.tableoid",
  ]) assert.ok(block.includes(required), `missing read-only whole-child probe: ${required}`);
  assert.doesNotMatch(block, /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/);
});

test("journal status validates exact bounded v1 manifests and direct lane state", () => {
  const block = probe.slice(probe.indexOf("  journal-status)"), probe.indexOf("  journal-restart)"));
  for (const required of [
    "total", "500000", "manifest_size", "1048576", "manifest_encoded",
    "json_object_keys(raw))=12", "OSCAR_LEGACY_DAILY_CSV", "checksumAlgorithm", "SHA-256",
    "windowStartInclusive", "windowEndExclusive", "dataFile", "publishedAt", "unsafeLinks",
    "unsafeEntries",
    "bounded", "journal-lane-state)", "urn:osh:system:lane:", "directory_id",
    "sha256sum | cut -c1-12", "lane.id", "-mindepth 2 -maxdepth 2",
    "openSegments", "sealedSegments", "unsafeEntries", "journal-metadata.v1.json",
    "eligiblePriorDayDirectories", "currentDayDirectories", "currentDayOpenSegments",
    "currentDaySealedSegments", "currentDayBytes", "journalIntegrityFailures",
    "444a4e4c00000001", "journal_zone", "journal_today", "lifecycleIndexVersion",
  ]) assert.ok(block.includes(required), `missing direct-journal validation contract: ${required}`);
  assert.match(block, /json_object_keys\(raw\)\)=3/);
  assert.match(block, /value->'lifecycleIndexVersion'='1'::jsonb/);
  assert.ok(block.includes(
    "^/var/lib/oscar/files/dailyfiles/([0-9]{4}/(0[1-9]|1[0-2])/)?[A-Za-z0-9._-]+-[0-9a-f]{12}_[0-9]{4}",
  ));
  assert.ok(block.includes(
    "value->>'dataFile' ~ '^[A-Za-z0-9._-]+-[0-9a-f]{12}_[0-9]{4}",
  ));
  const publicationPattern = block.match(/\[\[ ! \$manifest =~ (\^[^ ]+) \]\]/u)?.[1];
  assert.ok(publicationPattern, "missing executable publication-path pattern");
  const canonicalManifest =
    "/var/lib/oscar/files/dailyfiles/Lane50-0123456789ab_2026-10-18.csv.manifest.v1.json";
  const shardedManifest =
    "/var/lib/oscar/files/dailyfiles/2026/10/Lane50-0123456789ab_2026-10-18.csv.manifest.v1.json";
  execFileSync("bash", ["-c", `[[ $1 =~ ${publicationPattern} ]]`, "manifest-path", canonicalManifest]);
  execFileSync("bash", ["-c", `[[ $1 =~ ${publicationPattern} ]]`, "manifest-path", shardedManifest]);
  assert.throws(() => execFileSync("bash", ["-c", `[[ $1 =~ ${publicationPattern} ]]`,
    "manifest-path", "/var/lib/oscar/files/dailyfiles/Lane50/2026-10-18.csv.manifest.v1.json"]));
  assert.match(block, /-name "[*][.]partial[.]\*"/);
  assert.match(block, /\(value->>'recordCount'\)::bigint=\$actual_records/);
  assert.match(block, /\(value->>'byteCount'\)::bigint=\$actual_bytes/);
  assert.match(block, /value->>'sha256'='\$actual_sha'/);
  assert.match(block, /value->>'dataFile'='\$csv_name'/);
  assert.match(block, /'\$csv_day'::date::timestamp AT TIME ZONE '\$journal_zone'/);
  assert.match(block, /publishedAt'\)::timestamptz >=/);
  assert.match(block, /mapfile -t manifest_paths/);
  assert.match(block, /for manifest in "\$\{manifest_paths\[@\]\}"/);
  assert.doesNotMatch(block, /for manifest in \$\(find/);
  assert.match(block, /awk -v today="\$today" "\\\$0 ~ \/\^\[0-9\]\{4\}/);
  assert.match(block, /awk "\{ total \+= \\\$1 \} END \{ printf \\"%\.0f\\n\\", total\+0 \}"/);
  assert.doesNotMatch(block, /awk -v today="\$today" '\$0/,
    "the container-shell program must not terminate the host's single-quoted sh -c argument");
});

test("journal inventory serializes one intact POSIX shell payload", () => {
  const block = probe.slice(probe.indexOf("  journal-status)"), probe.indexOf("  journal-restart)"));
  const start = block.indexOf("    inventory=$(compose exec -T oscar sh -eu -c '");
  const end = block.indexOf("\n    IFS='|' read -r publications", start);
  assert.ok(start >= 0 && end > start, "missing journal inventory command substitution");
  const assignment = block.slice(start, end);
  const root = mkdtempSync(resolve(tmpdir(), "oscar-journal-payload-"));
  const capture = resolve(root, "payload.sh");
  try {
    execFileSync("bash", ["-c", `set -Eeuo pipefail
capture=$1
compose() {
  [[ $# -eq 9 ]] || { printf 'unexpected compose argv count: %s\\n' "$#" >&2; return 90; }
  [[ $1 == exec && $2 == -T && $3 == oscar && $4 == sh && $5 == -eu && $6 == -c ]] || return 91
  [[ $8 == journal-inventory && $9 == 2026-10-18 ]] || return 92
  printf '%s' "$7" >"$capture"
  printf '%s\\n' '0|0|0|0|0|0|0|0|0|0|0|0|0|0'
}
fail() { printf '%s\\n' "$*" >&2; return 93; }
journal_today=2026-10-18
${assignment}
`, "journal-payload", capture], {stdio: ["ignore", "pipe", "pipe"]});
    const serialized = readFileSync(capture, "utf8");
    assert.match(serialized, /awk -v today="\$today" "\\\$0 ~/);
    assert.doesNotThrow(() => execFileSync("sh", ["-n", "-c", serialized], {
      stdio: ["ignore", "pipe", "pipe"],
    }));
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("journal restart prefix oracle rejects truncation masked by later growth", () => {
  const helper = probe.match(/^journal_prefix_matches\(\) \{\n[\s\S]*?^\}/mu)?.[0];
  assert.ok(helper, "missing journal prefix helper");
  const root = mkdtempSync(resolve(tmpdir(), "oscar-journal-prefix-"));
  const candidate = resolve(root, "000001.open");
  const original = Buffer.from("durable-prefix-before-restart\n", "utf8");
  const digest = createHash("sha256").update(original).digest("hex");
  const run = () => execFileSync("bash", ["-c", `set -Eeuo pipefail
${helper}
journal_prefix_matches "$1" "$2" "$3"`, "prefix", digest, String(original.length), candidate]);
  try {
    writeFileSync(candidate, original);
    appendFileSync(candidate, "legitimate-growth\n");
    assert.doesNotThrow(run);
    writeFileSync(candidate, Buffer.concat([
      Buffer.from("TRUNCATED-AND-REPLACED!!!!!!!\n"),
      Buffer.alloc(original.length + 32, 0x78),
    ]));
    assert.throws(run, "growth after truncation must not satisfy byte-count monotonicity");
    writeFileSync(candidate, original.subarray(0, 5));
    assert.throws(run, "a shorter successor must fail");
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("journal restart exercises dependency-ordered launcher shutdown", () => {
  const block = probe.slice(
    probe.indexOf("  journal-restart)"),
    probe.indexOf("  fixture-create)", probe.indexOf("  journal-restart)")),
  );
  assert.match(block, /sudo bash oscar[.]sh restart/);
  assert.doesNotMatch(block, /compose restart oscar/);
  assert.match(block, /compose logs --since "\$restart_started" oscar postgres/);
  assert.match(block, /mapfile -t before_rows <"\$before_inventory"/);
  assert.match(block, /for before_row in "\$\{before_rows\[@\]\}"/);
  assert.match(block, /segments_verified == "\$segments_before"/);
  assert.doesNotMatch(block, /done <"\$before_inventory"/);
  const scratchBefore = block.indexOf('archive_scratch_inventory >"$scratch_before"');
  const supportedRestart = block.indexOf('sudo bash oscar.sh restart');
  const scratchAfter = block.indexOf('archive_scratch_inventory >"$scratch_after"');
  assert.ok(scratchBefore >= 0 && supportedRestart > scratchBefore,
    "all validated scratch identities must be captured immediately before restart");
  assert.ok(scratchAfter > supportedRestart,
    "all validated scratch identities must be captured after restart");
  assert.match(block, /comm -12 "\$scratch_before" "\$scratch_after" >"\$stale_scratch"/);
  for (const required of [
    "BasicEventHandler", "DataStreamTransactionHandler", "DatabasePurger",
    "ModuleRegistry", "journal-restart-partials", '! -newermt "$cutoff"',
    "Timed out waiting for camera", "command queue is quarantined",
    "Timed out waiting for video files", "stale or mismatched saved-video result",
    '"shutdownErrors":%s', '"cameraRecordingErrors":%s',
    '"scratchBeforeRestartCount":%s', '"scratchAfterRestartCount":%s',
    '"staleScratchAfterRestartCount":%s', '"scratchBeforeRestart":%s',
    '"scratchAfterRestart":%s', '"staleScratchAfterRestart":%s',
  ]) assert.ok(block.includes(required), `missing ordered-restart oracle: ${required}`);
  assert.doesNotMatch(block, /FATAL:[^'\n]*terminating connection due to administrator command/,
    "normal PostgreSQL disconnects during the supported restart are not shutdown failures");
});

test("scratch inventory ignores only the exact safe permanent lease", () => {
  const start = probe.indexOf("archive_scratch_inventory() {");
  const end = probe.indexOf("scratch_inventory_json() {", start);
  const block = probe.slice(start, end);
  assert.ok(start >= 0 && end > start, "missing archive scratch inventory helper");
  assert.match(block, /\[ -d "\$root" \] && \[ ! -L "\$root" \]/);
  assert.match(block, /lease="\$root\/\.oscar-duckdb\.lock"/);
  assert.match(block, /\[ -f "\$lease" \] && \[ ! -L "\$lease" \]/);
  assert.match(block, /stat -c %u -- "\$lease"\)" = 10001/);
  assert.match(block, /stat -c %g -- "\$lease"\)" = 10001/);
  assert.match(block, /stat -c %a -- "\$lease"\)" = 600/);
  assert.match(block, /-print0 >"\$work\/first\.raw"/);
  assert.match(block, /sort -zu "\$work\/first\.raw"/);
  assert.match(block, /cmp -s "\$work\/first\.sorted" "\$work\/second\.sorted" \|\| exit 25/);
  assert.match(block, /validator="\$work\/validator[.]sh"/);
  assert.match(block, /chmod 600 "\$validator"/);
  assert.match(block, /xargs -0 -r sh -eu "\$validator" "\$root" "\$lease"/);
  assert.match(block, /\[ -d "\$child" \] && \[ ! -L "\$child" \]/);
  assert.match(block, /real_child=\$\(realpath -e -- "\$child"\)/);
  assert.match(block, /stat -c %d:%i -- "\$lease"/);
  assert.doesNotMatch(block, /find[^\n]*\|/,
    "an authoritative find failure must not be masked by a successful pipeline tail");
});

test("scratch health reports the lease, operation count, and every unexpected entry", () => {
  const start = probe.indexOf("archive_scratch_json() {");
  const end = probe.indexOf("archive_scratch_inventory() {", start);
  const block = probe.slice(start, end);
  assert.ok(start >= 0 && end > start, "missing archive scratch health helper");
  for (const field of [
    "leaseFilePresent", "leaseFileRegular", "leaseFileOwnerUid", "leaseFileOwnerGid",
    "leaseFileMode", "entryCount", "unexpectedEntryCount",
  ]) assert.ok(block.includes(field), `scratch health is missing ${field}`);
  assert.match(block, /-print0 >"\$work\/first\.raw"/);
  assert.match(block, /cmp -s "\$work\/first\.sorted" "\$work\/second\.sorted"/);
  assert.match(block, /classifier="\$work\/classifier[.]sh"/);
  assert.match(block, /chmod 600 "\$classifier"/);
  assert.match(block, /xargs -0 -r sh -eu "\$classifier" "\$scratch" "\$lease"/);
  assert.match(block, /printf "operation\\n"/);
  assert.match(block, /printf "unexpected\\n"/);
  assert.match(block, /unexpected=\$\(grep -c "\^unexpected\$"/);
  assert.match(block, /inventory_stable.*unexpected=\$\(\(unexpected\+1\)\)/s);
  assert.doesNotMatch(block, /find[^\n]*\|/,
    "scratch health must observe a find failure rather than count partial output");
  assert.doesNotMatch(block, /entries=\$\(find "\$scratch" -mindepth 1 -maxdepth 1 -print/,
    "the permanent lease must not be counted as active operation work");
});

test("archive maintenance idle counts operation directories rather than the permanent lease", () => {
  const start = probe.indexOf("  archive-maintenance-idle)");
  const end = probe.indexOf("  fixture-status)", start);
  const block = probe.slice(start, end);
  assert.ok(start >= 0 && end > start, "missing archive maintenance idle action");
  assert.match(block, /scratch_inventory=\$\(archive_scratch_inventory\)/);
  assert.match(block, /scratch_entries=0/);
  assert.match(block, /scratch_entries=\$\(grep -c \. <<<"\$scratch_inventory"\)/);
  assert.doesNotMatch(block, /find "\$root" -mindepth 1 -maxdepth 1 -print \| wc -l/);
});

test("camera recording log probe uses one exact guarded window and count-only output", () => {
  const start = probe.indexOf("  camera-recording-log-start)");
  const end = probe.indexOf("  alarm-media-baseline)", start);
  const block = probe.slice(start, end);
  assert.ok(start >= 0 && end > start, "camera-recording log actions are missing");
  assert.match(block, /date --utc \+%Y-%m-%dT%H:%M:%S\.%NZ/);
  assert.match(block, /compose logs --since "\$camera_log_started_at" oscar/);
  for (const field of [
    "timeoutQuarantines", "queueRejections", "recordingResultTimeouts",
    "staleGenerationResults", "cameraCommandFailures",
  ]) assert.ok(block.includes(`\\"${field}\\"`) || block.includes(`"${field}"`), `missing ${field}`);
  assert.doesNotMatch(block, /cat -- "\$camera_log"/);
});

test("alarm scenario queues back-to-back short occupancies before Viewer resolution", () => {
  const block = scenarioBlock("alarms");
  assert.ok(block.length > 0, "alarm scenario is missing");
  assert.match(block, /shortAlarmConfig\(this\.originalRpmConfig\)/);
  const triggers = block.indexOf("for (const type of");
  const resolutions = block.indexOf("for (const {type, trigger} of generated)");
  assert.ok(triggers >= 0 && resolutions > triggers,
    "both short alarms must trigger before either event is resolved");
  assert.match(block, /camera-recording-log-check/);
  assert.match(block, /counts\.every\(count => Number\.isSafeInteger\(count\) && count === 0\)/);
  assert.match(block, /findAlarmRow\(page, new RegExp\(type, "i"\), trigger\)/,
    "alarm lookup must retain the exact creating trigger instead of trusting a reusable occupancy count");
});

test("media metadata probe validates compact checkpoint and exact binary indexes", () => {
  const start = probe.indexOf("media_metadata_health_json()");
  const end = probe.indexOf("\n}\n", start);
  const helper = probe.slice(start, end + 2);
  for (const required of [
    ".metadata-reclamation-checkpoint.json", "checkpoint_schema",
    "earliestProcessedObservationEpochHour", "retention-processed-index", "deletion-index",
    "totalEntries", "regularFiles", "directories", "legacyProcessedMarkerFiles",
    "legacyDeletionTombstones", "indexFormatFailures", "find \"$root\" -xdev",
    "4f534341524d50490000000100000024", "4f534341524d44490000000100000024",
  ]) assert.ok(helper.includes(required), `missing media metadata health contract: ${required}`);
  assert.match(helper, /\^\[0-9\]\{19\}-\(0\[0-9\]\|1\[01\]\)\[.]idx\$/);
  assert.match(helper, /\(\(\(size-16\)%36\)\)/);
  assert.doesNotMatch(helper, /records[^\n]*-gt 100000/,
    "valid high-rate five-minute index files must stream rather than fail format validation");
  assert.doesNotMatch(helper, /total_entries[^\n]*(?:-gt|-le)\s*100000/,
    "valid retained trees over 100,000 entries must be inventoried rather than rejected");
  assert.match(helper, /find "\$root" -xdev -mindepth 1 -printf "%y\\t%P\\n" >"\$inventory_file"/,
    "inventory generation must preserve a failing find status instead of hiding it in a pipe");
  assert.doesNotMatch(helper, /find "\$root" -xdev -mindepth 1 -printf[^\n]*[|][^\n]*awk/);
  assert.match(helper, /-name "\*\$newline\*" -o -name "\*\$tab\*"/,
    "filenames that can corrupt the line-oriented inventory must fail closed");
  assert.match(helper, /find "\$root" -xdev -mindepth 1 -printf "%y\\t%P\\0"/,
    "single-pass NUL-delimited inventory must stream directly from GNU find");
  assert.match(helper, /echo "\$\?" >"\$find_status"/,
    "streaming NUL-delimited inventory must preserve a failing find status across the pipe");
  assert.match(helper, /\[ "\$find_rc" = "0" \] \|\| exit "\$find_rc"/,
    "streaming NUL-delimited inventory must fail closed on non-zero find exit status");
  assert.match(helper, /\$path =~ \/\[\\n\\t\]\/.*exit 21/,
    "single-pass perl inventory parser must fail closed on newline or tab filenames");
  assert.match(probe, /  media-metadata-health\)/);
  assert.match(probe, /  retention-runtime-health\)/);
  assert.match(probe, /  archive-scratch-health\)/);
});

test("storage snapshot emits activeHolds exactly once", () => {
  const block = probe.slice(probe.indexOf("  snapshot)"), probe.indexOf("  archive-health)"));
  assert.equal(block.match(/'activeHolds'/g)?.length, 1);
  assert.equal(
    block.match(/awk '\{print \\\$1\+0\}'/g)?.length,
    2,
    "snapshot byte probes (journal_bytes + daily_bytes) must escape awk's positional field from the outer set -u shell; retainedMediaBytes is fused into metadata_stats",
  );
  assert.ok(
    block.includes("--db-only"),
    "snapshot must support --db-only for PostgreSQL-only lifecycle counter checkpoints",
  );
  assert.ok(
    !block.includes("awk '{print \\\\$1+0}'"),
    "a doubled backslash leaves $1 exposed to the outer shell",
  );
  for (const field of [
    "retainedMediaManifestFiles", "retainedMediaJpegFiles", "processedObservationIndexFiles",
    "processedObservationIndexBytes", "deletionIndexFiles", "deletionIndexBytes",
    "legacyProcessedMarkerFiles", "legacyDeletionTombstones", "mediaMetadataCheckpointBytes",
    "statementTempBlocksWritten", "observationDeleteCalls", "observationDeleteRows",
    "observationRowsPerDeleteCall", "legacySingletonObservationDeleteCalls",
    "batchedObservationDeleteCalls", "batchedObservationDeleteRows",
    "batchedObservationRowsPerDeleteCall",
  ]) assert.ok(block.includes(field), `missing media storage metric: ${field}`);
  assert.match(block, /current_db AS \(SELECT oid FROM pg_database WHERE datname=current_database\(\)\)/);
  assert.equal(block.match(/dbid=current_db[.]oid/g)?.length, 2,
    "insert/delete statement metrics must be scoped to the OSCAR database");
  assert.ok(block.includes("obs([[:space:]]|[(])"),
    "insert metrics must not include obs-prefixed tables");
  assert.ok(block.includes("obs([[:space:]]|$)"),
    "delete metrics must not include obs-prefixed tables");
  assert.ok(block.includes("oscar_obs_stage_[a-z0-9_]+([[:space:]]|$)"),
    "delete metrics must include dynamic immutable stage child relations");
});

test("backup check authenticates markers, epoch, verification, and exact journal outcomes", () => {
  const block = probe.slice(probe.indexOf("  backup-check)"), probe.indexOf("  restore-drill)"));
  const liveMember = probe.slice(probe.indexOf("append_live_backup_member()"),
    probe.indexOf("verify_retained_backup_members()"));
  assert.match(liveMember, /awk "\{print \\\$1\}"/,
    "the inner container shell must receive one escaped awk field reference");
  assert.doesNotMatch(liveMember, /awk "\{print \\\\\$1\}"/,
    "a doubled backslash is passed through to awk as an invalid character");
  for (const required of [
    "SHA256SUMS.hmac",
    "JOURNAL_CONFIRMED",
    "epoch.json",
    "image-inventory.txt",
    "archive-generation-ids.txt",
    "backup-verify",
    "oscar-backup-epoch",
    "journalReceipts",
    "journalConfirmedPublications",
    "backup-confirmations",
    "journalConfirmationAuthenticated",
    "archiveGenerationInventoryExact",
    "oscar-dailyfile-backup-confirmation-set",
    "confirmationSet",
    "oscar-backup:$backup/oscar-state.tar.gz#sha256=$oscar_state_sha",
    "duckDbScratchExcluded",
    "retainedMediaPrefixPresent",
    "mediaMetadataCheckpointIncluded",
    "processedObservationIndexesIncluded",
    "deletionIndexesIncluded",
    "retainedMediaManifestsIncluded",
    "retainedMediaJpegsIncluded",
    "currentAuthenticated",
    "currentSnapshotCount",
    "walArchiveTarAbsent",
    "streamedWalPresent",
    "atomicStateMachineExact",
    "pruneRetired",
  ]) assert.ok(block.includes(required), `missing backup contract: ${required}`);
  assert.match(block, /-f \$root\/\$required && ! -L \$root\/\$required/);
  assert.match(block, /-f \$root\/archive-generation-ids\.txt && ! -L \$root\/archive-generation-ids\.txt/);
  assert.doesNotMatch(
    block,
    /-s \$root\/archive-generation-ids\.txt/,
    "a zero-generation inventory is the canonical empty file and must remain valid",
  );
  assert.match(block, /convert_from\(decode\('\$encoded','base64'\),'UTF8'\)::jsonb/);
  assert.match(block, /json_object_keys\(raw\)\)=10/);
  assert.match(block, /value->>'day'='\$receipt_day'/);
  assert.match(block, /value \?& ARRAY\['schemaVersion','laneId','day','windowStartInclusive'/);
  assert.match(block, /json_array_elements/);
  assert.match(block, /\$2=="\.\/JOURNAL_CONFIRMED" \{count\+\+\} END \{print count\+0\}' "\$root\/SHA256SUMS"\) == 0/);
  assert.match(block, /grep -Fxc 'version=2'/);
  assert.match(block, /hmac_sha256=/);
  assert.match(block, /openssl dgst -sha256 -hmac/);
  assert.match(block, /\.sets\/\$backup\.json/);
  assert.match(block, /receipt->>'path'='\$relative' AND receipt->>'sha256'='\$receipt_sha'/);
  assert.match(block, /archive-generation-ids\.txt" \{count\+\+\} END \{print count\+0\}' "\$root\/SHA256SUMS"\) == 1/);
  assert.match(block, /generation_bytes -le 37000000/);
  assert.match(block, /generation_count -le 1000000/);
  assert.match(block, /generation_bytes == \$\(\(generation_count \* 37\)\)/);
  assert.match(block, /generation_sha=\$\(sha256_file "\$root\/archive-generation-ids\.txt"\)/);
  assert.match(block, /archive_generation_count\|\|'\|'\|\|archive_generation_inventory_sha256\|\|'\|'\|\|archive_generation_inventory_bytes/);
  assert.match(block, /catalog_generation_receipt == "\$generation_count\|\$generation_sha\|\$generation_bytes"/);
  assert.doesNotMatch(block, /array_to_string\(archive_generation_ids/);
  assert.doesNotMatch(block, /paste -sd,/);
  assert.match(block, /tar -tzf "\$root\/oscar-state[.]tar[.]gz"/);
  assert.match(block, /duckdb-tmp/);
  assert.match(block, /retention-processed-index\/\[0-9\]\{19\}-\(0\[0-9\]\|1\[01\]\)/);
  assert.match(block, /verify_retained_backup_members/);
  assert.match(block, /append_quiesced_backup_member/);
  assert.match(block, /copy_quiesced_confirmation_member "\$confirmation_set_member"/);
  assert.match(block, /copy_quiesced_confirmation_member "\$receipt_member"/);
  assert.match(block, /if \(\(journal_confirmed_count > 0\)\); then/);
  assert.match(block, /Zero-candidate daily-journal confirmation unexpectedly published a set marker/);
  assert.match(block, /receipt_count == "\$journal_confirmed_count"/);
  assert.doesNotMatch(block, /tar -xOf "\$root\/oscar-state[.]tar[.]gz" -- "\$confirmation_set_raw"/,
    "the post-verification confirmation set is live authorization, not a member of its prior snapshot");
  assert.match(block, /compose stop gateway/);
  assert.match(block, /compose stop oscar/);
  assert.match(block, /sudo bash oscar[.]sh start/);
  assert.doesNotMatch(block, /Backup certification requires at least one processed-observation index/);
  assert.match(block, /expected-retained-members[.]txt/);
  assert.match(block, /retainedMediaExactMembersVerified/);
  assert.match(block, /expectedProcessedIndexes/);
  assert.match(block, /expectedDeletionIndexes/);
  assert.match(block, /frame-%02d[.]jpg/);
  assert.doesNotMatch(block, /grep -Fq "\\"backupReference/);
});

test("disabled backup mode rejects every backup-family command before mutation", () => {
  const start = probe.indexOf("  backup-mode-check)");
  const end = probe.indexOf("  snapshot)", start);
  const block = probe.slice(start, end);
  for (const required of [
    "OSCAR backups are disabled.",
    "--backup-dir <safe-absolute-backup-path>",
    "bash oscar.sh backup",
    "bash oscar.sh backup-verify",
    "bash oscar.sh backup-prune",
    "bash oscar.sh restore",
    "launcher_message_count",
    "tree_fingerprint",
    "running_services_fingerprint",
    "SELECT pg_switch_wal()",
    "backupEpochsUnchanged",
    "legacyWalTreeUnchanged",
  ]) assert.ok(block.includes(required), `missing disabled backup oracle: ${required}`);
  assert.ok(!block.includes("absolute-secondary-drive-path"),
    "disabled backup oracle must not require a separate physical drive");
});

test("privileged command diagnostics use private workspaces, not fixed root logs", () => {
  assert.match(probe, /^umask 077$/m);
  for (const prefix of [
    "oscar-regression-archive-verify", "oscar-regression-activation-",
    "oscar-regression-backup-check",
  ]) assert.ok(probe.includes(`mktemp -d \"/tmp/${prefix}`) || probe.includes(`mktemp -d /tmp/${prefix}`));
  for (const fixed of [
    "/tmp/oscar-regression-archive-verify.log",
    "/tmp/oscar-regression-activation-holder-",
    "/tmp/oscar-regression-backup-verify.log",
    "/tmp/oscar-regression-restore-backup-verify.log",
    "/tmp/oscar-regression-restore.log",
    "/tmp/oscar-regression-restore-archive-verify.log",
  ]) assert.ok(!probe.includes(fixed), `fixed privileged log remains: ${fixed}`);
  assert.match(probe, /emit_command_diagnostics/);
});

test("restore drill qualifies the self-contained single snapshot without an external WAL plane", () => {
  const start = probe.indexOf("  restore-drill)");
  const end = probe.indexOf("  fixture-cleanup)", start);
  const block = probe.slice(start, end);
  for (const required of [
    'confirmation == "$run:DESTRUCTIVE-RESTORE"',
    "OSCAR_BACKUP_MODE disabled) == single",
    "expected_archive=${3:-}; expected_backup=${4:-}",
    "archive and backup directories must be distinct",
    "grep -Fqx /var/lib/postgresql/wal-archive",
    "SHOW archive_mode",
    "SHOW archive_timeout",
    "backup_dir/CURRENT",
    "! -e $root/wal-archive.tar.gz",
    'oscar.sh backup-verify "$backup"',
    'oscar.sh restore --backup "$backup" --confirm "$backup"',
    "SELECT timeline_id FROM pg_control_checkpoint()",
    "restored_timeline -gt $source_timeline",
    "SELECT NOT pg_is_in_recovery()",
    "post_promotion_write_durable",
    "current_actual",
    "openssl dgst -sha256 -hmac",
    "preRestoreSafetyCopyVerified",
    "noExternalWalDependency",
    "schemaVersion\":2",
  ]) assert.ok(block.includes(required), `missing self-contained restore contract: ${required}`);
  assert.doesNotMatch(block, /OSCAR_RESTORE_WAL_ARCHIVE_DIR|expected_wal|wal_dir=|walRestored|timelineHistoryArchived|newTimelineWalArchived/);
  assert.doesNotMatch(probe, /restore-drill-legacy-unused/);
});

test("lifecycle uses the scoped 3.9.2 archive administration interface", () => {
  const exportBlock = probe.slice(probe.indexOf("  export-check)"), probe.indexOf("  fixture-controls)"));
  const hotBlock = probe.slice(probe.indexOf("  fixture-hot-hold-create)"), probe.indexOf("  fixture-controls)"));
  const controlBlock = probe.slice(probe.indexOf("  fixture-controls)"), probe.indexOf("  backup-check)"));
  assert.match(exportBlock, /archive export --store-key "\$store_key" --id-scope "\$id_scope"/);
  for (const operation of ["hold create", "dry-run", "purge"]) {
    assert.ok(
      controlBlock.includes(`archive ${operation} --store-key "$store_key" --id-scope "$id_scope"`),
      `missing scoped archive operation: ${operation}`,
    );
  }
  assert.match(controlBlock, /--generation "\$generation"/);
  assert.match(controlBlock, /--observation "\$cold_id"/);
  assert.ok(controlBlock.includes("generationHoldCreated"));
  assert.ok(controlBlock.includes("observationHoldCreated"));
  assert.ok(controlBlock.includes("generationHoldEnforced"));
  assert.ok(controlBlock.includes("coldObservationHoldEnforced"));
  assert.match(controlBlock, /hold_count FROM oscar_deletion_plan/);
  assert.match(controlBlock, /count\(\*\) FROM oscar_deletion_plan_item/);
  assert.match(controlBlock, /retention_hold_id_from_output "\$hold_output" "\$store_key" "\$id_scope" GENERATION_EXACT/);
  assert.match(controlBlock, /retention_hold_id_from_output "\$observation_hold_output" "\$store_key" "\$id_scope" COLD_RANGE_CONSERVATIVE/);
  assert.match(controlBlock, /resolution_mode='GENERATION_EXACT'/);
  assert.match(controlBlock, /resolution_mode='COLD_RANGE_CONSERVATIVE'/);
  assert.match(controlBlock, /created_by='oscar-regression'/);
  assert.match(controlBlock, /reason='regression-\$run'/);
  assert.match(controlBlock, /reason='regression-observation-\$run'/);
  for (const required of [
    "fixture-hot-hold-create)", "fixture-hot-hold-release)", "HOT_EXACT",
    "regression-hot-$run", "hotId", "listed", "released",
  ]) assert.ok(hotBlock.includes(required), `missing exact hot-hold contract: ${required}`);
  assert.match(hotBlock, /retention_hold_id_from_output "\$hot_output" "\$store_key" "\$id_scope" HOT_EXACT/);
});

test("legacy HOT_RETENTION fixture controls remain isolated from the primary stage path", () => {
  const allocator = probe.slice(probe.indexOf("create_observation_fixture()"), probe.indexOf("\n\ncase $action"));
  for (const required of [
    "INSERT INTO oscar_regression_fixture_allocator(singleton,leased_high_water)",
    "ON CONFLICT (singleton) DO UPDATE",
    "oscar_regression_fixture_allocator.leased_high_water",
    "EXCLUDED.leased_high_water-1099511627778",
    "max(id) FROM obs",
    "max(max_id) FROM oscar_archive_generation",
    "RETURNING leased_high_water cold_id,leased_high_water-3 hot_id",
    "9223370937343148029",
    "INSERT INTO obs(id,datastreamid",
    "cold_id::text",
    "hot_id::text",
    "oscar_archive_id_block",
    "oscar_obs_overlay",
    "fixture_archive_time_sql()",
    "min(window_start) FROM oscar_archive_generation",
    "min(window_start) FROM oscar_archive_job",
    "interval '2 hours'",
  ]) assert.ok(allocator.includes(required), `missing collision-safe fixture allocation contract: ${required}`);
  const allocatorTable = probe.slice(probe.indexOf("ensure_fixture_table()"), probe.indexOf("create_observation_fixture()"));
  assert.match(allocatorTable, /oscar_regression_fixture_allocator/);
  assert.match(allocatorTable, /singleton boolean PRIMARY KEY/);
  assert.match(allocatorTable, /cold_ids bigint\[\]/);
  assert.doesNotMatch(allocator, /pg_advisory_xact_lock/);
  assert.match(allocator, /WHERE id BETWEEN a\.hot_id AND a\.cold_id/);
  assert.match(allocator, /generate_series\(0,2\)/);
  assert.match(allocator, /FROM cold_set,hot RETURNING \*/);

  const create = probe.slice(probe.indexOf("  fixture-create)"), probe.indexOf("  fixture-create-race)"));
  const race = probe.slice(probe.indexOf("  fixture-create-race)"), probe.indexOf("  fixture-status)"));
  assert.match(create, /create_observation_fixture "\$run"/);
  assert.match(race, /create_observation_fixture "\$run"/);
  assert.match(race, /sampled_at-interval '2 minutes'/);
  assert.match(race, /sampled_at-interval '1 minute'/);
  assert.match(race, /BEFORE UPDATE OF archivegenerationid ON obs FOR EACH ROW/);
  assert.match(race, /WHEN \(OLD\.id = \$cold_id\)/);
  assert.match(race, /pg_advisory_xact_lock/);
  assert.match(race, /resulttime=resulttime\+interval '1 microsecond'/);
  assert.match(race, /fixture_archive_time_sql "\$retention" 'clock_timestamp\(\)'/);
  assert.match(race, /j\.state='FAILED'/);
  assert.match(race, /staleActivationRejected/);

  const status = probe.slice(probe.indexOf("  fixture-status)"), probe.indexOf("  fixture-accelerate)"));
  assert.match(status, /g\.row_count=cardinality\(f\.cold_ids\)/);
  assert.match(status, /g\.min_id=\(SELECT min\(id\) FROM unnest\(f\.cold_ids\)/);
  assert.match(status, /o\.archivegenerationid=g\.id/);
  assert.match(status, /exactRowOwnership/);
  assert.match(status, /o\.id IN \(SELECT unnest\(cold_ids\) FROM f\)/);
  assert.doesNotMatch(status, /count\(\*\)=cardinality\(f\.cold_ids\)\s+FROM obs o,f,g/);

  const cleanupStart = probe.indexOf("  fixture-cleanup)");
  const cleanup = probe.slice(cleanupStart, probe.indexOf("  *) fail", cleanupStart));
  assert.match(cleanup, /DELETE FROM oscar_regression_fixture WHERE run_id='\$run' RETURNING cold_ids,hot_id/);
  assert.match(cleanup, /DELETE FROM obs o USING f WHERE o\.id=ANY\(f\.cold_ids\) OR o\.id=f\.hot_id/);
  assert.doesNotMatch(cleanup, /DELETE FROM obs(?:\s+WHERE|;)/);

  const archiveHelper = probe.slice(probe.indexOf("  archive-helper-check)"), probe.indexOf("  fixture-hot-hold-create)"));
  assert.match(archiveHelper, /oscar-archive-object verify/);
  assert.match(archiveHelper, /oscar-archive-object copy/);
  assert.match(archiveHelper, /mismatchRejected/);
  assert.match(archiveHelper, /traversalRejected/);

  assert.doesNotMatch(probe, /^  wal-helper-check\)/m);
});

test("retained-media scenario browser-decodes every assessed frame", () => {
  const start = scenarios.indexOf("action: \"verify exact-five retained JPEG API\"");
  const end = scenarios.indexOf("await this.verifyRetainedMediaGallery(", start);
  const originStart = scenarios.lastIndexOf("const page = await this.browser.oscarPage()", start);
  const block = scenarios.slice(originStart, end);
  assert.ok(originStart > 0 && start > originStart && end > start);
  assert.match(block, /await this\.goto\(page, "\/"\)/);
  assert.doesNotMatch(block, /await this\.goto\(page, "\/dashboard"\)/);
  assert.match(block, /for \(const asset of assessed\.assets\)/);
  assert.match(block, /page\.evaluate\(boundedFetch/);
  assert.match(block, /maxBytes: Math\.min\(asset\.bytes, MAX_RETAINED_FRAME_BYTES\)/);
  assert.match(block, /image\.decodedWidth === asset\.width && image\.decodedHeight === asset\.height/);
  assert.doesNotMatch(block, /response\.body\(\)|response\.json\(\)|image\.body\(\)/);
  assert.match(block, /assessed\.jpegQualities\.every\(quality => quality === 85\)/);
});

test("storage lifecycle refuses mutation when exact release/profile preflight fails", () => {
  const lifecycleText = scenarioBlock("storageLifecycle");
  const stageSelect = lifecycleText.indexOf('"stage-lifecycle-select"');
  const refusal = lifecycleText.indexOf("Storage lifecycle mutation refused");
  assert.ok(lifecycleText.length > 0 && refusal > 0 && stageSelect > refusal);
  const block = lifecycleText.slice(0, stageSelect);
  assert.match(block, /if \(!profileAccepted\)/);
  assert.match(block, /media\.enabled === REGRESSION_MEDIA_RETENTION\.enabled/);
  assert.match(block, /media\.timeToRetentionDays === REGRESSION_MEDIA_RETENTION\.timeToRetentionDays/);
  assert.match(block, /media\.queryPeriodMinutes === REGRESSION_MEDIA_RETENTION\.queryPeriodMinutes/);
  assert.match(block, /media\.maximumCatchUpHours === REGRESSION_MEDIA_RETENTION\.maximumCatchUpHours/);
  assert.match(block, /media\.lateArrivalOverlapHours === REGRESSION_MEDIA_RETENTION\.lateArrivalOverlapHours/);
  assert.match(block, /media\.lateArrivalScanPeriodMinutes ===/);
  assert.match(block, /media\.lateArrivalCatchUpHours === REGRESSION_MEDIA_RETENTION\.lateArrivalCatchUpHours/);
  assert.match(block, /media\.reconciliationCatchUpHours ===/);
  assert.match(block, /media\.reconciliationPeriodHours ===/);
  assert.match(block, /media\.occupancyStreamRefreshMinutes ===/);
  assert.match(block, /media\.frameCount === REGRESSION_MEDIA_RETENTION\.frameCount/);
  assert.match(block, /media\.jpegQuality === REGRESSION_MEDIA_RETENTION\.jpegQuality/);
  assert.match(block, /media\.sourceRollbackGraceHours === REGRESSION_MEDIA_RETENTION\.sourceRollbackGraceHours/);
  assert.match(block, /media\.maintenanceWorkLimit === REGRESSION_MEDIA_RETENTION\.maintenanceWorkLimit/);
  assert.ok(block.indexOf("verifyGeneratedAlarmRetention") > block.indexOf("if (!profileAccepted)"));
});

test("lifecycle-only required storage refuses zero-media certification before lane mutation", () => {
  const block = scenarioBlock("storageLifecycle");
  const refusal = block.indexOf(
    "Storage lifecycle mutation refused without generated or explicitly configured retained-media proof",
  );
  const journalMutation = block.indexOf("prove direct journal append");
  assert.ok(refusal > 0 && journalMutation > refusal);
  assert.match(block, /this\.generatedAlarmMedia\.size === 0 && this\.retainedBackupExpectations\.size === 0/);
  assert.match(block, /proveConfiguredRetainedMediaEvent/);
  assert.match(block, /no exact retained-media set completed certification/);
});

test("Parquet-primary lifecycle observes natural stage retirement without fixture DML", () => {
  const block = scenarioBlock("storageLifecycle");
  for (const required of [
    "stage-lifecycle-select", "stage-lifecycle-witness", "stage-lifecycle-status",
    "stage-lifecycle-hot",
    "completed nonempty 30-minute immutable stage child",
    "witness exact multi-generation ownership before retirement",
    "checksum/parity-verified whole-child retirement", "sameWitnessedGenerationIds",
    "witness.ownerCount === stageSample.rowCount",
    "witness.ownerGenerationRowCount === stageSample.rowCount",
    "value.windowGenerations.generationCount === witness.ownerGenerationCount",
    "value.windowGenerations.generationRowCount === stageSample.rowCount",
    "registryState === null", "!retired.relationPresent", "!retired.coldHotPresent",
    "archived.generationId === witness.selectedGenerationId",
  ]) assert.ok(block.includes(required), `missing natural stage lifecycle contract: ${required}`);
  for (const forbidden of [
    "fixture-create", "fixture-create-race", "fixture-accelerate", "fixture-cleanup",
    "fixture-hot-hold-create", "fixture-controls", "request.delete(",
  ]) assert.ok(!block.includes(forbidden), `primary lifecycle invokes legacy mutation: ${forbidden}`);
});

test("storage lifecycle proves direct journal, whole-child retirement, retrieval, scratch, and backup", () => {
  const block = scenarioBlock("storageLifecycle");
  for (const required of [
    "OSCAR_STORAGE_SCHEMA_CHECKSUM", "journal-lane-state", "prove direct journal append",
    "status.tamper_fault", "reserved lane journal bytes to advance", "verify compact media metadata",
    "mediaMetadataHealthIsSafe", "stage-lifecycle-select", "stage-lifecycle-witness",
    "stage-lifecycle-status",
    "stage-lifecycle-hot", "archive-scratch-health",
    "return {passed: clean, value: clean",
    "storage-lifecycle-export-disruption", 'this.metrics.setPhase("storage-lifecycle-post-export")',
    "storage-lifecycle-restart-disruption", 'this.metrics.setPhase("storage-lifecycle-post-restart")',
    "storage-lifecycle-backup-disruption", 'this.metrics.setPhase("storage-lifecycle-post-backup")',
    "await this.metrics.sample()", "retained-media indexes to repopulate and stabilize after restart",
    "REGRESSION_MEDIA_RETENTION.queryPeriodMinutes * 60_000 + 15_000",
    "verify accelerated retained-media worker is active", "retention-runtime-health",
    "retentionRuntimeReady", "REGRESSION_MEDIA_CURSOR_MAX_LAG_SECONDS",
    "&order=asc", "&order=desc",
    "verify clean DuckDB scratch before stage observation", "scratchAccepted",
    "archiveScratchIsSafe(value)", "duckDbScratchExcluded",
    "mediaMetadataCheckpointIncluded", "processedObservationIndexesIncluded",
    "deletionIndexesIncluded",
    "retainedMediaExpectedSets", "retainedMediaExpectedMembers",
    "retainedMediaExactMembersVerified", "expectedProcessedIndexes", "expectedDeletionIndexes",
    "retire one verified immutable child as a whole relation",
    "query cold event by ID", "query mixed hot/cold range",
    'record?.["datastream@id"] === streamPublicId',
    "ascColdIndex < ascHotIndex", "descHotIndex < descColdIndex",
    "verify bounded database work amplification", "legacySingletonObservationDeleteCalls",
    "deleteCalls === 0", "deleteRows === 0",
    "singletonDeletes === 0", "batchedDeleteCalls === 0", "batchedDeleteRows === 0",
    "unaccountedSingletonDeletes === 0",
    "512 * 1024 * 1024", "65_536",
  ]) assert.ok(block.includes(required), `missing 3.9.2 storage lifecycle assertion: ${required}`);
  assert.match(block, /directJournalRestartPreserved\(directJournalAfterAppend!, lane\)/);
});

test("restore drill re-runs release identity and scopes metrics disruption to the supported restore", () => {
  const block = scenarioBlock("storageRestoreDrill");
  assert.equal(block.match(/storagePlatformHasExactReleaseIdentity/g)?.length, 2);
  assert.match(block, /const before = assessStoragePlatform/);
  assert.match(block, /const after = assessStoragePlatform/);
  assert.match(block, /expectRemoteMetricDisruptionPhase\(restoreDisruptionPhase\)/);
  const disruption = block.indexOf('this.metrics.setPhase(restoreDisruptionPhase)');
  const restore = block.indexOf('"restore-drill"', disruption);
  const steady = block.indexOf('this.metrics.setPhase("storage-restore-drill-post")', restore);
  assert.ok(disruption > 0 && restore > disruption && steady > restore);
});

test("retained-media gallery measures concurrency and proves selected content loaded", () => {
  const block = scenarioBlock("verifyRetainedMediaGallery");
  assert.match(block, /peakInFlightFrameRequests <= 3/);
  assert.match(block, /initialRequests === cameras/);
  assert.match(block, /selectedFrameRequested && selectedFrameLoaded/);
  assert.match(block, /image\.naturalWidth > 0/);
  assert.match(block, /source !== initialSource/);
});

test("full retained-media proof self-seeds without weakening smoke fixture requirements", () => {
  const policy = scenarioBlock("fullRunCanSelfSeedRetainedMedia");
  assert.match(policy, /\["full", "3\.9\.2-release", "3\.11\.0-release"\]\.includes\(this\.config\.profile\)/);
  assert.match(policy, /this\.selected\("storage-lifecycle"\)/);
  for (const producer of ["rpm-alarms", "event-uuid", "adjudication", "eml-auto-adjudication", "vehicle-ocr"]) {
    assert.ok(policy.includes(`"${producer}"`), `missing retained-media producer ${producer}`);
  }

  const health = scenarioBlock("storageHealth");
  assert.match(health, /if \(this\.fullRunCanSelfSeedRetainedMedia\(\)\)/);
  assert.match(health, /this\.retainedMediaProofDeferred = true/);
  assert.match(health, /full profile will self-seed an exact alarm UUID/);
  assert.match(health, /STORAGE_RETAINED_EVENT_ID is missing and this run cannot self-seed/);
  assert.match(health, /daily-journal inventory to reach an atomic clean boundary/);
  assert.match(health, /candidate => assessDailyJournalStatus\(candidate\)\.passed/);
  assert.match(health, /retained-media metadata to reach an atomic clean boundary/);
  assert.match(health, /candidate => mediaMetadataHealthIsSafe\(candidate, requirePopulated\)/);

  const generated = scenarioBlock("verifyGeneratedAlarmRetention");
  assert.match(generated, /"self-seed retained-media proof"/);
  assert.match(generated, /generated events=\$\{this\.generatedAlarmMedia\.size\}/);
  assert.match(generated, /const galleryEventId = generated\[0\]!\.association\.eventId/);
  assert.match(generated, /"render self-seeded retained-media gallery"/);
  assert.match(generated, /await this\.verifyRetainedMediaGallery\(/);
});

test("storage-health and storage-lifecycle verify ConSys API query latency and datastream bloat in the moment and over time", () => {
  const health = scenarioBlock("storageHealth");
  const lifecycle = scenarioBlock("storageLifecycle");

  assert.match(health, /verify ConSys API and browser observation query latency and database bloat/);
  assert.match(health, /this\.measureConSysQueryLatencies\(latencyPage\)/);
  assert.match(health, /dsBytes <= 32 \* 1024 \* 1024/);
  assert.match(health, /connRows <= 18_000/);

  assert.match(lifecycle, /verify bounded datastream bloat and query latency drift across archival/);
  assert.match(lifecycle, /latencyBefore = await this\.measureConSysQueryLatencies\(beforeLatencyPage\)/);
  assert.match(lifecycle, /const latencyAfter = await this\.measureConSysQueryLatencies\(apiPage\)/);
  assert.match(lifecycle, /dsDelta <= 4 \* 1024 \* 1024/);
});

test("3.12 platform coverage gates 26-stream PARQUET_PRIMARY, /dashboards, MobileDetectorSystem, and multi-node-federation teardown", () => {
  for (const streamName of [
    '"location"',
    '"alarm"',
    '"KromekDetectorRadiometricsV1Report"',
    '"KromekSerialRadiometricStatusReport"',
  ]) {
    assert.ok(scenarios.includes(streamName), `missing 3.12 PARQUET_PRIMARY stream ${streamName}`);
  }
  assert.ok(scenarios.includes("custom-dashboards-page"));
  assert.ok(scenarios.includes("nav-item-custom-dashboards"));
  assert.ok(scenarios.includes("Mobile Detector System"));

  const fedBlock = scenarioBlock("multiNodeFederation");
  assert.ok(fedBlock.length > 0, "missing multiNodeFederation scenario method");
  for (const required of [
    "/sensorhub/session/admin/federation-tokens",
    "/servers?auth=bearer",
    "node-federation-token-input",
    "nav-item-national",
    "/sensorhub/buckets/adjudication/vehicle-search",
    "vehicle-search-compare-btn",
    "vehicle-pass-comparison-dialog",
    "removePeerNodeFromViewer",
    "revokePeerToken",
    "/sensorhub/session/admin/overview",
  ]) {
    assert.ok(fedBlock.includes(required), `missing multi-node-federation contract element: ${required}`);
  }
});

test("OSCAR 4.0+ Pass 3 retires HOT_RETENTION in stage-health and routes dailyFile via liveOnlyOutputNames without breaking 3.12.2", () => {
  const helper = probe.match(/^platform_config_fields\(\) \{\n[\s\S]*?^\}/mu)?.[0] ?? "";
  assert.ok(helper.includes("json_typeof(archive->'liveOnlyOutputNames') IS NULL"));
  assert.ok(helper.includes("coalesce((archive->'liveOnlyOutputNames')::jsonb, '[]'::jsonb)::text"));

  const platformBlock = probe.slice(probe.indexOf("  platform)"), probe.indexOf("  snapshot)"));
  assert.match(platformBlock, /\[\[\s*\$\{#packaged_config\[@\]\}\s*-eq\s*52\s*\]\]/);
  assert.ok(platformBlock.includes('"outputNames":%s,"liveOnlyOutputNames":%s,"observationIndexes":%s'));
  assert.ok(platformBlock.includes('"outputNames":%s,"liveOnlyOutputNames":%s,"deleteHotAfterArchive":%s'));

  const stageHealthBlock = probe.slice(probe.indexOf("  stage-health)"), probe.indexOf("  archive-health)"));
  assert.match(stageHealthBlock, /\[\[\s*\$\{#stage_config\[@\]\}\s*-eq\s*52\s*\]\]/);

  const stageSelectBlock = probe.slice(
    probe.indexOf("  stage-lifecycle-select)"),
    probe.indexOf("  fixture-create)"),
  );
  assert.match(stageSelectBlock, /\[\[\s*\$\{#stage_config\[@\]\}\s*-eq\s*52\s*&&\s*\$\{stage_config\[41\]\}\s*==\s*PARQUET_PRIMARY\s*\]\]/);

  assert.ok(scenarios.includes("export const PARQUET_PRIMARY_OUTPUT_NAMES_4_0 ="));
  assert.ok(scenarios.includes('export const LIVE_ONLY_OUTPUT_NAMES_4_0 = ["dailyFile"] as const;'));
  assert.ok(scenarios.includes("export function isReleaseAtLeast40("));
  assert.ok(scenarios.includes("export function expectedLiveOnlyOutputNames("));

  const health = scenarioBlock("storageHealth");
  const lifecycle = scenarioBlock("storageLifecycle");

  assert.ok(health.includes("value.liveOnlyOutputNames"));
  assert.ok(health.includes("value.packagedDefaults.liveOnlyOutputNames"));
  assert.ok(health.includes("!requireParquetPrimaryOnly && !candidate.applicable"));
  assert.ok(health.includes("!requireParquetPrimaryOnly && !value.applicable"));
  assert.ok(health.includes("liveOnlyOutputNames routes dailyFile outside PostgreSQL and Parquet"));
  assert.ok(lifecycle.includes("platform.liveOnlyOutputNames"));
  assert.ok(lifecycle.includes("platform.packagedDefaults.liveOnlyOutputNames"));
});

test("snapshot metadata-stats single-pass walk matches exact 3-pass find counts across edge-case filenames", () => {
  const snapStart = probe.indexOf("  snapshot)");
  assert.ok(snapStart >= 0, "missing snapshot case");
  const marker = "metadata_stats=$(compose exec -T oscar sh -eu -c '\n";
  const scriptStart = probe.indexOf(marker, snapStart);
  assert.ok(scriptStart >= 0, "missing metadata-stats embedded shell");
  const contentStart = scriptStart + marker.length;
  const contentEnd = probe.indexOf("\n    ' metadata-stats)", contentStart);
  assert.ok(contentEnd >= 0, "missing metadata-stats embedded shell terminator");
  const embedded = probe.slice(contentStart, contentEnd);

  assert.match(embedded, /find "\$root" -xdev -printf "%y\\t%s\\t%P\\0"/,
    "snapshot metadata-stats must fuse retainedMediaBytes and metadata counters into a single NUL-delimited GNU find pass");

  const tempRoot = mkdtempSync(resolve(tmpdir(), "oscar-snap-meta-"));
  try {
    const v1 = resolve(tempRoot, "v1");
    mkdirSync(resolve(v1, "events/2026/01/ev-1"), {recursive: true});
    mkdirSync(resolve(v1, "events/2026/01/ev 2"), {recursive: true});
    mkdirSync(resolve(v1, "retention-processed-index"), {recursive: true});
    mkdirSync(resolve(v1, "deletion-index/2026"), {recursive: true});
    mkdirSync(resolve(v1, "retention-processed"), {recursive: true});

    writeFileSync(resolve(v1, "events/2026/01/ev-1/manifest.json"), "{}");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-01.jpg"), "a");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-05.jpg"), "b");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-06.jpg"), "c");
    writeFileSync(resolve(v1, "events/2026/01/ev 2/manifest.json"), "{}");
    writeFileSync(resolve(v1, "events/2026/01/ev 2/frame-03.jpg"), "d");
    writeFileSync(resolve(v1, "events/2026/01/ev 2/.deleted.json"), "{}");
    // Tricky filenames that must NOT match exact regexes
    writeFileSync(resolve(v1, "events/2026/01/ev 2/frame-01.jpg\n"), "e");
    writeFileSync(resolve(v1, "events/2026/01/ev 2/other-manifest.json"), "{}");
    writeFileSync(resolve(v1, "retention-processed-index/2026-01.idx"), "12345");
    writeFileSync(resolve(v1, "deletion-index/2026/01.idx"), "1234567");
    writeFileSync(resolve(v1, "retention-processed/old.json"), "{}");
    writeFileSync(resolve(v1, ".metadata-reclamation-checkpoint.json"), "{\"schemaVersion\":2}");

    const rewritten = embedded.replace(
      "root=/var/lib/oscar/files/videos/retained-media/v1",
      `root=${JSON.stringify(v1)}`,
    );
    const actualParts = execFileSync("sh", ["-eu", "-c", rewritten, "metadata-stats"], {
      encoding: "utf8",
    }).trim().split("|");
    assert.equal(actualParts.length, 10);
    assert.equal(actualParts.slice(0, 9).join("|"), "2|3|1|5|1|7|1|1|19");
    assert.ok(Number(actualParts[9]) > 0, `expected fused retainedMediaBytes > 0, got ${actualParts[9]}`);

    // Empty events directory must return 0 counts cleanly under set -eu
    const emptyV1 = resolve(tempRoot, "empty-v1");
    mkdirSync(resolve(emptyV1, "events"), {recursive: true});
    const emptyParts = execFileSync("sh", [
      "-eu", "-c",
      embedded.replace("root=/var/lib/oscar/files/videos/retained-media/v1", `root=${JSON.stringify(emptyV1)}`),
      "metadata-stats",
    ], {encoding: "utf8"}).trim().split("|");
    assert.equal(emptyParts.length, 10);
    assert.equal(emptyParts.slice(0, 9).join("|"), "0|0|0|0|0|0|0|0|0");
    assert.ok(Number(emptyParts[9]) >= 0);
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
});

test("backup-check accelerates single-pass listing and combined extraction with pigz -dc and falls back cleanly to gzip -dc", () => {
  const block = probe.slice(probe.indexOf("  backup-check)"), probe.indexOf("  restore-drill)"));
  assert.ok(block.length > 0, "missing backup-check case");

  // Contract checks for single-pass listing + combined selective extraction
  assert.match(
    block,
    /if command -v mkfifo >\/dev\/null 2>&1 && \(command -v pigz >\/dev\/null 2>&1 \|\| command -v gzip >\/dev\/null 2>&1\) && command -v tee >\/dev\/null 2>&1; then/,
    "single-pass listing must check (pigz || gzip) alongside mkfifo and tee",
  );
  assert.ok(block.includes('if pigz -dc "$root/oscar-state.tar.gz"; then'));
  assert.ok(block.includes('if gzip -dc "$root/oscar-state.tar.gz"; then'));
  assert.ok(
    block.includes(
      'tar -I "pigz -dc" -C "$combined_extract_dir" --no-same-owner -xf "$root/oscar-state.tar.gz" --files-from="$combined_raw_list"',
    ),
    "combined selective extraction must prefer tar -I \"pigz -dc\" when pigz is available",
  );
  assert.ok(
    block.includes(
      'tar -C "$combined_extract_dir" --no-same-owner -xzf "$root/oscar-state.tar.gz" --files-from="$combined_raw_list"',
    ),
    "combined selective extraction must retain tar -xzf fallback when pigz is unavailable",
  );

  // Extract the exact listing + fused single-pass extraction snippets from backup-check
  const listStart = block.indexOf("    state_listing=$backup_work/state-listing.txt");
  const listEnd = block.indexOf("    if ! $python_stream_inspected; then", listStart);
  assert.ok(listStart >= 0 && listEnd > listStart, "missing single-pass listing snippet");
  const listSnippet = block.slice(listStart, listEnd);

  const extractStart = block.indexOf("    single_pass_extracted=false");
  const extractEnd = block.indexOf("    journal_extract_dir=$combined_extract_dir", extractStart);
  assert.ok(extractStart >= 0 && extractEnd > extractStart, "missing combined extraction snippet");
  const extractSnippet = block.slice(extractStart, extractEnd);

  const work = mkdtempSync(resolve(tmpdir(), "oscar-backup-pigz-"));
  try {
    const srcDir = resolve(work, "src");
    mkdirSync(resolve(srcDir, "files/videos/retained-media/v1"), {recursive: true});
    mkdirSync(resolve(srcDir, "files/.dailyfile-journal/segments"), {recursive: true});
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/manifest.json"), "{\"ok\":true}\n");
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/frame-01.jpg"), "JPEGDATA");
    writeFileSync(resolve(srcDir, "files/.dailyfile-journal/segments/seg-001.bin"), "SEGDATA");
    writeFileSync(resolve(srcDir, "unrelated-heavy.bin"), "DO_NOT_EXTRACT");

    const rootDir = resolve(work, "backup-root");
    mkdirSync(rootDir, {recursive: true});
    const archivePath = resolve(rootDir, "oscar-state.tar.gz");
    execFileSync("tar", ["-C", srcDir, "-czf", archivePath, "."]);

    const resolveTool = (tool: string): string =>
      execFileSync("bash", ["-c", `command -v ${tool}`], {encoding: "utf8"}).trim();

    // Build a restricted PATH with NO pigz for the gzip fallback path
    const fallbackBin = resolve(work, "bin-no-pigz");
    mkdirSync(fallbackBin, {recursive: true});
    for (const tool of ["bash", "sh", "tar", "gzip", "mkfifo", "tee", "cut", "cat", "rm", "mkdir", "awk", "sort", "find"]) {
      symlinkSync(resolveTool(tool), resolve(fallbackBin, tool));
    }

    // Build a PATH with a tracked pigz shim that delegates to gzip -dc (portable across CI images)
    const pigzBin = resolve(work, "bin-with-pigz");
    mkdirSync(pigzBin, {recursive: true});
    for (const tool of ["bash", "sh", "tar", "gzip", "mkfifo", "tee", "cut", "cat", "rm", "mkdir", "awk", "sort", "find"]) {
      symlinkSync(resolveTool(tool), resolve(pigzBin, tool));
    }
    const pigzLog = resolve(work, "pigz-calls.log");
    const pigzShim = resolve(pigzBin, "pigz");
    writeFileSync(
      pigzShim,
      `#!/usr/bin/env bash\nprintf 'pigz %s\\n' "$*" >> "${pigzLog}"\nexec "${resolveTool("gzip")}" "$@"\n`,
    );
    chmodSync(pigzShim, 0o755);

    const runPathVariant = (label: string, pathEnv: string) => {
      const backupWork = resolve(work, `work-${label}`);
      const combinedExtractDir = resolve(backupWork, "state-combined-extracted");
      mkdirSync(combinedExtractDir, {recursive: true});
      const expectedInventory = resolve(backupWork, "expected-retained-members.txt");
      writeFileSync(expectedInventory, "0000000000000000000000000000000000000000000000000000000000000000|files/videos/retained-media/v1/manifest.json\n");
      const combinedRawList = resolve(backupWork, "combined-extract-raw.txt");
      writeFileSync(
        combinedRawList,
        "./files/.dailyfile-journal/segments\n./files/videos/retained-media/v1/manifest.json\n",
      );

      const script = [
        "set -euo pipefail",
        'fail() { echo "FAIL: $*" >&2; exit 1; }',
        `root=${JSON.stringify(rootDir)}`,
        `backup_work=${JSON.stringify(backupWork)}`,
        `expected_inventory=${JSON.stringify(expectedInventory)}`,
        `journal_confirmed_count=1`,
        `combined_raw_list=${JSON.stringify(combinedRawList)}`,
        listSnippet,
        extractSnippet,
      ].join("\n");

      execFileSync("bash", ["-c", script], {
        env: {PATH: pathEnv},
        encoding: "utf8",
      });
      return {
        listing: readFileSync(resolve(backupWork, "state-listing.txt"), "utf8"),
        types: readFileSync(resolve(backupWork, "state-types.txt"), "utf8"),
        extracted: readFileSync(
          resolve(combinedExtractDir, "files/videos/retained-media/v1/manifest.json"),
          "utf8",
        ),
        journalExtracted: readFileSync(
          resolve(combinedExtractDir, "files/.dailyfile-journal/segments/seg-001.bin"),
          "utf8",
        ),
        unrelatedPresent: existsSync(resolve(combinedExtractDir, "unrelated-heavy.bin")),
      };
    };

    const pigzOut = runPathVariant("pigz", pigzBin);
    const gzipOut = runPathVariant("gzip", fallbackBin);

    assert.equal(pigzOut.listing, gzipOut.listing);
    assert.equal(pigzOut.types, gzipOut.types);
    assert.equal(pigzOut.extracted, "{\"ok\":true}\n");
    assert.equal(gzipOut.extracted, "{\"ok\":true}\n");
    assert.equal(pigzOut.journalExtracted, "SEGDATA");
    assert.equal(gzipOut.journalExtracted, "SEGDATA");
    assert.equal(pigzOut.unrelatedPresent, false);
    assert.equal(gzipOut.unrelatedPresent, false);

    const pigzCalls = readFileSync(pigzLog, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(
      pigzCalls.length,
      1,
      `expected fused single-pass pigz -dc to handle listing, type-checking, and selective extraction in 1 pass, got: ${pigzCalls.join(" | ")}`,
    );
    assert.ok(pigzCalls[0]!.includes("-dc"), `expected -dc in single-pass call: ${pigzCalls[0]}`);
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
});

test("media-metadata-health streams GNU find into perl -0 -e without STDIN theft and matches exact inventory counts", () => {
  // Regression guard: no piped `perl - <<` heredoc (which steals STDIN from the pipe and kills find with SIGPIPE 141)
  assert.doesNotMatch(
    probe,
    /\|\s*perl\s+-\s*<</,
    "piping into `perl - <<` binds STDIN to the heredoc instead of the pipe and triggers SIGPIPE (141)",
  );

  const fnStart = probe.indexOf("media_metadata_health_json() {");
  assert.ok(fnStart >= 0, "missing media_metadata_health_json");
  const embeddedMarker = "  compose exec -T oscar sh -eu -c '\n    checkpoint_present=$1;";
  const markerPos = probe.indexOf(embeddedMarker, fnStart);
  assert.ok(markerPos >= 0, "missing media-metadata-health embedded shell");
  const contentStart = markerPos + "  compose exec -T oscar sh -eu -c '\n".length;
  const contentEnd = probe.indexOf("\n  ' media-metadata-health ", contentStart);
  assert.ok(contentEnd > contentStart, "missing media-metadata-health embedded shell terminator");
  const embedded = probe.slice(contentStart, contentEnd);

  assert.doesNotThrow(
    () => execFileSync("sh", ["-n"], {input: embedded, stdio: ["pipe", "pipe", "pipe"]}),
    "media-metadata-health embedded shell must parse cleanly under POSIX sh",
  );
  assert.match(
    embedded,
    /cleanup_inventory\(\)\s*\{\s*rm -f -- "\$inventory_file" "\$inventory_file\.status";\s*\}/,
    "cleanup_inventory must remove both $inventory_file and $inventory_file.status",
  );
  assert.match(
    embedded,
    /\)\s*\|\s*perl\s+-0\s+-e\s+"/,
    "media-metadata-health must pass the streaming inventory script via `perl -0 -e` so STDIN reads from find",
  );

  // Extract the exact streaming `find ... | perl ...` block from media-metadata-health
  const perlBranchStart = embedded.indexOf("      find_status=$inventory_file.status");
  const perlBranchEnd = embedded.indexOf("\n    else\n", perlBranchStart);
  assert.ok(perlBranchStart >= 0 && perlBranchEnd > perlBranchStart, "missing perl streaming inventory branch");
  const perlInventorySnippet = embedded.slice(perlBranchStart, perlBranchEnd);

  const tempRoot = mkdtempSync(resolve(tmpdir(), "oscar-media-meta-perl-"));
  try {
    // 1. Mixed retained-media/v1 fixture covering manifests, frame-01..05, partials, legacy markers, unsafe entries
    const v1 = resolve(tempRoot, "retained-media/v1");
    mkdirSync(resolve(v1, "events/2026/01/ev-1"), {recursive: true});
    mkdirSync(resolve(v1, "events/2026/01/ev-2"), {recursive: true});
    mkdirSync(resolve(v1, "retention-processed"), {recursive: true});

    writeFileSync(resolve(v1, "events/2026/01/ev-1/manifest.json"), "{}");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-01.jpg"), "1");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-02.jpg"), "2");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-03.jpg"), "3");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-04.jpg"), "4");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-05.jpg"), "5");
    writeFileSync(resolve(v1, "events/2026/01/ev-1/frame-06.jpg"), "6");
    writeFileSync(resolve(v1, "events/2026/01/ev-2/manifest.json"), "{}");
    writeFileSync(resolve(v1, "events/2026/01/ev-2/.deleted.json"), "{}");
    writeFileSync(resolve(v1, "events/2026/01/ev-2/frame-01.jpg.partial.123"), "p");
    writeFileSync(resolve(v1, "events/2026/01/ev-2/work.tmp"), "t");
    writeFileSync(resolve(v1, "retention-processed/obs-1.json"), "{}");
    writeFileSync(resolve(v1, "events/2026/01/ev-2/bad name.txt"), "u");
    symlinkSync("manifest.json", resolve(v1, "events/2026/01/ev-2/bad-link"));

    const runExtractedPerlSnippet = (targetRoot: string, statusWorkDir: string): string => {
      const invFile = resolve(statusWorkDir, "inventory");
      const driver = [
        `root=${JSON.stringify(targetRoot)}`,
        `inventory_file=${JSON.stringify(invFile)}`,
        'cleanup_inventory() { rm -f -- "$inventory_file" "$inventory_file.status"; }',
        "trap cleanup_inventory EXIT HUP INT TERM",
        perlInventorySnippet,
        'printf "%s\\n" "$inventory"',
      ].join("\n");
      return execFileSync("sh", ["-eu", "-c", driver, "media-metadata-health-test"], {
        encoding: "utf8",
      }).trim();
    };

    const workDir = resolve(tempRoot, "work");
    mkdirSync(workDir, {recursive: true});

    // Expected: total=20, regular=13, directories=6, manifests=2, jpegs=5,
    //           legacy_processed=1, legacy_deleted=1, partials=2, unsafe=2
    assert.equal(runExtractedPerlSnippet(v1, workDir), "20|13|6|2|5|1|1|2|2");
    assert.deepEqual(readdirSync(workDir), [], "status temp file must be cleaned up after success");

    // 2. Empty retained-media/v1 directory must succeed with all zeroes
    const emptyV1 = resolve(tempRoot, "empty-v1");
    mkdirSync(emptyV1, {recursive: true});
    assert.equal(runExtractedPerlSnippet(emptyV1, workDir), "0|0|0|0|0|0|0|0|0");

    // 3. >64 KiB find stream guarantees SIGPIPE (141) if STDIN is ever stolen from the pipe again
    const bulkV1 = resolve(tempRoot, "bulk-v1");
    const bulkEventDir = resolve(bulkV1, "events/2026/01/bulk-sigpipe-check-event-with-a-reasonably-long-directory-name");
    mkdirSync(bulkEventDir, {recursive: true});
    writeFileSync(resolve(bulkEventDir, "manifest.json"), "{}");
    for (let i = 1; i <= 5; i++) {
      writeFileSync(resolve(bulkEventDir, `frame-0${i}.jpg`), "j");
    }
    for (let i = 1; i <= 1500; i++) {
      writeFileSync(resolve(bulkEventDir, `extra-${String(i).padStart(4, "0")}.bin`), "");
    }
    assert.equal(runExtractedPerlSnippet(bulkV1, workDir), "1510|1506|4|1|5|0|0|0|0");

    // 4. Newline in filename must fail closed with exit 21 and clean up $inventory_file.status
    const badV1 = resolve(tempRoot, "bad-v1");
    mkdirSync(resolve(badV1, "events/ev-bad"), {recursive: true});
    writeFileSync(resolve(badV1, "events/ev-bad/bad\nname.jpg"), "x");
    assert.throws(
      () => runExtractedPerlSnippet(badV1, workDir),
      (err: unknown) => (err as {status?: number}).status === 21,
      "newline filename must fail closed with exit code 21",
    );
    assert.deepEqual(readdirSync(workDir), [], "cleanup_inventory trap must remove .status file on exit 21");

    // 5. Full embedded media-metadata-health script produces identical JSON under perl and awk fallback
    const rewrittenFull = embedded.replace(
      "root=/var/lib/oscar/files/videos/retained-media/v1",
      `root=${JSON.stringify(v1)}`,
    );
    const perlJson = JSON.parse(
      execFileSync("sh", ["-eu", "-c", rewrittenFull, "media-metadata-health", "false", "false", "null"], {
        encoding: "utf8",
      }).trim(),
    ) as Record<string, unknown>;

    const resolveTool = (tool: string): string =>
      execFileSync("bash", ["-c", `command -v ${tool}`], {encoding: "utf8"}).trim();
    const noPerlBin = resolve(tempRoot, "bin-no-perl");
    mkdirSync(noPerlBin, {recursive: true});
    for (const tool of ["sh", "mktemp", "rm", "find", "cat", "awk", "grep", "stat", "od", "tr", "wc", "sort"]) {
      symlinkSync(resolveTool(tool), resolve(noPerlBin, tool));
    }
    const awkJson = JSON.parse(
      execFileSync("sh", ["-eu", "-c", rewrittenFull, "media-metadata-health", "false", "false", "null"], {
        env: {PATH: noPerlBin},
        encoding: "utf8",
      }).trim(),
    ) as Record<string, unknown>;

    assert.deepEqual(perlJson, awkJson, "streaming perl inventory must match awk fallback exactly");
    assert.equal(perlJson.rootPresent, true);
    assert.equal(perlJson.totalEntries, 20);
    assert.equal(perlJson.regularFiles, 13);
    assert.equal(perlJson.directories, 6);
    assert.equal(perlJson.retainedManifestFiles, 2);
    assert.equal(perlJson.retainedJpegFiles, 5);
    assert.equal(perlJson.legacyProcessedMarkerFiles, 1);
    assert.equal(perlJson.legacyDeletionTombstones, 1);
    assert.equal(perlJson.partialArtifacts, 2);
    assert.equal(perlJson.unsafeEntries, 2);

    // 6. --indexes-only skips v1/events and v2/events while still auditing checkpoint & index directories
    const indexesOnlyJson = JSON.parse(
      execFileSync("sh", ["-eu", "-c", rewrittenFull, "media-metadata-health", "false", "false", "null", "true"], {
        encoding: "utf8",
      }).trim(),
    ) as Record<string, unknown>;
    assert.equal(indexesOnlyJson.rootPresent, true);
    assert.equal(indexesOnlyJson.retainedManifestFiles, 0);
    assert.equal(indexesOnlyJson.retainedJpegFiles, 0);
    assert.equal(indexesOnlyJson.legacyProcessedMarkerFiles, 1);
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
});

test("backup-check compiled C and Python 3 fallback single-pass inspectors match exactly, handle >100-char GNU/PAX paths, reject tampering/traversal/symlinks, and selectively extract witnesses", () => {
  const block = probe.slice(probe.indexOf("  backup-check)"), probe.indexOf("  restore-drill)"));
  const listStart = block.indexOf("    state_listing=$backup_work/state-listing.txt");
  const listEnd = block.indexOf("    if ! $python_stream_inspected; then", listStart);
  assert.ok(listStart >= 0 && listEnd > listStart, "missing single-pass listing snippet");
  const listSnippet = block.slice(listStart, listEnd);

  const work = mkdtempSync(resolve(tmpdir(), "oscar-backup-c-py-"));
  try {
    const longEventId = "event-2026-12-11-very-long-identifier-exceeding-one-hundred-characters-for-gnu-and-pax-tar-headers-0001";
    const longManifestRel = `files/videos/retained-media/v1/events/${longEventId}/lanes/lane-50/cameras/cam-01/manifest.json`;
    assert.ok(longManifestRel.length > 120, "expected >100-char retained manifest path");
    const srcDir = resolve(work, "src");
    mkdirSync(resolve(srcDir, "files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1"), {recursive: true});
    mkdirSync(resolve(srcDir, `files/videos/retained-media/v1/events/${longEventId}/lanes/lane-50/cameras/cam-01`), {recursive: true});
    mkdirSync(resolve(srcDir, "files/videos/retained-media/v1/retention-processed-index"), {recursive: true});
    mkdirSync(resolve(srcDir, "files/videos/retained-media/v1/deletion-index/aa"), {recursive: true});
    mkdirSync(resolve(srcDir, "files/.dailyfile-journal/segments/lane-1/2026-12-10"), {recursive: true});
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/.metadata-reclamation-checkpoint.json"), "{\"schemaVersion\":2}\n");
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/retention-processed-index/0000000000000000001-00.idx"), "IDX1");
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/deletion-index/aa/aabb.idx"), "DEL1");
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/manifest.json"), "{\"ok\":true}\n");
    writeFileSync(resolve(srcDir, "files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/frame-01.jpg"), "JPEG1");
    writeFileSync(resolve(srcDir, longManifestRel), "{\"longPath\":true}\n");
    writeFileSync(resolve(srcDir, "files/.dailyfile-journal/segments/lane-1/2026-12-10/000001.seg"), "SEGDATA");
    writeFileSync(resolve(srcDir, "unrelated-heavy.bin"), "DO_NOT_EXTRACT");

    const gnuArchivePath = resolve(work, "gnu-oscar-state.tar.gz");
    const paxArchivePath = resolve(work, "pax-oscar-state.tar.gz");
    execFileSync("tar", ["--format=gnu", "-C", srcDir, "-czf", gnuArchivePath, "."]);
    execFileSync("tar", ["--format=posix", "-C", srcDir, "-czf", paxArchivePath, "."]);
    const gnuSha = execFileSync("sha256sum", [gnuArchivePath], {encoding: "utf8"}).trim().split(/\s+/)[0]!;
    const paxSha = execFileSync("sha256sum", [paxArchivePath], {encoding: "utf8"}).trim().split(/\s+/)[0]!;

    const badSymArchive = resolve(work, "bad-sym.tar.gz");
    execFileSync("python3", ["-c", `
import io, tarfile, sys
with tarfile.open(sys.argv[1], "w:gz") as tf:
    ti = tarfile.TarInfo("./files/.dailyfile-journal/segments/evil-link")
    ti.type = tarfile.SYMTYPE
    ti.linkname = "/etc/passwd"
    tf.addfile(ti)
`, badSymArchive]);
    const badSymSha = execFileSync("sha256sum", [badSymArchive], {encoding: "utf8"}).trim().split(/\s+/)[0]!;

    const badTravArchive = resolve(work, "bad-trav.tar.gz");
    execFileSync("python3", ["-c", `
import io, tarfile, sys
with tarfile.open(sys.argv[1], "w:gz") as tf:
    ti = tarfile.TarInfo("../escape.txt")
    ti.size = 1
    tf.addfile(ti, io.BytesIO(b"x"))
`, badTravArchive]);
    const badTravSha = execFileSync("sha256sum", [badTravArchive], {encoding: "utf8"}).trim().split(/\s+/)[0]!;

    const runInspector = (label: string, expectedSha: string, customArchive: string, forcePython: boolean) => {
      const backupWork = resolve(work, `work-${label}`);
      mkdirSync(backupWork, {recursive: true});
      const targetRoot = resolve(work, `root-${label}`);
      mkdirSync(targetRoot, {recursive: true});
      execFileSync("cp", [customArchive, resolve(targetRoot, "oscar-state.tar.gz")]);
      const expectedInventory = resolve(backupWork, "expected-retained-members.txt");
      writeFileSync(
        expectedInventory,
        "M|files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/manifest.json|sha|12\n" +
        `M|${longManifestRel}|sha|18\n` +
        "J|files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/frame-01.jpg|sha|5\n",
      );
      const script = [
        "set -Eeuo pipefail",
        'fail() { echo "FAIL: $*" >&2; exit 1; }',
        `export OSCAR_PROBE_FORCE_PYTHON_TAR=${forcePython ? "1" : "0"}`,
        `root=${JSON.stringify(targetRoot)}`,
        `backup_work=${JSON.stringify(backupWork)}`,
        `expected_inventory=${JSON.stringify(expectedInventory)}`,
        "journal_confirmed_count=1",
        `oscar_state_sha=${JSON.stringify(expectedSha)}`,
        listSnippet,
        'printf "%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\\n" "$use_c_inspector" "$python_stream_inspected" "$state_sha_verified" "$member_count" "$duck_scratch_excluded" "$retained_prefix" "$checkpoint_included" "$processed_indexes" "$deletion_indexes" "$retained_manifests" "$retained_jpegs"',
      ].join("\n");
      const out = execFileSync("bash", ["-c", script], {encoding: "utf8"}).trim();
      return {out, backupWork};
    };

    let cFieldsGnu: string[] | undefined;
    for (const forcePython of [false, true]) {
      const mode = forcePython ? "py" : "c";
      for (const [fmt, arch, sha] of [
        ["gnu", gnuArchivePath, gnuSha],
        ["pax", paxArchivePath, paxSha],
      ] as const) {
        const ok = runInspector(`ok-${mode}-${fmt}`, sha, arch, forcePython);
        const fields = ok.out.split("|");
        if (forcePython) {
          assert.equal(fields[0], "false", "forced python mode must not use C inspector");
        }
        assert.equal(fields[1], "true", `${mode}/${fmt}: expected single-pass streaming inspection`);
        assert.equal(fields[2], "true", `${mode}/${fmt}: expected compressed SHA-256 verified`);
        assert.equal(fields[4], "true", `${mode}/${fmt}: duck_scratch_excluded`);
        assert.equal(fields[5], "true", `${mode}/${fmt}: retained_prefix`);
        assert.equal(fields[6], "true", `${mode}/${fmt}: checkpoint_included`);
        assert.equal(fields[7], "1", `${mode}/${fmt}: processed_indexes`);
        assert.equal(fields[8], "1", `${mode}/${fmt}: deletion_indexes`);
        assert.equal(fields[9], "2", `${mode}/${fmt}: retained_manifests (short + >100-char long)`);
        assert.equal(fields[10], "1", `${mode}/${fmt}: retained_jpegs`);
        assert.equal(
          readFileSync(resolve(ok.backupWork, "state-combined-extracted/files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/manifest.json"), "utf8"),
          "{\"ok\":true}\n",
        );
        assert.equal(
          readFileSync(resolve(ok.backupWork, `state-combined-extracted/${longManifestRel}`), "utf8"),
          "{\"longPath\":true}\n",
        );
        assert.equal(
          readFileSync(resolve(ok.backupWork, "state-combined-extracted/files/.dailyfile-journal/segments/lane-1/2026-12-10/000001.seg"), "utf8"),
          "SEGDATA",
        );
        assert.equal(existsSync(resolve(ok.backupWork, "state-combined-extracted/unrelated-heavy.bin")), false);
        if (!forcePython && fmt === "gnu") {
          cFieldsGnu = fields.slice(1);
        } else if (forcePython && fmt === "gnu" && cFieldsGnu) {
          assert.deepEqual(fields.slice(1), cFieldsGnu, "C and Python streaming inspectors must report identical summary fields");
        }
      }

      if (!forcePython) {
        // Regression test: multi-month 50-lane deployments exceed 4,096 processed-index files;
        // C inspector must grow dynamically (past old fixed MAX_WANT=4096) and deduplicate via qsort/bsearch.
        const largeWork = resolve(work, "work-large-want-c");
        mkdirSync(largeWork, {recursive: true});
        const largeRoot = resolve(work, "root-large-want-c");
        mkdirSync(largeRoot, {recursive: true});
        execFileSync("cp", [gnuArchivePath, resolve(largeRoot, "oscar-state.tar.gz")]);
        const largeInv = resolve(largeWork, "expected-retained-members.txt");
        const invLines: string[] = [];
        for (let i = 0; i < 5200; i++) {
          invLines.push(`P|files/videos/retained-media/v1/retention-processed-index/${String(i).padStart(19, "0")}-00.idx|sha|36`);
        }
        // Include duplicates and real archive targets after entry #5200 to test realloc + qsort + bsearch
        invLines.push(
          "P|files/videos/retained-media/v1/retention-processed-index/0000000000000000001-00.idx|sha|36",
          "M|files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/manifest.json|sha|12",
          `M|${longManifestRel}|sha|18`,
          "J|files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/frame-01.jpg|sha|5",
        );
        writeFileSync(largeInv, `${invLines.join("\n")}\n`);
        const largeScript = [
          "set -Eeuo pipefail",
          'fail() { echo "FAIL: $*" >&2; exit 1; }',
          "export OSCAR_PROBE_FORCE_PYTHON_TAR=0",
          `root=${JSON.stringify(largeRoot)}`,
          `backup_work=${JSON.stringify(largeWork)}`,
          `expected_inventory=${JSON.stringify(largeInv)}`,
          "journal_confirmed_count=1",
          `oscar_state_sha=${JSON.stringify(gnuSha)}`,
          listSnippet,
          'printf "%s|%s|%s\\n" "$use_c_inspector" "$python_stream_inspected" "$state_sha_verified"',
        ].join("\n");
        const largeOut = execFileSync("bash", ["-c", largeScript], {encoding: "utf8"}).trim();
        assert.equal(largeOut, "true|true|true", "C inspector must handle >5,200 expected inventory entries cleanly");
        assert.equal(
          readFileSync(resolve(largeWork, "state-combined-extracted/files/videos/retained-media/v1/events/ev-1/lanes/l1/cameras/c1/manifest.json"), "utf8"),
          "{\"ok\":true}\n",
        );
      }

      assert.throws(
        () => runInspector(`bad-sha-${mode}`, "0".repeat(64), gnuArchivePath, forcePython),
        /Independent OSCAR state archive checksum verification failed/,
      );
      assert.throws(
        () => runInspector(`bad-sym-${mode}`, badSymSha, badSymArchive, forcePython),
        /non-regular\/non-directory member/,
      );
      assert.throws(
        () => runInspector(`bad-trav-${mode}`, badTravSha, badTravArchive, forcePython),
        /absolute or traversal member/,
      );
    }
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
});

test("backup-check runs oscar.sh backup-verify concurrently with independent stream inspection and supports opt-in --skip-redundant-backup-reverify", () => {
  const block = probe.slice(probe.indexOf("  backup-check)"), probe.indexOf("  restore-drill)"));
  const launchIdx = block.indexOf("sudo bash oscar.sh backup-verify");
  const streamIdx = block.indexOf("backup-check: inspecting oscar-state.tar.gz stream + compressed SHA-256");
  const waitIdx = block.indexOf('wait "$backup_verify_pid" || true');
  const receiptIdx = block.indexOf("SELECT count(*) FROM oscar_backup_epoch");
  assert.ok(launchIdx > 0 && streamIdx > launchIdx, "backup-verify must launch before independent stream inspection");
  assert.ok(waitIdx > streamIdx, "backup-verify must be awaited after independent stream inspection overlaps it");
  assert.ok(receiptIdx > waitIdx, "catalog receipt query must run only after concurrent backup-verify finishes");
  assert.ok(block.includes('if [[ ${1:-} == --skip-redundant-backup-reverify ]]; then'));
  assert.ok(block.includes('"redundantBackupReverifySkipped":%s'));
  assert.ok(block.includes("if [[ -n ${backup_verify_pid:-} ]]; then"), "cleanup_backup_check must reap background backup-verify");
  assert.ok(
    block.includes('if [[ $status -ne 0 && -n ${LAST_FAIL_MSG:-} ]]; then'),
    "cleanup_backup_check must re-emit LAST_FAIL_MSG after reaping concurrent backup-verify so real failure reason is never buried",
  );
  const storageScenario = readFileSync(resolve("src/scenarios/storage.ts"), "utf8");
  assert.ok(
    storageScenario.includes('this.config.skipRedundantBackupReverify'),
    "storageLifecycle must wire skipRedundantBackupReverify to backup-check",
  );
});

test("compaction-health uses set-based stream_set_flags join instead of per-generation LATERAL UNION", () => {
  const start = probe.indexOf("  compaction-health)");
  const end = probe.indexOf("  foundation-40-health)", start);
  assert.ok(start > 0 && end > start, "missing compaction-health block");
  const block = probe.slice(start, end);
  assert.ok(block.includes("stream_set_flags AS ("), "expected pre-aggregated stream_set_flags CTE");
  assert.ok(block.includes("bad_stream_set_generations AS ("), "expected bad_stream_set_generations filter CTE");
  assert.ok(block.includes("bad_schema_pairs AS ("), "expected set-based bad_schema_pairs CTE");
  assert.doesNotMatch(
    block,
    /FROM oscar_archive_generation g\s+JOIN LATERAL/,
    "compaction-health must not run per-generation LATERAL UNION over 175k+ archive generations",
  );
});
