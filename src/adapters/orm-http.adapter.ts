/**
 * T28a + W2.04 — Pure HTTP ORM Project/WorkContract Adapter.
 *
 * Builds pure HTTP payloads for `POST /api/projects/:id/plan-sync`,
 * `GET /api/projects/:id/plan-sync`, and `POST /api/projects/tasks/:id/work-contract`,
 * aligned with `@moonwitness/types` WorkGraph v2 contract and Sync Invariants I1-I6.
 * Zero ORM imports (INV-004 compliant).
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import { redactCommandSecrets } from "../core/redaction.js";
import type { LoadedPlanBundle, PlanTaskIR } from "../core/types.js";

export type SyncOrigin = "git" | "brain" | "board";

export interface OrmSyncTombstone {
  readonly kind: "task" | "milestone";
  readonly code: string;
  readonly external_ref: string;
  readonly deleted_at: string;
}

export interface OrmPlanSyncMilestone {
  readonly code: string;
  readonly name: string;
  readonly external_ref: string;
  readonly spec_file?: string | null;
  readonly depends_on?: readonly string[];
  readonly sort_order?: number;
  readonly rev?: string;
  readonly sync_origin?: SyncOrigin;
  readonly deleted_at?: string | null;
}

export interface OrmPlanSyncTask {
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
  readonly proof_sha256?: string | null;
  readonly commit_sha?: string | null;
  readonly labels?: readonly string[];
  readonly assignee?: string | null;
  readonly base_rev?: string;
  readonly rev?: string;
  readonly spec_rev?: string;
  readonly runtime_rev?: string;
  readonly board_rev?: string;
  readonly sync_origin?: SyncOrigin;
  readonly deleted_at?: string | null;
  readonly scope_json: {
    readonly owner_files: readonly string[];
    readonly owner_globs?: readonly string[];
    readonly verify_commands: readonly string[];
    readonly spec_ref: string | null;
  };
  readonly acceptance_criteria: readonly {
    readonly text: string;
    readonly done: boolean;
  }[];
  readonly depends_on: readonly string[];
}

export interface OrmPlanSyncPayload {
  readonly schema_version?: string;
  readonly base_rev?: string;
  readonly rev?: string;
  readonly sync_origin?: SyncOrigin;
  readonly sync_mode?: "incremental" | "full";
  readonly prune_missing?: boolean;
  readonly project: {
    readonly code: string;
    readonly name: string;
    readonly external_ref: string;
    readonly source_kind?: "manual" | "github" | "plan_taskos" | "roadmap";
    readonly schema_version?: string;
    readonly target_branch?: string;
    readonly adr_file?: string | null;
  };
  readonly milestones: readonly OrmPlanSyncMilestone[];
  readonly tasks: readonly OrmPlanSyncTask[];
  readonly tombstones?: readonly OrmSyncTombstone[];
}

export interface OrmPlanSyncEnvelope {
  readonly success?: boolean;
  readonly data?: OrmPlanSyncPayload;
}

export interface PlanSyncDiffChange {
  readonly kind: "task" | "milestone";
  readonly code: string;
  readonly external_ref?: string;
  readonly change_type: "added" | "changed" | "status_drift" | "tombstoned";
  readonly fields: readonly string[];
  readonly expected?: unknown;
  readonly observed?: unknown;
}

export interface PlanSyncDiff {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly status_drift: readonly string[];
  readonly tombstoned: readonly string[];
  readonly changes: readonly PlanSyncDiffChange[];
  readonly clean: boolean;
  readonly content_hash: string;
}

export interface BuildPlanSyncOptions {
  readonly base_rev?: string;
  readonly sync_origin?: SyncOrigin;
  readonly sync_mode?: "incremental" | "full";
  readonly prune_missing?: boolean;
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
export function buildPlanSyncPayload(
  bundle: LoadedPlanBundle,
  options: BuildPlanSyncOptions = {},
): OrmPlanSyncPayload {
  const manifest = bundle.manifest;
  const planUrn = `urn:mw:work:${manifest.repo.org}/${manifest.repo.name}:${manifest.plan_id}`;
  const sourceKind = bundle.format === "roadmap/v2" ? "roadmap" : "plan_taskos";

  const milestones: OrmPlanSyncMilestone[] = manifest.waves.map((w, index) => ({
    code: `${manifest.plan_id}:${w.id}`,
    name: w.title,
    external_ref: `${planUrn}:${w.id}`,
    spec_file: w.spec_file ?? null,
    depends_on: [...(w.depends_on ?? [])].map(
      (dep) => `${manifest.plan_id}:${dep}`,
    ),
    sort_order: index + 1,
  }));

  const tasks: OrmPlanSyncTask[] = bundle.waves.flatMap((wave) =>
    wave.tasks.map((task: PlanTaskIR) => ({
      code: normalizeOrmCode(manifest.plan_id, task.code),
      display_code:
        task.display_code ?? task.projections.external_ref ?? task.code,
      title: task.title,
      parent_code: null,
      milestone_code: `${manifest.plan_id}:${wave.wave_id}`,
      external_ref: task.urn,
      status: task.lifecycle.status,
      work_status: task.lifecycle.status,
      delivery_stage: task.lifecycle.delivery_stage,
      ...(task.lifecycle.priority ? { priority: task.lifecycle.priority } : {}),
      ...(task.lifecycle.model_tier
        ? { model_tier: task.lifecycle.model_tier }
        : {}),
      ...(task.lifecycle.risk_tier
        ? { risk_tier: task.lifecycle.risk_tier }
        : {}),
      attempts: task.lifecycle.attempts,
      evidence_ref: task.projections.evidence_ref ?? null,
      commit_sha: task.projections.commit_sha ?? null,
      ...(task.projections.labels
        ? { labels: [...task.projections.labels] }
        : {}),
      scope_json: {
        owner_files: [
          ...task.governance.owner_files,
          ...(task.governance.owner_globs ?? []),
        ],
        owner_globs: [...(task.governance.owner_globs ?? [])],
        verify_commands: task.verification.commands.map((c) => c.cmd),
        spec_ref: task.knowledge.spec_files?.[0] ?? null,
      },
      acceptance_criteria: task.verification.acceptance_criteria.map((c) => ({
        text: c,
        done:
          task.lifecycle.status === "done" ||
          task.lifecycle.status === "skipped",
      })),
      depends_on: task.graph.depends_on.map((d) =>
        normalizeOrmCode(manifest.plan_id, d),
      ),
    })),
  );

  return {
    schema_version: "2.0.0",
    ...(options.base_rev ? { base_rev: options.base_rev } : {}),
    ...(options.sync_origin ? { sync_origin: options.sync_origin } : {}),
    ...(options.sync_mode ? { sync_mode: options.sync_mode } : {}),
    ...(options.prune_missing !== undefined
      ? { prune_missing: options.prune_missing }
      : {}),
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

function sortedStrings(values: readonly string[] | undefined): string[] {
  return [...(values ?? [])].sort();
}

/**
 * Semantic per-task and per-milestone diff between expected canonical plan payload
 * and observed ORM snapshot.
 */
