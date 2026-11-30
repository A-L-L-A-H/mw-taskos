/**
 * Universal Vendor-Agnostic Swarm Engine for `plan-taskos`.
 *
 * Replicates Antigravity's native swarm ergonomics (named roster, public sequence-numbered
 * blackboard with `@mentions` and `[done]` markers, blocking `wait`, stall monitor, thread
 * overview JSON, and clean termination) over WorkGraph SQLite + `.plan/.swarm/plan.json`
 * so ANY coding agent runtime (Antigravity, xKiro/KiroCrew, xKCode, Claude Code, Codex,
 * Gemini CLI, OpenCode, Cursor, Qoder, RockSoul, Magpie) shares one unified swarm plane.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import { loadPlanBundle, discoverPlans } from "../core/loader.js";
import { normalizeModelTier } from "../core/types.js";
import { compileCognitiveMicroBrief } from "../runner/brief-compiler.js";
import { claimTaskLease, releaseTaskLease } from "../runner/lease-manager.js";
import { captureBaselineDirtyFiles } from "../runner/scope-gate.js";
import {
  cleanupSwarmWorktree,
  killSwarmProcess,
  prepareSwarmWorktree,
  resolveRuntimeLaunchSpec,
  spawnSwarmWorkerProcess,
} from "./runtime-spawner.js";

export type SwarmRole = "worker" | "verifier" | "monitor" | "coordinator";
export type SwarmMemberState = "waiting" | "working" | "stopped" | "killed" | "errored";
export type SwarmMessageKind = "brief" | "post" | "done" | "stall" | "system";

export interface SwarmSessionRow {
  readonly swarm_id: string;
  readonly plan_id: string;
  readonly title: string;
  readonly coordinator_runtime: string;
  readonly workspace_root: string;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface SwarmMemberRow {
  readonly name: string;
  readonly swarm_id: string;
  readonly role: SwarmRole;
  readonly runtime: string;
  readonly model: string;
  readonly model_tier: string;
  readonly state: SwarmMemberState;
  readonly workspace_mode: string;
  readonly workspace_path: string;
  readonly task_code: string;
  readonly task_urn: string;
  readonly pid: number | null;
  readonly last_read_seq: number;
  readonly last_post_seq: number;
  readonly last_active_at: string;
  readonly meta_json: string;
}

export interface SwarmMessageRow {
  readonly seq: number;
  readonly swarm_id: string;
  readonly agent: string;
  readonly kind: SwarmMessageKind;
  readonly text: string;
  readonly mentions_json: string;
  readonly task_code: string;
  readonly created_at: string;
}

export interface SwarmThreadRow {
  readonly thread_id: string;
  readonly swarm_id: string;
  readonly title: string;
  readonly goal: string;
  readonly members_json: string;
  readonly status: string;
  readonly updated_at: string;
}

export interface SwarmSnapshot {
  readonly session: SwarmSessionRow | null;
  readonly members: readonly SwarmMemberRow[];
  readonly messages: readonly SwarmMessageRow[];
  readonly threads: readonly SwarmThreadRow[];
  readonly head: number;
  readonly stalledMembers: readonly string[];
}

function nowIso(): string {
  return new Date().toISOString();
}

export function extractMentions(text: string): string[] {
  const matches = text.match(/@([a-z0-9_-]+)/gi) ?? [];
  return [...new Set(matches.map((m) => m.slice(1).toLowerCase()))];
}

function ensureSession(
  store: BrainStorageDriver,
  repoRoot: string,
  swarmId = "default",
  planId = "",
  title = "WorkGraph Universal Swarm",
  coordinatorRuntime = "universal"
): SwarmSessionRow {
  const existing = store.get("SELECT * FROM swarm_sessions WHERE swarm_id = ?;", swarmId) as SwarmSessionRow | undefined;
  if (existing) return existing;
  const ts = nowIso();
  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_sessions (swarm_id, plan_id, title, coordinator_runtime, workspace_root, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?);`,
      swarmId,
      planId,
      title,
      coordinatorRuntime,
      resolve(repoRoot),
      ts,
      ts
    );
  });
  return store.get("SELECT * FROM swarm_sessions WHERE swarm_id = ?;", swarmId) as SwarmSessionRow;
}

function syncSwarmPlanOverviewFile(store: BrainStorageDriver, repoRoot: string, swarmId = "default"): void {
  const session = store.get("SELECT * FROM swarm_sessions WHERE swarm_id = ?;", swarmId) as SwarmSessionRow | undefined;
  const members = store.all("SELECT * FROM swarm_members WHERE swarm_id = ? AND state != 'killed' ORDER BY name;", swarmId) as SwarmMemberRow[];
  const threads = store.all("SELECT * FROM swarm_threads WHERE swarm_id = ? ORDER BY thread_id;", swarmId) as SwarmThreadRow[];

  const tasksMap: Record<string, string> = {};
  for (const m of members) {
    tasksMap[m.name] = m.task_code ? `${m.task_code} (${m.runtime} · ${m.state})` : `${m.role} (${m.runtime} · ${m.state})`;
  }

  const overview = {
    goal: {
      title: session?.title ?? "WorkGraph Universal Swarm",
      line: session?.plan_id ? `Coordinating plan ${session.plan_id} across ${members.length} runtime(s).` : "Universal multi-agent swarm board.",
    },
    tasks: tasksMap,
    threads: threads.map((t) => ({
      id: t.thread_id,
      title: t.title,
      goal: t.goal,
      tasks: JSON.parse(t.members_json) as string[],
    })),
  };

  const swarmDir = join(repoRoot, ".plan", ".swarm");
  mkdirSync(swarmDir, { recursive: true });
  writeFileSync(join(swarmDir, "plan.json"), `${JSON.stringify(overview, null, 2)}\n`, "utf8");
}

export async function initOrTitleSwarm(
  store: BrainStorageDriver,
  repoRoot: string,
  input: { readonly title: string; readonly planId?: string; readonly coordinatorRuntime?: string; readonly swarmId?: string }
): Promise<SwarmSessionRow> {
  const swarmId = input.swarmId ?? "default";
  const ts = nowIso();
  const planId = input.planId ?? ((await discoverPlans(repoRoot))[0]?.manifest.plan_id ?? "");
  const coord = input.coordinatorRuntime ?? "universal";

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_sessions (swarm_id, plan_id, title, coordinator_runtime, workspace_root, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT(swarm_id) DO UPDATE SET title = excluded.title,
         plan_id = CASE WHEN excluded.plan_id != '' THEN excluded.plan_id ELSE swarm_sessions.plan_id END,
         coordinator_runtime = excluded.coordinator_runtime,
         updated_at = excluded.updated_at;`,
      swarmId,
      planId,
      input.title,
      coord,
      resolve(repoRoot),
      ts,
      ts
    );
  });

  syncSwarmPlanOverviewFile(store, repoRoot, swarmId);
  return store.get("SELECT * FROM swarm_sessions WHERE swarm_id = ?;", swarmId) as SwarmSessionRow;
}

export async function addSwarmWorker(
  store: BrainStorageDriver,
  repoRoot: string,
  input: {
    readonly name: string;
    readonly swarmId?: string;
    readonly planId?: string;
    readonly taskCode?: string;
    readonly role?: SwarmRole;
    readonly runtime?: string;
    readonly model?: string;
    readonly modelTier?: string;
    readonly workspaceMode?: "inherit" | "worktree";
    readonly brief?: string;
    readonly spawn?: boolean;
  }
): Promise<{ readonly member: SwarmMemberRow; readonly briefSeq: number; readonly briefText: string }> {
  const swarmId = input.swarmId ?? "default";
  const role: SwarmRole = input.role ?? "worker";
  const runtime = input.runtime ?? "auto";
  const workspaceMode = input.workspaceMode ?? "inherit";
  const session = ensureSession(store, repoRoot, swarmId, input.planId ?? "");
  const resolvedPlanId = input.planId ?? (session.plan_id || undefined);
  const ts = nowIso();

  let taskUrn = "";
  let taskCode = input.taskCode ?? "";
  let modelTier = input.modelTier ?? "standard";
  let resolvedModelOverride: string | undefined;
  let ownerHint: string | undefined;
  let compiledBrief = input.brief?.trim() ?? "";

  if (taskCode) {
    const bundle = resolvedPlanId
      ? await loadPlanBundle(repoRoot, resolvedPlanId)
      : (await discoverPlans(repoRoot))[0] ?? null;
    if (!bundle) throw new Error(`plan not found for task ${taskCode}`);
    const task = bundle.waves.flatMap((w) => w.tasks).find((t) => t.code === taskCode || t.urn === taskCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    taskUrn = task.urn;
    taskCode = task.code;
    modelTier = task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier;
    // Manifest model_routing wins over the default tier:<tier> label.
    const tierKey = normalizeModelTier(modelTier as import("../core/types.js").ModelTier);
    if (tierKey !== "human") {
      const routed = bundle.manifest.execution_policy.model_routing?.[tierKey];
      if (routed) resolvedModelOverride = routed;
    }
    const owned = [...task.governance.owner_files, ...(task.governance.owner_globs ?? [])];
    ownerHint = owned[0];
    const baseline = await captureBaselineDirtyFiles(repoRoot, { targetPaths: owned });
    const claim = await claimTaskLease(store, {
      taskUrn,
      agentRuntime: runtime,
      sessionId: `swarm-${input.name}`,
      modelTier,
      repoRoot,
      baselineDirtyFiles: baseline,
    });
    if (!claim.ok) throw new Error(`failed to claim ${taskCode}: ${claim.error ?? "LEASE_CONFLICT"}`);

    if (!compiledBrief) {
      // Reuse the compiled brief instead of discarding it.
      const brief = compileCognitiveMicroBrief(store, bundle, taskCode);
      compiledBrief = brief.renderedMarkdown || [
        `@${input.name} Own ${taskCode}: ${task.title}`,
        `Plan: ${bundle.manifest.plan_id} | Owned: ${owned.join(", ") || "(spec only)"}`,
        `Verify: ${task.verification.commands.map((c) => c.cmd).join(" ; ") || "none"}`,
        `Workflow: plan-taskos heartbeat ${taskCode} --agent ${input.name} --status working -> edit owned files -> plan-taskos verify ${taskCode} -> plan-taskos complete ${taskCode} -> plan-taskos swarm post --agent ${input.name} "@coordinator [done] ${taskCode} sealed"`,
      ].join("\n");
      if (!compiledBrief.startsWith(`@${input.name}`)) {
        compiledBrief = `@${input.name}\n${compiledBrief}`;
      }
    }
  } else if (!compiledBrief) {
    compiledBrief = `@${input.name} Assigned as swarm ${role}. Check board with plan-taskos swarm read and report [done] when finished.`;
  } else if (!compiledBrief.includes(`@${input.name}`)) {
    compiledBrief = `@${input.name} ${compiledBrief}`;
  }

  let workspacePath = resolve(repoRoot);
  if (workspaceMode === "worktree" && input.spawn) {
    const wt = prepareSwarmWorktree(repoRoot, input.name, ownerHint);
    workspacePath = wt.path;
  }

  const spec = resolveRuntimeLaunchSpec(runtime, compiledBrief, { model: input.model, workspacePath });
  const pid = input.spawn ? spawnSwarmWorkerProcess({ repoRoot, memberName: input.name, spec, workspacePath }).pid : null;
  const resolvedModel = input.model ?? resolvedModelOverride ?? `tier:${modelTier}`;

  const mentions = extractMentions(compiledBrief);
  let briefSeq = 0;

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_messages (swarm_id, agent, kind, text, mentions_json, task_code, created_at)
       VALUES (?, 'coordinator', 'brief', ?, ?, ?, ?);`,
      swarmId,
      compiledBrief,
      JSON.stringify(mentions),
      taskCode,
      ts
    );
    const row = tx.get("SELECT last_insert_rowid() AS id;") as { id: number };
    briefSeq = row.id;

    tx.run(
      `INSERT INTO swarm_members (name, swarm_id, role, runtime, model, model_tier, state, workspace_mode, workspace_path, task_code, task_urn, pid, last_read_seq, last_post_seq, last_active_at, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, 'working', ?, ?, ?, ?, ?, ?, 0, ?, '{}')
       ON CONFLICT(name) DO UPDATE SET role = excluded.role, runtime = excluded.runtime,
         model = excluded.model, model_tier = excluded.model_tier, state = 'working',
         workspace_mode = excluded.workspace_mode, workspace_path = excluded.workspace_path,
         task_code = excluded.task_code, task_urn = excluded.task_urn, pid = excluded.pid,
         last_active_at = excluded.last_active_at;`,
      input.name,
      swarmId,
      role,
      spec.runtime,
      resolvedModel,
      modelTier,
      workspaceMode,
      workspacePath,
      taskCode,
      taskUrn,
      pid,
      briefSeq - 1,
      ts
    );
  });

  syncSwarmPlanOverviewFile(store, repoRoot, swarmId);
  const member = store.get("SELECT * FROM swarm_members WHERE name = ?;", input.name) as SwarmMemberRow;
  return { member, briefSeq, briefText: compiledBrief };
}

export function postSwarmMessage(
  store: BrainStorageDriver,
  repoRoot: string,
  input: { readonly agent: string; readonly text: string; readonly kind?: SwarmMessageKind; readonly taskCode?: string; readonly swarmId?: string }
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
  return store.get("SELECT * FROM swarm_messages WHERE seq = ?;", seq) as SwarmMessageRow;
}

export function readSwarmBoard(
  store: BrainStorageDriver,
  input: { readonly swarmId?: string; readonly since?: number; readonly seqs?: readonly number[]; readonly limit?: number; readonly readerAgent?: string } = {}
): { readonly messages: readonly SwarmMessageRow[]; readonly head: number } {
  const swarmId = input.swarmId ?? "default";
  const headRow = store.get("SELECT COALESCE(MAX(seq), 0) AS head FROM swarm_messages WHERE swarm_id = ?;", swarmId) as { head: number };
  const head = headRow?.head ?? 0;

  let messages: SwarmMessageRow[];
  if (input.seqs && input.seqs.length > 0) {
    const placeholders = input.seqs.map(() => "?").join(",");
    messages = store.all(
      `SELECT * FROM swarm_messages WHERE swarm_id = ? AND seq IN (${placeholders}) ORDER BY seq ASC;`,
      swarmId,
      ...input.seqs
    ) as SwarmMessageRow[];
  } else if (typeof input.since === "number") {
    messages = store.all(
      "SELECT * FROM swarm_messages WHERE swarm_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?;",
      swarmId,
      input.since,
      input.limit ?? 40
    ) as SwarmMessageRow[];
  } else {
    const recent = store.all(
      "SELECT * FROM swarm_messages WHERE swarm_id = ? ORDER BY seq DESC LIMIT ?;",
      swarmId,
      input.limit ?? 20
    ) as SwarmMessageRow[];
    messages = recent.reverse();
  }

  if (input.readerAgent && head > 0) {
    store.run("UPDATE swarm_members SET last_read_seq = MAX(last_read_seq, ?) WHERE name = ?;", head, input.readerAgent);
  }
  return { messages, head };
}

export async function waitSwarmBoard(
  store: BrainStorageDriver,
  input: { readonly agent: string; readonly since: number; readonly swarmId?: string; readonly mentionsOnly?: boolean; readonly timeoutSec?: number; readonly pollMs?: number }
): Promise<{ readonly woken: boolean; readonly messages: readonly SwarmMessageRow[]; readonly head: number }> {
  const swarmId = input.swarmId ?? "default";
  const mentionsOnly = input.mentionsOnly ?? true;
  const timeoutMs = (input.timeoutSec ?? 30) * 1000;
  const pollMs = input.pollMs ?? 200;
  const target = input.agent.toLowerCase();
  const deadline = Date.now() + timeoutMs;

  store.run("UPDATE swarm_members SET state = 'waiting' WHERE name = ? AND state != 'killed';", input.agent);

  while (true) {
    const { messages, head } = readSwarmBoard(store, { swarmId, since: input.since, limit: 50 });
    const relevant = mentionsOnly
      ? messages.filter((m) => {
          const mentions = JSON.parse(m.mentions_json) as string[];
          return mentions.includes(target) || mentions.includes("all");
        })
      : messages;
    if (relevant.length > 0) {
      store.run(
        "UPDATE swarm_members SET state = 'working', last_read_seq = MAX(last_read_seq, ?), last_active_at = ? WHERE name = ? AND state != 'killed';",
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

export function switchSwarmModel(
  store: BrainStorageDriver,
  repoRoot: string,
  input: { readonly name: string; readonly model: string; readonly reason?: string; readonly swarmId?: string }
): SwarmMemberRow {
  const ts = nowIso();
  const member = store.get("SELECT * FROM swarm_members WHERE name = ?;", input.name) as SwarmMemberRow | undefined;
  if (!member) throw new Error(`swarm member not found: ${input.name}`);
  if (member.state === "killed") throw new Error(`cannot switch killed member: ${input.name}`);

  store.transactionImmediate((tx) => {
    tx.run("UPDATE swarm_members SET model = ?, last_active_at = ? WHERE name = ?;", input.model, ts, input.name);
  });
  postSwarmMessage(store, repoRoot, {
    swarmId: input.swarmId ?? member.swarm_id,
    agent: "coordinator",
    kind: "system",
    text: `@${input.name} model switched to ${input.model}${input.reason ? ` (${input.reason})` : ""}; resume unfinished work.`,
  });
  return store.get("SELECT * FROM swarm_members WHERE name = ?;", input.name) as SwarmMemberRow;
}

export function upsertSwarmThread(
  store: BrainStorageDriver,
  repoRoot: string,
  input: { readonly id: string; readonly title: string; readonly goal: string; readonly members: readonly string[]; readonly swarmId?: string }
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

export function monitorSwarmStalls(
  store: BrainStorageDriver,
  repoRoot: string,
  input: { readonly swarmId?: string; readonly stallMinutes?: number } = {}
): { readonly stalled: readonly string[]; readonly notifiedSeqs: readonly number[] } {
  const swarmId = input.swarmId ?? "default";
  const stallMs = (input.stallMinutes ?? 15) * 60_000;
  const members = store.all("SELECT * FROM swarm_members WHERE swarm_id = ? AND state != 'killed';", swarmId) as SwarmMemberRow[];
  const now = Date.now();
  const stalled: string[] = [];
  const notifiedSeqs: number[] = [];

  for (const m of members) {
    if (m.role === "monitor" || m.state !== "working") continue;
    const elapsed = now - new Date(m.last_active_at).getTime();
    if (elapsed > stallMs) {
      stalled.push(m.name);
      const msg = postSwarmMessage(store, repoRoot, {
        swarmId,
        agent: "monitor",
        kind: "stall",
        text: `@${m.name} idle for ${Math.round(elapsed / 60_000)}m on ${m.task_code || m.role}. Report status or unblock @coordinator.`,
      });
      notifiedSeqs.push(msg.seq);
    }
  }
  return { stalled, notifiedSeqs };
}

export async function killSwarmMember(
  store: BrainStorageDriver,
  repoRoot: string,
  input: { readonly name: string }
): Promise<{ readonly killed: boolean; readonly pidStopped: boolean }> {
  const member = store.get("SELECT * FROM swarm_members WHERE name = ?;", input.name) as SwarmMemberRow | undefined;
  if (!member) throw new Error(`swarm member not found: ${input.name}`);
  const pidStopped = killSwarmProcess(member.pid);
  cleanupSwarmWorktree(repoRoot, member.workspace_path, member.task_code);
  if (member.task_urn) {
    await releaseTaskLease(store, member.task_urn, `swarm-${member.name}`, repoRoot);
  }
  store.transactionImmediate((tx) => {
    tx.run("UPDATE swarm_members SET state = 'killed', pid = NULL, last_active_at = ? WHERE name = ?;", nowIso(), input.name);
  });
  syncSwarmPlanOverviewFile(store, repoRoot, member.swarm_id);
  return { killed: true, pidStopped };
}

export function getSwarmSnapshot(store: BrainStorageDriver, swarmId = "default"): SwarmSnapshot {
  const session = (store.get("SELECT * FROM swarm_sessions WHERE swarm_id = ?;", swarmId) as SwarmSessionRow | undefined) ?? null;
  const members = store.all("SELECT * FROM swarm_members WHERE swarm_id = ? ORDER BY state = 'killed', name;", swarmId) as SwarmMemberRow[];
  const messages = store.all("SELECT * FROM swarm_messages WHERE swarm_id = ? ORDER BY seq DESC LIMIT 60;", swarmId) as SwarmMessageRow[];
  const threads = store.all("SELECT * FROM swarm_threads WHERE swarm_id = ? ORDER BY thread_id;", swarmId) as SwarmThreadRow[];
  const head = (store.get("SELECT COALESCE(MAX(seq), 0) AS head FROM swarm_messages WHERE swarm_id = ?;", swarmId) as { head: number })?.head ?? 0;
  const cutoff = Date.now() - 15 * 60_000;
  const stalledMembers = members
    .filter((m) => m.state === "working" && m.role !== "monitor" && new Date(m.last_active_at).getTime() < cutoff)
    .map((m) => m.name);

  return { session, members, messages: messages.reverse(), threads, head, stalledMembers };
}
