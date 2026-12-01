/**
 * Proof Sealing — creates and persists proof envelopes with Merkle DAG.
 */

import { join } from "node:path";
import { writeFile, mkdir } from "node:fs/promises";
import type { BrainStorageDriver } from "../../brain/storage.js";
import { sealProofEnvelope, computeMerkleRoot } from "../../brain/merkle-dag.js";
import { recordEpisode } from "../../brain/episodic-memory.js";
import type { PlanTaskIR, LoadedPlanBundle } from "../../core/types.js";
import type { CompleteMicroTaskOptions, VerifyResult, ScopeCheckResult } from "./types.js";
import type { ProofEnvelope } from "../../brain/merkle-dag.js";

export async function createProofEnvelope(
  task: PlanTaskIR,
  parentProofHashes: readonly string[],
  verifyResults: VerifyResult[],
  scopeCheck: ScopeCheckResult,
  options: CompleteMicroTaskOptions,
  executionPolicy: LoadedPlanBundle["manifest"]["execution_policy"]
): Promise<ProofEnvelope> {
  const nowIso = options.nowIso ?? new Date().toISOString();

  return sealProofEnvelope(
    {
      schema_version: "1.0.0",
      task_urn: task.urn,
      code: task.code,
      parent_proof_hashes: [...parentProofHashes],
      commands: verifyResults.map((r) => ({
        cmd: r.cmd,
        exit_code: r.exitCode,
        duration_ms: r.durationMs,
        stdout_sha256: r.stdoutSha256,
        stderr_sha256: r.stderrSha256,
        redacted_excerpt: r.redactedExcerpt,
      })),
      diff_files: [...scopeCheck.ownedChanged],
      owner_files_verified: scopeCheck.ok,
      acceptance_criteria_state: task.verification.acceptance_criteria.map((c) => ({
        criterion: c,
        satisfied: true,
      })),
      commit_sha: null,
      model_tier: options.modelTier ?? task.lifecycle.model_tier ?? executionPolicy.default_model_tier,
      agent_runtime: options.agentRuntime,
      verified_at: nowIso,
    },
    [...parentProofHashes]
  );
}

export async function writeProofFile(
  repoRoot: string,
  planId: string,
  taskId: string,
  proofEnvelope: ProofEnvelope
): Promise<string> {
  const evidenceDir = join(repoRoot, ".plan", planId, "evidence");
  await mkdir(evidenceDir, { recursive: true });
  const proofPath = join(evidenceDir, `${taskId}.proof.json`);
  await writeFile(proofPath, JSON.stringify(proofEnvelope, null, 2), "utf8");
  return proofPath;
}

export async function updateProofLedger(
  store: BrainStorageDriver,
  proofEnvelope: ProofEnvelope,
  planId: string
): Promise<string> {
  const merkleRoot = computeMerkleRoot([
    proofEnvelope.envelope_sha256,
    ...proofEnvelope.parent_proof_hashes,
  ]);

  // Extract wave_id from task_urn: urn:mw:work:org/repo:planId:W1/T01
  const waveIdMatch = proofEnvelope.task_urn.match(/:(W\d+)\//);
  const waveId = waveIdMatch ? waveIdMatch[1] : "";

  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT OR REPLACE INTO proof_ledger
       (envelope_sha256, task_urn, task_code, plan_id, wave_id,
        verify_exit_code, parent_proof_hashes, merkle_root, evidence_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      proofEnvelope.envelope_sha256,
      proofEnvelope.task_urn,
      proofEnvelope.code,
      planId,
      waveId,
      0,
      JSON.stringify(proofEnvelope.parent_proof_hashes),
      merkleRoot,
      JSON.stringify(proofEnvelope)
    );
  });

  return merkleRoot;
}

export async function recordSuccessEpisode(
  store: BrainStorageDriver,
  repoRoot: string,
  task: PlanTaskIR,
  planId: string,
  attemptNumber: number
): Promise<void> {
  if (attemptNumber > 1) {
    await recordEpisode(store, repoRoot, {
      summary: `Task ${task.code} fixed after ${attemptNumber - 1} failed attempts`,
      kind: "fix",
      failure_pattern: "retry_success",
      owner_files: [...task.governance.owner_files],
      task_urn: task.urn,
      plan_id: planId,
      importance_bps: 7000,
    });
  }
}