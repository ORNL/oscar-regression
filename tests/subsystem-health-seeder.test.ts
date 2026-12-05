import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {gunzipSync} from "node:zlib";
import {
  benignAnnualSeasonalMultiplier,
  generateTenYearSubsystemHealth,
  lane28SeasonalDegradationProgress,
  SEASONAL_DEGRADATION_LANE_NUMBER,
  type HostHourRollupRecord,
  type LaneHourRollupRecord,
  type MobileHourRollupRecord,
  type SeededServiceAnnotation,
} from "../src/ten-year-subsystem-health-seeder.js";

function readNdjsonGz<T>(dir: string): T[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".ndjson.gz"))
    .sort();
  const rows: T[] = [];
  for (const file of files) {
    const raw = gunzipSync(readFileSync(join(dir, file))).toString("utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      rows.push(JSON.parse(trimmed) as T);
    }
  }
  return rows;
}

test("10-year subsystem health seeder generates deterministic 0600 monthly shards and all modeled v4.1.0 anomalies", () => {
  const rootA = mkdtempSync(join(tmpdir(), "oscar-health-seed-a-"));
  const rootB = mkdtempSync(join(tmpdir(), "oscar-health-seed-b-"));
  try {
    const summaryA = generateTenYearSubsystemHealth({
      stateRoot: rootA,
      days: 30,
      endDateExclusive: "2026-12-01",
      laneCount: 50,
      seed: 20261201,
    });
    const summaryB = generateTenYearSubsystemHealth({
      stateRoot: rootB,
      days: 30,
      endDateExclusive: "2026-12-01",
      laneCount: 50,
      seed: 20261201,
    });

    assert.equal(summaryA.days, 30);
    assert.equal(summaryA.laneCount, 50);
    assert.equal(summaryA.laneRollupCount, 30 * 24 * 50);
    assert.equal(summaryA.mobileRollupCount, 30 * 13 * 2); // 07..19 UTC inclusive * 2 units
    assert.equal(summaryA.hostRollupCount, 30 * 24);
    assert.deepEqual(summaryA.laneMonthsWritten, ["2026-11"]);
    assert.deepEqual(summaryA.mobileMonthsWritten, ["2026-11"]);
    assert.deepEqual(summaryA.hostMonthsWritten, ["2026-11"]);
    assert.equal(summaryA.annotationCount, 4);

    // Verify 0600 permissions & determinism across identical seeds
    const laneShardA = join(rootA, "subsystem-health/rollups/lanes/2026-11.ndjson.gz");
    const laneShardB = join(rootB, "subsystem-health/rollups/lanes/2026-11.ndjson.gz");
    assert.equal(statSync(laneShardA).mode & 0o777, 0o600);
    assert.equal(statSync(summaryA.annotationsPath).mode & 0o777, 0o600);
    assert.equal(
      gunzipSync(readFileSync(laneShardA)).toString("utf8"),
      gunzipSync(readFileSync(laneShardB)).toString("utf8"),
    );
    assert.equal(
      readFileSync(summaryA.annotationsPath, "utf8"),
      readFileSync(summaryB.annotationsPath, "utf8"),
    );

    const laneRows = readNdjsonGz<LaneHourRollupRecord>(join(rootA, "subsystem-health/rollups/lanes"));
    const mobileRows = readNdjsonGz<MobileHourRollupRecord>(join(rootA, "subsystem-health/rollups/mobile"));
    const hostRows = readNdjsonGz<HostHourRollupRecord>(join(rootA, "subsystem-health/rollups/host"));
    const annotationsDoc = JSON.parse(readFileSync(summaryA.annotationsPath, "utf8")) as {
      schemaVersion: number;
      updatedAt: string;
      annotations: SeededServiceAnnotation[];
    };
    assert.equal(annotationsDoc.schemaVersion, 1);

    // 1. Lane07: diurnal 4-6 PM PMT oscillation (>25% swing on g2/g4) + post-tamper shift + annotation recovery
    const lane07 = laneRows.filter((r) => r.laneLabel === "Lane07");
    const lane07Annotation = annotationsDoc.annotations.find((a) => a.targetLabel === "Lane07");
    assert.ok(lane07Annotation && lane07Annotation.category === "CALIBRATION");
    const lane07Recent = lane07.filter((r) => r.bucketHourUtc >= "2026-11-24T00:00:00Z");
    const lane07MorningG2 = lane07Recent
      .filter((r) => r.bucketHourUtc.includes("T06:00:00Z"))
      .map((r) => r.gammaChannelMeans[1]);
    const lane07AfternoonG2 = lane07Recent
      .filter((r) => r.bucketHourUtc.includes("T17:00:00Z"))
      .map((r) => r.gammaChannelMeans[1]);
    const lane07MorningG4 = lane07Recent
      .filter((r) => r.bucketHourUtc.includes("T06:00:00Z"))
      .map((r) => r.gammaChannelMeans[3]);
    const lane07AfternoonG4 = lane07Recent
      .filter((r) => r.bucketHourUtc.includes("T17:00:00Z"))
      .map((r) => r.gammaChannelMeans[3]);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const g2SwingPct = ((avg(lane07AfternoonG2) - avg(lane07MorningG2)) / avg(lane07MorningG2)) * 100;
    const g4SwingPct = ((avg(lane07AfternoonG4) - avg(lane07MorningG4)) / avg(lane07MorningG4)) * 100;
    assert.ok(g2SwingPct > 25, `expected Lane07 g2 diurnal swing >25%, got ${g2SwingPct.toFixed(1)}%`);
    assert.ok(g4SwingPct > 25, `expected Lane07 g4 diurnal swing >25%, got ${g4SwingPct.toFixed(1)}%`);

    // Post-tamper alignment shift before calibration annotation & recovery afterward (morning baseline)
    const lane07Tamper = lane07.find((r) => r.tamperTransitionCount > 0);
    assert.ok(lane07Tamper, "expected Lane07 pre-shift tamper event");
    const preRecoveryG2 = avg(
      lane07
        .filter((r) =>
          r.bucketHourUtc > lane07Tamper.bucketHourUtc &&
          r.bucketHourUtc < lane07Annotation.serviceTimeUtc &&
          r.bucketHourUtc.includes("T06:00:00Z"))
        .map((r) => r.gammaChannelMeans[1]),
    );
    const postRecoveryG2 = avg(lane07MorningG2);
    assert.ok(
      preRecoveryG2 > postRecoveryG2 * 1.2,
      `expected Lane07 post-tamper g2 (${preRecoveryG2.toFixed(1)}) > 1.2x recovered baseline (${postRecoveryG2.toFixed(1)})`,
    );

    // 2. Lane12: recurring shift-hour Gamma High bursts (08:00-17:00 UTC)
    const lane12Recent = laneRows.filter(
      (r) => r.laneLabel === "Lane12" && r.bucketHourUtc >= "2026-11-24T00:00:00Z",
    );
    const lane12GhRows = lane12Recent.filter((r) => r.gammaHighCount > 0);
    const lane12TotalGh = lane12GhRows.reduce((sum, r) => sum + r.gammaHighCount, 0);
    assert.ok(lane12TotalGh >= 10, `expected >=10 Gamma High bursts on Lane12 in trailing 7d, got ${lane12TotalGh}`);
    assert.ok(
      lane12GhRows.every((r) => {
        const h = Number(r.bucketHourUtc.slice(11, 13));
        return h >= 8 && h <= 17 && r.gammaHighQuickRecoveryCount === r.gammaHighCount;
      }),
      "all Lane12 Gamma High bursts should cluster strictly inside 08:00-17:00 UTC shift hours with quick recovery",
    );

    // 3. Lane19: chattering tamper + ghost occupancy bursts + missing speed (<none>)
    const lane19LastDay = laneRows.filter(
      (r) => r.laneLabel === "Lane19" && r.bucketHourUtc.startsWith("2026-11-30"),
    );
    const tamperTransitions = lane19LastDay.reduce((s, r) => s + r.tamperTransitionCount, 0);
    const ghostOcc = lane19LastDay.reduce((s, r) => s + r.ghostOccupancyLt1s, 0);
    const occTotal = lane19LastDay.reduce((s, r) => s + r.occupancyCount, 0);
    const speedMissing = lane19LastDay.reduce((s, r) => s + r.speedMissingOrZero, 0);
    const dwellValues = lane19LastDay
      .map((r) => r.tamperMedianDwellSec)
      .filter((v): v is number => v !== null);
    assert.ok(tamperTransitions >= 5, `expected >=5 tamper transitions/24h on Lane19, got ${tamperTransitions}`);
    assert.ok(dwellValues.length > 0 && dwellValues.every((d) => d < 30), "Lane19 tamper dwell should be <30s");
    assert.ok(ghostOcc >= 20, `expected >=20 ghost occupancies/24h on Lane19, got ${ghostOcc}`);
    assert.ok(speedMissing / occTotal >= 0.4, "expected >=40% missing speed ratio on Lane19");
    assert.ok(lane19LastDay.every((r) => r.speedModeKph === null), "Lane19 speedModeKph should be null (<none>)");

    // 4. Lane24: early-morning ~06:00 neutron HV corona + single-channel HV shorting spike
    const lane24Recent = laneRows.filter(
      (r) => r.laneLabel === "Lane24" && r.bucketHourUtc >= "2026-11-28T00:00:00Z",
    );
    const lane24MorningN1 = avg(
      lane24Recent.filter((r) => r.bucketHourUtc.includes("T06:00:00Z")).map((r) => r.neutronChannelMeans[0]),
    );
    const lane24AfternoonN1 = avg(
      lane24Recent.filter((r) => r.bucketHourUtc.includes("T15:00:00Z")).map((r) => r.neutronChannelMeans[0]),
    );
    assert.ok(
      lane24MorningN1 > lane24AfternoonN1 * 4.0,
      `expected Lane24 06:00 n1 corona (${lane24MorningN1.toFixed(2)}) > 4x afternoon (${lane24AfternoonN1.toFixed(2)})`,
    );
    const lane24HvShortHours = lane24Recent.filter(
      (r) =>
        r.bucketHourUtc.startsWith("2026-11-30") &&
        r.gammaFanoRatio > 3.0 &&
        r.gammaChannelBidirectionalSpikes[2] > 0,
    );
    assert.ok(lane24HvShortHours.length >= 6, `expected >=6 HV shorting spike hours/24h on Lane24, got ${lane24HvShortHours.length}`);

    // 5. Site-wide benign Rn-222 -> Pb-214 3-hour rainfall washout across all 50 lanes (2026-11-27 09-11Z)
    const washoutPeak = laneRows.filter((r) => r.bucketHourUtc === "2026-11-27T09:00:00Z");
    const washoutPre = laneRows.filter((r) => r.bucketHourUtc === "2026-11-27T07:00:00Z");
    assert.equal(washoutPeak.length, 50);
    const gammaBoostRatio =
      avg(washoutPeak.map((r) => r.gammaBgMean)) / avg(washoutPre.map((r) => r.gammaBgMean));
    const neutronRatio =
      avg(washoutPeak.map((r) => r.neutronBgMean)) / avg(washoutPre.map((r) => r.neutronBgMean));
    assert.ok(gammaBoostRatio >= 1.18, `expected site-wide rainfall gamma boost >=1.18x, got ${gammaBoostRatio.toFixed(3)}x`);
    assert.ok(Math.abs(neutronRatio - 1.0) < 0.1, `expected flat neutrons during rainfall, got ratio ${neutronRatio.toFixed(3)}`);

    // 6. Correlated 5-lane network dropout burst (Lanes 01-05 on 2026-11-29T14:00:00Z)
    const burstLanes = laneRows.filter(
      (r) => r.bucketHourUtc === "2026-11-29T14:00:00Z" && r.rpmDisconnectCount > 0,
    );
    assert.deepEqual(
      burstLanes.map((r) => r.laneLabel),
      ["Lane01", "Lane02", "Lane03", "Lane04", "Lane05"],
    );
    const burstHost = hostRows.find((r) => r.bucketHourUtc === "2026-11-29T14:00:00Z");
    assert.ok(burstHost && burstHost.nicCarrierChangesDelta >= 1);

    // 7. Mobile RS350-Unit01 & KromekD5-Unit02 Li-ion decay + cold-start stabilization drift
    for (const label of ["RS350-Unit01", "KromekD5-Unit02"] as const) {
      const unitRows = mobileRows.filter((r) => r.label === label);
      const first = unitRows[0]!;
      const last = unitRows[unitRows.length - 1]!;
      assert.ok(
        last.estimatedFullRuntimeMin < first.estimatedFullRuntimeMin * 0.75,
        `expected ${label} runtime decay >25% (${first.estimatedFullRuntimeMin} -> ${last.estimatedFullRuntimeMin})`,
      );
      assert.ok(
        last.coldStartStabP95Sec > 300 && last.coldStartStabP95Sec > first.coldStartStabP95Sec * 2,
        `expected ${label} cold-start p95 >300s and >2x baseline (${first.coldStartStabP95Sec} -> ${last.coldStartStabP95Sec})`,
      );
    }

    // 8. Host gradual NVMe SMART wear & UPS brownout history
    const hostFirst = hostRows[0]!;
    const hostLast = hostRows[hostRows.length - 1]!;
    assert.ok(hostFirst.nvmeWearPctUsed < 10 && hostLast.nvmeWearPctUsed >= 80);
    assert.ok(hostLast.nvmeAvailableSparePct <= 15);
    const brownoutCount = hostRows.reduce((sum, r) => sum + r.upsBrownoutCount, 0);
    assert.ok(brownoutCount >= 6, `expected >=6 UPS brownouts in 30d, got ${brownoutCount}`);
    assert.ok(
      hostLast.upsFullChargeRuntimeMin <= hostFirst.upsFullChargeRuntimeMin * 0.7,
      "expected >=30% UPS full-charge runtime decay",
    );
  } finally {
    rmSync(rootA, {recursive: true, force: true});
    rmSync(rootB, {recursive: true, force: true});
  }
});

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEEDER_DIR = join(REPO_ROOT, "tools/ten-year-seeder");
const ENRICHER_JAVA = join(SEEDER_DIR, "src/org/ornl/oscar/seeder/HealthSignalEnricher.java");
const ENRICHER_SH = join(SEEDER_DIR, "enrich-health-signals.sh");

