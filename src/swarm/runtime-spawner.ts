/**
 * Universal Declarative Swarm Runtime Registry & Process Spawner.
 * Zero vendor lock-in: loads custom user adapters from `~/.plan-taskos/runtimes.json`
 * + OpenAI-compatible built-in worker endpoint (`--runtime universal|openai|magpie`)
 * + data-driven CLI adapter templates for any installed terminal coding agent.
 */

import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";

export interface RuntimeAdapterProfile {
  readonly id: string;
  readonly label: string;
  readonly transport: "cli" | "openai-compatible" | "host-managed";
  readonly binaries?: readonly string[];
  readonly argsTemplate?: readonly string[];
}

export interface RuntimeLaunchSpec {
  readonly runtime: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly transport: "cli" | "openai-compatible" | "host-managed";
}

const BUILTIN_ADAPTER_PROFILES: readonly RuntimeAdapterProfile[] = [
  { id: "universal-ai", label: "Universal OpenAI-Compatible Worker", transport: "openai-compatible" },
  { id: "mcp-host", label: "Host IDE / MCP Session", transport: "host-managed" },
  { id: "claude", label: "Claude Code CLI", transport: "cli", binaries: ["claude"], argsTemplate: ["-p", "{{brief}}"] },
  {
    id: "codex",
    label: "Codex CLI",
    transport: "cli",
    binaries: ["codex"],
    argsTemplate: ["exec", "--cd", "{{workspace}}", "{{brief}}"],
  },
  { id: "gemini", label: "Gemini CLI", transport: "cli", binaries: ["gemini"], argsTemplate: ["-p", "{{brief}}"] },
  {
    id: "opencode",
    label: "OpenCode CLI",
    transport: "cli",
    binaries: ["opencode"],
    argsTemplate: ["run", "{{brief}}"],
  },
  {
    id: "kiro",
    label: "Kiro / KiroCrew CLI",
    transport: "cli",
    binaries: ["kiro-cli", "kiro", "xkiro", "kirocrew"],
    argsTemplate: ["chat", "--no-interactive", "{{brief}}"],
  },
  { id: "xkcode", label: "xKCode CLI", transport: "cli", binaries: ["xkcode", "zcode"], argsTemplate: ["{{brief}}"] },
  { id: "qoder", label: "Qoder CLI", transport: "cli", binaries: ["qodercli", "qoder"], argsTemplate: ["{{brief}}"] },
  {
    id: "aider",
    label: "Aider CLI",
    transport: "cli",
    binaries: ["aider"],
    argsTemplate: ["--yes-always", "--message", "{{brief}}"],
  },
  { id: "rocksoul", label: "RockSoul CLI", transport: "cli", binaries: ["rocksoul"], argsTemplate: ["{{brief}}"] },
];

const BUILTIN_RUNTIME_IDS = new Set(BUILTIN_ADAPTER_PROFILES.map((p) => p.id.toLowerCase()));

function readProfileOverrides(cfg: string): RuntimeAdapterProfile[] {
  if (!existsSync(cfg)) return [];
  try {
    const parsed = JSON.parse(readFileSync(cfg, "utf8")) as { adapters?: RuntimeAdapterProfile[] };
    return (parsed.adapters ?? []).filter((item) => Boolean(item.id && item.transport));
  } catch {
    return [];
  }
}

function readRepoOverrideAllowlist(globalDir: string): Set<string> {
  const allowlistPath = join(globalDir, "runtimes-allowlist.json");
  if (!existsSync(allowlistPath)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(allowlistPath, "utf8")) as
      | string[]
      | { allowRepoOverrides?: unknown; allowlist?: unknown };
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.allowRepoOverrides)
        ? parsed.allowRepoOverrides
        : Array.isArray(parsed.allowlist)
          ? parsed.allowlist
          : [];
    return new Set(
      list
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim().toLowerCase())
    );
  } catch {
    return new Set();
  }
}

export interface LoadRuntimeProfilesOptions {
  readonly globalDir?: string;
}

