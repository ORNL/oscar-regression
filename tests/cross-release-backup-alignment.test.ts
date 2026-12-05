import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash, createHmac} from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import test from "node:test";
import {classifyFailure} from "../src/reporter.js";
import {
  assessBackupPreflight,
  assessSingleModeBackupSnapshotLayout,
  type BackupPreflightProbe,
} from "../src/storage-oracles.js";

const probe = readFileSync(resolve("scripts/oscar-storage-regression-probe.sh"), "utf8");
const storageScenario = readFileSync(resolve("src/scenarios/storage.ts"), "utf8");
const navScenario = readFileSync(resolve("src/scenarios/navigation-and-health.ts"), "utf8");

function functionSource(name: string, close: "}" | ")" = "}"): string {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (close === ")") {
    const match = probe.match(new RegExp(`^${escaped}\\(\\) \\(\\n[\\s\\S]*?^\\)$`, "mu"));
    assert.ok(match?.[0], `missing subshell function ${name}`);
    return match[0];
  }
  const singleLine = probe.match(new RegExp(`^${escaped}\\(\\) \\{[^\\n]+\\}$`, "mu"));
  if (singleLine?.[0]) return singleLine[0];
  const multiLine = probe.match(new RegExp(`^${escaped}\\(\\) \\{\\n[\\s\\S]*?^\\}`, "mu"));
  assert.ok(multiLine?.[0], `missing function ${name}`);
  return multiLine[0];
}

const DEPLOYMENT_ID = "11111111-2222-4333-8444-555555555555";
const BACKUP_KEY = "regression-deterministic-backup-key-for-unit-tests";

function writeStorageRootMarker(backupDir: string, deploymentId = DEPLOYMENT_ID): void {
  const marker = join(backupDir, ".oscar-storage-root");
  writeFileSync(
    marker,
    [
      "format=oscar-storage-root-identity",
      "version=1",
      `deployment_id=${deploymentId}`,
      "root_kind=backup",
      "adoption=new",
      "claimed_at=2026-12-05T10:00:00Z",
      "adopted_at=none",
      "adopted_by=none",
      "",
    ].join("\n"),
    {mode: 0o600},
  );
  chmodSync(marker, 0o600);
}

function createAuthenticSnapshot(options: {
  backupDir: string;
  backupId: string;
  oscarVersion: string;
  epochUuid: string;
  schemaVersion?: number;
  key?: string;
  writeCurrent?: boolean;
}): string {
  const {
    backupDir,
    backupId,
    oscarVersion,
    epochUuid,
    schemaVersion = 2,
    key = BACKUP_KEY,
    writeCurrent = false,
  } = options;
  const snapDir = join(backupDir, backupId);
  mkdirSync(snapDir, {mode: 0o700});
  chmodSync(snapDir, 0o700);

  const epochContent = [
    "{",
    '  "format": "oscar-backup-epoch",',
    `  "version": ${schemaVersion},`,
    `  "backupEpochId": "${epochUuid}",`,
    `  "backupId": "${backupId}",`,
    '  "createdAt": "2026-12-05T12:00:00Z",',
    `  "oscarVersion": "${oscarVersion}",`,
    '  "postgresLsn": "0/1A000060",',
    '  "archiveRoot": "/var/lib/oscar/archive",',
    '  "secrets": "AES-256-CBC/PBKDF2 with HMAC-SHA-256 manifest authentication; key stored separately",',
    '  "state": "CREATED"',
    "}",
    "",
  ].join("\n");
  const statePayload = Buffer.from(`state-${backupId}-${oscarVersion}\n`, "utf8");
  const archivePayload = Buffer.from(`archive-${backupId}-${oscarVersion}\n`, "utf8");

  writeFileSync(join(snapDir, "epoch.json"), epochContent, {mode: 0o600});
  writeFileSync(join(snapDir, "oscar-state.tar.gz"), statePayload, {mode: 0o600});
  writeFileSync(join(snapDir, "archive.tar.gz"), archivePayload, {mode: 0o600});

  const sha = (buf: Buffer | string) => createHash("sha256").update(buf).digest("hex");
  const stateSha = sha(statePayload);
  const sumsLines = [
    `${sha(archivePayload)}  ./archive.tar.gz`,
    `${sha(epochContent)}  ./epoch.json`,
    `${stateSha}  ./oscar-state.tar.gz`,
    "",
  ].join("\n");
  writeFileSync(join(snapDir, "SHA256SUMS"), sumsLines, {mode: 0o600});
  const sumsHmac = createHmac("sha256", key).update(sumsLines, "utf8").digest("base64");
  writeFileSync(join(snapDir, "SHA256SUMS.hmac"), `${sumsHmac}\n`, {mode: 0o600});
  writeFileSync(join(snapDir, "VERIFIED"), "2026-12-05T12:01:00Z\n", {mode: 0o600});
  chmodSync(join(snapDir, "VERIFIED"), 0o600);

  const jcHead = [
    "format=oscar-journal-backup-confirmation",
    "version=2",
    `backup_id=${backupId}`,
    `oscar_state_sha256=${stateSha}`,
    "",
  ].join("\n");
  const jcHmac = createHmac("sha256", key).update(jcHead, "utf8").digest("base64");
  writeFileSync(join(snapDir, "JOURNAL_CONFIRMED"), `${jcHead}hmac_sha256=${jcHmac}\n`, {mode: 0o600});
  chmodSync(join(snapDir, "JOURNAL_CONFIRMED"), 0o600);

  if (writeCurrent) {
    const curHead = [
      "format=oscar-current-backup",
      "version=1",
      `backup_id=${backupId}`,
      "",
    ].join("\n");
    const curHmac = createHmac("sha256", key).update(curHead, "utf8").digest("base64");
    const currentFile = join(backupDir, "CURRENT");
    writeFileSync(currentFile, `${curHead}hmac_sha256=${curHmac}\n`, {mode: 0o600});
    chmodSync(currentFile, 0o600);
  }
  return snapDir;
}

