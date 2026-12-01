/**
 * Universal Coding Agent Telemetry Collector.
 * Extracts live session telemetry (agent, sessionId, model, project, status, PID)
 * across running processes, local agent config hints, TaskOS heartbeats, and leases.
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { HeartbeatRecord } from "../cli-ops.js";
import type { ActiveLease } from "../runner/lease-manager.js";
import { BUILTIN_AGENT_ADAPTERS } from "./builtin-adapters.js";
import { discoverDynamicAgentAdapters } from "./detector.js";
import type {
  AgentAdapterSpec,
  AgentEcosystemEntry,
  AgentSessionTelemetry,
} from "./ecosystem-types.js";

const execFileAsync = promisify(execFile);
const MAX_CONFIG_BYTES = 256 * 1024;
const PROCESS_INSPECT_TIMEOUT_MS = 1800;

interface RawProcessEntry {
  readonly pid: number;
  readonly name: string;
  readonly commandLine: string;
}

/** Extract `--model <val>`, `--model=<val>`, or `-m <val>` from a CLI command line. */
export function parseModelFromCommandLine(cmdLine: string): string | undefined {
  if (!cmdLine) return undefined;
  const match = cmdLine.match(/(?:^|\s)(?:--model(?:=|\s+)|-m\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/i);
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

  const flagMatch = cmdLine.match(
    /(?:^|\s)(?:--repo|--cwd|--project|--workspace|--dir)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/i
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
    const repoMatch = cmdLine.match(
      new RegExp(`([a-zA-Z]:\\\\[^"\\r\\n]*?\\\\${escaped}|\\/[^"\\s]*\\/${escaped})(?=[\\s"\\\\/]|$)`, "i")
    );
    if (repoMatch?.[1]) {
      const cleaned = cleanPathToken(repoMatch[1]);
      return { projectName: crossPlatformBasename(cleaned) || repoName, projectPath: cleaned };
    }
  }

  const genericRepoMatch = cmdLine.match(
    /([a-zA-Z]:\\(?:repo|repos|projects|workspace|workspaces)\\([^\\\s"']+)|\/(?:repo|repos|projects|workspace|workspaces)\/([^/\s"']+))/i
  );
  if (genericRepoMatch?.[1]) {
    const cleaned = cleanPathToken(genericRepoMatch[1]);
    const name = genericRepoMatch[2] ?? genericRepoMatch[3] ?? crossPlatformBasename(cleaned);
    if (name) return { projectName: name, projectPath: cleaned };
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
  const match = raw.match(/^\s*model\s*=\s*["']([^"']+)["']/m);
  return match?.[1]?.trim() || undefined;
}

/** Read a best-effort configured model hint from local agent config files or environment. */
export function readAgentModelHint(agentId: string, home: string): string | undefined {
  if (agentId === "magpie") {
    return process.env.TASKOS_AI_MODEL?.trim() || "group/never-stuck";
  }
  if (agentId === "claude") {
    return extractJsonModel(join(home, ".claude", "settings.json"), ["model", "defaultModel"]);
  }
  if (agentId === "codex") {
    return extractTomlModel(join(home, ".codex", "config.toml"));
  }
  if (agentId === "gemini") {
    return extractJsonModel(join(home, ".gemini", "settings.json"), ["model", "selectedModel"]);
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
  gemini: ["antigravity", "Antigravity IDE"],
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

function readCodexProjectHint(home: string): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  const historyPath = join(home, ".codex", "history.jsonl");
  const raw = readSmallTextFile(historyPath);
  if (raw) {
    const lines = raw.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const obj = JSON.parse(lines[i]!) as { cwd?: string; project?: string; ts?: number };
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

/**
 * Best-effort read-only probe of the active/recent project directory for an agent
 * from IDE `storage.json`, `~/.claude.json`, or `~/.codex/history.jsonl`.
 */
export function readAgentProjectHint(
  agentId: string,
  home: string,
  appDataDir: string | undefined = process.env.APPDATA
): { projectName?: string; projectPath?: string; lastSeenAt?: string } {
  if (agentId === "claude") return readClaudeProjectHint(home);
  if (agentId === "codex") return readCodexProjectHint(home);

  const appNames = IDE_APPDATA_STORAGE_NAMES[agentId];
  if (appNames && appDataDir) {
    for (const appName of appNames) {
      const storagePath = join(appDataDir, appName, "User", "globalStorage", "storage.json");
      const hit = pickFolderFromStorageJson(storagePath);
      if (hit.projectName) return hit;
    }
  }
  return {};
}

function normalizeHeartbeatStatus(status: string): AgentSessionTelemetry["status"] {
  const lower = status.toLowerCase();
  if (lower === "working" || lower === "in_progress") return "working";
  if (lower === "active" || lower === "ready") return "active";
  if (lower === "waiting" || lower === "blocked") return "waiting";
  if (lower === "idle" || lower === "done") return "idle";
  return "active";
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
  const part = taskUrn.split("/").pop();
  return part && part.trim() ? part.trim() : undefined;
}

/** Convert active TaskOS heartbeats and leases into unified AgentSessionTelemetry records. */
export function correlateHeartbeatAndLeaseSessions(opts: {
  readonly heartbeats: readonly HeartbeatRecord[];
  readonly leases: readonly ActiveLease[];
  readonly adapters: readonly AgentAdapterSpec[];
  readonly repoRoot: string;
}): AgentSessionTelemetry[] {
  const projectName = crossPlatformBasename(opts.repoRoot) || opts.repoRoot;
  const byKey = new Map<string, AgentSessionTelemetry>();

  for (const hb of opts.heartbeats) {
    const adapter = matchAdapterByRuntime(hb.agent_runtime, opts.adapters);
    const agentId = adapter?.id ?? hb.agent_runtime.toLowerCase();
    const key = `${agentId}::${hb.session_id}`;
    if (byKey.has(key)) continue;

    byKey.set(key, {
      id: `hb:${key}`,
      agentId,
      agentName: adapter?.name ?? hb.agent_runtime,
      category: adapter?.category ?? "cli",
      sessionId: hb.session_id,
      status: normalizeHeartbeatStatus(hb.status),
      model: hb.model_tier || undefined,
      projectName,
      projectPath: opts.repoRoot,
      taskCode: extractTaskCode(hb.task_urn),
      source: "heartbeat",
      lastSeenAt: hb.recorded_at,
    });
  }

  for (const lease of opts.leases) {
    const adapter = matchAdapterByRuntime(lease.agentRuntime, opts.adapters);
    const agentId = adapter?.id ?? lease.agentRuntime.toLowerCase();
    const key = `${agentId}::${lease.sessionId}`;
    const existing = byKey.get(key);
    const taskCode = extractTaskCode(lease.taskUrn);

    if (existing) {
      byKey.set(key, {
        ...existing,
        taskCode: existing.taskCode ?? taskCode,
        model: existing.model ?? (lease.modelTier || undefined),
      });
      continue;
    }

    byKey.set(key, {
      id: `lease:${key}`,
      agentId,
      agentName: adapter?.name ?? lease.agentRuntime,
      category: adapter?.category ?? "cli",
      sessionId: lease.sessionId,
      status: "working",
      model: lease.modelTier || undefined,
      projectName,
      projectPath: opts.repoRoot,
      taskCode,
      source: "lease",
      startedAt: lease.acquiredAt,
      lastSeenAt: lease.renewedAt || lease.acquiredAt,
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
          "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress",
        ],
        { timeout: PROCESS_INSPECT_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsed = JSON.parse(trimmed) as
        | { ProcessId?: number; Name?: string; CommandLine?: string | null }
        | { ProcessId?: number; Name?: string; CommandLine?: string | null }[];
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .filter((p) => typeof p.ProcessId === "number" && typeof p.Name === "string")
        .map((p) => ({
          pid: p.ProcessId as number,
          name: p.Name as string,
          commandLine: typeof p.CommandLine === "string" ? p.CommandLine : "",
        }));
    }

    const { stdout } = await execFileAsync("ps", ["-eo", "pid=,comm=,args="], {
      timeout: PROCESS_INSPECT_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    const out: RawProcessEntry[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\s+(\S+)\s*(.*)$/);
      if (!m) continue;
      out.push({ pid: Number(m[1]), name: m[2], commandLine: m[3] ?? "" });
    }
    return out;
  } catch {
    return [];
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

function findMatchingAdapter(
  proc: RawProcessEntry,
  adapters: readonly AgentAdapterSpec[]
): AgentAdapterSpec | undefined {
  const procName = proc.name.toLowerCase();
  const cmdLower = proc.commandLine.toLowerCase();

  // Prefer matching the executable name first so unrelated args don't misclassify.
  for (const adapter of adapters) {
    if (adapter.processNeedles.length === 0) continue;
    if (adapter.processNeedles.some((needle) => procName.includes(needle.toLowerCase()))) {
      return adapter;
    }
  }

  for (const adapter of adapters) {
    if (adapter.processNeedles.length === 0) continue;
    // Skip ultra-generic needles on full command line to avoid false positives.
    if (adapter.id === "vscode") continue;
    if (adapter.processNeedles.some((needle) => needle.length >= 4 && cmdLower.includes(needle.toLowerCase()))) {
      return adapter;
    }
  }

  return undefined;
}

/** Inspect running OS processes to detect active coding agent sessions with model & project metadata. */
export async function inspectRunningAgentProcesses(
  adapters: readonly AgentAdapterSpec[],
  knownRepoNames: readonly string[] = []
): Promise<AgentSessionTelemetry[]> {
  const procs = await listRawProcesses();
  if (procs.length === 0) return [];

  const now = new Date().toISOString();
  const grouped = new Map<string, AgentSessionTelemetry>();

  for (const proc of procs) {
    const adapter = findMatchingAdapter(proc, adapters);
    if (!adapter) continue;

    const model = parseModelFromCommandLine(proc.commandLine);
    const { projectName, projectPath } = parseProjectFromCommandLine(proc.commandLine, knownRepoNames);
    const dedupeKey = `${adapter.id}::${projectName ?? ""}`;
    const existing = grouped.get(dedupeKey);

    if (existing) {
      grouped.set(dedupeKey, {
        ...existing,
        model: existing.model ?? model,
        projectPath: existing.projectPath ?? projectPath,
        processCount: (existing.processCount ?? 1) + 1,
      });
      continue;
    }

    grouped.set(dedupeKey, {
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
      processCount: 1,
      source: "process",
      lastSeenAt: now,
    });
  }

  return [...grouped.values()];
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

  const [procSessions, taskSessions] = await Promise.all([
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
  ]);

  const modelHintCache = new Map<string, string | undefined>();
  const getHint = (agentId: string): string | undefined => {
    if (!modelHintCache.has(agentId)) {
      modelHintCache.set(agentId, readAgentModelHint(agentId, home));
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

  const merged = [...taskSessions, ...procSessions].map((session) => {
    const pHint = session.projectName ? {} : getProjectHint(session.agentId);
    return {
      ...session,
      model: session.model ?? getHint(session.agentId),
      projectName: session.projectName ?? pHint.projectName,
      projectPath: session.projectPath ?? pHint.projectPath,
    };
  });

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
      return s.lastSeenAt > latest ? s.lastSeenAt : latest;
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
