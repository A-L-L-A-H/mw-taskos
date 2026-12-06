/**
 * Cross-Project Global Mesh Store (`~/.plan-taskos/mesh.sqlite`).
 *
 * Provides shared session presence and cross-repo/cross-agent chat channels so
 * coding agents across folders (Antigravity, Magpie, Claude Code, Codex, The Subject)
 * can discover active file locks and exchange @mention handoffs.
 */

import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { NodeSqliteBrainStore } from "../brain/sqlite-store.js";
import { DEFAULT_POLICY } from "../core/policy.js";
import { dispatchMeshPush } from "./push-dispatcher.js";

export type MeshPresenceStatus = "working" | "idle" | "waiting" | "offline";

export type MeshLiveness = "alive" | "stale" | "offline";

export interface MeshPresenceEntry {
  readonly sessionId: string;
  readonly agent: string;
  readonly runtime: string;
  readonly repoRoot: string;
  readonly repoName: string;
  readonly branch: string;
  readonly status: MeshPresenceStatus;
  readonly activeFiles: readonly string[];
  readonly taskUrn: string;
  readonly lastSeenAt: string;
  readonly pid: number | null;
  readonly processStartTime: string;
  readonly hostId: string;
  readonly parentSession: string;
  readonly depth: number;
  readonly ttlSec: number;
  /** Computed in `listMeshPresence` (defaults to `alive` for freshly announced rows). */
  readonly liveness: MeshLiveness;
}

export interface MeshAnnounceInput {
  readonly sessionId: string;
  readonly agent: string;
  readonly runtime?: string;
  readonly repoRoot: string;
  readonly branch?: string;
  readonly status?: MeshPresenceStatus;
  readonly activeFiles?: readonly string[];
  readonly taskUrn?: string;
  readonly nowIso?: string;
  readonly pid?: number | null;
  readonly processStartTime?: string;
  readonly hostId?: string;
  readonly parentSession?: string;
  readonly depth?: number;
  readonly ttlSec?: number;
}

export interface MeshMessageRecord {
  readonly seq: number;
  readonly channel: string;
  readonly fromSession: string;
  readonly fromAgent: string;
  readonly fromRepo: string;
  readonly mentions: readonly string[];
  readonly text: string;
  readonly createdAt: string;
}

export interface MeshPostInput {
  readonly channel?: string;
  readonly fromSession: string;
  readonly fromAgent: string;
  readonly fromRepo: string;
  readonly text: string;
  readonly nowIso?: string;
  readonly skipPush?: boolean;
}

export function defaultMeshDbPath(): string {
  return join(homedir(), ".plan-taskos", "mesh.sqlite");
}

function initializeMeshSchema(store: NodeSqliteBrainStore): void {
  store.exec(`
    CREATE TABLE IF NOT EXISTS mesh_presence (
      session_id   TEXT PRIMARY KEY,
      agent        TEXT NOT NULL,
      runtime      TEXT NOT NULL DEFAULT 'unknown',
      repo_root    TEXT NOT NULL,
      repo_name    TEXT NOT NULL,
      branch       TEXT NOT NULL DEFAULT '',
      status       TEXT NOT NULL DEFAULT 'working',
      active_files TEXT NOT NULL DEFAULT '[]',
      task_urn     TEXT NOT NULL DEFAULT '',
      last_seen_at TEXT NOT NULL,
      pid          INTEGER,
      process_start_time TEXT DEFAULT '',
      host_id      TEXT DEFAULT '',
      parent_session TEXT DEFAULT '',
      depth        INTEGER DEFAULT 0,
      ttl_sec      INTEGER DEFAULT 900
    );

    CREATE INDEX IF NOT EXISTS idx_mesh_presence_repo ON mesh_presence(repo_root);
    CREATE INDEX IF NOT EXISTS idx_mesh_presence_seen ON mesh_presence(last_seen_at);

    CREATE TABLE IF NOT EXISTS mesh_messages (
      seq          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel      TEXT NOT NULL DEFAULT 'global',
      from_session TEXT NOT NULL,
      from_agent   TEXT NOT NULL,
      from_repo    TEXT NOT NULL,
      mentions     TEXT NOT NULL DEFAULT '[]',
      text         TEXT NOT NULL,
      created_at   TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mesh_messages_channel ON mesh_messages(channel, seq);

    CREATE TABLE IF NOT EXISTS mesh_push_targets (
      target_id    TEXT PRIMARY KEY,
      agent        TEXT NOT NULL,
      kind         TEXT NOT NULL,
      endpoint     TEXT NOT NULL,
      headers_json TEXT NOT NULL DEFAULT '{}',
      events_json  TEXT NOT NULL DEFAULT '["mention","job_done"]',
      created_at   TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mesh_push_agent ON mesh_push_targets(agent);
  `);
  for (const [col, decl] of MESH_PRESENCE_MIGRATION_COLUMNS) {
    try {
      store.exec(`ALTER TABLE mesh_presence ADD COLUMN ${col} ${decl};`);
    } catch {
      // Column already exists.
    }
  }
}