function runSnapshotAudit(backupDir: string, currentBackupId: string, expectedRelease: string): string {
  const helpers = [
    functionSource("fail"),
    functionSource("valid_backup_id"),
    functionSource("valid_oscar_semver"),
    functionSource("audit_single_mode_backup_snapshots", ")"),
  ].join("\n");
  const script = `set -Eeuo pipefail
${helpers}
audit_single_mode_backup_snapshots "$1" "$2" "$3"
`;
  return execFileSync("bash", ["-c", script, "snapshot-audit-test", backupDir, currentBackupId, expectedRelease], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runPreflightBash(options: {
  backupDir: string;
  keyFile: string;
  expectedRelease: string;
  envRelease?: string;
  backupMode?: string;
  deploymentId?: string;
  storageScript: string;
}): BackupPreflightProbe {
  const helpers = [
    functionSource("fail"),
    functionSource("valid_uuid"),
    functionSource("valid_backup_id"),
    functionSource("valid_oscar_semver"),
    functionSource("valid_backup_relative_path"),
    functionSource("sha256_file"),
    functionSource("file_size"),
    functionSource("file_owner_id"),
    functionSource("file_group_id"),
    functionSource("file_mode"),
    functionSource("identity_value"),
    functionSource("json_escape_string"),
    functionSource("storage_script_supports_cross_release_handover"),
    functionSource("inspect_backup_preflight", ")"),
  ].join("\n");
  const script = `set -Eeuo pipefail
${helpers}
calculate_current_pointer_hmac() {
  local pointer=$1 key_file=$2 key
  key=$(cat "$key_file")
  head -n 3 "$pointer" | openssl dgst -sha256 -hmac "$key" -binary | openssl base64 -A
}
calculate_backup_manifest_hmac() {
  local root=$1 key_file=$2 key
  key=$(cat "$key_file")
  openssl dgst -sha256 -hmac "$key" -binary "$root/SHA256SUMS" | openssl base64 -A
}
calculate_journal_confirmation_hmac() {
  local receipt=$1 key_file=$2 key
  key=$(cat "$key_file")
  head -n 4 "$receipt" | openssl dgst -sha256 -hmac "$key" -binary | openssl base64 -A
}
inspect_backup_preflight "$1" "$2" "oscar:test" "$3" "$4" "$5" "$6" "$7"
`;
  const stdout = execFileSync("bash", [
    "-c",
    script,
    "preflight-test",
    options.backupDir,
    options.keyFile,
    options.expectedRelease,
    options.envRelease ?? options.expectedRelease,
    options.backupMode ?? "single",
    options.deploymentId ?? DEPLOYMENT_ID,
    options.storageScript,
  ], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  return JSON.parse(stdout) as BackupPreflightProbe;
}

test("backup-check snapshot audit passes with 1 current-release snapshot and preserves valid prior-release snapshots", () => {
  const work = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "oscar-backup-audit-ok-")));
  const backupDir = join(work, "backups");
  try {
    mkdirSync(backupDir, {mode: 0o700});
    chmodSync(backupDir, 0o700);
    writeStorageRootMarker(backupDir);

    const curId = "20261205T140000Z-aaaa1111";
    createAuthenticSnapshot({
      backupDir,
      backupId: curId,
      oscarVersion: "4.2.0",
      epochUuid: "aaaaaaaa-1111-4111-8111-111111111111",
      writeCurrent: true,
    });
    assert.equal(runSnapshotAudit(backupDir, curId, "4.2.0"), "1|0");

    // Preserve one prior-release (4.1.3) schema-v2 recovery point alongside 4.2.0 CURRENT
    createAuthenticSnapshot({
      backupDir,
      backupId: "20261204T090000Z-bbbb2222",
      oscarVersion: "4.1.3",
      epochUuid: "bbbbbbbb-2222-4222-8222-222222222222",
    });
    assert.equal(runSnapshotAudit(backupDir, curId, "4.2.0"), "1|1");

    // Preserve a second prior-release (4.1.2) schema-v2 recovery point across multiple upgrades
    createAuthenticSnapshot({
      backupDir,
      backupId: "20261201T080000Z-cccc3333",
      oscarVersion: "4.1.2",
      epochUuid: "cccccccc-3333-4333-8333-333333333333",
    });
    assert.equal(runSnapshotAudit(backupDir, curId, "4.2.0"), "1|2");
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
});

test("backup-check snapshot audit fails on duplicate same-release snapshots, staging residue, and malformed directories", () => {
  const makeBase = (): {work: string; backupDir: string; curId: string} => {
    const work = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "oscar-backup-audit-fail-")));
    const backupDir = join(work, "backups");
    mkdirSync(backupDir, {mode: 0o700});
    chmodSync(backupDir, 0o700);
    writeStorageRootMarker(backupDir);
    const curId = "20261205T140000Z-aaaa1111";
    createAuthenticSnapshot({
      backupDir,
      backupId: curId,
      oscarVersion: "4.2.0",
      epochUuid: "aaaaaaaa-1111-4111-8111-111111111111",
      writeCurrent: true,
    });
    return {work, backupDir, curId};
  };

  // Case 1: 2 same-release snapshots MUST FAIL
  {
    const {work, backupDir, curId} = makeBase();
    try {
      createAuthenticSnapshot({
        backupDir,
        backupId: "20261205T130000Z-dddd4444",
        oscarVersion: "4.2.0",
        epochUuid: "dddddddd-4444-4444-8444-444444444444",
      });
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"));
    } finally {
      rmSync(work, {recursive: true, force: true});
    }
  }

  // Case 2: Leftover .partial, .CURRENT.tmp.*, and .deleting-* entries MUST FAIL
  for (const residue of [
    "20261205T130000Z-dddd4444.partial",
    ".CURRENT.tmp.Ab12Cd",
    ".deleting-20261205T130000Z-dddd4444",
  ]) {
    const {work, backupDir, curId} = makeBase();
    try {
      const target = join(backupDir, residue);
      if (residue.startsWith(".CURRENT.tmp")) writeFileSync(target, "tmp\n", {mode: 0o600});
      else mkdirSync(target, {mode: 0o700});
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"), `must reject staging residue ${residue}`);
    } finally {
      rmSync(work, {recursive: true, force: true});
    }
  }

  // Case 3: Malformed extra directory (non-backup-ID name) MUST FAIL
  {
    const {work, backupDir, curId} = makeBase();
    try {
      mkdirSync(join(backupDir, "malformed-extra-dir"), {mode: 0o700});
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"));
    } finally {
      rmSync(work, {recursive: true, force: true});
    }
  }

  // Case 4: Non-v2 (schema version 1) snapshot directory MUST FAIL
  {
    const {work, backupDir, curId} = makeBase();
    try {
      createAuthenticSnapshot({
        backupDir,
        backupId: "20261203T090000Z-eeee5555",
        oscarVersion: "3.10.0",
        epochUuid: "eeeeeeee-5555-4555-8555-555555555555",
        schemaVersion: 1,
      });
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"));
    } finally {
      rmSync(work, {recursive: true, force: true});
    }
  }

  // Case 5: Valid-named extra directory missing required markers or with invalid oscarVersion MUST FAIL
  {
    const {work, backupDir, curId} = makeBase();
    try {
      const badSnap = createAuthenticSnapshot({
        backupDir,
        backupId: "20261203T100000Z-ffff6666",
        oscarVersion: "not-a-semver",
        epochUuid: "ffffffff-6666-4666-8666-666666666666",
      });
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"));
      rmSync(badSnap, {recursive: true, force: true});

      const incompleteSnap = createAuthenticSnapshot({
        backupDir,
        backupId: "20261203T110000Z-12345678",
        oscarVersion: "4.1.3",
        epochUuid: "12345678-6666-4666-8666-666666666666",
      });
      unlinkSync(join(incompleteSnap, "JOURNAL_CONFIRMED"));
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"));
    } finally {
      rmSync(work, {recursive: true, force: true});
    }
  }

  // Case 6: Symlink inside backup root MUST FAIL
  {
    const {work, backupDir, curId} = makeBase();
    try {
      symlinkSync(join(backupDir, curId), join(backupDir, "20261204T090000Z-99998888"));
      assert.throws(() => runSnapshotAudit(backupDir, curId, "4.2.0"));
    } finally {
      rmSync(work, {recursive: true, force: true});
    }
  }
});

