/**
 * T21 — Runtime `git diff` Scope Membrane & Verification Executor.
 *
 * Enforces that micro-tasks only edit files within their declared `owner_files`
 * allowlist. Runs verification commands with redacted stdout/stderr capture.
 */

import { redactSensitiveText } from "../core/redaction.js";
import { sha256Hex } from "../core/redaction.js";
import { globMatchesPath, normalizeRepoPath } from "../core/paths.js";
import { execFileSync, execSync } from "node:child_process";
import { readdirSync, existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

export interface ChangedFilesResult {
  readonly staged: readonly string[];
  readonly unstaged: readonly string[];
  readonly untracked: readonly string[];
  readonly all: readonly string[];
}

export interface GitRunner {
  (cmd: string, cwd: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

export interface CommandRunner {
  (
    cmd: string,
    options: { cwd: string; shell: string; timeoutSec: number }
  ): Promise<{ stdout: string; stderr: string; exitCode: number; signal?: string }>;
}

/**
 * Parse git status --porcelain output into ChangedFilesResult.
 */
function parseGitStatus(output: string): ChangedFilesResult {
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];

  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const status = line.slice(0, 2);
    const path = line.slice(3).replace(/^"|"$/g, "").replace(/\\/g, "/");
    if (!path) continue;
    if (status[0] !== " " && status[0] !== "?") staged.push(path);
    if (status[1] !== " " && status[1] !== "?") unstaged.push(path);
    if (status === "??") untracked.push(path);
  }

  const all = [...new Set([...staged, ...unstaged, ...untracked])];
  return { staged, unstaged, untracked, all };
}

/**
 * Parse `git status --porcelain=v1 -z` NUL-delimited output into ChangedFilesResult.
 * Handles spaces in filenames, leading spaces on first path, and rename pairs (`R  dst\0src\0`).
 */
export function parseGitStatusZ(output: string): ChangedFilesResult {
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];

  const tokens = output.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const rawPath = entry.slice(3).replace(/^"|"$/g, "").replace(/\\/g, "/");
    if (status[0] === "R" || status[0] === "C") {
      i++; // Skip the second NUL-terminated path (source path of rename/copy).
    }
    if (!rawPath) continue;
    if (status[0] !== " " && status[0] !== "?") staged.push(rawPath);
    if (status[1] !== " " && status[1] !== "?") unstaged.push(rawPath);
    if (status === "??") untracked.push(rawPath);
  }

  return {
    staged,
    unstaged,
    untracked,
    all: [...new Set([...staged, ...unstaged, ...untracked])],
  };
}