export function computePlanSyncDiff(
  expected: OrmPlanSyncPayload,
  observed: OrmPlanSyncPayload | null,
): PlanSyncDiff {
  const added: string[] = [];
  const changed: string[] = [];
  const statusDrift: string[] = [];
  const tombstoned: string[] = [];
  const changes: PlanSyncDiffChange[] = [];

  const observedMilestones = new Map<string, OrmPlanSyncMilestone>();
  for (const m of observed?.milestones ?? []) {
    observedMilestones.set(m.code, m);
  }
  const observedTasks = new Map<string, OrmPlanSyncTask>();
  for (const t of observed?.tasks ?? []) {
    observedTasks.set(t.code, t);
  }
  const tombstonedTaskCodes = new Set<string>();
  const tombstonedMilestoneCodes = new Set<string>();
  for (const tomb of observed?.tombstones ?? []) {
    if (tomb.kind === "task") tombstonedTaskCodes.add(tomb.code);
    else tombstonedMilestoneCodes.add(tomb.code);
  }

  for (const em of expected.milestones) {
    if (tombstonedMilestoneCodes.has(em.code)) {
      tombstoned.push(em.code);
      changes.push({
        kind: "milestone",
        code: em.code,
        external_ref: em.external_ref,
        change_type: "tombstoned",
        fields: ["deleted_at"],
        expected: em.name,
        observed: "tombstoned",
      });
      continue;
    }
    const om = observedMilestones.get(em.code);
    if (!om) {
      added.push(em.code);
      changes.push({
        kind: "milestone",
        code: em.code,
        external_ref: em.external_ref,
        change_type: "added",
        fields: ["milestone"],
        expected: em.name,
      });
      continue;
    }
    const diffFields: string[] = [];
    if (em.name !== om.name) diffFields.push("name");
    if ((em.spec_file ?? null) !== (om.spec_file ?? null))
      diffFields.push("spec_file");
    if (
      JSON.stringify(sortedStrings(em.depends_on)) !==
      JSON.stringify(sortedStrings(om.depends_on))
    ) {
      diffFields.push("depends_on");
    }
    if (diffFields.length > 0) {
      changed.push(em.code);
      changes.push({
        kind: "milestone",
        code: em.code,
        external_ref: em.external_ref,
        change_type: "changed",
        fields: diffFields,
        expected: {
          name: em.name,
          spec_file: em.spec_file ?? null,
          depends_on: sortedStrings(em.depends_on),
        },
        observed: {
          name: om.name,
          spec_file: om.spec_file ?? null,
          depends_on: sortedStrings(om.depends_on),
        },
      });
    }
  }

  for (const et of expected.tasks) {
    if (tombstonedTaskCodes.has(et.code)) {
      tombstoned.push(et.code);
      changes.push({
        kind: "task",
        code: et.code,
        external_ref: et.external_ref,
        change_type: "tombstoned",
        fields: ["deleted_at"],
        expected: et.title,
        observed: "tombstoned",
      });
      continue;
    }
    const ot = observedTasks.get(et.code);
    if (!ot) {
      added.push(et.code);
      changes.push({
        kind: "task",
        code: et.code,
        external_ref: et.external_ref,
        change_type: "added",
        fields: ["task"],
        expected: et.title,
      });
      continue;
    }

    const specDiffFields: string[] = [];
    if (et.title !== ot.title) specDiffFields.push("title");
    if ((et.milestone_code ?? null) !== (ot.milestone_code ?? null))
      specDiffFields.push("milestone_code");
    if ((et.delivery_stage ?? "local") !== (ot.delivery_stage ?? "local"))
      specDiffFields.push("delivery_stage");
    if ((et.commit_sha ?? null) !== (ot.commit_sha ?? null))
      specDiffFields.push("commit_sha");
    if ((et.evidence_ref ?? null) !== (ot.evidence_ref ?? null))
      specDiffFields.push("evidence_ref");
    if (
      JSON.stringify(sortedStrings(et.depends_on)) !==
      JSON.stringify(sortedStrings(ot.depends_on))
    ) {
      specDiffFields.push("depends_on");
    }
    if (
      JSON.stringify(sortedStrings(et.scope_json.owner_files)) !==
      JSON.stringify(sortedStrings(ot.scope_json?.owner_files))
    ) {
      specDiffFields.push("scope_json");
    }

    const expectedStatus = et.work_status ?? et.status;
    const observedStatus = ot.work_status ?? ot.status;
    const statusDiffFields: string[] = [];
    if (expectedStatus !== observedStatus) statusDiffFields.push("work_status");
    if ((et.attempts ?? 0) !== (ot.attempts ?? 0))
      statusDiffFields.push("attempts");
    if ((et.model_tier ?? null) !== (ot.model_tier ?? null))
      statusDiffFields.push("model_tier");

    if (specDiffFields.length > 0) {
      changed.push(et.code);
      changes.push({
        kind: "task",
        code: et.code,
        external_ref: et.external_ref,
        change_type: "changed",
        fields: specDiffFields,
        expected: {
          title: et.title,
          depends_on: sortedStrings(et.depends_on),
          delivery_stage: et.delivery_stage ?? "local",
        },
        observed: {
          title: ot.title,
          depends_on: sortedStrings(ot.depends_on),
          delivery_stage: ot.delivery_stage ?? "local",
        },
      });
    }
    if (statusDiffFields.length > 0) {
      statusDrift.push(et.code);
      changes.push({
        kind: "task",
        code: et.code,
        external_ref: et.external_ref,
        change_type: "status_drift",
        fields: statusDiffFields,
        expected: {
          work_status: expectedStatus,
          attempts: et.attempts ?? 0,
          model_tier: et.model_tier ?? null,
        },
        observed: {
          work_status: observedStatus,
          attempts: ot.attempts ?? 0,
          model_tier: ot.model_tier ?? null,
        },
      });
    }
  }

  const clean =
    added.length === 0 &&
    changed.length === 0 &&
    statusDrift.length === 0 &&
    tombstoned.length === 0;

  const content_hash = createHash("sha256")
    .update(
      JSON.stringify({
        added,
        changed,
        status_drift: statusDrift,
        tombstoned,
        changes,
      }),
    )
    .digest("hex");

  return {
    added,
    changed,
    status_drift: statusDrift,
    tombstoned,
    changes,
    clean,
    content_hash,
  };
}

