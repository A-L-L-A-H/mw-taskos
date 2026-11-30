/**
 * Reindex — loads evidence proofs from the per-plan evidence directories
 * under `.plan` (files ending in `.proof.json`) and builds proof rows + edges.
 */

import { join } from "node:path";
import { readdir } from "node:fs/promises";
import type { ProofRow, EdgeRow, ReindexProofEnvelope } from "./ri-types.js";
import { readTextIfExists, loadProofLedgers, createProofRow, createProofEdge } from "./ri-types.js";

export interface ProofGraphOutput {
  proofRows: ProofRow[];
  edges: EdgeRow[];
  proofCount: number;
}

async function readEvidenceDir(evidenceDir: string, envelopes: ReindexProofEnvelope[]): Promise<void> {
  let files: string[];
  try {
    files = await readdir(evidenceDir);
  } catch {
    return;
  }
  for (const file of files.filter((name) => name.endsWith(".proof.json"))) {
    const text = await readTextIfExists(join(evidenceDir, file));
    try {
      envelopes.push({ envelope: JSON.parse(text) as Record<string, unknown> });
    } catch {
      // ignore malformed evidence
    }
  }
}

async function collectEvidenceEnvelopes(repoRoot: string): Promise<ReindexProofEnvelope[]> {
  const evidenceEnvelopes: ReindexProofEnvelope[] = [];
  const evidenceIndex = await readTextIfExists(join(repoRoot, ".plan", "evidence-index.json"));
  if (evidenceIndex) {
    evidenceEnvelopes.push(...loadProofLedgers(evidenceIndex));
  }

  try {
    const planDirs = await readdir(join(repoRoot, ".plan"), { withFileTypes: true });
    for (const dir of planDirs) {
      if (!dir.isDirectory()) continue;
      await readEvidenceDir(join(repoRoot, ".plan", dir.name, "evidence"), evidenceEnvelopes);
    }
  } catch {
    // no plan directory
  }
  return evidenceEnvelopes;
}

export async function buildProofsFromEvidence(repoRoot: string): Promise<ProofGraphOutput> {
  const proofRows: ProofRow[] = [];
  const edges: EdgeRow[] = [];
  const evidenceEnvelopes = await collectEvidenceEnvelopes(repoRoot);

  for (const { envelope } of evidenceEnvelopes) {
    const row = createProofRow(envelope);
    proofRows.push(row);
    if (envelope.task_urn) {
      edges.push(createProofEdge(envelope.task_urn as string, row.envelope_sha256));
    }
  }

  return { proofRows, edges, proofCount: proofRows.length };
}