/**
 * Task State Management — lease handling, escalation, blocking, and wave JSON updates.
 */

import { join } from "node:path";
import { readdir, readFile, writeFile } from "node:fs/promises";
import type { BrainStorageDriver } from "../../brain/storage.js";
import type {
  LoadedPlanBundle,
  PlanTaskIR,
  TaskLifecycle,
  ModelTier,
  ExecutionPolicy,
} from "../../core/types.js";
import { normalizeModelTier } from "../../core/types.js";
import { matchesTaskIdentifier } from "../../core/urn.js";
import { claimTaskLease, releaseTaskLease } from "../lease-manager.js";
import { collectParentProofHashes } from "./collect-parent-proofs.js";
import type { CompleteMicroTaskOptions, VerifyResult, ScopeCheckResult } from "./types.js";
import { buildWorkUrn } from "../../core/urn.js";
import { loadWorkspacePolicy } from "../../core/policy.js";
import { recordEpisode } from "../../brain/episodic-memory.js";

export async function handleLeaseClaim(
  store: BrainStorageDriver,
  task: PlanTaskIR,
  options: CompleteMicroTaskOptions & { readonly repoRoot?: string }
): Promise<ReturnType<typeof claimTaskLease>> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const { policy } = loadWorkspacePolicy(options.repoRoot);

  // Baseline must be claim-time state persisted across lease release: after a
  // failed attempt the lease is released, and re-capturing at complete-time would
  // exempt files created after the original claim (rogue edits bypass the gate).
  let baselineDirtyFiles = options.baselineDirtyFiles;
  if (baselineDirtyFiles === undefined) {
    const prior = store.all(
      `SELECT baseline_dirty_json FROM leases WHERE task_urn = ? ORDER BY acquired_at DESC LIMIT 1;`,
      task.urn
    ) as Array<{ baseline_dirty_json?: string }>;
    const raw = prior[0]?.baseline_dirty_json;
    if (raw && raw.trim().startsWith("[")) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
          baselineDirtyFiles = [...parsed];
        }
      } catch {
        // Fall through to fresh capture below.
      }
    }
    if (baselineDirtyFiles === undefined && options.repoRoot) {
      try {
        const { captureBaselineDirtyFiles } = await import("../scope-gate.js");
        baselineDirtyFiles = await captureBaselineDirtyFiles(options.repoRoot, {
          targetPaths: [...task.governance.owner_files, ...(task.governance.owner_globs ?? [])],
        });
      } catch {
        // Fail-closed: empty baseline surfaces as scope violations in step 6.
      }
    }
  }

  return claimTaskLease(store, {
    taskUrn: task.urn,
    agentRuntime: options.agentRuntime,
    sessionId: options.sessionId,
    modelTier: options.modelTier,
    ttlSec: policy.leaseTtlSec,
    nowIso,
    repoRoot: options.repoRoot ?? "",
    baselineDirtyFiles,
  });
}

export async function resolveBaselineFiles(
  explicit: readonly string[] | undefined,
  storedJson: string | undefined,
  freshlyCaptured: readonly string[]
): Promise<string[]> {
  if (explicit !== undefined) return [...explicit];
  if (storedJson && storedJson.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(storedJson) as unknown;
      if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
        return [...parsed];
      }
    } catch {
      // Fall back to freshly captured baseline.
    }
  }
  return [...freshlyCaptured];
}

export function collectSiblingScopePatterns(
  store: BrainStorageDriver,
  bundle: LoadedPlanBundle,
  targetTaskUrn: string,
  nowIso: string,
  leaseAcquiredAt?: string
): string[] {
  const activeLeases = store.all(
    "SELECT task_urn FROM leases WHERE released = 0 AND expires_at > ? AND task_urn != ?;",
    nowIso,
    targetTaskUrn
  ) as Array<{ task_urn: string }>;

  const siblingUrns = new Set(activeLeases.map((r) => r.task_urn));

  if (leaseAcquiredAt) {
    const concurrentLeases = store.all(
      "SELECT task_urn FROM leases WHERE task_urn != ? AND (acquired_at >= ? OR renewed_at >= ?);",
      targetTaskUrn,
      leaseAcquiredAt,
      leaseAcquiredAt
    ) as Array<{ task_urn: string }>;
    for (const row of concurrentLeases) siblingUrns.add(row.task_urn);

    const completedSiblings = store.all(
      "SELECT task_urn FROM proof_ledger WHERE plan_id = ? AND recorded_at >= ? AND task_urn != ?;",
      bundle.manifest.plan_id,
      leaseAcquiredAt,
      targetTaskUrn
    ) as Array<{ task_urn: string }>;
    for (const row of completedSiblings) siblingUrns.add(row.task_urn);
  }

  const patterns: string[] = [];
  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      if (siblingUrns.has(task.urn)) {
        patterns.push(...task.governance.owner_files, ...(task.governance.owner_globs ?? []));
      }
    }
  }
  return patterns;
}

