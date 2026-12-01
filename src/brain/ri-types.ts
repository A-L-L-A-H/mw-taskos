/**
 * Reindex — shared row types, constants, and row coercion helpers.
 */

import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { redactSensitiveText, sha256Hex } from "../core/redaction.js";

export const GRAPH_RELATIONS = [
  "depends_on",
  "parent_of",
  "owns_file",
  "reads_file",
  "governed_by",
  "decided_by",
  "documents",
  "proved_by",
  "failed_on",
  "fixed_by",
  "projected_to",
] as const;

export type GraphRelation = (typeof GRAPH_RELATIONS)[number];

export interface EdgeRow {
  src_urn: string;
  rel: GraphRelation;
  dst_urn: string;
  metadata_json: string;
}

export interface NodeRow {
  urn: string;
  kind: string;
  code: string;
  title: string;
  plan_id: string;
  wave_id: string;
  status: string;
  delivery_stage: string;
  owner_files: string;
  metadata_json: string;
}

export interface EpisodeLine {
  episode_id?: string;
  kind?: string;
  summary?: string;
  failure_pattern?: string;
  owner_files?: string[];
  task_urn?: string;
  plan_id?: string;
  importance_bps?: number;
  status?: string;
}

export interface ReindexProofEnvelope {
  envelope: Record<string, unknown>;
}

export interface ProofRow {
  envelope_sha256: string;
  task_urn: string;
  task_code: string;
  plan_id: string;
  wave_id: string;
  verify_exit_code: number;
  parent_proof_hashes: string;
  merkle_root: string;
  evidence_json: string;
}

export interface EpisodeRow {
  episode_id: string;
  kind: string;
  summary_redacted: string;
  failure_pattern: string;
  owner_files: string;
  task_urn: string;
  plan_id: string;
  importance_bps: number;
  provenance_sha256: string;
  status: string;
}

export interface ReindexOptions {
  readonly planId?: string;
}

export interface ReindexResult {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly ftsCount: number;
  readonly proofCount: number;
  readonly episodeCount: number;
  readonly durationMs: number;
}

export function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null) ?? "{}";
  } catch {
    return "{}";
  }
}

export function loadInvariantRuleIds(content: string): string[] {
  const ids: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    const match = /^###\s+(INV-[A-Za-z0-9-]+)/.exec(line.trim());
    if (match) {
      ids.push(match[1]);
    }
  }
  return ids;
}

export function parseEpisodes(content: string): EpisodeLine[] {
  const episodes: EpisodeLine[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as EpisodeLine;
      episodes.push(parsed);
    } catch {
      // skip malformed line
    }
  }
  return episodes;
}

export function loadProofLedgers(content: string): ReindexProofEnvelope[] {
  const proofs: ReindexProofEnvelope[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      proofs.push({ envelope: JSON.parse(trimmed) as Record<string, unknown> });
    } catch {
      // skip malformed line
    }
  }
  return proofs;
}

