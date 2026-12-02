import { authorizeTier, resolveTenantId, type AccessTier } from "./auth.js";
import { applySyncPush, listPrivateTasks, listPublicTasks, listWorkspaces, pullSyncDelta } from "./store.js";
import type { SyncPushRequest, TaskVisibility, WorkerEnv, WorkerExecutionContext } from "./types.js";

function jsonResponse(
  payload: unknown,
  status = 200,
  options: { cors?: boolean; privateNoStore?: boolean } = {}
): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  };
  if (options.cors) {
    headers["access-control-allow-origin"] = "*";
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
    headers["access-control-allow-headers"] = "Authorization, Content-Type";
  }
  if (options.privateNoStore) {
    headers["cache-control"] = "no-store";
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function parseLimit(url: URL): number | undefined {
  const raw = url.searchParams.get("limit");
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseBoolParam(url: URL, key: string): boolean {
  const raw = url.searchParams.get(key);
  return raw === "1" || raw === "true";
}

function validatePushPayload(raw: unknown): { ok: true; value: SyncPushRequest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "request body must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.mutationId !== "string" || obj.mutationId.trim().length === 0) {
    return { ok: false, error: "mutationId must be a non-empty string" };
  }
  if (obj.tasks !== undefined) {
    if (!Array.isArray(obj.tasks)) {
      return { ok: false, error: "tasks must be an array" };
    }
    for (const item of obj.tasks) {
      if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>).urn !== "string") {
        return { ok: false, error: "each task mutation must include string urn" };
      }
      if (!((item as Record<string, unknown>).urn as string).trim()) {
        return { ok: false, error: "task urn must not be empty" };
      }
    }
  }
  if (obj.workspaces !== undefined) {
    if (!Array.isArray(obj.workspaces)) {
      return { ok: false, error: "workspaces must be an array" };
    }
    for (const item of obj.workspaces) {
      if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>).fingerprint !== "string") {
        return { ok: false, error: "each workspace mutation must include string fingerprint" };
      }
      if (!((item as Record<string, unknown>).fingerprint as string).trim()) {
        return { ok: false, error: "workspace fingerprint must not be empty" };
      }
    }
  }
  if (obj.deletions !== undefined) {
    if (!Array.isArray(obj.deletions)) {
      return { ok: false, error: "deletions must be an array" };
    }
    for (const item of obj.deletions) {
      if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>).urn !== "string") {
        return { ok: false, error: "each deletion must include string urn" };
      }
    }
  }
  return { ok: true, value: raw as SyncPushRequest };
}

function enforceTier(
  request: Request,
  env: WorkerEnv,
  tier: AccessTier
): Response | null {
  const auth = authorizeTier(request, env, tier);
  if (!auth.ok) {
    return jsonResponse(
      { ok: false, error: auth.error },
      auth.status,
      { privateNoStore: true }
    );
  }
  return null;
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  _ctx?: WorkerExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const tenantId = resolveTenantId(env);

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "Authorization, Content-Type",
      },
    });
  }

  // -------------------------------------------------------------------------
  // Tier 1: Public Read-Only
  // -------------------------------------------------------------------------

  if (path === "/health") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
    return jsonResponse(
      {
        ok: true,
        service: "bukugambarlangit-worker",
        tenantId,
        dbBound: Boolean(env.DB),
        timestamp: new Date().toISOString(),
      },
      200,
      { cors: true }
    );
  }

  if (path === "/public/snapshot") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
    const tasks = await listPublicTasks(env.DB, tenantId, {
      limit: parseLimit(url),
    });
    return jsonResponse(
      {
        ok: true,
        tier: "public",
        tenantId,
        generatedAt: new Date().toISOString(),
        count: tasks.length,
        tasks,
      },
      200,
      { cors: true }
    );
  }

  if (path === "/public/tasks") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
    const tasks = await listPublicTasks(env.DB, tenantId, {
      source: url.searchParams.get("source") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
      limit: parseLimit(url),
    });
    return jsonResponse(
      {
        ok: true,
        tier: "public",
        tenantId,
        count: tasks.length,
        tasks,
      },
      200,
      { cors: true }
    );
  }

  // -------------------------------------------------------------------------
  // Tier 2: Private Read-Only (READ_TOKEN or SYNC_TOKEN)
  // -------------------------------------------------------------------------

  if (path === "/v1/snapshot") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, { privateNoStore: true });
    const denied = enforceTier(request, env, "read");
    if (denied) return denied;

    const includeDeleted = parseBoolParam(url, "includeDeleted");
    const limit = parseLimit(url);
    const [tasks, workspaces] = await Promise.all([
      listPrivateTasks(env.DB, tenantId, { includeDeleted, limit }),
      listWorkspaces(env.DB, tenantId, { limit }),
    ]);

    return jsonResponse(
      {
        ok: true,
        tier: "private",
        tenantId,
        generatedAt: new Date().toISOString(),
        counts: {
          tasks: tasks.length,
          workspaces: workspaces.length,
        },
        tasks,
        workspaces,
      },
      200,
      { privateNoStore: true }
    );
  }

  if (path === "/v1/tasks") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, { privateNoStore: true });
    const denied = enforceTier(request, env, "read");
    if (denied) return denied;

    const visParam = url.searchParams.get("visibility");
    const visibility: TaskVisibility | undefined =
      visParam === "public" || visParam === "private" ? visParam : undefined;

    const tasks = await listPrivateTasks(env.DB, tenantId, {
      visibility,
      source: url.searchParams.get("source") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
      includeDeleted: parseBoolParam(url, "includeDeleted"),
      limit: parseLimit(url),
    });

    return jsonResponse(
      {
        ok: true,
        tier: "private",
        tenantId,
        count: tasks.length,
        tasks,
      },
      200,
      { privateNoStore: true }
    );
  }

  if (path === "/v1/workspaces") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, { privateNoStore: true });
    const denied = enforceTier(request, env, "read");
    if (denied) return denied;

    const workspaces = await listWorkspaces(env.DB, tenantId, {
      since: url.searchParams.get("since") ?? undefined,
      limit: parseLimit(url),
    });

    return jsonResponse(
      {
        ok: true,
        tier: "private",
        tenantId,
        count: workspaces.length,
        workspaces,
      },
      200,
      { privateNoStore: true }
    );
  }

  // -------------------------------------------------------------------------
  // Tier 3: Sync Read/Write (SYNC_TOKEN only)
  // -------------------------------------------------------------------------

  if (path === "/v1/sync/push") {
    if (method !== "POST") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, { privateNoStore: true });
    const denied = enforceTier(request, env, "sync");
    if (denied) return denied;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "invalid_json_body" }, 400, { privateNoStore: true });
    }

    const validated = validatePushPayload(rawBody);
    if (!validated.ok) {
      return jsonResponse({ ok: false, error: validated.error }, 400, { privateNoStore: true });
    }

    const result = await applySyncPush(env.DB, tenantId, validated.value);
    return jsonResponse(result, 200, { privateNoStore: true });
  }

  if (path === "/v1/sync/pull") {
    if (method !== "GET") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, { privateNoStore: true });
    const denied = enforceTier(request, env, "sync");
    if (denied) return denied;

    const since = url.searchParams.get("since") ?? url.searchParams.get("cursor");
    const result = await pullSyncDelta(env.DB, tenantId, {
      since,
      limit: parseLimit(url),
    });
    return jsonResponse(result, 200, { privateNoStore: true });
  }

  return jsonResponse({ ok: false, error: "not_found" }, 404, { privateNoStore: true });
}

export default {
  fetch: handleRequest,
};