function discoverLocalOscarLibDir(): string | null {
  const candidates = [
    process.env.OSCAR_LIB_DIR,
    "/opt/oscar/lib",
  ].filter((p): p is string => Boolean(p && existsSync(p)));
  for (const dir of candidates) {
    const entries = readdirSync(dir);
    const hasDuck = entries.some((f) => f.startsWith("duckdb_jdbc") && f.endsWith(".jar"));
    const hasPg = entries.some((f) => f.startsWith("postgresql") && f.endsWith(".jar"));
    const hasPostgis = entries.some((f) => f.startsWith("sensorhub-datastore-postgis") && f.endsWith(".jar"));
    if (hasDuck && hasPg && hasPostgis) return dir;
  }
  return null;
}

test("HealthSignalEnricher.java and enrich-health-signals.sh satisfy idempotent, reversible, and DTC contract invariants", () => {
  assert.ok(existsSync(ENRICHER_JAVA), "HealthSignalEnricher.java must exist");
  assert.ok(existsSync(ENRICHER_SH), "enrich-health-signals.sh must exist");
  assert.ok((statSync(ENRICHER_SH).mode & 0o111) !== 0, "enrich-health-signals.sh must be executable");

  // Shell script syntax validation
  execFileSync("bash", ["-n", ENRICHER_SH], {stdio: "pipe"});

  const javaSrc = readFileSync(ENRICHER_JAVA, "utf8");
  const shSrc = readFileSync(ENRICHER_SH, "utf8");

  // Idempotent marker, revision isolation, and safe revert contract
  assert.ok(javaSrc.includes('MARKER_PREFIX = "oscar-10yr-health-enrich-v1:"'));
  assert.ok(javaSrc.includes("ENRICHMENT_REVISION = 9101"));
  assert.ok(javaSrc.includes("ID_SAFETY_HEADROOM = 10_000_000L"));
  assert.ok(javaSrc.includes("buildRevertSqlStatements"));
  assert.ok(javaSrc.includes("DELETE FROM oscar.oscar_archive_generation WHERE id = ANY(?)"));
  assert.ok(javaSrc.includes("DELETE FROM oscar.oscar_archive_job WHERE id = ANY(?)"));

  // Adaptive density shift + exact study-lane & site physics coverage
  assert.ok(javaSrc.includes("computeAdaptiveShift"));
  assert.ok(javaSrc.includes("Fault - Gamma High"));
  assert.ok(javaSrc.includes("Fault - Neutron High"));
  assert.ok(javaSrc.includes('\\"detectorsOnLine\\":\\"%s\\"') && javaSrc.includes('"1101"'));
  assert.ok(javaSrc.includes('\\"speedKPH\\":142.5'));
  assert.ok(javaSrc.includes('\\"tamperStatus\\":true'));
  assert.ok(javaSrc.includes('\\"isConnected\\":false'));
  assert.ok(javaSrc.includes('\\"estimatedFullRuntimeMin\\"'));
  assert.ok(javaSrc.includes("seedHostHistoryShards"));
  assert.ok(javaSrc.includes("rollups/host"));

  // Wrapper flags & portability across Ubuntu / Staging / WSL 2
  for (const flag of [
    "--container",
    "--oscar-lib",
    "--anchor-date",
    "--seed-host-history",
    "--force",
    "--revert",
    "--self-test",
  ]) {
    assert.ok(shSrc.includes(flag), `enrich-health-signals.sh should support ${flag}`);
  }
});

