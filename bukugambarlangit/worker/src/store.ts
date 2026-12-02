import type {
  AppliedMutationRow,
  D1DatabaseLike,
  SyncPullResult,
  SyncPushRequest,
  SyncPushResult,
  SyncTaskMutation,
  TaskRow,
  TaskVisibility,
  WorkerTaskView,
  WorkerWorkspaceView,
  WorkspaceRow,
} from "./types.js";

function parseJsonPayload(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { raw };
  }
}

function serializePayload(payload: unknown, payloadJson: string | undefined): string {
  if (typeof payloadJson === "string") {
    return payloadJson;
  }
  return JSON.stringify(payload ?? {});
}

function toTaskView(row: TaskRow, includeTenant = false): WorkerTaskView {
  const base: WorkerTaskView = {
    urn: row.urn,
    source: row.source,
    visibility: row.visibility,
    payload: parseJsonPayload(row.payload_json),
    version: Number(row.version),
    updatedAt: row.updated_at,
    deleted: Number(row.deleted) !== 0,
  };
  return includeTenant ? { ...base, tenantId: row.tenant_id } : base;
}

function toWorkspaceView(row: WorkspaceRow): WorkerWorkspaceView {
  return {
    fingerprint: row.fingerprint,
    payload: parseJsonPayload(row.payload_json),
    updatedAt: row.updated_at,
  };
}

function clampLimit(rawLimit: number | undefined, fallback = 100, max = 500): number {
  if (rawLimit === undefined || !Number.isFinite(rawLimit) || rawLimit <= 0) {
    return fallback;
  }
  return Math.min(Math.floor(rawLimit), max);
}

/**
 * Tier 1 query: strictly enforces visibility = 'public' AND deleted = 0.
 */
export async function listPublicTasks(
  db: D1DatabaseLike,
  tenantId: string,
  options: { source?: string; since?: string; limit?: number } = {}
): Promise<WorkerTaskView[]> {
  const clauses = ["tenant_id = ?", "visibility = 'public'", "deleted = 0"];
  const params: unknown[] = [tenantId];

  if (options.source) {
    clauses.push("source = ?");
    params.push(options.source);
  }
  if (options.since) {
    clauses.push("updated_at > ?");
    params.push(options.since);
  }

  const limit = clampLimit(options.limit);
  params.push(limit);

  const sql =
    "SELECT tenant_id, urn, source, visibility, payload_json, version, updated_at, deleted " +
    `FROM tasks WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, urn ASC LIMIT ?;`;

  const res = await db.prepare(sql).bind(...params).all<TaskRow>();
  return (res.results ?? [])
    .filter((row) => row.visibility === "public" && Number(row.deleted) === 0)
    .map((row) => toTaskView(row));
}

export async function listPrivateTasks(
  db: D1DatabaseLike,
  tenantId: string,
  options: {
    visibility?: TaskVisibility;
    source?: string;
    since?: string;
    includeDeleted?: boolean;
    limit?: number;
  } = {}
): Promise<WorkerTaskView[]> {
  const clauses = ["tenant_id = ?"];
  const params: unknown[] = [tenantId];

  if (!options.includeDeleted) {
    clauses.push("deleted = 0");
  }
  if (options.visibility) {
    clauses.push("visibility = ?");
    params.push(options.visibility);
  }
  if (options.source) {
    clauses.push("source = ?");
    params.push(options.source);
  }
  if (options.since) {
    clauses.push("updated_at > ?");
    params.push(options.since);
  }

  const limit = clampLimit(options.limit);
  params.push(limit);

  const sql =
    "SELECT tenant_id, urn, source, visibility, payload_json, version, updated_at, deleted " +
    `FROM tasks WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, urn ASC LIMIT ?;`;

  const res = await db.prepare(sql).bind(...params).all<TaskRow>();
  return (res.results ?? []).map((row) => toTaskView(row, true));
}