function isGitWorkingTreeDirty(repoRoot: string): boolean {
  try {
    const output = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.trim().length > 0;
  } catch {
    return false;
  }
}

export interface ApplyHumanEditsResult {
  readonly applied: boolean;
  readonly updated_tasks: number;
  readonly tombstones_recorded: number;
  readonly plan_meta_written: boolean;
  readonly git_dirty: boolean;
  readonly git_files_written: readonly string[];
  readonly snapshot_rev: string | null;
}

/**
 * I4: Apply human/board edits from an ORM snapshot into Brain SQLite & `.plan` metadata.
 * - Updates Brain SQLite metadata table (`orm_pull_metadata`) unconditionally.
 * - Writes `.plan/orm-pull-meta.json` ONLY when the Git working tree is clean.
 * - NEVER writes Git spec files (`docs/roadmap/*.json`).
 */
export async function applyHumanEditsToBrain(
  store: BrainStorageDriver,
  repoRoot: string,
  planId: string,
  snapshot: OrmPlanSyncPayload,
): Promise<ApplyHumanEditsResult> {
  store.exec(`
    CREATE TABLE IF NOT EXISTS orm_pull_metadata (
      plan_id TEXT NOT NULL,
      task_code TEXT NOT NULL,
      external_ref TEXT NOT NULL,
      priority TEXT,
      assignee TEXT,
      labels_json TEXT,
      rev TEXT,
      board_rev TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (plan_id, task_code)
    );
  `);

  const now = new Date().toISOString();
  let updatedTasks = 0;
  for (const task of snapshot.tasks) {
    store.run(
      `INSERT INTO orm_pull_metadata
        (plan_id, task_code, external_ref, priority, assignee, labels_json, rev, board_rev, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(plan_id, task_code) DO UPDATE SET
        external_ref = excluded.external_ref,
        priority = excluded.priority,
        assignee = excluded.assignee,
        labels_json = excluded.labels_json,
        rev = excluded.rev,
        board_rev = excluded.board_rev,
        updated_at = excluded.updated_at`,
      planId,
      task.code,
      task.external_ref,
      task.priority ?? null,
      task.assignee ?? null,
      JSON.stringify(task.labels ?? []),
      task.rev ?? null,
      task.board_rev ?? null,
      now,
    );
    updatedTasks += 1;
  }

  const gitDirty = isGitWorkingTreeDirty(repoRoot);
  let planMetaWritten = false;
  if (!gitDirty) {
    const planDir = join(repoRoot, ".plan");
    await mkdir(planDir, { recursive: true });
    await writeFile(
      join(planDir, "orm-pull-meta.json"),
      JSON.stringify(
        {
          plan_id: planId,
          pulled_at: now,
          rev: snapshot.rev ?? null,
          tombstones: snapshot.tombstones ?? [],
          tasks: snapshot.tasks.map((t) => ({
            code: t.code,
            priority: t.priority ?? null,
            assignee: t.assignee ?? null,
            labels: t.labels ?? [],
            rev: t.rev ?? null,
            board_rev: t.board_rev ?? null,
          })),
        },
        null,
        2,
      ),
      "utf8",
    );
    planMetaWritten = true;
  }

  return {
    applied: true,
    updated_tasks: updatedTasks,
    tombstones_recorded: (snapshot.tombstones ?? []).length,
    plan_meta_written: planMetaWritten,
    git_dirty: gitDirty,
    git_files_written: [],
    snapshot_rev: snapshot.rev ?? null,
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
  readonly base_rev?: string;
  readonly sync_origin?: SyncOrigin;
}

/**
 * Build a `work-contract` payload for a single task.
 */
export function buildWorkContractPayload(
  task: PlanTaskIR,
  modelTier: string,
  options: {
    readonly base_rev?: string;
    readonly sync_origin?: SyncOrigin;
  } = {},
): WorkContractPayload {
  return {
    task_urn: task.urn,
    status: task.lifecycle.status,
    work_status: task.lifecycle.status,
    delivery_stage: task.lifecycle.delivery_stage,
    model_tier: modelTier,
    attempts: task.lifecycle.attempts,
    evidence_ref: task.projections.evidence_ref ?? null,
    commit_sha: task.projections.commit_sha ?? null,
    ...(options.base_rev ? { base_rev: options.base_rev } : {}),
    ...(options.sync_origin ? { sync_origin: options.sync_origin } : {}),
  };
}

export interface OrmHttpClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

function normalizeApiBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

/**
 * Optional thin HTTP client speaking to the ORM plan-sync endpoints.
 * Injectable `fetchFn` keeps this pure and testable.
 */
export async function postPlanSync(
  payload: OrmPlanSyncPayload,
  options: OrmHttpClientOptions,
): Promise<{ ok: boolean; status: number; body: string }> {
  const doFetch = options.fetchFn ?? fetch;
  const projectId = payload.project.code;
  const base = normalizeApiBase(options.baseUrl);
  const response = await doFetch(
    `${base}/projects/${encodeURIComponent(projectId)}/plan-sync`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.headers ?? {}),
      },
      body: JSON.stringify(payload),
    },
  );
  const body = await response.text();
  return { ok: response.ok, status: response.status, body };
}