export async function recordFailureEpisode(
  store: BrainStorageDriver,
  repoRoot: string,
  params: {
    taskCode: string;
    planId: string;
    verifyResults: VerifyResult[];
    scopeCheck: ScopeCheckResult;
    attemptNumber: number;
    reason?: string;
    ownerFiles?: readonly string[];
    taskUrn?: string;
  }
): Promise<void> {
  const { taskCode, planId, verifyResults, scopeCheck, attemptNumber, reason } = params;

  const failedCommands = verifyResults
    .filter((r) => r.exitCode !== 0)
    .map((r) => r.cmd);
  const scopeViolations = scopeCheck.outOfScopeFiles;
  const resolved =
    params.ownerFiles && params.ownerFiles.length > 0 && params.taskUrn
      ? { taskUrn: params.taskUrn, ownerFiles: [...params.ownerFiles] }
      : await resolveTaskDetails(repoRoot, planId, taskCode);
  const ownerFiles =
    params.ownerFiles && params.ownerFiles.length > 0
      ? [...params.ownerFiles]
      : scopeCheck.ownedChanged.length > 0
        ? [...scopeCheck.ownedChanged]
        : resolved.ownerFiles;
  const taskUrn = params.taskUrn ?? resolved.taskUrn;

  await recordEpisode(store, repoRoot, {
    summary: `Task ${taskCode} attempt ${attemptNumber} failed: ${
      failedCommands.join(", ") ||
      (scopeViolations.length > 0
        ? `scope violation: ${scopeViolations.join(", ")}`
        : reason?.trim() || "unknown"
      )
    }`,
    kind: "failure",
    failure_pattern: scopeViolations.length > 0 ? "scope_violation" : "verify_failed",
    owner_files: ownerFiles,
    task_urn: taskUrn,
    plan_id: planId,
    importance_bps: 8000,
  });
}

async function resolveTaskDetails(
  repoRoot: string,
  planId: string,
  taskCode: string
): Promise<{ taskUrn: string; ownerFiles: string[] }> {
  try {
    const { discoverPlans } = await import("../../core/loader.js");
    const bundles = await discoverPlans(repoRoot);
    const bundle = bundles.find((b) => b.manifest.plan_id === planId);
    if (!bundle) return { taskUrn: `urn:mw:work:${planId}:${taskCode}`, ownerFiles: [] };
    const repo = bundle.manifest.repo;
    for (const wave of bundle.waves) {
      const task = wave.tasks.find((t) => matchesTaskIdentifier(t, taskCode));
      if (task) {
        const ownerFiles =
          task.governance.owner_files.length > 0
            ? [...task.governance.owner_files]
            : [...(task.governance.owner_globs ?? [])];
        return {
          taskUrn:
            task.urn ||
            buildWorkUrn({
              org: repo.org,
              repo: repo.name,
              planId,
              waveId: wave.wave_id,
              taskId: task.code,
            }),
          ownerFiles,
        };
      }
    }
    return {
      taskUrn: buildWorkUrn({
        org: repo.org,
        repo: repo.name,
        planId,
        taskId: taskCode,
      }),
      ownerFiles: [],
    };
  } catch {
    return { taskUrn: `urn:mw:work:${planId}:${taskCode}`, ownerFiles: [] };
  }
}

export interface EscalationDecision {
  readonly currentTier: ModelTier;
  readonly nextTier: ModelTier;
  readonly reachedHuman: boolean;
  readonly shouldBlock: boolean;
}

export function resolveEscalationDecision(
  executionPolicy: ExecutionPolicy,
  currentTierInput: ModelTier | undefined,
  attemptNumber: number
): EscalationDecision {
  const escalationChain: readonly ModelTier[] =
    executionPolicy.escalation_chain && executionPolicy.escalation_chain.length > 0
      ? executionPolicy.escalation_chain
      : ["fast", "standard", "deep", "human"];
  const currentTier: ModelTier = currentTierInput ?? executionPolicy.default_model_tier ?? "fast";
  const normalizedCurrent = normalizeModelTier(currentTier);
  const normalizedChain = escalationChain.map((tier) => normalizeModelTier(tier));
  const currentIndex = normalizedChain.indexOf(normalizedCurrent);
  const nextTier: ModelTier =
    currentIndex >= 0 && currentIndex + 1 < escalationChain.length
      ? escalationChain[currentIndex + 1]!
      : currentTier;
  const reachedHuman = normalizeModelTier(nextTier) === "human";
  const shouldBlock = reachedHuman || attemptNumber >= executionPolicy.max_attempts_per_task;
  return { currentTier, nextTier, reachedHuman, shouldBlock };
}

