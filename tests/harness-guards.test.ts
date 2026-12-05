import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import ts from "typescript";
import {classifyFailure, RunReporter} from "../src/reporter.js";
import {
  ensureSshControlDir,
  resetSshMuxStateForTests,
  sshMuxOptions,
  sshNoMuxOptions,
} from "../src/ssh-mux.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out.sort();
}

test("CI guard: no browser evaluate() callback declares nested named functions (tsx __name hazard)", () => {
  const srcFiles = collectTsFiles(join(REPO_ROOT, "src"));
  const violations: string[] = [];

  const inspectEvaluateCallback = (
    sf: ts.SourceFile,
    relPath: string,
    callbackNode: ts.Node,
  ): void => {
    const walkNested = (node: ts.Node): void => {
      if (node !== callbackNode) {
        if (ts.isFunctionDeclaration(node) && node.name) {
          const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          violations.push(`${relPath}:${pos.line + 1}: function ${node.name.text}(...)`);
        } else if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.initializer &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
        ) {
          const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          violations.push(`${relPath}:${pos.line + 1}: const ${node.name.text} = (...) =>`);
        }
      }
      ts.forEachChild(node, walkNested);
    };
    ts.forEachChild(callbackNode, walkNested);
  };

  for (const file of srcFiles) {
    const content = readFileSync(file, "utf8");
    const rel = file.slice(REPO_ROOT.length + 1);
    const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        (node.expression.name.text === "evaluate" ||
          node.expression.name.text === "evaluateAll" ||
          node.expression.name.text === "evaluateHandle") &&
        node.arguments.length >= 1
      ) {
        const arg0 = node.arguments[0]!;
        if (ts.isArrowFunction(arg0) || ts.isFunctionExpression(arg0)) {
          inspectEvaluateCallback(sf, rel, arg0);
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
  }
  assert.deepEqual(
    violations,
    [],
    `Nested named functions inside page.evaluate() break under tsx/esbuild keepNames (__name is not defined):\n${violations.join("\n")}`,
  );
});

