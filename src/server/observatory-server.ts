/**
 * Local Zero-CDN Realtime Observatory HTTP + SSE Server (`plan-taskos serve`).
 * Exposes `/api/snapshot`, `/api/snapshot/federated`, `/api/stream` (SSE), `/api/heartbeat`,
 * `/api/leases/reap`, `/api/registry*`, `/api/ai/*`, `/.well-known/mw-capabilities`,
 * `/healthz`, and the UI.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import { collectObservatorySnapshot } from "./discovery.js";
import {
  collectFederatedSnapshot,
  type FederatedScope,
  type FederatedSnapshotFilter,
} from "./discovery-snapshot.js";
import { handleMcpRequest } from "../mcp/http-server.js";
import { buildDelta } from "./observatory-delta.js";
import { createObservatoryEventBus } from "./observatory-events.js";
import type { ObservatorySnapshot } from "./discovery-types.js";
import {
  HttpRequestError,
  isLoopbackHostHeader,
  isSameOriginRequest,
  readJsonBody,
  sendJson,
  serveStaticUi,
  type MutableServerState,
  type RouteContext,
  type RouteHandler,
} from "./observatory-http.js";
import {
  handleArtifacts,
  handleAutomationRun,
  handleAutomationStatus,
  handleCapabilities,
  handleHealth,
  handlePolicy,
  handleReconciliation,
  handleSnapshot,
  handleStream,
} from "./observatory-routes-core.js";
import { createWatchdog } from "./watchdog.js";
import {
  handleGetRegistry,
  handleSelectRegistry,
  loadInitialRegistry,
} from "./observatory-routes-registry.js";
import {
  handleAgentsSync,
  handleAiAnalyze,
  handleAiStatus,
  handleHeartbeat,
  handleLeasesReap,
} from "./observatory-routes-agent.js";
import { handleDetailRoute, handlePlanInit, handlePlanReindex } from "./observatory-routes-detail.js";
import {
  handleSwarmAdd,
  handleSwarmJobCancel,
  handleSwarmJobs,
  handleSwarmKill,
  handleSwarmMonitor,
  handleSwarmPost,
  handleSwarmSnapshot,
  handleSwarmTitle,
} from "./observatory-routes-swarm.js";
import {
  handleMeshAnnounce,
  handleMeshPost,
  handleMeshPushRegister,
  handleMeshPushTargets,
  handleMeshPushUnregister,
  handleMeshSnapshot,
} from "./observatory-routes-mesh.js";
import {
  defaultConfigPath,
  readWorkspaceConfig,
  saveRegistry,
  scanOsWorkspaces,
  writeWorkspaceConfig,
  type ScanWorkspacesOptions,
  type WorkspaceDiscoveryConfig,
  type WorkspaceRegistry,
} from "./workspace-registry.js";
import {
  DEFAULT_SYNC_SCHEDULER_INTERVAL_MS,
  TaskosSyncScheduler,
  loadTaskosConfig,
  readCachedGitHubIssues,
  type CachedGitHubIssues,
  type TaskosSyncSchedulerOptions,
  type TaskosSyncSchedulerStatus,
} from "../sync/index.js";

export interface ObservatoryServerOptions {
  readonly repoRoot: string;
  readonly store: BrainStorageDriver;
  readonly port?: number;
  readonly host?: string;
  readonly uiDistDir?: string;
  readonly registryPath?: string;
  readonly configPath?: string;
  readonly registry?: WorkspaceRegistry;
  readonly pidFilePath?: string;
  readonly enableCloudScheduler?: boolean;
  readonly cloudSchedulerIntervalMs?: number;
  readonly cloudSchedulerOptions?: Partial<TaskosSyncSchedulerOptions>;
  readonly mcpAllowWrite?: boolean;
}

export interface ObservatoryServerHandle {
  readonly port: number;
  readonly url: string;
  readonly broadcast: () => Promise<void>;
  readonly close: () => Promise<void>;
}

const VALID_FEDERATED_SCOPES = new Set<FederatedScope>(["global", "workspace", "github-account"]);

function parseFederatedFilterFromUrl(url: URL): {
  readonly isFederated: boolean;
  readonly filter?: FederatedSnapshotFilter;
  readonly error?: string;
} {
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
    url.pathname === "/api/snapshot/federated" ||
    federatedFlag === "1" ||
    federatedFlag === "true" ||
    Boolean(rawScope) ||
    Boolean(workspace) ||
    Boolean(githubAccount);

  if (!isFederated) return { isFederated: false };

  if (rawScope && !VALID_FEDERATED_SCOPES.has(rawScope as FederatedScope)) {
    return { isFederated: true, error: "INVALID_SCOPE" };
  }

  return {
    isFederated: true,
    filter: {
      ...(rawScope ? { scope: rawScope as FederatedScope } : {}),
      ...(workspace ? { workspace } : {}),
      ...(githubAccount ? { githubAccount } : {}),
    },
  };
}

function mergeCachedGithubIssues<T extends Awaited<ReturnType<typeof collectFederatedSnapshot>>>(
  snap: T,
  cached: CachedGitHubIssues,
  filter?: FederatedSnapshotFilter
): T {
  const scope = filter?.scope ?? "global";
  const acctFilter = filter?.githubAccount?.trim().toLowerCase();
  const wsFilter = filter?.workspace?.trim().toLowerCase();

  const matchingIssues = cached.issues.filter((issue) => {
    if (scope === "github-account" && acctFilter) {
      return issue.accounts.some((a) => a.toLowerCase() === acctFilter);
    }
    if (scope === "workspace" && wsFilter) {
      const slug = `${issue.owner}/${issue.repo}`.toLowerCase();
      return (
        slug === wsFilter ||
        issue.repo.toLowerCase() === wsFilter ||
        wsFilter.endsWith(`/${issue.repo.toLowerCase()}`) ||
        wsFilter.endsWith(`\\${issue.repo.toLowerCase()}`)
      );
    }
    return true;
  });

  const mergedAccounts = new Set<string>(snap.availableGithubAccounts);
  for (const a of cached.accountsPolled) {
    mergedAccounts.add(a);
  }
  for (const issue of matchingIssues) {
    for (const a of issue.accounts) mergedAccounts.add(a);
  }

  if (matchingIssues.length === 0) {
    return {
      ...snap,
      availableGithubAccounts: [...mergedAccounts].sort((a, b) => a.localeCompare(b)),
    };
  }

  const ghTasks = matchingIssues.map((issue) => {
    const repoSlug = `${issue.owner}/${issue.repo}`;
    const primaryAccount = issue.accounts[0] ?? issue.owner;
    const isClosed = issue.state === "closed";
    return {
      code: `#${issue.issueNumber}`,
      urn: issue.urn,
      planId: "github-issues",
      waveId: repoSlug,
      title: issue.title,
      status: isClosed ? "done" : "ready",
      tier: "standard",
      risk: "R1",
      attempts: 0,
      ownerFiles: issue.htmlUrl ? [issue.htmlUrl] : [],
      dependsOn: [],
      ready: !isClosed,
      kind: "task" as const,
      deliveryStage: isClosed ? ("verified_dev" as const) : ("local" as const),
      ownerGlobs: [],
      invariants: [],
      doNot: [],
      verifyCommands: [],
      acceptanceCriteria: [
        ...(issue.labels.length > 0 ? [`Labels: ${issue.labels.join(", ")}`] : []),
        ...(issue.assignees.length > 0 ? [`Assignees: ${issue.assignees.join(", ")}`] : []),
      ],
      depth: 0,
      onCriticalPath: false,
      workspacePath: `github://${repoSlug}`,
      workspaceName: repoSlug,
      githubAccount: primaryAccount,
      githubAccounts: issue.accounts,
      source: "github" as const,
      githubUrl: issue.htmlUrl,
      githubRepo: repoSlug,
      githubLabels: issue.labels,
      githubAssignees: issue.assignees,
      hasConflict: false,
      conflictKinds: [],
      duplicateCount: issue.accounts.length,
      sources: issue.accounts.map((acc) => ({
        workspacePath: `github://${repoSlug}`,
        workspaceName: repoSlug,
        githubAccount: acc,
        planId: "github-issues",
        waveId: repoSlug,
        code: `#${issue.issueNumber}`,
        title: issue.title,
        status: isClosed ? "done" : "ready",
        deliveryStage: isClosed ? "verified_dev" : "local",
        attempts: 0,
        tier: "standard",
        risk: "R1",
        ready: !isClosed,
        ownerFiles: issue.htmlUrl ? [issue.htmlUrl] : [],
        dependsOn: [],
      })),
    };
  });

  const waveBuckets = new Map<string, { total: number; done: number }>();
  for (const t of ghTasks) {
    const cur = waveBuckets.get(t.waveId) ?? { total: 0, done: 0 };
    cur.total += 1;
    if (t.status === "done") cur.done += 1;
    waveBuckets.set(t.waveId, cur);
  }

  const doneCount = ghTasks.filter((t) => t.status === "done").length;
  const openCount = ghTasks.length - doneCount;
  const ghPlan = {
    planId: "github-issues",
    title: `GitHub Issues (${matchingIssues.length})`,
    total: ghTasks.length,
    done: doneCount,
    blocked: 0,
    inProgress: 0,
    pct: ghTasks.length === 0 ? 0 : Math.round((doneCount / ghTasks.length) * 100),
    frontier: ghTasks.filter((t) => t.ready).map((t) => t.code),
    waves: [...waveBuckets.entries()].map(([repoSlug, counts]) => ({
      id: repoSlug,
      title: repoSlug,
      done: counts.done,
      total: counts.total,
    })),
    tasks: ghTasks,
    workspacePath: "github://assigned",
    workspaceName: "GitHub Issues",
    source: "github" as const,
    githubAccount: cached.accountsPolled.join(", "),
  };

  return {
    ...snap,
    availableGithubAccounts: [...mergedAccounts].sort((a, b) => a.localeCompare(b)),
    plans: [...snap.plans, ghPlan],
    tasks: [...snap.tasks, ...ghTasks],
    health: {
      ...snap.health,
      readyTasks: (snap.health?.readyTasks ?? 0) + openCount,
    },
    stats: {
      ...snap.stats,
      totalRawTasks: snap.stats.totalRawTasks + ghTasks.length,
      deduplicatedTasks: snap.stats.deduplicatedTasks + ghTasks.length,
    },
  };
}

async function handleFederatedSnapshotRoute(
  url: URL,
  res: ServerResponse,
  ctx: RouteContext,
  configPath: string
): Promise<void> {
  const parsed = parseFederatedFilterFromUrl(url);
  if (parsed.error) {
    sendJson(res, 400, { ok: false, error: parsed.error });
    return;
  }
  const snap = await collectFederatedSnapshot({
    registry: ctx.state.registry,
    registryPath: ctx.registryPath,
    activeRepoRoot: ctx.state.repoRoot,
    activeStore: ctx.state.store,
    filter: parsed.filter,
  });
  const cachedGithub = readCachedGitHubIssues(configPath);
  const enriched = mergeCachedGithubIssues(snap, cachedGithub, parsed.filter);
  sendJson(res, 200, enriched);
}

function parseStringArrayField(
  raw: unknown,
  field: string
): { readonly value?: string[]; readonly error?: string } {
  if (raw === undefined) return {};
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) {
    return { error: `INVALID_${field.toUpperCase()}` };
  }
  return { value: raw.map((item) => item.trim()).filter(Boolean) };
}

function parseIntField(
  raw: unknown,
  field: string,
  min: number
): { readonly value?: number; readonly error?: string } {
  if (raw === undefined) return {};
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min) {
    return { error: `INVALID_${field.toUpperCase()}` };
  }
  return { value: raw };
}

function parseScanConfigPatch(
  body: Record<string, unknown>
): { readonly patch?: Partial<WorkspaceDiscoveryConfig>; readonly error?: string } {
  const scanRoots = parseStringArrayField(body.scanRoots, "scan_roots");
  if (scanRoots.error) return { error: scanRoots.error };

  const excludeRoots = parseStringArrayField(body.excludeRoots, "exclude_roots");
  if (excludeRoots.error) return { error: excludeRoots.error };

  const maxDepth = parseIntField(body.maxDepth, "max_depth", 0);
  if (maxDepth.error) return { error: maxDepth.error };

  const maxDirs = parseIntField(body.maxDirs, "max_dirs", 1);
  if (maxDirs.error) return { error: maxDirs.error };

  const scanTimeoutMs = parseIntField(body.scanTimeoutMs, "scan_timeout_ms", 1);
  if (scanTimeoutMs.error) return { error: scanTimeoutMs.error };

  return {
    patch: {
      ...(scanRoots.value !== undefined ? { scanRoots: scanRoots.value } : {}),
      ...(excludeRoots.value !== undefined ? { excludeRoots: excludeRoots.value } : {}),
      ...(maxDepth.value !== undefined ? { maxDepth: maxDepth.value } : {}),
      ...(maxDirs.value !== undefined ? { maxDirs: maxDirs.value } : {}),
      ...(scanTimeoutMs.value !== undefined ? { scanTimeoutMs: scanTimeoutMs.value } : {}),
    },
  };
}

async function handleUpdateRegistryConfig(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  configPath: string
): Promise<void> {
  const body = await readJsonBody(req);
  const parsed = parseScanConfigPatch(body);
  if (parsed.error || !parsed.patch) {
    sendJson(res, 400, { ok: false, error: parsed.error ?? "INVALID_CONFIG" });
    return;
  }

  const config = writeWorkspaceConfig(parsed.patch, configPath);
  if (body.rescan === true) {
    ctx.state.registry = scanOsWorkspaces({ configPath });
    saveRegistry(ctx.state.registry, ctx.registryPath);
    await ctx.broadcast();
    sendJson(res, 200, { ok: true, configPath, config, registry: ctx.state.registry });
    return;
  }
  sendJson(res, 200, { ok: true, configPath, config });
}

async function handleConfiguredScanRegistry(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  configPath: string
): Promise<void> {
  const body = await readJsonBody(req);
  const parsed = parseScanConfigPatch(body);
  if (parsed.error || !parsed.patch) {
    sendJson(res, 400, { ok: false, error: parsed.error ?? "INVALID_CONFIG" });
    return;
  }

  const scanOptions: ScanWorkspacesOptions = {
    configPath,
    ...parsed.patch,
  };

  ctx.state.registry = scanOsWorkspaces(scanOptions);
  saveRegistry(ctx.state.registry, ctx.registryPath);
  await ctx.broadcast();
  sendJson(res, 200, { ok: true, activeWorkspace: ctx.state.repoRoot, registry: ctx.state.registry });
}

/** Exact `METHOD /path` routes; anything else falls through to detail routes, the UI, or 405. */
function buildRoutes(configPath: string, mcpAllowWrite: boolean): ReadonlyMap<string, RouteHandler> {
  const routes = new Map<string, RouteHandler>([
    ["GET /healthz", (_req, res, _url, ctx) => handleHealth(res, ctx.state)],
    ["POST /mcp", async (req, res, _url, ctx) => {
      await handleMcpRequest(req, res, {
        repoRoot: ctx.state.repoRoot,
        store: ctx.state.store,
        allowWrite: mcpAllowWrite,
      });
    }],
    ["GET /.well-known/mw-capabilities", (_req, res, _url, _ctx) => handleCapabilities(res)],
    ["GET /api/policy", (_req, res, _url, ctx) => handlePolicy(res, ctx.state)],
    ["GET /api/automation/status", (_req, res, _url, ctx) => handleAutomationStatus(res, ctx)],
    ["POST /api/automation/run", async (_req, res, _url, ctx) => handleAutomationRun(res, ctx)],
    [
      "GET /api/scheduler/status",
      (_req, res, _url, ctx) => {
        const scheduler = ctx.getSchedulerStatus?.() ?? {
          enabled: false,
          running: false,
          intervalMs: DEFAULT_SYNC_SCHEDULER_INTERVAL_MS,
          runs: 0,
          lastRunAt: null,
          lastSuccessAt: null,
          lastError: null,
          lastSyncedTasks: 0,
          lastSyncedWorkspaces: 0,
          lastPolledIssues: 0,
          nextRunAt: null,
        };
        sendJson(res, 200, { ok: true, scheduler });
      },
    ],
    [
      "POST /api/scheduler/run",
      async (_req, res, _url, ctx) => {
        if (!ctx.runSchedulerNow) {
          sendJson(res, 200, {
            ok: false,
            skipped: true,
            error: "Cloud sync scheduler is not enabled or configured",
          });
          return;
        }
        const result = await ctx.runSchedulerNow();
        sendJson(res, 200, { ok: result.ok, result });
      },
    ],
    [
      "GET /api/github/issues",
      (_req, res) => sendJson(res, 200, { ok: true, ...readCachedGitHubIssues(configPath) }),
    ],
    [
      "GET /api/snapshot",
      async (_req, res, url, ctx) => {
        const parsed = parseFederatedFilterFromUrl(url);
        if (parsed.isFederated) {
          await handleFederatedSnapshotRoute(url, res, ctx, configPath);
          return;
        }
        await handleSnapshot(res, ctx.state);
      },
    ],
    [
      "GET /api/snapshot/federated",
      async (_req, res, url, ctx) => handleFederatedSnapshotRoute(url, res, ctx, configPath),
    ],
    ["GET /api/artifacts", async (_req, res, url, ctx) => handleArtifacts(url, res, ctx.state)],
    ["GET /api/reconciliation", async (_req, res, url, ctx) => handleReconciliation(url, res, ctx.state)],
    ["GET /api/stream", async (req, res, _url, ctx) => handleStream(req, res, ctx.state, ctx.sseClients)],
    ["GET /api/registry", (_req, res, _url, ctx) => handleGetRegistry(res, ctx.state)],
    [
      "GET /api/registry/config",
      (_req, res) => sendJson(res, 200, { ok: true, configPath, config: readWorkspaceConfig(configPath) }),
    ],
    [
      "POST /api/registry/config",
      async (req, res, _url, ctx) => handleUpdateRegistryConfig(req, res, ctx, configPath),
    ],
    [
      "POST /api/registry/scan",
      async (req, res, _url, ctx) => handleConfiguredScanRegistry(req, res, ctx, configPath),
    ],
    [
      "POST /api/registry/select",
      async (req, res, _url, ctx) =>
        handleSelectRegistry(req, res, ctx.state, ctx.registryPath, async () => {
          ctx.resetDelta?.();
          await ctx.broadcast();
        }),
    ],
    ["GET /api/ai/status", async (_req, res) => handleAiStatus(res)],
    ["POST /api/ai/analyze", async (req, res, _url, ctx) => handleAiAnalyze(req, res, ctx.state)],
    ["POST /api/heartbeat", async (req, res, _url, ctx) => handleHeartbeat(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/leases/reap", async (req, res, _url, ctx) => handleLeasesReap(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/agents/sync", async (req, res, _url, ctx) => handleAgentsSync(req, res, ctx.state, ctx.broadcast)],
    ["GET /api/swarm", (_req, res, _url, ctx) => handleSwarmSnapshot(res, ctx.state)],
    ["GET /api/swarm/jobs", (_req, res, url) => handleSwarmJobs(url, res)],
    ["POST /api/swarm/jobs/cancel", async (req, res, _url, ctx) => handleSwarmJobCancel(req, res, ctx.broadcast)],
    ["POST /api/swarm/title", async (req, res, _url, ctx) => handleSwarmTitle(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/swarm/add", async (req, res, _url, ctx) => handleSwarmAdd(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/swarm/post", async (req, res, _url, ctx) => handleSwarmPost(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/swarm/monitor", async (_req, res, _url, ctx) => handleSwarmMonitor(res, ctx.state, ctx.broadcast)],
    ["POST /api/swarm/kill", async (req, res, _url, ctx) => handleSwarmKill(req, res, ctx.state, ctx.broadcast)],
    ["GET /api/mesh", async (_req, res, url) => handleMeshSnapshot(url, res)],
    ["GET /api/mesh/push-targets", async (_req, res, url) => handleMeshPushTargets(url, res)],
    ["POST /api/mesh/announce", async (req, res, _url, ctx) => handleMeshAnnounce(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/mesh/post", async (req, res, _url, ctx) => handleMeshPost(req, res, ctx.state, ctx.broadcast)],
    ["POST /api/mesh/push-register", async (req, res) => handleMeshPushRegister(req, res)],
    ["POST /api/mesh/push-unregister", async (req, res) => handleMeshPushUnregister(req, res)],
    ["POST /api/plans/init", async (req, res, _url, ctx) => handlePlanInit(req, res, ctx.state, ctx.broadcast)],
  ]);
  return routes;
}

const REINDEX_PREFIX = "/api/plans/";
const REINDEX_SUFFIX = "/reindex";

function buildState(options: ObservatoryServerOptions): MutableServerState {
  return {
    repoRoot: options.repoRoot,
    store: options.store,
    ownsStore: false,
    registry:
      options.registry ??
      loadInitialRegistry({ registryPath: options.registryPath, repoRoot: options.repoRoot }),
  };
}

function safeWriteSse(sseClients: Set<ServerResponse>, frame: string): void {
  for (const client of [...sseClients]) {
    if (client.writableEnded || client.destroyed) {
      sseClients.delete(client);
      continue;
    }
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

function buildBroadcast(
  state: MutableServerState,
  sseClients: Set<ServerResponse>
): { broadcast: () => Promise<void>; resetDelta: () => void } {
  let lastSnapshot: ObservatorySnapshot | null = null;
  let tick = 0;
  let inFlight = false;
  const SNAPSHOT_EVERY_TICKS = 15;

  const broadcast = async (): Promise<void> => {
    if (sseClients.size === 0 || inFlight) return;
    inFlight = true;
    try {
      const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
      tick += 1;

      const delta = buildDelta(lastSnapshot, snap);
      if (delta) {
        safeWriteSse(sseClients, `event: task.update\ndata: ${JSON.stringify(delta)}\n\n`);
      }

      if (lastSnapshot === null || tick % SNAPSHOT_EVERY_TICKS === 0) {
        safeWriteSse(sseClients, `event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`);
      }

      lastSnapshot = snap;
    } finally {
      inFlight = false;
    }
  };

  return {
    broadcast,
    resetDelta: () => {
      lastSnapshot = null;
      tick = 0;
    },
  };
}

const SAFE_PLAN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

async function handleReindexRequest(
  method: string,
  path: string,
  res: ServerResponse,
  ctx: RouteContext
): Promise<boolean> {
  if (method !== "POST" || !path.startsWith(REINDEX_PREFIX) || !path.endsWith(REINDEX_SUFFIX)) {
    return false;
  }
  const rawPlanId = path.slice(REINDEX_PREFIX.length, -REINDEX_SUFFIX.length);
  let planId = rawPlanId;
  try {
    planId = decodeURIComponent(rawPlanId);
  } catch {
    sendJson(res, 400, { ok: false, error: "INVALID_PLAN_ID" });
    return true;
  }
  if (!planId) {
    sendJson(res, 400, { ok: false, error: "PLAN_ID_REQUIRED" });
    return true;
  }
  if (!SAFE_PLAN_ID_RE.test(planId)) {
    sendJson(res, 400, { ok: false, error: "INVALID_PLAN_ID" });
    return true;
  }
  await handlePlanReindex(planId, res, ctx.state, ctx.broadcast);
  return true;
}

async function dispatchRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RouteContext,
  routes: ReadonlyMap<string, RouteHandler>
): Promise<void> {
  if (!isLoopbackHostHeader(req.headers.host)) {
    sendJson(res, 403, { error: "FORBIDDEN_HOST" });
    return;
  }

  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  const method = (req.method ?? "GET").toUpperCase();

  if (method === "POST") {
    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: "CROSS_ORIGIN_FORBIDDEN" });
      return;
    }
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    const contentLength = Number(req.headers["content-length"] ?? "0");
    const hasBody = contentLength > 0 || req.headers["transfer-encoding"] !== undefined;
    if (hasBody && contentType && !contentType.includes("application/json")) {
      sendJson(res, 415, { error: "UNSUPPORTED_MEDIA_TYPE" });
      return;
    }
  }

  const handler = routes.get(`${method} ${path}`);
  if (handler) return handler(req, res, url, ctx);

  if (await handleReindexRequest(method, path, res, ctx)) return;

  if (method === "GET" && (await handleDetailRoute(path, req, res, ctx.state))) return;
  if (method === "GET") {
    serveStaticUi(path, res, ctx.uiDistDir);
    return;
  }

  sendJson(res, 405, { error: "METHOD_NOT_ALLOWED" });
}

function listen(server: ReturnType<typeof createServer>, port: number, host: string): Promise<void> {
  return new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, host, () => resolveListen());
  });
}

function writePidFile(
  pidFilePath: string,
  port: number,
  host: string,
  repoRoot: string
): void {
  mkdirSync(dirname(pidFilePath), { recursive: true });
  const payload = { pid: process.pid, port, host, repoRoot, startedAt: new Date().toISOString() };
  writeFileSync(pidFilePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function removeOwnPidFile(pidFilePath: string): void {
  if (!existsSync(pidFilePath)) return;
  try {
    const parsed = JSON.parse(readFileSync(pidFilePath, "utf8")) as { pid?: number };
    if (parsed.pid === process.pid) unlinkSync(pidFilePath);
  } catch {
    // Ignore stale PID cleanup errors.
  }
}

export async function startObservatoryServer(
  options: ObservatoryServerOptions
): Promise<ObservatoryServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4550;
  const uiDistDir = options.uiDistDir ?? join(process.cwd(), "ui", "dist");
  const configPath = options.configPath ?? defaultConfigPath();
  const routes = buildRoutes(configPath, options.mcpAllowWrite ?? false);
  const sseClients = new Set<ServerResponse>();
  const state = buildState(options);
  const { broadcast, resetDelta } = buildBroadcast(state, sseClients);
  const watchdog = createWatchdog({
    getStore: () => state.store,
    getRepoRoot: () => state.repoRoot,
    onMutated: broadcast,
  });

  let cloudConfigured = false;
  try {
    const cfg = loadTaskosConfig({ configPath });
    cloudConfigured = Boolean(cfg.cloud?.url && cfg.cloud.syncToken);
  } catch {
    cloudConfigured = false;
  }

  const shouldEnableCloudScheduler =
    options.enableCloudScheduler !== undefined
      ? options.enableCloudScheduler
      : cloudConfigured && process.env.VITEST !== "true";

  let cloudScheduler: TaskosSyncScheduler | null = null;
  if (shouldEnableCloudScheduler) {
    cloudScheduler = new TaskosSyncScheduler({
      intervalMs: options.cloudSchedulerIntervalMs ?? DEFAULT_SYNC_SCHEDULER_INTERVAL_MS,
      configPath,
      registryPath: options.registryPath,
      ...options.cloudSchedulerOptions,
      enabled: true,
      onTick: async (result) => {
        state.registry = loadInitialRegistry({ registryPath: options.registryPath, repoRoot: state.repoRoot });
        await broadcast();
        await options.cloudSchedulerOptions?.onTick?.(result);
      },
    });
    cloudScheduler.start();
  }

  const defaultDisabledStatus: TaskosSyncSchedulerStatus = {
    enabled: false,
    running: false,
    intervalMs: options.cloudSchedulerIntervalMs ?? DEFAULT_SYNC_SCHEDULER_INTERVAL_MS,
    runs: 0,
    lastRunAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastSyncedTasks: 0,
    lastSyncedWorkspaces: 0,
    lastPolledIssues: 0,
    nextRunAt: null,
  };

  const ctx: RouteContext = {
    state,
    sseClients,
    broadcast,
    resetDelta,
    registryPath: options.registryPath,
    uiDistDir,
    getWatchdogStatus: watchdog.getStatus,
    runWatchdogNow: () => watchdog.runOnce(),
    getSchedulerStatus: () => cloudScheduler?.getStatus() ?? defaultDisabledStatus,
    runSchedulerNow: cloudScheduler ? () => cloudScheduler.runOnce() : undefined,
  };

  const server = createServer((req, res) => {
    void dispatchRequest(req, res, ctx, routes).catch((err: Error) => {
      const status = err instanceof HttpRequestError ? err.status : 500;
      if (!res.headersSent) sendJson(res, status, { error: err.message });
    });
  });

  await listen(server, requestedPort, host);

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : requestedPort;
  if (options.pidFilePath) writePidFile(options.pidFilePath, port, host, state.repoRoot);

  const eventBus = createObservatoryEventBus(state.repoRoot, () => {
    void broadcast().catch(() => {
      // Prevent transient collection failures from crashing the Observatory server.
    });
  });

  const pollTimer = setInterval(() => {
    void broadcast().catch(() => {
      // Prevent transient collection failures from crashing the Observatory server.
    });
  }, 10_000);

  return {
    port,
    url: `http://${host}:${port}`,
    broadcast,
    close: async () => {
      cloudScheduler?.stop();
      watchdog.stop();
      eventBus.close();
      clearInterval(pollTimer);
      for (const client of sseClients) client.end();
      sseClients.clear();
      if (state.ownsStore) state.store.close();
      if (options.pidFilePath) removeOwnPidFile(options.pidFilePath);
      await new Promise<void>((resClose) => server.close(() => resClose()));
    },
  };
}