export async function readTextIfExists(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

export async function readInvariantsContent(repoRoot: string): Promise<string> {
  const invariantsPath = join(repoRoot, ".agents", "rules", "learned-invariants.md");
  return readTextIfExists(invariantsPath);
}

// ---------------------------------------------------------------------------
// Node builders
// ---------------------------------------------------------------------------

export function createPlanNode(planId: string, title: string, format: string): NodeRow {
  return {
    urn: `urn:mw:plan:${planId}`,
    kind: "plan",
    code: planId,
    title,
    plan_id: planId,
    wave_id: "",
    status: "active",
    delivery_stage: "na",
    owner_files: "[]",
    metadata_json: safeJson({ format }),
  };
}

export function createInvariantNode(invId: string): NodeRow {
  return {
    urn: `urn:mw:inv:${invId}`,
    kind: "invariant",
    code: invId,
    title: invId,
    plan_id: "",
    wave_id: "",
    status: "active",
    delivery_stage: "na",
    owner_files: "[]",
    metadata_json: "{}",
  };
}

// ---------------------------------------------------------------------------
// Edge builders
// ---------------------------------------------------------------------------

export function createPlanDocEdge(planId: string, adrFile: string): EdgeRow {
  return {
    src_urn: `urn:mw:plan:${planId}`,
    rel: "documents",
    dst_urn: `urn:mw:doc:${planId}/${adrFile}`,
    metadata_json: "{}",
  };
}

export function createDocEdge(planId: string, docUrn: string): EdgeRow {
  return {
    src_urn: `urn:mw:plan:${planId}`,
    rel: "documents",
    dst_urn: docUrn,
    metadata_json: "{}",
  };
}

export function createParentOfEdge(planId: string, taskUrn: string, waveId: string): EdgeRow {
  return {
    src_urn: `urn:mw:plan:${planId}`,
    rel: "parent_of",
    dst_urn: taskUrn,
    metadata_json: safeJson({ wave_id: waveId }),
  };
}

export function createDependsOnEdge(taskUrn: string, depUrn: string): EdgeRow {
  return {
    src_urn: taskUrn,
    rel: "depends_on",
    dst_urn: depUrn,
    metadata_json: "{}",
  };
}

export function createOwnsFileEdge(taskUrn: string, file: string): EdgeRow {
  return {
    src_urn: taskUrn,
    rel: "owns_file",
    dst_urn: `file:${file}`,
    metadata_json: "{}",
  };
}

export function createReadsFileEdge(taskUrn: string, glob: string): EdgeRow {
  return {
    src_urn: taskUrn,
    rel: "reads_file",
    dst_urn: `glob:${glob}`,
    metadata_json: "{}",
  };
}

export function createGovernedByEdge(taskUrn: string, invId: string, rule: string): EdgeRow {
  return {
    src_urn: taskUrn,
    rel: "governed_by",
    dst_urn: `urn:mw:inv:${invId}`,
    metadata_json: safeJson({ rule }),
  };
}

export function createDocumentsEdge(taskUrn: string, docUrn: string): EdgeRow {
  return {
    src_urn: taskUrn,
    rel: "documents",
    dst_urn: docUrn,
    metadata_json: "{}",
  };
}

export function createEpisodeTaskEdge(
  episodeId: string,
  taskUrn: string,
  kind: string
): EdgeRow {
  return {
    src_urn: episodeId,
    rel: kind === "fix" ? "fixed_by" : "failed_on",
    dst_urn: taskUrn,
    metadata_json: "{}",
  };
}

export function createEpisodeFileEdge(episodeId: string, file: string): EdgeRow {
  return {
    src_urn: episodeId,
    rel: "failed_on",
    dst_urn: `file:${file}`,
    metadata_json: "{}",
  };
}

export function createProofEdge(taskUrn: string, envelopeSha: string): EdgeRow {
  return {
    src_urn: taskUrn,
    rel: "proved_by",
    dst_urn: `proof:${envelopeSha}`,
    metadata_json: "{}",
  };
}

// ---------------------------------------------------------------------------
// FTS / episode / proof row builders
// ---------------------------------------------------------------------------

export function createFtsRow(task: {
  urn: string;
  kind: string;
  planId: string;
  code: string;
  title: string;
  acceptanceCriteria: readonly string[];
  ownerFiles: readonly string[];
  ownerGlobs: readonly string[];
}): { urn: string; kind: string; plan_id: string; title: string; body: string } {
  const specBody = task.acceptanceCriteria.join("\n");
  return {
    urn: task.urn,
    kind: task.kind,
    plan_id: task.planId,
    title: `${task.code} — ${task.title}`,
    body: [
      task.title,
      specBody,
      task.ownerFiles.join(" "),
      task.ownerGlobs.join(" "),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

function normalizeEpisodeFiles(ep: EpisodeLine): string[] {
  return Array.isArray(ep.owner_files) ? ep.owner_files : [];
}

function coalesceString(value: string | undefined, fallback: string): string {
  return value ?? fallback;
}

function coalesceNumber(value: number | undefined, fallback: number): number {
  return value ?? fallback;
}

export function createEpisodeRow(ep: EpisodeLine): EpisodeRow {
  const summaryRedacted = redactSensitiveText(coalesceString(ep.summary, "")).text;
  const ownerFiles = normalizeEpisodeFiles(ep);
  const episodeId = ep.episode_id ?? sha256Hex(`${summaryRedacted}|${coalesceString(ep.task_urn, "")}`);
  return {
    episode_id: episodeId,
    kind: coalesceString(ep.kind, "failure"),
    summary_redacted: summaryRedacted,
    failure_pattern: coalesceString(ep.failure_pattern, ""),
    owner_files: safeJson(ownerFiles),
    task_urn: coalesceString(ep.task_urn, ""),
    plan_id: coalesceString(ep.plan_id, ""),
    importance_bps: coalesceNumber(ep.importance_bps, 5000),
    provenance_sha256: sha256Hex(safeJson(ep)),
    status: coalesceString(ep.status, "active"),
  };
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function planIdFromUrn(taskUrn: string | undefined): string {
  return taskUrn ? taskUrn.split(":")[4] ?? "" : "";
}

function waveIdFromUrn(taskUrn: string | undefined): string {
  return taskUrn ? taskUrn.split(":")[5]?.split("/")[0] ?? "" : "";
}

export function createProofRow(envelope: Record<string, unknown>): ProofRow {
  const envelopeSha = (envelope.envelope_sha256 as string) ?? sha256Hex(safeJson(envelope));
  const taskUrn = asString(envelope.task_urn, "");
  return {
    envelope_sha256: envelopeSha,
    task_urn: taskUrn,
    task_code: asString(envelope.task_code, asString(envelope.code, "")),
    plan_id: asString(envelope.plan_id, planIdFromUrn(taskUrn)),
    wave_id: asString(envelope.wave_id, waveIdFromUrn(taskUrn)),
    verify_exit_code: asNumber(envelope.verify_exit_code, 0),
    parent_proof_hashes: safeJson(envelope.parent_proof_hashes ?? []),
    merkle_root: asString(envelope.merkle_root, ""),
    evidence_json: safeJson(envelope),
  };
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}
