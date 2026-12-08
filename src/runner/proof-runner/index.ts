/**
 * Proof-Carrying Task Runner — main entry point.
 *
 * End-to-end state machine: verify -> scope check -> seal DAG-Merkle evidence
 * -> bounded-attempt circuit breaker -> atomic `git commit --only`.
 */

import type { BrainStorageDriver } from "../../brain/storage.js";
import type { LoadedPlanBundle, PlanTaskIR, ModelTier, TaskLifecycle } from "../../core/types.js";
import { normalizeModelTier } from "../../core/types.js";
import { discoverPlans } from "../../core/loader.js";
import { buildWorkUrn, matchesTaskIdentifier, parseWorkUrn } from "../../core/urn.js";
import {
  EVENT_DEFAULT_SEVERITY,
  type PlanLifecycleEvent,
  type PlanTelemetrySink,
} from "../../adapters/telemetry.adapter.js";
import {
  inspectChangedFiles,
  checkOwnerFileScope,
  executeVerifyCommands,
  captureBaselineDirtyFiles,
} from "../scope-gate.js";
import type {
  CompleteMicroTaskOptions as BaseCompleteMicroTaskOptions,
  CompleteMicroTaskResult as BaseCompleteMicroTaskResult,
  FailureInfo,
  VerifyResult,
  ScopeCheckResult,
} from "./types.js";

export interface CompleteMicroTaskOptions extends BaseCompleteMicroTaskOptions {
  readonly telemetrySink?: PlanTelemetrySink;
}

export interface CompleteMicroTaskResult extends BaseCompleteMicroTaskResult {
  readonly lifecycleEvent?: PlanLifecycleEvent;
}

import { runVerification, checkVerificationResults } from "./verify.js";
import {
  createProofEnvelope,
  writeProofFile,
  updateProofLedger,
  recordSuccessEpisode,
} from "./proof.js";
import {
  handleLeaseClaim,
  resolveBaselineFiles,
  collectSiblingScopePatterns,
  recordFailureEpisode,
  persistEscalation,
  resolveEscalationDecision,
  getNextReadyFrontier,
  releaseTaskLease,
  blockTask,
  updateWaveJson,
} from "./state.js";
export { blockTask, updateWaveJson } from "./state.js";
import { collectParentProofStatus } from "./collect-parent-proofs.js";
import { atomicCommit } from "./commit.js";

