/**
 * Autonomous Tool-Calling Magpie Runner integrated directly with `scope-gate` and `mesh-store`.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { announceMeshPresence } from "../mesh/index.js";
import type { BrainStorageDriver } from "../brain/storage.js";
import { recordAgentHeartbeat } from "../cli-ops.js";
import { sha256Hex } from "../core/redaction.js";
import {
  captureBaselineDirtyFiles,
  checkOwnerFileScope,
  inspectChangedFiles,
  type GitRunner,
} from "../runner/scope-gate.js";
import { callMagpieRouter, updateMagpieJobProgress, type MagpieRouterCaller } from "./magpie-jobs.js";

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
  /** Optional Brain store: enables per-turn heartbeats + `magpie_jobs` progress updates. */
  readonly store?: BrainStorageDriver;
  /** Heartbeat session id (defaults to `magpie:${name}`). */
  readonly sessionId?: string;
  /** Persisted `magpie_jobs.job_id` to update with `turns` / `last_progress_at`. */
  readonly jobId?: string;
  readonly taskUrn?: string;
  /** Capability tier of `model`; fallbacks never cross tiers. */
  readonly model_tier?: MagpieCapabilityTier;
  /** Same-tier sibling models/providers used ONLY on HTTP 429 / rate-limit / quota exhaustion. */
  readonly fallback_models?: readonly string[];
  /** Consecutive failed/no-op identical turns before `[LOOP_DETECTED]` (default 3). */
  readonly loop_threshold?: number;
}

export type MagpieCapabilityTier = "fast" | "standard" | "deep";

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
  /** True when the N=3 failed/no-op loop detector tripped at least once. */
  readonly loop_detected?: boolean;
  /** True when the run was aborted by the loop detector (caller should escalate tier). */
  readonly loop_aborted?: boolean;
  /** Same-tier fallback models actually switched to (in order). */
  readonly fallback_models_used?: readonly string[];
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

/** Binary allowlist for execFile (no shell). Only these commands can be run directly. */
// NOTE: npm, npx, pnpm, yarn, find REMOVED - they can exec arbitrary child processes.
// Read commands (rg, grep, cat, head, tail) have operands validated in runScopedShellCommand.
const ALLOWED_BINS = new Set([
  "git",
  "gh",
  "rg",
  "grep",
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "jq",
]);

/** Known shell wrapper functions/builtins that should be rejected. */
const SHELL_INTERPRETERS = new Set([
  "eval", "exec", "source", ".", "function", "()", "{", "}", ";", "&", "|",
  "node", "python", "python3", "perl", "ruby", "lua", "php", "deno", "bun",
  "bash", "sh", "zsh", "fish", "powershell", "pwsh", "cmd",
]);

/** Commands that write files and whose args we should validate. */
const MUTATING_COMMANDS = new Set([
  "cp", "mv", "tee", "dd", "install", "rsync", "tar", "unzip",
  "echo", "printf", "cat",
]);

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

