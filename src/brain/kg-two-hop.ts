/**
 * Two-hop context query over the brain knowledge graph.
 *
 * Returns the 2-hop neighborhood of a task via indexed SQL joins: sibling
 * tasks sharing owner files, the plan's ADR, matched invariants, linked
 * documents, and prior failure episodes on the same files. All queries hit
 * `idx_edges_*` indexes and complete in < 10ms on the reindexed brain DB.
 */

import type { BrainStorageDriver } from "./storage.js";
import type { TaskRow, TwoHopContext } from "./kg-rows.js";
import { asEdges, asRows, fetchNodeSummaries, placeholders } from "./kg-rows.js";

function fetchOwnedFiles(store: BrainStorageDriver, taskUrn: string): string[] {
  return asEdges(
    store.all(
      "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE src_urn = ? AND rel = 'owns_file';",
      taskUrn
    )
  ).map((e) => e.dst_urn);
}

function fetchSiblingTasks(store: BrainStorageDriver, ownedFiles: string[], taskUrn: string): TaskRow[] {
  if (ownedFiles.length === 0) return [];
  return asRows(
    store.all(
      `SELECT DISTINCT n.urn, n.kind, n.code, n.title, n.plan_id, n.wave_id, n.status,
              n.delivery_stage, n.owner_files, n.metadata_json
       FROM edges e
       JOIN nodes n ON n.urn = e.src_urn
       WHERE e.rel = 'owns_file'
         AND e.dst_urn IN (${placeholders(ownedFiles.length)})
         AND e.src_urn != ?
       ORDER BY n.plan_id, n.code;`,
      ...ownedFiles,
      taskUrn
    )
  );
}

function fetchTaskPlanId(store: BrainStorageDriver, taskUrn: string): string {
  const planRow = store.get(
    "SELECT plan_id FROM nodes WHERE urn = ?;",
    taskUrn
  ) as { plan_id?: string } | undefined;
  return planRow?.plan_id ?? "";
}

function fetchPlanAdrUrns(store: BrainStorageDriver, planId: string): string[] {
  if (!planId) return [];
  return asEdges(
    store.all(
      "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE src_urn = ? AND rel = 'documents';",
      `urn:mw:plan:${planId}`
    )
  ).map((e) => e.dst_urn);
}

function invariantRule(metadataJson: string): string | undefined {
  try {
    const meta: unknown = JSON.parse(metadataJson || "{}");
    if (meta && typeof meta === "object" && "rule" in meta) {
      return String((meta as Record<string, unknown>).rule);
    }
  } catch {
    // metadata_json is best-effort
  }
  return undefined;
}

function fetchMatchedInvariants(store: BrainStorageDriver, taskUrn: string) {
  const edges = asEdges(
    store.all(
      "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE src_urn = ? AND rel = 'governed_by';",
      taskUrn
    )
  );
  return edges.map((edge) => ({
    urn: edge.dst_urn,
    title: edge.dst_urn,
    rule: invariantRule(edge.metadata_json),
  }));
}

function fetchLinkedNodeTitles(
  store: BrainStorageDriver,
  urns: readonly string[]
): Array<{ urn: string; title: string }> {
  return fetchNodeSummaries(store, urns).map((n) => ({ urn: n.urn, title: n.title }));
}

interface FailureRowRaw {
  readonly episode_id: string;
  readonly kind: string;
  readonly summary_redacted: string;
  readonly failure_pattern: string;
  readonly dst_urn: string;
}

function fetchPriorFailures(
  store: BrainStorageDriver,
  ownedFiles: string[]
): TwoHopContext["priorFailuresOnSameFiles"] {
  if (ownedFiles.length === 0) return [];
  const rows = store.all(
    `SELECT DISTINCT em.episode_id, em.kind, em.summary_redacted, em.failure_pattern, e.dst_urn
     FROM edges e
     JOIN episodic_memory em ON em.episode_id = e.src_urn
     WHERE e.rel = 'failed_on'
       AND e.dst_urn IN (${placeholders(ownedFiles.length)});`,
    ...ownedFiles
  ) as unknown;
  if (!Array.isArray(rows)) return [];
  return (rows as FailureRowRaw[]).map((row) => ({
    episodeId: row.episode_id,
    kind: row.kind,
    summary: row.summary_redacted,
    failurePattern: row.failure_pattern,
    file: row.dst_urn.replace(/^file:/, ""),
  }));
}

export function queryTwoHopContext(
  store: BrainStorageDriver,
  taskUrn: string
): TwoHopContext {
  const ownedFiles = fetchOwnedFiles(store, taskUrn);
  const siblingTasksOnSameFiles = fetchSiblingTasks(store, ownedFiles, taskUrn);

  const planId = fetchTaskPlanId(store, taskUrn);
  const adrUrnRows = fetchPlanAdrUrns(store, planId);
  const matchedInvariants = fetchMatchedInvariants(store, taskUrn);

  const docUrnRows = asEdges(
    store.all(
      "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE src_urn = ? AND rel = 'documents';",
      taskUrn
    )
  ).map((e) => e.dst_urn);

  return {
    taskUrn,
    siblingTasksOnSameFiles,
    linkedAdrs: fetchLinkedNodeTitles(store, adrUrnRows),
    matchedInvariants,
    linkedDocs: fetchLinkedNodeTitles(store, docUrnRows),
    priorFailuresOnSameFiles: fetchPriorFailures(store, ownedFiles),
  };
}