/**
 * Fetch the live ORM plan-sync snapshot for reconciliation (`GET /api/projects/:id/plan-sync`).
 */
export async function fetchOrmPlanSyncSnapshot(
  projectCode: string,
  options: OrmHttpClientOptions,
): Promise<OrmPlanSyncPayload | null> {
  const doFetch = options.fetchFn ?? fetch;
  const base = normalizeApiBase(options.baseUrl);
  const response = await doFetch(
    `${base}/projects/${encodeURIComponent(projectCode)}/plan-sync`,
    {
      method: "GET",
      headers: { ...(options.headers ?? {}) },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `ORM plan-sync snapshot failed with HTTP ${response.status}`,
    );
  }
  const raw = (await response.json()) as
    { success?: boolean; data?: OrmPlanSyncPayload } | OrmPlanSyncPayload;
  if (raw && typeof raw === "object" && "data" in raw && raw.data) {
    return raw.data;
  }
  return raw as OrmPlanSyncPayload;
}

/**
 * Runtime validator for the ORM plan-sync payload shape.
 *
 * Verifies the three structural contract fields (`project`, `milestones`,
 * `tasks`) are present with the right container types, so callers never accept
 * a malformed or partial snapshot. Only checks the fields the diff engine
 * depends on; individual task/milestone rows stay loosely typed on purpose.
 */