test("backup-preflight bash probe + oracle classify empty, current-release, prior-release handover supported/unsupported, and corrupt CURRENT", () => {
  const work = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), "oscar-backup-preflight-")));
  const keyFile = join(work, "backup-key.txt");
  const legacyStorageSh = join(work, "oscar-storage-legacy.sh");
  const handoverStatus13Sh = join(work, "oscar-storage-status13.sh");
  const handoverPriorReleaseSh = join(work, "oscar-storage-prior-release.sh");
  try {
    writeFileSync(keyFile, BACKUP_KEY, {mode: 0o600});
    writeFileSync(
      legacyStorageSh,
      [
        "#!/usr/bin/env bash",
        "accepted_schema_v2_backup_for_cleanup() { return 10; }",
        "cleanup_noncurrent_backup_snapshots() { accepted_schema_v2_backup_for_cleanup \"$1\"; }",
        "",
      ].join("\n"),
      {mode: 0o600},
    );
    writeFileSync(
      handoverStatus13Sh,
      [
        "#!/usr/bin/env bash",
        "accepted_schema_v2_backup_for_cleanup() { return 13; }",
        "warn_preserved_backup_cleanup_candidate() { case $2 in 13) echo preserved ;; esac; }",
        "cleanup_noncurrent_backup_snapshots() { accepted_schema_v2_backup_for_cleanup \"$1\" || [[ $? == 13 ]]; }",
        "",
      ].join("\n"),
      {mode: 0o600},
    );
    writeFileSync(
      handoverPriorReleaseSh,
      [
        "#!/usr/bin/env bash",
        "accepted_schema_v2_backup_for_cleanup() { echo prior-release; return 0; }",
        "cleanup_noncurrent_backup_snapshots() { echo handover; }",
        "",
      ].join("\n"),
      {mode: 0o600},
    );

    // 1. empty
    const emptyRoot = join(work, "empty-backups");
    mkdirSync(emptyRoot, {mode: 0o700});
    chmodSync(emptyRoot, 0o700);
    writeStorageRootMarker(emptyRoot);
    const emptyRaw = runPreflightBash({
      backupDir: emptyRoot,
      keyFile,
      expectedRelease: "4.2.0",
      storageScript: legacyStorageSh,
    });
    const emptyAssessment = assessBackupPreflight(emptyRaw, "4.2.0");
    assert.equal(emptyAssessment.passed, true);
    assert.equal(emptyAssessment.state, "empty");
    assert.equal(emptyRaw.currentPresent, false);
    assert.equal(emptyRaw.currentBackupId, null);
    assert.equal(emptyRaw.priorReleaseVersion, null);

    // 2. current-release
    const currentRoot = join(work, "current-backups");
    mkdirSync(currentRoot, {mode: 0o700});
    chmodSync(currentRoot, 0o700);
    writeStorageRootMarker(currentRoot);
    const curId = "20261205T150000Z-11223344";
    createAuthenticSnapshot({
      backupDir: currentRoot,
      backupId: curId,
      oscarVersion: "4.2.0",
      epochUuid: "11223344-1111-4111-8111-111111111111",
      writeCurrent: true,
    });
    const currentRaw = runPreflightBash({
      backupDir: currentRoot,
      keyFile,
      expectedRelease: "4.2.0",
      storageScript: legacyStorageSh,
    });
    const currentAssessment = assessBackupPreflight(currentRaw, "4.2.0");
    assert.equal(currentAssessment.passed, true);
    assert.equal(currentAssessment.state, "current-release");
    assert.equal(currentRaw.currentBackupId, curId);
    assert.equal(currentRaw.currentReleaseVersion, "4.2.0");
    assert.equal(currentRaw.priorReleaseVersion, null);

    // 3. prior-release-handover-supported (both status-13 and prior-release markers)
    const priorRoot = join(work, "prior-backups");
    mkdirSync(priorRoot, {mode: 0o700});
    chmodSync(priorRoot, 0o700);
    writeStorageRootMarker(priorRoot);
    const priorId = "20261204T200000Z-55667788";
    createAuthenticSnapshot({
      backupDir: priorRoot,
      backupId: priorId,
      oscarVersion: "4.1.3",
      epochUuid: "55667788-2222-4222-8222-222222222222",
      writeCurrent: true,
    });
    for (const scriptPath of [handoverStatus13Sh, handoverPriorReleaseSh]) {
      const supportedRaw = runPreflightBash({
        backupDir: priorRoot,
        keyFile,
        expectedRelease: "4.2.0",
        storageScript: scriptPath,
      });
      const supportedAssessment = assessBackupPreflight(supportedRaw, "4.2.0");
      assert.equal(supportedAssessment.passed, true);
      assert.equal(supportedAssessment.state, "prior-release-handover-supported");
      assert.equal(supportedRaw.priorReleaseVersion, "4.1.3");
      assert.equal(supportedRaw.currentBackupId, priorId);
      assert.equal(supportedRaw.crossReleaseHandoverSupported, true);
    }

    // 4. prior-release-unsupported (fail-fast at minute 0!)
    const unsupportedRaw = runPreflightBash({
      backupDir: priorRoot,
      keyFile,
      expectedRelease: "4.2.0",
      storageScript: legacyStorageSh,
    });
    const unsupportedAssessment = assessBackupPreflight(unsupportedRaw, "4.2.0");
    assert.equal(unsupportedAssessment.passed, false);
    assert.equal(unsupportedAssessment.state, "prior-release-unsupported");
    assert.equal(unsupportedRaw.priorReleaseVersion, "4.1.3");
    assert.equal(unsupportedRaw.currentBackupId, priorId);
    assert.equal(unsupportedRaw.crossReleaseHandoverSupported, false);
    assert.match(unsupportedAssessment.summary, /4\.1\.3/);
    assert.match(unsupportedAssessment.summary, new RegExp(priorId));
    assert.equal(
      classifyFailure({
        status: "incorrect",
        observed: unsupportedAssessment.summary,
        error: "",
        scenario: "preflight",
      }),
      "FIXTURE_PRECONDITION",
    );

    // 5. corrupt-current variants (all fail-fast!)
    const assertCorrupt = (name: string, mutate: (dir: string, snapDir: string, backupId: string) => void) => {
      const dir = join(work, `corrupt-${name}`);
      mkdirSync(dir, {mode: 0o700});
      chmodSync(dir, 0o700);
      writeStorageRootMarker(dir);
      const id = "20261205T160000Z-abcdef01";
      const snapDir = createAuthenticSnapshot({
        backupDir: dir,
        backupId: id,
        oscarVersion: "4.2.0",
        epochUuid: "abcdef01-3333-4333-8333-333333333333",
        writeCurrent: true,
      });
      mutate(dir, snapDir, id);
      const raw = runPreflightBash({
        backupDir: dir,
        keyFile,
        expectedRelease: "4.2.0",
        storageScript: handoverStatus13Sh,
      });
      const assessed = assessBackupPreflight(raw, "4.2.0");
      assert.equal(assessed.passed, false, `corrupt case ${name} must fail`);
      assert.equal(assessed.state, "corrupt-current", `corrupt case ${name} must report corrupt-current`);
      assert.equal(
        classifyFailure({status: "incorrect", observed: assessed.summary, error: "", scenario: "preflight"}),
        "FIXTURE_PRECONDITION",
      );
    };

    assertCorrupt("malformed-current", (dir) => {
      writeFileSync(join(dir, "CURRENT"), "format=bad\nversion=1\n", {mode: 0o600});
    });
    assertCorrupt("bad-current-hmac", (dir, _snap, id) => {
      const forged = Buffer.alloc(32, 9).toString("base64");
      writeFileSync(
        join(dir, "CURRENT"),
        `format=oscar-current-backup\nversion=1\nbackup_id=${id}\nhmac_sha256=${forged}\n`,
        {mode: 0o600},
      );
    });
    assertCorrupt("missing-snapshot-dir", (_dir, snapDir) => {
      rmSync(snapDir, {recursive: true, force: true});
    });
    assertCorrupt("unsafe-snapshot-mode", (_dir, snapDir) => {
      chmodSync(snapDir, 0o755);
    });
    assertCorrupt("missing-journal-confirmed", (_dir, snapDir) => {
      unlinkSync(join(snapDir, "JOURNAL_CONFIRMED"));
    });
    assertCorrupt("forged-sha256sums-hmac", (_dir, snapDir) => {
      writeFileSync(join(snapDir, "SHA256SUMS.hmac"), `${Buffer.alloc(32, 3).toString("base64")}\n`, {mode: 0o600});
    });
    assertCorrupt("tampered-epoch-json", (_dir, snapDir) => {
      const mutated = readFileSync(join(snapDir, "epoch.json"), "utf8").replace("4.2.0", "4.9.9");
      writeFileSync(join(snapDir, "epoch.json"), mutated, {mode: 0o600});
    });
    assertCorrupt("bad-verified-marker", (_dir, snapDir) => {
      writeFileSync(join(snapDir, "VERIFIED"), "not-a-timestamp\n", {mode: 0o600});
    });
    assertCorrupt("forged-journal-confirmed-hmac", (_dir, snapDir, id) => {
      const existing = readFileSync(join(snapDir, "JOURNAL_CONFIRMED"), "utf8")
        .replace(/^hmac_sha256=.+$/m, `hmac_sha256=${Buffer.alloc(32, 5).toString("base64")}`);
      assert.ok(existing.includes(`backup_id=${id}`));
      writeFileSync(join(snapDir, "JOURNAL_CONFIRMED"), existing, {mode: 0o600});
    });
    assertCorrupt("symlink-current", (dir, snapDir) => {
      unlinkSync(join(dir, "CURRENT"));
      symlinkSync(join(snapDir, "VERIFIED"), join(dir, "CURRENT"));
    });

    // 6. backup-root-invalid variants
    const badModeRoot = join(work, "bad-mode-backups");
    mkdirSync(badModeRoot, {mode: 0o755});
    chmodSync(badModeRoot, 0o755);
    writeStorageRootMarker(badModeRoot);
    const badModeRaw = runPreflightBash({
      backupDir: badModeRoot,
      keyFile,
      expectedRelease: "4.2.0",
      storageScript: handoverStatus13Sh,
    });
    const badModeAssessed = assessBackupPreflight(badModeRaw, "4.2.0");
    assert.equal(badModeAssessed.passed, false);
    assert.equal(badModeAssessed.state, "backup-root-invalid");

    const noMarkerRoot = join(work, "no-marker-backups");
    mkdirSync(noMarkerRoot, {mode: 0o700});
    chmodSync(noMarkerRoot, 0o700);
    const noMarkerRaw = runPreflightBash({
      backupDir: noMarkerRoot,
      keyFile,
      expectedRelease: "4.2.0",
      storageScript: handoverStatus13Sh,
    });
    assert.equal(assessBackupPreflight(noMarkerRaw, "4.2.0").passed, false);
    assert.equal(noMarkerRaw.state, "backup-root-invalid");
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
});

