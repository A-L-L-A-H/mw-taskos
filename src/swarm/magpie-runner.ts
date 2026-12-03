/**
 * Autonomous Tool-Calling Magpie Runner integrated directly with `scope-gate` and `mesh-store`.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { announceMeshPresence } from "../mesh/index.js";
import {
  captureBaselineDirtyFiles,
  checkOwnerFileScope,
  inspectChangedFiles,
  type GitRunner,
} from "../runner/scope-gate.js";
import { callMagpieRouter, type MagpieRouterCaller } from "./magpie-jobs.js";

const execFileAsync = promisify(execFile);

export type MagpieAgentRole =
  | "scout"
  | "builder"
  | "trapper"
  | "reviewer"
  | "taskos-ops"
  | "git-shepherd"
  | "ci-ops"
  | "general";

export interface MagpieReviewLoopConfig {
  readonly max_rounds?: number;
  readonly reviewer_effort?: string;
  readonly focus?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: readonly ChatToolCall[];
  tool_call_id?: string;
}

export interface ChatToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments?: string };
}

export interface ChatCompletionPayload {
  readonly choices?: ReadonlyArray<{
    readonly message?: {
      readonly content?: string | null;
      readonly reasoning_content?: string;
      readonly tool_calls?: readonly ChatToolCall[];
    };
  }>;
  readonly usage?: { readonly prompt_tokens?: number; readonly completion_tokens?: number };
}

export interface RunMagpieAgentOptions {
  readonly cwd: string;
  readonly task: string;
  readonly role?: MagpieAgentRole;
  readonly name?: string;
  readonly owner_files?: readonly string[];
  readonly read_only?: boolean;
  readonly model?: string;
  readonly reasoning_effort?: string;
  readonly max_turns?: number;
  readonly allow_push?: boolean;
  readonly review_loop?: boolean | MagpieReviewLoopConfig;
  readonly depth?: number;
  readonly max_depth?: number;
  readonly max_subagents?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (line: string) => void;
  readonly baseUrl?: string;
  readonly meshDbPath?: string;
  readonly gitRunner?: GitRunner;
  readonly callRouter?: MagpieRouterCaller;
}

export interface RunMagpieAgentResult {
  readonly name: string;
  readonly role: MagpieAgentRole;
  readonly text: string;
  readonly turns: number;
  readonly subagents_spawned: number;
  readonly modified_files: readonly string[];
  readonly scope_violations: readonly string[];
  readonly tokens_in: number;
  readonly tokens_out: number;
  readonly model: string;
  readonly effort: string;
}

const SKIP_DIRS = new Set([".git", "node_modules", ".plan", "dist", "build", "coverage", ".next", ".turbo"]);

const DESTRUCTIVE_CMD_PATTERNS = [
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f[a-z]*d/i,
  /\bpkill\s+-f\b/i,
  /\brm\s+-rf\s+[/~]/i,
  /\bRemove-Item\b.*-Recurse.*-Force.*\b([A-Za-z]:\\|\/)\s*$/i,
];

const BROAD_STAGE_PATTERNS = [/\bgit\s+add\s+(-A|--all|\.)(\s|$)/i];
const PUSH_OR_PR_PATTERNS = [/\bgit\s+push\b/i, /\bgh\s+pr\s+(create|merge)\b/i];

const ROLE_PRESETS: Readonly<Record<MagpieAgentRole, { readOnly: boolean; effort: string; prompt: string }>> = {
  scout: {
    readOnly: true,
    effort: "low",
    prompt: "Role: SCOUT (read-only). Map relevant files, symbols, and invariants. Return a compact telegraphic map.",
  },
  builder: {
    readOnly: false,
    effort: "medium",
    prompt: "Role: BUILDER. Edit strictly inside owner_files, run verification tests, and return STATUS/FILES/PROOF/DELTA.",
  },
  trapper: {
    readOnly: false,
    effort: "high",
    prompt: "Role: TRAPPER. Write interface types and failing edge-case tests first and prove they fail before reporting [TRAP].",
  },
  reviewer: {
    readOnly: true,
    effort: "xhigh",
    prompt: "Role: HOSTILE PROSECUTOR REVIEWER (read-only). Zero nitpicking: block ONLY on concrete bugs, edge cases, races, security holes, data loss, or contract mismatches.",
  },
  "taskos-ops": {
    readOnly: false,
    effort: "medium",
    prompt: "Role: PLAN-TASKOS OPS. Manage .plan/ DAGs, specs, lint, reindex, claim, verify, complete cleanly.",
  },
  "git-shepherd": {
    readOnly: false,
    effort: "low",
    prompt: "Role: GIT SHEPHERD. Enforce git hygiene (`git commit --only`, never `git add -A`, never push unless authorized).",
  },
  "ci-ops": {
    readOnly: true,
    effort: "high",
    prompt: "Role: CI OPS (read-only). Run verification suites, isolate exact failures, and return telegraphic diagnostics.",
  },
  general: {
    readOnly: false,
    effort: "medium",
    prompt: "Role: AUTONOMOUS MAGPIE AGENT. Complete the scoped task accurately and report STATUS/FILES/PROOF/DELTA.",
  },
};

function normPosix(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

function isPathAllowedByOwners(relPosix: string, ownerFiles?: readonly string[]): boolean {
  if (!Array.isArray(ownerFiles) || ownerFiles.length === 0) return true;
  return ownerFiles.some((raw) => {
    const a = normPosix(raw).replace(/\/$/, "");
    return relPosix === a || relPosix.startsWith(`${a}/`);
  });
}

function resolveInsideCwd(cwd: string, relOrAbs: string): { root: string; full: string; rel: string; inside: boolean } {
  const root = path.resolve(cwd);
  const full = path.isAbsolute(relOrAbs) ? path.resolve(relOrAbs) : path.resolve(root, relOrAbs);
  const rel = path.relative(root, full);
  const inside = !rel.startsWith("..") && !path.isAbsolute(rel);
  return { root, full, rel: normPosix(rel), inside };
}

function assertReadInsideCwd(cwd: string, targetPath: string): { full: string; rel: string } {
  const info = resolveInsideCwd(cwd, targetPath);
  if (!info.inside) throw new Error(`SCOPE_VIOLATION: read outside cwd is blocked (${targetPath})`);

  const cwdReal = fsSync.realpathSync(cwd);
  const relParts = info.rel.split("/").filter(Boolean);
  let walk = info.root;
  for (const part of relParts) {
    walk = path.join(walk, part);
    try {
      if (fsSync.lstatSync(walk).isSymbolicLink()) {
        throw new Error(`SCOPE_VIOLATION: symlink read target is blocked (${targetPath})`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("SCOPE_VIOLATION")) throw err;
      break;
    }
  }

  try {
    const targetReal = fsSync.realpathSync(info.full);
    const relFromCwd = path.relative(cwdReal, targetReal);
    if (relFromCwd.startsWith("..") || path.isAbsolute(relFromCwd)) {
      throw new Error(`SCOPE_VIOLATION: canonical read path escapes cwd (${targetPath})`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("SCOPE_VIOLATION")) throw err;
  }
  return { full: info.full, rel: info.rel };
}

function assertWriteAllowed(cwd: string, targetPath: string, ownerFiles?: readonly string[]): { full: string; rel: string } {
  const info = resolveInsideCwd(cwd, targetPath);
  if (!info.inside) throw new Error(`SCOPE_VIOLATION: write outside cwd is blocked (${targetPath})`);

  // Canonicalize cwd and require target/parent to be real paths (no symlinks)
  const cwdReal = fsSync.realpathSync(cwd);
  const relParts = info.rel.split("/").filter(Boolean);
  let walk = info.root;
  for (const part of relParts) {
    walk = path.join(walk, part);
    try {
      if (fsSync.lstatSync(walk).isSymbolicLink()) {
        throw new Error(`SCOPE_VIOLATION: symlink target is blocked (${targetPath})`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("SCOPE_VIOLATION")) throw err;
      break;
    }
  }

  let targetReal: string;
  let parentReal: string;
  try {
    const targetStat = fsSync.lstatSync(info.full);
    if (targetStat.isSymbolicLink()) {
      throw new Error(`SCOPE_VIOLATION: symlink target is blocked (${targetPath})`);
    }
    targetReal = fsSync.realpathSync(info.full);
    parentReal = fsSync.realpathSync(path.dirname(info.full));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("SCOPE_VIOLATION")) throw err;
    // Path may not exist yet (write_file creating new file). Check nearest existing parent.
    let probe = path.dirname(info.full);
    while (!fsSync.existsSync(probe) && probe !== path.dirname(probe)) {
      probe = path.dirname(probe);
    }
    try {
      parentReal = fsSync.realpathSync(probe);
      targetReal = path.join(parentReal, path.relative(probe, info.full));
    } catch {
      throw new Error(`SCOPE_VIOLATION: cannot resolve path or parent (${targetPath})`);
    }
  }

  // Require canonical target real path to remain inside realpathSync(cwd)
  const relFromCwd = path.relative(cwdReal, targetReal);
  if (relFromCwd.startsWith("..") || path.isAbsolute(relFromCwd)) {
    throw new Error(`SCOPE_VIOLATION: canonical path escapes cwd (${targetPath})`);
  }

  // Check parent symlink: if parent real path is outside cwd, block
  const parentRel = path.relative(cwdReal, parentReal);
  if (parentRel.startsWith("..") || path.isAbsolute(parentRel)) {
    throw new Error(`SCOPE_VIOLATION: canonical parent escapes cwd (${targetPath})`);
  }

  // Use canonical real path relative to cwd for owner_files check
  const canonicalRel = normPosix(relFromCwd);
  if (/(^|\/)\.plan\/\.brain(\/|$)|\.leases\.local\.json$/i.test(canonicalRel)) {
    throw new Error(`SCOPE_VIOLATION: protected Plan-TaskOS runtime state (${canonicalRel})`);
  }
  if (!isPathAllowedByOwners(canonicalRel, ownerFiles)) {
    throw new Error(`SCOPE_VIOLATION: ${canonicalRel} is outside owner_files [${(ownerFiles ?? []).join(", ")}]`);
  }
  return { full: info.full, rel: canonicalRel };
}

function intersectOwnerFiles(parentOwners?: readonly string[], childOwners?: readonly string[]): readonly string[] | undefined {
  if (!parentOwners || parentOwners.length === 0) return childOwners;
  if (!childOwners || childOwners.length === 0) return parentOwners;
  const valid = childOwners.filter((c) => isPathAllowedByOwners(normPosix(c), parentOwners));
  return valid.length > 0 ? valid : parentOwners;
}

function truncateText(text: string, maxChars = 32_000): string {
  if (!text || text.length <= maxChars) return text || "";
  const head = Math.floor(maxChars * 0.45);
  const tail = maxChars - head;
  return `${text.slice(0, head)}\n\n...[TRUNCATED ${text.length - maxChars} chars]...\n\n${text.slice(-tail)}`;
}

/**
 * Keep full tool context below 320k chars and keep the latest 40 messages intact.
 */
