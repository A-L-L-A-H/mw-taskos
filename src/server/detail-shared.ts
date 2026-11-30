/**
 * Shared helpers for the Observatory read-only detail endpoints.
 */

import type { ServerResponse } from "node:http";
import type { BrainStorageDriver } from "../brain/storage.js";
import type { ProofEnvelope } from "../brain/merkle-dag.js";

export interface MutableServerState {
  repoRoot: string;
  store: BrainStorageDriver;
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

export function parseQueryParams(url: string): Record<string, string> {
  const query = new URL(url, "http://127.0.0.1").searchParams;
  const params: Record<string, string> = {};
  for (const [key, value] of query) {
    params[key] = value;
  }
  return params;
}

export function clampInt(value: string | undefined, defaultValue: number, min: number, max: number): number {
  if (!value) return defaultValue;
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) return defaultValue;
  return Math.max(min, Math.min(max, parsed));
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
  recorded_at: string;
}

export function parseProofEnvelope(row: ProofRow): ProofEnvelope {
  const evidence = JSON.parse(row.evidence_json || "{}") as Record<string, unknown>;
  return {
    schema_version: "1.0.0",
    task_urn: row.task_urn,
    code: row.task_code,
    parent_proof_hashes: JSON.parse(row.parent_proof_hashes || "[]") as string[],
    commands: (evidence.commands as unknown[]) ?? [],
    diff_files: (evidence.diff_files as string[]) ?? [],
    owner_files_verified: Boolean(evidence.owner_files_verified),
    acceptance_criteria_state: (evidence.acceptance_criteria_state as unknown[]) ?? [],
    commit_sha: (evidence.commit_sha as string | null) ?? null,
    model_tier: evidence.model_tier as string | undefined,
    agent_runtime: evidence.agent_runtime as string | undefined,
    verified_at: evidence.verified_at as string | undefined,
    envelope_sha256: row.envelope_sha256,
  };
}

export function fetchPlanProofRows(store: BrainStorageDriver, planId: string): ProofRow[] {
  return store.all(
    `SELECT envelope_sha256, task_urn, task_code, plan_id, wave_id, verify_exit_code,
            parent_proof_hashes, merkle_root, evidence_json, recorded_at
     FROM proof_ledger
     WHERE plan_id = ?
     ORDER BY recorded_at ASC;`,
    planId
  ) as ProofRow[];
}