test("assessBackupPreflight and assessSingleModeBackupSnapshotLayout fail closed on contradictory probe payloads", () => {
  const base: BackupPreflightProbe = {
    state: "prior-release-handover-supported",
    passed: true,
    backupMode: "single",
    backupDir: "/srv/oscar-storage/backups",
    backupRootValid: true,
    currentPresent: true,
    expectedRelease: "4.2.0",
    envRelease: "4.2.0",
    currentBackupId: "20261204T200000Z-55667788",
    currentReleaseVersion: "4.1.3",
    priorReleaseVersion: "4.1.3",
    crossReleaseHandoverSupported: true,
    diagnostic: "handover supported",
  };
  assert.equal(assessBackupPreflight(base, "4.2.0").passed, true);

  // Release mismatch against configured STORAGE_EXPECTED_RELEASE fails closed
  assert.equal(assessBackupPreflight(base, "4.3.0").passed, false);
  // Handover-supported claiming crossReleaseHandoverSupported=false fails closed
  assert.equal(
    assessBackupPreflight({...base, crossReleaseHandoverSupported: false}, "4.2.0").passed,
    false,
  );
  // Empty claiming currentPresent=true fails closed
  assert.equal(
    assessBackupPreflight({
      ...base,
      state: "empty",
      currentPresent: true,
      currentBackupId: null,
      currentReleaseVersion: null,
      priorReleaseVersion: null,
    }, "4.2.0").passed,
    false,
  );
  // Unsupported state throws
  assert.throws(() => assessBackupPreflight({...base, state: "unknown-state"}));

  // Snapshot layout oracle
  assert.equal(
    assessSingleModeBackupSnapshotLayout({
      currentSnapshotCount: 1,
      preservedPriorReleaseSnapshots: 0,
      stagingArtifacts: 0,
    }).passed,
    true,
  );
  assert.equal(
    assessSingleModeBackupSnapshotLayout({
      currentSnapshotCount: 1,
      preservedPriorReleaseSnapshots: 2,
      stagingArtifacts: 0,
    }).passed,
    true,
  );
  assert.equal(
    assessSingleModeBackupSnapshotLayout({
      currentSnapshotCount: 2,
      preservedPriorReleaseSnapshots: 0,
      stagingArtifacts: 0,
    }).passed,
    false,
  );
  assert.equal(
    assessSingleModeBackupSnapshotLayout({
      currentSnapshotCount: 1,
      preservedPriorReleaseSnapshots: 0,
      stagingArtifacts: 1,
    }).passed,
    false,
  );
  assert.equal(
    assessSingleModeBackupSnapshotLayout({
      currentSnapshotCount: 1,
      preservedPriorReleaseSnapshots: -1,
      stagingArtifacts: 0,
    }).passed,
    false,
  );
});