test("CI guard: test files never rely on unseeded Math.random()", () => {
  const testFiles = collectTsFiles(join(REPO_ROOT, "tests"));
  const violations: string[] = [];
  for (const file of testFiles) {
    if (file.endsWith("harness-guards.test.ts")) continue;
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, idx) => {
      if (/\bMath\.random\s*\(/.test(line)) {
        violations.push(`${file.slice(REPO_ROOT.length + 1)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(
    violations,
    [],
    `Unseeded Math.random() causes flaky CI runs; use deterministic fixtures:\n${violations.join("\n")}`,
  );
});

test("ssh-mux builds private short-path ControlMaster flags, honors OSCAR_SSH_MUX=0, and exposes no-mux opt-out", () => {
  const prevMux = process.env.OSCAR_SSH_MUX;
  const prevDir = process.env.OSCAR_SSH_CONTROL_DIR;
  try {
    resetSshMuxStateForTests();
    delete process.env.OSCAR_SSH_MUX;
    delete process.env.OSCAR_SSH_CONTROL_DIR;

    const dir = ensureSshControlDir();
    assert.ok(dir, "expected a private SSH control directory on POSIX");
    const opts = sshMuxOptions("user@192.0.2.10", "/tmp/id_ed25519");
    assert.ok(opts.includes("ControlMaster=auto"));
    assert.ok(opts.includes("ControlPersist=180"));
    const cpArg = opts.find((o) => o.startsWith("ControlPath="));
    assert.ok(cpArg && cpArg.endsWith("/s-%C"));
    assert.ok(cpArg.length < 90, `ControlPath should stay well under sun_path limit: ${cpArg}`);

    assert.deepEqual(sshNoMuxOptions(), ["-o", "ControlMaster=no", "-o", "ControlPath=none"]);

    resetSshMuxStateForTests();
    process.env.OSCAR_SSH_MUX = "0";
    assert.equal(ensureSshControlDir(), undefined);
    assert.deepEqual(sshMuxOptions("user@192.0.2.10"), []);
  } finally {
    resetSshMuxStateForTests();
    if (prevMux === undefined) delete process.env.OSCAR_SSH_MUX;
    else process.env.OSCAR_SSH_MUX = prevMux;
    if (prevDir === undefined) delete process.env.OSCAR_SSH_CONTROL_DIR;
    else process.env.OSCAR_SSH_CONTROL_DIR = prevDir;
  }
});

test("reporter classifies failure classes, renders timing waterfall in summary.md, and emits valid junit.xml", () => {
  assert.equal(classifyFailure({status: "correct", observed: "", error: "", scenario: "a"}), "");
  assert.equal(
    classifyFailure({status: "incorrect", observed: "", error: "ReferenceError: __name is not defined", scenario: "a"}),
    "HARNESS_EVAL_ERROR",
  );
  assert.equal(
    classifyFailure({status: "incorrect", observed: "", error: "Command failed: ssh -o BatchMode=yes host", scenario: "a"}),
    "INFRA_TRANSPORT",
  );
  assert.equal(
    classifyFailure({status: "incorrect", observed: "STORAGE_RETAINED_EVENT_ID is missing and this run cannot self-seed", error: "", scenario: "a"}),
    "FIXTURE_PRECONDITION",
  );
  assert.equal(
    classifyFailure({status: "incorrect", observed: "HTTP 500 on /sensorhub/api/observations", error: "", scenario: "a"}),
    "PRODUCT_DEFECT",
  );

  const root = mkdtempSync(join(tmpdir(), "oscar-reporter-wave2-"));
  try {
    const reporter = new RunReporter("wave2-test-run", root, [], {
      suiteVersion: "1.1.0",
      suiteGitCommit: "deadbeef",
      profile: "full",
      scenarioFilter: [],
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
      browser: "chromium",
      oscarBaseUrl: "https://192.0.2.10",
      oscarBuildLabel: "4.1.2",
      rpmEmulatorUrl: "http://192.0.2.20:8080",
      emulatorBuildLabel: "emu",
      testRpmId: "RPM50",
      testLaneLabel: "Lane50",
      expectedLaneCount: 50,
      expectedCameraCount: 50,
      operationalViewWorkflow: "auto",
      oscarLaneConfigPath: "",
      eventUuidWorkflow: "auto",
      alarmTransferCameraWorkflow: "auto",
      emlWorkflow: "auto",
      emlPluginConfigured: false,
      spectroscopicWorkflow: "auto",
      vehicleOcrWorkflow: "auto",
      cargoUffWorkflow: "auto",
      cargoUffSmbConfigured: false,
      subsystemDiagnosticsWorkflow: "auto",
      federationWorkflow: "disabled",
      federationPeerConfigured: false,
      storageWorkflow: "disabled",
      storageExpectedRelease: "4.1.2",
      storageBackupWorkflow: "disabled",
      storageBackupMode: "disabled",
      storageProbeTimeoutMs: 60_000,
      storageRestoreProbeTimeoutMs: 60_000,
      remoteMetricsExpected: false,
      tenYearScaleWorkflow: "disabled",
    });

    reporter.outcome("preflight", "api", "check login", "/login", "200", "200", "correct", 1_200);
    reporter.outcome(
      "subsystem-diagnostics", "viewer", "verify layout", "/lane-view",
      "events above health", "eval crashed", "incorrect", 4_500, "", "ReferenceError: __name is not defined",
    );
    reporter.outcome("storage-health", "retained-media", "deferred proof", "media", "proof", "deferred", "skipped", 0);

    const finalized = reporter.finalize(new Date("2026-12-05T00:00:00.000Z"), new Date("2026-12-05T00:00:10.000Z"));
    assert.equal(finalized.exitCode, 1);

    const summaryMd = readFileSync(join(finalized.outputDir, "summary.md"), "utf8");
    assert.match(summaryMd, /Failure classification: HARNESS_EVAL_ERROR=1/);
    assert.match(summaryMd, /\[HARNESS_EVAL_ERROR\] subsystem-diagnostics \/ verify layout/);
    assert.match(summaryMd, /## Scenario Timing Waterfall/);
    assert.match(summaryMd, /\| `subsystem-diagnostics` \| 0 \| 1 \| 0 \| 4\.5s \|/);
    assert.match(summaryMd, /## Top 10 Slowest Checks/);

    const junitXml = readFileSync(join(finalized.outputDir, "junit.xml"), "utf8");
    assert.match(junitXml, /<testsuite name="oscar-regression:wave2-test-run" tests="3" failures="1" skipped="1"/);
    assert.match(junitXml, /<failure type="HARNESS_EVAL_ERROR"/);
    assert.match(junitXml, /<skipped message="deferred" \/>/);

    const functionalCsv = readFileSync(join(finalized.outputDir, "functional-results.csv"), "utf8");
    assert.match(functionalCsv, /,status,failureClass,durationMs,/);
    assert.match(functionalCsv, /,incorrect,HARNESS_EVAL_ERROR,4500,/);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("storage-probe verify_retained_backup_members 6-arg fast path and verify_daily_receipt_backup_members O(N+M) pass", () => {
  const probeText = readFileSync(join(REPO_ROOT, "scripts/oscar-storage-regression-probe.sh"), "utf8");
  const extractFn = (name: string): string => {
    const start = probeText.indexOf(`${name}() {`);
    assert.ok(start >= 0, `missing function ${name}`);
    const rest = probeText.slice(start);
    const end = rest.indexOf("\n}\n");
    assert.ok(end > 0, `unterminated function ${name}`);
    return rest.slice(0, end + 2);
  };

  const work = mkdtempSync(join(tmpdir(), "oscar-probe-fast-"));
  try {
    const srcRoot = join(work, "src");
    const relJson = "files/videos/retained-media/v1/.metadata-reclamation-checkpoint.json";
    const relSeg = "files/.dailyfile-journal/segments/lane_1-abcdef123456/2026-12-04/000001.seg";
    mkdirSync(join(srcRoot, "files/videos/retained-media/v1"), {recursive: true});
    mkdirSync(join(srcRoot, "files/.dailyfile-journal/segments/lane_1-abcdef123456/2026-12-04"), {recursive: true});
    const jsonBuf = Buffer.from("{\"schemaVersion\":1}\n");
    const segBuf = Buffer.from("DJNL0001segmentpayload");
    writeFileSync(join(srcRoot, relJson), jsonBuf);
    writeFileSync(join(srcRoot, relSeg), segBuf);

    const archive = join(work, "oscar-state.tar.gz");
    execFileSync("tar", ["-C", srcRoot, "-czf", archive, "."]);

    const listing = join(work, "listing.txt");
    const types = join(work, "types.txt");
    const extracted = join(work, "extracted");
    mkdirSync(extracted);
    writeFileSync(listing, execFileSync("tar", ["-tzf", archive], {encoding: "utf8"}));
    const verbose = execFileSync("tar", ["-tvzf", archive], {encoding: "utf8"});
    writeFileSync(types, verbose.split("\n").filter(Boolean).map((l) => l[0]).join("\n") + "\n");
    execFileSync("tar", ["-C", extracted, "--no-same-owner", "-xzf", archive]);

    const jsonSha = createHash("sha256").update(jsonBuf).digest("hex");
    const segSha = createHash("sha256").update(segBuf).digest("hex");
    const retInv = join(work, "ret.inv");
    writeFileSync(retInv, `C|${relJson}|${jsonSha}|${jsonBuf.length}\n`);
    const segInv = join(work, "seg.inv");
    writeFileSync(segInv, `000001.seg|${segBuf.length}|${segSha}\n`);

    const harness = [
      "set -euo pipefail",
      "fail() { echo \"FAIL: $*\" >&2; exit 1; }",
      "sha256_file() { sha256sum -- \"$1\" | awk '{print $1}'; }",
      "file_size() { stat -c %s -- \"$1\"; }",
      extractFn("verify_retained_backup_members"),
      extractFn("verify_daily_receipt_backup_members"),
      "r1=$(verify_retained_backup_members \"$1\" \"$2\" \"$3\" \"$4\" \"$5\" \"$6\")",
      "r2=$(verify_daily_receipt_backup_members \"$1\" \"$4\" lane_1-abcdef123456 2026-12-04 \"$7\" \"$3\" \"$6\")",
      "printf '%s|%s\\n' \"$r1\" \"$r2\"",
    ].join("\n");
    const out = execFileSync("bash", ["-c", harness, "_", archive, retInv, work, listing, types, extracted, segInv], {
      encoding: "utf8",
    }).trim();
    assert.equal(out, "1|1");
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
});
