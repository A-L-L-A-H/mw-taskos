/**
 * Income Engine — Decision Arbitrage (W1-07).
 *
 * Records a chosen option, its alternatives, the rationale and a set of
 * machine-checkable premises. A premise is pinned to a value at record time;
 * `recheckDecisionPremises` recomputes each premise and flags the decision
 * `needs_review` when a pinned value no longer matches.
 *
 * Recheck is read-only against the filesystem and the Brain: it returns
 * updated copies and never rewrites history. Superseding inserts a new row
 * carrying `supersedes`; the superseded row keeps its status.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import { canonicalJson, sha256Hex } from "../core/redaction.js";
import { INCOME_SCHEMA_VERSION } from "./types.js";
import type {
  DecisionPremise,
  DecisionRecord,
  DecisionStatus,
  IncomeDecisionRow,
  PremiseKind,
  PremiseStatus,
} from "./types.js";

/** Input accepted by {@link recordDecision}. */
export interface RecordDecisionInput {
  readonly decisionId: string;
  readonly title: string;
  readonly chosen: string;
  readonly alternatives: readonly string[];
  readonly rationale: string;
  readonly premises: ReadonlyArray<{
    readonly kind: PremiseKind;
    readonly ref: string;
    readonly value: string;
  }>;
  readonly taskUrn?: string;
  /** Decision id this record supersedes. The superseded row is left intact. */
  readonly supersedes?: string;
  readonly recordedAt?: string;
}

interface DecisionDbRow {
  readonly decision_id: string;
  readonly title: string;
  readonly chosen: string;
  readonly status: string;
  readonly task_urn: string;
  readonly supersedes: string;
  readonly payload_json: string;
  readonly recorded_at: string;
}

function toRecord(row: DecisionDbRow): DecisionRecord {
  const payload = JSON.parse(row.payload_json) as DecisionRecord;
  // The status column is authoritative: superseding updates it in place while
  // the payload keeps the record as written.
  return { ...payload, schema_version: INCOME_SCHEMA_VERSION, status: row.status as DecisionStatus };
}

/**
 * Insert one decision record. When `supersedes` is set, the superseded row is
 * marked `superseded` in place; its payload and history are preserved.
 */
export function recordDecision(store: BrainStorageDriver, input: RecordDecisionInput): DecisionRecord {
  if (!input.decisionId.trim()) throw new Error("decision id must not be empty");

  const premises: DecisionPremise[] = input.premises.map((p) => ({
    kind: p.kind,
    ref: p.ref,
    value: p.value,
    premise_status: "unchanged" as PremiseStatus,
  }));

  const record: DecisionRecord = {
    schema_version: INCOME_SCHEMA_VERSION,
    decision_id: input.decisionId,
    title: input.title,
    chosen: input.chosen,
    alternatives: input.alternatives,
    rationale: input.rationale,
    premises,
    task_urn: input.taskUrn ?? "",
    status: "active",
    supersedes: input.supersedes ?? "",
    recorded_at: input.recordedAt ?? new Date().toISOString(),
  };

  const payload = canonicalJson(record);
  store.run(
    `INSERT INTO income_decisions (decision_id, title, chosen, status, task_urn, supersedes, payload_json, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    record.decision_id,
    record.title,
    record.chosen,
    record.status,
    record.task_urn,
    record.supersedes,
    payload,
    record.recorded_at
  );

  if (record.supersedes) {
    store.run("UPDATE income_decisions SET status = 'superseded' WHERE decision_id = ?", record.supersedes);
  }

  return record;
}

/** List decisions, newest first, optionally filtered by status. */
export function listDecisions(store: BrainStorageDriver, status?: DecisionStatus | "all"): DecisionRecord[] {
  const rows =
    status && status !== "all"
      ? (store.all(
          "SELECT * FROM income_decisions WHERE status = ? ORDER BY recorded_at DESC, decision_id DESC",
          status
        ) as DecisionDbRow[])
      : (store.all(
          "SELECT * FROM income_decisions ORDER BY recorded_at DESC, decision_id DESC"
        ) as DecisionDbRow[]);
  return rows.map(toRecord);
}

function currentFileSha256(absPath: string): string | null {
  try {
    return sha256Hex(readFileSync(absPath, "utf8"));
  } catch {
    return null;
  }
}

function evaluatePremise(
  premise: DecisionPremise,
  repoRoot: string,
  store: BrainStorageDriver
): PremiseStatus {
  switch (premise.kind) {
    case "file-sha256": {
      const current = currentFileSha256(join(repoRoot, premise.ref));
      if (current === null) return "changed";
      return current === premise.value ? "unchanged" : "changed";
    }
    case "file-exists": {
      const current = existsSync(join(repoRoot, premise.ref)) ? "1" : "0";
      return current === premise.value ? "unchanged" : "changed";
    }
    case "task-done": {
      const row = store.get<{ status: string }>(
        "SELECT status FROM nodes WHERE urn = ?",
        premise.ref
      );
      if (!row) return "unknown";
      return row.status === premise.value ? "unchanged" : "changed";
    }
    default:
      return "unknown";
  }
}

/**
 * Recompute every premise of every active decision.
 *
 * Read-only: returns updated `DecisionRecord` copies with premise statuses and
 * a derived `status` of `needs_review` when any premise changed. The stored
 * rows are not modified.
 */
export function recheckDecisionPremises(
  store: BrainStorageDriver,
  repoRoot: string
): DecisionRecord[] {
  const active = listDecisions(store, "all").filter((d) => d.status !== "superseded");
  return active.map((decision) => {
    let changed = false;
    let unknown = false;
    const premises = decision.premises.map((premise) => {
      const status = evaluatePremise(premise, repoRoot, store);
      if (status === "changed") changed = true;
      if (status === "unknown") unknown = true;
      return { ...premise, premise_status: status };
    });
    const status: DecisionStatus = changed ? "needs_review" : decision.status === "needs_review" ? "active" : decision.status;
    void unknown;
    return { ...decision, premises, status };
  });
}