const MESH_PRESENCE_MIGRATION_COLUMNS: readonly (readonly [string, string])[] = [
  ["pid", "INTEGER"],
  ["process_start_time", "TEXT DEFAULT ''"],
  ["host_id", "TEXT DEFAULT ''"],
  ["parent_session", "TEXT DEFAULT ''"],
  ["depth", "INTEGER DEFAULT 0"],
  ["ttl_sec", "INTEGER DEFAULT 900"],
];

export async function withMeshStore<T>(
  fn: (store: NodeSqliteBrainStore) => Promise<T> | T,
  meshDbPath = defaultMeshDbPath(),
): Promise<T> {
  const store = new NodeSqliteBrainStore(meshDbPath);
  await store.ensureDb();
  try {
    initializeMeshSchema(store);
    return await fn(store);
  } finally {
    store.close();
  }
}

export function parseMentions(text: string): string[] {
  const found = new Set<string>();
  const re = /@([a-zA-Z0-9._-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match[1]) found.add(match[1]);
  }
  return [...found];
}

function normalizeChannel(channel?: string): string {
  const clean = (channel ?? "global").trim().replace(/^#/, "");
  return clean || "global";
}

function safeParseArray(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

interface RawPresenceRow {
  session_id: string;
  agent: string;
  runtime: string;
  repo_root: string;
  repo_name: string;
  branch: string;
  status: string;
  active_files: string;
  task_urn: string;
  last_seen_at: string;
  pid: number | null;
  process_start_time: string | null;
  host_id: string | null;
  parent_session: string | null;
  depth: number | null;
  ttl_sec: number | null;
}

function computeLiveness(row: RawPresenceRow, nowMs: number): MeshLiveness {
  if (row.status === "offline") return "offline";
  const ttlSec = row.ttl_sec && row.ttl_sec > 0 ? row.ttl_sec : DEFAULT_POLICY.leaseTtlSec;
  const seenMs = Date.parse(row.last_seen_at);
  if (Number.isNaN(seenMs)) return "stale";
  return nowMs - seenMs > ttlSec * 1000 ? "stale" : "alive";
}

function mapPresenceRow(r: RawPresenceRow, nowMs: number): MeshPresenceEntry {
  return {
    sessionId: r.session_id,
    agent: r.agent,
    runtime: r.runtime,
    repoRoot: r.repo_root,
    repoName: r.repo_name,
    branch: r.branch,
    status: (r.status as MeshPresenceStatus) || "working",
    activeFiles: safeParseArray(r.active_files),
    taskUrn: r.task_urn,
    lastSeenAt: r.last_seen_at,
    pid: r.pid ?? null,
    processStartTime: r.process_start_time ?? "",
    hostId: r.host_id ?? "",
    parentSession: r.parent_session ?? "",
    depth: r.depth ?? 0,
    ttlSec: r.ttl_sec ?? DEFAULT_POLICY.leaseTtlSec,
    liveness: computeLiveness(r, nowMs),
  };
}

/** Read a single presence row (with computed liveness). */
export async function readMeshPresence(
  sessionId: string,
  options: { readonly nowIso?: string; readonly meshDbPath?: string } = {},
): Promise<MeshPresenceEntry | null> {
  const nowMs = options.nowIso ? Date.parse(options.nowIso) : Date.now();
  return withMeshStore((store) => {
    const row = store.get<RawPresenceRow>(`SELECT * FROM mesh_presence WHERE session_id = ?;`, sessionId);
    return row ? mapPresenceRow(row, nowMs) : null;
  }, options.meshDbPath);
}

interface RawMessageRow {
  seq: number;
  channel: string;
  from_session: string;
  from_agent: string;
  from_repo: string;
  mentions: string;
  text: string;
  created_at: string;
}

export async function announceMeshPresence(
  input: MeshAnnounceInput,
  meshDbPath = defaultMeshDbPath(),
): Promise<MeshPresenceEntry> {
  const repoRoot = resolve(input.repoRoot);
  const repoName = basename(repoRoot) || repoRoot;
  const trimmedRuntime = input.runtime?.trim();
  const runtime = trimmedRuntime && trimmedRuntime.length > 0 ? trimmedRuntime : "unknown";
  const branch = input.branch?.trim() ?? "";
  const status: MeshPresenceStatus = input.status ?? "working";
  const activeFiles = [...new Set((input.activeFiles ?? []).map((f) => f.replace(/\\/g, "/")))];
  const taskUrn = input.taskUrn?.trim() ?? "";
  const lastSeenAt = input.nowIso ?? new Date().toISOString();
  const pid = input.pid ?? null;
  const processStartTime = input.processStartTime ?? "";
  const hostId = input.hostId ?? "";
  const parentSession = input.parentSession ?? "";
  const depth = Math.max(0, Math.trunc(input.depth ?? 0));
  const ttlSec = Math.max(1, Math.trunc(input.ttlSec ?? DEFAULT_POLICY.leaseTtlSec));

  await withMeshStore((store) => {
    store.run(
      `INSERT INTO mesh_presence (
         session_id, agent, runtime, repo_root, repo_name, branch, status, active_files, task_urn, last_seen_at,
         pid, process_start_time, host_id, parent_session, depth, ttl_sec
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         agent = excluded.agent,
         runtime = excluded.runtime,
         repo_root = excluded.repo_root,
         repo_name = excluded.repo_name,
         branch = excluded.branch,
         status = excluded.status,
         active_files = excluded.active_files,
         task_urn = excluded.task_urn,
         last_seen_at = excluded.last_seen_at,
         pid = excluded.pid,
         process_start_time = excluded.process_start_time,
         host_id = excluded.host_id,
         parent_session = excluded.parent_session,
         depth = excluded.depth,
         ttl_sec = excluded.ttl_sec;`,
      input.sessionId,
      input.agent,
      runtime,
      repoRoot,
      repoName,
      branch,
      status,
      JSON.stringify(activeFiles),
      taskUrn,
      lastSeenAt,
      pid,
      processStartTime,
      hostId,
      parentSession,
      depth,
      ttlSec,
    );
  }, meshDbPath);

  return {
    sessionId: input.sessionId,
    agent: input.agent,
    runtime,
    repoRoot,
    repoName,
    branch,
    status,
    activeFiles,
    taskUrn,
    lastSeenAt,
    pid,
    processStartTime,
    hostId,
    parentSession,
    depth,
    ttlSec,
    liveness: "alive",
  };
}

/** Alias of `announceMeshPresence` for concise imports. */
export const announceMesh = announceMeshPresence;

export async function listMeshPresence(
  options: {
    readonly repoFilter?: string;
    readonly includeStale?: boolean;
    /** Alias of `includeStale`: return offline/expired rows flagged via `liveness`. */
    readonly includeOffline?: boolean;
    readonly staleMinutes?: number;
    readonly nowIso?: string;
    readonly meshDbPath?: string;
  } = {},
): Promise<MeshPresenceEntry[]> {
  const staleMinutes = Math.max(1, options.staleMinutes ?? DEFAULT_POLICY.meshStaleSec / 60);
  const includeAll = options.includeStale === true || options.includeOffline === true;
  const nowMs = options.nowIso ? Date.parse(options.nowIso) : Date.now();
  const cutoffIso = new Date(nowMs - staleMinutes * 60_000).toISOString();
  const repoNeedle = options.repoFilter?.trim().toLowerCase();

  return withMeshStore((store) => {
    const rows = includeAll
      ? store.all<RawPresenceRow>(
          `SELECT * FROM mesh_presence ORDER BY last_seen_at DESC LIMIT 200;`,
        )
      : store.all<RawPresenceRow>(
          `SELECT * FROM mesh_presence WHERE last_seen_at >= ? AND status != 'offline' ORDER BY last_seen_at DESC LIMIT 200;`,
          cutoffIso,
        );

    return rows
      .map((r) => mapPresenceRow(r, nowMs))
      .filter((entry) =>
        repoNeedle
          ? entry.repoName.toLowerCase().includes(repoNeedle) ||
            entry.repoRoot.toLowerCase().includes(repoNeedle)
          : true,
      );
  }, options.meshDbPath);
}

export async function postMeshMessage(
  input: MeshPostInput,
  meshDbPath = defaultMeshDbPath(),
): Promise<MeshMessageRecord> {
  const channel = normalizeChannel(input.channel);
  const mentions = parseMentions(input.text);
  const createdAt = input.nowIso ?? new Date().toISOString();
  const fromRepo = input.fromRepo.trim() || "unknown";

  const seq = await withMeshStore((store) => {
    const res = store.run(
      `INSERT INTO mesh_messages (
         channel, from_session, from_agent, from_repo, mentions, text, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?);`,
      channel,
      input.fromSession,
      input.fromAgent,
      fromRepo,
      JSON.stringify(mentions),
      input.text,
      createdAt,
    );
    return Number(res.lastInsertRowid);
  }, meshDbPath);

  if (mentions.length > 0 && input.skipPush !== true) {
    void dispatchMeshPush(
      {
        kind: "mention",
        targets: mentions,
        payload: {
          seq,
          channel,
          fromSession: input.fromSession,
          fromAgent: input.fromAgent,
          fromRepo,
          mentions,
          text: input.text,
          createdAt,
        },
      },
      { meshDbPath },
    ).catch(() => undefined);
  }

  return {
    seq,
    channel,
    fromSession: input.fromSession,
    fromAgent: input.fromAgent,
    fromRepo,
    mentions,
    text: input.text,
    createdAt,
  };
}

export async function readMeshMessages(
  options: {
    readonly channel?: string;
    readonly since?: number;
    readonly mentionsFor?: string;
    readonly limit?: number;
    readonly meshDbPath?: string;
  } = {},
): Promise<{ readonly messages: MeshMessageRecord[]; readonly head: number }> {
  const since = Math.max(0, Number(options.since ?? 0));
  const limit = Math.min(Math.max(1, Number(options.limit ?? 30)), 200);
  const rawChannel = options.channel?.trim();
  const channelFilter = rawChannel && rawChannel !== "*" ? normalizeChannel(rawChannel) : null;
  const mentionNeedle = options.mentionsFor?.trim().replace(/^@/, "").toLowerCase();

  return withMeshStore((store) => {
    const headRow = store.get<{ head: number | null }>(`SELECT MAX(seq) AS head FROM mesh_messages;`);
    const head = Number(headRow?.head ?? 0);

    const rows = channelFilter
      ? store.all<RawMessageRow>(
          `SELECT * FROM mesh_messages WHERE seq > ? AND channel = ? ORDER BY seq ASC LIMIT ?;`,
          since,
          channelFilter,
          mentionNeedle ? 500 : limit,
        )
      : store.all<RawMessageRow>(
          `SELECT * FROM mesh_messages WHERE seq > ? ORDER BY seq ASC LIMIT ?;`,
          since,
          mentionNeedle ? 500 : limit,
        );

    let messages = rows.map(
      (r): MeshMessageRecord => ({
        seq: r.seq,
        channel: r.channel,
        fromSession: r.from_session,
        fromAgent: r.from_agent,
        fromRepo: r.from_repo,
        mentions: safeParseArray(r.mentions),
        text: r.text,
        createdAt: r.created_at,
      }),
    );

    if (mentionNeedle) {
      messages = messages
        .filter((m) => m.mentions.some((x) => x.toLowerCase() === mentionNeedle || x === "all"))
        .slice(0, limit);
    }

    return { messages, head };
  }, options.meshDbPath);
}
