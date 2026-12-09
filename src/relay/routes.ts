/**
 * Relay HTTP route handlers.
 *
 * Mounts the mesh_presence / mesh_messages / mesh_push_targets API plus the
 * relay-specific /claims endpoints. Uses the same data shapes as
 * `src/mesh/mesh-store.ts` and `src/mesh/push-dispatcher.ts` so clients can
 * talk to either a local store or the relay without changing their code.
 */

import { randomBytes } from "node:crypto";
import { readJsonBody, sendJson } from "../server/observatory-http.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { URL } from "node:url";
import type { NodeSqliteBrainStore } from "../brain/sqlite-store.js";
import { withMeshStore } from "../mesh/mesh-store.js";
import { acquireClaim, listClaims, releaseClaim } from "./claims.js";
import { dispatchMeshPush } from "../mesh/push-dispatcher.js";
import type { RelayOptions } from "./types.js";

export interface RouteContext {
  readonly store: NodeSqliteBrainStore;
  readonly options: RelayOptions;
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

interface RawPushTargetRow {
  target_id: string;
  agent: string;
  kind: string;
  endpoint: string;
  headers_json: string;
  events_json: string;
  created_at: string;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export async function handleRelayRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: NodeSqliteBrainStore,
  options: RelayOptions,
): Promise<boolean> {
  const method = (req.method ?? "GET").toUpperCase();
  const path = url.pathname;
  const pathParts = path.split("/").filter(Boolean);

  // /presence
  if (pathParts[0] === "presence") {
    if (method === "GET" && pathParts.length === 1) {
      return handleGetPresence(req, res, url, store);
    }
    if (method === "POST" && pathParts.length === 1) {
      return handlePostPresence(req, res, store);
    }
  }

  // /messages
  if (pathParts[0] === "messages") {
    if (method === "GET" && pathParts.length === 1) {
      return handleGetMessages(req, res, url, store);
    }
    if (method === "POST" && pathParts.length === 1) {
      return handlePostMessage(req, res, store);
    }
  }

  // /push-targets
  if (pathParts[0] === "push-targets") {
    if (method === "GET" && pathParts.length === 1) {
      return handleGetPushTargets(req, res, store);
    }
    if (method === "POST" && pathParts.length === 1) {
      return handlePostPushTarget(req, res, store, options);
    }
    if (method === "DELETE" && pathParts.length === 2) {
      return handleDeletePushTarget(req, res, store, pathParts[1]);
    }
  }

  // /claims
  if (pathParts[0] === "claims") {
    if (method === "GET" && pathParts.length === 1) {
      return handleGetClaims(req, res, store);
    }
    if (method === "POST" && pathParts.length === 1) {
      return handlePostClaim(req, res, store);
    }
    if (method === "DELETE" && pathParts.length >= 2) {
      // A task URN contains slashes, so the whole remainder is the URN.
      return handleDeleteClaim(req, res, store, pathParts.slice(1).join("/"));
    }
  }

  return false;
}

async function handleGetPresence(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: NodeSqliteBrainStore,
): Promise<boolean> {
  const repo = url.searchParams.get("repo") ?? undefined;
  const stale = url.searchParams.has("stale");
  const includeOffline = url.searchParams.has("offline");
  const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") ?? 200)), 500);

  const rows = await withMeshStore((s) => {
    const where: string[] = [];
    const args: (string | number)[] = [];

    if (!stale && !includeOffline) {
      where.push("last_seen_at >= ?");
      args.push(new Date(Date.now() - 15 * 60_000).toISOString());
    }
    if (!includeOffline) {
      where.push("status != 'offline'");
    }
    if (repo) {
      where.push("(repo_root LIKE ? OR repo_name LIKE ?)");
      args.push(`%${repo}%`, `%${repo}%`);
    }

    const sql = `SELECT * FROM mesh_presence ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY last_seen_at DESC LIMIT ?;`;
    args.push(limit);
    return s.all<RawPresenceRow>(sql, ...args);
  }, store.dbPath);

  const nowMs = Date.now();
  const out = rows.map((r) => ({
    sessionId: r.session_id,
    agent: r.agent,
    runtime: r.runtime,
    repoRoot: r.repo_root,
    repoName: r.repo_name,
    branch: r.branch,
    status: r.status,
    activeFiles: safeParseJson<string[]>(r.active_files, []),
    taskUrn: r.task_urn,
    lastSeenAt: r.last_seen_at,
    pid: r.pid,
    processStartTime: r.process_start_time ?? "",
    hostId: r.host_id ?? "",
    parentSession: r.parent_session ?? "",
    depth: r.depth ?? 0,
    ttlSec: r.ttl_sec ?? 900,
    liveness:
      r.status === "offline"
        ? "offline"
        : nowMs - Date.parse(r.last_seen_at) > (r.ttl_sec ?? 900) * 1000
        ? "stale"
        : "alive",
  }));

  sendJson(res, 200, { ok: true, count: out.length, presence: out });
  return true;
}

async function handlePostPresence(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
): Promise<boolean> {
  const body = await readJsonBody(req);
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : typeof body.session_id === "string" ? body.session_id : "";
  const agent = typeof body.agent === "string" ? body.agent : "";
  const runtime = typeof body.runtime === "string" ? body.runtime : "cli";
  const repoRoot = typeof body.repoRoot === "string" ? body.repoRoot : typeof body.repo_root === "string" ? body.repo_root : "";
  const branch = typeof body.branch === "string" ? body.branch : "";
  const status = typeof body.status === "string" ? body.status : "working";
  const activeFiles = Array.isArray(body.activeFiles) ? body.activeFiles.map(String) : Array.isArray(body.active_files) ? body.active_files.map(String) : [];
  const taskUrn = typeof body.taskUrn === "string" ? body.taskUrn : typeof body.task_urn === "string" ? body.task_urn : "";
  const pid = typeof body.pid === "number" ? body.pid : null;
  const processStartTime = typeof body.processStartTime === "string" ? body.processStartTime : typeof body.process_start_time === "string" ? body.process_start_time : "";
  const hostId = typeof body.hostId === "string" ? body.hostId : typeof body.host_id === "string" ? body.host_id : "";
  const parentSession = typeof body.parentSession === "string" ? body.parentSession : typeof body.parent_session === "string" ? body.parent_session : "";
  const depth = typeof body.depth === "number" ? body.depth : 0;
  const ttlSec = Math.max(1, Number(body.ttlSec ?? body.ttl_sec ?? 900));
  const nowIso = new Date().toISOString();

  if (!sessionId || !agent || !repoRoot) {
    sendJson(res, 400, { error: "MISSING_FIELDS", required: ["sessionId", "agent", "repoRoot"] });
    return true;
  }

  await withMeshStore((s) => {
    s.run(
      `INSERT INTO mesh_presence (
         session_id, agent, runtime, repo_root, repo_name, branch, status, active_files, task_urn,
         last_seen_at, pid, process_start_time, host_id, parent_session, depth, ttl_sec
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
      sessionId,
      agent,
      runtime,
      repoRoot,
      repoRoot.split(/[\\/]/).pop() ?? repoRoot,
      branch,
      status,
      JSON.stringify(activeFiles),
      taskUrn,
      nowIso,
      pid,
      processStartTime,
      hostId,
      parentSession,
      depth,
      ttlSec,
    );
  }, store.dbPath);

  sendJson(res, 200, { ok: true, sessionId, updatedAt: nowIso });
  return true;
}

async function handleGetMessages(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: NodeSqliteBrainStore,
): Promise<boolean> {
  const channel = url.searchParams.get("channel") ?? "global";
  const since = Math.max(0, Number(url.searchParams.get("since") ?? 0));
  const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") ?? 50)), 200);

  const rows = await withMeshStore(
    (s) =>
      s.all<RawMessageRow>(
        `SELECT * FROM mesh_messages WHERE seq > ? AND channel = ? ORDER BY seq ASC LIMIT ?;`,
        since,
        channel,
        limit,
      ),
    store.dbPath,
  );

  const messages = rows.map((r) => ({
    seq: r.seq,
    channel: r.channel,
    fromSession: r.from_session,
    fromAgent: r.from_agent,
    fromRepo: r.from_repo,
    mentions: safeParseJson<string[]>(r.mentions, []),
    text: r.text,
    createdAt: r.created_at,
  }));

  const headRow = await withMeshStore(
    (s) => s.get<{ head: number | null }>(`SELECT MAX(seq) AS head FROM mesh_messages;`),
    store.dbPath,
  );
  sendJson(res, 200, { ok: true, messages, head: Number(headRow?.head ?? 0) });
  return true;
}

async function handlePostMessage(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
): Promise<boolean> {
  const body = await readJsonBody(req);
  const channel = typeof body.channel === "string" ? body.channel : "global";
  const fromSession = typeof body.fromSession === "string" ? body.fromSession : typeof body.from_session === "string" ? body.from_session : "";
  const fromAgent = typeof body.fromAgent === "string" ? body.fromAgent : typeof body.from_agent === "string" ? body.from_agent : "";
  const fromRepo = typeof body.fromRepo === "string" ? body.fromRepo : typeof body.from_repo === "string" ? body.from_repo : "";
  const text = typeof body.text === "string" ? body.text : "";
  const mentions = Array.isArray(body.mentions) ? body.mentions.map(String) : [];

  if (!fromSession || !fromAgent || !fromRepo || !text) {
    sendJson(res, 400, { error: "MISSING_FIELDS", required: ["fromSession", "fromAgent", "fromRepo", "text"] });
    return true;
  }

  const createdAt = new Date().toISOString();
  const seq = await withMeshStore(
    (s) => {
      const res = s.run(
        `INSERT INTO mesh_messages (channel, from_session, from_agent, from_repo, mentions, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        channel,
        fromSession,
        fromAgent,
        fromRepo,
        JSON.stringify(mentions),
        text,
        createdAt,
      );
      return Number(res.lastInsertRowid);
    },
    store.dbPath,
  );

  if (mentions.length > 0) {
    void dispatchMeshPush(
      {
        kind: "mention",
        targets: mentions,
        payload: { seq, channel, fromSession, fromAgent, fromRepo, mentions, text, createdAt },
      },
      { meshDbPath: store.dbPath, allowRemote: true },
    ).catch(() => undefined);
  }

  sendJson(res, 200, { ok: true, seq, createdAt });
  return true;
}

async function handleGetPushTargets(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
): Promise<boolean> {
  const rows = await withMeshStore(
    (s) => s.all<RawPushTargetRow>(`SELECT * FROM mesh_push_targets ORDER BY created_at DESC LIMIT 200;`),
    store.dbPath,
  );
  const targets = rows.map((r) => ({
    targetId: r.target_id,
    agent: r.agent,
    kind: r.kind,
    endpoint: r.endpoint,
    headers: safeParseJson<Record<string, string>>(r.headers_json, {}),
    events: safeParseJson<string[]>(r.events_json, ["mention", "job_done"]),
    allowRemote: false,
    createdAt: r.created_at,
  }));
  sendJson(res, 200, { ok: true, count: targets.length, targets });
  return true;
}

async function handlePostPushTarget(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
  options: RelayOptions,
): Promise<boolean> {
  const body = await readJsonBody(req);
  const agent = typeof body.agent === "string" ? body.agent : "";
  const kind = typeof body.kind === "string" ? body.kind : "webhook";
  const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
  const headers = body.headers && typeof body.headers === "object" && !Array.isArray(body.headers) ? body.headers : {};
  const events = Array.isArray(body.events) ? body.events.map(String) : ["mention", "job_done"];
  const allowRemote = body.allowRemote === true;

  if (!agent || !endpoint) {
    sendJson(res, 400, { error: "MISSING_FIELDS", required: ["agent", "endpoint"] });
    return true;
  }
  if (!options.allowRemotePush && allowRemote) {
    sendJson(res, 403, { error: "REMOTE_ENDPOINTS_DISABLED" });
    return true;
  }

  const targetId = `push-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
  const createdAt = new Date().toISOString();

  await withMeshStore(
    (s) =>
      s.run(
        `INSERT INTO mesh_push_targets (target_id, agent, kind, endpoint, headers_json, events_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        targetId,
        agent,
        kind,
        endpoint,
        JSON.stringify(headers),
        JSON.stringify(events),
        createdAt,
      ),
    store.dbPath,
  );

  sendJson(res, 200, { ok: true, targetId, createdAt });
  return true;
}

async function handleDeletePushTarget(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
  targetId: string,
): Promise<boolean> {
  const cleanId = decodeURIComponent(targetId).trim();
  const changes = await withMeshStore(
    (s) => Number(s.run(`DELETE FROM mesh_push_targets WHERE target_id = ?;`, cleanId).changes ?? 0),
    store.dbPath,
  );
  sendJson(res, 200, { ok: true, targetId: cleanId, removed: changes > 0 });
  return true;
}

function handleGetClaims(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
): boolean {
  void req;
  const claims = listClaims(store);
  sendJson(res, 200, { ok: true, count: claims.length, claims });
  return true;
}

async function handlePostClaim(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
): Promise<boolean> {
  const body = await readJsonBody(req);
  const taskUrn = typeof body.taskUrn === "string" ? body.taskUrn : typeof body.task_urn === "string" ? body.task_urn : "";
  const agent = typeof body.agent === "string" ? body.agent : "";
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : typeof body.session_id === "string" ? body.session_id : "";
  const ttlSec = Math.max(1, Number(body.ttlSec ?? body.ttl_sec ?? 900));
  const ownerFilesArray: readonly string[] = (Array.isArray(body.ownerFiles) ? body.ownerFiles :
    Array.isArray(body.owner_files) ? body.owner_files :
    []) as readonly string[];

  if (!taskUrn || !agent || !sessionId) {
    sendJson(res, 400, { error: "MISSING_FIELDS", required: ["taskUrn", "agent", "sessionId"] });
    return true;
  }

  const result = acquireClaim(store, { taskUrn, agent, sessionId, ownerFiles: ownerFilesArray, ttlSec });
  if (!result.ok) {
    sendJson(res, 409, {
      error: result.error,
      conflictOwner: result.conflictOwner,
    });
    return true;
  }
  sendJson(res, 200, { ok: true, claim: result.claim });
  return true;
}

function handleDeleteClaim(
  req: IncomingMessage,
  res: ServerResponse,
  store: NodeSqliteBrainStore,
  taskUrn: string,
): boolean {
  void req;
  const cleanUrn = decodeURIComponent(taskUrn).trim();
  const sessionId = req.headers["x-session-id"] as string | undefined;
  if (!sessionId) {
    sendJson(res, 400, { error: "MISSING_SESSION_ID", hint: "send X-Session-Id header" });
    return true;
  }
  const result = releaseClaim(store, cleanUrn, sessionId);
  sendJson(res, 200, { ok: result.ok, released: result.released });
  return true;
}
