/**
 * Blast radius (recursive CTE causal impact query).
 *
 * Starting from a file path (or task URN), walks `owns_file` in reverse to
 * the owning tasks, then follows `depends_on` edges in reverse (dependents)
 * with a cycle-safe recursive CTE bounded by `maxDepth` (default 4): `path`
 * accumulates visited URNs wrapped in ':' delimiters; `instr(path, ...) = 0`
 * rejects revisits and `depth < maxDepth` hard-bounds recursion.
 */

import type { BrainStorageDriver } from "./storage.js";
import type { BlastRadiusImpact, TaskRow } from "./kg-rows.js";
import { asEdges, fetchNodeSummaries, isFilePath, placeholders } from "./kg-rows.js";

const IMPACT_ACTIVE_STATUSES = "('active', 'blocked', 'todo', 'in_progress')";

function resolveEntryUrns(store: BrainStorageDriver, target: string, fileKey: string): string[] {
  // For a file target, the tasks that own it; for a task URN, the task itself.
  if (isFilePath(target) && !store.get("SELECT urn FROM nodes WHERE urn = ?;", target)) {
    return asEdges(
      store.all(
        "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE rel = 'owns_file' AND dst_urn = ?;",
        fileKey
      )
    ).map((e) => e.src_urn);
  }
  return [target];
}

function collectImpactedTasks(
  store: BrainStorageDriver,
  entryUrns: string[],
  maxDepth: number
): { impactedTasks: Array<TaskRow & { depth: number }>; criticalPathNodes: Array<TaskRow & { depth: number }> } {
  const impactedTasks: Array<TaskRow & { depth: number }> = [];
  const criticalPathNodes: Array<TaskRow & { depth: number }> = [];
  if (entryUrns.length === 0) return { impactedTasks, criticalPathNodes };

  const rows = store.all(
    `WITH RECURSIVE impact(urn, depth, path) AS (
       SELECT urn, 0, ':' || urn || ':' FROM nodes WHERE urn IN (${placeholders(entryUrns.length)})
       UNION
       SELECT e.src_urn, impact.depth + 1,
              impact.path || e.src_urn || ':'
       FROM impact
       JOIN edges e ON e.dst_urn = impact.urn AND e.rel = 'depends_on'
       WHERE impact.depth < ?
         AND instr(impact.path, ':' || e.src_urn || ':') = 0
     )
     SELECT n.urn, n.kind, n.code, n.title, n.plan_id, n.wave_id, n.status,
            n.delivery_stage, n.owner_files, n.metadata_json, impact.depth
     FROM impact
     JOIN nodes n ON n.urn = impact.urn
     ORDER BY impact.depth, n.plan_id, n.code;`,
    ...entryUrns,
    maxDepth
  ) as unknown;
  if (!Array.isArray(rows)) return { impactedTasks, criticalPathNodes };

  for (const row of rows as Array<TaskRow & { depth: number }>) {
    impactedTasks.push(row);
    // Critical-path nodes: tasks still in flight (active/blocked) are the
    // critical path candidates for downstream impact.
    if (row.status === "active" || row.status === "blocked") {
      criticalPathNodes.push(row);
    }
  }
  return { impactedTasks, criticalPathNodes };
}

function fetchLinkedAdrsAndWaves(
  store: BrainStorageDriver,
  impactedTasks: Array<TaskRow & { depth: number }>
): { linkedAdrs: BlastRadiusImpact["linkedAdrs"]; linkedWaves: BlastRadiusImpact["linkedWaves"]; docUrns: string[] } {
  const planIds = [...new Set(impactedTasks.map((t) => t.plan_id).filter(Boolean))];
  const linkedAdrs: BlastRadiusImpact["linkedAdrs"] = [];
  const linkedWaves: BlastRadiusImpact["linkedWaves"] = [];
  const docUrns: string[] = [];
  for (const planId of planIds) {
    const planUrn = `urn:mw:plan:${planId}`;
    for (const edge of asEdges(
      store.all(
        "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE src_urn = ? AND rel = 'documents';",
        planUrn
      )
    )) {
      docUrns.push(edge.dst_urn);
    }
    const waveRow = store.get(
      "SELECT DISTINCT wave_id, title FROM nodes WHERE plan_id = ? AND wave_id != '';",
      planId
    ) as { wave_id?: string; title?: string } | undefined;
    if (waveRow?.wave_id) {
      linkedWaves.push({
        waveId: waveRow.wave_id,
        planId,
        title: waveRow.title ?? waveRow.wave_id,
      });
    }
  }
  for (const node of fetchNodeSummaries(store, docUrns)) {
    linkedAdrs.push({ urn: node.urn, title: node.title });
  }
  return { linkedAdrs, linkedWaves, docUrns };
}

function fetchDocRegenerationFlags(
  store: BrainStorageDriver,
  impactedTasks: Array<TaskRow & { depth: number }>
): BlastRadiusImpact["docRegenerationFlags"] {
  // INV-006 doc regeneration flags: impacted tasks that own docs they must
  // regenerate (task --documents--> doc where the doc is a generated doc).
  const flags: BlastRadiusImpact["docRegenerationFlags"] = [];
  for (const task of impactedTasks) {
    for (const edge of asEdges(
      store.all(
        "SELECT src_urn, rel, dst_urn, metadata_json FROM edges WHERE src_urn = ? AND rel = 'documents';",
        task.urn
      )
    )) {
      if (/^urn:mw:doc:/.test(edge.dst_urn)) {
        flags.push({
          urn: edge.dst_urn,
          reason: `impacted task ${task.code} (${task.status}) owns this doc`,
        });
      }
    }
  }
  return flags;
}

interface FailureEpisodeRowRaw {
  readonly episode_id: string;
  readonly kind: string;
  readonly summary_redacted: string;
  readonly task_urn: string;
}

function fetchFailureEpisodes(
  store: BrainStorageDriver,
  impactedUrns: Set<string>
): BlastRadiusImpact["failureEpisodes"] {
  if (impactedUrns.size === 0) return [];
  const urnList = [...impactedUrns];
  const rows = store.all(
    `SELECT episode_id, kind, summary_redacted, task_urn
     FROM episodic_memory
     WHERE task_urn IN (${placeholders(urnList.length)}) AND status = 'active';`,
    ...urnList
  ) as unknown;
  if (!Array.isArray(rows)) return [];
  return (rows as FailureEpisodeRowRaw[]).map((row) => ({
    episodeId: row.episode_id,
    kind: row.kind,
    summary: row.summary_redacted,
    taskUrn: row.task_urn,
  }));
}

export function queryBlastRadiusImpact(
  store: BrainStorageDriver,
  targetPathOrUrn: string,
  maxDepth = 4
): BlastRadiusImpact {
  const target = targetPathOrUrn;
  const fileKey = target.startsWith("file:") ? target : `file:${target}`;

  const entryUrns = resolveEntryUrns(store, target, fileKey);
  const { impactedTasks, criticalPathNodes } = collectImpactedTasks(store, entryUrns, maxDepth);
  const impactedUrns = new Set(impactedTasks.map((t) => t.urn));

  const { linkedAdrs, linkedWaves } = fetchLinkedAdrsAndWaves(store, impactedTasks);
  const docRegenerationFlags = fetchDocRegenerationFlags(store, impactedTasks);
  const failureEpisodes = fetchFailureEpisodes(store, impactedUrns);

  return {
    target,
    impactedTasks,
    criticalPathNodes,
    linkedAdrs,
    linkedWaves,
    docRegenerationFlags,
    failureEpisodes,
  };
}

export { IMPACT_ACTIVE_STATUSES };
