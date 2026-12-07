/**
 * Swarm Message & Board Management - posting, reading, waiting, stall monitor
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { redactCommandSecrets } from "../core/redaction.js";
import { dispatchMeshPush, type MeshPushEvent } from "../mesh/push-dispatcher.js";
import { ensureSession, syncSwarmPlanOverviewFile, nowIso, extractMentions } from "./utils.js";
import type {
  MonitorSwarmStallsInput,
  MonitorSwarmStallsResult,
  PostSwarmMessageInput,
  ReadSwarmBoardInput,
  ReadSwarmBoardResult,
  SwarmMemberRow,
  SwarmMessageKind,
  SwarmMessageRow,
  SwarmSessionRow,
  SwarmSnapshot,
  SwarmThreadRow,
  UpsertSwarmThreadInput,
  WaitSwarmBoardInput,
  WaitSwarmBoardResult,
} from "./types.js";

export interface PostSwarmMessageOptions {
  readonly dispatchPush?: (event: MeshPushEvent) => Promise<unknown> | void;
  readonly meshDbPath?: string;
  readonly skipMeshPush?: boolean;
}

export function postSwarmMessage(
  store: BrainStorageDriver,
  repoRoot: string,
  input: PostSwarmMessageInput,
  options: PostSwarmMessageOptions = {}
): SwarmMessageRow {
  const swarmId = input.swarmId ?? "default";
  ensureSession(store, repoRoot, swarmId);
  const ts = nowIso();
  const mentions = extractMentions(input.text);
  const detectedKind: SwarmMessageKind = input.kind ?? (input.text.includes("[done]") ? "done" : "post");
  let seq = 0;

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_messages (swarm_id, agent, kind, text, mentions_json, task_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?);`,
      swarmId,
      input.agent,
      detectedKind,
      input.text,
      JSON.stringify(mentions),
      input.taskCode ?? "",
      ts
    );
    seq = (tx.get("SELECT last_insert_rowid() AS id;") as { id: number }).id;
    tx.run(
      `UPDATE swarm_members SET last_post_seq = ?, last_read_seq = MAX(last_read_seq, ?),
         last_active_at = ?, state = CASE WHEN ? = 'done' THEN 'waiting' ELSE state END
       WHERE name = ?;`,
      seq,
      seq,
      ts,
      detectedKind,
      input.agent
    );
  });

  syncSwarmPlanOverviewFile(store, repoRoot, swarmId);
  const row = store.get("SELECT * FROM swarm_messages WHERE seq = ?;", seq) as SwarmMessageRow;

  if (!options.skipMeshPush && (mentions.length > 0 || detectedKind === "stall")) {
    const pushEvent: MeshPushEvent = {
      kind: detectedKind === "stall" ? "stall" : "mention",
      targets: mentions.length > 0 ? mentions : ["all"],
      payload: {
        swarmId,
        seq,
        agent: input.agent,
        kind: detectedKind,
        taskCode: input.taskCode ?? "",
        text: redactCommandSecrets(input.text),
        createdAt: ts,
      },
    };
    const dispatcher =
      options.dispatchPush ??
      ((ev: MeshPushEvent) => dispatchMeshPush(ev, { meshDbPath: options.meshDbPath }));
    try {
      void Promise.resolve(dispatcher(pushEvent)).catch(() => {
        /* non-blocking push wakeup */
      });
    } catch {
      /* non-blocking push wakeup */
    }
  }

  return row;
}

export function readSwarmBoard(
  store: BrainStorageDriver,
  input: ReadSwarmBoardInput = {}
): ReadSwarmBoardResult {
  const swarmId = input.swarmId ?? "default";
  const headRow = store.get(
    "SELECT COALESCE(MAX(seq), 0) AS head FROM swarm_messages WHERE swarm_id = ?;",
    swarmId
  ) as { head: number };
  const head = headRow?.head ?? 0;

  const messages = readBoardMessages(store, swarmId, input);

  if (input.readerAgent && head > 0) {
    store.run(
      "UPDATE swarm_members SET last_read_seq = MAX(last_read_seq, ?) WHERE name = ?;",
      head,
      input.readerAgent
    );
  }
  return { messages, head };
}

function readBoardMessages(
  store: BrainStorageDriver,
  swarmId: string,
  input: ReadSwarmBoardInput
): SwarmMessageRow[] {
  if (input.seqs && input.seqs.length > 0) {
    const placeholders = input.seqs.map(() => "?").join(",");
    return store.all(
      `SELECT * FROM swarm_messages WHERE swarm_id = ? AND seq IN (${placeholders}) ORDER BY seq ASC;`,
      swarmId,
      ...input.seqs
    ) as SwarmMessageRow[];
  }
  if (typeof input.since === "number") {
    return store.all(
      "SELECT * FROM swarm_messages WHERE swarm_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?;",
      swarmId,
      input.since,
      input.limit ?? 40
    ) as SwarmMessageRow[];
  }
  const recent = store.all(
    "SELECT * FROM swarm_messages WHERE swarm_id = ? ORDER BY seq DESC LIMIT ?;",
    swarmId,
    input.limit ?? 20
  ) as SwarmMessageRow[];
  return recent.reverse();
}

