/**
 * Income Engine — structural contracts.
 *
 * The engine observes shipped value and proven delivery. It does NOT measure
 * revenue: there is no payment provider, customer or currency in this repo, so
 * every report carries `revenue.measured=false` and `cost.measured=false`.
 *
 * No behavior lives here — types only, no vendor imports.
 */

export const INCOME_SCHEMA_VERSION = "1.0.0";

/** CI check-run state for one exact commit SHA. Fail-closed: never green. */
export type CiState = "green" | "red" | "pending" | "unavailable";

// ---------------------------------------------------------------------------
// Atom Deploy
// ---------------------------------------------------------------------------

/**
 * One immutable release atom. Sealed only when CI is green for the exact
 * `commit_sha` and matching proof envelopes exist.
 */
export interface AtomDraft {
  readonly schema_version: typeof INCOME_SCHEMA_VERSION;
  readonly commit_sha: string;
  readonly plan_id: string;
  readonly ci_state: CiState;
  readonly ci_source: string;
  readonly ci_run_id: string;
  readonly ci_run_url: string;
  /** Union of `diff_files` across the matching proof envelopes. */
  readonly artifacts: readonly string[];
  /** `envelope_sha256` of each matching proof envelope. */
  readonly proof_hashes: readonly string[];
  readonly recorded_at: string;
}

export interface IncomeAtomRow extends AtomDraft {
  /** RFC 6962 leaf hash over the draft without this field. */
  readonly atom_sha256: string;
  readonly payload_json: string;
}

// ---------------------------------------------------------------------------
// Merkle Craft Ledger
// ---------------------------------------------------------------------------

export interface LedgerEntry {
  readonly schema_version: typeof INCOME_SCHEMA_VERSION;
  readonly seq: number;
  readonly atom_sha256: string;
  readonly prev_atom_sha256: string;
  /** Running root over all atom leaves up to and including `seq`. */
  readonly merkle_root: string;
  readonly recorded_at: string;
}

export interface IncomeReleaseLedgerRow extends LedgerEntry {
  readonly payload_json: string;
}

export interface ChainVerification {
  readonly valid: boolean;
  readonly broken_at_seq: number | null;
  readonly breaks: readonly ChainBreak[];
}

export interface ChainBreak {
  readonly seq: number;
  readonly kind: "leaf_mismatch" | "root_mismatch" | "prev_link_mismatch";
  readonly message: string;
}

// ---------------------------------------------------------------------------
// Decision Arbitrage
// ---------------------------------------------------------------------------

export type DecisionStatus = "active" | "needs_review" | "superseded";

export type PremiseKind = "file-sha256" | "file-exists" | "task-done";

export type PremiseStatus = "unchanged" | "changed" | "unknown";

/** A machine-checkable premise backing a decision. */
export interface DecisionPremise {
  readonly kind: PremiseKind;
  /** File path, task URN, or other subject the premise is about. */
  readonly ref: string;
  /** Pinned value at record time (hash, existence flag, lifecycle status). */
  readonly value: string;
  readonly premise_status: PremiseStatus;
}

export interface DecisionRecord {
  readonly schema_version: typeof INCOME_SCHEMA_VERSION;
  readonly decision_id: string;
  readonly title: string;
  readonly chosen: string;
  readonly alternatives: readonly string[];
  readonly rationale: string;
  readonly premises: readonly DecisionPremise[];
  readonly task_urn: string;
  readonly status: DecisionStatus;
  /** Set on the superseding record; the superseded row keeps its history. */
  readonly supersedes: string;
  readonly recorded_at: string;
}

export interface IncomeDecisionRow extends DecisionRecord {
  readonly payload_json: string;
}

// ---------------------------------------------------------------------------
// Witness Report
// ---------------------------------------------------------------------------

export interface AttentionItem {
  readonly kind: "decision_needs_review" | "chain_break" | "atom_not_green";
  readonly ref: string;
  readonly message: string;
}

export interface WitnessReport {
  readonly schema_version: typeof INCOME_SCHEMA_VERSION;
  readonly report_id: string;
  readonly plan_id: string;
  readonly since: string;
  readonly until: string;
  /** Shipped atoms in the window. */
  readonly atoms: readonly IncomeAtomRow[];
  /** Union of artifact paths across those atoms. */
  readonly artifacts: readonly string[];
  /** Latest running Merkle root and whether the chain verifies. */
  readonly merkle_root: string;
  readonly chain_valid: boolean;
  readonly proof_count: number;
  /** Summed proof duration in milliseconds. */
  readonly duration_ms: number;
  readonly decisions_needing_review: readonly DecisionRecord[];
  readonly attention: readonly AttentionItem[];
  /**
   * This engine measures shipped value and proven delivery. Revenue and cost
   * are NOT measured — no payment provider or currency exists in this repo.
   */
  readonly revenue: { readonly measured: false; readonly reason: string };
  readonly cost: { readonly measured: false; readonly reason: string };
}

export interface IncomeWitnessReportRow {
  readonly report_id: string;
  readonly plan_id: string;
  readonly payload_json: string;
  readonly recorded_at: string;
}
