/**
 * Universal Coding Agent Telemetry Collector.
 * Extracts live session telemetry (agent, sessionId, model, project, status, PID)
 * across running processes, local agent config hints, TaskOS heartbeats, and leases.
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { HeartbeatRecord } from "../cli-ops.js";
import { redactCommandSecrets } from "../core/redaction.js";
import { canonicalUtcIso, type ActiveLease } from "../runner/lease-manager.js";
import { BUILTIN_AGENT_ADAPTERS } from "./builtin-adapters.js";
import { discoverDynamicAgentAdapters, matchesProcessNeedle, resolveProcessRoots } from "./detector.js";
import type {
  AgentAdapterSpec,
  AgentEcosystemEntry,
  AgentSessionTelemetry,
} from "./ecosystem-types.js";

const execFileAsync = promisify(execFile);
const MAX_CONFIG_BYTES = 256 * 1024;
const PROCESS_INSPECT_TIMEOUT_MS = 1800;

export interface RawProcessEntry {
  readonly pid: number;
  readonly ppid?: number;
  /** ISO-8601 creation time. */
  readonly processStartTime?: string;
  readonly cwd?: string;
  readonly name: string;
  readonly commandLine: string;
}

/** Redact API keys, bearer tokens, and secret-looking flags/env assignments from a command line. */
export function redactCommandLineSecrets(cmdLine: string): string {
  if (!cmdLine) return cmdLine;
  return redactCommandSecrets(cmdLine).replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, "[REDACTED]");
}

function tokenizeCommandLine(cmdLine: string): string[] {
  const out: string[] = [];
  for (const m of cmdLine.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  return out;
}

const PROJECT_ROOT_MARKER_DIRS = new Set([
  "src", "lib", "dist", "build", "out", "bin", "tests", "test", "scripts", "app", "apps", "packages", "ui",
]);
const NON_PROJECT_PATH =
  /(?:appdata|program files|node_modules|[\\/]usr[\\/]|[\\/]opt[\\/]|[\\/]windows[\\/]|[\\/]\.(?:bun|gemini|claude|codex|cursor|kiro|config|local|cache|vscode)[\\/])/i;

function projectFromAbsolutePath(token: string): { projectName?: string; projectPath?: string } {
  const cleaned = cleanPathToken(token);
  if (!/^(?:[a-zA-Z]:[\\/]|\/)/.test(cleaned) || NON_PROJECT_PATH.test(cleaned)) return {};
  const sep = cleaned.includes("\\") ? "\\" : "/";
  const segs = cleaned.split(/[\\/]/).filter((s, i) => s.length > 0 || i === 0);
  const firstReal = /^[a-zA-Z]:$/.test(segs[0] ?? "") ? 1 : segs[0] === "" ? 1 : 0;
  let end = segs.length;
  const markerIdx = segs.findIndex((s, i) => i > firstReal && PROJECT_ROOT_MARKER_DIRS.has(s.toLowerCase()));
  if (markerIdx > firstReal) end = markerIdx;
  else if (/\.[A-Za-z0-9]{1,6}$/.test(segs[end - 1] ?? "")) end -= 1;
  if (end - firstReal < 1) return {};
  const projectSegs = segs.slice(0, end);
  const name = projectSegs[projectSegs.length - 1];
  if (!name) return {};
  return { projectName: name, projectPath: projectSegs.join(sep) };
}

/** Extract `--model <val>`, `--model=<val>`, or `-m <val>` from a CLI command line. */
export function parseModelFromCommandLine(cmdLine: string): string | undefined {
  if (!cmdLine) return undefined;
  const match = /(?:^|\s)(?:--model(?:=|\s+)|-m\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/i.exec(cmdLine);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw ? raw.trim() : undefined;
}

function cleanPathToken(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, "").replace(/[\\/]+$/, "");
}

function crossPlatformBasename(p: string): string {
  return basename(p.replace(/\\/g, "/"));
}

/** Extract project path and name from CLI flags (`--repo`, `--cwd`, `--project`) or repo path segments. */
export function parseProjectFromCommandLine(
  cmdLine: string,
  knownRepoNames: readonly string[] = []
): { projectName?: string; projectPath?: string } {
  if (!cmdLine) return {};

  const flagMatch = /(?:^|\s)(?:--repo|--cwd|--project|--workspace|--dir)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/i.exec(
    cmdLine
  );
  const flagPath = flagMatch?.[1] ?? flagMatch?.[2] ?? flagMatch?.[3];
  if (flagPath) {
    const cleaned = cleanPathToken(flagPath);
    const name = crossPlatformBasename(cleaned);
    if (name && name !== "." && name !== "/") {
      return { projectName: name, projectPath: cleaned };
    }
  }

  for (const repoName of knownRepoNames) {
    if (!repoName) continue;
    const escaped = repoName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const repoMatch = new RegExp(
      `([a-zA-Z]:\\\\[^"\\r\\n]*?\\\\${escaped}|\\/[^"\\s]*\\/${escaped})(?=[\\s"\\\\/]|$)`,
      "i"
    ).exec(cmdLine);
    if (repoMatch?.[1]) {
      const cleaned = cleanPathToken(repoMatch[1]);
      return { projectName: crossPlatformBasename(cleaned) || repoName, projectPath: cleaned };
    }
  }

  // Generic: first absolute-path argument (skipping the executable and flags) in ANY directory layout.
  const tokens = tokenizeCommandLine(cmdLine);
  for (const token of tokens.slice(1)) {
    if (token.startsWith("-")) continue;
    const hit = projectFromAbsolutePath(token);
    if (hit.projectName) return hit;
  }

  return {};
}

function readSmallTextFile(filePath: string): string | undefined {
  if (!existsSync(filePath)) return undefined;
  try {
    const stat = statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) return undefined;
    return readFileSync(filePath, "utf8");
  } catch {
    return undefined;
  }
}

