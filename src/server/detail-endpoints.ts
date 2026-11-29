/**
 * Read-only detail endpoints for Observatory Decision Cockpit.
 * - GET /api/proofs?plan_id=&task_code=  — proof chain detail
 * - GET /api/graph?plan_id=&center_urn=&max_hops=  — subgraph export
 * - GET /api/impact?target=&max_depth=  — blast radius impact
 * - GET /api/memory/pitfalls?task_urn=&paths=  — episodic memory pitfalls (read-only)
 */

import { type IncomingMessage, type ServerResponse } from "node:http";
import type { BrainStorageDriver } from "../brain/storage.js";
import { verifyProofChain, computeMerkleRoot, type ProofEnvelope } from "../brain/merkle-dag.js";
import { buildWorkGraphDag } from "../core/dag.js";
import { queryBlastRadiusImpact, exportSubgraph } from "../brain/knowledge-graph.js";
import { discoverPlans } from "../core/loader.js";
import { collectObservatorySnapshot } from "./discovery.js";
import { redactSensitiveText } from "../core/redaction.js";

interface MutableServerState {
  repoRoot: string;
  store: BrainStorageDriver;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

function parseQueryParams(url: string): Record<string, string> {
  const query = new URL(url, "http://127.0.0.1").searchParams;
  const params: Record<string, string> = {};
  for (const [key, value] of query) {
    params[key] = value;
  }
  return params;
}

function clampInt(value: string | undefined, defaultValue: number, min: number, max: number): number {
  if (!value) return defaultValue;
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) return defaultValue;
  return Math.max(min, Math.min(max, parsed));
}

