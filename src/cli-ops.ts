/**
 * Operational telemetry & multi-agent coordination CLI commands:
 * `heartbeat`, `lease list|reap`, and `watch`.
 */

import { randomUUID } from "node:crypto";
import type { BrainStorageDriver } from "./brain/storage.js";
import { discoverPlans, loadPlanBundle } from "./core/loader.js";
import { matchesTaskIdentifier } from "./core/urn.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "./core/dag.js";
import { canonicalUtcIso, listActiveLeases, reapExpiredLeases } from "./runner/lease-manager.js";

export interface HeartbeatRecord {
  readonly heartbeat_id: string;
  readonly agent_runtime: string;
  readonly session_id: string;
  readonly task_urn: string;
  readonly status: string;
  readonly note: string;
  readonly model_tier: string;
  readonly recorded_at: string;
  readonly age_ms?: number;
  readonly db_now?: string;
}

export interface OpsCliArgs {
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

export function recordAgentHeartbeat(
  store: BrainStorageDriver,
  input: {
    readonly agentRuntime: string;
    readonly sessionId: string;
    readonly taskUrn?: string;
    readonly status?: string;
    readonly note?: string;
    readonly modelTier?: string;
    readonly nowIso?: string;
  }
): HeartbeatRecord {
  const id = `hb_${randomUUID().slice(0, 12)}`;
  const nowIso = canonicalUtcIso(input.nowIso);
  const status = input.status ?? "working";
  const note = (input.note ?? "").slice(0, 500);
  const taskUrn = input.taskUrn ?? "";
  const tier = input.modelTier ?? "fast";

  store.transactionImmediate((tx) => {
    tx.run(
      "INSERT INTO agent_heartbeats (heartbeat_id, agent_runtime, session_id, task_urn," +
        " status, note, model_tier, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?);",
      id,
      input.agentRuntime,
      input.sessionId,
      taskUrn,
      status,
      note,
      tier,
      nowIso
    );
  });

  return {
    heartbeat_id: id,
    agent_runtime: input.agentRuntime,
    session_id: input.sessionId,
    task_urn: taskUrn,
    status,
    note,
    model_tier: tier,
    recorded_at: nowIso,
  };
}

export function listRecentHeartbeats(store: BrainStorageDriver, limit = 30): HeartbeatRecord[] {
  if (store.mode === "memory") {
    const nowIso = canonicalUtcIso();
    const nowMs = Date.parse(nowIso);
    const rows = store.all(
      "SELECT heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier," +
        " recorded_at FROM agent_heartbeats;"
    ) as HeartbeatRecord[];
    return rows
      .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))
      .slice(0, limit)
      .map((r) => ({
        ...r,
        db_now: nowIso,
        age_ms: Math.round(nowMs - Date.parse(r.recorded_at)),
      }));
  }
  return store.all(
    "SELECT heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier," +
      " recorded_at," +
      " strftime('%Y-%m-%dT%H:%M:%fZ','now') AS db_now," +
      " CAST(ROUND((julianday(strftime('%Y-%m-%dT%H:%M:%fZ','now')) - julianday(recorded_at)) * 86400000.0) AS INTEGER) AS age_ms" +
      " FROM agent_heartbeats ORDER BY recorded_at DESC, rowid DESC LIMIT ?;",
    limit
  ) as HeartbeatRecord[];
}

/**
 * List the latest heartbeat per `(agent_runtime, session_id)` using `MAX(recorded_at) GROUP BY agent_runtime, session_id`
 * so a single chatty agent session cannot starve other active sessions out of the query limit.
 * Computes `db_now` and `age_ms` in the SQLite DB clock domain.
 */