function extractJsonModel(filePath: string, keys: readonly string[]): string | undefined {
  const raw = readSmallTextFile(filePath);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const key of keys) {
      const val = parsed[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
    const nestedModel = parsed.selectedModel ?? (parsed.llm as Record<string, unknown> | undefined)?.model;
    if (typeof nestedModel === "string" && nestedModel.trim()) return nestedModel.trim();
  } catch {
    // Ignore invalid JSON config files.
  }
  return undefined;
}

function extractTomlModel(filePath: string): string | undefined {
  const raw = readSmallTextFile(filePath);
  if (!raw) return undefined;
  const match = /^\s*model\s*=\s*["']([^"']+)["']/m.exec(raw);
  return match?.[1]?.trim() ?? undefined;
}

function extractYamlModel(filePath: string): string | undefined {
  const raw = readSmallTextFile(filePath);
  if (!raw) return undefined;
  const match = /^\s*model\s*:\s*["']?([^"'\s#]+)/m.exec(raw);
  return match?.[1]?.trim() ?? undefined;
}

const JSON_MODEL_KEYS = [
  "model",
  "defaultModel",
  "selectedModel",
  "chat.defaultModel",
  "apiModelId",
  "modelId",
] as const;
const JSON_MODEL_HINT_FILES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  cursor: [[".cursor", "cli-config.json"], [".cursor", "settings.json"]],
  kiro: [[".kiro", "settings", "cli.json"], [".kiro", "settings.json"]],
  windsurf: [[".codeium", "windsurf", "settings.json"], [".codeium", "config.json"]],
  cline: [[".cline", "settings.json"], [".roo", "settings.json"]],
  copilot: [[".copilot", "config.json"], [".copilot", "settings.json"]],
  rocksoul: [[".rocksoul", "config.json"], [".rocksoul", "settings.json"]],
  "subject-agent": [[".thesubject", "settings.json"], [".thesubject", "config.json"]],
  ollama: [[".ollama", "config.json"]],
};

/**
 * Query a local Ollama runtime (`/api/ps`) for the currently loaded model.
 * Never throws; resolves undefined when the daemon is down or idle.
 */