export async function blockTask(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string,
  taskId: string,
  params: { reason: string; attempts: number; modelTier: ModelTier }
): Promise<void> {
  const { reason, attempts, modelTier } = params;

  store.transactionImmediate((tx) => {
    tx.run(
      `UPDATE nodes SET status = 'blocked', delivery_stage = 'na', attempts = ?, metadata_json = ?
       WHERE code = ? AND plan_id = ?;`,
      attempts,
      JSON.stringify({
        blocked_reason: reason,
        blocked_at: new Date().toISOString(),
        attempts,
        model_tier: modelTier,
      }),
      taskId,
      planId
    );
  });

  await updateWaveJson(repoRoot, planId, taskId, {
    status: "blocked",
    delivery_stage: "na",
    attempts,
    model_tier: modelTier,
    blocked_reason: reason,
  });
}

export async function persistEscalation(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string,
  taskId: string,
  attempts: number,
  modelTier: ModelTier
): Promise<void> {
  // Update brain nodes table
  store.transactionImmediate((tx) => {
    tx.run(
      `UPDATE nodes SET attempts = ?, metadata_json = json_set(
         COALESCE(metadata_json, '{}'),
         '$.model_tier',
         ?
       ) WHERE code = ? AND plan_id = ?;`,
      attempts,
      modelTier,
      taskId,
      planId
    );
  });

  // Update wave JSON task.lifecycle
  await updateWaveJson(repoRoot, planId, taskId, {
    attempts,
    model_tier: modelTier,
  });
}

async function updateWaveJson(
  repoRoot: string,
  planId: string,
  taskId: string,
  updates: Record<string, unknown>
): Promise<void> {
  const waveDir = join(repoRoot, ".plan", planId, "waves");
  try {
    const files = await readdir(waveDir);
    for (const file of files) {
      if (file.endsWith(".json")) {
        const wavePath = join(waveDir, file);
        const content = await readFile(wavePath, "utf8");
        const wave = JSON.parse(content);
        const task = wave.tasks.find((t: PlanTaskIR) => t.code === taskId);
        if (task) {
          const updatedLifecycle: TaskLifecycle = {
            ...task.lifecycle,
            status: (updates.status as TaskLifecycle["status"]) ?? task.lifecycle.status,
            delivery_stage: (updates.delivery_stage as TaskLifecycle["delivery_stage"]) ??
              task.lifecycle.delivery_stage,
            model_tier: (updates.model_tier as ModelTier) ?? task.lifecycle.model_tier,
            risk_tier: task.lifecycle.risk_tier,
            attempts:
              typeof updates.attempts === "number"
                ? updates.attempts
                : task.lifecycle.attempts,
            ...(typeof updates.blocked_reason === "string"
              ? { blocked_reason: updates.blocked_reason }
              : task.lifecycle.blocked_reason
                ? { blocked_reason: task.lifecycle.blocked_reason }
                : {}),
          };

          const updatedProjections = {
            ...task.projections,
            evidence_ref: updates.evidence_ref ?? task.projections.evidence_ref,
            commit_sha: updates.commit_sha ?? task.projections.commit_sha,
          };

          const updatedTask: PlanTaskIR = {
            ...task,
            lifecycle: updatedLifecycle,
            projections: updatedProjections,
          } as PlanTaskIR;

          const updatedWave = {
            ...wave,
            tasks: wave.tasks.map((t: PlanTaskIR) =>
              t.code === taskId ? updatedTask : t
            ),
          };
          await writeFile(wavePath, JSON.stringify(updatedWave, null, 2), "utf8");
          break;
        }
      }
    }
  } catch {
    // wave dir doesn't exist
  }
}

export async function getNextReadyFrontier(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string
): Promise<string[]> {
  const { discoverPlans } = await import("../../core/loader.js");
  const bundles = await discoverPlans(repoRoot);
  const bundle = bundles.find((b) => b.manifest.plan_id === planId);
  if (!bundle) return [];

  const ready: string[] = [];
  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      if (task.lifecycle.status === "todo" || task.lifecycle.status === "backlog") {
        const depsDone = task.graph.depends_on.every((depCode) => {
          const depTask = bundle.waves
            .flatMap((w) => w.tasks)
            .find((t) => t.code === depCode);
          return depTask?.lifecycle.status === "done";
        });
        if (depsDone) {
          ready.push(task.code);
        }
      }
    }
  }
  return ready;
}

// Export for use by other modules
export { releaseTaskLease } from "../lease-manager.js";
export { updateWaveJson };