export function listLatestHeartbeatsPerSession(
  store: BrainStorageDriver,
  limit = 50
): HeartbeatRecord[] {
  if (store.mode === "memory") {
    const nowIso = canonicalUtcIso();
    const nowMs = Date.parse(nowIso);
    const allRows = store.all(
      "SELECT heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier," +
        " recorded_at FROM agent_heartbeats;"
    ) as HeartbeatRecord[];
    const latestBySession = new Map<string, HeartbeatRecord>();
    for (const row of allRows) {
      const key = `${row.agent_runtime}\0${row.session_id}`;
      const existing = latestBySession.get(key);
      if (!existing || row.recorded_at >= existing.recorded_at) {
        latestBySession.set(key, row);
      }
    }
    return [...latestBySession.values()]
      .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))
      .slice(0, limit)
      .map((r) => ({
        ...r,
        db_now: nowIso,
        age_ms: Math.round(nowMs - Date.parse(r.recorded_at)),
      }));
  }

  return store.all(
    `SELECT h.heartbeat_id, h.agent_runtime, h.session_id, h.task_urn,
            h.status, h.note, h.model_tier, h.recorded_at,
            strftime('%Y-%m-%dT%H:%M:%fZ','now') AS db_now,
            CAST(ROUND((julianday(strftime('%Y-%m-%dT%H:%M:%fZ','now')) - julianday(h.recorded_at)) * 86400000.0) AS INTEGER) AS age_ms
     FROM agent_heartbeats h
     INNER JOIN (
       SELECT agent_runtime, session_id, MAX(recorded_at) AS max_recorded_at
       FROM agent_heartbeats
       GROUP BY agent_runtime, session_id
     ) latest
       ON h.agent_runtime = latest.agent_runtime
      AND h.session_id = latest.session_id
      AND h.recorded_at = latest.max_recorded_at
     WHERE h.rowid = (
       SELECT h2.rowid
       FROM agent_heartbeats h2
       WHERE h2.agent_runtime = h.agent_runtime
         AND h2.session_id = h.session_id
         AND h2.recorded_at = latest.max_recorded_at
       ORDER BY h2.rowid DESC
       LIMIT 1
     )
     ORDER BY h.recorded_at DESC, h.rowid DESC
     LIMIT ?;`,
    limit
  ) as HeartbeatRecord[];
}

