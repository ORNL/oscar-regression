import {spawn, type ChildProcess} from "node:child_process";
import {randomBytes} from "node:crypto";
import {chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {loadConfig} from "./config.js";
import {
  aggregateSwarmSummary,
  buildSwarmStationPlan,
  parseUiEnduranceSwarmCliArgs,
  renderSwarmSummaryMarkdown,
  type StationSummarySnapshot,
  type SwarmStationRuntimeState,
  type SwarmStationSpec,
  type UiEnduranceSwarmCliOptions,
} from "./ui-endurance-swarm-oracles.js";
import {describeError, sleep} from "./util.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SUITE_ROOT = resolve(__dirname, "..");

function writeAtomicPrivateFile(targetPath: string, contents: string): void {
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tempPath, contents, {encoding: "utf8", mode: 0o600});
  chmodSync(tempPath, 0o600);
  renameSync(tempPath, targetPath);
}

function readStationSummarySafe(stationOutputDir: string): StationSummarySnapshot | undefined {
  const summaryPath = join(stationOutputDir, "summary.json");
  if (!existsSync(summaryPath)) return undefined;
  try {
    return JSON.parse(readFileSync(summaryPath, "utf8")) as StationSummarySnapshot;
  } catch {
    return undefined;
  }
}

function resolveChildCommand(): {command: string; baseArgs: string[]} {
  const tsxBin = join(SUITE_ROOT, "node_modules", ".bin", "tsx");
  const tsEntry = join(SUITE_ROOT, "src", "ui-endurance.ts");
  if (existsSync(tsxBin) && existsSync(tsEntry)) {
    return {command: tsxBin, baseArgs: [tsEntry]};
  }
  const distEntry = join(SUITE_ROOT, "dist", "src", "ui-endurance.js");
  if (existsSync(distEntry)) {
    return {command: process.execPath, baseArgs: [distEntry]};
  }
  throw new Error(`Unable to locate ui-endurance entrypoint under ${SUITE_ROOT}`);
}

interface ManagedChild {
  readonly spec: SwarmStationSpec;
  readonly outputDir: string;
  state: SwarmStationRuntimeState["state"];
  child: ChildProcess | undefined;
  restarts: number;
  recentRestartTimestamps: number[];
  exitCode?: number | null;
}

class UiEnduranceSwarmSupervisor {
  private readonly runId: string;
  private readonly startedAtIso = new Date().toISOString();
  private readonly outputDir: string;
  private readonly summaryJsonPath: string;
  private readonly summaryMdPath: string;
  private readonly managed: ManagedChild[] = [];
  private readonly plan;
  private stopRequested = false;

  constructor(
    private readonly targetUrl: string,
    private readonly resultsRoot: string,
    private readonly options: UiEnduranceSwarmCliOptions,
    laneConfigOracle: ReturnType<typeof loadConfig>["laneConfigOracle"],
  ) {
    const stamp = this.startedAtIso.replace(/[-:.]/g, "").slice(0, 15) + "Z";
    const suffix = randomBytes(4).toString("hex");
    this.runId = `${stamp}-swarm-${suffix}`;
    this.outputDir = options.outputDir
      ? resolve(options.outputDir)
      : join(resolve(this.resultsRoot, "ui-endurance-swarm"), this.runId);
    mkdirSync(this.outputDir, {recursive: true, mode: 0o700});
    chmodSync(this.outputDir, 0o700);
    this.summaryJsonPath = join(this.outputDir, "swarm-summary.json");
    this.summaryMdPath = join(this.outputDir, "swarm-summary.md");

    this.plan = buildSwarmStationPlan(options, laneConfigOracle);
    for (const spec of this.plan.stations) {
      const stationOutDir = join(this.outputDir, "stations", spec.stationId);
      mkdirSync(stationOutDir, {recursive: true, mode: 0o700});
      chmodSync(stationOutDir, 0o700);
      this.managed.push({
        spec,
        outputDir: stationOutDir,
        state: "pending",
        child: undefined,
        restarts: 0,
        recentRestartTimestamps: [],
      });
    }
  }

  private writeAggregatedSummary(status: "running" | "passed" | "failed" | "stopped"): void {
    const states: SwarmStationRuntimeState[] = this.managed.map((m) => {
      const summary = readStationSummarySafe(m.outputDir);
      return {
        spec: m.spec,
        state: m.state,
        ...(m.child?.pid ? {pid: m.child.pid} : {}),
        restarts: m.restarts,
        ...(m.exitCode !== undefined ? {exitCode: m.exitCode} : {}),
        outputDir: m.outputDir,
        ...(summary ? {summary} : {}),
      };
    });
    const aggregated = aggregateSwarmSummary({
      runId: this.runId,
      status,
      startedAtIso: this.startedAtIso,
      targetUrl: this.targetUrl,
      outputDir: this.outputDir,
      plan: this.plan,
      states,
    });
    writeAtomicPrivateFile(this.summaryJsonPath, `${JSON.stringify(aggregated, null, 2)}\n`);
    writeAtomicPrivateFile(this.summaryMdPath, `${renderSwarmSummaryMarkdown(aggregated)}\n`);
  }