export async function completeMicroTask(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string,
  taskId: string,
  options: CompleteMicroTaskOptions
): Promise<CompleteMicroTaskResult> {
  const nowIso = options.nowIso ?? new Date().toISOString();

  // 1. Load the plan bundle and find the task
  const bundles = await discoverPlans(repoRoot);
  const bundle = bundles.find((b) => b.manifest.plan_id === planId);
  if (!bundle) {
    return { ok: false, taskCode: taskId, error: `Plan ${planId} not found` };
  }

  let targetTask: PlanTaskIR | null = null;
  for (const wave of bundle.waves) {
    const found = wave.tasks.find((t) => t.code === taskId);
    if (found) {
      targetTask = found;
      break;
    }
  }

  if (!targetTask) {
    return { ok: false, taskCode: taskId, error: `Task ${taskId} not found in plan ${planId}` };
  }

  const executionPolicy = bundle.manifest.execution_policy;
  const maxAttempts = executionPolicy.max_attempts_per_task;
  const currentAttempts = targetTask.lifecycle.attempts;
  const attemptNumber = currentAttempts + 1;

  // 2. Check dependencies are done/skipped and collect parent proof hashes
  const parentCheck = await collectParentProofStatus(
    store,
    targetTask,
    bundle,
    planId
  );
  if (!parentCheck.satisfied) {
    return {
      ok: false,
      taskCode: taskId,
      error: `DEPENDENCY_NOT_DONE: predecessor tasks not completed (${parentCheck.missingDeps.join(", ")})`,
    };
  }
  const parentProofHashes = [...parentCheck.hashes];

  // 3. Claim lease (or verify we hold it)
  const leaseResult = await handleLeaseClaim(store, targetTask, {
    ...options,
    repoRoot,
  } as CompleteMicroTaskOptions & { repoRoot: string });

  if (!leaseResult.ok) {
    return { ok: false, taskCode: taskId, error: leaseResult.error ?? "LEASE_FAILED" };
  }

  // 4. Resolve claim-time baseline dirty files if requireCleanScope (fail-closed when absent)
  const requireCleanScope =
    options.requireCleanScope ?? executionPolicy.require_clean_scope ?? true;
  let baselineDirtyFiles: string[] = [];
  if (requireCleanScope) {
    baselineDirtyFiles = await resolveBaselineFiles(
      options.baselineDirtyFiles,
      leaseResult.lease?.baseline_dirty_json,
      []
    );
  }

  try {
    // 5. Run verify commands
    const verifyResults = await runVerification(targetTask, repoRoot, options);

    // 6. Scope check
    const ownedPatterns = [
      ...targetTask.governance.owner_files,
      ...(targetTask.governance.owner_globs ?? []),
    ];
    const changedFilesResult = await inspectChangedFiles(repoRoot, {
      gitRunner: options.gitRunner,
      targetPaths: ownedPatterns,
    });

    const concurrentSiblingPatterns = requireCleanScope
      ? collectSiblingScopePatterns(
          store,
          bundle,
          targetTask.urn,
          nowIso,
          leaseResult.lease?.acquired_at
        )
      : [];

    const scopeCheck = checkOwnerFileScope(
      changedFilesResult.all,
      ownedPatterns,
      [
        `.plan/${planId}/`,
        ".plan/**",
        ".plan/.brain/",
        ".plan/memory/",
        ".plan/evidence/",
      ],
      requireCleanScope ? baselineDirtyFiles : changedFilesResult.all,
      concurrentSiblingPatterns
    );

    // 7. Check if any verify command failed
    const verifyFailed = checkVerificationResults(verifyResults);
    const hasScopeViolation = !scopeCheck.ok;

    if (verifyFailed || hasScopeViolation) {
      // Record failure episode
      await recordFailureEpisode(store, repoRoot, {
        taskCode: targetTask.code,
        planId,
        verifyResults,
        scopeCheck,
        attemptNumber,
        ownerFiles:
          scopeCheck.ownedChanged.length > 0
            ? scopeCheck.ownedChanged
            : targetTask.governance.owner_files,
        taskUrn: targetTask.urn,
      });

      const failureResult = await applyFailureEscalation(store, repoRoot, {
        planId,
        task: targetTask,
        attemptNumber,
        currentTier: options.modelTier ?? targetTask.lifecycle.model_tier,
        executionPolicy,
        failureKind: verifyFailed ? "verify" : "scope",
        nowIso,
        telemetrySink: options.telemetrySink,
      });

      await releaseTaskLease(store, targetTask.urn, options.sessionId, repoRoot);

      if (failureResult.blocked) {
        const nextReady = await getNextReadyFrontier(store, repoRoot, planId);
        return {
          ...failureResult,
          nextReadyFrontier: nextReady,
        };
      }

      return failureResult;
    }

    // 8. Success path - seal proof envelope
    const proofEnvelope = await createProofEnvelope(
      targetTask,
      parentProofHashes,
      verifyResults,
      scopeCheck,
      options,
      executionPolicy
    );

    // 9. Write evidence proof file
    const proofPath = await writeProofFile(
      repoRoot,
      planId,
      targetTask.code,
      proofEnvelope
    );

    // 10. Update proof ledger with merkle root
    await updateProofLedger(store, proofEnvelope, planId);

    // 11. Update wave JSON status
    const evidenceRef = `.plan/${planId}/evidence/${targetTask.code}.proof.json`;
    await updateWaveJson(repoRoot, planId, targetTask.code, {
      status: "done",
      delivery_stage: "verified_dev",
      evidence_ref: evidenceRef,
    });

    // 12. Record fixed_by episode if there were previous attempts
    await recordSuccessEpisode(store, repoRoot, targetTask, planId, attemptNumber);

    // 13. Release lease
    await releaseTaskLease(store, targetTask.urn, options.sessionId, repoRoot);

    // 14. Auto-commit if requested
    let commitSha: string | undefined;
    if (options.autoCommit) {
      commitSha = await atomicCommit(
        repoRoot,
        scopeCheck.ownedChanged,
        bundle,
        targetTask.code,
        targetTask
      );
    }

    return {
      ok: true,
      taskCode: targetTask.code,
      proofPath,
      commitSha,
    };
  } catch (e) {
    await releaseTaskLease(store, targetTask.urn, options.sessionId, repoRoot);
    const err = e as Error;
    return { ok: false, taskCode: targetTask.code, error: err.message };
  }
}

