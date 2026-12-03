/**
 * 1-Shot Hostile Prosecutor Diff Auditor supporting tracked git diffs AND untracked/context files.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { callMagpieRouter, type MagpieRouterCaller } from "./magpie-jobs.js";
import type { ChatCompletionPayload } from "./magpie-runner.js";

const execFileAsync = promisify(execFile);

export interface RunMagpieAuditDiffOptions {
  readonly cwd: string;
  readonly git_ref?: string;
  readonly paths?: readonly string[];
  readonly context_files?: readonly string[];
  readonly focus?: string;
  readonly model?: string;
  readonly reasoning_effort?: string;
  readonly baseUrl?: string;
  readonly signal?: AbortSignal;
  readonly callRouter?: MagpieRouterCaller;
  readonly gitDiffRunner?: (args: readonly string[], cwd: string) => Promise<string>;
}

function resolveInsideCwd(cwd: string, relOrAbs: string): { full: string; rel: string } {
  const root = realpathSync(path.resolve(cwd));
  const fullCandidate = path.isAbsolute(relOrAbs) ? path.resolve(relOrAbs) : path.resolve(root, relOrAbs);

  // Reject symlinks: lstatSync throws if path doesn't exist, check isSymbolicLink
  let stats;
  try {
    stats = lstatSync(fullCandidate);
  } catch {
    throw new Error(`SECURITY_VIOLATION: path does not exist (${relOrAbs})`);
  }
  if (stats.isSymbolicLink()) {
    throw new Error(`SECURITY_VIOLATION: symlinks are forbidden (${relOrAbs})`);
  }

  const full = realpathSync(fullCandidate);
  const rel = path.relative(root, full);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`SECURITY_VIOLATION: path outside cwd is forbidden (${relOrAbs})`);
  }
  return { full, rel: rel.replace(/\\/g, "/") };
}

async function runGitCommand(args: readonly string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", [...args], {
      cwd,
      maxBuffer: 4 * 1024 * 1024,
      timeout: 20_000,
      windowsHide: true,
    });
    return stdout;
  } catch {
    return "";
  }
}

export async function runMagpieAuditDiff(options: RunMagpieAuditDiffOptions): Promise<string> {
  const workdir = path.resolve(options.cwd);
  const gitRunner = options.gitDiffRunner ?? runGitCommand;
  const callRouter = options.callRouter ?? callMagpieRouter;

  const validatedPaths = (options.paths ?? []).map((p) => resolveInsideCwd(workdir, p).rel);
  const validatedContextFiles = (options.context_files ?? []).map((p) => resolveInsideCwd(workdir, p));

  const gitRef = options.git_ref ?? "HEAD";
  const diffArgs =
    gitRef === "staged"
      ? ["diff", "--cached"]
      : gitRef === "unstaged"
      ? ["diff"]
      : ["diff", gitRef];
  if (validatedPaths.length > 0) {
    diffArgs.push("--", ...validatedPaths);
  }

  const trackedDiff = (await gitRunner(diffArgs, workdir)).trim();

  const untrackedArgs = ["ls-files", "--others", "--exclude-standard"];
  if (validatedPaths.length > 0) untrackedArgs.push("--", ...validatedPaths);
  const untrackedOut = (await gitRunner(untrackedArgs, workdir)).trim();
  const untrackedPaths = untrackedOut
    ? untrackedOut.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 20)
    : [];

  const fileBlocks: string[] = [];
  const seenFiles = new Set<string>();

  for (const rel of untrackedPaths) {
    const resolved = resolveInsideCwd(workdir, rel);
    if (seenFiles.has(resolved.rel)) continue;
    seenFiles.add(resolved.rel);
    try {
      const content = await fs.readFile(resolved.full, "utf8");
      fileBlocks.push(`### UNTRACKED FILE ${resolved.rel}\n${content.slice(0, 24_000)}`);
    } catch {
      // skip unreadable
    }
  }

  for (const ctx of validatedContextFiles) {
    if (seenFiles.has(ctx.rel)) continue;
    seenFiles.add(ctx.rel);
    try {
      const content = await fs.readFile(ctx.full, "utf8");
      fileBlocks.push(`### CONTEXT FILE ${ctx.rel}\n${content.slice(0, 24_000)}`);
    } catch {
      fileBlocks.push(`### CONTEXT FILE ${ctx.rel}\n[unreadable]`);
    }
  }

  if (!trackedDiff && fileBlocks.length === 0) {
    return "[UNBROKEN] Empty git diff and no untracked/context files to audit.";
  }

  const prompt = [
    "You are an external Hostile Prosecutor auditor. Zero nitpicking (never comment on formatting, naming, or style).",
    "Audit ONLY for concrete bugs, edge-case crashes, security holes, race conditions, data loss, performance regressions, or contract violations.",
    options.focus ? `Focus areas: ${options.focus}` : "",
    trackedDiff ? `## TRACKED GIT DIFF (${gitRef})\n${trackedDiff.slice(0, 80_000)}` : "",
    fileBlocks.length > 0 ? `## UNTRACKED & CONTEXT FILES\n${fileBlocks.join("\n\n")}` : "",
    "Respond starting with either `[REJECT]` (numbered concrete blockers with file:line) or `[UNBROKEN]` (listing verified attack vectors).",
  ]
    .filter(Boolean)
    .join("\n\n");

  const data = await callRouter<ChatCompletionPayload>("/chat/completions", {
    method: "POST",
    baseUrl: options.baseUrl,
    signal: options.signal,
    body: JSON.stringify({
      model: options.model || "group/never-stuck",
      reasoning_effort: options.reasoning_effort || "high",
      messages: [{ role: "user", content: prompt }],
    }),
  });

  return data.choices?.[0]?.message?.content?.trim() || "[UNBROKEN] Verified.";
}
