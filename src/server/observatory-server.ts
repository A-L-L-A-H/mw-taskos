/**
 * Local Zero-CDN Realtime Observatory HTTP + SSE Server (`plan-taskos serve`).
 * Exposes `/api/snapshot`, `/api/stream` (SSE), `/api/heartbeat`, `/api/leases/reap`,
 * `/api/registry*`, `/api/ai/*`, `/.well-known/mw-capabilities`, `/healthz`, and the UI.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import { collectObservatorySnapshot } from "./discovery.js";
import { buildDelta } from "./observatory-delta.js";
import { createObservatoryEventBus } from "./observatory-events.js";
import type { ObservatorySnapshot } from "./discovery-types.js";
import {
  HttpRequestError,
  isLoopbackHostHeader,
  isSameOriginRequest,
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
  handleScanRegistry,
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
  handleSwarmKill,
  handleSwarmMonitor,
  handleSwarmPost,
  handleSwarmSnapshot,
  handleSwarmTitle,
} from "./observatory-routes-swarm.js";
import type { WorkspaceRegistry } from "./workspace-registry.js";

export interface ObservatoryServerOptions {
  readonly repoRoot: string;
  readonly store: BrainStorageDriver;
  readonly port?: number;
  readonly host?: string;
  readonly uiDistDir?: string;
  readonly registryPath?: string;
  readonly registry?: WorkspaceRegistry;
  readonly pidFilePath?: string;
}

export interface ObservatoryServerHandle {
  readonly port: number;
  readonly url: string;
  readonly broadcast: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/** Exact `METHOD /path` routes; anything else falls through to detail routes, the UI, or 405. */
const ROUTES: ReadonlyMap<string, RouteHandler> = new Map<string, RouteHandler>([
  ["GET /healthz", (_req, res, _url, ctx) => handleHealth(res, ctx.state)],
  ["GET /.well-known/mw-capabilities", (_req, res, _url, _ctx) => handleCapabilities(res)],
  ["GET /api/policy", (_req, res, _url, ctx) => handlePolicy(res, ctx.state)],
  ["GET /api/automation/status", (_req, res, _url, ctx) => handleAutomationStatus(res, ctx)],
  ["POST /api/automation/run", async (_req, res, _url, ctx) => handleAutomationRun(res, ctx)],
  ["GET /api/snapshot", async (_req, res, _url, ctx) => handleSnapshot(res, ctx.state)],
  ["GET /api/artifacts", async (_req, res, url, ctx) => handleArtifacts(url, res, ctx.state)],
  ["GET /api/reconciliation", async (_req, res, url, ctx) => handleReconciliation(url, res, ctx.state)],
  ["GET /api/stream", async (req, res, _url, ctx) => handleStream(req, res, ctx.state, ctx.sseClients)],
  ["GET /api/registry", (_req, res, _url, ctx) => handleGetRegistry(res, ctx.state)],
  ["POST /api/registry/scan", async (_req, res, _url, ctx) =>
    handleScanRegistry(res, ctx.state, ctx.registryPath, ctx.broadcast)],
  ["POST /api/registry/select", async (req, res, _url, ctx) =>
    handleSelectRegistry(req, res, ctx.state, ctx.registryPath, async () => {
      ctx.resetDelta?.();
      await ctx.broadcast();
    })],
  ["GET /api/ai/status", async (_req, res) => handleAiStatus(res)],
  ["POST /api/ai/analyze", async (req, res, _url, ctx) => handleAiAnalyze(req, res, ctx.state)],
  ["POST /api/heartbeat", async (req, res, _url, ctx) => handleHeartbeat(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/leases/reap", async (req, res, _url, ctx) => handleLeasesReap(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/agents/sync", async (req, res, _url, ctx) => handleAgentsSync(req, res, ctx.state, ctx.broadcast)],
  ["GET /api/swarm", (_req, res, _url, ctx) => handleSwarmSnapshot(res, ctx.state)],
  ["POST /api/swarm/title", async (req, res, _url, ctx) => handleSwarmTitle(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/add", async (req, res, _url, ctx) => handleSwarmAdd(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/post", async (req, res, _url, ctx) => handleSwarmPost(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/monitor", async (_req, res, _url, ctx) => handleSwarmMonitor(res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/kill", async (req, res, _url, ctx) => handleSwarmKill(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/plans/init", async (req, res, _url, ctx) => handlePlanInit(req, res, ctx.state, ctx.broadcast)],
]);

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

async function dispatchRequest(req: IncomingMessage, res: ServerResponse, ctx: RouteContext): Promise<void> {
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

  const handler = ROUTES.get(`${method} ${path}`);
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
  const sseClients = new Set<ServerResponse>();
  const state = buildState(options);
  const { broadcast, resetDelta } = buildBroadcast(state, sseClients);
  const watchdog = createWatchdog({
    getStore: () => state.store,
    getRepoRoot: () => state.repoRoot,
    onMutated: broadcast,
  });
  const ctx: RouteContext = {
    state,
    sseClients,
    broadcast,
    resetDelta,
    registryPath: options.registryPath,
    uiDistDir,
    getWatchdogStatus: watchdog.getStatus,
    runWatchdogNow: () => watchdog.runOnce(),
  };

  const server = createServer((req, res) => {
    void dispatchRequest(req, res, ctx).catch((err: Error) => {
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
