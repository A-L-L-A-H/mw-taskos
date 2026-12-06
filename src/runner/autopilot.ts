/**
 * Autonomous Frontier Dispatcher (`plan-taskos autopilot`).
 *
 * Computes the pairwise-disjoint ready frontier from the WorkGraph DAG,
 * excludes active leased tasks, checks for stalled swarm workers, and either
 * reports the dry-run plan or dispatches workers onto the unified Swarm Board.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { buildWorkGraphDag, normalizeLeaseIdentifier, selectDisjointFrontier } from "../core/dag.js";
import { discoverPlans, loadPlanBundle } from "../core/loader.js";
import type { PlanTaskIR } from "../core/types.js";
import { parseWorkUrn } from "../core/urn.js";
import { listActiveLeases, type ActiveLease } from "./lease-manager.js";
import { addSwarmWorker, initOrTitleSwarm, monitorSwarmStalls } from "../swarm/swarm-engine.js";
import { loadWorkspacePolicy } from "../core/policy.js";
import type { ParsedArgs } from "../cli.js";

export interface AutopilotOptions {
  readonly planId?: string;
  readonly maxParallel?: number;
  readonly runtime?: string;
  readonly dryRun?: boolean;
  readonly spawn?: boolean;
  readonly swarmId?: string;
}

export interface AutopilotDispatchEntry {
  readonly name: string;
  readonly taskCode: string;
  readonly taskUrn: string;
  readonly ownerFiles: readonly string[];
  readonly briefSeq?: number;
  readonly runtime: string;
  readonly spawned: boolean;
}

export interface AutopilotCycleResult {
  readonly planId: string;
  readonly dryRun: boolean;
  readonly frontierCount: number;
  readonly dispatched: readonly AutopilotDispatchEntry[];
  readonly stalledMembers: readonly string[];
  readonly notifiedSeqs: readonly number[];
}

function workerNameForTask(taskCode: string): string {
  const sanitized = taskCode.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 18);
  return `auto-${sanitized || "task"}`;
}

function extractTaskCodeFromLeaseUrn(taskUrn: string): string | undefined {
  const parsed = parseWorkUrn(taskUrn);
  if (parsed?.taskId) return parsed.taskId;
  const base = taskUrn.split("#")[0] ?? taskUrn;
  const tail = base.split(/[/:]/).pop()?.trim();
  return tail || undefined;
}

function collectActiveLeaseIdentifiers(
  leases: readonly ActiveLease[],
  planId: string,
  tasks: readonly PlanTaskIR[],
): Set<string> {
  const ids = new Set<string>();
  const tasksByNormUrn = new Map<string, PlanTaskIR>();
  for (const t of tasks) {
    tasksByNormUrn.set(normalizeLeaseIdentifier(t.urn), t);
  }

  for (const lease of leases) {
    const raw = lease.taskUrn.trim();
    if (!raw) continue;
    ids.add(raw);
    const norm = normalizeLeaseIdentifier(raw);
    if (norm) ids.add(norm);

    const matchedTask = tasksByNormUrn.get(norm);
    if (matchedTask) {
      ids.add(matchedTask.urn);
      ids.add(matchedTask.code);
      continue;
    }

    const parsed = parseWorkUrn(raw);
    const samePlan = parsed ? parsed.planId === planId : raw.includes(`:${planId}:`) || !raw.startsWith("urn:");
    if (samePlan) {
      const code = extractTaskCodeFromLeaseUrn(raw);
      if (code) ids.add(code);
    }
  }
  return ids;
}

/**
 * Runs one autonomous scheduling & dispatch pass over the plan DAG.
 */
