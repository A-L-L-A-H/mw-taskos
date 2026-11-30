/**
 * Shared row shapes and low-level row coercion helpers for the
 * knowledge-graph query modules (`two-hop-context.ts`, `blast-radius.ts`,
 * `subgraph.ts`). The edge semantics mirror the reindexer in
 * `src/brain/reindex.ts`: `governed_by`, `decided_by`, `depends_on`,
 * `owns_file`, `reads_file`, `parent_of`, `documents`, `proved_by`,
 * `failed_on`, `fixed_by`, `projected_to`.
 */

import type { BrainStorageDriver } from "./storage.js";

export interface TaskRow {
  readonly urn: string;
  readonly kind: string;
  readonly code: string;
  readonly title: string;
  readonly plan_id: string;
  readonly wave_id: string;
  readonly status: string;
  readonly delivery_stage: string;
  readonly owner_files: string;
  readonly metadata_json: string;
}

export interface TwoHopContext {
  readonly taskUrn: string;
  readonly siblingTasksOnSameFiles: TaskRow[];
  readonly linkedAdrs: Array<{ urn: string; title: string }>;
  readonly matchedInvariants: Array<{ urn: string; title: string; rule?: string }>;
  readonly linkedDocs: Array<{ urn: string; title: string }>;
  readonly priorFailuresOnSameFiles: Array<{
    episodeId: string;
    kind: string;
    summary: string;
    failurePattern: string;
    file: string;
  }>;
}

export interface BlastRadiusImpact {
  readonly target: string;
  readonly impactedTasks: Array<TaskRow & { readonly depth: number }>;
  readonly criticalPathNodes: Array<TaskRow & { readonly depth: number }>;
  readonly linkedAdrs: Array<{ urn: string; title: string }>;
  readonly linkedWaves: Array<{ waveId: string; planId: string; title: string }>;
  readonly docRegenerationFlags: Array<{ urn: string; reason: string }>;
  readonly failureEpisodes: Array<{
    episodeId: string;
    kind: string;
    summary: string;
    taskUrn: string;
  }>;
}

export interface SubgraphExport {
  readonly nodes: Array<{
    urn: string;
    kind: string;
    code: string;
    title: string;
    plan_id: string;
    wave_id: string;
    status: string;
  }>;
  readonly edges: Array<{ src: string; rel: string; dst: string }>;
}

// ---------------------------------------------------------------------------
// Row coercion helpers
// ---------------------------------------------------------------------------

export function asRows(result: unknown): TaskRow[] {
  return Array.isArray(result) ? (result as TaskRow[]) : [];
}

export interface EdgeRowRaw {
  readonly src_urn: string;
  readonly rel: string;
  readonly dst_urn: string;
  readonly metadata_json: string;
}

export function asEdges(result: unknown): EdgeRowRaw[] {
  return Array.isArray(result) ? (result as EdgeRowRaw[]) : [];
}

export function parseJsonArray(raw: string | undefined | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** Node rows that back the URNs referenced in a context payload. */
export function fetchNodeSummaries(
  store: BrainStorageDriver,
  urns: readonly string[]
): Array<{ urn: string; title: string; kind: string }> {
  const unique = [...new Set(urns)].filter(Boolean);
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(", ");
  const rows = asRows(
    store.all(
      `SELECT urn, kind, title FROM nodes WHERE urn IN (${placeholders});`,
      ...unique
    )
  );
  return rows.map((r) => ({ urn: r.urn, title: r.title, kind: r.kind }));
}

export function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(", ");
}

export function isFilePath(target: string): boolean {
  return (
    target.startsWith("file:") ||
    target.startsWith("glob:") ||
    /^[a-zA-Z0-9_.\-/]+\.[a-zA-Z0-9]+$/.test(target)
  );
}
