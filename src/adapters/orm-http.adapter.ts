/**
 * T28a — Pure HTTP ORM Project/WorkContract Adapter.
 *
 * Builds pure HTTP payloads for `POST /api/projects/:id/plan-sync`,
 * `GET /api/projects/:id/plan-sync`, and `POST /api/projects/tasks/:id/work-contract`,
 * aligned with `@moonwitness/types` WorkGraph v2 contract.
 * Zero ORM imports (INV-004 compliant).
 */

import type { LoadedPlanBundle, PlanTaskIR } from "../core/types.js";

export interface OrmPlanSyncPayload {
  readonly schema_version?: string;
  readonly project: {
    readonly code: string;
    readonly name: string;
    readonly external_ref: string;
    readonly source_kind?: "manual" | "github" | "plan_taskos" | "roadmap";
    readonly schema_version?: string;
    readonly target_branch?: string;
    readonly adr_file?: string | null;
  };
  readonly milestones: readonly {
    readonly code: string;
    readonly name: string;
    readonly external_ref: string;
    readonly spec_file?: string | null;
    readonly depends_on?: readonly string[];
    readonly sort_order?: number;
  }[];
  readonly tasks: readonly {
    readonly code: string;
    readonly display_code?: string;
    readonly title: string;
    readonly parent_code: string | null;
    readonly milestone_code: string | null;
    readonly external_ref: string;
    readonly status: string;
    readonly work_status?: string;
    readonly delivery_stage?: string;
    readonly priority?: "p0" | "p1" | "p2" | "p3";
    readonly model_tier?: string;
    readonly risk_tier?: string;
    readonly attempts?: number;
    readonly evidence_ref?: string | null;
    readonly commit_sha?: string | null;
    readonly labels?: readonly string[];
    readonly scope_json: {
      readonly owner_files: readonly string[];
      readonly owner_globs?: readonly string[];
      readonly verify_commands: readonly string[];
      readonly spec_ref: string | null;
    };
    readonly acceptance_criteria: readonly { readonly text: string; readonly done: boolean }[];
    readonly depends_on: readonly string[];
  }[];
}

/**
 * Normalize a task code into ORM-safe dotted notation.
 */
export function normalizeOrmCode(planId: string, taskCode: string): string {
  const normalizedTask = taskCode.replace(/[^A-Za-z0-9_-]/g, "_");
  return `${planId}.${normalizedTask}`.replace(/[^A-Za-z0-9_.-]/g, "_");
}

/**
 * Build the `plan-sync` HTTP payload from a LoadedPlanBundle.
 */
export function buildPlanSyncPayload(bundle: LoadedPlanBundle): OrmPlanSyncPayload {
  const manifest = bundle.manifest;
  const planUrn = `urn:mw:work:${manifest.repo.org}/${manifest.repo.name}:${manifest.plan_id}`;
  const sourceKind = bundle.format === "roadmap/v2" ? "roadmap" : "plan_taskos";

  const milestones = manifest.waves.map((w, index) => ({
    code: `${manifest.plan_id}:${w.id}`,
    name: w.title,
    external_ref: `${planUrn}:${w.id}`,
    spec_file: w.spec_file ?? null,
    depends_on: [...(w.depends_on ?? [])].map((dep) => `${manifest.plan_id}:${dep}`),
    sort_order: index + 1,
  }));

  const tasks = bundle.waves.flatMap((wave) =>
    wave.tasks.map((task: PlanTaskIR) => ({
      code: normalizeOrmCode(manifest.plan_id, task.code),
      display_code: task.display_code ?? task.projections.external_ref ?? task.code,
      title: task.title,
      parent_code: null,
      milestone_code: `${manifest.plan_id}:${wave.wave_id}`,
      external_ref: task.urn,
      status: task.lifecycle.status,
      work_status: task.lifecycle.status,
      delivery_stage: task.lifecycle.delivery_stage,
      ...(task.lifecycle.priority ? { priority: task.lifecycle.priority } : {}),
      ...(task.lifecycle.model_tier ? { model_tier: task.lifecycle.model_tier } : {}),
      ...(task.lifecycle.risk_tier ? { risk_tier: task.lifecycle.risk_tier } : {}),
      attempts: task.lifecycle.attempts,
      evidence_ref: task.projections.evidence_ref ?? null,
      commit_sha: task.projections.commit_sha ?? null,
      ...(task.projections.labels ? { labels: [...task.projections.labels] } : {}),
      scope_json: {
        owner_files: [...task.governance.owner_files, ...(task.governance.owner_globs ?? [])],
        owner_globs: [...(task.governance.owner_globs ?? [])],
        verify_commands: task.verification.commands.map((c) => c.cmd),
        spec_ref: task.knowledge.spec_files?.[0] ?? null,
      },
      acceptance_criteria: task.verification.acceptance_criteria.map((c) => ({
        text: c,
        done: task.lifecycle.status === "done" || task.lifecycle.status === "skipped",
      })),
      depends_on: task.graph.depends_on.map((d) => normalizeOrmCode(manifest.plan_id, d)),
    }))
  );

  return {
    schema_version: "2.0.0",
    project: {
      code: manifest.plan_id,
      name: manifest.title,
      external_ref: planUrn,
      source_kind: sourceKind,
      schema_version: manifest.schema_version,
      target_branch: manifest.repo.target_branch,
      adr_file: manifest.adr_file || null,
    },
    milestones,
    tasks,
  };
}

