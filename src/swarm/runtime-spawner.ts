/**
 * Universal Declarative Swarm Runtime Registry & Process Spawner.
 * Zero vendor lock-in: loads custom user adapters from `~/.plan-taskos/runtimes.json`
 * + OpenAI-compatible built-in worker endpoint (`--runtime universal|openai|magpie`)
 * + data-driven CLI adapter templates for any installed terminal coding agent.
 */

import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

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

function readProfileOverrides(cfg: string): RuntimeAdapterProfile[] {
  if (!existsSync(cfg)) return [];
  try {
    const parsed = JSON.parse(readFileSync(cfg, "utf8")) as { adapters?: RuntimeAdapterProfile[] };
    return (parsed.adapters ?? []).filter((item) => Boolean(item.id && item.transport));
  } catch {
    return [];
  }
}

export function loadRuntimeProfiles(repoRoot?: string): RuntimeAdapterProfile[] {
  const merged = new Map<string, RuntimeAdapterProfile>(BUILTIN_ADAPTER_PROFILES.map((p) => [p.id, p]));
  const configPaths = [
    join(homedir(), ".plan-taskos", "runtimes.json"),
    ...(repoRoot ? [join(repoRoot, ".plan", ".swarm", "runtimes.json")] : []),
  ];
  for (const cfg of configPaths) {
    for (const item of readProfileOverrides(cfg)) {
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

export function spawnSwarmWorkerProcess(options: {
  readonly repoRoot: string;
  readonly memberName: string;
  readonly spec: RuntimeLaunchSpec;
  readonly workspacePath: string;
}): { readonly pid: number | null; readonly logPath: string } {
  const logDir = join(options.repoRoot, ".plan", ".brain", "swarm-logs");
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, `${options.memberName.replace(/[^a-zA-Z0-9_-]/g, "-")}.log`);

  if (options.spec.transport !== "cli") {
    return { pid: null, logPath };
  }

  const outFd = openSync(logPath, "a");
  try {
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
    return { pid: child.pid ?? null, logPath };
  } finally {
    closeSync(outFd);
  }
}

export function killSwarmProcess(pid: number | null | undefined): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}
