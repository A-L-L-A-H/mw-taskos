/**
 * Income Engine — Witness Report (W1-07).
 *
 * Assembles shipped value for a time window: atoms sealed, artifact paths
 * touched, ledger root and chain validity, proof count and measured duration,
 * plus attention items. The report states explicitly that revenue and cost are
 * NOT measured — this repository has no payment provider or currency.
 *
 * Aggregation runs in TypeScript over `store.all()` rows, not SQL aggregates,
 * so the in-memory Brain store behaves identically to SQLite.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { canonicalJson, sha256Hex } from "../core/redaction.js";
import { verifyReleaseChain } from "./ledger.js";
import { recheckDecisionPremises } from "./decisions.js";
import { INCOME_SCHEMA_VERSION } from "./types.js";
import type {
  AttentionItem,
  CiState,
  IncomeAtomRow,
  WitnessReport,
} from "./types.js";

export interface WitnessReportOptions {
  readonly since?: string;
  readonly until?: string;
  readonly planId?: string;
}

interface AtomDbRow {
  readonly atom_sha256: string;
  readonly commit_sha: string;
  readonly plan_id: string;
  readonly ci_state: string;
  readonly ci_source: string;
  readonly ci_run_id: string;
  readonly ci_run_url: string;
  readonly artifacts_json: string;
  readonly proof_hashes_json: string;
  readonly payload_json: string;
  readonly recorded_at: string;
}

interface ProofDbRow {
  readonly evidence_json: string;
  readonly recorded_at: string;
  readonly envelope_sha256: string;
}

const NOT_MEASURED_REASON =
  "no payment provider, customer or currency exists in this repository; the engine records shipped value and proven delivery only";

function toAtom(row: AtomDbRow): IncomeAtomRow {
  const payload = JSON.parse(row.payload_json) as IncomeAtomRow;
  void payload;
  return {
    schema_version: INCOME_SCHEMA_VERSION,
    atom_sha256: row.atom_sha256,
    commit_sha: row.commit_sha,
    plan_id: row.plan_id,
    ci_state: row.ci_state as CiState,
    ci_source: row.ci_source,
    ci_run_id: row.ci_run_id,
    ci_run_url: row.ci_run_url,
    artifacts: JSON.parse(row.artifacts_json || "[]") as string[],
    proof_hashes: JSON.parse(row.proof_hashes_json || "[]") as string[],
    recorded_at: row.recorded_at,
    payload_json: row.payload_json,
  };
}

interface EvidenceCommand {
  readonly duration_ms?: number;
}

function sumDurations(evidenceJson: string): number {
  try {
    const parsed: unknown = JSON.parse(evidenceJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return 0;
    const commands = (parsed as { commands?: unknown }).commands;
    if (!Array.isArray(commands)) return 0;
    return commands.reduce<number>((acc, item) => {
      if (!item || typeof item !== "object") return acc;
      const duration = (item as EvidenceCommand).duration_ms;
      return acc + (typeof duration === "number" ? duration : 0);
    }, 0);
  } catch {
    return 0;
  }
}

function inWindow(iso: string, since: string, until: string): boolean {
  return iso >= since && iso <= until;
}

/**
 * Build (and persist) one witness report for the window.
 *
 * The report carries `revenue.measured=false` and `cost.measured=false` with a
 * reason, and a deterministic `report_id` derived from its own payload.
 */
export function buildWitnessReport(
  store: BrainStorageDriver,
  repoRoot: string,
  options: WitnessReportOptions = {}
): WitnessReport {
  const since = options.since ?? "0000-00-00T00:00:00.000Z";
  const until = options.until ?? "9999-12-31T23:59:59.999Z";
  const planId = options.planId ?? "";

  const atomRows = store.all<AtomDbRow>(
    "SELECT * FROM income_atoms ORDER BY recorded_at ASC, atom_sha256 ASC"
  );
  const atoms = atomRows
    .filter((r) => inWindow(r.recorded_at, since, until) && (planId === "" || r.plan_id === planId))
    .map(toAtom);

  const artifactSet = new Set<string>();
  for (const atom of atoms) for (const path of atom.artifacts) artifactSet.add(path);

  const chain = verifyReleaseChain(store);
  const ledgerRow = store.get<{ merkle_root: string }>(
    "SELECT merkle_root FROM income_release_ledger ORDER BY seq DESC LIMIT 1"
  );
  const merkleRoot = ledgerRow?.merkle_root ?? "";

  const proofs = store.all<ProofDbRow>("SELECT evidence_json, recorded_at, envelope_sha256 FROM proof_ledger");
  const proofsInWindow = proofs.filter((p) => inWindow(p.recorded_at, since, until));
  const durationMs = proofsInWindow.reduce((acc, p) => acc + sumDurations(p.evidence_json), 0);

  const rechecked = recheckDecisionPremises(store, repoRoot);
  const decisionsNeedingReview = rechecked.filter((d) => d.status === "needs_review");

  const attention: AttentionItem[] = [];
  for (const d of decisionsNeedingReview) {
    attention.push({
      kind: "decision_needs_review",
      ref: d.decision_id,
      message: `decision "${d.title}" rests on a premise that changed`,
    });
  }
  for (const brk of chain.breaks) {
    attention.push({
      kind: "chain_break",
      ref: String(brk.seq),
      message: `ledger seq ${brk.seq} ${brk.kind}: ${brk.message}`,
    });
  }
  for (const atom of atoms) {
    if (atom.ci_state !== "green") {
      attention.push({
        kind: "atom_not_green",
        ref: atom.atom_sha256,
        message: `atom for commit ${atom.commit_sha} has ci_state=${atom.ci_state}`,
      });
    }
  }

  const payload = {
    schema_version: INCOME_SCHEMA_VERSION as typeof INCOME_SCHEMA_VERSION,
    plan_id: planId,
    since,
    until,
    atoms,
    artifacts: [...artifactSet].sort(),
    merkle_root: merkleRoot,
    chain_valid: chain.valid,
    proof_count: proofsInWindow.length,
    duration_ms: durationMs,
    decisions_needing_review: decisionsNeedingReview,
    attention,
    revenue: { measured: false as const, reason: NOT_MEASURED_REASON },
    cost: { measured: false as const, reason: NOT_MEASURED_REASON },
  };

  const report: WitnessReport = {
    ...payload,
    report_id: sha256Hex(canonicalJson(payload)),
  };

  store.run(
    `INSERT INTO income_witness_reports (report_id, plan_id, payload_json, recorded_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(report_id) DO NOTHING`,
    report.report_id,
    planId,
    canonicalJson(report),
    new Date().toISOString()
  );

  return report;
}
