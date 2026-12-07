import {execFile, execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {lstatSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";

const execFileAsync = promisify(execFile);

const TARGET_PATTERN = /^(?:[A-Za-z0-9_.-]+@)?(?:[A-Za-z0-9_.-]+|\[[0-9A-Fa-f:]+\])$/;

/**
 * Returns true when `OSCAR_SSH_TARGET=local` selects direct local host
 * execution (no SSH round-trip) for isolated loopback certification hosts.
 */
export function isLocalSshTarget(target?: string): boolean {
  return target?.trim() === "local";
}

/**
 * Executes a Linux shell command either locally (when `OSCAR_SSH_TARGET=local`)
 * or over multiplexed SSH, optionally wrapped in `sudo -n bash -ceu`.
 */
export async function execLinuxTargetShell(options: {
  target: string;
  identityFile?: string;
  script: string;
  sudo?: boolean;
  timeoutMs?: number;
  maxBuffer?: number;
}): Promise<string> {
  const timeout = options.timeoutMs ?? 15_000;
  const maxBuffer = options.maxBuffer ?? 256 * 1024;
  if (isLocalSshTarget(options.target)) {
    const cmd = options.sudo ? "sudo" : "bash";
    const args = options.sudo ? ["-n", "bash", "-ceu", options.script] : ["-c", options.script];
    const {stdout} = await execFileAsync(cmd, args, {timeout, maxBuffer, encoding: "utf8"});
    return stdout;
  }
  const remoteCmd = options.sudo
    ? `sudo -n bash -ceu '${options.script.replaceAll("'", "'\"'\"'")}'`
    : options.script;
  const sshArgs = [
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=yes",
    "-o", "ConnectTimeout=10",
    ...sshMuxOptions(options.target, options.identityFile),
    ...(options.identityFile ? ["-o", "IdentitiesOnly=yes", "-i", options.identityFile] : []),
    options.target,
    remoteCmd,
  ];
  const {stdout} = await execFileAsync("ssh", sshArgs, {timeout, maxBuffer, encoding: "utf8"});
  return stdout;
}

let managedControlDir: string | undefined;
let ownedControlDir = false;
const trackedTargets = new Map<string, string | undefined>();
let exitHookInstalled = false;

function isSafeExistingControlDir(dir: string): boolean {
  try {
    const st = lstatSync(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return false;
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) return false;
    return (st.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

/**
 * Returns a private, short-path directory for OpenSSH ControlMaster sockets so
 * repeated metrics, storage-probe, and scp calls reuse one TCP session per host
 * instead of tripping host `ufw limit 22/tcp` rate limits.
 */
export function ensureSshControlDir(): string | undefined {
  if (process.platform === "win32" || process.env.OSCAR_SSH_MUX === "0") {
    return undefined;
  }
  if (managedControlDir) return managedControlDir;

  const envDir = process.env.OSCAR_SSH_CONTROL_DIR?.trim();
  if (envDir && envDir.length <= 56 && isSafeExistingControlDir(envDir)) {
    managedControlDir = envDir;
    ownedControlDir = false;
    return managedControlDir;
  }

  try {
    const base = tmpdir();
    const prefix = join(base.length <= 24 ? base : "/tmp", `oscar-mux-${randomBytes(2).toString("hex")}-`);
    managedControlDir = mkdtempSync(prefix);
    ownedControlDir = true;
    installExitCleanup();
    return managedControlDir;
  } catch {
    return undefined;
  }
}

export function sshControlPathPattern(): string | undefined {
  const dir = ensureSshControlDir();
  if (!dir) return undefined;
  return join(dir, "s-%C");
}

/**
 * Returns OpenSSH multiplexing flags (`ControlMaster=auto`, `ControlPath`,
 * `ControlPersist`, keepalives) for short-lived `ssh` / `scp` invocations.
 * Returns an empty array when disabled (`OSCAR_SSH_MUX=0`) or on Windows.
 */
export function sshMuxOptions(target?: string, identityFile?: string): string[] {
  if (isLocalSshTarget(target)) return [];
  const controlPath = sshControlPathPattern();
  if (!controlPath) return [];
  if (target && TARGET_PATTERN.test(target)) {
    trackedTargets.set(target, identityFile);
  }
  return [
    "-o", "ControlMaster=auto",
    "-o", `ControlPath=${controlPath}`,
    "-o", "ControlPersist=180",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
  ];
}

/**
 * Explicit opt-out flags for long-lived interactive channels (such as the
 * RemoteSuiteLease stdin pipe) so they stay isolated from multiplexed bursts.
 */
export function sshNoMuxOptions(): string[] {
  return [
    "-o", "ControlMaster=no",
    "-o", "ControlPath=none",
  ];
}

/**
 * Cleanly closes any multiplexed SSH master connections opened by this process
 * and removes the temporary control directory if owned by this process.
 */
export function closeAllSshMuxConnections(): void {
  const controlPath = managedControlDir ? join(managedControlDir, "s-%C") : undefined;
  if (controlPath && trackedTargets.size > 0) {
    for (const [target, identityFile] of trackedTargets.entries()) {
      try {
        execFileSync("ssh", [
          "-o", "BatchMode=yes",
          "-o", `ControlPath=${controlPath}`,
          ...(identityFile ? ["-o", "IdentitiesOnly=yes", "-i", identityFile] : []),
          "-O", "exit",
          target,
        ], {stdio: "ignore", timeout: 3_000});
      } catch {
        // Master may already be closed or never opened for this target.
      }
    }
    trackedTargets.clear();
  }
  if (ownedControlDir && managedControlDir) {
    try {
      rmSync(managedControlDir, {recursive: true, force: true});
    } catch {
      // Best-effort cleanup on exit.
    }
    managedControlDir = undefined;
    ownedControlDir = false;
  }
}

function installExitCleanup(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => {
    closeAllSshMuxConnections();
  });
}

/** Exposed for unit tests to reset module state cleanly. */
export function resetSshMuxStateForTests(): void {
  closeAllSshMuxConnections();
  managedControlDir = undefined;
  ownedControlDir = false;
  trackedTargets.clear();
}