export async function probeOllamaLoadedModel(
  baseUrl = "http://127.0.0.1:11434",
  timeoutMs = 300
): Promise<string | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/ps`, { signal: controller.signal });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { models?: { name?: string; model?: string }[] };
    const first = body.models?.[0];
    return first?.name ?? first?.model ?? undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Read a best-effort configured model hint from local agent config files or environment. */
export function readAgentModelHint(agentId: string, home: string): string | undefined {
  if (agentId === "magpie") {
    return process.env.TASKOS_AI_MODEL?.trim() ?? "group/never-stuck";
  }
  if (agentId === "claude") {
    return extractJsonModel(join(home, ".claude", "settings.json"), ["model", "defaultModel"]);
  }
  if (agentId === "codex") {
    return extractTomlModel(join(home, ".codex", "config.toml"));
  }
  if (agentId === "gemini" || agentId === "antigravity") {
    return extractJsonModel(join(home, ".gemini", "settings.json"), ["model", "selectedModel"]);
  }
  if (agentId === "aider") {
    return (
      extractYamlModel(join(home, ".aider.conf.yml")) ??
      extractYamlModel(join(home, ".aider.conf.yaml"))
    );
  }
  if (agentId === "ollama") {
    const fromEnv = process.env.OLLAMA_MODEL?.trim();
    if (fromEnv) return fromEnv;
  }
  if (agentId === "hermes") {
    return (
      extractYamlModel(join(home, ".hermes", "config.yaml")) ??
      extractJsonModel(join(home, ".hermes", "config.json"), ["model", "defaultModel"]) ??
      extractJsonModel(join(home, ".hermes", "settings.json"), ["model", "defaultModel"])
    );
  }
  if (agentId === "rocksoul") {
    const yamlHit = extractYamlModel(join(home, ".rocksoul", "config.yaml"));
    if (yamlHit) return yamlHit;
  }
  const hintFiles = JSON_MODEL_HINT_FILES[agentId];
  if (hintFiles) {
    for (const parts of hintFiles) {
      const hit = extractJsonModel(join(home, ...parts), JSON_MODEL_KEYS);
      if (hit) return hit;
    }
  }
  if (agentId === "opencode") {
    return extractJsonModel(join(home, ".config", "opencode", "opencode.json"), ["model", "small_model"]);
  }
  if (agentId === "qoder") {
    return extractJsonModel(join(home, ".qoder", "settings.json"), ["model", "defaultModel"]);
  }
  if (agentId === "workbuddy") {
    return extractJsonModel(join(home, ".workbuddy", "settings.json"), ["model", "defaultModel"]);
  }
  if (agentId === "t3code") {
    return extractJsonModel(join(home, ".t3", "settings.json"), ["model", "defaultModel"]);
  }
  return undefined;
}

function decodeFolderUri(uriOrPath: string): string | undefined {
  const trimmed = uriOrPath.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith("file://")) return cleanPathToken(trimmed);
  try {
    const parsed = new URL(trimmed);
    let p = decodeURIComponent(parsed.pathname);
    // Windows drive URI: /z:/repo/mw-taskos -> z:\repo\mw-taskos
    if (/^\/[a-zA-Z]:\//.test(p)) {
      p = p.slice(1).replace(/\//g, "\\");
    }
    return cleanPathToken(p);
  } catch {
    return undefined;
  }
}

function pickFolderFromStorageJson(storagePath: string): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  const raw = readSmallTextFile(storagePath);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const candidates: string[] = [];

    const opened = parsed.openedPathsList as Record<string, unknown> | undefined;
    if (opened && typeof opened === "object") {
      for (const key of ["entries", "workspaces3", "workspaces2", "workspaces"]) {
        const list = opened[key];
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (typeof item === "string") candidates.push(item);
          else if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            const uri = rec.folderUri ?? rec.workspaceUri ?? rec.configURIPath;
            if (typeof uri === "string") candidates.push(uri);
          }
        }
      }
    }

    const backup = parsed.backupWorkspaces as Record<string, unknown> | undefined;
    if (backup && Array.isArray(backup.folders)) {
      for (const item of backup.folders) {
        if (typeof item === "string") candidates.push(item);
        else if (item && typeof item === "object" && typeof (item as Record<string, unknown>).folderUri === "string") {
          candidates.push((item as Record<string, unknown>).folderUri as string);
        }
      }
    }

    for (const rawUri of candidates) {
      const decoded = decodeFolderUri(rawUri);
      if (!decoded) continue;
      const name = crossPlatformBasename(decoded);
      if (name && name !== "." && name !== "/") {
        const mtime = statSync(storagePath).mtime.toISOString();
        return { projectName: name, projectPath: decoded, lastSeenAt: mtime };
      }
    }
  } catch {
    // Ignore malformed IDE storage JSON.
  }
  return {};
}

const IDE_APPDATA_STORAGE_NAMES: Readonly<Record<string, readonly string[]>> = {
  vscode: ["Code"],
  cursor: ["Cursor"],
  antigravity: ["antigravity", "Antigravity IDE"],
  copilot: ["Code"],
  cline: ["Code"],
  qoder: ["Qoder", "com.qoder.app.stable"],
  windsurf: ["Windsurf"],
  trae: ["Trae"],
  kiro: ["Kiro"],
  workbuddy: ["workbuddy-ai", "WorkBuddy AI"],
  codebuddy: ["CodeBuddy"],
  t3code: ["t3code-v2"],
};

function readClaudeProjectHint(home: string): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  const claudeJson = join(home, ".claude.json");
  const raw = readSmallTextFile(claudeJson);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { projects?: Record<string, unknown> };
      const projectPaths = Object.keys(parsed.projects ?? {}).filter((p) => p.trim().length > 1);
      const lastPath = projectPaths[projectPaths.length - 1];
      if (lastPath) {
        const cleaned = cleanPathToken(lastPath);
        return { projectName: crossPlatformBasename(cleaned) || cleaned, projectPath: cleaned };
      }
    } catch {
      // Ignore malformed .claude.json.
    }
  }
  const projectsDir = join(home, ".claude", "projects");
  if (existsSync(projectsDir)) {
    try {
      let newest: { name: string; mtimeMs: number } | null = null;
      for (const entry of readdirSync(projectsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const st = statSync(join(projectsDir, entry.name));
        if (!newest || st.mtimeMs > newest.mtimeMs) newest = { name: entry.name, mtimeMs: st.mtimeMs };
      }
      if (newest) {
        const seg = newest.name.split("-").filter(Boolean).pop() ?? newest.name;
        return { projectName: seg, lastSeenAt: new Date(newest.mtimeMs).toISOString() };
      }
    } catch {
      // Ignore permission errors.
    }
  }
  return {};
}

function readCodexProjectHint(
  home: string,
  dirName = ".codex"
): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  const historyPath = join(home, dirName, "history.jsonl");
  const raw = readSmallTextFile(historyPath);
  if (raw) {
    const lines = raw.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const obj = JSON.parse(lines[i]) as { cwd?: string; project?: string; ts?: number };
        const dir = obj.cwd ?? obj.project;
        if (typeof dir === "string" && dir.trim()) {
          const cleaned = cleanPathToken(dir);
          return {
            projectName: crossPlatformBasename(cleaned) || cleaned,
            projectPath: cleaned,
            lastSeenAt: typeof obj.ts === "number" ? new Date(obj.ts * 1000).toISOString() : undefined,
          };
        }
      } catch {
        // Skip malformed line.
      }
    }
  }
  return {};
}

function readDirJsonStateHint(
  home: string,
  dirName: string
): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  for (const fileName of ["state.json", "config.json", "workspace.json"]) {
    const filePath = join(home, dirName, fileName);
    const raw = readSmallTextFile(filePath);
    if (!raw) continue;
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const candidate = obj.cwd ?? obj.projectPath ?? obj.workspace ?? obj.project;
      if (typeof candidate === "string" && candidate.trim()) {
        const cleaned = cleanPathToken(candidate);
        return {
          projectName: crossPlatformBasename(cleaned) || cleaned,
          projectPath: cleaned,
          lastSeenAt: statSync(filePath).mtime.toISOString(),
        };
      }
    } catch {
      // Ignore invalid JSON.
    }
  }
  return {};
}

/**
 * Best-effort read-only probe of the active/recent project directory for an agent
 * from IDE `storage.json`, `~/.claude.json`, or `~/.<agent>/history.jsonl` / `state.json`.
 */
export function readAgentProjectHint(
  agentId: string,
  home: string,
  appDataDir: string | undefined = process.env.APPDATA
): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  if (agentId === "claude") return readClaudeProjectHint(home);
  if (agentId === "codex") return readCodexProjectHint(home);
  const jsonlHistoryDirs: Readonly<Record<string, string>> = {
    hermes: ".hermes",
    rocksoul: ".rocksoul",
    "subject-agent": ".thesubject",
    aider: ".aider",
    ollama: ".ollama",
  };
  const historyDir = jsonlHistoryDirs[agentId];
  if (historyDir) {
    const hit = readCodexProjectHint(home, historyDir);
    if (hit.projectName) return hit;
    return readDirJsonStateHint(home, historyDir);
  }

  const appNames = IDE_APPDATA_STORAGE_NAMES[agentId];
  if (appNames) {
    const roots = [
      ...(appDataDir ? [appDataDir] : []),
      join(home, ".config"),
      join(home, "Library", "Application Support"),
    ];
    for (const root of roots) {
      for (const appName of appNames) {
        const storagePath = join(root, appName, "User", "globalStorage", "storage.json");
        const hit = pickFolderFromStorageJson(storagePath);
        if (hit.projectName) return hit;
      }
    }
  }

  const fallbackDirs: Readonly<Record<string, string>> = {
    kiro: ".kiro",
    cline: ".cline",
    copilot: ".copilot",
    cursor: ".cursor",
    windsurf: join(".codeium", "windsurf"),
  };
  const fbDir = fallbackDirs[agentId];
  if (fbDir) {
    const hit = readCodexProjectHint(home, fbDir);
    if (hit.projectName) return hit;
    return readDirJsonStateHint(home, fbDir);
  }
  return {};
}

export const DEFAULT_HEARTBEAT_STALE_MS = 5 * 60_000;
export const DEFAULT_HEARTBEAT_OFFLINE_MS = 15 * 60_000;

function normalizeHeartbeatStatus(status: string): AgentSessionTelemetry["status"] {
  const lower = status.toLowerCase();
  if (lower === "working" || lower === "in_progress") return "working";
  if (lower === "active" || lower === "ready") return "active";
  if (lower === "waiting" || lower === "blocked") return "waiting";
  if (lower === "idle" || lower === "done") return "idle";
  if (lower === "offline" || lower === "stale" || lower === "dead") return "offline";
  return "active";
}

function evaluateHeartbeatStatus(
  rawStatus: string,
  ageMs: number,
  staleAfterMs: number,
  offlineAfterMs: number
): AgentSessionTelemetry["status"] {
  if (!Number.isFinite(ageMs) || ageMs >= offlineAfterMs) {
    return "offline";
  }
  const normalized = normalizeHeartbeatStatus(rawStatus);
  if (ageMs >= staleAfterMs && (normalized === "working" || normalized === "active")) {
    return "waiting";
  }
  return normalized;
}

function computeHeartbeatAgeMs(hb: HeartbeatRecord, explicitNowMs?: number): number {
  const recordedMs = Date.parse(hb.recorded_at);
  if (!Number.isFinite(recordedMs)) return Number.POSITIVE_INFINITY;
  if (explicitNowMs !== undefined && Number.isFinite(explicitNowMs)) {
    return explicitNowMs - recordedMs;
  }
  if (typeof hb.age_ms === "number" && Number.isFinite(hb.age_ms)) {
    return hb.age_ms;
  }
  if (hb.db_now) {
    const dbNowMs = Date.parse(hb.db_now);
    if (Number.isFinite(dbNowMs)) return dbNowMs - recordedMs;
  }
  return Date.now() - recordedMs;
}

function matchAdapterByRuntime(
  runtime: string,
  adapters: readonly AgentAdapterSpec[]
): AgentAdapterSpec | undefined {
  const needle = runtime.toLowerCase();
  return adapters.find(
    (a) =>
      a.id.toLowerCase() === needle ||
      a.name.toLowerCase().includes(needle) ||
      a.processNeedles.some((p) => needle.includes(p.toLowerCase()))
  );
}

function extractTaskCode(taskUrn: string): string | undefined {
  const part = taskUrn.split("/").pop()?.trim();
  if (!part) return undefined;
  return part;
}

/** Convert active TaskOS heartbeats and leases into unified AgentSessionTelemetry records. */
export function correlateHeartbeatAndLeaseSessions(opts: {
  readonly heartbeats: readonly HeartbeatRecord[];
  readonly leases: readonly ActiveLease[];
  readonly adapters: readonly AgentAdapterSpec[];
  readonly repoRoot: string;
  readonly nowIso?: string;
  readonly staleAfterMs?: number;
  readonly offlineAfterMs?: number;
}): AgentSessionTelemetry[] {
  const projectName = crossPlatformBasename(opts.repoRoot) || opts.repoRoot;
  const byKey = new Map<string, AgentSessionTelemetry>();
  const explicitNowMs =
    opts.nowIso !== undefined ? Date.parse(canonicalUtcIso(opts.nowIso)) : undefined;
  const refNowMs = explicitNowMs ?? Date.now();
  const staleAfterMs = opts.staleAfterMs ?? DEFAULT_HEARTBEAT_STALE_MS;
  const offlineAfterMs = opts.offlineAfterMs ?? DEFAULT_HEARTBEAT_OFFLINE_MS;

  for (const hb of opts.heartbeats) {
    const adapter = matchAdapterByRuntime(hb.agent_runtime, opts.adapters);
    const agentId = adapter?.id ?? hb.agent_runtime.toLowerCase();
    const key = `${agentId}::${hb.session_id}`;
    const existing = byKey.get(key);
    if (existing) {
      const existingMs = Date.parse(existing.lastSeenAt);
      const nextMs = Date.parse(hb.recorded_at);
      if (Number.isFinite(existingMs) && (!Number.isFinite(nextMs) || nextMs <= existingMs)) {
        continue;
      }
    }

    const ageMs = computeHeartbeatAgeMs(hb, explicitNowMs);
    const status = evaluateHeartbeatStatus(hb.status, ageMs, staleAfterMs, offlineAfterMs);

    byKey.set(key, {
      id: `hb:${key}`,
      agentId,
      agentName: adapter?.name ?? hb.agent_runtime,
      category: adapter?.category ?? "cli",
      sessionId: hb.session_id,
      status,
      model: hb.model_tier || undefined,
      projectName,
      projectPath: opts.repoRoot,
      taskCode: extractTaskCode(hb.task_urn),
      source: "heartbeat",
      lastSeenAt: canonicalUtcIso(hb.recorded_at),
    });
  }

  for (const lease of opts.leases) {
    const adapter = matchAdapterByRuntime(lease.agentRuntime, opts.adapters);
    const agentId = adapter?.id ?? lease.agentRuntime.toLowerCase();
    const key = `${agentId}::${lease.sessionId}`;
    const existing = byKey.get(key);
    const taskCode = extractTaskCode(lease.taskUrn);
    const leaseExpired =
      explicitNowMs === undefined && typeof lease.ttlRemainingMs === "number"
        ? lease.ttlRemainingMs <= 0
        : Date.parse(lease.expiresAt) <= refNowMs;

    if (existing) {
      byKey.set(key, {
        ...existing,
        taskCode: existing.taskCode ?? taskCode,
        model: existing.model ?? (lease.modelTier || undefined),
        startedAt: existing.startedAt ?? lease.acquiredAt,
      });
      continue;
    }

    byKey.set(key, {
      id: `lease:${key}`,
      agentId,
      agentName: adapter?.name ?? lease.agentRuntime,
      category: adapter?.category ?? "cli",
      sessionId: lease.sessionId,
      status: leaseExpired ? "offline" : "working",
      model: lease.modelTier || undefined,
      projectName,
      projectPath: opts.repoRoot,
      taskCode,
      source: "lease",
      startedAt: lease.acquiredAt,
      lastSeenAt: canonicalUtcIso(lease.renewedAt || lease.acquiredAt),
    });
  }

  return [...byKey.values()];
}

const RAW_PROCESS_CACHE_TTL_MS = 5000;
let cachedRawProcesses: { expiresAt: number; data: RawProcessEntry[] } | null = null;
let inFlightRawProcesses: Promise<RawProcessEntry[]> | null = null;

async function fetchRawProcesses(): Promise<RawProcessEntry[]> {
  try {
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n='StartTime';e={if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') }}} | ConvertTo-Json -Compress",
        ],
        { timeout: PROCESS_INSPECT_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsed = JSON.parse(trimmed) as WinCimRow | WinCimRow[];
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .filter((p) => typeof p.ProcessId === "number" && typeof p.Name === "string")
        .map((p) => ({
          pid: p.ProcessId!,
          ppid: typeof p.ParentProcessId === "number" ? p.ParentProcessId : undefined,
          processStartTime: typeof p.StartTime === "string" && p.StartTime ? p.StartTime : undefined,
          name: p.Name!,
          commandLine: typeof p.CommandLine === "string" ? p.CommandLine : "",
        }));
    }

    const { stdout } = await execFileAsync("ps", ["-eo", "pid=,ppid=,lstart=,comm=,args="], {
      timeout: PROCESS_INSPECT_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    return parsePosixPsOutput(stdout);
  } catch {
    return [];
  }
}

interface WinCimRow {
  ProcessId?: number;
  ParentProcessId?: number;
  Name?: string;
  CommandLine?: string | null;
  StartTime?: string | null;
}

/** Parse `ps -eo pid=,ppid=,lstart=,comm=,args=` output (lstart is 5 whitespace tokens). */
export function parsePosixPsOutput(stdout: string): RawProcessEntry[] {
  const out: RawProcessEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(\S+)\s*(.*)$/.exec(
      line.trim()
    );
    if (!m) continue;
    const startMs = Date.parse(m[3] ?? "");
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      processStartTime: Number.isFinite(startMs) ? new Date(startMs).toISOString() : undefined,
      name: m[4] ?? "",
      commandLine: m[5] ?? "",
    });
  }
  return out;
}

/** Best-effort process cwd: `/proc/<pid>/cwd` on Linux, `lsof` on other POSIX, undefined on Windows. */
export async function readProcessCwd(pid: number): Promise<string | undefined> {
  try {
    if (process.platform === "win32") return undefined;
    if (process.platform === "linux") {
      return readlinkSync(`/proc/${pid}/cwd`);
    }
    const { stdout } = await execFileAsync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      timeout: 800,
    });
    const line = stdout.split(/\r?\n/).find((l) => l.startsWith("n"));
    return line ? line.slice(1) : undefined;
  } catch {
    return undefined;
  }
}

async function listRawProcesses(): Promise<RawProcessEntry[]> {
  if (cachedRawProcesses && Date.now() < cachedRawProcesses.expiresAt) {
    return cachedRawProcesses.data;
  }
  if (inFlightRawProcesses) {
    return inFlightRawProcesses;
  }
  inFlightRawProcesses = fetchRawProcesses()
    .then((data) => {
      cachedRawProcesses = { expiresAt: Date.now() + RAW_PROCESS_CACHE_TTL_MS, data };
      return data;
    })
    .finally(() => {
      inFlightRawProcesses = null;
    });
  return inFlightRawProcesses;
}

const LAUNCHER_RUNTIME_RE =
  /^(?:node|bun|deno|python\d*(?:\.\d+)?|uv|npx|tsx|ts-node|bash|sh|zsh|cmd|powershell|pwsh|electron|language_server[^.]*)(?:\.exe)?$/i;

/**
 * Classify a raw OS process to an adapter using strict word-boundary matching.
 * Checks `proc.name` first, then the executable token (`tokens[0]`), and only inspects
 * full command-line tokens for known runtime launchers or Antigravity LanguageServer.
 */
export function findMatchingAdapter(
  proc: RawProcessEntry,
  adapters: readonly AgentAdapterSpec[]
): AgentAdapterSpec | undefined {
  // 1. Prefer matching the executable name first so unrelated args don't misclassify.
  for (const adapter of adapters) {
    if (adapter.processNeedles.length === 0) continue;
    if (adapter.processNeedles.some((needle) => matchesProcessNeedle(proc.name, needle))) {
      return adapter;
    }
  }

  const tokens = tokenizeCommandLine(proc.commandLine);
  const execToken = tokens[0] ?? "";
  if (execToken) {
    for (const adapter of adapters) {
      if (adapter.processNeedles.length === 0) continue;
      if (adapter.processNeedles.some((needle) => matchesProcessNeedle(execToken, needle))) {
        return adapter;
      }
    }
  }

  const procBase = crossPlatformBasename(proc.name || execToken);
  const isLauncher = LAUNCHER_RUNTIME_RE.test(procBase);
  if (isLauncher && proc.commandLine) {
    for (const adapter of adapters) {
      if (adapter.processNeedles.length === 0) continue;
      // Skip ultra-generic needles on full command line to avoid false positives.
      if (adapter.id === "vscode" || adapter.id === "subject-agent") continue;
      if (
        adapter.processNeedles.some(
          (needle) => needle.length >= 4 && matchesProcessNeedle(proc.commandLine, needle)
        )
      ) {
        return adapter;
      }
    }
  }

  return undefined;
}

function buildProcessSession(
  proc: RawProcessEntry,
  adapter: AgentAdapterSpec,
  now: string,
  knownRepoNames: readonly string[],
  resolvedCwd: string | undefined,
  processCount = 1
): AgentSessionTelemetry {
  const model = parseModelFromCommandLine(proc.commandLine);
  const cmdProject = parseProjectFromCommandLine(proc.commandLine, knownRepoNames);
  const cwdCleaned = resolvedCwd ? cleanPathToken(resolvedCwd) : undefined;
  const cwdName = cwdCleaned ? crossPlatformBasename(cwdCleaned) : undefined;
  const projectPath = cmdProject.projectPath ?? cwdCleaned;
  const projectName = cmdProject.projectName ?? (cwdName && cwdName !== "." && cwdName !== "/" ? cwdName : undefined);

  return {
    id: `proc:${adapter.id}:${proc.pid}`,
    agentId: adapter.id,
    agentName: adapter.name,
    category: adapter.category,
    sessionId: `pid-${proc.pid}`,
    status: "active",
    model,
    projectName,
    projectPath,
    pid: proc.pid,
    ppid: proc.ppid,
    processStartTime: proc.processStartTime,
    cwd: cwdCleaned,
    commandLine: proc.commandLine ? redactCommandLineSecrets(proc.commandLine) : undefined,
    processCount,
    source: "process",
    lastSeenAt: now,
  };
}

/**
 * Inspect running OS processes to detect active coding agent sessions with model & project metadata.
 * Live OS sessions are keyed by `pid` (never collapsed across parallel sessions on the same project).
 * Electron IDE children are rolled up into their parent only when `parent.processStartTime <= child.processStartTime`.
 */
export async function inspectRunningAgentProcesses(
  adapters: readonly AgentAdapterSpec[],
  knownRepoNames: readonly string[] = [],
  options?: {
    readonly processes?: readonly RawProcessEntry[];
    readonly resolveCwd?: (pid: number) => Promise<string | undefined>;
  }
): Promise<AgentSessionTelemetry[]> {
  const procs = options?.processes ? [...options.processes] : await listRawProcesses();
  if (procs.length === 0) return [];

  const matched: { proc: RawProcessEntry; adapter: AgentAdapterSpec }[] = [];
  for (const proc of procs) {
    const adapter = findMatchingAdapter(proc, adapters);
    if (adapter) matched.push({ proc, adapter });
  }
  if (matched.length === 0) return [];

  const cwdResolver = options?.resolveCwd ?? readProcessCwd;
  const cwdByPid = new Map<number, string | undefined>();
  await Promise.all(
    matched.map(async ({ proc }) => {
      const cwd = proc.cwd ?? (await cwdResolver(proc.pid));
      cwdByPid.set(proc.pid, cwd);
    })
  );

  // Group Electron IDE helper processes under their root PID per adapter (start-time guarded).
  const ideByAdapter = new Map<string, RawProcessEntry[]>();
  const standalone: { proc: RawProcessEntry; adapter: AgentAdapterSpec }[] = [];
  for (const item of matched) {
    if (item.adapter.category === "ide") {
      const bucket = ideByAdapter.get(item.adapter.id) ?? [];
      bucket.push(item.proc);
      ideByAdapter.set(item.adapter.id, bucket);
    } else {
      standalone.push(item);
    }
  }

  const now = new Date().toISOString();
  const sessions: AgentSessionTelemetry[] = [];

  for (const { proc, adapter } of standalone) {
    sessions.push(buildProcessSession(proc, adapter, now, knownRepoNames, cwdByPid.get(proc.pid), 1));
  }

  const adapterById = new Map(adapters.map((a) => [a.id, a] as const));
  for (const [adapterId, adapterProcs] of ideByAdapter) {
    const adapter = adapterById.get(adapterId);
    if (!adapter) continue;
    const roots = resolveProcessRoots(adapterProcs);
    const byRoot = new Map<number, RawProcessEntry[]>();
    for (const p of adapterProcs) {
      const rootPid = roots.get(p.pid) ?? p.pid;
      const group = byRoot.get(rootPid) ?? [];
      group.push(p);
      byRoot.set(rootPid, group);
    }
    for (const [rootPid, group] of byRoot) {
      const rootProc = group.find((p) => p.pid === rootPid) ?? group[0];
      let session = buildProcessSession(
        rootProc,
        adapter,
        now,
        knownRepoNames,
        cwdByPid.get(rootProc.pid),
        group.length
      );
      for (const child of group) {
        if (child.pid === rootProc.pid) continue;
        const childSession = buildProcessSession(child, adapter, now, knownRepoNames, cwdByPid.get(child.pid), 1);
        session = {
          ...session,
          model: session.model ?? childSession.model,
          projectName: session.projectName ?? childSession.projectName,
          projectPath: session.projectPath ?? childSession.projectPath,
          cwd: session.cwd ?? childSession.cwd,
        };
      }
      sessions.push(session);
    }
  }

  return sessions;
}

function sortEcosystemEntries(entries: readonly AgentEcosystemEntry[]): AgentEcosystemEntry[] {
  return [...entries].sort((a, b) => {
    const aRank = a.running ? 0 : a.installed ? 1 : 2;
    const bRank = b.running ? 0 : b.installed ? 1 : 2;
    if (aRank !== bRank) return aRank - bRank;
    const aSessions = a.activeSessions?.length ?? 0;
    const bSessions = b.activeSessions?.length ?? 0;
    if (aSessions !== bSessions) return bSessions - aSessions;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Collect unified coding-agent telemetry across OS processes, config hints, heartbeats, and leases,
 * enriching and sorting the ecosystem entries (Live -> Installed -> Absent).
 */
export async function collectAgentTelemetry(opts: {
  readonly ecosystem: readonly AgentEcosystemEntry[];
  readonly heartbeats: readonly HeartbeatRecord[];
  readonly leases: readonly ActiveLease[];
  readonly repoRoot: string;
  readonly home?: string;
  readonly knownRepoNames?: readonly string[];
  readonly processSessions?: readonly AgentSessionTelemetry[];
}): Promise<{
  readonly sessions: AgentSessionTelemetry[];
  readonly ecosystem: AgentEcosystemEntry[];
}> {
  const home = opts.home ?? homedir();
  const adapters = discoverDynamicAgentAdapters(home, BUILTIN_AGENT_ADAPTERS);
  const repoNames = opts.knownRepoNames ?? (opts.repoRoot ? [crossPlatformBasename(opts.repoRoot)] : []);

  const ollamaInEcosystem = opts.ecosystem.some((e) => e.id === "ollama" && (e.running || e.installed));
  const [procSessions, taskSessions, ollamaLiveModel] = await Promise.all([
    opts.processSessions !== undefined
      ? Promise.resolve([...opts.processSessions])
      : inspectRunningAgentProcesses(adapters, repoNames),
    Promise.resolve(
      correlateHeartbeatAndLeaseSessions({
        heartbeats: opts.heartbeats,
        leases: opts.leases,
        adapters,
        repoRoot: opts.repoRoot,
      })
    ),
    ollamaInEcosystem ? probeOllamaLoadedModel() : Promise.resolve(undefined),
  ]);

  const modelHintCache = new Map<string, string | undefined>();
  const getHint = (agentId: string): string | undefined => {
    if (!modelHintCache.has(agentId)) {
      const hint =
        agentId === "ollama"
          ? ollamaLiveModel ?? readAgentModelHint(agentId, home)
          : readAgentModelHint(agentId, home);
      modelHintCache.set(agentId, hint);
    }
    return modelHintCache.get(agentId);
  };

  const projectHintCache = new Map<string, { projectName?: string; projectPath?: string }>();
  const getProjectHint = (agentId: string): { projectName?: string; projectPath?: string } => {
    if (!projectHintCache.has(agentId)) {
      projectHintCache.set(agentId, readAgentProjectHint(agentId, home));
    }
    return projectHintCache.get(agentId)!;
  };

  const merged: AgentSessionTelemetry[] = [];
  const idxByPid = new Map<number, number>();
  const idxBySid = new Map<string, number>();

  for (const rawSession of [...taskSessions, ...procSessions]) {
    const pHint = rawSession.projectName ? {} : getProjectHint(rawSession.agentId);
    const enrichedSession: AgentSessionTelemetry = {
      ...rawSession,
      model: rawSession.model ?? getHint(rawSession.agentId),
      projectName: rawSession.projectName ?? pHint.projectName,
      projectPath: rawSession.projectPath ?? pHint.projectPath,
      commandLine: rawSession.commandLine ? redactCommandLineSecrets(rawSession.commandLine) : undefined,
    };
    const sidKey = `${enrichedSession.agentId}::${enrichedSession.sessionId}`;
    let existingIdx =
      enrichedSession.pid !== undefined ? idxByPid.get(enrichedSession.pid) : undefined;
    if (existingIdx === undefined) {
      const sidMatchIdx = idxBySid.get(sidKey);
      const sidCandidate = sidMatchIdx !== undefined ? merged[sidMatchIdx] : undefined;
      if (
        sidMatchIdx !== undefined &&
        sidCandidate !== undefined &&
        (enrichedSession.pid === undefined ||
          sidCandidate.pid === undefined ||
          sidCandidate.pid === enrichedSession.pid)
      ) {
        existingIdx = sidMatchIdx;
      }
    }

    if (existingIdx === undefined) {
      const idx = merged.length;
      merged.push(enrichedSession);
      if (enrichedSession.pid !== undefined) idxByPid.set(enrichedSession.pid, idx);
      idxBySid.set(sidKey, idx);
      continue;
    }

    const prev = merged[existingIdx];
    const prevMs = Date.parse(prev.lastSeenAt);
    const nextMs = Date.parse(enrichedSession.lastSeenAt);
    const preferNext = Number.isFinite(nextMs) && (!Number.isFinite(prevMs) || nextMs >= prevMs);
    const nextRecord: AgentSessionTelemetry = {
      ...prev,
      ...(preferNext ? { status: enrichedSession.status, lastSeenAt: enrichedSession.lastSeenAt } : {}),
      model: prev.model ?? enrichedSession.model,
      projectName: prev.projectName ?? enrichedSession.projectName,
      projectPath: prev.projectPath ?? enrichedSession.projectPath,
      pid: prev.pid ?? enrichedSession.pid,
      ppid: prev.ppid ?? enrichedSession.ppid,
      processStartTime: prev.processStartTime ?? enrichedSession.processStartTime,
      cwd: prev.cwd ?? enrichedSession.cwd,
      commandLine: prev.commandLine ?? enrichedSession.commandLine,
      processCount: prev.processCount ?? enrichedSession.processCount,
      taskCode: prev.taskCode ?? enrichedSession.taskCode,
      startedAt: prev.startedAt ?? enrichedSession.startedAt,
    };
    merged[existingIdx] = nextRecord;
    if (nextRecord.pid !== undefined) idxByPid.set(nextRecord.pid, existingIdx);
    idxBySid.set(sidKey, existingIdx);
  }

  const sessionsByAgent = new Map<string, AgentSessionTelemetry[]>();
  for (const session of merged) {
    const bucket = sessionsByAgent.get(session.agentId) ?? [];
    bucket.push(session);
    sessionsByAgent.set(session.agentId, bucket);
  }

  const enriched = opts.ecosystem.map((entry): AgentEcosystemEntry => {
    const agentSessions = sessionsByAgent.get(entry.id) ?? [];
    const activeModel =
      agentSessions.find((s) => Boolean(s.model))?.model ??
      (entry.installed ? getHint(entry.id) : undefined);
    const activeProjects = [
      ...new Set(agentSessions.map((s) => s.projectName).filter((p): p is string => Boolean(p))),
    ];
    const lastActivityAt = agentSessions.reduce<string | undefined>((latest, s) => {
      if (!latest) return s.lastSeenAt;
      const latestMs = Date.parse(latest);
      const nextMs = Date.parse(s.lastSeenAt);
      if (!Number.isFinite(latestMs)) return s.lastSeenAt;
      if (!Number.isFinite(nextMs)) return latest;
      return nextMs > latestMs ? s.lastSeenAt : latest;
    }, undefined);
    const totalProcCount = agentSessions.reduce((acc, s) => acc + (s.processCount ?? (s.pid ? 1 : 0)), 0);
    const running = entry.running || agentSessions.some((s) => s.status === "working" || s.status === "active");

    return {
      ...entry,
      running,
      processCount: Math.max(entry.processCount, totalProcCount),
      activeSessions: agentSessions,
      activeModel,
      activeProjects,
      lastActivityAt,
    };
  });

  return {
    sessions: merged,
    ecosystem: sortEcosystemEntries(enriched),
  };
}
