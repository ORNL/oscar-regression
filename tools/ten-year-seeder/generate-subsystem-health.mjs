#!/usr/bin/env node
/**
 * Standalone CLI wrapper for generating deterministic OSCAR v4.1.0 Predictive
 * Subsystem Health monthly rollup shards
 * (`<stateRoot>/subsystem-health/rollups/{lanes,mobile,host}/YYYY-MM.ndjson.gz`
 * + `<stateRoot>/subsystem-health/annotations.v1.json`).
 *
 * Usage:
 *   npx tsx tools/ten-year-seeder/generate-subsystem-health.mjs \
 *     --state-root /mnt/oscar-10yr/@oscar_state \
 *     --days 3652 --end-date 2026-12-01 --lanes 50 --seed 20261201
 *
 * Or after `npm run build`:
 *   node tools/ten-year-seeder/generate-subsystem-health.mjs --state-root ...
 */
import {existsSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (!token.startsWith("--")) continue;
    const eq = token.indexOf("=");
    if (eq > 2) {
      opts[token.slice(2, eq)] = token.slice(eq + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        opts[key] = next;
        i++;
      } else {
        opts[key] = "true";
      }
    }
  }
  return opts;
}

async function loadGenerator() {
  const builtPath = resolve(repoRoot, "dist/src/ten-year-subsystem-health-seeder.js");
  if (existsSync(builtPath)) {
    return import(pathToFileURL(builtPath).href);
  }
  try {
    const srcPath = resolve(repoRoot, "src/ten-year-subsystem-health-seeder.ts");
    return await import(pathToFileURL(srcPath).href);
  } catch (error) {
    throw new Error(
      `Run 'npm run build' or invoke with 'npx tsx tools/ten-year-seeder/generate-subsystem-health.mjs' (${error instanceof Error ? error.message : String(error)})`,
    );
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help === "true") {
    process.stdout.write(
      "Usage: generate-subsystem-health.mjs --state-root <dir> [--days 3652] [--end-date 2026-12-01] [--lanes 50] [--seed 20261201]\n",
    );
    return;
  }
  const stateRoot = opts["state-root"] || "/mnt/oscar-10yr/@oscar_state";
  const days = opts.days ? Number(opts.days) : 3652;
  const endDateExclusive = opts["end-date"] || "2026-12-01";
  const laneCount = opts.lanes ? Number(opts.lanes) : 50;
  const seed = opts.seed ? Number(opts.seed) : 20261201;

  const {generateTenYearSubsystemHealth} = await loadGenerator();
  const started = Date.now();
  const summary = generateTenYearSubsystemHealth({
    stateRoot: resolve(stateRoot),
    days,
    endDateExclusive,
    laneCount,
    seed,
  });
  const elapsedSec = ((Date.now() - started) / 1000).toFixed(2);
  process.stdout.write(`${JSON.stringify({...summary, elapsedSec: Number(elapsedSec)}, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`generate-subsystem-health failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