export function pruneToolHistory(messages: ChatMessage[]): void {
  const CAP = 320_000;
  const measure = () => messages.reduce(
    (sum, m) => sum + (typeof m.content === "string" ? m.content.length : 0),
    0,
  );
  if (measure() <= CAP) return;

  const keepTailStart = Math.max(2, messages.length - 40);

  // Pass 1: compact older tool messages (before the latest 40) to "[pruned]".
  for (let i = 2; i < keepTailStart; i++) {
    const m = messages[i];
    if (m?.role === "tool" && typeof m.content === "string" && m.content.length > 2_000) {
      m.content = "[pruned]";
    }
  }

  // Pass 2: shrink older non-system messages (< keepTailStart) BEFORE touching the latest 40.
  const shrinkIndex = (idx: number, excess: number): number => {
    const m = messages[idx];
    if (!m || typeof m.content !== "string" || m.content.length <= 256) return 0;
    const reducible = m.content.length - 256;
    const cut = Math.min(excess, reducible);
    const targetLen = m.content.length - cut;
    const prefix = "[pruned] ";
    m.content = targetLen > prefix.length
      ? `${prefix}${m.content.slice(-(targetLen - prefix.length))}`
      : m.content.slice(-targetLen);
    return cut;
  };

  let excess = measure() - CAP;
  for (let i = 2; i < keepTailStart && excess > 0; i++) {
    excess -= shrinkIndex(i, excess);
  }

  // Drop older non-system messages (< keepTailStart) if shrinking wasn't enough
  // and dropping them can bring total down without losing "[pruned]" markers unnecessarily.
  let dynamicTailStart = keepTailStart;
  while (measure() > CAP && dynamicTailStart > 2) {
    let dropIndex = -1;
    for (let i = 2; i < dynamicTailStart; i++) {
      if (messages[i]?.role !== "system" && messages[i]?.content !== "[pruned]") {
        dropIndex = i;
        break;
      }
    }
    if (dropIndex < 0) break;
    messages.splice(dropIndex, 1);
    dynamicTailStart--;
  }

  // Pass 3: only if tail + system still exceed CAP, shrink tail (oldest first, newest last) then system.
  excess = measure() - CAP;
  if (excess > 0) {
    const order: number[] = [];
    for (let i = dynamicTailStart; i < messages.length - 1; i++) order.push(i);
    if (messages.length > dynamicTailStart) order.push(messages.length - 1);
    for (let i = 0; i < Math.min(2, messages.length); i++) order.push(i);

    for (const idx of order) {
      if (excess <= 0) break;
      excess -= shrinkIndex(idx, excess);
    }
  }

  // Final pass: if still over cap (e.g. hundreds of short messages), drop oldest non-system.
  while (measure() > CAP) {
    let dropIndex = -1;
    for (let i = 2; i < messages.length; i++) {
      if (messages[i]?.role !== "system") {
        dropIndex = i;
        break;
      }
    }
    if (dropIndex < 0) break;
    messages.splice(dropIndex, 1);
  }
}