export async function runAutopilotCycle(
  store: BrainStorageDriver,
  repoRoot: string,
  opts: AutopilotOptions = {},
): Promise<AutopilotCycleResult> {
  const bundle = opts.planId
    ? await loadPlanBundle(repoRoot, opts.planId)
    : (await discoverPlans(repoRoot))[0] ?? null;
  if (!bundle) {
    throw new Error(`Plan not found: ${opts.planId ?? "(no plans discovered under .plan/)"}`);
  }

  const swarmId = opts.swarmId ?? "default";
  const { policy } = loadWorkspacePolicy(repoRoot);
  const maxParallel = Math.max(1, opts.maxParallel ?? policy.maxParallel);
  const runtime = opts.runtime ?? "auto";
  const dryRun = Boolean(opts.dryRun);
  const spawnWorkers = Boolean(opts.spawn);

  const tasks = bundle.waves.flatMap((wave) => wave.tasks);
  const activeLeaseList = await listActiveLeases(store);
  const activeLeases = collectActiveLeaseIdentifiers(activeLeaseList, bundle.manifest.plan_id, tasks);
  const dag = buildWorkGraphDag(tasks, { activeLeases });
  const frontier = selectDisjointFrontier(dag, maxParallel, { activeLeases });
  const stalls = monitorSwarmStalls(store, repoRoot, { swarmId });

  if (dryRun) {
    return {
      planId: bundle.manifest.plan_id,
      dryRun: true,
      frontierCount: frontier.length,
      dispatched: frontier.map((node) => ({
        name: workerNameForTask(node.code),
        taskCode: node.code,
        taskUrn: node.urn,
        ownerFiles: [...node.ownerFiles],
        runtime,
        spawned: false,
      })),
      stalledMembers: stalls.stalled,
      notifiedSeqs: stalls.notifiedSeqs,
    };
  }

  const dispatched: AutopilotDispatchEntry[] = [];
  if (frontier.length > 0) {
    await initOrTitleSwarm(store, repoRoot, {
      swarmId,
      planId: bundle.manifest.plan_id,
      title: `Autopilot: ${bundle.manifest.title}`,
    });

    for (const node of frontier) {
      const name = workerNameForTask(node.code);
      const added = await addSwarmWorker(store, repoRoot, {
        swarmId,
        planId: bundle.manifest.plan_id,
        name,
        taskCode: node.code,
        runtime,
        spawn: spawnWorkers,
      });
      dispatched.push({
        name: added.member.name,
        taskCode: node.code,
        taskUrn: node.urn,
        ownerFiles: [...node.ownerFiles],
        briefSeq: added.briefSeq,
        runtime: added.member.runtime,
        spawned: added.member.pid !== null,
      });
    }
  }

  return {
    planId: bundle.manifest.plan_id,
    dryRun: false,
    frontierCount: frontier.length,
    dispatched,
    stalledMembers: stalls.stalled,
    notifiedSeqs: stalls.notifiedSeqs,
  };
}

function formatAutopilotText(res: AutopilotCycleResult): string {
  const mode = res.dryRun ? "DRY-RUN" : "DISPATCHED";
  const lines = [
    `Autopilot (Bagi Crayon) [${mode}] buku=${res.planId} siap-garap=${res.frontierCount} bengong=${res.stalledMembers.length}`,
  ];
  for (const item of res.dispatched) {
    lines.push(
      `  - ${item.name} -> ${item.taskCode} (crayon=${item.runtime}, file=${item.ownerFiles.length}, jalan=${item.spawned})`,
    );
  }
  return lines.join("\n");
}

export async function cmdAutopilot(
  repoRoot: string,
  args: ParsedArgs,
  store: BrainStorageDriver,
  json: boolean,
): Promise<void> {
  const planId = args.positional[0] ?? (typeof args.flags.plan === "string" ? args.flags.plan : undefined);
  const rawMax = args.flags["max-parallel"];
  const maxParallel = typeof rawMax === "string" ? Number.parseInt(rawMax, 10) || 3 : 3;
  const runtime = typeof args.flags.runtime === "string" ? args.flags.runtime : "auto";
  const swarmId = typeof args.flags.swarm === "string" ? args.flags.swarm : "default";

  const result = await runAutopilotCycle(store, repoRoot, {
    planId,
    maxParallel,
    runtime,
    dryRun: Boolean(args.flags["dry-run"]),
    spawn: Boolean(args.flags.spawn),
    swarmId,
  });

  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatAutopilotText(result)}\n`);
  }
}