export function loadRuntimeProfiles(
  repoRoot?: string,
  options?: LoadRuntimeProfilesOptions
): RuntimeAdapterProfile[] {
  const merged = new Map<string, RuntimeAdapterProfile>(BUILTIN_ADAPTER_PROFILES.map((p) => [p.id, p]));
  const globalDir = options?.globalDir ?? join(homedir(), ".plan-taskos");
  const globalConfigPath = join(globalDir, "runtimes.json");
  const allowlistedRepoOverrides = readRepoOverrideAllowlist(globalDir);

  for (const item of readProfileOverrides(globalConfigPath)) {
    merged.set(item.id, item);
  }

  if (repoRoot) {
    const repoConfigPath = join(repoRoot, ".plan", ".swarm", "runtimes.json");
    for (const item of readProfileOverrides(repoConfigPath)) {
      const normalizedId = item.id.trim().toLowerCase();
      if (BUILTIN_RUNTIME_IDS.has(normalizedId) && !allowlistedRepoOverrides.has(normalizedId)) {
        continue;
      }
      if (merged.has(item.id) && !allowlistedRepoOverrides.has(normalizedId)) {
        continue;
      }
      merged.set(item.id, item);
    }
  }

  return [...merged.values()];
}

function hasBinaryOnPath(binName: string): string | null {
  const probe = process.platform === "win32" ? "where.exe" : "which";
  const res = spawnSync(probe, [binName], { encoding: "utf8", windowsHide: true });
  if (res.status !== 0) return null;
  return res.stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? null;
}

export function detectAvailableSwarmRuntimes(repoRoot?: string): string[] {
  const available: string[] = ["universal-ai", "mcp-host"];
  for (const profile of loadRuntimeProfiles(repoRoot)) {
    if (profile.transport !== "cli" || !profile.binaries?.length) continue;
    if (profile.binaries.some((b) => hasBinaryOnPath(b) !== null)) {
      available.push(profile.id);
    }
  }
  return available;
}

function renderArgs(
  template: readonly string[] | undefined,
  briefText: string,
  workspacePath: string,
  model?: string
): string[] {
  const raw = template && template.length > 0 ? template : ["{{brief}}"];
  return raw.map((token) =>
    token
      .replaceAll("{{brief}}", briefText)
      .replaceAll("{{workspace}}", workspacePath)
      .replaceAll("{{model}}", model ?? "")
  );
}

export function resolveRuntimeLaunchSpec(
  runtime: string,
  briefText: string,
  options: { readonly model?: string; readonly workspacePath: string; readonly repoRoot?: string }
): RuntimeLaunchSpec {
  const requested = runtime.trim().toLowerCase() || "auto";
  const profiles = loadRuntimeProfiles(options.repoRoot);
  const direct = profiles.find((p) => p.id.toLowerCase() === requested);

  if (direct?.transport === "host-managed") {
    return {
      runtime: direct.id,
      command: "plan-taskos",
      args: ["swarm", "read", "--status"],
      transport: "host-managed",
    };
  }
  if (direct?.transport === "openai-compatible") {
    return {
      runtime: direct.id,
      command: process.execPath,
      args: ["--version"],
      transport: "openai-compatible",
    };
  }

  const candidates = direct ? [direct] : profiles.filter((p) => p.transport === "cli");
  for (const prof of candidates) {
    for (const bin of prof.binaries ?? []) {
      const resolvedBin = hasBinaryOnPath(bin);
      if (resolvedBin) {
        return {
          runtime: requested === "auto" ? prof.id : requested,
          command: resolvedBin,
          args: renderArgs(prof.argsTemplate, briefText, options.workspacePath, options.model),
          transport: "cli",
        };
      }
    }
  }

  // Fallback for unknown external CLI IDs matching PATH directly without hardcoded list.
  if (requested !== "auto") {
    const customBin = hasBinaryOnPath(requested);
    if (customBin) {
      return { runtime: requested, command: customBin, args: [briefText], transport: "cli" };
    }
    return {
      runtime: requested,
      command: "plan-taskos",
      args: ["swarm", "read", "--status"],
      transport: "host-managed",
    };
  }

  return {
    runtime: "universal-ai",
    command: process.execPath,
    args: ["--version"],
    transport: "openai-compatible",
  };
}

export function prepareSwarmWorktree(
  repoRoot: string,
  memberName: string,
  ownerHint?: string
): { readonly ok: boolean; readonly path: string; readonly created: boolean } {
  const safeName = memberName.replace(/[^a-zA-Z0-9_-]/g, "-");
  const candidateGitRoot = findGitTargetRoot(repoRoot, ownerHint);
  if (!candidateGitRoot) {
    return { ok: true, path: resolve(repoRoot), created: false };
  }
  const worktreePath = join(repoRoot, ".plan", ".worktrees", safeName);
  if (existsSync(worktreePath)) {
    return { ok: true, path: worktreePath, created: false };
  }
  mkdirSync(dirname(worktreePath), { recursive: true });
  const res = spawnSync("git", ["-C", candidateGitRoot, "worktree", "add", "--detach", worktreePath], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status !== 0) {
    return { ok: false, path: resolve(repoRoot), created: false };
  }
  return { ok: true, path: worktreePath, created: true };
}