/** Validate a read operand (non-flag argument) for commands like rg, grep, cat, head, tail. */
function assertReadOperandAllowed(cwd: string, operand: string): { full: string; rel: string } {
  // Skip if it looks like a flag or assignment
  if (operand.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(operand)) {
    return { full: "", rel: "" };
  }
  return assertReadInsideCwd(cwd, operand);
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

/** Re-validate and write without following a symlink installed after the initial scope check. */
async function safeWriteFile(
  info: { full: string; rel: string },
  workdir: string,
  ownerFiles: readonly string[] | undefined,
  body: string,
): Promise<void> {
  assertWriteAllowed(workdir, info.rel, ownerFiles);
  await fs.mkdir(path.dirname(info.full), { recursive: true });
  assertWriteAllowed(workdir, info.rel, ownerFiles);

  const cwdReal = fsSync.realpathSync(workdir);
  const expectedReal = path.resolve(cwdReal, info.rel);
  const normCmp = (p: string): string => (process.platform === "win32" ? p.toLowerCase() : p);

  // Open WITHOUT O_TRUNC first so a Windows symlink swap (where O_NOFOLLOW is 0)
  // cannot truncate an outside target before post-open canonical verification.
  const flags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT;
  const nofollowFlag = fsSync.constants.O_NOFOLLOW ?? 0;
  const fd = fsSync.openSync(info.full, flags | nofollowFlag, 0o600);
  try {
    const stat = fsSync.fstatSync(fd);
    if (stat.isSymbolicLink()) {
      throw new Error(`SCOPE_VIOLATION: symlink target is blocked (${info.rel})`);
    }
    const lstat = fsSync.lstatSync(info.full);
    if (lstat.isSymbolicLink()) {
      throw new Error(`SCOPE_VIOLATION: symlink target is blocked (${info.rel})`);
    }
    const postOpenReal = fsSync.realpathSync(info.full);
    if (normCmp(postOpenReal) !== normCmp(expectedReal)) {
      throw new Error(`SCOPE_VIOLATION: TOCTOU symlink swap detected (${info.rel})`);
    }
    const relFromCwd = path.relative(cwdReal, postOpenReal);
    if (relFromCwd.startsWith("..") || path.isAbsolute(relFromCwd)) {
      throw new Error(`SCOPE_VIOLATION: canonical path escapes cwd (${info.rel})`);
    }
    if (stat.ino !== lstat.ino || stat.dev !== lstat.dev) {
      throw new Error(`SCOPE_VIOLATION: TOCTOU file identity mismatch (${info.rel})`);
    }
    fsSync.ftruncateSync(fd, 0);
    fsSync.writeSync(fd, body, 0, "utf8");
  } finally {
    fsSync.closeSync(fd);
  }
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

/** Shell glob metacharacters that can expand past a literal path/argument check. */
function containsGlobMetachar(value: string): boolean {
  return /[\[\]*?{}]/.test(value);
}

function messageSize(m: ChatMessage): number {
  const content = typeof m.content === "string" ? m.content.length : 0;
  const toolCalls = m.tool_calls ? JSON.stringify(m.tool_calls).length : 0;
  return content + toolCalls;
}

/**
 * Keep full tool context below 320k chars and keep the latest 40 message groups intact.
 * An assistant message with tool_calls and its matching tool results are one group:
 * splitting them would send an orphan tool result to the router.
 */
export function pruneToolHistory(messages: ChatMessage[]): void {
  const CAP = 320_000;
  const measure = () => messages.reduce((sum, m) => sum + messageSize(m), 0);
  if (measure() <= CAP) return;

  const groupStarts = (): number[] => {
    const starts: number[] = [];
    let i = 0;
    while (i < messages.length) {
      starts.push(i);
      const message = messages[i];
      if (message?.role === "assistant" && message.tool_calls?.length) {
        const pending = new Set(message.tool_calls.map((call) => call.id));
        i++;
        while (i < messages.length && messages[i]?.role === "tool") {
          const toolCallId = messages[i]?.tool_call_id;
          if (!toolCallId || !pending.has(toolCallId)) break;
          pending.delete(toolCallId);
          i++;
          if (pending.size === 0) break;
        }
        continue;
      }
      i++;
    }
    return starts;
  };

  const groupEnd = (start: number): number => {
    const message = messages[start];
    if (message?.role !== "assistant" || !message.tool_calls?.length) return start + 1;
    const pending = new Set(message.tool_calls.map((call) => call.id));
    let end = start + 1;
    while (end < messages.length && messages[end]?.role === "tool") {
      const toolCallId = messages[end]?.tool_call_id;
      if (!toolCallId || !pending.has(toolCallId)) break;
      pending.delete(toolCallId);
      end++;
      if (pending.size === 0) break;
    }
    return end;
  };

  // Find the oldest message that belongs to the newest 40 groups.
  const findTailStart = (): number => {
    const starts = groupStarts();
    if (starts.length <= 40) return Math.max(2, starts[0] ?? 0);
    return starts[starts.length - 40] ?? Math.max(2, messages.length - 40);
  };

  let keepTailStart = findTailStart();

  // Pass 1: compact older tool messages (before the protected tail) to "[pruned]".
  for (let i = 2; i < keepTailStart; i++) {
    const m = messages[i];
    if (m?.role === "tool" && typeof m.content === "string" && m.content.length > 2_000) {
      m.content = "[pruned]";
    }
  }

  const shrinkIndex = (idx: number, excess: number): number => {
    const m = messages[idx];
    if (!m) return 0;
    let reduced = 0;
    if (m.tool_calls && m.tool_calls.length > 0) {
      const original = JSON.stringify(m.tool_calls);
      if (original.length > 256) {
        // Replace the whole tool-call arguments with a small, always-valid JSON object
        // instead of truncating raw JSON mid-string (which routers reject).
          const candidate = m.tool_calls.map((t) => ({
            id: t.id,
            type: t.type,
            function: { name: t.function.name, arguments: '{"_pruned":true}' },
          }));
        const newLen = JSON.stringify(candidate).length;
        if (newLen < original.length) {
          const cut = Math.min(excess, original.length - newLen);
          m.tool_calls = candidate;
          reduced += cut;
        }
      }
    }
    if (typeof m.content !== "string" || m.content.length <= 256) return reduced;
    const reducible = m.content.length - 256;
    const cut = Math.min(excess - reduced, reducible);
    if (cut <= 0) return reduced;
    const targetLen = m.content.length - cut;
    const prefix = "[pruned] ";
    m.content = targetLen > prefix.length
      ? `${prefix}${m.content.slice(-(targetLen - prefix.length))}`
      : m.content.slice(-targetLen);
    return reduced + cut;
  };

  let excess = measure() - CAP;
  for (let i = 2; i < keepTailStart && excess > 0; i++) {
    excess -= shrinkIndex(i, excess);
  }

  // Drop older non-system messages if shrinking wasn't enough. Adjust the
  // protected boundary to a group boundary after every splice.
  while (measure() > CAP && keepTailStart > 2) {
    let dropIndex = -1;
    for (let i = 2; i < keepTailStart;) {
      if (messages[i]?.role !== "system" && messages[i]?.content !== "[pruned]") {
        dropIndex = i;
        break;
      }
      i = groupEnd(i);
    }
    if (dropIndex < 0) break;
    const end = groupEnd(dropIndex);
    messages.splice(dropIndex, end - dropIndex);
    keepTailStart = findTailStart();
  }

  // Pass 3: shrink the protected tail only if it alone exceeds the cap.
  excess = measure() - CAP;
  if (excess > 0) {
    const recentProtectStart = Math.max(keepTailStart, messages.length - 5);
    const order: number[] = [];
    for (let i = keepTailStart; i < recentProtectStart; i++) order.push(i);
    for (let i = 0; i < Math.min(2, messages.length); i++) order.push(i);
    for (let i = recentProtectStart; i < messages.length; i++) order.push(i);

    for (const idx of order) {
      if (excess <= 0) break;
      excess -= shrinkIndex(idx, excess);
    }
  }

  // Final pass: if still over cap, drop oldest non-system before the protected tail.
  while (measure() > CAP) {
    let dropIndex = -1;
    for (let i = 2; i < keepTailStart;) {
      if (messages[i]?.role !== "system") {
        dropIndex = i;
        break;
      }
      i = groupEnd(i);
    }
    if (dropIndex < 0) {
      for (let i = 2; i < messages.length;) {
        if (messages[i]?.role !== "system") {
          dropIndex = i;
          break;
        }
        i = groupEnd(i);
      }
    }
    if (dropIndex < 0) break;
    const end = groupEnd(dropIndex);
    messages.splice(dropIndex, end - dropIndex);
    keepTailStart = findTailStart();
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
      if (next === "\n") {
        i += 2;
        continue;
      }
      if (next === "\r" && cmd[i + 2] === "\n") {
        i += 3;
        continue;
      }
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
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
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
        if (arg.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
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
        const arg = seg[i];
        if (/[?*\[\]]/.test(arg)) return true;
        if (arg === "pr" && i + 1 < seg.length && (seg[i + 1] === "create" || seg[i + 1] === "merge")) {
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
          if (containsGlobMetachar(seg[j])) return true;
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

const GIT_PATH_MUTATING_SUBCOMMANDS = new Set([
  "checkout", "switch", "restore", "reset", "add", "commit",
]);

const SAFE_GIT_CONFIG_KEYS = new Set([
  "user.name", "user.email", "commit.gpgsign", "core.autocrlf", "core.filemode",
  "core.safecrlf", "push.default", "pull.rebase", "rerere.enabled", "advice.detachedhead",
]);

const NESTED_SHELL_BINS = new Set([
  "sh", "bash", "zsh", "dash", "ash", "ksh", "cmd", "powershell", "pwsh",
]);

const GIT_VALUE_FLAGS = new Set([
  "-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env",
]);

function gitSubcommandIndex(argv: string[]): number {
  let i = 1;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "--") return i + 1;
    if (GIT_VALUE_FLAGS.has(arg)) {
      i += 2;
      continue;
    }
    if (["--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"].some((flag) => arg.startsWith(`${flag}=`))) {
      i++;
      continue;
    }
    if (arg.startsWith("-c") && arg.length > 2) {
      i++;
      continue;
    }
    if (arg.startsWith("-")) {
      i++;
      continue;
    }
    return i;
  }
  return -1;
}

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

  // Pre-tokenization check for variable expansion in command position (e.g. $CMD, ${VAR}, %VAR%)
  for (const rawSeg of cmd.split(/(?:\r?\n|&&|\|\||[;|&])/)) {
    const trimmed = rawSeg.trim();
    if (!trimmed) continue;
    const firstTok = trimmed.split(/\s+/)[0] ?? "";
    if (!firstTok.startsWith("'") && (/\$\{?[A-Za-z_][A-Za-z0-9_]*/.test(firstTok) || /%[A-Za-z_][A-Za-z0-9_]*%/.test(firstTok))) {
      return "BLOCKED: variable expansion in command position is forbidden.";
    }
  }
  // Block shell function definitions and source/. commands
  for (const rawSeg of cmd.split(/(?:\r?\n|\&\&|\|\||[;|&])/)) {
    const trimmed = rawSeg.trim();
    if (!trimmed) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*\(\s*\)\s*\{/.test(trimmed) || /^(?:\.|source)\s+/.test(trimmed)) {
      return "BLOCKED: shell function definition or source command is forbidden.";
    }
  }

  for (const seg of splitCommandSegments(tokens)) {
    const unwrapped = unwrapSegmentCommand(seg);
    if (!unwrapped) continue;
    const { cmdIndex, baseCmd } = unwrapped;
    const rawCmdTok = seg[cmdIndex] ?? "";
    if (rawCmdTok.includes("$") || rawCmdTok.includes("%") || /\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(rawCmdTok)) {
      return "BLOCKED: variable expansion in command position is forbidden.";
    }
    if (baseCmd === "eval") {
      return "BLOCKED: shell `eval` is forbidden.";
    }
    if (NESTED_SHELL_BINS.has(baseCmd)) {
      return `BLOCKED: nested shell invocation (${baseCmd}) is forbidden.`;
    }
    // Block shell interpreters / functions invoked as the top-level command
    if (SHELL_INTERPRETERS.has(baseCmd)) {
      return `BLOCKED: shell interpreter/function '${baseCmd}' is forbidden.`;
    }
    if (baseCmd === "git" || baseCmd === "gh") {
      let gitSubcmd: string | null = null;
      let skipNext = false;
      const subArgs: string[] = [];
      const subIndex = baseCmd === "git" ? gitSubcommandIndex(seg.slice(cmdIndex)) : -1;
      if (baseCmd === "git" && subIndex >= 0) gitSubcmd = seg[cmdIndex + subIndex];
      for (let i = cmdIndex + 1; i < seg.length; i++) {
        const arg = seg[i];
        if (/\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/.test(arg) && !/^\$LASTEXITCODE$/i.test(arg)) {
          return "BLOCKED: shell variable expansion inside git/gh command is forbidden.";
        }
        if (baseCmd === "git") {
          if (/^alias(?:\.|=|$)/i.test(arg)) {
            return "BLOCKED: git alias definitions/overrides are forbidden.";
          }
          const configMatch = arg.match(/^(?:-c|--config-env)(?:=(.+))?$/i);
          if (configMatch) {
            const val = configMatch[1] ?? (seg[i + 1] ?? "");
            const key = val.split("=", 1)[0]?.toLowerCase() ?? "";
            if (!SAFE_GIT_CONFIG_KEYS.has(key) || /[!$\n\r]/.test(val)) {
              return `BLOCKED: unsafe git config override (${key || val}) is forbidden.`;
            }
          } else if (/^-c\S+=/i.test(arg)) {
            const key = arg.replace(/^-c/i, "").split("=", 1)[0]?.toLowerCase() ?? "";
            if (!SAFE_GIT_CONFIG_KEYS.has(key)) {
              return `BLOCKED: unsafe git config override (${key}) is forbidden.`;
            }
          }
          if (/^(?:--upload-pack|--receive-pack|--exec)=/i.test(arg) || /^(?:--upload-pack|--receive-pack|--exec)$/i.test(arg)) {
            return "BLOCKED: git transport exec options are forbidden.";
          }
          if (/^ext::/i.test(arg)) {
            return "BLOCKED: git ext transport URLs are forbidden.";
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
      if (baseCmd === "git" && gitSubcmd === "config") {
        for (const a of subArgs) {
          const key = a.split("=", 1)[0]?.toLowerCase() ?? "";
          if (key && !SAFE_GIT_CONFIG_KEYS.has(key)) {
            return `BLOCKED: unsafe git config mutation (${key}) is forbidden.`;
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
  // Scan unquoted output redirections: >, >>, 1>, 1>>, 2>, 2>>, &>, &>>, >|, >&, <>, >(), <()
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
    if (inSingle || inDouble) continue;

    if (ch === "<" && cmd[i + 1] === "(") {
      return "<(...)";
    }
    if (ch === "<" && cmd[i + 1] === ">") {
      // <> read-write redirection: advance to '>' handling below
      continue;
    }

    // Handle explicit fd redirections: 1>, 1>>, 2>, 2>>
    if ((ch === "1" || ch === "2") && cmd[i + 1] === ">") {
      // This is an explicit fd redirection - handle it like a regular >
      // Continue to the > handling below
    } else if (ch !== ">") {
      continue;
    }

    if (cmd[i + 1] === "(") {
      return ">(...)";
    }
    // Ignore >&1, >&2, 2>&1, >&- (fd duplication only, NOT >&file)
    if (cmd[i + 1] === "&" && /^\s*(?:\d+|-)(?:$|[\s;|&])/.test(cmd.slice(i + 2))) {
      i++;
      continue;
    }
    let j = cmd[i + 1] === ">" || cmd[i + 1] === "|" || cmd[i + 1] === "&" ? i + 2 : i + 1;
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
    if (containsGlobMetachar(target)) return target;
    if (target.startsWith("~") || target.includes("$") || target.includes("%")) return target;
    try {
      assertWriteAllowed(cwd, target, ownerFiles);
    } catch {
      return target;
    }
  }
  return null;
}
function readOperandsForCommand(command: string, argv: string[]): string[] {
  const args = argv.slice(1);
  const valueFlags = new Set([
    "-e", "-m", "-A", "-B", "-C", "-n", "-j",
    "--regexp", "--max-count", "--after-context", "--before-context", "--context",
    "--glob", "--type", "--color", "--sort", "--threads",
    "--max-columns", "--max-columns-preview", "--format", "--arg",
  ]);
  const pathValueFlags = new Set(["-f", "--file", "--glob-file", "--ignore-file", "--from-file", "--files-from"]);
  const jqFilePairFlags = new Set(["--slurpfile", "--rawfile", "--argfile"]);
  const positional: string[] = [];
  const pathValues: string[] = [];
  let afterDoubleDash = false;
  let hasExplicitPattern = false;
  let hasJqFilterFile = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--" && !afterDoubleDash) {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith("-")) {
      // grep/rg/jq accept the -f path option in attached form (for example -fsecret).
      if (command === "jq" && arg === "-L") {
        if (args[i + 1] !== undefined) pathValues.push(args[++i] ?? "");
        continue;
      }
      if ((command === "jq" && arg.startsWith("-L") && arg.length > 2) || ((command === "rg" || command === "grep" || command === "jq") && /^-f.+/.test(arg))) {
        const option = arg.slice(0, 2);
        pathValues.push(arg.slice(2));
        if (command === "jq" && option === "-f") hasJqFilterFile = true;
        else if ((command === "rg" || command === "grep") && option === "-f") hasExplicitPattern = true;
        continue;
      }
      if ((command === "rg" || command === "grep") && arg.startsWith("-e") && arg.length > 2) {
        hasExplicitPattern = true;
        continue;
      }
      const equals = arg.indexOf("=");
      const flag = equals > 0 ? arg.slice(0, equals) : arg;
      if ((command === "rg" || command === "grep") && (flag === "-e" || flag === "--regexp")) {
        hasExplicitPattern = true;
      }
      if (pathValueFlags.has(flag)) {
        if (equals > 0) pathValues.push(arg.slice(equals + 1));
        else if (args[i + 1] !== undefined) pathValues.push(args[++i] ?? "");
        if (command === "jq" && (flag === "-f" || flag === "--from-file")) hasJqFilterFile = true;
        if ((command === "rg" || command === "grep") && flag === "-f") hasExplicitPattern = true;
        continue;
      }
      if (command === "jq" && jqFilePairFlags.has(flag)) {
        if (equals > 0) {
          const inline = arg.slice(equals + 1);
          const inlineFile = inline.indexOf("=");
          if (inlineFile >= 0) pathValues.push(inline.slice(inlineFile + 1));
          else if (args[i + 1] !== undefined) pathValues.push(args[++i] ?? "");
        } else {
          if (args[i + 1] !== undefined) i++; // jq variable name
          if (args[i + 1] !== undefined) pathValues.push(args[++i] ?? "");
        }
        continue;
      }
      if (valueFlags.has(flag)) {
        if (equals < 0 && args[i + 1] !== undefined) i++;
      }
      continue;
    }
    if (arg !== "-") positional.push(arg);
  }

  switch (command) {
    case "rg":
    case "grep":
      // Explicit -e/-f patterns make all positional arguments paths; otherwise the first is the pattern.
      return [...pathValues, ...(hasExplicitPattern ? positional : positional.slice(1))];
    case "jq":
      // jq filters (including -f/--from-file) are not data paths.
      return [...pathValues, ...(hasJqFilterFile ? positional : positional.slice(1))];
    case "cat":
    case "head":
    case "tail":
    case "wc":
    case "less":
    case "more":
    case "find":
      return [...pathValues, ...positional];
    default:
      return [];
  }
}

function hasUnsafeRgOption(argv: string[]): boolean {
  return argv.slice(1).some((arg) =>
    arg === "--pre" || arg.startsWith("--pre=") || arg === "--follow" || arg === "-L" || arg === "--files-from" || arg.startsWith("--files-from="),
  );
}

function hasUnsafeRecursiveSymlinkOption(command: string, argv: string[]): boolean {
  if (command === "ls") {
    return argv.slice(1).some((arg) => arg === "-L" || arg.includes("L") && arg.startsWith("-") && !arg.startsWith("--") || arg === "--dereference" || arg === "--dereference-command-line" || arg === "--dereference-command-line-symlink-to-dir");
  }
  if (command === "grep") {
    return argv.slice(1).some((arg) => arg === "--dereference-recursive" || (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("R")));
  }
  return false;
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

  // Parse command into segments and execute each segment's argv directly via execFile
  // No shell interpreter - only ALLOWED_BINS can be executed
  const segments = splitCommandSegments(tokens);
  let combinedOutput = "";
  let lastExitCode = 0;

  for (const seg of segments) {
    if (seg.length === 0) continue;

    // Check the FIRST token of the segment BEFORE unwrapping wrappers
    // This prevents `command git push`, `env git push`, `sudo git push` bypasses
    const firstToken = seg[0];
    const firstBase = path.posix.basename(firstToken.replace(/\\/g, "/")).replace(/\.exe$/i, "").toLowerCase();

    // If the first token is a wrapper bin, we must reject it unless the entire command is read-only
    // For simplicity and security, reject ALL wrapper bins at the top level
    if (WRAPPER_BINS.has(firstBase)) {
      return `BLOCKED: wrapper command '${firstToken}' is forbidden. Run the inner command directly.`;
    }

    // Unwrap wrappers (command, env, etc.) to get the actual command and args
    const unwrapped = unwrapSegmentCommand(seg);
    if (!unwrapped) continue;

    const { cmdIndex, baseCmd } = unwrapped;
    const argv = seg.slice(cmdIndex);

    // Validate: baseCmd must be in ALLOWED_BINS
    const normalizedBase = baseCmd.toLowerCase();
    if (!ALLOWED_BINS.has(normalizedBase)) {
      return `BLOCKED: command '${baseCmd}' is not in allowlist.`;
    }
    if (normalizedBase === "rg" && hasUnsafeRgOption(argv)) {
      return "BLOCKED: ripgrep preprocessors, external file lists, and symlink following are forbidden.";
    }
    if (hasUnsafeRecursiveSymlinkOption(normalizedBase, argv)) {
      return `BLOCKED: '${baseCmd}' symlink-dereferencing options are forbidden.`;
    }

    // Validate: argv[0] must be a bare command name (no path separators)
    // This prevents `./malicious` or `../bin/git` bypasses
    if (argv[0].includes("/") || argv[0].includes("\\")) {
      return `BLOCKED: command path '${argv[0]}' must be a bare command name (no path separators).`;
    }

    // Validate mutating commands: check path arguments for writes
    let mutatingWriteTargets: string[] = [];
    if (MUTATING_COMMANDS.has(normalizedBase)) {
      mutatingWriteTargets = argv.slice(1).filter((arg) => !arg.startsWith("-") && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg));
    }

    // Git commands can mutate tracked files that are not in argv (e.g. git stash pop).
    // Keep these outside owner_files unless every written path is explicitly scoped.
    if (baseCmd === "git") {
      const gitSubIndex = gitSubcommandIndex(argv);
      const gitSubcmd = gitSubIndex >= 0 ? argv[gitSubIndex] : "";
      const gitWriteModes = new Set(["stash", "merge", "rebase", "cherry-pick", "worktree", "submodule", "apply", "am", "revert", "clean", "update-index"]);
      if (gitWriteModes.has(gitSubcmd)) {
        return `BLOCKED: git ${gitSubcmd} writes paths outside owner_files and is forbidden.`;
      }
      if (GIT_PATH_MUTATING_SUBCOMMANDS.has(gitSubcmd)) {
        const pathArgs: string[] = [];
        let scanningPaths = false;
        for (let i = gitSubIndex + 1; i < argv.length; i++) {
          const arg = argv[i];
          if (arg === "--") {
            scanningPaths = true;
            continue;
          }
          if (!scanningPaths && (arg.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg))) continue;
          if (!scanningPaths && (gitSubcmd === "add" || gitSubcmd === "commit")) {
            if (arg === "-A" || arg === "--all" || arg === "." || containsGlobMetachar(arg)) {
              return `BLOCKED: git ${gitSubcmd} path argument '${arg}' is not owner-scoped.`;
            }
          }
          pathArgs.push(arg);
        }
        if (pathArgs.length === 0) {
          return `BLOCKED: git ${gitSubcmd} without explicit owner-scoped paths is forbidden.`;
        }
        mutatingWriteTargets = pathArgs;
      }
    }

    for (const arg of mutatingWriteTargets) {
      try {
        assertWriteAllowed(cwd, arg, ownerFiles);
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("SCOPE_VIOLATION")) {
          return `BLOCKED: mutating command '${baseCmd}' write target escapes cwd/owner_files (${arg}).`;
        }
      }
    }

    // Validate read operands for read commands, accounting for each command's grammar
    // (e.g. rg/grep patterns and jq filters are not file paths).
    const readOperands = readOperandsForCommand(normalizedBase, argv);
    for (const operand of readOperands) {
      try {
        assertReadOperandAllowed(cwd, operand);
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("SCOPE_VIOLATION")) {
          return `BLOCKED: read command '${baseCmd}' operand escapes cwd (${operand}).`;
        }
      }
    }

    // Execute via execFile directly - NO shell
    try {
      const { stdout, stderr } = await execFileAsync(argv[0], argv.slice(1), {
        cwd,
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
        signal,
        windowsHide: true,
      });
      const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
      combinedOutput += (combinedOutput ? "\n" : "") + combined;
      lastExitCode = 0;
    } catch (err) {
      if (signal?.aborted) throw err;
      const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
      const combined = [e.stdout, e.stderr, e.message].filter(Boolean).join("\n").trim();
      combinedOutput += (combinedOutput ? "\n" : "") + combined;
      lastExitCode = typeof e.code === "number" ? e.code : 1;
      // Stop on error (no shell && semantics)
      break;
    }
  }

  return `EXIT ${lastExitCode}\n${truncateText(combinedOutput || "(no output)", 10_000)}`;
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

const RATE_LIMIT_PATTERN =
  /\bHTTP\s*429\b|\b429\b.*(too many|rate|quota)|rate[\s_-]?limit|too many requests|quota[\s_-]?(exceeded|exhausted)|insufficient[_\s]quota|resource[_\s]exhausted|\boverloaded\b/i;

/** True for HTTP 429 / rate-limit / quota-exhaustion failures from the router. */
export function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const status = (err as { status?: unknown; statusCode?: unknown }).status ?? (err as { statusCode?: unknown }).statusCode;
  if (status === 429) return true;
  const message = err instanceof Error ? err.message : String(err);
  return RATE_LIMIT_PATTERN.test(message);
}

const SMALL_LOCAL_MODEL_PATTERN = /(^|[^0-9a-z.])(\d{1,2}(\.\d+)?)b(?![a-z])/i;
const FAST_TIER_MODEL_PATTERN = /(^|:|\/|\b)(tier:fast|fast|flash|mini|nano|haiku|tiny|lite)(\b|$|[-_:.])/i;
const DEEP_TIER_MODEL_PATTERN = /(^|:|\/|\b)(tier:deep|deep|opus|o3|gpt-5|r1|xhigh)(\b|$|[-_:.])/i;

function isSmallLocalModel(model: string): boolean {
  if (/^local\//i.test(model) || /\b(ollama|llama\.cpp|lmstudio)\b/i.test(model)) return true;
  const match = SMALL_LOCAL_MODEL_PATTERN.exec(model);
  return match ? Number(match[2]) <= 14 : false;
}

function inferTierFromModelName(model: string): MagpieCapabilityTier | undefined {
  if (DEEP_TIER_MODEL_PATTERN.test(model)) return "deep";
  if (/(^|:|\/|\b)(tier:standard|sonnet)(\b|$|[-_:.])/i.test(model)) return "standard";
  if (FAST_TIER_MODEL_PATTERN.test(model) || isSmallLocalModel(model)) return "fast";
  return undefined;
}

/**
 * Keep only fallbacks that stay in the same capability tier. `deep`/`standard` tasks never fall back
 * to small local (<=14B) or fast-tier models on 429; tier escalation stays reserved for quality/verify failures.
 */
export function filterSameTierFallbacks(
  tier: MagpieCapabilityTier | undefined,
  primary: string,
  candidates: readonly string[] | undefined,
): string[] {
  const effectiveTier = tier ?? inferTierFromModelName(primary);
  const out: string[] = [];
  for (const raw of candidates ?? []) {
    const model = raw.trim();
    if (!model || model === primary || out.includes(model)) continue;
    const candidateTier = inferTierFromModelName(model);
    if (effectiveTier === "deep") {
      if (isSmallLocalModel(model) || candidateTier === "fast" || candidateTier === "standard") continue;
    } else if (effectiveTier === "standard") {
      if (isSmallLocalModel(model) || candidateTier === "fast" || candidateTier === "deep") continue;
    } else if (effectiveTier === "fast") {
      if (candidateTier === "deep") continue;
    }
    out.push(model);
  }
  return out;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    return `{${Object.keys(rec)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** SHA-256 of `(toolName, canonicalArgs, toolResultOrError)`. */
export function toolCallFingerprint(toolName: string, args: unknown, result: string): string {
  return sha256Hex(canonicalJson([toolName, canonicalJson(args), result]));
}

export function isFailedToolOutput(content: string): boolean {
  if (/^(TOOL_ERROR \(|JSON_PARSE_ERROR:|UNKNOWN_TOOL:|EXIT [1-9]\d*\b)/.test(content)) return true;
  const trimmed = content.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as { ok?: unknown };
      if (parsed && typeof parsed === "object" && parsed.ok === false) return true;
    } catch {
      // Not JSON.
    }
  }
  return false;
}

export interface LoopTurnEntry {
  readonly toolName: string;
  readonly args: unknown;
  readonly result: string;
}

export interface LoopDetector {
  readonly observeTurn: (entries: readonly LoopTurnEntry[], progressMarker: number) => { count: number; tripped: boolean };
  readonly reset: () => void;
}

/**
 * Consecutive failed/no-op loop detector. Increments ONLY when a turn failed, or when an identical
 * successful turn repeats with zero progress (no new file writes). Changing reads / polling with
 * changing output reset the counter.
 */
export function createLoopDetector(threshold = 3): LoopDetector {
  let lastHash = "";
  let count = 0;
  let lastProgress = -1;
  return {
    observeTurn(entries, progressMarker) {
      const hash = sha256Hex(entries.map((e) => toolCallFingerprint(e.toolName, e.args, e.result)).join("|"));
      const failed = entries.some((e) => isFailedToolOutput(e.result));
      const repeated = hash === lastHash;
      const zeroProgress = repeated && progressMarker === lastProgress;
      if (failed) {
        count = repeated ? count + 1 : 1;
      } else if (zeroProgress) {
        count = Math.max(count, 1) + 1;
      } else {
        count = 0;
      }
      lastHash = hash;
      lastProgress = progressMarker;
      return { count, tripped: count >= threshold };
    },
    reset() {
      lastHash = "";
      count = 0;
      lastProgress = -1;
    },
  };
}

function safeParseArgs(raw: string | undefined): Record<string, unknown> {
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return { __raw: raw ?? "" };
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
  const modelChain = [usedModel, ...filterSameTierFallbacks(options.model_tier, usedModel, options.fallback_models)];
  let modelIdx = 0;
  const fallbackModelsUsed: string[] = [];
  const activeModel = (): string => modelChain[modelIdx] ?? usedModel;
  const loopThreshold = Math.max(Number(options.loop_threshold) || 3, 2);
  const loopDetector = createLoopDetector(loopThreshold);
  let loopDetected = false;
  let loopAborted = false;
  let loopGuidanceIssued = false;
  let loopCount = 0;
  let lastProgressIso = new Date().toISOString();
  const heartbeatSessionId = options.sessionId ?? `magpie:${options.name?.trim() || "magpie-agent"}`;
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

  function emitTurnProgress(label: string, status: "working" | "blocked" | "done"): void {
    const store = options.store;
    if (!store) return;
    try {
      recordAgentHeartbeat(store, {
        agentRuntime: "magpie-llm",
        sessionId: heartbeatSessionId,
        taskUrn: options.taskUrn ?? "",
        status,
        note: `${label} turn ${turnsUsed} model=${activeModel()} loop=${loopCount}`,
        modelTier: options.model_tier ?? "fast",
      });
    } catch {
      // Heartbeats are best-effort telemetry.
    }
    if (!options.jobId) return;
    try {
      if (loopCount === 0) lastProgressIso = new Date().toISOString();
      updateMagpieJobProgress(store, options.jobId, {
        turns: turnsUsed,
        tokens_in: totalIn,
        tokens_out: totalOut,
        model: activeModel(),
        last_progress_at: lastProgressIso,
      });
    } catch {
      // `magpie_jobs` progress persistence is best-effort.
    }
  }

  /** Router call with same-tier sibling fallback on HTTP 429 / rate limit / quota exhaustion. */
  async function callRouterWithFallback(): Promise<ChatCompletionPayload> {
    for (;;) {
      const model = activeModel();
      try {
        return await callRouter<ChatCompletionPayload>("/chat/completions", {
          method: "POST",
          baseUrl: options.baseUrl,
          signal: options.signal,
          body: JSON.stringify({ model, messages, tools, tool_choice: "auto", reasoning_effort: effort }),
        });
      } catch (err) {
        if (options.signal?.aborted || !isRateLimitError(err)) throw err;
        if (modelIdx + 1 < modelChain.length) {
          modelIdx++;
          fallbackModelsUsed.push(activeModel());
          log(`rate-limited on ${model}; same-tier fallback -> ${activeModel()}`);
          continue;
        }
        throw new Error(
          `RATE_LIMIT_EXHAUSTED: ${modelChain.length} same-tier model(s) rate-limited (${modelChain.join(", ")}); ` +
            `no cross-tier downgrade attempted. Cause: ${(err as Error).message}`
        );
      }
    }
  }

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

      const data = await callRouterWithFallback();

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
        emitTurnProgress(label, "working");
        break;
      }

      messages.push({ role: "assistant", content: msg?.content ?? "", tool_calls: toolCalls });
      log(`${label} turn ${step}: ${toolCalls.map((t) => t.function.name).join(",")}`);

      // Run tool calls sequentially: run_command can create symlinks that would
      // race a concurrent write_file/edit_file path check.
      const outputs: ChatMessage[] = [];
      const turnEntries: LoopTurnEntry[] = [];
      for (const tc of toolCalls) {
        const output = await (async (): Promise<ChatMessage> => {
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
              const body = String(args.content ?? "");
              await safeWriteFile(info, workdir, options.owner_files, body);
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
              await safeWriteFile(info, workdir, options.owner_files, existing.split(target).join(replacement));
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
                model: activeModel(),
                model_tier: options.model_tier,
                fallback_models: modelChain.slice(modelIdx + 1),
                loop_threshold: options.loop_threshold,
                store: options.store,
                taskUrn: options.taskUrn,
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
        })();
        outputs.push(output);
        turnEntries.push({ toolName: tc.function.name, args: safeParseArgs(tc.function.arguments), result: output.content });
      }

      const verdict = loopDetector.observeTurn(turnEntries, modifiedFiles.size);
      loopCount = verdict.count;
      if (verdict.count === 0) loopGuidanceIssued = false;
      let abortText = "";
      if (verdict.tripped) {
        loopDetected = true;
        if (!loopGuidanceIssued) {
          loopGuidanceIssued = true;
          const last = outputs[outputs.length - 1];
          if (last) {
            last.content =
              `${last.content}\n[LOOP_DETECTED] The last ${verdict.count} turns repeated the same failing/no-op tool call with identical output. ` +
              "Do NOT retry it. Change approach (different command/args, re-read the error, narrow scope) or report STATUS: [BLOCKED].";
          }
          log(`${label} turn ${step}: [LOOP_DETECTED] count=${verdict.count}`);
        } else if (verdict.count >= loopThreshold + 1) {
          loopAborted = true;
          abortText =
            `STATUS: [BLOCKED]\nFILES: ${[...modifiedFiles].join(", ") || "none"}\n` +
            `PROOF: [LOOP_DETECTED] ${verdict.count} consecutive identical failed/no-op turns after guidance; aborted\n` +
            "DELTA: Escalate model tier (fast->standard->deep->human).";
        }
      }

      messages.push(...outputs);
      emitTurnProgress(label, loopAborted ? "blocked" : "working");
      if (loopAborted) return abortText;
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
          model: activeModel(),
          model_tier: options.model_tier,
          fallback_models: modelChain.slice(modelIdx + 1),
          loop_threshold: options.loop_threshold,
          store: options.store,
          taskUrn: options.taskUrn,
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

  emitTurnProgress("final", loopAborted ? "blocked" : "done");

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
    model: activeModel(),
    effort,
    ...(loopDetected ? { loop_detected: true } : {}),
    ...(loopAborted ? { loop_aborted: true } : {}),
    ...(fallbackModelsUsed.length > 0 ? { fallback_models_used: [...fallbackModelsUsed] } : {}),
  };
}