  private pipePrefixed(stationId: string, stream: NodeJS.ReadableStream | null, isErr: boolean): void {
    if (!stream) return;
    let buffer = "";
    stream.on("data", (chunk: Buffer | string) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const formatted = `[swarm:${stationId}] ${line}`;
        if (isErr) console.error(formatted);
        else console.log(formatted);
      }
    });
    stream.on("end", () => {
      if (buffer.trim()) {
        const formatted = `[swarm:${stationId}] ${buffer.trim()}`;
        if (isErr) console.error(formatted);
        else console.log(formatted);
      }
    });
  }

  private spawnStation(entry: ManagedChild, cmd: {command: string; baseArgs: string[]}): Promise<void> {
    return new Promise<void>((resolveExit) => {
      const args = [
        ...cmd.baseArgs,
        ...entry.spec.childArgs,
        "--output-dir", entry.outputDir,
      ];
      entry.state = "running";
      const child = spawn(cmd.command, args, {
        cwd: SUITE_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        env: {...process.env},
      });
      entry.child = child;
      this.pipePrefixed(entry.spec.stationId, child.stdout, false);
      this.pipePrefixed(entry.spec.stationId, child.stderr, true);
      console.log(
        `[swarm] launched station=${entry.spec.stationId} role=${entry.spec.role} ` +
        `scope=${entry.spec.pinView ?? "all"} pid=${child.pid ?? "?"} out=${entry.outputDir}`,
      );

      child.once("exit", async (code, signal) => {
        entry.exitCode = code;
        entry.child = undefined;
        if (this.stopRequested) {
          entry.state = code === 0 || signal === "SIGTERM" || signal === "SIGINT" ? "stopped" : "failed";
          resolveExit();
          return;
        }
        if (code === 0) {
          entry.state = "passed";
          resolveExit();
          return;
        }

        // Non-zero unexpected exit
        const now = Date.now();
        entry.recentRestartTimestamps = entry.recentRestartTimestamps.filter((ts) => now - ts < 3_600_000);
        if (this.options.restartOnCrash && entry.recentRestartTimestamps.length < 10) {
          entry.restarts += 1;
          entry.recentRestartTimestamps.push(now);
          entry.state = "crashed";
          const backoffMs = Math.min(30_000, 5_000 * entry.recentRestartTimestamps.length);
          console.error(
            `[swarm] station=${entry.spec.stationId} exited unexpectedly (code=${code}, signal=${signal ?? "none"}); ` +
            `restarting in ${backoffMs}ms (restart #${entry.restarts})`,
          );
          this.writeAggregatedSummary("running");
          await sleep(backoffMs);
          if (this.stopRequested) {
            entry.state = "stopped";
            resolveExit();
            return;
          }
          await this.spawnStation(entry, cmd);
          resolveExit();
          return;
        }

        entry.state = "failed";
        console.error(
          `[swarm] station=${entry.spec.stationId} failed (code=${code}, signal=${signal ?? "none"})`,
        );
        resolveExit();
      });

      child.once("error", (err) => {
        console.error(`[swarm] station=${entry.spec.stationId} spawn error: ${describeError(err)}`);
        entry.state = "failed";
        entry.child = undefined;
        resolveExit();
      });
    });
  }

  requestStop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    console.log(`[swarm] shutdown requested; forwarding SIGTERM to ${this.managed.length} station(s)...`);
    for (const entry of this.managed) {
      if (entry.child && entry.child.exitCode === null) {
        entry.child.kill("SIGTERM");
      }
    }
    setTimeout(() => {
      for (const entry of this.managed) {
        if (entry.child && entry.child.exitCode === null) {
          console.error(`[swarm] force-killing unresponsive station=${entry.spec.stationId} (pid=${entry.child.pid})`);
          entry.child.kill("SIGKILL");
        }
      }
    }, 15_000).unref();
  }

  async run(): Promise<number> {
    const cmd = resolveChildCommand();
    console.log(
      `[swarm] starting runId=${this.runId} stations=${this.managed.length} ` +
      `target=${this.targetUrl} staggerMs=${this.options.staggerMs} out=${this.outputDir}`,
    );
    if (this.plan.overlappingOperatorLanes.length > 0) {
      console.warn(
        `[swarm] WARNING: operator stations overlap on ${this.plan.overlappingOperatorLanes.length} lane(s): ` +
        this.plan.overlappingOperatorLanes.join(", "),
      );
    }
    this.writeAggregatedSummary("running");

    const refreshTimer = setInterval(() => {
      this.writeAggregatedSummary("running");
    }, 10_000);
    refreshTimer.unref();

    const stationPromises: Promise<void>[] = [];
    for (let i = 0; i < this.managed.length; i++) {
      if (this.stopRequested) break;
      const entry = this.managed[i]!;
      stationPromises.push(this.spawnStation(entry, cmd));
      if (i + 1 < this.managed.length && this.options.staggerMs > 0) {
        await sleep(this.options.staggerMs);
      }
    }

    await Promise.all(stationPromises);
    clearInterval(refreshTimer);

    const anyFailed = this.managed.some((entry) => entry.state === "failed" || entry.state === "crashed");
    const finalStatus = this.stopRequested && !anyFailed
      ? "stopped"
      : anyFailed
        ? "failed"
        : "passed";
    this.writeAggregatedSummary(finalStatus);
    console.log(`[swarm] finished status=${finalStatus.toUpperCase()} summary=${this.summaryJsonPath}`);
    return anyFailed ? 1 : 0;
  }
}

async function main(): Promise<void> {
  const config = loadConfig(["--profile", "smoke"]);
  const options = parseUiEnduranceSwarmCliArgs(process.argv.slice(2));
  if (config.targetAcknowledgement !== config.targetHost) {
    throw new Error(
      `UI endurance swarm refused: OSCAR_TEST_TARGET_ACK must equal ${config.targetHost}`,
    );
  }
  const supervisor = new UiEnduranceSwarmSupervisor(
    config.oscarBaseUrl,
    config.resultsRoot,
    options,
    config.laneConfigOracle,
  );

  const onSignal = () => supervisor.requestStop();
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);
  try {
    const exitCode = await supervisor.run();
    process.exitCode = exitCode;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("SIGHUP", onSignal);
  }
}

main().catch((error) => {
  console.error(`[swarm] fatal: ${describeError(error)}`);
  process.exit(1);
});