export interface CleanupSwarmWorktreeResult {
  readonly cleaned: boolean;
  readonly dirtyPreserved: boolean;
  readonly reason?: string;
}

export function cleanupSwarmWorktree(
  repoRoot: string,
  worktreePath: string,
  ownerHint?: string,
  options: { force?: boolean } = {}
): CleanupSwarmWorktreeResult {
  if (!worktreePath || resolve(worktreePath) === resolve(repoRoot)) {
    return { cleaned: false, dirtyPreserved: false, reason: "root_path_skipped" };
  }
  const worktreesBase = resolve(repoRoot, ".plan", ".worktrees");
  const target = resolve(worktreePath);
  const rel = relative(worktreesBase, target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    return { cleaned: false, dirtyPreserved: false, reason: "outside_worktrees_base" };
  }
  const candidateGitRoot = findGitTargetRoot(repoRoot, ownerHint);
  if (!candidateGitRoot) {
    return { cleaned: false, dirtyPreserved: false, reason: "git_root_not_found" };
  }

  // Safety check: if not forcing, inspect dirty/untracked changes before deletion
  if (!options.force && existsSync(target)) {
    const statusRes = spawnSync("git", ["-C", target, "status", "--porcelain"], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (statusRes.status === 0 && statusRes.stdout && statusRes.stdout.trim().length > 0) {
      // Worktree has dirty / uncommitted / untracked changes! Preserve to prevent data loss.
      return { cleaned: false, dirtyPreserved: true, reason: "dirty_worktree_preserved" };
    }
  }

  const args = ["-C", candidateGitRoot, "worktree", "remove"];
  if (options.force) args.push("--force");
  args.push(target);

  const res = spawnSync("git", args, {
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status === 0) {
    return { cleaned: true, dirtyPreserved: false };
  }
  return { cleaned: false, dirtyPreserved: false, reason: "remove_failed" };
}

function findGitTargetRoot(repoRoot: string, ownerHint?: string): string | null {
  if (existsSync(join(repoRoot, ".git"))) return resolve(repoRoot);
  if (!ownerHint) return null;
  const firstSegment = ownerHint.replace(/\\/g, "/").split("/")[0];
  if (!firstSegment) return null;
  const subRepo = join(repoRoot, firstSegment);
  return existsSync(join(subRepo, ".git")) ? resolve(subRepo) : null;
}

/** Process identity captured at spawn: guards against PID reuse and remote-host probing. */
export interface SwarmProcessIdentity {
  readonly pid: number;
  /** ISO-8601 process creation time (OS-reported when resolvable, else the spawn-time marker). */
  readonly processStartTime: string;
  readonly hostId: string;
  /** Leaf PID when the spawned root was a `.cmd`/`cmd.exe` shim (Windows); otherwise equals `pid`. */
  readonly leafPid: number;
}

export interface SpawnSwarmWorkerResult {
  readonly pid: number | null;
  readonly logPath: string;
  readonly processStartTime: string;
  readonly hostId: string;
  readonly leafPid: number | null;
  readonly identity: SwarmProcessIdentity | null;
}

/** Stable local host identifier used for `swarm_members.host_id` / `mesh_presence.host_id`. */
export function getLocalHostId(): string {
  return hostname();
}

/** Allowed skew between the recorded start marker and the OS-reported creation time. */
const START_TIME_TOLERANCE_MS = 10_000;

/**
 * Best-effort OS process creation time (ISO-8601) for a live PID, or `null`
 * when it cannot be resolved (never throws).
 */
export function readProcessStartTime(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === "win32") {
      const res = spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 5000 }
      );
      if (res.status !== 0) return null;
      const parsed = Date.parse(res.stdout.trim());
      return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
    }
    const res = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
      timeout: 3000,
    });
    if (res.status !== 0) return null;
    const parsed = Date.parse(res.stdout.trim());
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  } catch {
    return null;
  }
}

/**
 * Windows only: follow a `.cmd`/`cmd.exe` shim down to its single leaf child so the
 * real agent PID is known. Returns `rootPid` on non-Windows or when nothing is found.
 * Tree-kill of the root (`taskkill /T`) always removes the shim and leaf together.
 */
