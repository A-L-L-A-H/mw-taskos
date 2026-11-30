/**
 * Episodic Memory — shared types, constants, and row coercion helpers.
 */

import type { BrainStorageDriver } from "./storage.js";

export const PROTECTED_GATES = [
  "R0",
  "R1",
  "R2",
  "R3",
  "R4",
  "check-desktop-non-overlap",
  "check-api-addon-boundary",
  "check-board-shared-ui",
  "ai-drift-watchdog",
] as const;

const WEAKENING_PATTERNS = /\b(weaken|disable|bypass|skip|remove)\b/i;

export function isWeakeningPattern(text: string): boolean {
  return WEAKENING_PATTERNS.test(text);
}

export function targetsProtectedGate(text: string): boolean {
  return PROTECTED_GATES.some((gate) => text.toLowerCase().includes(gate.toLowerCase()));
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface EpisodeInput {
  readonly summary: string;
  readonly kind?: "failure" | "fix" | "learned" | "pitfall";
  readonly failure_pattern?: string;
  readonly owner_files?: readonly string[];
  readonly task_urn?: string;
  readonly plan_id?: string;
  readonly importance_bps?: number;
  readonly status?: "active" | "decayed";
  readonly reversible?: boolean;
}

export interface RecordEpisodeResult {
  readonly episode_id: string;
  readonly provenance_sha256: string;
  readonly summary_redacted: string;
  readonly redacted: boolean;
}

interface EpisodeRowRaw {
  readonly episode_id: string;
  readonly kind: string;
  readonly summary_redacted: string;
  readonly failure_pattern: string;
  readonly owner_files: string;
  readonly task_urn: string;
  readonly plan_id: string;
  readonly importance_bps: number;
  readonly access_count: number;
  readonly last_accessed_at: string | null;
  readonly status: string;
  readonly reversible: number;
  readonly provenance_sha256: string;
  readonly recorded_at: string;
}

export interface PitfallMatch {
  readonly episode_id: string;
  readonly kind: string;
  readonly summary: string;
  readonly failure_pattern: string;
  readonly owner_files: string[];
  readonly score: number;
  readonly path_overlap_count: number;
}

export interface SemanticCandidate {
  readonly candidate_id: string;
  readonly topic: string;
  readonly matched_paths: string[];
  readonly occurrence_count: number;
  readonly representative_summary: string;
  readonly cluster_episodes: string[];
}

export interface InvariantRuleProposal {
  readonly proposal_id: string;
  readonly rule_id: string;
  readonly rule_text: string;
  readonly source_episodes: string[];
  readonly automated_promotion_allowed: boolean;
  readonly automated_self_accept: boolean;
  readonly rejected: boolean;
  readonly rejection_reason?: string;
}

export interface ConsolidationResult {
  readonly decayed: Array<{ episode_id: string; summary: string }>;
  readonly candidates: SemanticCandidate[];
  readonly proposals: InvariantRuleProposal[];
}

export interface ConsolidationOptions {
  readonly decayOlderThanDays?: number;
  readonly minSalienceBps?: number;
  readonly clusterMinOccurrences?: number;
}

const DEFAULT_DECAY_DAYS = 90;
const DEFAULT_MIN_SALIENCE = 1000;
const DEFAULT_CLUSTER_MIN = 2;

export function getDefaultDecayDays(): number {
  return DEFAULT_DECAY_DAYS;
}

export function getDefaultMinSalience(): number {
  return DEFAULT_MIN_SALIENCE;
}

export function getDefaultClusterMin(): number {
  return DEFAULT_CLUSTER_MIN;
}

// ---------------------------------------------------------------------------
// Row coercion helpers
// ---------------------------------------------------------------------------

export function asEpisodeRows(result: unknown): EpisodeRowRaw[] {
  return Array.isArray(result) ? (result as EpisodeRowRaw[]) : [];
}

export function parseOwnerFiles(raw: string | undefined | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function episodeKey(urnOrPath: string): string {
  // Imported from redaction module to avoid circular deps
  const { sha256Hex } = require("../core/redaction.js");
  return `urn:mw:episode:${sha256Hex(urnOrPath)}`;
}

export function episodeFilePath(repoRoot: string): string {
  const { join } = require("node:path");
  return join(repoRoot, ".plan", "memory", "episodes.jsonl");
}

export function createEpisodeRow(
  input: EpisodeInput,
  summaryRedacted: string,
  provenanceSha: string,
  episodeId: string
): EpisodeRowRaw {
  return {
    episode_id: episodeId,
    kind: input.kind ?? "failure",
    summary_redacted: summaryRedacted,
    failure_pattern: input.failure_pattern ?? "",
    owner_files: JSON.stringify(input.owner_files ?? []),
    task_urn: input.task_urn ?? "",
    plan_id: input.plan_id ?? "",
    importance_bps: input.importance_bps ?? 5000,
    access_count: 0,
    last_accessed_at: null,
    status: input.status ?? "active",
    reversible: input.reversible === false ? 0 : 1,
    provenance_sha256: provenanceSha,
    recorded_at: new Date().toISOString(),
  };
}

function edgeRelFromKind(kind: string): string {
  if (kind === "fix") return "fixed_by";
  if (kind === "learned") return "learned_from";
  return "failed_on";
}

export function insertEpisodeAndEdges(
  store: BrainStorageDriver,
  row: EpisodeRowRaw,
  ownerFiles: readonly string[]
): void {
  store.transactionImmediate((tx) => {
    tx.run(
      `INSERT OR REPLACE INTO episodic_memory
       (episode_id, kind, summary_redacted, failure_pattern, owner_files, task_urn,
        plan_id, importance_bps, access_count, last_accessed_at, status, reversible,
        provenance_sha256, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      row.episode_id,
      row.kind,
      row.summary_redacted,
      row.failure_pattern,
      row.owner_files,
      row.task_urn,
      row.plan_id,
      row.importance_bps,
      row.access_count,
      row.last_accessed_at,
      row.status,
      row.reversible,
      row.provenance_sha256,
      row.recorded_at
    );

    if (row.task_urn) {
      tx.run(
        `INSERT OR REPLACE INTO edges (src_urn, rel, dst_urn, metadata_json)
         VALUES (?, ?, ?, ?);`,
        row.episode_id,
        edgeRelFromKind(row.kind),
        row.task_urn,
        "{}"
      );
    }
    for (const file of ownerFiles) {
      tx.run(
        `INSERT OR REPLACE INTO edges (src_urn, rel, dst_urn, metadata_json)
         VALUES (?, ?, ?, ?);`,
        row.episode_id,
        "failed_on",
        `file:${file}`,
        "{}"
      );
    }
  });
}