function isEscapedAt(cmd: string, idx: number): boolean {
  let backslashes = 0;
  for (let k = idx - 1; k >= 0 && cmd[k] === "\\"; k--) backslashes++;
  return backslashes % 2 === 1;
}

export function hasUnquotedShellAndAnd(cmd: string): boolean {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < cmd.length - 1; i++) {
    const ch = cmd[i];
    const prev = i > 0 ? cmd[i - 1] : "";
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !isEscapedAt(cmd, i) && prev !== "`") {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === "&" && cmd[i + 1] === "&") return true;
  }
  return false;
}

/**
 * Tokenize shell command string into argv array, handling:
 * - single quotes: '...' (literal, no escaping inside)
 * - double quotes: "..." (allows backslash escaping of ", \, $, `)
 * - backslash escapes outside quotes
 * - command separators: ; & | && || (treated as separate tokens for detection)
 */
function tokenizeShellCommand(cmd: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let i = 0;

  while (i < cmd.length) {
    const ch = cmd[i];
    const next = i + 1 < cmd.length ? cmd[i + 1] : "";

    if (ch === "'" && !inDouble) {
      if (!inSingle && current.trim()) {
        tokens.push(current.trim());
        current = "";
      }
      inSingle = !inSingle;
      i++;
      continue;
    }
    if (ch === '"' && !inSingle) {
      if (!inDouble && current.trim()) {
        tokens.push(current.trim());
        current = "";
      }
      inDouble = !inDouble;
      i++;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      // Backslash escape: in double quotes, only escape ", \, $, `, newline
      // Outside quotes, escape everything
      if (inDouble) {
        if (['"', "\\", "$", "`"].includes(next)) {
          current += next;
          i += 2;
          continue;
        }
        // Not a special char in double quotes - keep backslash
        current += ch;
        i++;
        continue;
      }
      // Outside quotes - escape next char
      if (next) {
        current += next;
        i += 2;
        continue;
      }
      current += ch;
      i++;
      continue;
    }
    // Command separators (outside quotes only)
    if (!inSingle && !inDouble) {
      if ((ch === ";" || ch === "&" || ch === "|") && next === ch) {
        // && || ;& etc - but we only care about && for push detection
        if (current.trim()) {
          tokens.push(current.trim());
          current = "";
        }
        tokens.push(ch + next); // e.g., "&&"
        i += 2;
        continue;
      }
      if (ch === ";" || ch === "&" || ch === "|") {
        if (current.trim()) {
          tokens.push(current.trim());
          current = "";
        }
        tokens.push(ch);
        i++;
        continue;
      }
    }
    if (/\s/.test(ch) && !inSingle && !inDouble) {
      if (current.trim()) {
        tokens.push(current.trim());
        current = "";
      }
      i++;
      continue;
    }
    current += ch;
    i++;
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function splitCommandSegments(tokens: string[]): string[][] {
  const segments: string[][] = [];
  let current: string[] = [];
  for (const tok of tokens) {
    if (["&&", "||", ";", "&", "|"].includes(tok)) {
      if (current.length > 0) segments.push(current);
      current = [];
    } else {
      current.push(tok);
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

const WRAPPER_BINS = new Set(["command", "env", "exec", "nohup", "nice", "timeout", "stdbuf", "sudo", "time"]);
const WRAPPER_VALUE_FLAGS = new Set(["-u", "--unset", "-C", "--chdir", "-n", "-i", "-o", "-e", "-s", "-k"]);

function unwrapSegmentCommand(seg: string[]): { cmdIndex: number; baseCmd: string } | null {
  let idx = 0;
  while (idx < seg.length) {
    const tok = seg[idx];
    if (tok.includes("=") && !tok.startsWith("-")) {
      idx++;
      continue;
    }
    const base = path.posix.basename(tok.replace(/\\/g, "/")).replace(/\.exe$/i, "").toLowerCase();
    if (WRAPPER_BINS.has(base)) {
      idx++;
      while (idx < seg.length) {
        const arg = seg[idx];
        if (arg === "--") {
          idx++;
          break;
        }
        if (WRAPPER_VALUE_FLAGS.has(arg)) {
          idx += 2;
          continue;
        }
        if (base === "timeout" && /^\d+(?:\.\d+)?[smhd]?$/.test(arg)) {
          idx++;
          continue;
        }
        if (arg.startsWith("-") || (arg.includes("=") && !arg.startsWith("-"))) {
          idx++;
          continue;
        }
        break;
      }
      continue;
    }
    return { cmdIndex: idx, baseCmd: base };
  }
  return null;
}

/**
 * Check if a tokenized command contains a push/PR operation
 * by examining the argv tokens across all chained command segments.
 */
function containsPushOperation(tokens: string[]): boolean {
  for (const seg of splitCommandSegments(tokens)) {
    const unwrapped = unwrapSegmentCommand(seg);
    if (!unwrapped) continue;
    const { cmdIndex, baseCmd } = unwrapped;
    if (baseCmd === "git") {
      for (let i = cmdIndex + 1; i < seg.length; i++) {
        if (seg[i] === "push") return true;
      }
    }
    if (baseCmd === "gh") {
      for (let i = cmdIndex + 1; i < seg.length; i++) {
        if (seg[i] === "pr" && i + 1 < seg.length && (seg[i + 1] === "create" || seg[i + 1] === "merge")) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Check if a tokenized command contains broad git staging (git add -A / git add .)
 */
function containsBroadStageOperation(tokens: string[]): boolean {
  for (const seg of splitCommandSegments(tokens)) {
    const unwrapped = unwrapSegmentCommand(seg);
    if (!unwrapped || unwrapped.baseCmd !== "git") continue;
    const { cmdIndex } = unwrapped;

    for (let i = cmdIndex + 1; i < seg.length; i++) {
      if (seg[i] === "add") {
        for (let j = i + 1; j < seg.length; j++) {
          if (seg[j] === "-A" || seg[j] === "--all" || seg[j] === ".") return true;
          if (seg[j].startsWith("-")) continue;
          break;
        }
      }
    }
  }
  return false;
}

async function listDirRecursive(baseDir: string, relDir = "", maxDepth = 2, depth = 0, out: string[] = []): Promise<string[]> {
  if (out.length >= 200) return out;
  const full = relDir ? path.join(baseDir, relDir) : baseDir;
  let entries;
  try {
    entries = await fs.readdir(full, { withFileTypes: true });
  } catch (err) {
    out.push(`[error reading ${relDir || "."}: ${(err as Error).message}]`);
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (out.length >= 200) break;
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory() && SKIP_DIRS.has(ent.name)) continue;
    const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
    out.push(ent.isDirectory() ? `${rel}/` : rel);
    if (ent.isDirectory() && depth + 1 < maxDepth) {
      await listDirRecursive(baseDir, rel, maxDepth, depth + 1, out);
    }
  }
  return out;
}

async function searchTextInCwd(cwd: string, pattern: string, subPath = ".", maxMatches = 50): Promise<string> {
  const { full } = assertReadInsideCwd(cwd, subPath || ".");
  const cap = Math.min(Math.max(Number(maxMatches) || 50, 1), 150);

  try {
    const { stdout } = await execFileAsync(
      "rg",
      ["--line-number", "--no-heading", "--color=never", "--max-count", "10", "--glob", "!node_modules/**", "--glob", "!.git/**", "--glob", "!.plan/.brain/**", pattern, full],
      { cwd, maxBuffer: 2 * 1024 * 1024, timeout: 20_000, windowsHide: true },
    );
    const lines = stdout.split(/\r?\n/).filter(Boolean).slice(0, cap);
    return lines.length > 0 ? lines.join("\n") : "(no matches)";
  } catch (err) {
    if ((err as { code?: number }).code === 1) return "(no matches)";
    const re = new RegExp(pattern, "i");
    const files = await listDirRecursive(full, "", 4);
    const hits: string[] = [];
    for (const f of files) {
      if (f.endsWith("/") || hits.length >= cap) continue;
      try {
        const fp = path.join(full, f);
        const stat = await fs.stat(fp);
        if (stat.size > 512 * 1024) continue;
        const lines = (await fs.readFile(fp, "utf8")).split(/\r?\n/);
        for (let i = 0; i < lines.length && hits.length < cap; i++) {
          if (re.test(lines[i] ?? "")) hits.push(`${f}:${i + 1}: ${(lines[i] ?? "").trim().slice(0, 200)}`);
        }
      } catch {
        // skip unreadable
      }
    }
    return hits.length > 0 ? hits.join("\n") : "(no matches)";
  }
}

const SAFE_GIT_SUBCOMMANDS = new Set([
  "status", "diff", "log", "show", "branch", "rev-parse", "ls-files", "check-ignore",
  "add", "commit", "checkout", "switch", "restore", "reset", "stash", "fetch",
  "pull", "merge", "rebase", "cherry-pick", "tag", "worktree", "remote", "rev-list",
  "grep", "describe", "shortlog", "blame", "config", "init",
]);

const NESTED_SHELL_BINS = new Set([
  "sh", "bash", "zsh", "dash", "ash", "ksh", "cmd", "powershell", "pwsh",
]);

const GIT_VALUE_FLAGS = new Set([
  "-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env",
]);

function containsShellBypassOrAlias(cmd: string, tokens: string[], allowPush: boolean): string | null {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const next = i + 1 < cmd.length ? cmd[i + 1] : "";
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !isEscapedAt(cmd, i)) {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle) {
      if (ch === "`" && process.platform !== "win32") {
        return "BLOCKED: shell backtick command substitution is forbidden.";
      }
      if (ch === "$" && next === "(") {
        return "BLOCKED: shell subshell `$()` expansion is forbidden.";
      }
    }
  }

  for (const seg of splitCommandSegments(tokens)) {
    const unwrapped = unwrapSegmentCommand(seg);
    if (!unwrapped) continue;
    const { cmdIndex, baseCmd } = unwrapped;
    const rawCmdTok = seg[cmdIndex] ?? "";
    if (rawCmdTok.includes("$") || rawCmdTok.includes("%")) {
      return "BLOCKED: variable expansion in command position is forbidden.";
    }
    if (baseCmd === "eval") {
      return "BLOCKED: shell `eval` is forbidden.";
    }
    if (NESTED_SHELL_BINS.has(baseCmd)) {
      return `BLOCKED: nested shell invocation (${baseCmd}) is forbidden.`;
    }
    if (baseCmd === "git" || baseCmd === "gh") {
      let gitSubcmd: string | null = null;
      let skipNext = false;
      const subArgs: string[] = [];
      for (let i = cmdIndex + 1; i < seg.length; i++) {
        const arg = seg[i];
        if (/\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/.test(arg) && !/^\$LASTEXITCODE$/i.test(arg)) {
          return "BLOCKED: shell variable expansion inside git/gh command is forbidden.";
        }
        if (baseCmd === "git") {
          if (/^alias(\.|=|$)/i.test(arg)) {
            return "BLOCKED: git alias definitions/overrides are forbidden.";
          }
          if (!gitSubcmd) {
            if (skipNext) {
              skipNext = false;
              continue;
            }
            if (GIT_VALUE_FLAGS.has(arg)) {
              skipNext = true;
              continue;
            }
            if (arg.startsWith("-")) continue;
            gitSubcmd = arg;
          } else {
            subArgs.push(arg);
          }
        }
      }
      if (baseCmd === "git" && gitSubcmd === "reset" && subArgs.some((a) => a === "--hard")) {
        return "BLOCKED: destructive `git reset --hard` is forbidden.";
      }
      if (baseCmd === "git" && gitSubcmd === "clean" && subArgs.some((a) => /^-[a-zA-Z]*f/.test(a) || a === "--force")) {
        return "BLOCKED: destructive `git clean -f` is forbidden.";
      }
      if (baseCmd === "git" && !allowPush && gitSubcmd && gitSubcmd !== "push" && !SAFE_GIT_SUBCOMMANDS.has(gitSubcmd)) {
        return `BLOCKED: git subcommand '${gitSubcmd}' is not allowlisted when allow_push=false.`;
      }
    }
  }
  return null;
}

function findOutsideRedirectionTarget(cwd: string, cmd: string, ownerFiles?: readonly string[]): string | null {
  // Scan unquoted output redirections: >, >>, 1>, 1>>
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !isEscapedAt(cmd, i)) {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble || ch !== ">") continue;

    // Ignore >&1, >&2, 2>&1
    if (cmd[i + 1] === "&") {
      i++;
      continue;
    }
    let j = cmd[i + 1] === ">" ? i + 2 : i + 1;
    while (j < cmd.length && /\s/.test(cmd[j])) j++;
    if (j >= cmd.length) continue;

    let target = "";
    const quote = cmd[j];
    if (quote === '"' || quote === "'") {
      j++;
      while (j < cmd.length && cmd[j] !== quote) target += cmd[j++];
    } else {
      while (j < cmd.length && !/[\s;&|]/.test(cmd[j])) target += cmd[j++];
    }
    if (!target || target === "/dev/null" || target.toLowerCase() === "$null" || target.startsWith("&")) {
      continue;
    }
    if (target.startsWith("~") || target.includes("$") || target.includes("%")) return target;
    try {
      assertWriteAllowed(cwd, target, ownerFiles);
    } catch {
      return target;
    }
  }
  return null;
}

export async function runScopedShellCommand(
  cwd: string,
  command: string,
  allowPush: boolean,
  signal?: AbortSignal,
  ownerFiles?: readonly string[],
): Promise<string> {
  // Tokenize the command for proper argument parsing
  const tokens = tokenizeShellCommand(command);

  // Check destructive patterns (still regex-based on raw command for safety)
  for (const re of DESTRUCTIVE_CMD_PATTERNS) {
    if (re.test(command)) return `BLOCKED: destructive command matches safety filter (${re})`;
  }

  // Check shell expansion, eval, nested shells, and git alias bypasses
  const bypassReason = containsShellBypassOrAlias(command, tokens, allowPush);
  if (bypassReason) return bypassReason;

  // Check broad staging using tokenized command
  if (containsBroadStageOperation(tokens)) {
    return "BLOCKED: broad git staging (`git add -A` / `git add .`) is forbidden. Use `git commit --only <owned_paths>`.";
  }

  // Check push/PR operations using tokenized command
  if (!allowPush && containsPushOperation(tokens)) {
    return "BLOCKED: git push / PR creation requires allow_push=true. Commit locally only if asked.";
  }

  // Check unquoted shell redirections targeting outside cwd / owner_files
  const badRedirect = findOutsideRedirectionTarget(cwd, command, ownerFiles);
  if (badRedirect) {
    return `BLOCKED: shell redirection target escapes cwd/owner_files (${badRedirect}).`;
  }

  const isWin = process.platform === "win32";
  if (isWin && hasUnquotedShellAndAnd(command)) {
    return "POWERSHELL_SYNTAX_GUARD: Use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; ` instead of `&&` on Windows PowerShell.";
  }

  const bin = isWin ? "powershell.exe" : "sh";
  const args = isWin ? ["-NoProfile", "-Command", command] : ["-lc", command];
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      cwd,
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      signal,
      windowsHide: true,
    });
    const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
    return `EXIT 0\n${truncateText(combined || "(no output)", 10_000)}`;
  } catch (err) {
    if (signal?.aborted) throw err;
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    const combined = [e.stdout, e.stderr, e.message].filter(Boolean).join("\n").trim();
    return `EXIT ${e.code ?? 1}\n${truncateText(combined, 10_000)}`;
  }
}

function buildAgentTools(readOnly: boolean, canSpawnSubagent: boolean): unknown[] {
  const tools: unknown[] = [
    {
      type: "function",
      function: {
        name: "read_file",
        description: "Read a text file inside cwd with 1-based line numbers (up to 600 lines / 32KB per call).",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            start_line: { type: "number" },
            end_line: { type: "number" },
          },
          required: ["path"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "list_dir",
        description: "List directory entries inside cwd (max 200 entries).",
        parameters: {
          type: "object",
          properties: { path: { type: "string" }, max_depth: { type: "number" } },
          required: [],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "search_text",
        description: "Search regex/literal patterns across files inside cwd.",
        parameters: {
          type: "object",
          properties: { pattern: { type: "string" }, path: { type: "string" }, max_matches: { type: "number" } },
          required: ["pattern"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "run_command",
        description: "Run a scoped command in cwd (use PowerShell `; if ($LASTEXITCODE -ne 0)` on Windows).",
        parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
      },
    },
  ];

  if (!readOnly) {
    tools.push(
      {
        type: "function",
        function: {
          name: "write_file",
          description: "Create or overwrite a file strictly within owner_files/cwd.",
          parameters: {
            type: "object",
            properties: { path: { type: "string" }, content: { type: "string" } },
            required: ["path", "content"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "edit_file",
          description: "Replace an exact target string in a file strictly within owner_files/cwd.",
          parameters: {
            type: "object",
            properties: { path: { type: "string" }, target: { type: "string" }, replacement: { type: "string" } },
            required: ["path", "target", "replacement"],
          },
        },
      },
    );
  }

  if (canSpawnSubagent) {
    tools.push({
      type: "function",
      function: {
        name: "spawn_subagent",
        description: "Delegate a focused sub-task to a nested Magpie subagent.",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string" },
            role: { type: "string", enum: Object.keys(ROLE_PRESETS) },
            task: { type: "string" },
            owner_files: { type: "array", items: { type: "string" } },
            read_only: { type: "boolean" },
            reasoning_effort: { type: "string" },
            max_turns: { type: "number" },
          },
          required: ["name", "task"],
        },
      },
    });
  }

  // #1: read_only agents must not see or be able to call run_command
  if (readOnly) {
    return tools.filter((t) => {
      const tool = t as { function?: { name?: string } };
      return tool.function?.name !== "run_command";
    });
  }
  return tools;
}

function normalizeReviewLoop(cfg?: boolean | MagpieReviewLoopConfig): Required<MagpieReviewLoopConfig> | null {
  if (!cfg) return null;
  if (cfg === true) return { max_rounds: 2, reviewer_effort: "xhigh", focus: "" };
  return {
    max_rounds: Math.min(Math.max(Number(cfg.max_rounds) || 2, 1), 3),
    reviewer_effort: cfg.reviewer_effort || "xhigh",
    focus: cfg.focus || "",
  };
}

async function safeCaptureBaseline(cwd: string, gitRunner?: GitRunner): Promise<string[]> {
  try {
    return await captureBaselineDirtyFiles(cwd, gitRunner ? { gitRunner } : undefined);
  } catch {
    return [];
  }
}

async function safeInspectChanged(cwd: string, gitRunner?: GitRunner): Promise<string[]> {
  try {
    return [...(await inspectChangedFiles(cwd, gitRunner ? { gitRunner } : undefined)).all];
  } catch {
    return [];
  }
}

export async function runMagpieAgent(options: RunMagpieAgentOptions): Promise<RunMagpieAgentResult> {
  const workdir = path.resolve(options.cwd);
  const role: MagpieAgentRole = options.role ?? "general";
  const name = options.name?.trim() || "magpie-agent";
  const preset = ROLE_PRESETS[role] ?? ROLE_PRESETS.general;
  const isReadOnly = typeof options.read_only === "boolean" ? options.read_only : preset.readOnly;
  const effort = options.reasoning_effort || preset.effort;
  const usedModel = options.model?.trim() || "group/never-stuck";
  const turnCap = Math.min(Math.max(Number(options.max_turns) || 14, 2), 30);
  const depth = options.depth ?? 0;
  const maxDepth = options.max_depth ?? 2;
  const maxSubagents = options.max_subagents ?? 6;
  const canSpawn = depth < maxDepth;
  const allowPush = Boolean(options.allow_push);
  const callRouter = options.callRouter ?? callMagpieRouter;
  const reviewCfg = !isReadOnly ? normalizeReviewLoop(options.review_loop) : null;
  const log = (msg: string): void => options.onProgress?.(`[${name}] ${msg}`);

  const baselineDirtyFiles = await safeCaptureBaseline(workdir, options.gitRunner);
  try {
    await announceMeshPresence(
      {
        sessionId: `magpie:${name}`,
        agent: name,
        runtime: "magpie-llm",
        repoRoot: workdir,
        status: "working",
        activeFiles: options.owner_files ? [...options.owner_files] : [],
      },
      options.meshDbPath,
    );
  } catch {
    // Non-fatal mesh announcement error.
  }

  const ownerNote =
    options.owner_files && options.owner_files.length > 0
      ? `STRICT WRITE SCOPE (owner_files): ${options.owner_files.join(", ")}. Never edit files outside these paths.`
      : isReadOnly
      ? "READ-ONLY MODE: you cannot modify files."
      : "Keep all file edits strictly minimal inside cwd.";

  const systemPrompt = [
    preset.prompt,
    `Workspace cwd: ${workdir}`,
    ownerNote,
    `Push policy: ${allowPush ? "git push allowed ONLY after verification passes" : "git push is FORBIDDEN"}.`,
    "When done, emit ONLY compact telegraphic output: STATUS / FILES / PROOF / DELTA.",
  ].join("\n");

  const tools = buildAgentTools(isReadOnly, canSpawn);
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: options.task },
  ];

  let totalIn = 0;
  let totalOut = 0;
  let turnsUsed = 0;
  let subagentsSpawned = 0;
  let commandsRun = 0;
  const modifiedFiles = new Set<string>();
  const runtimeScopeViolations: string[] = [];

  async function runSegment(segmentBudget: number, label: string): Promise<string> {
    let segmentText = "";
    for (let step = 1; step <= segmentBudget; step++) {
      if (options.signal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }

      turnsUsed++;
      pruneToolHistory(messages);

      const data = await callRouter<ChatCompletionPayload>("/chat/completions", {
        method: "POST",
        baseUrl: options.baseUrl,
        signal: options.signal,
        body: JSON.stringify({ model: usedModel, messages, tools, tool_choice: "auto", reasoning_effort: effort }),
      });

      totalIn += Number(data.usage?.prompt_tokens ?? 0);
      totalOut += Number(data.usage?.completion_tokens ?? 0);
      const msg = data.choices?.[0]?.message;
      const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

      if (toolCalls.length === 0) {
        segmentText =
          typeof msg?.content === "string" && msg.content.trim().length > 0
            ? msg.content.trim()
            : msg?.reasoning_content || "(empty response)";
        messages.push({ role: "assistant", content: segmentText });
        break;
      }

      messages.push({ role: "assistant", content: msg?.content ?? "", tool_calls: toolCalls });
      log(`${label} turn ${step}: ${toolCalls.map((t) => t.function.name).join(",")}`);

      const outputs: ChatMessage[] = await Promise.all(
        toolCalls.map(async (tc): Promise<ChatMessage> => {
          const fnName = tc.function.name;
          let args: Record<string, unknown> = {};
          try {
            args = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
          } catch (err) {
            return { role: "tool", tool_call_id: tc.id, content: `JSON_PARSE_ERROR: ${(err as Error).message}` };
          }

          try {
            let content = "";
            if (fnName === "read_file") {
              const info = assertReadInsideCwd(workdir, String(args.path ?? ""));
              const raw = await fs.readFile(info.full, "utf8");
              const lines = raw.split(/\r?\n/);
              const start = Math.max(Number(args.start_line) || 1, 1);
              const end = Math.min(Number(args.end_line) || start + 599, start + 599, lines.length);
              const numbered = lines.slice(start - 1, end).map((l, idx) => `${start + idx}: ${l}`).join("\n");
              content = `FILE ${info.rel} (lines ${start}-${end} of ${lines.length}):\n${truncateText(numbered, 32_000)}`;
            } else if (fnName === "list_dir") {
              const info = assertReadInsideCwd(workdir, String(args.path ?? "."));
              const maxD = Math.min(Math.max(Number(args.max_depth) || 2, 1), 4);
              content = (await listDirRecursive(info.full, "", maxD)).join("\n") || "(empty)";
            } else if (fnName === "search_text") {
              content = await searchTextInCwd(workdir, String(args.pattern ?? ""), String(args.path ?? "."), Number(args.max_matches) || 50);
            } else if (fnName === "write_file") {
              if (isReadOnly) throw new Error("write_file disabled in read_only mode");
              const info = assertWriteAllowed(workdir, String(args.path ?? ""), options.owner_files);
              await fs.mkdir(path.dirname(info.full), { recursive: true });
              const body = String(args.content ?? "");
              await fs.writeFile(info.full, body, "utf8");
              modifiedFiles.add(info.rel);
              content = `WROTE ${info.rel} (${Buffer.byteLength(body, "utf8")}B)`;
            } else if (fnName === "edit_file") {
              if (isReadOnly) throw new Error("edit_file disabled in read_only mode");
              const info = assertWriteAllowed(workdir, String(args.path ?? ""), options.owner_files);
              const existing = await fs.readFile(info.full, "utf8");
              const target = String(args.target ?? "");
              const replacement = String(args.replacement ?? "");
              if (!target || !existing.includes(target)) throw new Error(`TARGET_NOT_FOUND in ${info.rel}`);
              const occurrences = existing.split(target).length - 1;
              await fs.writeFile(info.full, existing.split(target).join(replacement), "utf8");
              modifiedFiles.add(info.rel);
              content = `EDITED ${info.rel} (${occurrences} replacement(s))`;
            } else if (fnName === "run_command") {
              if (isReadOnly) throw new Error("SCOPE_VIOLATION: run_command is disabled in read_only mode");
              commandsRun++;
              content = await runScopedShellCommand(workdir, String(args.command ?? ""), allowPush, options.signal, options.owner_files);
            } else if (fnName === "spawn_subagent") {
              if (!canSpawn) throw new Error("subagent depth limit reached");
              if (subagentsSpawned >= maxSubagents) throw new Error(`subagent cap reached (${maxSubagents})`);
              subagentsSpawned++;
              commandsRun++;
              const subRes = await runMagpieAgent({
                cwd: workdir,
                task: String(args.task ?? ""),
                role: (args.role as MagpieAgentRole) ?? "general",
                name: String(args.name ?? `sub-${subagentsSpawned}`),
                owner_files: intersectOwnerFiles(options.owner_files, args.owner_files as string[] | undefined),
                read_only: isReadOnly ? true : (args.read_only as boolean | undefined),
                model: usedModel,
                reasoning_effort: (args.reasoning_effort as string | undefined) ?? effort,
                max_turns: Number(args.max_turns) || 10,
                allow_push: false,
                depth: depth + 1,
                max_depth: maxDepth,
                signal: options.signal,
                onProgress: options.onProgress,
                baseUrl: options.baseUrl,
                meshDbPath: options.meshDbPath,
                gitRunner: options.gitRunner,
                callRouter,
              });
              totalIn += subRes.tokens_in;
              totalOut += subRes.tokens_out;
              for (const mf of subRes.modified_files) modifiedFiles.add(mf);
              content = subRes.text;
            } else {
              content = `UNKNOWN_TOOL: ${fnName}`;
            }
            return { role: "tool", tool_call_id: tc.id, content };
          } catch (err) {
            if (options.signal?.aborted) throw err;
            const msg = (err as Error).message;
            if (msg.includes("SCOPE_VIOLATION")) runtimeScopeViolations.push(msg);
            return { role: "tool", tool_call_id: tc.id, content: `TOOL_ERROR (${fnName}): ${msg}` };
          }
        }),
      );

      messages.push(...outputs);
    }
    return segmentText || `STATUS: [BLOCKED]\nFILES: ${[...modifiedFiles].join(", ") || "none"}\nPROOF: turn budget (${segmentBudget}) reached\nDELTA: Agent reached turn budget.`;
  }

  let finalText = await runSegment(turnCap, "exec");
  let reviewSummary = "";

  if (reviewCfg && !/\[BLOCKED\]/.test(finalText)) {
    const filesToAudit = modifiedFiles.size > 0 ? [...modifiedFiles] : [...(options.owner_files ?? [])];
    if (filesToAudit.length > 0) {
      for (let round = 1; round <= reviewCfg.max_rounds; round++) {
        log(`review round ${round}/${reviewCfg.max_rounds}`);
        const rev = await runMagpieAgent({
          cwd: workdir,
          task: `Hostile Prosecutor audit (Round ${round}/${reviewCfg.max_rounds}) for '${name}'. Files: ${filesToAudit.join(", ")}. ${reviewCfg.focus}\n\nClaim:\n${finalText}`,
          role: "reviewer",
          name: `${name}-reviewer-r${round}`,
          read_only: true,
          model: usedModel,
          reasoning_effort: reviewCfg.reviewer_effort,
          max_turns: 8,
          depth: maxDepth,
          max_depth: maxDepth,
          signal: options.signal,
          onProgress: options.onProgress,
          baseUrl: options.baseUrl,
          meshDbPath: options.meshDbPath,
          gitRunner: options.gitRunner,
          callRouter,
        });
        totalIn += rev.tokens_in;
        totalOut += rev.tokens_out;
        subagentsSpawned++;
        const rejected = /\[REJECT\]/i.test(rev.text) && !/STATUS:\s*\[UNBROKEN\]/i.test(rev.text);
        if (!rejected) {
          reviewSummary = `\nREVIEW_LOOP: [UNBROKEN] (round ${round}/${reviewCfg.max_rounds})\n${rev.text}`;
          break;
        }
        if (round < reviewCfg.max_rounds) {
          messages.push({ role: "user", content: `HOSTILE REVIEW REJECTED:\n${rev.text}\nFix blockers strictly inside owner_files.` });
          finalText = await runSegment(Math.min(8, turnCap), `fix-r${round}`);
        } else {
          reviewSummary = `\nREVIEW_LOOP: [BLOCKED after ${round} review rounds]\n${rev.text}`;
        }
      }
    }
  }

  let scopeViolations: string[] = [...runtimeScopeViolations];
  if (modifiedFiles.size > 0 || commandsRun > 0) {
    const currentChanged = await safeInspectChanged(workdir, options.gitRunner);
    const scopeRes = checkOwnerFileScope(
      currentChanged,
      isReadOnly ? [] : [...(options.owner_files ?? [])],
      [],
      baselineDirtyFiles,
    );
    if (isReadOnly) {
      const baselineSet = new Set(baselineDirtyFiles);
      scopeViolations.push(...currentChanged.filter((f) => !baselineSet.has(f)).map((f) => `${f} (modified in read_only mode)`));
    } else if (options.owner_files && options.owner_files.length > 0) {
      scopeViolations.push(...scopeRes.outOfScopeFiles.map((f) => `${f} (outside owner_files)`));
    }
  }

  try {
    await announceMeshPresence(
      {
        sessionId: `magpie:${name}`,
        agent: name,
        runtime: "magpie-llm",
        repoRoot: workdir,
        status: "idle",
        activeFiles: [...modifiedFiles],
      },
      options.meshDbPath,
    );
  } catch {
    // Non-fatal mesh announcement error.
  }

  const scopeNote =
    scopeViolations.length > 0
      ? `\nSCOPE_AUDIT: [SCOPE_VIOLATION] ${scopeViolations.slice(0, 20).join("; ")}`
      : "\nSCOPE_AUDIT: PASS";

  return {
    name,
    role,
    text: `${finalText}${reviewSummary}${scopeNote}`,
    turns: turnsUsed,
    subagents_spawned: subagentsSpawned,
    modified_files: [...modifiedFiles],
    scope_violations: scopeViolations,
    tokens_in: totalIn,
    tokens_out: totalOut,
    model: usedModel,
    effort,
  };
}