export function isOrmPlanSyncPayload(
  value: unknown,
): value is OrmPlanSyncPayload {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const project = candidate.project;
  return (
    !!project &&
    typeof project === "object" &&
    Array.isArray(candidate.milestones) &&
    Array.isArray(candidate.tasks)
  );
}

/**
 * Narrow a raw value that may be either a plan-sync payload or the
 * `{ success, data }` API envelope into a validated {@link OrmPlanSyncPayload}.
 *
 * Throws a descriptive error when the value is neither, so a malformed snapshot
 * fails loudly instead of silently diffing against an empty payload.
 */
export function unwrapOrmPlanSyncPayload(value: unknown): OrmPlanSyncPayload {
  if (
    value &&
    typeof value === "object" &&
    "data" in value &&
    (value as { data?: unknown }).data != null
  ) {
    const inner = (value as { data: unknown }).data;
    if (isOrmPlanSyncPayload(inner)) return inner;
    throw new Error(
      "ORM plan-sync envelope field `data` is not a valid plan-sync payload",
    );
  }
  if (isOrmPlanSyncPayload(value)) return value;
  throw new Error(
    "ORM plan-sync payload is missing required fields (project, milestones, tasks)",
  );
}

/**
 * Read an ORM plan-sync snapshot from a local JSON file (read-only).
 *
 * Accepts both the raw payload shape and the `{ success, data }` envelope
 * returned by the ORM API, so an exported snapshot can be replayed offline.
 * The result is runtime-validated; a malformed file throws.
 *
 * @param filePath Absolute or repo-relative path to the snapshot JSON.
 */
export async function readOrmPlanSyncSnapshotFile(
  filePath: string,
): Promise<OrmPlanSyncPayload> {
  const raw: unknown = JSON.parse(await readFile(filePath, "utf8"));
  return unwrapOrmPlanSyncPayload(raw);
}

/**
 * Post a work-contract update for a single task to
 * `POST /api/projects/tasks/:id/work-contract`.
 */
export async function postWorkContract(
  taskCode: string,
  payload: WorkContractPayload,
  options: OrmHttpClientOptions,
): Promise<{ ok: boolean; status: number; body: string }> {
  const doFetch = options.fetchFn ?? fetch;
  const base = normalizeApiBase(options.baseUrl);
  const response = await doFetch(
    `${base}/projects/tasks/${encodeURIComponent(taskCode)}/work-contract`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.headers ?? {}),
      },
      body: JSON.stringify(payload),
    },
  );
  const body = await response.text();
  return { ok: response.ok, status: response.status, body };
}

export type TelemetryEscalationState =
  "open" | "acknowledged" | "resolved" | "dismissed";
export type TelemetryEscalationDecision =
  "retry" | "escalate" | "block" | "reassign" | "dismiss";

