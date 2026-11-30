/**
 * GET /api/proofs — read-only proof chain detail for a plan or task.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { verifyProofChain, computeMerkleRoot, type ProofEnvelope } from "../brain/merkle-dag.js";
import { redactSensitiveText } from "../core/redaction.js";
import { collectObservatorySnapshot } from "./discovery.js";
import {
  fetchPlanProofRows,
  parseProofEnvelope,
  parseQueryParams,
  sendJson,
  type MutableServerState,
  type ProofRow,
} from "./detail-shared.js";

function toAllowedProofs(proofs: readonly ProofRow[]) {
  return proofs.map((p) => {
    const evidence = JSON.parse(p.evidence_json || "{}") as Record<string, unknown>;
    const redactedEvidence = redactSensitiveText(JSON.stringify(evidence));
    return {
      taskCode: p.task_code,
      envelopeSha256: p.envelope_sha256,
      recordedAt: p.recorded_at,
      verifyExitCode: p.verify_exit_code,
      parentProofHashes: JSON.parse(p.parent_proof_hashes || "[]") as string[],
      merkleRoot: p.merkle_root,
      evidence: redactedEvidence.text,
    };
  });
}

function buildTaskUrnIndex(proofEnvelopes: readonly ProofEnvelope[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const env of proofEnvelopes) {
    index.set(env.envelope_sha256, env.task_urn);
  }
  return index;
}

/**
 * GET /api/proofs?plan_id=&task_code=
 * Returns proof chain detail for a plan or specific task.
 * Read-only — never writes to proof_ledger.
 */
export async function handleProofs(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const planId = params.plan_id;
  const taskCode = params.task_code;

  if (!planId) {
    sendJson(res, 400, { ok: false, error: "plan_id is required" });
    return;
  }

  const snapshot = await collectObservatorySnapshot(state.store, state.repoRoot);
  const plan = snapshot.plans.find((p) => p.planId === planId);
  if (!plan) {
    sendJson(res, 404, { ok: false, error: "PLAN_NOT_FOUND" });
    return;
  }

  const proofRows = fetchPlanProofRows(state.store, planId);
  const proofEnvelopes: ProofEnvelope[] = proofRows.map(parseProofEnvelope);
  const tasks = plan.tasks.map((t) => ({
    task_urn: t.urn,
    code: t.code,
    graph: { depends_on: t.dependsOn },
  }));

  const verifyResult = verifyProofChain(proofEnvelopes, tasks, {
    taskUrnByProofHash: buildTaskUrnIndex(proofEnvelopes),
  });
  const merkleRoot = computeMerkleRoot(proofRows.map((p) => p.envelope_sha256));
  const filteredProofs = taskCode ? proofRows.filter((p) => p.task_code === taskCode) : proofRows;

  sendJson(res, 200, {
    planId,
    taskCode: taskCode ?? null,
    proofs: toAllowedProofs(filteredProofs),
    verification: {
      valid: verifyResult.valid,
      failedProofs: verifyResult.failedProofs,
      merkleRoot,
    },
    counts: {
      total: proofRows.length,
      filtered: filteredProofs.length,
    },
  });
}