function parseProofEnvelope(row: {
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
}): ProofEnvelope {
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

/**
 * GET /api/proofs?plan_id=&task_code=
 * Returns proof chain detail for a plan or specific task.
 * Read-only — never writes to proof_ledger.
 */
export async function handleProofs(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const planId = params.plan_id;
  const taskCode = params.task_code;

  if (!planId) {
    sendJson(res, 400, { ok: false, error: "plan_id is required" });
    return;
  }

  const snapshot = await collectObservatorySnapshot(state.store, state.repoRoot);
  const plan = snapshot.plans.find((p) => p.planId === planId);
  if (!plan) {
    sendJson(res, 404, { ok: false, error: "PLAN_NOT_FOUND" });
    return;
  }

  // Fetch full proof envelopes from proof_ledger for this plan
  const proofRows = state.store.all(
    `SELECT envelope_sha256, task_urn, task_code, plan_id, wave_id, verify_exit_code,
            parent_proof_hashes, merkle_root, evidence_json, recorded_at
     FROM proof_ledger
     WHERE plan_id = ?
     ORDER BY recorded_at ASC;`,
    planId
  ) as Array<{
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
  }>;

  const tasks = plan.tasks.map((t) => ({
    task_urn: t.urn,
    code: t.code,
    graph: { depends_on: t.dependsOn },
  }));

  const proofEnvelopes: ProofEnvelope[] = proofRows.map(parseProofEnvelope);

  const taskUrnByProofHash = new Map<string, string>();
  for (const env of proofEnvelopes) {
    taskUrnByProofHash.set(env.envelope_sha256, env.task_urn);
  }

  const verifyResult = verifyProofChain(proofEnvelopes, tasks, { taskUrnByProofHash });
  const merkleRoot = computeMerkleRoot(proofRows.map((p) => p.envelope_sha256));

  // Match related artifacts from snapshot
  const artifacts = snapshot.artifacts.filter((a) => a.planId === planId);

  let filteredProofs = proofRows;
  if (taskCode) {
    filteredProofs = proofRows.filter((p) => p.task_code === taskCode);
  }

  // Build response with strict allowlist + redaction
  const allowedProofs = filteredProofs.map((p) => {
    const evidence = JSON.parse(p.evidence_json || "{}") as Record<string, unknown>;
    const redactedEvidence = redactSensitiveText(JSON.stringify(evidence));
    return {
      taskCode: p.task_code,
      envelopeSha256: p.envelope_sha256,
      recordedAt: p.recorded_at,
      verifyExitCode: p.verify_exit_code,
      parentProofHashes: JSON.parse(p.parent_proof_hashes || "[]") as string[],
      merkleRoot: p.merkle_root,
      evidence: redactedEvidence.text,
    };
  });

  sendJson(res, 200, {
    planId,
    taskCode: taskCode ?? null,
    proofs: allowedProofs,
    verification: {
      valid: verifyResult.valid,
      failedProofs: verifyResult.failedProofs,
      merkleRoot,
    },
    counts: {
      total: proofRows.length,
      filtered: filteredProofs.length,
    },
  });
}

/**
 * GET /api/graph?plan_id=&center_urn=&max_hops=
 * Returns a subgraph for the workspace atlas or graph overlay.
 * Read-only — uses exportSubgraph from brain/knowledge-graph.ts.
 */
export async function handleGraph(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const planId = params.plan_id;
  const centerUrn = params.center_urn;
  const maxHops = clampInt(params.max_hops, 2, 1, 5);

  if (!planId) {
    sendJson(res, 400, { ok: false, error: "plan_id is required" });
    return;
  }

  const subgraph = exportSubgraph(state.store, { planId, centerUrn, maxHops });

  // Also get the DAG from core/dag for cycles and criticalPathIds
  const bundles = await discoverPlans(state.repoRoot);
  const bundle = bundles.find((b) => b.manifest.plan_id === planId);
  let cycles: string[][] = [];
  let criticalPathIds: string[] = [];
  if (bundle) {
    const allTasks = bundle.waves.flatMap((w) => w.tasks);
    const dagResult = buildWorkGraphDag(allTasks);
    cycles = dagResult.cycles.map((c) => [...c]);
    criticalPathIds = [...dagResult.criticalPathIds];
  }

  sendJson(res, 200, {
    planId,
    centerUrn: centerUrn ?? null,
    maxHops,
    nodes: subgraph.nodes,
    edges: subgraph.edges,
    cycles,
    criticalPathIds,
  });
}

/**
 * GET /api/impact?target=&max_depth=
 * Returns blast radius impact analysis for a target task or file.
 * Read-only — uses queryBlastRadiusImpact from brain/knowledge-graph.ts.
 */
export async function handleImpact(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const target = params.target;
  const maxDepth = clampInt(params.max_depth, 3, 1, 5);

  if (!target) {
    sendJson(res, 400, { ok: false, error: "target is required (task code, urn, or file path)" });
    return;
  }

  // If target looks like a bare task code, resolve to URN via nodes table
  let resolvedTarget = target;
  if (!target.startsWith("urn:") && !target.startsWith("file:") && !target.startsWith("glob:") && !target.includes(".")) {
    const nodeRow = state.store.get(
      "SELECT urn FROM nodes WHERE code = ? AND plan_id IN (SELECT plan_id FROM nodes WHERE code = ?);",
      target,
      target
    ) as { urn?: string } | undefined;
    if (nodeRow?.urn) {
      resolvedTarget = nodeRow.urn;
    }
  }

  const impact = queryBlastRadiusImpact(state.store, resolvedTarget, maxDepth);

  sendJson(res, 200, {
    planId: impact.impactedTasks[0]?.plan_id ?? null,
    target,
    resolvedTarget: resolvedTarget !== target ? resolvedTarget : null,
    maxDepth,
    upstream: impact.impactedTasks.filter((t) => t.depth === 0).map((t) => t.code),
    downstream: impact.impactedTasks.filter((t) => t.depth > 0).map((t) => ({
      code: t.code,
      depth: t.depth,
      status: t.status,
    })),
    totalAffected: impact.impactedTasks.length,
    criticalPathNodes: impact.criticalPathNodes.map((t) => t.code),
    linkedAdrs: impact.linkedAdrs,
    linkedWaves: impact.linkedWaves,
    docRegenerationFlags: impact.docRegenerationFlags,
    failureEpisodes: impact.failureEpisodes,
  });
}

/**
 * GET /api/memory/pitfalls?task_urn=&paths=
 * Returns episodic memory pitfalls for a task or paths.
 * Read-only — does NOT increment access_count or consolidate episodes.
 */
export async function handleMemoryPitfalls(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const params = parseQueryParams(req.url ?? "/");
  const taskUrn = params.task_urn;
  const pathsParam = params.paths;
  const paths = pathsParam ? pathsParam.split(",").map((p) => p.trim()).filter(Boolean) : [];

  // Both task_urn and paths are optional, but at least one must be provided
  if (!taskUrn && paths.length === 0) {
    sendJson(res, 400, { ok: false, error: "task_urn or paths is required" });
    return;
  }

  let results: Array<{
    episode_id: string;
    kind: string;
    summary: string;
    failure_pattern: string;
    owner_files: string[];
    score: number;
    path_overlap_count: number;
  }> = [];

  if (paths.length > 0) {
    // Read-only query: match episodes by path overlap without mutating access_count
    const pathKeys = paths.map((p) => `file:${p.toLowerCase()}`);
    const placeholders = pathKeys.map(() => "?").join(", ");
    const rows = state.store.all(
      `SELECT DISTINCT em.episode_id, em.kind, em.summary_redacted, em.failure_pattern,
              em.owner_files, em.task_urn, em.plan_id, em.importance_bps
       FROM edges e
       JOIN episodic_memory em ON em.episode_id = e.src_urn
       WHERE e.rel = 'failed_on'
         AND e.dst_urn IN (${placeholders})
         AND em.status = 'active';`,
      ...pathKeys
    ) as Array<{
      episode_id: string;
      kind: string;
      summary_redacted: string;
      failure_pattern: string;
      owner_files: string;
      task_urn: string;
      plan_id: string;
      importance_bps: number;
    }>;

    const scored = rows.map((row) => {
      const epFiles = JSON.parse(row.owner_files || "[]") as string[];
      const overlap = epFiles.filter((f) => paths.some((p) => f.toLowerCase() === p.toLowerCase())).length;
      const score = overlap * 100 + (row.importance_bps / 100);
      return {
        episode_id: row.episode_id,
        kind: row.kind,
        summary: row.summary_redacted,
        failure_pattern: row.failure_pattern,
        owner_files: epFiles,
        score,
        path_overlap_count: overlap,
      };
    });
    scored.sort((a, b) => b.score - a.score);
    results = scored.slice(0, 20);
  } else if (taskUrn) {
    // Find task to get owner files, then query by those files
    const bundles = await discoverPlans(state.repoRoot);
    let ownerFiles: string[] = [];
    for (const bundle of bundles) {
      for (const wave of bundle.waves) {
        const task = wave.tasks.find((t) => t.urn === taskUrn);
        if (task) {
          ownerFiles = [...task.governance.owner_files];
          break;
        }
      }
      if (ownerFiles.length > 0) break;
    }
    if (ownerFiles.length > 0) {
      const pathKeys = ownerFiles.map((p) => `file:${p.toLowerCase()}`);
      const placeholders = pathKeys.map(() => "?").join(", ");
      const rows = state.store.all(
        `SELECT DISTINCT em.episode_id, em.kind, em.summary_redacted, em.failure_pattern,
                em.owner_files, em.task_urn, em.plan_id, em.importance_bps
         FROM edges e
         JOIN episodic_memory em ON em.episode_id = e.src_urn
         WHERE e.rel = 'failed_on'
           AND e.dst_urn IN (${placeholders})
           AND em.status = 'active';`,
        ...pathKeys
      ) as Array<{
        episode_id: string;
        kind: string;
        summary_redacted: string;
        failure_pattern: string;
        owner_files: string;
        task_urn: string;
        plan_id: string;
        importance_bps: number;
      }>;

      const scored = rows.map((row) => {
        const epFiles = JSON.parse(row.owner_files || "[]") as string[];
        const overlap = epFiles.filter((f) => ownerFiles.some((p) => f.toLowerCase() === p.toLowerCase())).length;
        const score = overlap * 100 + (row.importance_bps / 100);
        return {
          episode_id: row.episode_id,
          kind: row.kind,
          summary: row.summary_redacted,
          failure_pattern: row.failure_pattern,
          owner_files: epFiles,
          score,
          path_overlap_count: overlap,
        };
      });
      scored.sort((a, b) => b.score - a.score);
      results = scored.slice(0, 20);
    }
  }

  // Apply redaction to summaries
  const redactedResults = results.map((r) => ({
    ...r,
    summary: redactSensitiveText(r.summary).text,
    failure_pattern: redactSensitiveText(r.failure_pattern).text,
  }));

  sendJson(res, 200, {
    taskUrn: taskUrn ?? null,
    paths,
    episodes: redactedResults,
    count: redactedResults.length,
  });
}

/**
 * Register all detail endpoints in the observatory server.
 */
export function registerDetailEndpoints(): void {
  // Endpoint registration is handled inline in observatory-server.ts
  // This function documents the endpoints for capabilities metadata
}