async function applyFailureEscalation(
  store: BrainStorageDriver,
  repoRoot: string,
  params: {
    planId: string;
    task: PlanTaskIR;
    attemptNumber: number;
    currentTier: ModelTier | undefined;
    executionPolicy: LoadedPlanBundle["manifest"]["execution_policy"];
    failureKind: "verify" | "scope" | "manual";
    reason?: string;
    nowIso: string;
    telemetrySink?: PlanTelemetrySink;
  }
): Promise<CompleteMicroTaskResult> {
  const {
    planId,
    task,
    attemptNumber,
    currentTier,
    executionPolicy,
    failureKind,
    reason,
    nowIso,
    telemetrySink,
  } = params;

  const decision = resolveEscalationDecision(executionPolicy, currentTier, attemptNumber);
  const waveId = parseWorkUrn(task.urn)?.waveId;

  if (decision.shouldBlock) {
    const blockReason =
      failureKind === "verify"
        ? attemptNumber >= executionPolicy.max_attempts_per_task
          ? "VERIFY_FAILED_MAX_ATTEMPTS"
          : "VERIFY_FAILED_HUMAN_ESCALATION"
        : failureKind === "scope"
          ? attemptNumber >= executionPolicy.max_attempts_per_task
            ? "SCOPE_VIOLATION_MAX_ATTEMPTS"
            : "SCOPE_VIOLATION_HUMAN_ESCALATION"
          : reason?.trim() ||
            (decision.reachedHuman ? "MANUAL_FAILURE_HUMAN_ESCALATION" : "MANUAL_FAILURE_MAX_ATTEMPTS");
    const blockTier: ModelTier = decision.reachedHuman
      ? "human"
      : normalizeModelTier(decision.currentTier ?? "fast");

    await blockTask(store, repoRoot, planId, task.code, {
      reason: blockReason,
      attempts: attemptNumber,
      modelTier: blockTier,
    });

    const lifecycleEvent: PlanLifecycleEvent = {
      name: "task.blocked",
      severity: EVENT_DEFAULT_SEVERITY["task.blocked"],
      planId,
      taskCode: task.code,
      ...(waveId ? { waveId } : {}),
      attempts: attemptNumber,
      modelTier: blockTier,
      reason: blockReason,
      timestamp: nowIso,
    };
    telemetrySink?.(lifecycleEvent);

    return {
      ok: false,
      taskCode: task.code,
      error: blockReason,
      blocked: true,
      nextModelTier: blockTier,
      attempts: attemptNumber,
      lifecycleEvent,
    };
  }

  await persistEscalation(
    store,
    repoRoot,
    planId,
    task.code,
    attemptNumber,
    decision.nextTier
  );

  const escalateReason =
    failureKind === "verify"
      ? "VERIFY_FAILED"
      : failureKind === "scope"
        ? "SCOPE_VIOLATION"
        : reason?.trim() || "MANUAL_FAILURE";

  const lifecycleEvent: PlanLifecycleEvent = {
    name: "task.retry_escalated",
    severity: EVENT_DEFAULT_SEVERITY["task.retry_escalated"],
    planId,
    taskCode: task.code,
    ...(waveId ? { waveId } : {}),
    attempts: attemptNumber,
    modelTier: decision.nextTier,
    reason: escalateReason,
    timestamp: nowIso,
  };
  telemetrySink?.(lifecycleEvent);

  return {
    ok: false,
    taskCode: task.code,
    error: escalateReason,
    blocked: false,
    nextReadyFrontier: [],
    nextModelTier: decision.nextTier,
    attempts: attemptNumber,
    lifecycleEvent,
  };
}

export async function recordMicroTaskFailure(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string,
  taskId: string,
  failureInfo: FailureInfo
): Promise<CompleteMicroTaskResult> {
  const nowIso = new Date().toISOString();
  const bundles = await discoverPlans(repoRoot);
  const bundle = bundles.find((b) => b.manifest.plan_id === planId);
  let targetTask: PlanTaskIR | null = null;
  if (bundle) {
    for (const wave of bundle.waves) {
      const found = wave.tasks.find((t) => matchesTaskIdentifier(t, taskId));
      if (found) {
        targetTask = found;
        break;
      }
    }
  }

  const attemptNumber = targetTask
    ? Math.max(failureInfo.attemptNumber, targetTask.lifecycle.attempts + 1)
    : failureInfo.attemptNumber;
  const resolvedOwnerFiles =
    failureInfo.scopeCheck.ownedChanged.length > 0
      ? [...failureInfo.scopeCheck.ownedChanged]
      : targetTask
        ? targetTask.governance.owner_files.length > 0
          ? [...targetTask.governance.owner_files]
          : [...(targetTask.governance.owner_globs ?? [])]
        : [];

  await recordFailureEpisode(store, repoRoot, {
    taskCode: targetTask?.code ?? taskId,
    planId,
    verifyResults: failureInfo.verifyResults,
    scopeCheck: failureInfo.scopeCheck,
    attemptNumber,
    reason: failureInfo.reason,
    ownerFiles: resolvedOwnerFiles,
    ...(targetTask ? { taskUrn: targetTask.urn } : {}),
  });

  if (!bundle || !targetTask) {
    return {
      ok: false,
      taskCode: taskId,
      error: failureInfo.reason?.trim() || "MANUAL_FAILURE",
      attempts: attemptNumber,
    };
  }

  return applyFailureEscalation(store, repoRoot, {
    planId,
    task: targetTask,
    attemptNumber,
    currentTier: targetTask.lifecycle.model_tier,
    executionPolicy: bundle.manifest.execution_policy,
    failureKind: "manual",
    reason: failureInfo.reason,
    nowIso,
  });
}

export { persistEscalation, getNextReadyFrontier } from "./state.js";

// Re-export types
export type {
  FailureInfo,
  VerifyResult,
  ScopeCheckResult,
} from "./types.js";