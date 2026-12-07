/**
 * Core Observatory routes: health, capabilities, snapshot, artifacts, reconciliation, SSE stream.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { loadWorkspacePolicy } from "../core/policy.js";
import { loadPlanBundle, discoverPlans } from "../core/loader.js";
import { reconcilePlan } from "../reconciliation/index.js";
import {
  applyHumanEditsToBrain,
  buildPlanSyncPayload,
  computePlanSyncDiff,
  fetchOrmPlanSyncSnapshot,
  postPlanSync,
} from "../adapters/orm-http.adapter.js";
import { sha256Hex } from "../core/redaction.js";
import { defaultTaskosConfigPath, loadTaskosConfig } from "../sync/config.js";
import { existsSync, readFileSync } from "node:fs";
import { collectObservatorySnapshot } from "./discovery.js";
import type { FederatedScope, FederatedSnapshotFilter } from "./discovery-snapshot.js";
import { readJsonBody, sendJson, type MutableServerState, type RouteContext } from "./observatory-http.js";
import { APP_VERSION } from "../core/version.js";

export const CAPABILITY_ENDPOINTS: readonly string[] = [
  "/healthz",
  "/api/snapshot",
  "/api/artifacts",
  "/api/stream",
  "/api/heartbeat",
  "/api/leases/reap",
  "/api/leases/handoff",
  "/api/agents/sync",
  "/api/policy",
  "/api/automation/status",
  "/api/automation/run",
  "/api/registry",
  "/api/reconciliation",
  "/api/orm/sync",
  "/api/ai/status",
  "/api/ai/analyze",
  "/api/proofs",
  "/api/graph",
  "/api/impact",
  "/api/memory/pitfalls",
  "/api/swarm/*",
  "/api/registry/scan",
  "/api/registry/select",
  "/api/plans/init",
  "/api/plans/:id/reindex",
  "/api/whatsapp/config",
  "/api/whatsapp/test-send",
];

export const CAPABILITIES: readonly string[] = [
  "workgraph-dag",
  "universal-swarm",
  "workspace-registry-scan",
  "workspace-registry-select",
  "workspace-policy",
  "guarded-watchdog",
  "plan-reindex",
  "auto-discovery-radar",
  "sse-stream",
  "agent-heartbeat",
  "workspace-registry",
  "reconciliation-reader",
  "local-ai-gateway",
  "mcp-stdio",
  "proof-chain",
  "graph-export",
  "blast-radius",
  "memory-pitfalls",
  "whatsapp-notifications",
];

export function handleHealth(res: ServerResponse, state: MutableServerState): void {
  sendJson(res, 200, {
    ok: true,
    service: "plan-taskos-observatory",
    version: APP_VERSION,
    repoRoot: state.repoRoot,
  });
}

export function handlePolicy(res: ServerResponse, state: MutableServerState): void {
  const resolution = loadWorkspacePolicy(state.repoRoot);
  sendJson(res, 200, { ok: true, repoRoot: state.repoRoot, ...resolution });
}

export function handleAutomationStatus(res: ServerResponse, ctx: RouteContext): void {
  const status = ctx.getWatchdogStatus
    ? ctx.getWatchdogStatus()
    : {
        enabled: false,
        running: false,
        totalTicks: 0,
        totalLeasesReaped: 0,
        totalSleepRuns: 0,
        lastRunAt: null,
        lastError: null,
        policy: loadWorkspacePolicy(ctx.state.repoRoot).policy,
      };
  sendJson(res, 200, { ok: true, watchdog: status });
}

export async function handleAutomationRun(res: ServerResponse, ctx: RouteContext): Promise<void> {
  if (!ctx.runWatchdogNow) {
    sendJson(res, 503, { ok: false, error: "WATCHDOG_UNAVAILABLE" });
    return;
  }
  const tick = await ctx.runWatchdogNow();
  sendJson(res, 200, { ok: tick.ok, tick, watchdog: ctx.getWatchdogStatus?.() ?? null });
}

export function handleCapabilities(res: ServerResponse): void {
  sendJson(res, 200, {
    service: "mw-taskos",
    protocol: "1.1",
    endpoints: CAPABILITY_ENDPOINTS,
    capabilities: CAPABILITIES,
  });
}

export async function handleSnapshot(res: ServerResponse, state: MutableServerState): Promise<void> {
  sendJson(res, 200, await collectObservatorySnapshot(state.store, state.repoRoot));
}

export async function handleArtifacts(
  url: URL,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const snapshot = await collectObservatorySnapshot(state.store, state.repoRoot);
  const planId = url.searchParams.get("plan_id");
  const taskCode = url.searchParams.get("task_code");
  const artifacts = snapshot.artifacts.filter((artifact) =>
    (!planId || artifact.planId === planId) && (!taskCode || artifact.taskCode === taskCode)
  );
  sendJson(res, 200, { repoRoot: state.repoRoot, artifacts });
}

export async function handleReconciliation(
  url: URL,
  res: ServerResponse,
  state: MutableServerState
): Promise<void> {
  const planId = url.searchParams.get("plan_id");
  if (!planId) {
    sendJson(res, 400, { ok: false, error: "plan_id is required" });
    return;
  }
  const targetParam = url.searchParams.get("targets");
  const targets = targetParam
    ? targetParam.split(",").map((value) => value.trim()).filter(Boolean)
    : undefined;

  // ?resolve=dry-run|apply runs the ResolutionEngine over the reconcile report.
  // `apply` writes repairs; the server layer treats this route as mutating in
  // that case and requires the X-TaskOS-Token header (ADR-005).
  const resolveMode = url.searchParams.get("resolve");
  if (resolveMode === "dry-run" || resolveMode === "apply") {
    const { loadResolutionPolicy, parseResolutionPolicy, resolveFindings } = await import(
      "../reconciliation/resolver.js"
    );
    let policy = await loadResolutionPolicy(state.repoRoot, planId);
    const policyFile = url.searchParams.get("policy");
    if (policyFile) {
      const { readFile } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      policy = parseResolutionPolicy(
        JSON.parse(await readFile(resolve(state.repoRoot, policyFile), "utf8"))
      );
    }
    const report = await reconcilePlan(state.repoRoot, planId, { targets });
    const resolution = await resolveFindings(planId, report.findings, policy, {
      dryRun: resolveMode !== "apply",
    });
    sendJson(res, 200, resolution);
    return;
  }

  sendJson(res, 200, await reconcilePlan(state.repoRoot, planId, { targets }));
}

const VALID_STREAM_SCOPES = new Set<FederatedScope>(["global", "workspace", "github-account"]);

function parseStreamFilter(req: IncomingMessage): {
  readonly isFederated: boolean;
  readonly filter?: FederatedSnapshotFilter;
} {
  const url = new URL(req.url ?? "/api/stream", "http://127.0.0.1");
  const federatedFlag = url.searchParams.get("federated");
  const rawScope = url.searchParams.get("scope")?.trim();
  const workspace = url.searchParams.get("workspace")?.trim() || undefined;
  const githubAccount =
    (
      url.searchParams.get("githubAccount") ??
      url.searchParams.get("github_account") ??
      url.searchParams.get("account")
    )?.trim() || undefined;

  const isFederated =
    federatedFlag === "1" ||
    federatedFlag === "true" ||
    Boolean(rawScope) ||
    Boolean(workspace) ||
    Boolean(githubAccount);

  if (!isFederated) return { isFederated: false };
  const validScope = rawScope && VALID_STREAM_SCOPES.has(rawScope as FederatedScope)
    ? (rawScope as FederatedScope)
    : undefined;
  return {
    isFederated: true,
    filter: {
      ...(validScope ? { scope: validScope } : {}),
      ...(workspace ? { workspace } : {}),
      ...(githubAccount ? { githubAccount } : {}),
    },
  };
}

export async function handleStream(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  sseClients: Set<ServerResponse>,
  options?: {
    readonly sseFilters?: Map<ServerResponse, FederatedSnapshotFilter | undefined>;
    readonly collectFederated?: (filter?: FederatedSnapshotFilter) => Promise<unknown>;
  }
): Promise<void> {
  const streamMeta = parseStreamFilter(req);
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const cleanup = () => {
    sseClients.delete(res);
    options?.sseFilters?.delete(res);
  };
  sseClients.add(res);
  if (streamMeta.isFederated && options?.sseFilters) {
    options.sseFilters.set(res, streamMeta.filter ?? {});
  }
  req.on("close", cleanup);
  res.on("close", cleanup);
  res.on("error", cleanup);
  const snap =
    streamMeta.isFederated && options?.collectFederated
      ? await options.collectFederated(streamMeta.filter)
      : await collectObservatorySnapshot(state.store, state.repoRoot);
  if (res.writableEnded || res.destroyed) {
    cleanup();
    return;
  }
  try {
    res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`);
  } catch {
    cleanup();
  }
}

function resolveOrmEndpoint(
  configPath: string,
  body: Record<string, unknown>
): { apiUrl: string; headers: Record<string, string> } {
  const cfg = loadTaskosConfig({ configPath });
  let rawOrmUrl = "";
  let rawOrmToken = "";
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
        orm?: { url?: string; baseUrl?: string; token?: string; tokenEnv?: string };
      };
      rawOrmUrl = parsed.orm?.baseUrl?.trim() || parsed.orm?.url?.trim() || "";
      const tokenEnv = parsed.orm?.tokenEnv?.trim();
      rawOrmToken = (tokenEnv ? process.env[tokenEnv]?.trim() : "") || parsed.orm?.token?.trim() || "";
    } catch {
      // Ignore malformed config fallback.
    }
  }
  const rawApiUrl =
    (typeof body.apiUrl === "string" ? body.apiUrl.trim() : "") ||
    process.env.MW_API_URL?.trim() ||
    rawOrmUrl ||
    cfg.cloud?.url?.trim() ||
    "";
  const normalized = rawApiUrl.replace(/\/+$/, "");
  const apiUrl = normalized ? (normalized.endsWith("/api") ? normalized : `${normalized}/api`) : "";
  const apiToken =
    (typeof body.token === "string" ? body.token.trim() : "") ||
    process.env.MW_API_TOKEN?.trim() ||
    rawOrmToken ||
    cfg.cloud?.syncToken?.trim() ||
    "";
  return {
    apiUrl,
    headers: apiToken ? { authorization: `Bearer ${apiToken}` } : {},
  };
}

export async function handleOrmSync(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext
): Promise<void> {
  const body = await readJsonBody(req);
  const mode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "check";
  if (mode !== "check" && mode !== "apply" && mode !== "pull") {
    sendJson(res, 400, { ok: false, error: "INVALID_ORM_SYNC_MODE" });
    return;
  }

  let planId = typeof body.planId === "string" ? body.planId.trim() : "";
  if (!planId) {
    const discovered = await discoverPlans(ctx.state.repoRoot);
    planId = discovered[0]?.manifest.plan_id ?? "";
  }
  if (!planId) {
    sendJson(res, 400, { ok: false, error: "PLAN_ID_REQUIRED" });
    return;
  }

  const bundle = await loadPlanBundle(ctx.state.repoRoot, planId);
  if (!bundle) {
    sendJson(res, 404, { ok: false, error: `plan not found: ${planId}` });
    return;
  }

  const configPath = ctx.configPath ?? defaultTaskosConfigPath();
  const { apiUrl, headers } = resolveOrmEndpoint(configPath, body);
  const payload = buildPlanSyncPayload(bundle);

  if (mode === "pull") {
    if (!apiUrl) {
      sendJson(res, 400, { ok: false, error: "ORM_API_URL_NOT_CONFIGURED", planId, mode });
      return;
    }
    const observed = await fetchOrmPlanSyncSnapshot(bundle.manifest.plan_id, {
      baseUrl: apiUrl,
      headers,
    });
    if (!observed) {
      sendJson(res, 404, { ok: false, error: `ORM plan snapshot not found for '${planId}'`, planId, mode });
      return;
    }
    const pullResult = await applyHumanEditsToBrain(ctx.state.store, ctx.state.repoRoot, planId, observed);
    await ctx.broadcast();
    sendJson(res, 200, { ok: true, mode, planId, result: pullResult });
    return;
  }

  if (mode === "apply") {
    if (!apiUrl) {
      sendJson(res, 400, { ok: false, error: "ORM_API_URL_NOT_CONFIGURED", planId, mode });
      return;
    }
    const postRes = await postPlanSync(payload, { baseUrl: apiUrl, headers });
    let parsedBody: unknown = postRes.body;
    try {
      parsedBody = JSON.parse(postRes.body) as unknown;
    } catch {
      // Keep raw response string.
    }
    await ctx.broadcast();
    sendJson(res, postRes.ok ? 200 : 502, {
      ok: postRes.ok,
      mode,
      planId,
      status: postRes.status,
      response: parsedBody,
    });
    return;
  }

  if (apiUrl) {
    const observed = await fetchOrmPlanSyncSnapshot(bundle.manifest.plan_id, {
      baseUrl: apiUrl,
      headers,
    });
    const diff = computePlanSyncDiff(payload, observed);
    sendJson(res, 200, { ok: true, mode, planId, remoteConfigured: true, diff });
    return;
  }

  const contentHash = sha256Hex(JSON.stringify(payload));
  sendJson(res, 200, {
    ok: true,
    mode,
    planId,
    remoteConfigured: false,
    diff: {
      clean: true,
      changes: [],
      content_hash: contentHash,
      taskCount: payload.tasks.length,
      milestoneCount: payload.milestones.length,
    },
  });
}