test("cross-release backup preflight and backup-check contract wiring resolves OSCAR_BACKUP_DIR dynamically", () => {
  const preflightStart = probe.indexOf("  backup-preflight)");
  assert.ok(preflightStart >= 0, "missing backup-preflight case");
  const preflightCase = probe.slice(preflightStart, probe.indexOf("  *) fail", preflightStart));
  assert.ok(preflightCase.includes("env_value OSCAR_BACKUP_DIR"));
  assert.ok(preflightCase.includes("inspect_backup_preflight"));
  assert.ok(!preflightCase.includes("candidate-snapshot"), "backup-preflight must never hardcode candidate-snapshot");

  const backupCheckStart = probe.indexOf("  backup-check)");
  const backupCheckCase = probe.slice(backupCheckStart, probe.indexOf("  restore-drill)", backupCheckStart));
  assert.ok(backupCheckCase.includes("audit_single_mode_backup_snapshots"));
  assert.ok(backupCheckCase.includes('"preservedPriorReleaseSnapshots":%s'));

  assert.ok(navScenario.includes('verifySingleModeBackupPreflight("preflight")'));
  assert.ok(storageScenario.includes('verifySingleModeBackupPreflight("storage-health", probe)'));
  assert.match(storageScenario, /verifySingleModeBackupPreflight\(\s*"storage-lifecycle",\s*probe,?\s*\)/);
  assert.ok(storageScenario.includes("assessSingleModeBackupSnapshotLayout(value)"));
});