export async function listWorkspaces(
  db: D1DatabaseLike,
  tenantId: string,
  options: { since?: string; limit?: number } = {}
): Promise<WorkerWorkspaceView[]> {
  const clauses = ["tenant_id = ?"];
  const params: unknown[] = [tenantId];

  if (options.since) {
    clauses.push("updated_at > ?");
    params.push(options.since);
  }

  const limit = clampLimit(options.limit);
  params.push(limit);

  const sql =
    "SELECT tenant_id, fingerprint, payload_json, updated_at " +
    `FROM workspaces WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, fingerprint ASC LIMIT ?;`;

  const res = await db.prepare(sql).bind(...params).all<WorkspaceRow>();
  return (res.results ?? []).map(toWorkspaceView);
}

export async function applySyncPush(
  db: D1DatabaseLike,
  tenantId: string,
  body: SyncPushRequest,
  nowIso = new Date().toISOString()
): Promise<SyncPushResult> {
  const existing = await db
    .prepare("SELECT mutation_id, tenant_id, applied_at FROM applied_mutations WHERE mutation_id = ? AND tenant_id = ?;")
    .bind(body.mutationId, tenantId)
    .first<AppliedMutationRow>();

  if (existing) {
    return {
      ok: true,
      duplicate: true,
      mutationId: body.mutationId,
      tenantId,
      appliedAt: existing.applied_at,
      appliedTasks: 0,
      appliedWorkspaces: 0,
    };
  }

  const actor = body.actor?.trim() || "sync-client";
  const taskMutations: readonly SyncTaskMutation[] = [
    ...(body.tasks ?? []),
    ...(body.deletions ?? []).map((del): SyncTaskMutation => ({
      urn: del.urn,
      source: del.source ?? "taskos",
      visibility: "private",
      payload: { deleted: true },
      version: del.version,
      updatedAt: del.updatedAt,
      deleted: true,
    })),
  ];
  const workspaceMutations = body.workspaces ?? [];

  await db
    .prepare("INSERT INTO applied_mutations (mutation_id, tenant_id, applied_at) VALUES (?, ?, ?);")
    .bind(body.mutationId, tenantId, nowIso)
    .run();

  let appliedTasks = 0;
  for (const task of taskMutations) {
    const updatedAt = task.updatedAt?.trim() || nowIso;
    const visibility: TaskVisibility = task.visibility === "public" ? "public" : "private";
    const source = task.source?.trim() || "taskos";
    const deletedInt = task.deleted ? 1 : 0;
    const version = Number.isFinite(task.version) && (task.version ?? 0) > 0 ? Math.floor(task.version!) : 1;
    const payloadJson = serializePayload(task.payload, task.payloadJson);

    await db
      .prepare(
        "INSERT INTO tasks (tenant_id, urn, source, visibility, payload_json, version, updated_at, deleted) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(tenant_id, urn) DO UPDATE SET " +
          "source = excluded.source, " +
          "visibility = excluded.visibility, " +
          "payload_json = excluded.payload_json, " +
          "version = CASE WHEN excluded.version > tasks.version THEN excluded.version ELSE tasks.version + 1 END, " +
          "updated_at = excluded.updated_at, " +
          "deleted = excluded.deleted;"
      )
      .bind(tenantId, task.urn, source, visibility, payloadJson, version, updatedAt, deletedInt)
      .run();

    await db
      .prepare("INSERT INTO sync_audit (tenant_id, actor, op, urn, occurred_at) VALUES (?, ?, ?, ?, ?);")
      .bind(tenantId, actor, deletedInt ? "task.delete" : "task.upsert", task.urn, nowIso)
      .run();

    appliedTasks++;
  }

  let appliedWorkspaces = 0;
  for (const ws of workspaceMutations) {
    const updatedAt = ws.updatedAt?.trim() || nowIso;
    const payloadJson = serializePayload(ws.payload, ws.payloadJson);

    await db
      .prepare(
        "INSERT INTO workspaces (tenant_id, fingerprint, payload_json, updated_at) " +
          "VALUES (?, ?, ?, ?) " +
          "ON CONFLICT(tenant_id, fingerprint) DO UPDATE SET " +
          "payload_json = excluded.payload_json, " +
          "updated_at = excluded.updated_at;"
      )
      .bind(tenantId, ws.fingerprint, payloadJson, updatedAt)
      .run();

    await db
      .prepare("INSERT INTO sync_audit (tenant_id, actor, op, urn, occurred_at) VALUES (?, ?, ?, ?, ?);")
      .bind(tenantId, actor, "workspace.upsert", ws.fingerprint, nowIso)
      .run();

    appliedWorkspaces++;
  }

  if (appliedTasks === 0 && appliedWorkspaces === 0) {
    await db
      .prepare("INSERT INTO sync_audit (tenant_id, actor, op, urn, occurred_at) VALUES (?, ?, ?, ?, ?);")
      .bind(tenantId, actor, "sync.push", null, nowIso)
      .run();
  }

  return {
    ok: true,
    duplicate: false,
    mutationId: body.mutationId,
    tenantId,
    appliedAt: nowIso,
    appliedTasks,
    appliedWorkspaces,
  };
}

