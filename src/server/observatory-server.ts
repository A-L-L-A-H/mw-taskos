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
import type { ObservatorySnapshot } from "./discovery-types.js";
import {
  sendJson,
  serveStaticUi,
  type MutableServerState,
  type RouteContext,
  type RouteHandler,
} from "./observatory-http.js";
import {
  handleArtifacts,
  handleCapabilities,
  handleHealth,
  handleReconciliation,
  handleSnapshot,
  handleStream,
} from "./observatory-routes-core.js";
import {
  handleGetRegistry,
  handleScanRegistry,
  handleSelectRegistry,
  loadInitialRegistry,
} from "./observatory-routes-registry.js";
import {
  handleAiAnalyze,
  handleAiStatus,
  handleHeartbeat,
  handleLeasesReap,
} from "./observatory-routes-agent.js";
import { handleDetailRoute, handlePlanReindex } from "./observatory-routes-detail.js";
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
  ["GET /api/snapshot", async (_req, res, _url, ctx) => handleSnapshot(res, ctx.state)],
  ["GET /api/artifacts", async (_req, res, url, ctx) => handleArtifacts(url, res, ctx.state)],
  ["GET /api/reconciliation", async (_req, res, url, ctx) => handleReconciliation(url, res, ctx.state)],
  ["GET /api/stream", async (req, res, _url, ctx) => handleStream(req, res, ctx.state, ctx.sseClients)],
  ["GET /api/registry", (_req, res, _url, ctx) => handleGetRegistry(res, ctx.state)],
  ["POST /api/registry/scan", async (_req, res, _url, ctx) =>
    handleScanRegistry(res, ctx.state, ctx.registryPath, ctx.broadcast)],
  ["POST /api/registry/select", async (req, res, _url, ctx) =>
    handleSelectRegistry(req, res, ctx.state, ctx.registryPath, ctx.broadcast)],
  ["GET /api/ai/status", async (_req, res) => handleAiStatus(res)],
  ["POST /api/ai/analyze", async (req, res, _url, ctx) => handleAiAnalyze(req, res, ctx.state)],
  ["POST /api/heartbeat", async (req, res, _url, ctx) => handleHeartbeat(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/leases/reap", async (req, res, _url, ctx) => handleLeasesReap(req, res, ctx.state, ctx.broadcast)],
  ["GET /api/swarm", (_req, res, _url, ctx) => handleSwarmSnapshot(res, ctx.state)],
  ["POST /api/swarm/title", async (req, res, _url, ctx) => handleSwarmTitle(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/add", async (req, res, _url, ctx) => handleSwarmAdd(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/post", async (req, res, _url, ctx) => handleSwarmPost(req, res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/monitor", async (_req, res, _url, ctx) => handleSwarmMonitor(res, ctx.state, ctx.broadcast)],
  ["POST /api/swarm/kill", async (req, res, _url, ctx) => handleSwarmKill(req, res, ctx.state, ctx.broadcast)],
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

function buildBroadcast(state: MutableServerState, sseClients: Set<ServerResponse>): () => Promise<void> {
  let lastSnapshot: ObservatorySnapshot | null = null;
  let tick = 0;
  const SNAPSHOT_EVERY_TICKS = 15;

  return async (): Promise<void> => {
    if (sseClients.size === 0) return;
    const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
    tick += 1;

    const delta = buildDelta(lastSnapshot, snap);
    if (delta) {
      const deltaFrame = `event: task.update\ndata: ${JSON.stringify(delta)}\n\n`;
      for (const client of sseClients) {
        if (!client.writableEnded) client.write(deltaFrame);
      }
    }

    if (lastSnapshot === null || tick % SNAPSHOT_EVERY_TICKS === 0) {
      const snapshotFrame = `event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`;
      for (const client of sseClients) {
        if (!client.writableEnded) client.write(snapshotFrame);
      }
    }

    lastSnapshot = snap;
  };
}

async function handleReindexRequest(
  method: string,
  path: string,
  res: ServerResponse,
  ctx: RouteContext
): Promise<boolean> {
  if (method !== "POST" || !path.startsWith(REINDEX_PREFIX) || !path.endsWith(REINDEX_SUFFIX)) {
    return false;
  }
  const planId = path.slice(REINDEX_PREFIX.length, -REINDEX_SUFFIX.length);
  if (!planId) {
    sendJson(res, 400, { ok: false, error: "PLAN_ID_REQUIRED" });
    return true;
  }
  await handlePlanReindex(planId, res, ctx.state, ctx.broadcast);
  return true;
}

async function dispatchRequest(req: IncomingMessage, res: ServerResponse, ctx: RouteContext): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  const method = (req.method ?? "GET").toUpperCase();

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
  const broadcast = buildBroadcast(state, sseClients);
  const ctx: RouteContext = { state, sseClients, broadcast, registryPath: options.registryPath, uiDistDir };

  const server = createServer((req, res) => {
    void dispatchRequest(req, res, ctx).catch((err: Error) => {
      if (!res.headersSent) sendJson(res, 500, { error: err.message });
    });
  });

  await listen(server, requestedPort, host);

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : requestedPort;
  if (options.pidFilePath) writePidFile(options.pidFilePath, port, host, state.repoRoot);

  const pollTimer = setInterval(() => {
    void broadcast();
  }, 2000);

  return {
    port,
    url: `http://${host}:${port}`,
    broadcast,
    close: async () => {
      clearInterval(pollTimer);
      for (const client of sseClients) client.end();
      sseClients.clear();
      if (state.ownsStore) state.store.close();
      if (options.pidFilePath) removeOwnPidFile(options.pidFilePath);
      await new Promise<void>((resClose) => server.close(() => resClose()));
    },
  };
}
