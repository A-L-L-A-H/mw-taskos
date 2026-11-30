/**
 * Proof-Carrying Task Runner — main entry point.
 *
 * End-to-end state machine: verify -> scope check -> seal DAG-Merkle evidence
 * -> bounded-attempt circuit breaker -> atomic `git commit --only`.
 */

import type { BrainStorageDriver } from "../../brain/storage.js";
import type { LoadedPlanBundle, PlanTaskIR, ModelTier, TaskLifecycle } from "../../core/types.js";
import { discoverPlans } from "../../core/loader.js";
import { buildWorkUrn } from "../../core/urn.js";
import {
  inspectChangedFiles,
  checkOwnerFileScope,
  executeVerifyCommands,
  captureBaselineDirtyFiles,
} from "../scope-gate.js";
import type {
  CompleteMicroTaskOptions,
  CompleteMicroTaskResult,
  FailureInfo,
  VerifyResult,
  ScopeCheckResult,
} from "./types.js";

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
  getNextReadyFrontier,
  releaseTaskLease,
  blockTask,
  updateWaveJson,
} from "./state.js";
export { blockTask, updateWaveJson } from "./state.js";
import { collectParentProofHashes } from "./collect-parent-proofs.js";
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
  const parentProofHashes = await collectParentProofHashes(
    store,
    targetTask,
    bundle,
    planId
  );
  if (parentProofHashes.length < targetTask.graph.depends_on.length) {
    return {
      ok: false,
      taskCode: taskId,
      error: "DEPENDENCY_NOT_DONE: predecessor tasks not completed",
    };
  }

  // 3. Claim lease (or verify we hold it)
  const leaseResult = await handleLeaseClaim(store, targetTask, {
    ...options,
    repoRoot,
  } as CompleteMicroTaskOptions & { repoRoot: string });

  if (!leaseResult.ok) {
    return { ok: false, taskCode: taskId, error: leaseResult.error ?? "LEASE_FAILED" };
  }

  // 4. Resolve claim-time baseline dirty files if requireCleanScope
  const requireCleanScope =
    options.requireCleanScope ?? executionPolicy.require_clean_scope ?? true;
  let baselineDirtyFiles: string[] = [];
  if (requireCleanScope) {
    baselineDirtyFiles = await resolveBaselineFiles(
      options.baselineDirtyFiles,
      leaseResult.lease?.baseline_dirty_json,
      await captureBaselineDirtyFiles(repoRoot, {
        gitRunner: options.gitRunner,
        targetPaths: [...targetTask.governance.owner_files, ...(targetTask.governance.owner_globs ?? [])],
      })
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
      [`.plan/${planId}/`, `.plan/.brain/`, `.plan/memory/`],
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
      });

      // Circuit breaker logic
      if (attemptNumber >= maxAttempts) {
        // Block the task
        await blockTask(store, repoRoot, planId, targetTask.code, {
          reason: verifyFailed
            ? "VERIFY_FAILED_MAX_ATTEMPTS"
            : "SCOPE_VIOLATION_MAX_ATTEMPTS",
          attempts: attemptNumber,
          modelTier: options.modelTier ?? "flash",
        });

        // Release lease
        await releaseTaskLease(store, targetTask.urn, options.sessionId, repoRoot);

        // Get next ready frontier
        const nextReady = await getNextReadyFrontier(store, repoRoot, planId);

        return {
          ok: false,
          taskCode: targetTask.code,
          error: verifyFailed
            ? "VERIFY_FAILED_MAX_ATTEMPTS"
            : "SCOPE_VIOLATION_MAX_ATTEMPTS",
          blocked: true,
          nextReadyFrontier: nextReady,
        };
      }

      // Escalate model tier
      const escalationChain = executionPolicy.escalation_chain ?? [
        "fast",
        "standard",
        "deep",
        "human",
      ];
      const currentTier =
        options.modelTier ??
        targetTask.lifecycle.model_tier ??
        executionPolicy.default_model_tier;
      const currentIndex = escalationChain.indexOf(currentTier);
      const nextTier =
        currentIndex >= 0 && currentIndex + 1 < escalationChain.length
          ? escalationChain[currentIndex + 1]
          : currentTier;

      // Persist the escalation
      await persistEscalation(
        store,
        repoRoot,
        planId,
        targetTask.code,
        attemptNumber,
        nextTier
      );

      // Release lease on non-terminal failure
      await releaseTaskLease(store, targetTask.urn, options.sessionId, repoRoot);

      return {
        ok: false,
        taskCode: targetTask.code,
        error: verifyFailed ? "VERIFY_FAILED" : "SCOPE_VIOLATION",
        nextReadyFrontier: [],
        nextModelTier: nextTier,
        attempts: attemptNumber,
      };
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

export async function recordMicroTaskFailure(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string,
  taskId: string,
  failureInfo: FailureInfo
): Promise<void> {
  await recordFailureEpisode(store, repoRoot, {
    taskCode: taskId,
    planId,
    verifyResults: failureInfo.verifyResults,
    scopeCheck: failureInfo.scopeCheck,
    attemptNumber: failureInfo.attemptNumber,
  });
}

export { persistEscalation, getNextReadyFrontier } from "./state.js";

// Re-export types
export type {
  CompleteMicroTaskOptions,
  CompleteMicroTaskResult,
  FailureInfo,
  VerifyResult,
  ScopeCheckResult,
} from "./types.js";