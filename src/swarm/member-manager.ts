/**
 * Swarm Member Management - Add, switch model, kill members
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { loadPlanBundle, discoverPlans } from "../core/loader.js";
import { normalizeModelTier } from "../core/types.js";
import type { WaveDefinition, PlanTaskIR } from "../core/types.js";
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
import { ensureSession, syncSwarmPlanOverviewFile, nowIso, extractMentions } from "./utils.js";
import { postSwarmMessage } from "./message-manager.js";
import type {
  AddSwarmWorkerInput,
  AddSwarmWorkerResult,
  KillSwarmMemberInput,
  KillSwarmMemberResult,
  SwarmMemberRow,
  SwarmRole,
  SwitchSwarmModelInput,
} from "./types.js";

function buildFallbackBrief(
  agentName: string,
  taskCode: string,
  taskTitle: string,
  planId: string,
  owned: readonly string[]
): string {
  const workflow = [
    `plan-taskos heartbeat ${taskCode} --agent ${agentName} --status working`,
    "edit owned files",
    `plan-taskos verify ${taskCode}`,
    `plan-taskos complete ${taskCode}`,
    `plan-taskos swarm post --agent ${agentName} "@coordinator [done] ${taskCode} sealed"`,
  ].join(" -> ");
  return [
    `@${agentName} Own ${taskCode}: ${taskTitle}`,
    `Plan: ${planId} | Owned: ${owned.join(", ") || "(spec only)"}`,
    "Verify: none",
    `Workflow: ${workflow}`,
  ].join("\n");
}

interface TaskClaimContext {
  readonly taskUrn: string;
  readonly taskCode: string;
  readonly modelTier: string;
  readonly resolvedModelOverride: string | undefined;
  readonly ownerHint: string | undefined;
  readonly compiledBrief: string;
}

async function claimTaskContext(
  store: BrainStorageDriver,
  repoRoot: string,
  input: AddSwarmWorkerInput,
  taskCode: string,
  resolvedPlanId: string | undefined,
  runtime: string,
  existingBrief: string,
  executionRoot: string = repoRoot
): Promise<TaskClaimContext> {
  const bundle = resolvedPlanId
    ? await loadPlanBundle(repoRoot, resolvedPlanId)
    : (await discoverPlans(repoRoot))[0] ?? null;
  if (!bundle) throw new Error(`plan not found for task ${taskCode}`);
  const tasks = bundle.waves.flatMap((w: WaveDefinition) => w.tasks);
  const task = tasks.find((t: PlanTaskIR) => t.code === taskCode || t.urn === taskCode);
  if (!task) throw new Error(`task not found: ${taskCode}`);

  const taskUrn = task.urn;
  const resolvedTaskCode = task.code;
  const modelTier = task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier;
  const routed = resolveModelRouting(bundle, modelTier);
  const owned = [...task.governance.owner_files, ...(task.governance.owner_globs ?? [])];
  const baseline = await captureBaselineDirtyFiles(executionRoot, { targetPaths: owned });
  const claim = await claimTaskLease(store, {
    taskUrn,
    agentRuntime: runtime,
    sessionId: `swarm-${input.name}`,
    modelTier,
    repoRoot: executionRoot,
    baselineDirtyFiles: baseline,
  });
  if (!claim.ok) {
    throw new Error(`failed to claim ${resolvedTaskCode}: ${claim.error ?? "LEASE_CONFLICT"}`);
  }

  let compiledBrief = existingBrief;
  if (!compiledBrief) {
    const brief = compileCognitiveMicroBrief(store, bundle, resolvedTaskCode);
    compiledBrief = brief.renderedMarkdown
      || buildFallbackBrief(input.name, resolvedTaskCode, task.title, bundle.manifest.plan_id, owned);
    if (!compiledBrief.startsWith(`@${input.name}`)) {
      compiledBrief = `@${input.name}\n${compiledBrief}`;
    }
  }
  return {
    taskUrn,
    taskCode: resolvedTaskCode,
    modelTier,
    resolvedModelOverride: routed,
    ownerHint: owned[0],
    compiledBrief,
  };
}

function resolveModelRouting(
  bundle: { readonly manifest: { readonly execution_policy: { readonly model_routing?: Record<string, string> } } },
  modelTier: string
): string | undefined {
  const tierKey = normalizeModelTier(modelTier as import("../core/types.js").ModelTier);
  if (tierKey === "human") return undefined;
  return bundle.manifest.execution_policy.model_routing?.[tierKey];
}

function prepareWorkerBrief(
  input: AddSwarmWorkerInput,
  role: SwarmRole,
  brief: string
): string {
  if (brief) {
    return brief.includes(`@${input.name}`) ? brief : `@${input.name} ${brief}`;
  }
  return `@${input.name} Assigned as swarm ${role}. `
    + "Check board with plan-taskos swarm read and report [done] when finished.";
}

export async function addSwarmWorker(
  store: BrainStorageDriver,
  repoRoot: string,
  input: AddSwarmWorkerInput
): Promise<AddSwarmWorkerResult> {
  const swarmId = input.swarmId ?? "default";
  const role = input.role ?? "worker";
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

  let workspacePath = repoRoot;
  if (workspaceMode === "worktree" && input.spawn) {
    const wt = prepareSwarmWorktree(repoRoot, input.name, input.taskCode);
    workspacePath = wt.path;
  }

  if (taskCode) {
    const ctx = await claimTaskContext(
      store,
      repoRoot,
      input,
      taskCode,
      resolvedPlanId,
      runtime,
      compiledBrief,
      workspacePath
    );
    taskUrn = ctx.taskUrn;
    taskCode = ctx.taskCode;
    modelTier = ctx.modelTier;
    resolvedModelOverride = ctx.resolvedModelOverride;
    ownerHint = ctx.ownerHint;
    compiledBrief = ctx.compiledBrief;
  } else {
    compiledBrief = prepareWorkerBrief(input, role, compiledBrief);
  }

  const spec = resolveRuntimeLaunchSpec(runtime, compiledBrief, { model: input.model, workspacePath });
  const pid = input.spawn
    ? spawnSwarmWorkerProcess({ repoRoot, memberName: input.name, spec, workspacePath }).pid
    : null;
  const resolvedModel = input.model ?? resolvedModelOverride ?? `tier:${modelTier}`;

  const briefSeq = insertBriefAndMember(store, {
    swarmId,
    input,
    role,
    runtime,
    spec,
    resolvedModel,
    modelTier,
    workspaceMode,
    workspacePath,
    taskCode,
    taskUrn,
    pid,
    compiledBrief,
    ts,
  });

  syncSwarmPlanOverviewFile(store, repoRoot, swarmId);
  const member = store.get("SELECT * FROM swarm_members WHERE name = ?;", input.name) as SwarmMemberRow;
  return { member, briefSeq, briefText: compiledBrief };
}

interface InsertBriefArgs {
  readonly swarmId: string;
  readonly input: AddSwarmWorkerInput;
  readonly role: SwarmRole;
  readonly runtime: string;
  readonly spec: { readonly runtime: string };
  readonly resolvedModel: string;
  readonly modelTier: string;
  readonly workspaceMode: string;
  readonly workspacePath: string;
  readonly taskCode: string;
  readonly taskUrn: string;
  readonly pid: number | null;
  readonly compiledBrief: string;
  readonly ts: string;
}

function insertBriefAndMember(store: BrainStorageDriver, args: InsertBriefArgs): number {
  const mentions = extractMentions(args.compiledBrief);
  let briefSeq = 0;

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT INTO swarm_messages (swarm_id, agent, kind, text, mentions_json, task_code, created_at)
       VALUES (?, 'coordinator', 'brief', ?, ?, ?, ?);`,
      args.swarmId,
      args.compiledBrief,
      JSON.stringify(mentions),
      args.taskCode,
      args.ts
    );
    const row = tx.get("SELECT last_insert_rowid() AS id;") as { id: number };
    briefSeq = row.id;

    insertMemberRow(tx, args, briefSeq - 1);
  });
  return briefSeq;
}

function insertMemberRow(
  tx: Parameters<Parameters<BrainStorageDriver["transactionImmediate"]>[0]>[0],
  args: InsertBriefArgs,
  lastReadSeq: number
): void {
  tx.run(
    `INSERT INTO swarm_members (name, swarm_id, role, runtime, model, model_tier, state,
       workspace_mode, workspace_path, task_code, task_urn, pid, last_read_seq,
       last_post_seq, last_active_at, meta_json)
     VALUES (?, ?, ?, ?, ?, ?, 'working', ?, ?, ?, ?, ?, ?, 0, ?, '{}')
     ON CONFLICT(name) DO UPDATE SET role = excluded.role, runtime = excluded.runtime,
       model = excluded.model, model_tier = excluded.model_tier, state = 'working',
       workspace_mode = excluded.workspace_mode, workspace_path = excluded.workspace_path,
       task_code = excluded.task_code, task_urn = excluded.task_urn, pid = excluded.pid,
       last_active_at = excluded.last_active_at;`,
    args.input.name,
    args.swarmId,
    args.role,
    args.spec.runtime,
    args.resolvedModel,
    args.modelTier,
    args.workspaceMode,
    args.workspacePath,
    args.taskCode,
    args.taskUrn,
    args.pid,
    lastReadSeq,
    args.ts
  );
}

export function switchSwarmModel(
  store: BrainStorageDriver,
  repoRoot: string,
  input: SwitchSwarmModelInput
): SwarmMemberRow {
  const ts = nowIso();
  const member = store.get(
    "SELECT * FROM swarm_members WHERE name = ?;",
    input.name
  ) as SwarmMemberRow | undefined;
  if (!member) throw new Error(`swarm member not found: ${input.name}`);
  if (member.state === "killed") throw new Error(`cannot switch killed member: ${input.name}`);

  store.transactionImmediate((tx) => {
    tx.run(
      "UPDATE swarm_members SET model = ?, last_active_at = ? WHERE name = ?;",
      input.model,
      ts,
      input.name
    );
  });
  const reason = input.reason ? ` (${input.reason})` : "";
  postSwarmMessage(store, repoRoot, {
    swarmId: input.swarmId ?? member.swarm_id,
    agent: "coordinator",
    kind: "system",
    text: `@${input.name} model switched to ${input.model}${reason}; resume unfinished work.`,
  });
  return store.get("SELECT * FROM swarm_members WHERE name = ?;", input.name) as SwarmMemberRow;
}

export async function killSwarmMember(
  store: BrainStorageDriver,
  repoRoot: string,
  input: KillSwarmMemberInput
): Promise<KillSwarmMemberResult> {
  const member = store.get(
    "SELECT * FROM swarm_members WHERE name = ?;",
    input.name
  ) as SwarmMemberRow | undefined;
  if (!member) throw new Error(`swarm member not found: ${input.name}`);
  const pidStopped = killSwarmProcess(member.pid);
  const cleanupRes = cleanupSwarmWorktree(repoRoot, member.workspace_path, member.task_code);
  if (member.task_urn) {
    await releaseTaskLease(store, member.task_urn, `swarm-${member.name}`, repoRoot);
  }
  let metaObj: Record<string, unknown> = {};
  try {
    metaObj = JSON.parse(member.meta_json || "{}") as Record<string, unknown>;
  } catch {
    metaObj = {};
  }
  if (cleanupRes?.dirtyPreserved) {
    metaObj.dirtyPreserved = true;
    metaObj.preservedWorktree = member.workspace_path;
  }
  store.transactionImmediate((tx) => {
    tx.run(
      "UPDATE swarm_members SET state = 'killed', pid = NULL, last_active_at = ?, meta_json = ? WHERE name = ?;",
      nowIso(),
      JSON.stringify(metaObj),
      input.name
    );
  });
  syncSwarmPlanOverviewFile(store, repoRoot, member.swarm_id);
  return { killed: true, pidStopped };
}