function gitOk(repoRoot: string): boolean {
  if (!existsSync(join(repoRoot, ".git"))) return false;
  try {
    execFileSync("git", ["-C", repoRoot, "rev-parse", "--git-dir"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function extractTargetRepoNames(targetPaths?: readonly string[]): Set<string> | null {
  if (!targetPaths || targetPaths.length === 0) return null;
  const names = new Set<string>();
  for (const raw of targetPaths) {
    // Handle Windows paths with drive letters and backslashes
    const clean = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    // Remove drive letter prefix if present (e.g., "C:/path" -> "path")
    const noDrive = clean.replace(/^[A-Za-z]:\//, "");
    const firstSegment = noDrive.split("/")[0]?.replace(/\*+$/, "");
    if (!firstSegment || firstSegment === "*" || firstSegment === "**") {
      return null;
    }
    if (firstSegment.startsWith(".")) continue;
    names.add(firstSegment);
  }
  return names.size > 0 ? names : null;
}

function discoverGitRoots(workspaceRoot: string, targetPaths?: readonly string[]): string[] {
  if (gitOk(workspaceRoot)) return [workspaceRoot];
  const targeted = extractTargetRepoNames(targetPaths);
  const roots: string[] = [];
  for (const entry of readdirSync(workspaceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (targeted) {
      if (!targeted.has(entry.name)) continue;
    }
    // No hardcoded prefix filter; discover all git repos
    const candidate = join(workspaceRoot, entry.name);
    if (gitOk(candidate)) roots.push(candidate);
  }
  return roots;
}

function normalizeGitStatusPath(rawPath: string, root: string, workspaceRoot: string): string {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^"|"$/g, "");
  // Handle rename indicator " -> " but only at the last occurrence (git uses "old -> new")
  const arrowIdx = normalized.lastIndexOf(" -> ");
  const destination = arrowIdx >= 0 ? normalized.slice(arrowIdx + 4) : normalized;
  if (root === workspaceRoot) return destination;
  // Handle Windows drive letters and path prefixes
  const relRoot = root.slice(workspaceRoot.length).replace(/^[/\\]+/, "").replace(/\\/g, "/");
  return relRoot ? `${relRoot}/${destination}` : destination;
}

function inspectWorkspaceGit(workspaceRoot: string, targetPaths?: readonly string[]): ChangedFilesResult {
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];
  for (const root of discoverGitRoots(workspaceRoot, targetPaths)) {
    let output = "";
    try {
      output = execFileSync("git", ["-C", root, "status", "--porcelain=v1", "-z", "-uall"], {
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
      });
    } catch {
      continue;
    }
    const parsed = parseGitStatusZ(output);
    for (const p of parsed.staged) staged.push(normalizeGitStatusPath(p, root, workspaceRoot));
    for (const p of parsed.unstaged) unstaged.push(normalizeGitStatusPath(p, root, workspaceRoot));
    for (const p of parsed.untracked) untracked.push(normalizeGitStatusPath(p, root, workspaceRoot));
  }
  return { staged, unstaged, untracked, all: [...new Set([...staged, ...unstaged, ...untracked])] };
}

/**
 * Collect changed files from git status --porcelain=v1 -z.
 * Returns repo-relative POSIX paths (workspace-relative in multi-repo mode).
 */
export async function inspectChangedFiles(
  repoRoot: string,
  options?: { gitRunner?: GitRunner; targetPaths?: readonly string[] }
): Promise<ChangedFilesResult> {
  const gitRunner = options?.gitRunner;

  if (gitRunner) {
    const result = await gitRunner("git status --porcelain", repoRoot);
    return result.stdout.includes("\0") ? parseGitStatusZ(result.stdout) : parseGitStatus(result.stdout);
  }

  if (!gitOk(repoRoot)) return inspectWorkspaceGit(repoRoot, options?.targetPaths);

  const output = execSync("git status --porcelain=v1 -z -uall", {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });

  return parseGitStatusZ(output);
}

export interface ScopeCheckResult {
  readonly ok: boolean;
  readonly ownedChanged: readonly string[];
  readonly outOfScopeFiles: readonly string[];
  readonly baselineDirtyFiles?: readonly string[];
}

function matchesAllowedScope(allowedPattern: string, changedFile: string): boolean {
  let cleanPattern = allowedPattern;
  let cleanFile = changedFile;
  try {
    cleanPattern = normalizeRepoPath(allowedPattern.replace(/\/+$/, ""));
    cleanFile = normalizeRepoPath(changedFile);
  } catch {
    // Fall back to direct string compare if non-standard path tokens appear.
  }
  if (allowedPattern.endsWith("/")) {
    return cleanFile.startsWith(allowedPattern.replace(/\\/g, "/")) || cleanFile === cleanPattern;
  }
  if (cleanFile === cleanPattern) return true;
  if (cleanPattern.includes("*") || cleanPattern.includes("?")) {
    return globMatchesPath(cleanPattern, cleanFile);
  }
  return false;
}

/**
 * Check that all changed files are within the task's owner_files allowlist.
 * If baselineDirtyFiles is provided (captured at lease claim time), allows
 * pre-existing dirty files AND concurrent sibling leased files, rejecting only
 * unowned NEW out-of-scope edits.
 */
export function checkOwnerFileScope(
  changedFiles: readonly string[],
  ownerFiles: readonly string[],
  allowedPlanFiles: readonly string[] = [],
  baselineDirtyFiles?: readonly string[],
  concurrentSiblingPatterns: readonly string[] = []
): ScopeCheckResult {
  const baseline = new Set(baselineDirtyFiles ?? []);

  const ownedChanged: string[] = [];
  const outOfScopeFiles: string[] = [];

  for (const file of changedFiles) {
    const isOwned = ownerFiles.some((pattern) => matchesAllowedScope(pattern, file));
    const isPlanBookkeeping = allowedPlanFiles.some((pattern) => matchesAllowedScope(pattern, file));

    if (isOwned || isPlanBookkeeping) {
      ownedChanged.push(file);
    } else if (baseline.has(file)) {
      continue;
    } else if (concurrentSiblingPatterns.some((pattern) => matchesAllowedScope(pattern, file))) {
      continue;
    } else {
      outOfScopeFiles.push(file);
    }
  }

  return {
    ok: outOfScopeFiles.length === 0,
    ownedChanged,
    outOfScopeFiles,
    baselineDirtyFiles: baselineDirtyFiles ?? [],
  };
}

export interface VerifyCommandResult {
  readonly cmd: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly stdoutSha256: string;
  readonly stderrSha256: string;
  readonly redactedExcerpt: string;
  readonly expectedExitCode: number;
  readonly outputMatched: boolean;
}

/**
 * Execute verification commands with timeout, capturing exit code, duration,
 * stdout/stderr SHA-256, and bounded redacted excerpt (<= 400 chars).
 * On Windows, uses powershell.exe -NoProfile -Command.
 */
function buildVerifyEnv(repoCwd: string, cmdCwd: string): NodeJS.ProcessEnv {
  const candidates = [join(cmdCwd, "node_modules", ".bin"), join(repoCwd, "node_modules", ".bin")];
  const existingBins = [...new Set(candidates)].filter((dir) => existsSync(dir));
  if (existingBins.length === 0) return process.env;
  const currentPath = process.env.PATH ?? process.env.Path ?? "";
  const nextPath = currentPath ? `${existingBins.join(delimiter)}${delimiter}${currentPath}` : existingBins.join(delimiter);
  return { ...process.env, PATH: nextPath, Path: nextPath };
}

export async function executeVerifyCommands(
  commands: readonly { cmd: string; cwd?: string; timeoutSec?: number; expectedExitCode?: number; expectedOutput?: string }[],
  options: { cwd?: string; shell?: string; runner?: CommandRunner } = {}
): Promise<VerifyCommandResult[]> {
  const baseCwd = options.cwd ?? process.cwd();
  const isWindows = process.platform === "win32";
  const shell = options.shell ?? (isWindows ? "powershell.exe" : "/bin/sh");
  const runner = options.runner;

  const results: VerifyCommandResult[] = [];

  for (const { cmd, cwd: itemCwd, timeoutSec = 300, expectedExitCode = 0, expectedOutput } of commands) {
    const cmdCwd = itemCwd ? resolve(baseCwd, itemCwd) : baseCwd;
    const start = Date.now();
    let stdout: string;
    let stderr: string;
    let exitCode: number;

    if (runner) {
      const result = await runner(cmd, { cwd: cmdCwd, shell, timeoutSec });
      stdout = result.stdout;
      stderr = result.stderr;
      exitCode = result.exitCode;
    } else {
      try {
        const output = execSync(cmd, {
          cwd: cmdCwd,
          shell,
          env: buildVerifyEnv(baseCwd, cmdCwd),
          timeout: timeoutSec * 1000,
          maxBuffer: 1024 * 1024,
          encoding: "utf8",
          windowsHide: true,
        });
        stdout = output;
        stderr = "";
        exitCode = 0;
      } catch (e: unknown) {
        const err = e as { stdout?: string; stderr?: string; status?: number; signal?: string };
        stdout = err.stdout ?? "";
        stderr = err.stderr ?? "";
        exitCode = err.status ?? (err.signal ? 128 + (err.signal === "SIGTERM" ? 15 : 1) : 1);
      }
    }

    const durationMs = Date.now() - start;

    // SHA-256 of raw stdout/stderr
    const stdoutSha256 = sha256Hex(stdout);
    const stderrSha256 = sha256Hex(stderr);

    // Redact and bound excerpt (<= 400 chars total)
    const combined = stdout + "\n" + stderr;
    const redacted = redactSensitiveText(combined, []).text;
    const excerpt = redacted.slice(0, 400);

    // Expected output is matched against trimmed stdout (exact match when specified).
    const outputMatched = expectedOutput === undefined ? true : stdout.trim() === expectedOutput.trim();

    results.push({
      cmd,
      exitCode,
      durationMs,
      stdoutSha256,
      stderrSha256,
      redactedExcerpt: excerpt,
      expectedExitCode,
      outputMatched,
    });

    // If a command fails (exit code or expected output mismatch), stop early
    if (exitCode !== expectedExitCode || !outputMatched) {
      break;
    }
  }

  return results;
}

/**
 * Capture baseline dirty files at lease claim time.
 */
export async function captureBaselineDirtyFiles(
  repoRoot: string,
  options?: { gitRunner?: GitRunner; targetPaths?: readonly string[] }
): Promise<string[]> {
  const result = await inspectChangedFiles(repoRoot, options);
  return [...result.all];
}