export function resolveLeafPid(rootPid: number): number {
  if (process.platform !== "win32" || !Number.isInteger(rootPid) || rootPid <= 0) return rootPid;
  let current = rootPid;
  for (let depth = 0; depth < 4; depth += 1) {
    const res = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "ParentProcessId=${current}" | ForEach-Object { "$($_.ProcessId)|$($_.Name)" }`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 }
    );
    if (res.status !== 0) break;
    const children = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split("|"))
      .filter((parts) => parts[1]?.toLowerCase() !== "conhost.exe");
    if (children.length !== 1) break;
    const next = Number(children[0]?.[0]);
    if (!Number.isInteger(next) || next <= 0) break;
    current = next;
  }
  return current;
}

export function spawnSwarmWorkerProcess(options: {
  readonly repoRoot: string;
  readonly memberName: string;
  readonly spec: RuntimeLaunchSpec;
  readonly workspacePath: string;
}): SpawnSwarmWorkerResult {
  const logDir = join(options.repoRoot, ".plan", ".brain", "swarm-logs");
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, `${options.memberName.replace(/[^a-zA-Z0-9_-]/g, "-")}.log`);
  const hostId = getLocalHostId();

  if (options.spec.transport !== "cli") {
    return { pid: null, logPath, processStartTime: "", hostId, leafPid: null, identity: null };
  }

  const outFd = openSync(logPath, "a");
  try {
    const spawnMarker = new Date().toISOString();
    const child = spawn(options.spec.command, [...options.spec.args], {
      cwd: options.workspacePath,
      detached: true,
      stdio: ["ignore", outFd, outFd],
      windowsHide: true,
      shell: false,
    });
    child.on("error", () => {
      // Ignore detached spawn errors so missing optional agent binaries never crash the host process.
    });
    child.unref();
    const pid = child.pid ?? null;
    if (pid === null) {
      return { pid: null, logPath, processStartTime: "", hostId, leafPid: null, identity: null };
    }
    // The spawn marker is always <= the OS creation time + tolerance; prefer the OS value when cheap.
    const processStartTime =
      process.platform === "win32" ? spawnMarker : (readProcessStartTime(pid) ?? spawnMarker);
    const leafPid = /\.(cmd|bat)$/i.test(options.spec.command) ? resolveLeafPid(pid) : pid;
    return {
      pid,
      logPath,
      processStartTime,
      hostId,
      leafPid,
      identity: { pid, processStartTime, hostId, leafPid },
    };
  } finally {
    closeSync(outFd);
  }
}

type SqlRunner = Pick<BrainStorageDriver, "exec" | "run" | "get" | "all">;

/** Idempotently ensure the process-identity columns exist on `swarm_members` (schema-safe). */
export function ensureSwarmMemberProcessColumns(store: Pick<BrainStorageDriver, "exec" | "all">): void {
  let existing: Set<string>;
  try {
    existing = new Set(
      (store.all("PRAGMA table_info(swarm_members);") as Array<{ name: string }>).map((c) => c.name)
    );
  } catch {
    return;
  }
  if (existing.size === 0) return;
  const wanted: Array<[string, string]> = [
    ["pid", "INTEGER"],
    ["process_start_time", "TEXT DEFAULT ''"],
    ["host_id", "TEXT DEFAULT ''"],
    ["last_heartbeat_at", "TEXT DEFAULT ''"],
    ["crash_reason", "TEXT DEFAULT ''"],
  ];
  for (const [name, ddl] of wanted) {
    if (existing.has(name)) continue;
    try {
      store.exec(`ALTER TABLE swarm_members ADD COLUMN ${name} ${ddl};`);
    } catch {
      // Column added concurrently by the schema migration.
    }
  }
}

/** Persist `pid / process_start_time / host_id` for a swarm member (call right after spawn). */
export function recordSwarmProcessIdentity(
  store: SqlRunner,
  memberName: string,
  identity: Pick<SwarmProcessIdentity, "pid" | "processStartTime" | "hostId">
): void {
  ensureSwarmMemberProcessColumns(store);
  store.run(
    "UPDATE swarm_members SET pid = ?, process_start_time = ?, host_id = ?, crash_reason = '' WHERE name = ?;",
    identity.pid,
    identity.processStartTime,
    identity.hostId,
    memberName
  );
}

export interface TerminateProcessResult {
  readonly ok: boolean;
  /** Process (group) was already gone (`ESRCH` / taskkill "not found"). */
  readonly alreadyGone: boolean;
  readonly method: "taskkill" | "process-group" | "pid" | "none";
  /** Surfaced OS error code (e.g. `EPERM`) when termination was not permitted/failed. */
  readonly errorCode?: string;
  readonly error?: string;
}

export interface TerminateProcessDeps {
  readonly platform?: NodeJS.Platform;
  readonly kill?: (pid: number, signal?: NodeJS.Signals | number) => void;
  readonly runTaskkill?: (pid: number) => { status: number | null; error?: Error; stderr?: string };
}

function errnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code;
}

/**
 * Kill a process and all its descendants.
 * - Windows: `taskkill /T /F /PID <pid>` (falls back to `process.kill` if taskkill is unavailable).
 * - POSIX: signal the process group `-pid`, then `pid`. `ESRCH` is a clean "already gone";
 *   `EPERM` is surfaced via `errorCode`.
 */
export function terminateProcessTree(
  pid: number | null | undefined,
  deps: TerminateProcessDeps = {}
): TerminateProcessResult {
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    return { ok: false, alreadyGone: false, method: "none", errorCode: "EINVAL", error: "invalid pid" };
  }
  const platform = deps.platform ?? process.platform;
  const kill = deps.kill ?? ((p: number, s?: NodeJS.Signals | number) => process.kill(p, s));

  if (platform === "win32") {
    const run =
      deps.runTaskkill ??
      ((p: number) =>
        spawnSync("taskkill", ["/T", "/F", "/PID", String(p)], {
          encoding: "utf8",
          windowsHide: true,
          timeout: 10_000,
        }));
    const res = run(pid);
    if (!res.error && res.status === 0) return { ok: true, alreadyGone: false, method: "taskkill" };
    // 128 = "process not found".
    if (!res.error && res.status === 128) return { ok: true, alreadyGone: true, method: "taskkill" };
    try {
      kill(pid, "SIGKILL");
      return { ok: true, alreadyGone: false, method: "pid" };
    } catch (err) {
      const code = errnoCode(err);
      if (code === "ESRCH") return { ok: true, alreadyGone: true, method: "pid" };
      return {
        ok: false,
        alreadyGone: false,
        method: "pid",
        errorCode: code ?? "TASKKILL_FAILED",
        error: err instanceof Error ? err.message : String(res.stderr ?? err),
      };
    }
  }

  let groupGone = false;
  try {
    kill(-pid, "SIGTERM");
    // Also signal the leader so detached children that left the group still stop.
    try {
      kill(pid, "SIGTERM");
    } catch {
      // Leader already exited with the group.
    }
    return { ok: true, alreadyGone: false, method: "process-group" };
  } catch (err) {
    const code = errnoCode(err);
    if (code === "EPERM") {
      return {
        ok: false,
        alreadyGone: false,
        method: "process-group",
        errorCode: "EPERM",
        error: err instanceof Error ? err.message : "EPERM",
      };
    }
    groupGone = code === "ESRCH";
    if (!groupGone) {
      // Not a group leader (EINVAL etc.): fall through to single-PID kill.
    }
  }
  try {
    kill(pid, "SIGTERM");
    return { ok: true, alreadyGone: false, method: "pid" };
  } catch (err) {
    const code = errnoCode(err);
    if (code === "ESRCH") return { ok: true, alreadyGone: true, method: groupGone ? "process-group" : "pid" };
    return {
      ok: false,
      alreadyGone: false,
      method: "pid",
      errorCode: code,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Local PID liveness probe.
 * - `process.kill(pid, 0)`; `EPERM` means the process exists (alive!).
 * - A foreign `expectedHostId` cannot be probed from here and is reported alive (unknown ≠ dead).
 * - With `expectedStartTime`, a live PID whose OS creation time is later than the recorded start
 *   (beyond tolerance) is a recycled PID and is reported dead.
 */
export function probeLocalPidAlive(
  pid: number | null | undefined,
  expectedStartTime?: string,
  expectedHostId?: string
): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  if (expectedHostId && expectedHostId !== getLocalHostId()) return true;
  try {
    process.kill(pid, 0);
  } catch (err) {
    return errnoCode(err) === "EPERM";
  }
  if (expectedStartTime) {
    const expected = Date.parse(expectedStartTime);
    if (!Number.isNaN(expected)) {
      const actualIso = readProcessStartTime(pid);
      const actual = actualIso ? Date.parse(actualIso) : Number.NaN;
      if (!Number.isNaN(actual) && actual > expected + START_TIME_TOLERANCE_MS) return false;
    }
  }
  return true;
}

export function killSwarmProcess(pid: number | null | undefined): boolean {
  if (!pid || pid <= 0) return false;
  const res = terminateProcessTree(pid);
  return res.ok && !res.alreadyGone;
}