export async function waitSwarmBoard(
  store: BrainStorageDriver,
  input: WaitSwarmBoardInput
): Promise<WaitSwarmBoardResult> {
  const swarmId = input.swarmId ?? "default";
  const mentionsOnly = input.mentionsOnly ?? true;
  const timeoutMs = (input.timeoutSec ?? 30) * 1000;
  const pollMs = input.pollMs ?? 200;
  const target = input.agent.toLowerCase();
  const deadline = Date.now() + timeoutMs;

  store.run(
    "UPDATE swarm_members SET state = 'waiting' WHERE name = ? AND state != 'killed';",
    input.agent
  );

  while (true) {
    const { messages, head } = readSwarmBoard(store, { swarmId, since: input.since, limit: 50 });
    const relevant = mentionsOnly ? filterMentioned(messages, target) : messages;
    if (relevant.length > 0) {
      store.run(
        "UPDATE swarm_members SET state = 'working', last_read_seq = MAX(last_read_seq, ?),"
          + " last_active_at = ? WHERE name = ? AND state != 'killed';",
        head,
        nowIso(),
        input.agent
      );
      return { woken: true, messages, head };
    }
    if (Date.now() >= deadline) {
      return { woken: false, messages: [], head };
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

function filterMentioned(messages: readonly SwarmMessageRow[], target: string): SwarmMessageRow[] {
  return messages.filter((m) => {
    const mentions = JSON.parse(m.mentions_json) as string[];
    return mentions.includes(target) || mentions.includes("all");
  });
}

export function upsertSwarmThread(
  store: BrainStorageDriver,
  repoRoot: string,
  input: UpsertSwarmThreadInput
): SwarmThreadRow {
  const swarmId = input.swarmId ?? "default";
  ensureSession(store, repoRoot, swarmId);
  const ts = nowIso();
  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_threads (thread_id, swarm_id, title, goal, members_json, status, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)
       ON CONFLICT(thread_id) DO UPDATE SET title = excluded.title, goal = excluded.goal,
         members_json = excluded.members_json, updated_at = excluded.updated_at;`,
      input.id,
      swarmId,
      input.title,
      input.goal,
      JSON.stringify(input.members),
      ts
    );
  });
  syncSwarmPlanOverviewFile(store, repoRoot, swarmId);
  return store.get("SELECT * FROM swarm_threads WHERE thread_id = ?;", input.id) as SwarmThreadRow;
}

export interface MonitorSwarmStallsOptions {
  readonly nowMs?: number;
  readonly cooldownMinutes?: number;
  readonly dispatchPush?: PostSwarmMessageOptions["dispatchPush"];
  readonly meshDbPath?: string;
  readonly skipMeshPush?: boolean;
}

type SwarmMemberRowWithHeartbeat = SwarmMemberRow & {
  readonly last_heartbeat_at?: string | null;
};

function parseMetaJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? 0 : ms;
}

function memberHasActiveLease(
  store: BrainStorageDriver,
  member: SwarmMemberRowWithHeartbeat,
  nowIsoStr: string
): boolean {
  try {
    const row = store.get(
      `SELECT 1 AS hit FROM leases
       WHERE released = 0 AND expires_at > ?
         AND (
           (? != '' AND task_urn = ?)
           OR session_id = ?
           OR agent_runtime = ?
         )
       LIMIT 1;`,
      nowIsoStr,
      member.task_urn ?? "",
      member.task_urn ?? "",
      member.name,
      member.name
    ) as { hit?: number } | undefined;
    return Boolean(row?.hit);
  } catch {
    return false;
  }
}

function latestMemberHeartbeatMs(
  store: BrainStorageDriver,
  member: SwarmMemberRowWithHeartbeat
): number {
  let latest = parseTimestampMs(member.last_heartbeat_at);
  try {
    const row = store.get(
      `SELECT recorded_at FROM agent_heartbeats
       WHERE session_id = ? OR (? != '' AND task_urn = ?)
       ORDER BY recorded_at DESC LIMIT 1;`,
      member.name,
      member.task_urn ?? "",
      member.task_urn ?? ""
    ) as { recorded_at?: string } | undefined;
    const hbMs = parseTimestampMs(row?.recorded_at);
    if (hbMs > latest) latest = hbMs;
  } catch {
    // agent_heartbeats table may not exist in minimal stores.
  }
  return latest;
}

export function monitorSwarmStalls(
  store: BrainStorageDriver,
  repoRoot: string,
  input: MonitorSwarmStallsInput = {},
  options: MonitorSwarmStallsOptions = {}
): MonitorSwarmStallsResult {
  const swarmId = input.swarmId ?? "default";
  const stallMinutes = input.stallMinutes ?? 15;
  const stallMs = stallMinutes * 60_000;
  const cooldownMs = (options.cooldownMinutes ?? stallMinutes) * 60_000;
  const members = store.all(
    "SELECT * FROM swarm_members WHERE swarm_id = ? AND state != 'killed';",
    swarmId
  ) as SwarmMemberRowWithHeartbeat[];
  const headRow = store.get(
    "SELECT COALESCE(MAX(seq), 0) AS head FROM swarm_messages WHERE swarm_id = ?;",
    swarmId
  ) as { head?: number } | undefined;
  const boardHead = headRow?.head ?? 0;

  const now = options.nowMs ?? Date.now();
  const nowStr = new Date(now).toISOString();
  const stalled: string[] = [];
  const notifiedSeqs: number[] = [];

  for (const m of members) {
    if (m.role === "monitor") continue;
    const isWorking = m.state === "working";
    const isWaiting = m.state === "waiting";
    if (!isWorking && !isWaiting) continue;

    const activeMs = parseTimestampMs(m.last_active_at);
    const heartbeatMs = latestMemberHeartbeatMs(store, m);
    const latestMs = Math.max(activeMs, heartbeatMs);
    const elapsed = now - latestMs;
    if (elapsed <= stallMs) continue;

    if (isWaiting) {
      const hasLease = memberHasActiveLease(store, m, nowStr);
      const hasUnreadBoard = boardHead > (m.last_read_seq ?? 0);
      const hasAssignedTask = Boolean((m.task_code && m.task_code.trim()) || (m.task_urn && m.task_urn.trim()));
      if (!hasLease && !hasUnreadBoard && !hasAssignedTask) continue;
    }

    stalled.push(m.name);

    const meta = parseMetaJson(m.meta_json);
    const lastNotifiedMs = parseTimestampMs(
      typeof meta.last_stall_notified_at === "string" ? meta.last_stall_notified_at : undefined
    );
    if (lastNotifiedMs > 0 && now - lastNotifiedMs < cooldownMs) {
      continue;
    }

    const msg = postSwarmMessage(
      store,
      repoRoot,
      {
        swarmId,
        agent: "monitor",
        kind: "stall",
        text:
          `@${m.name} (${m.state}) idle for ${Math.round(elapsed / 60_000)}m on ${m.task_code || m.role}. ` +
          "Report status or unblock @coordinator.",
      },
      {
        dispatchPush: options.dispatchPush,
        meshDbPath: options.meshDbPath,
        skipMeshPush: options.skipMeshPush,
      }
    );
    notifiedSeqs.push(msg.seq);

    meta.last_stall_notified_at = nowStr;
    try {
      store.run(
        "UPDATE swarm_members SET meta_json = ? WHERE name = ?;",
        JSON.stringify(meta),
        m.name
      );
    } catch {
      // Best-effort metadata persistence.
    }
  }
  return { stalled, notifiedSeqs };
}

export function getSwarmSnapshot(
  store: BrainStorageDriver,
  swarmId = "default"
): SwarmSnapshot {
  const sessionRow = store.get(
    "SELECT * FROM swarm_sessions WHERE swarm_id = ?;",
    swarmId
  ) as SwarmSessionRow | undefined;
  const session = sessionRow ?? null;
  const members = store.all(
    "SELECT * FROM swarm_members WHERE swarm_id = ? ORDER BY state = 'killed', name;",
    swarmId
  ) as SwarmMemberRow[];
  const messages = store.all(
    "SELECT * FROM swarm_messages WHERE swarm_id = ? ORDER BY seq DESC LIMIT 60;",
    swarmId
  ) as SwarmMessageRow[];
  const threads = store.all(
    "SELECT * FROM swarm_threads WHERE swarm_id = ? ORDER BY thread_id;",
    swarmId
  ) as SwarmThreadRow[];
  const headRow = store.get(
    "SELECT COALESCE(MAX(seq), 0) AS head FROM swarm_messages WHERE swarm_id = ?;",
    swarmId
  ) as { head: number };
  const head = headRow?.head ?? 0;
  const cutoff = Date.now() - 15 * 60_000;
  const stalledMembers = members
    .filter((m) => m.state === "working"
      && m.role !== "monitor"
      && new Date(m.last_active_at).getTime() < cutoff)
    .map((m) => m.name);

  return { session, members, messages: messages.reverse(), threads, head, stalledMembers };
}