test("HealthSignalEnricher compiles under javac --release 21 and passes DuckDB Parquet V2 + SHA-256 self-test", (t) => {
  const oscarLibDir = discoverLocalOscarLibDir();
  if (!oscarLibDir) {
    t.skip("No local OSCAR runtime lib directory (duckdb_jdbc + postgresql + postgis) available");
    return;
  }
  const scratch = mkdtempSync(join(tmpdir(), "oscar-enrich-selftest-"));
  try {
    const out = execFileSync(
      ENRICHER_SH,
      ["--oscar-lib", oscarLibDir, "--self-test", join(scratch, "run")],
      {
        env: {...process.env, OSCAR_ENRICH_CACHE_DIR: join(scratch, "cache")},
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    assert.ok(out.includes("[SelfTest] PASS:"), `expected [SelfTest] PASS output, got:\n${out}`);
    assert.ok(out.includes("RAW_TELEMETRY") && out.includes("RAW_EVENTS"));
    assert.ok(out.includes("SHA-256 + DuckDB + revert verified"));
  } finally {
    rmSync(scratch, {recursive: true, force: true});
  }
});

test("10-year seeder emits shared ±4% benign annual seasonal wave and isolated Lane28 multi-year Fano + seasonal widening", () => {
  // Verify pure seasonal helper envelopes across summer/winter & 10-year progression
  const midJulySec = Math.floor(Date.parse("2026-07-15T12:00:00Z") / 1000);
  const midJanSec = Math.floor(Date.parse("2026-01-15T12:00:00Z") / 1000);
  assert.ok(
    Math.abs(benignAnnualSeasonalMultiplier(midJulySec) - 1.04) < 0.002,
    "mid-July benign seasonal multiplier should peak near +4%",
  );
  assert.ok(
    Math.abs(benignAnnualSeasonalMultiplier(midJanSec) - 0.96) < 0.002,
    "mid-January benign seasonal multiplier should trough near -4%",
  );

  // 10-year wear-out curve: Year 1 = 0.0, Year 9 ~0.49, Year 10 = 1.0 (clear YoY step > +0.45)
  assert.equal(lane28SeasonalDegradationProgress(3650, 3652), 0);
  const yr9 = lane28SeasonalDegradationProgress(500, 3652);
  const yr10 = lane28SeasonalDegradationProgress(100, 3652);
  assert.ok(yr9 > 0.4 && yr9 < 0.55, `expected Year 9 degradation ~0.49, got ${yr9}`);
  assert.equal(yr10, 1.0);
  assert.ok(yr10 - yr9 >= 0.45, `expected YoY step >= 0.45, got ${yr10 - yr9}`);
  assert.equal(SEASONAL_DEGRADATION_LANE_NUMBER, 28);

  // Full deterministic 2-year generation verifying Lane28 vs healthy peer Lane29
  const root = mkdtempSync(join(tmpdir(), "oscar-seasonal-seed-"));
  try {
    const summary = generateTenYearSubsystemHealth({
      stateRoot: root,
      days: 730,
      endDateExclusive: "2026-12-01",
      laneCount: 29,
      seed: 20261201,
    });
    assert.equal(summary.laneMonthsWritten.length, 24);

    const readMonthRows = (ym: string): LaneHourRollupRecord[] => {
      const raw = gunzipSync(readFileSync(join(root, "subsystem-health/rollups/lanes", `${ym}.ndjson.gz`))).toString("utf8");
      return raw
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l) as LaneHourRollupRecord);
    };

    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const isAfternoon = (r: LaneHourRollupRecord) => {
      const h = Number(r.bucketHourUtc.slice(11, 13));
      return h >= 12 && h <= 16;
    };
    const isQuiet = (r: LaneHourRollupRecord) => {
      const h = Number(r.bucketHourUtc.slice(11, 13));
      return h >= 2 && h <= 5;
    };

    const jan2025 = readMonthRows("2025-01");
    const jul2025 = readMonthRows("2025-07");
    const jan2026 = readMonthRows("2026-01");
    const jul2026 = readMonthRows("2026-07");

    // Healthy peer Lane29: stationary ±4% (~8% peak-to-trough) summer/winter wave and nominal Poisson Fano
    const l29Jan25 = avg(jan2025.filter((r) => r.laneLabel === "Lane29" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l29Jul25 = avg(jul2025.filter((r) => r.laneLabel === "Lane29" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l29Jan26 = avg(jan2026.filter((r) => r.laneLabel === "Lane29" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l29Jul26 = avg(jul2026.filter((r) => r.laneLabel === "Lane29" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l29Amp25 = ((l29Jul25 - l29Jan25) / ((l29Jul25 + l29Jan25) / 2)) * 100;
    const l29Amp26 = ((l29Jul26 - l29Jan26) / ((l29Jul26 + l29Jan26) / 2)) * 100;
    assert.ok(l29Amp25 > 6.5 && l29Amp25 < 9.5, `expected Lane29 Year 1 seasonal amplitude ~8%, got ${l29Amp25.toFixed(2)}%`);
    assert.ok(l29Amp26 > 6.5 && l29Amp26 < 9.5, `expected Lane29 Year 2 seasonal amplitude ~8%, got ${l29Amp26.toFixed(2)}%`);
    assert.ok(Math.abs(l29Amp26 - l29Amp25) < 1.0, "healthy peer seasonal amplitude must remain stationary YoY");

    const l29Jul26AfternoonFano = avg(
      jul2026.filter((r) => r.laneLabel === "Lane29" && isAfternoon(r)).map((r) => r.gammaFanoRatio),
    );
    assert.ok(
      l29Jul26AfternoonFano > 1.0 && l29Jul26AfternoonFano < 1.15,
      `expected healthy peer Lane29 summer-afternoon Fano ~1.07, got ${l29Jul26AfternoonFano.toFixed(3)}`,
    );

    // Dedicated anomaly Lane28: summer-afternoon Fano degrades 1.04 (Year 1) -> 1.95 (latest year) + seasonal widening
    const l28Jul25AfternoonFano = avg(
      jul2025.filter((r) => r.laneLabel === "Lane28" && isAfternoon(r)).map((r) => r.gammaFanoRatio),
    );
    const l28Jul26AfternoonFano = avg(
      jul2026.filter((r) => r.laneLabel === "Lane28" && isAfternoon(r)).map((r) => r.gammaFanoRatio),
    );
    const l28Jul26QuietFano = avg(
      jul2026.filter((r) => r.laneLabel === "Lane28" && isQuiet(r)).map((r) => r.gammaFanoRatio),
    );
    assert.ok(
      Math.abs(l28Jul25AfternoonFano - 1.04) < 0.03,
      `expected Lane28 Year 1 summer-afternoon Fano ~1.04, got ${l28Jul25AfternoonFano.toFixed(3)}`,
    );
    assert.ok(
      Math.abs(l28Jul26AfternoonFano - 1.95) < 0.03,
      `expected Lane28 latest-year summer-afternoon Fano ~1.95, got ${l28Jul26AfternoonFano.toFixed(3)}`,
    );
    assert.ok(
      l28Jul26QuietFano > 1.0 && l28Jul26QuietFano < 1.15,
      `expected Lane28 quiet-hour Fano to remain nominal (~1.07), got ${l28Jul26QuietFano.toFixed(3)}`,
    );
    assert.ok(
      jul2026
        .filter((r) => r.laneLabel === "Lane28")
        .every((r) => r.gammaChannelBidirectionalSpikes.every((s) => s === 0) && r.gammaFanoRatio < 2.5),
      "Lane28 must remain below HV-short Fano floor and have zero bidirectional spikes",
    );

    // Lane28 YoY seasonal widening (Year 1 ~8% -> latest year ~26%)
    const l28Jan25 = avg(jan2025.filter((r) => r.laneLabel === "Lane28" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l28Jul25 = avg(jul2025.filter((r) => r.laneLabel === "Lane28" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l28Jan26 = avg(jan2026.filter((r) => r.laneLabel === "Lane28" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l28Jul26 = avg(jul2026.filter((r) => r.laneLabel === "Lane28" && isQuiet(r)).map((r) => r.gammaBgMean));
    const l28Amp25 = ((l28Jul25 - l28Jan25) / ((l28Jul25 + l28Jan25) / 2)) * 100;
    const l28Amp26 = ((l28Jul26 - l28Jan26) / ((l28Jul26 + l28Jan26) / 2)) * 100;
    assert.ok(l28Amp25 > 6.5 && l28Amp25 < 9.5, `expected Lane28 Year 1 amplitude ~8%, got ${l28Amp25.toFixed(2)}%`);
    assert.ok(l28Amp26 > 22 && l28Amp26 < 30, `expected Lane28 latest-year widened amplitude ~26%, got ${l28Amp26.toFixed(2)}%`);
    assert.ok(l28Amp26 - l28Amp25 > 12, `expected clear YoY seasonal widening on Lane28, got +${(l28Amp26 - l28Amp25).toFixed(2)}%`);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