export interface TelemetryIngestEventPayload {
  readonly kind?: string;
  readonly event_type?: string;
  readonly session_key?: string;
  readonly parent_session_key?: string | null;
  readonly task_code?: string | null;
  readonly task_urn?: string | null;
  readonly agent_name?: string;
  readonly model_tier?: string;
  readonly model_id?: string;
  readonly status?: string;
  readonly attempt?: number;
  readonly tokens_in?: number;
  readonly tokens_out?: number;
  readonly cost_usd?: number;
  readonly pid?: number | null;
  readonly host_id?: string | null;
  readonly started_at?: string | null;
  readonly heartbeat_at?: string | null;
  readonly ended_at?: string | null;
  readonly timestamp?: string;
  readonly severity?: "info" | "warn" | "critical" | "error";
  readonly from_tier?: string | null;
  readonly to_tier?: string | null;
  readonly commandLine?: string;
  readonly summary?: string;
  readonly reason?: string;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface EscalationResolutionRecord {
  readonly id: string | number;
  readonly task_code?: string | null;
  readonly task_urn?: string | null;
  readonly task_id?: string | number | null;
  readonly session_key?: string | null;
  readonly severity?: string;
  readonly reason?: string | null;
  readonly from_tier?: string | null;
  readonly to_tier?: string | null;
  readonly state: TelemetryEscalationState | (string & {});
  readonly decision?: TelemetryEscalationDecision | (string & {}) | null;
  readonly resolved_by?: string | number | null;
  readonly resolved_at?: string | null;
  readonly resolution_note?: string | null;
  readonly updated_at?: string | null;
}

export interface ProjectBoardSnapshotResponse {
  readonly project: {
    readonly id?: string | number;
    readonly code: string;
    readonly name?: string;
    readonly external_ref?: string;
    readonly source_kind?: string;
    readonly target_branch?: string | null;
    readonly [key: string]: unknown;
  };
  readonly milestones: readonly Record<string, unknown>[];
  readonly tasks: readonly Record<string, unknown>[];
  readonly dependencies?: readonly Record<string, unknown>[];
  readonly sessions?: readonly Record<string, unknown>[];
  readonly escalations: readonly EscalationResolutionRecord[];
  readonly rev?: string | null;
}

export interface PostProjectTelemetryOptions extends OrmHttpClientOptions {
  readonly idempotencyKey?: string;
  readonly knownSecrets?: readonly string[];
}

function redactTelemetryEvent(
  event: TelemetryIngestEventPayload,
  knownSecrets?: readonly string[],
): TelemetryIngestEventPayload {
  let redactedAttributes: Record<string, string | number | boolean> | undefined;
  if (event.attributes) {
    redactedAttributes = {};
    for (const [k, v] of Object.entries(event.attributes)) {
      redactedAttributes[k] =
        typeof v === "string" ? redactCommandSecrets(v, knownSecrets) : v;
    }
  }
  return {
    ...event,
    ...(event.commandLine !== undefined
      ? { commandLine: redactCommandSecrets(event.commandLine, knownSecrets) }
      : {}),
    ...(event.summary !== undefined
      ? { summary: redactCommandSecrets(event.summary, knownSecrets) }
      : {}),
    ...(event.reason !== undefined
      ? { reason: redactCommandSecrets(event.reason, knownSecrets) }
      : {}),
    ...(redactedAttributes ? { attributes: redactedAttributes } : {}),
  };
}

/**
 * Redacts secrets from `commandLine`, `summary`, `reason` (and string `attributes`)
 * BEFORE posting telemetry events to `POST /api/projects/:code/telemetry` with
 * an `Idempotency-Key` header.
 */
export async function postProjectTelemetry(
  projectCode: string,
  events: readonly TelemetryIngestEventPayload[],
  options: PostProjectTelemetryOptions,
): Promise<{
  ok: boolean;
  status: number;
  body: string;
  idempotencyKey: string;
}> {
  const doFetch = options.fetchFn ?? fetch;
  const base = normalizeApiBase(options.baseUrl);
  const sanitizedEvents = events.map((ev) =>
    redactTelemetryEvent(ev, options.knownSecrets),
  );
  const payload = {
    project_code: projectCode,
    events: sanitizedEvents,
  };
  const bodyJson = JSON.stringify(payload);
  const rawIdem = options.idempotencyKey?.trim();
  const idempotencyKey =
    rawIdem && rawIdem.length > 0
      ? rawIdem
      : `telem-${createHash("sha256").update(`${projectCode}:${bodyJson}`).digest("hex").slice(0, 32)}`;

  const response = await doFetch(
    `${base}/projects/${encodeURIComponent(projectCode)}/telemetry`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.headers ?? {}),
        "Idempotency-Key": idempotencyKey,
      },
      body: bodyJson,
    },
  );
  const body = await response.text();
  return { ok: response.ok, status: response.status, body, idempotencyKey };
}

/**
 * Fetch the live project board snapshot (`GET /api/projects/:code/board`),
 * gracefully returning `null` on HTTP 404.
 */
export async function fetchProjectBoardSnapshot(
  projectCode: string,
  options: OrmHttpClientOptions,
): Promise<ProjectBoardSnapshotResponse | null> {
  const doFetch = options.fetchFn ?? fetch;
  const base = normalizeApiBase(options.baseUrl);
  const response = await doFetch(
    `${base}/projects/${encodeURIComponent(projectCode)}/board`,
    {
      method: "GET",
      headers: { ...(options.headers ?? {}) },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `ORM project board snapshot failed with HTTP ${response.status}`,
    );
  }
  const raw = (await response.json()) as
    | { success?: boolean; data?: ProjectBoardSnapshotResponse }
    | ProjectBoardSnapshotResponse;
  if (raw && typeof raw === "object" && "data" in raw && raw.data) {
    return raw.data;
  }
  return raw as ProjectBoardSnapshotResponse;
}

