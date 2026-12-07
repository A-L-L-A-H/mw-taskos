/**
 * Income Engine — Atom Deploy (W1-06).
 *
 * Seals one immutable release atom for an exact commit SHA. An atom is only
 * sealed when CI is green for that SHA and at least one proof envelope in the
 * proof ledger matches it with `verify_exit_code = 0` and
 * `owner_files_verified = true`.
 *
 * `commit_sha` and `owner_files_verified` live inside `evidence_json` (the
 * stored proof envelope), so they are parsed per row after the SQL filter on
 * `verify_exit_code`.
 *
 * Hashing is delegated to the existing RFC 6962 helpers — never reimplemented.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { hashProofLeaf } from "../brain/merkle-dag.js";
import type { ProofEnvelopeDraft } from "../brain/merkle-dag.js";
import { canonicalJson } from "../core/redaction.js";
import { INCOME_SCHEMA_VERSION } from "./types.js";
import type { AtomDraft, CiState, IncomeAtomRow } from "./types.js";

/** Options accepted by {@link sealReleaseAtom}. */
export interface SealReleaseAtomOptions {
  readonly commitSha: string;
  readonly planId: string;
  readonly ciState: CiState;
  readonly ciSource?: string;
  readonly ciRunId?: string;
  readonly ciRunUrl?: string;
}

/** Result of {@link sealReleaseAtom}: either the sealed atom or a refusal. */
export type SealReleaseAtomResult =
  | { readonly ok: true; readonly atom: IncomeAtomRow }
  | { readonly ok: false; readonly reason: string };

interface ProofLedgerEvidenceRow {
  readonly envelope_sha256: string;
  readonly evidence_json: string;
}

interface ProofEvidence {
  readonly commit_sha?: unknown;
  readonly owner_files_verified?: unknown;
  readonly diff_files?: unknown;
}

interface MatchingProofs {
  readonly artifacts: readonly string[];
  readonly proofHashes: readonly string[];
}

function parseEvidence(raw: string): ProofEvidence | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as ProofEvidence;
  } catch {
    return null;
  }
}

/**
 * Gather proof envelopes whose evidence matches the exact commit SHA and
 * whose owner files were verified. Returns sorted unique artifact paths and
 * sorted unique envelope hashes so the atom payload is deterministic.
 */
function collectMatchingProofs(
  store: BrainStorageDriver,
  commitSha: string
): MatchingProofs {
  const rows = store.all<ProofLedgerEvidenceRow>(
    `SELECT envelope_sha256, evidence_json FROM proof_ledger WHERE verify_exit_code = 0;`
  );

  const artifacts = new Set<string>();
  const proofHashes = new Set<string>();

  for (const row of rows) {
    const evidence = parseEvidence(row.evidence_json);
    if (!evidence) continue;
    if (evidence.commit_sha !== commitSha) continue;
    if (evidence.owner_files_verified !== true) continue;

    if (typeof row.envelope_sha256 === "string" && row.envelope_sha256.length > 0) {
      proofHashes.add(row.envelope_sha256);
    }
    if (Array.isArray(evidence.diff_files)) {
      for (const file of evidence.diff_files) {
        if (typeof file === "string" && file.length > 0) artifacts.add(file);
      }
    }
  }

  return {
    artifacts: [...artifacts].sort(),
    proofHashes: [...proofHashes].sort(),
  };
}

/**
 * Seal a release atom for one exact commit SHA.
 *
 * Refuses without inserting when CI is not `green` for that SHA or when no
 * proof envelope matches the SHA with a zero verify exit code and verified
 * owner files. A second seal for the same commit is also refused (the
 * `commit_sha` column is unique).
 */
export async function sealReleaseAtom(
  store: BrainStorageDriver,
  opts: SealReleaseAtomOptions
): Promise<SealReleaseAtomResult> {
  if (opts.ciState !== "green") {
    return { ok: false, reason: `ci state is not green: ${opts.ciState}` };
  }

  const { artifacts, proofHashes } = collectMatchingProofs(store, opts.commitSha);
  if (proofHashes.length === 0) {
    return {
      ok: false,
      reason: `no matching proof envelopes for commit ${opts.commitSha}`,
    };
  }

  const draft: AtomDraft = {
    schema_version: INCOME_SCHEMA_VERSION,
    commit_sha: opts.commitSha,
    plan_id: opts.planId,
    ci_state: opts.ciState,
    ci_source: opts.ciSource ?? "",
    ci_run_id: opts.ciRunId ?? "",
    ci_run_url: opts.ciRunUrl ?? "",
    artifacts,
    proof_hashes: proofHashes,
    recorded_at: new Date().toISOString(),
  };

  const atomSha256 = hashProofLeaf({
    ...draft,
    envelope_sha256: "",
  } as unknown as ProofEnvelopeDraft);
  const payloadJson = canonicalJson(draft);
  const atom: IncomeAtomRow = {
    ...draft,
    atom_sha256: atomSha256,
    payload_json: payloadJson,
  };

  return store.transactionImmediate((tx) => {
    const existing = tx.get<{ atom_sha256: string }>(
      `SELECT atom_sha256 FROM income_atoms WHERE commit_sha = ?;`,
      opts.commitSha
    );
    if (existing) {
      return {
        ok: false as const,
        reason: `atom already sealed for commit ${opts.commitSha}`,
      };
    }

    const result = tx.run(
      `INSERT OR IGNORE INTO income_atoms
       (atom_sha256, commit_sha, plan_id, ci_state, ci_source, ci_run_id,
        ci_run_url, artifacts_json, proof_hashes_json, payload_json, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      atom.atom_sha256,
      atom.commit_sha,
      atom.plan_id,
      atom.ci_state,
      atom.ci_source,
      atom.ci_run_id,
      atom.ci_run_url,
      JSON.stringify(atom.artifacts),
      JSON.stringify(atom.proof_hashes),
      atom.payload_json,
      atom.recorded_at
    );
    if (result.changes === 0) {
      return {
        ok: false as const,
        reason: `atom already sealed for commit ${opts.commitSha}`,
      };
    }

    return { ok: true as const, atom };
  });
}