export async function pullSyncDelta(
  db: D1DatabaseLike,
  tenantId: string,
  options: { since?: string | null; limit?: number; nowIso?: string } = {}
): Promise<SyncPullResult> {
  const since = options.since?.trim() || null;
  const limit = clampLimit(options.limit);
  const fetchLimit = limit + 1;
  const serverTime = options.nowIso ?? new Date().toISOString();

  const taskSql = since
    ? "SELECT tenant_id, urn, source, visibility, payload_json, version, updated_at, deleted FROM tasks WHERE tenant_id = ? AND updated_at > ? ORDER BY updated_at ASC, urn ASC LIMIT ?;"
    : "SELECT tenant_id, urn, source, visibility, payload_json, version, updated_at, deleted FROM tasks WHERE tenant_id = ? ORDER BY updated_at ASC, urn ASC LIMIT ?;";
  const taskParams = since ? [tenantId, since, fetchLimit] : [tenantId, fetchLimit];
  const taskRes = await db.prepare(taskSql).bind(...taskParams).all<TaskRow>();
  const rawTasks = taskRes.results ?? [];

  const wsSql = since
    ? "SELECT tenant_id, fingerprint, payload_json, updated_at FROM workspaces WHERE tenant_id = ? AND updated_at > ? ORDER BY updated_at ASC, fingerprint ASC LIMIT ?;"
    : "SELECT tenant_id, fingerprint, payload_json, updated_at FROM workspaces WHERE tenant_id = ? ORDER BY updated_at ASC, fingerprint ASC LIMIT ?;";
  const wsParams = since ? [tenantId, since, fetchLimit] : [tenantId, fetchLimit];
  const wsRes = await db.prepare(wsSql).bind(...wsParams).all<WorkspaceRow>();
  const rawWorkspaces = wsRes.results ?? [];

  const hasMore = rawTasks.length > limit || rawWorkspaces.length > limit;
  const tasks = rawTasks.slice(0, limit).map((row) => toTaskView(row, true));
  const workspaces = rawWorkspaces.slice(0, limit).map(toWorkspaceView);

  let nextCursor: string | null = since;
  for (const t of tasks) {
    if (!nextCursor || t.updatedAt > nextCursor) nextCursor = t.updatedAt;
  }
  for (const w of workspaces) {
    if (!nextCursor || w.updatedAt > nextCursor) nextCursor = w.updatedAt;
  }

  return {
    ok: true,
    tenantId,
    cursor: since,
    nextCursor,
    serverTime,
    hasMore,
    tasks,
    workspaces,
  };
}