const APPLIED_ESCALATION_STATES = new Set<string>([
  "resolved",
  "dismissed",
  "acknowledged",
]);

const ESCALATION_RESOLUTIONS_DDL = `
  CREATE TABLE IF NOT EXISTS orm_escalation_resolutions (
    resolution_key TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL,
    escalation_id TEXT NOT NULL,
    task_code TEXT,
    task_urn TEXT,
    session_key TEXT,
    state TEXT NOT NULL,
    decision TEXT,
    resolution_note TEXT,
    resolved_by TEXT,
    resolved_at TEXT,
    updated_at TEXT NOT NULL
  );
`;

export interface StoredEscalationResolutionRow {
  readonly resolution_key: string;
  readonly plan_id: string;
  readonly escalation_id: string;
  readonly task_code: string | null;
  readonly task_urn: string | null;
  readonly session_key: string | null;
  readonly state: string;
  readonly decision: string | null;
  readonly resolution_note: string | null;
  readonly resolved_by: string | null;
  readonly resolved_at: string | null;
  readonly updated_at: string;
}

export interface ApplyEscalationResolutionsResult {
  readonly applied: number;
  readonly skipped_open: number;
  readonly git_files_written: readonly string[];
  readonly resolutions: readonly EscalationResolutionRecord[];
}

/**
 * Split-Authority I4: Persist human Board HITL escalation decisions
 * (`resolved` / `dismissed` / `acknowledged` + `decision` + `resolution_note`)
 * into SQLite Brain table `orm_escalation_resolutions` without touching Git files.
 */
export function applyEscalationResolutionsToBrain(
  store: BrainStorageDriver,
  planId: string,
  escalations: readonly EscalationResolutionRecord[],
): ApplyEscalationResolutionsResult {
  store.exec(ESCALATION_RESOLUTIONS_DDL);

  const now = new Date().toISOString();
  const appliedRecords: EscalationResolutionRecord[] = [];
  let skippedOpen = 0;

  for (const esc of escalations) {
    const normalizedState = String(esc.state ?? "")
      .trim()
      .toLowerCase();
    if (!APPLIED_ESCALATION_STATES.has(normalizedState)) {
      skippedOpen += 1;
      continue;
    }

    const escalationId = String(esc.id);
    const resolutionKey = `${planId}:${escalationId}`;
    const resolvedBy =
      esc.resolved_by !== undefined && esc.resolved_by !== null
        ? String(esc.resolved_by)
        : null;

    store.run(
      `INSERT INTO orm_escalation_resolutions
        (resolution_key, plan_id, escalation_id, task_code, task_urn, session_key, state, decision, resolution_note, resolved_by, resolved_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(resolution_key) DO UPDATE SET
        task_code = excluded.task_code,
        task_urn = excluded.task_urn,
        session_key = excluded.session_key,
        state = excluded.state,
        decision = excluded.decision,
        resolution_note = excluded.resolution_note,
        resolved_by = excluded.resolved_by,
        resolved_at = excluded.resolved_at,
        updated_at = excluded.updated_at`,
      resolutionKey,
      planId,
      escalationId,
      esc.task_code ?? null,
      esc.task_urn ?? null,
      esc.session_key ?? null,
      normalizedState,
      esc.decision ?? null,
      esc.resolution_note ?? null,
      resolvedBy,
      esc.resolved_at ?? null,
      now,
    );
    appliedRecords.push(esc);
  }

  return {
    applied: appliedRecords.length,
    skipped_open: skippedOpen,
    git_files_written: [],
    resolutions: appliedRecords,
  };
}

/**
 * Query persisted HITL escalation resolutions from SQLite Brain for a given plan.
 */
export function listEscalationResolutionsFromBrain(
  store: BrainStorageDriver,
  planId: string,
): StoredEscalationResolutionRow[] {
  store.exec(ESCALATION_RESOLUTIONS_DDL);
  return store.all<StoredEscalationResolutionRow>(
    `SELECT resolution_key, plan_id, escalation_id, task_code, task_urn, session_key, state, decision, resolution_note, resolved_by, resolved_at, updated_at
     FROM orm_escalation_resolutions
     WHERE plan_id = ?`,
    planId,
  );
}

// ---------------------------------------------------------------------------
// W1-02 — ORM plan-sync repair (policy-bounded)
// ---------------------------------------------------------------------------