export async function cmdHeartbeat(
  repoRoot: string,
  args: OpsCliArgs,
  store: BrainStorageDriver,
  json: boolean
): Promise<void> {
  const target = args.positional[0];
  const agent = (args.flags.agent as string | undefined) ?? "universal-agent";
  const sessionId = (args.flags.session as string | undefined) ?? `hb-${agent}`;
  const status = typeof args.flags.status === "string" && args.flags.status.trim() ? args.flags.status : "working";
  const note = (args.flags.note as string | undefined) ?? "";
  const tier = (args.flags.tier as string | undefined) ?? "fast";

  let taskUrn = target && target.startsWith("urn:") ? target : "";
  if (target && !taskUrn) {
    const planId = args.flags.plan as string | undefined;
    const bundles = planId ? [await loadPlanBundle(repoRoot, planId)].filter(Boolean) : await discoverPlans(repoRoot);
    for (const bundle of bundles) {
      const found = bundle?.waves.flatMap((w) => w.tasks).find((t) => matchesTaskIdentifier(t, target));
      if (found) {
        taskUrn = found.urn;
        break;
      }
    }
    if (!taskUrn) taskUrn = target;
  }

  const record = recordAgentHeartbeat(store, {
    agentRuntime: agent,
    sessionId,
    taskUrn,
    status,
    note,
    modelTier: tier,
  });

  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: true, heartbeat: record }, null, 2)}\n`);
    return;
  }
  process.stdout.write(`heartbeat ${record.agent_runtime} [${record.status}] ${record.task_urn || "(idle)"}\n`);
}

export async function cmdLease(
  _repoRoot: string,
  args: OpsCliArgs,
  store: BrainStorageDriver,
  json: boolean
): Promise<void> {
  const sub = args.positional[0] ?? "list";
  if (sub === "reap") {
    const rawForce = args.flags.force;
    // `--force` takes a task URN. Reject a bare `--force` early: binding a boolean
    // to the SQLite parameter would otherwise throw an opaque driver error.
    if (rawForce !== undefined && typeof rawForce !== "string") {
      process.stderr.write("error: --force requires a <task-urn> value (e.g. --force urn:mw:work:...)\n");
      process.exit(1);
    }
    const forceUrn = rawForce as string | undefined;
    let reaped = await reapExpiredLeases(store);
    if (forceUrn) {
      store.transactionImmediate((tx) => {
        const res = tx.run("UPDATE leases SET released = 1 WHERE task_urn = ? AND released = 0;", forceUrn);
        reaped += res.changes;
      });
    }
    const payload = { ok: true, reaped, forced: forceUrn ?? null };
    process.stdout.write(`${json ? JSON.stringify(payload, null, 2) : `reaped ${reaped} lease(s)`}\n`);
    return;
  }
  const leases = await listActiveLeases(store);
  if (json) {
    process.stdout.write(`${JSON.stringify({ count: leases.length, leases }, null, 2)}\n`);
    return;
  }
  if (leases.length === 0) {
    process.stdout.write("no active leases\n");
    return;
  }
  const lines = leases.map(
    (l) => `${l.taskUrn} | agent=${l.agentRuntime} session=${l.sessionId} expires=${l.expiresAt}`
  );
  process.stdout.write(`${lines.join("\n")}\n`);
}

export async function cmdVerifyWorkspace(
  repoRoot: string,
  args: OpsCliArgs,
  json: boolean
): Promise<void> {
  const { runCompositeVerifier, formatVerifierOutput } = await import("./runner/verifier.js");
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined);
  const strict = args.flags.strict === true;

  const result = await runCompositeVerifier({ repoRoot, planId, strict, json });
  const output = formatVerifierOutput(result, json);
  process.stdout.write(`${output}\n`);
  if (!result.ok) process.exitCode = 1;
}

async function buildWatchSnapshot(
  repoRoot: string,
  planId: string | undefined,
  store: BrainStorageDriver
): Promise<{
  timestamp: string;
  plan_id: string;
  done: number;
  total: number;
  frontier: string[];
  active_leases: number;
  heartbeats: HeartbeatRecord[];
}> {
  const bundle = planId
    ? await loadPlanBundle(repoRoot, planId)
    : (await discoverPlans(repoRoot))[0] ?? null;
  if (!bundle) throw new Error(`plan not found: ${planId ?? "(none)"}`);
  const tasks = bundle.waves.flatMap((w) => w.tasks);
  const done = tasks.filter(
    (t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped"
  ).length;
  const leases = await listActiveLeases(store);
  const activeLeases = new Set(leases.map((l) => l.taskUrn));
  const dag = buildWorkGraphDag(tasks, { activeLeases });
  const frontier = selectDisjointFrontier(dag, 6, { activeLeases }).map((n) => n.code);
  const heartbeats = listLatestHeartbeatsPerSession(store, 25);
  return {
    timestamp: canonicalUtcIso(),
    plan_id: bundle.manifest.plan_id,
    done,
    total: tasks.length,
    frontier,
    active_leases: leases.length,
    heartbeats,
  };
}

export async function cmdWatch(
  repoRoot: string,
  args: OpsCliArgs,
  store: BrainStorageDriver,
  json: boolean
): Promise<void> {
  const planId = args.positional[0] ?? (args.flags.plan as string | undefined);
  const once = args.flags.once === true;
  const intervalMs = Math.max(1000, Number(args.flags.interval ?? 3) * 1000);

  const renderOnce = async () => {
    const snapshot = await buildWatchSnapshot(repoRoot, planId, store);
    if (json) {
      process.stdout.write(`${JSON.stringify(snapshot)}\n`);
      return;
    }
    const heartbeats = snapshot.heartbeats;
    const hbLine = heartbeats.map((h) => `${h.agent_runtime}:${h.status}`).join(", ") || "none";
    const frontier = snapshot.frontier.join(", ");
    process.stdout.write(
      `[${snapshot.timestamp}] ${snapshot.plan_id} ${snapshot.done}/${snapshot.total}` +
        ` | frontier=[${frontier}] | leases=${snapshot.active_leases} | agents=[${hbLine}]\n`
    );
  };

  await renderOnce();
  if (once) return;
  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      void renderOnce();
    }, intervalMs);
    const stop = () => {
      clearInterval(timer);
      resolve();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}
