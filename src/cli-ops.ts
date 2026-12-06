/**
 * Operational telemetry & multi-agent coordination CLI commands:
 * `heartbeat`, `lease list|reap`, and `watch`.
 */

import { randomUUID } from "node:crypto";
import type { BrainStorageDriver } from "./brain/storage.js";
import { discoverPlans, loadPlanBundle } from "./core/loader.js";
import { matchesTaskIdentifier } from "./core/urn.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "./core/dag.js";
import { listActiveLeases, reapExpiredLeases } from "./runner/lease-manager.js";

export interface HeartbeatRecord {
  readonly heartbeat_id: string;
  readonly agent_runtime: string;
  readonly session_id: string;
  readonly task_urn: string;
  readonly status: string;
  readonly note: string;
  readonly model_tier: string;
  readonly recorded_at: string;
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
  const nowIso = input.nowIso ?? new Date().toISOString();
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
  return store.all(
    "SELECT heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier," +
      " recorded_at FROM agent_heartbeats ORDER BY recorded_at DESC LIMIT ?;",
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
    const forceUrn = args.flags.force as string | undefined;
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
  const dag = buildWorkGraphDag(tasks);
  const frontier = selectDisjointFrontier(dag, 6).map((n) => n.code);
  const leases = await listActiveLeases(store);
  const heartbeats = listRecentHeartbeats(store, 5);
  return {
    timestamp: new Date().toISOString(),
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