/** One triage item: a finding that must be resolved by a human. */
export interface OrmRepairTriageItem {
  readonly task_urn: string;
  readonly code: string;
  readonly reason: string;
}

/** Result of {@link applyOrmRepairs}. */
export interface ApplyOrmRepairsResult {
  readonly applied: number;
  readonly skipped: number;
  readonly escalated: number;
  readonly casResults: ReadonlyArray<"ok" | "409_conflict">;
  readonly triage: readonly OrmRepairTriageItem[];
}

/** Input accepted by {@link applyOrmRepairs}. */
export interface ApplyOrmRepairsInput {
  readonly findings: readonly {
    readonly status: string;
    readonly plane: string;
    readonly task_urn?: string;
    readonly task_code?: string;
    readonly message: string;
  }[];
  /** Mirrors the ResolutionPolicy shape; kept structural to avoid a cycle. */
  readonly policy: {
    readonly strategies: {
      readonly ormChanged: { readonly enabled: boolean; readonly requireCleanTree: boolean };
      readonly ormStatusDrift: { readonly enabled: boolean };
    };
    readonly defaults: { readonly maxBatch: number };
  };
  readonly repoRoot: string;
  /** Build the CAS payload for one changed finding (returns null to skip). */
  readonly buildPayload: (
    finding: {
      readonly status: string;
      readonly plane: string;
      readonly task_urn?: string;
      readonly task_code?: string;
      readonly message: string;
    }
  ) => OrmPlanSyncPayload | null;
  /** POST transport; defaults to {@link postPlanSync}. */
  readonly post?: (
    payload: OrmPlanSyncPayload,
    options: OrmHttpClientOptions
  ) => Promise<{ ok: boolean; status: number; body: string }>;
  readonly client: OrmHttpClientOptions;
}

/**
 * Repair ORM-plane findings under the resolution policy.
 *
 * - `changed` (git_spec-owned fields): compare-and-swap POST `/plan-sync` when
 *   `ormChanged` is enabled and, when `requireCleanTree` is set, the Git tree
 *   is clean (I4). A 409 response is reported as `409_conflict`, never applied.
 * - `stale` (brain-owned fields): skipped — refreshed locally, never pushed.
 * - `conflict` (tombstone) and `added` (unknown projection): escalated to
 *   triage, never deleted or written.
 * - `in_sync`: skipped.
 */
export async function applyOrmRepairs(
  input: ApplyOrmRepairsInput
): Promise<ApplyOrmRepairsResult> {
  const { isGitWorkingTreeClean } = await import("../reconciliation/resolver.js");
  const post = input.post ?? postPlanSync;
  const maxBatch = input.policy.defaults.maxBatch;
  const casResults: Array<"ok" | "409_conflict"> = [];
  const triage: OrmRepairTriageItem[] = [];
  let applied = 0;
  let skipped = 0;
  let escalated = 0;

  for (const finding of input.findings) {
    if (finding.plane !== "orm") {
      skipped += 1;
      continue;
    }
    const urn = finding.task_urn ?? "";
    const code = finding.task_code ?? urn;

    if (finding.status === "conflict" || finding.status === "added") {
      escalated += 1;
      triage.push({
        task_urn: urn,
        code,
        reason:
          finding.status === "conflict"
            ? "tombstone: never auto-delete; human triage required"
            : "unknown projection: human triage required",
      });
      continue;
    }

    if (finding.status === "stale") {
      skipped += 1;
      continue;
    }

    if (finding.status === "in_sync") {
      skipped += 1;
      continue;
    }

    if (finding.status !== "changed") {
      skipped += 1;
      continue;
    }

    if (!input.policy.strategies.ormChanged.enabled) {
      skipped += 1;
      continue;
    }
    if (input.policy.strategies.ormChanged.requireCleanTree && !isGitWorkingTreeClean(input.repoRoot)) {
      skipped += 1;
      continue;
    }
    if (applied >= maxBatch) {
      skipped += 1;
      continue;
    }

    const payload = input.buildPayload(finding);
    if (!payload) {
      skipped += 1;
      continue;
    }

    const response = await post(payload, input.client);
    if (response.status === 409) {
      casResults.push("409_conflict");
      escalated += 1;
      triage.push({ task_urn: urn, code, reason: "ORM compare-and-swap conflict (409); re-pull and re-apply" });
      continue;
    }
    if (!response.ok) {
      escalated += 1;
      triage.push({
        task_urn: urn,
        code,
        reason: `ORM plan-sync rejected with status ${response.status}`,
      });
      continue;
    }
    casResults.push("ok");
    applied += 1;
  }

  return {
    applied,
    skipped,
    escalated,
    casResults: Object.freeze(casResults),
    triage: Object.freeze(triage),
  };
}