export interface WorkContractPayload {
  readonly task_urn: string;
  readonly status: string;
  readonly work_status?: string;
  readonly delivery_stage?: string;
  readonly model_tier: string;
  readonly attempts: number;
  readonly evidence_ref?: string | null;
  readonly proof_sha256?: string | null;
  readonly commit_sha?: string | null;
}

/**
 * Build a `work-contract` payload for a single task.
 */
export function buildWorkContractPayload(task: PlanTaskIR, modelTier: string): WorkContractPayload {
  return {
    task_urn: task.urn,
    status: task.lifecycle.status,
    work_status: task.lifecycle.status,
    delivery_stage: task.lifecycle.delivery_stage,
    model_tier: modelTier,
    attempts: task.lifecycle.attempts,
    evidence_ref: task.projections.evidence_ref ?? null,
    commit_sha: task.projections.commit_sha ?? null,
  };
}

export interface OrmHttpClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Optional thin HTTP client speaking to the ORM plan-sync endpoints.
 * Injectable `fetchFn` keeps this pure and testable.
 */
export async function postPlanSync(
  payload: OrmPlanSyncPayload,
  options: OrmHttpClientOptions
): Promise<{ ok: boolean; status: number; body: string }> {
  const doFetch = options.fetchFn ?? fetch;
  const projectId = payload.project.code;
  const response = await doFetch(`${options.baseUrl}/projects/${encodeURIComponent(projectId)}/plan-sync`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(options.headers ?? {}) },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  return { ok: response.ok, status: response.status, body };
}

/**
 * Fetch the live ORM plan-sync snapshot for reconciliation (`GET /projects/:id/plan-sync`).
 */
export async function fetchOrmPlanSyncSnapshot(
  projectCode: string,
  options: OrmHttpClientOptions
): Promise<OrmPlanSyncPayload | null> {
  const doFetch = options.fetchFn ?? fetch;
  const response = await doFetch(`${options.baseUrl}/projects/${encodeURIComponent(projectCode)}/plan-sync`, {
    method: "GET",
    headers: { ...(options.headers ?? {}) },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`ORM plan-sync snapshot failed with HTTP ${response.status}`);
  }
  return (await response.json()) as OrmPlanSyncPayload;
}

/**
 * Post a work-contract update for a single task to
 * `POST /projects/tasks/:id/work-contract`.
 */
export async function postWorkContract(
  taskCode: string,
  payload: WorkContractPayload,
  options: OrmHttpClientOptions
): Promise<{ ok: boolean; status: number; body: string }> {
  const doFetch = options.fetchFn ?? fetch;
  const response = await doFetch(`${options.baseUrl}/projects/tasks/${encodeURIComponent(taskCode)}/work-contract`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(options.headers ?? {}) },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  return { ok: response.ok, status: response.status, body };
}
