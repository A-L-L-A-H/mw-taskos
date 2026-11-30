/**
 * Local Zero-CDN Realtime Observatory HTTP + SSE Server (`plan-taskos serve`).
 * Exposes `/api/snapshot`, `/api/stream` (SSE), `/api/heartbeat`, `/api/leases/reap`,
 * `/api/registry*`, `/api/ai/*`, `/.well-known/mw-capabilities`, `/healthz`, and the UI.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { openBrainStore, type BrainStorageDriver } from "../brain/storage.js";
import { initializeBrainSchema } from "../brain/schema.js";
import { reindexBrainFromRepo } from "../brain/reindex.js";
import { loadPlanBundle } from "../core/loader.js";
import { recordAgentHeartbeat } from "../cli-ops.js";
import { reapExpiredLeases } from "../runner/lease-manager.js";
import { collectObservatorySnapshot } from "./discovery.js";
import {
  handleProofs,
  handleGraph,
  handleImpact,
  handleMemoryPitfalls,
} from "./detail-endpoints.js";
import { EMBEDDED_UI_ASSETS } from "./embedded-ui.js";
import { loadOrScanRegistry, scanOsWorkspaces, saveRegistry, type WorkspaceRegistry } from "./workspace-registry.js";
import { analyzeWorkspaceWithAi, probeAiProvider, type AnalysisMode } from "./ai-advisor.js";
import { reconcilePlan } from "../reconciliation/index.js";
import {
  addSwarmWorker,
  getSwarmSnapshot,
  initOrTitleSwarm,
  killSwarmMember,
  monitorSwarmStalls,
  postSwarmMessage,
  type SwarmRole,
} from "../swarm/swarm-engine.js";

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

interface MutableServerState {
  repoRoot: string;
  store: BrainStorageDriver;
  ownsStore: boolean;
  registry: WorkspaceRegistry;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

const CSP_HEADER =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'";

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    if (chunks.reduce((acc, b) => acc + b.length, 0) > 256 * 1024) {
      throw new Error("REQUEST_TOO_LARGE");
    }
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function serveStaticUi(pathname: string, res: ServerResponse, uiDistDir?: string): void {
  const normalized = pathname === "/" ? "/index.html" : pathname;
  if (normalized.includes("..")) {
    sendJson(res, 400, { error: "INVALID_PATH" });
    return;
  }

  if (uiDistDir && existsSync(uiDistDir)) {
    const filePath = resolve(uiDistDir, `.${normalized}`);
    if (filePath.startsWith(resolve(uiDistDir)) && existsSync(filePath)) {
      const mime = MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
      res.writeHead(200, { "content-type": mime, "content-security-policy": CSP_HEADER });
      res.end(readFileSync(filePath));
      return;
    }
  }

  const asset = EMBEDDED_UI_ASSETS[normalized] ?? EMBEDDED_UI_ASSETS["/index.html"];
  if (asset) {
    res.writeHead(200, { "content-type": asset.mime, "content-security-policy": CSP_HEADER });
    res.end(Buffer.from(asset.base64, "base64"));
    return;
  }

  const fallback = "<!doctype html><html><body><h1>TaskOS Observatory</h1><p>API active at /api/snapshot</p></body></html>";
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP_HEADER });
  res.end(fallback);
}

export async function startObservatoryServer(options: ObservatoryServerOptions): Promise<ObservatoryServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4550;
  const uiDistDir = options.uiDistDir ?? join(process.cwd(), "ui", "dist");
  const sseClients = new Set<ServerResponse>();
  const state: MutableServerState = {
    repoRoot: options.repoRoot,
    store: options.store,
    ownsStore: false,
    registry:
      options.registry ??
      loadOrScanRegistry({
        registryPath: options.registryPath,
        roots: options.registryPath ? [options.repoRoot] : undefined,
      }),
  };

  const broadcast = async (): Promise<void> => {
    if (sseClients.size === 0) return;
    const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
    const frame = `event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`;
    for (const client of sseClients) {
      if (!client.writableEnded) client.write(frame);
    }
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res, state, options.registryPath, uiDistDir, sseClients, broadcast).catch((err: Error) => {
      if (!res.headersSent) sendJson(res, 500, { error: err.message });
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(requestedPort, host, () => resolveListen());
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : requestedPort;

  if (options.pidFilePath) {
    mkdirSync(dirname(options.pidFilePath), { recursive: true });
    writeFileSync(
      options.pidFilePath,
      `${JSON.stringify({ pid: process.pid, port, host, repoRoot: state.repoRoot, startedAt: new Date().toISOString() }, null, 2)}\n`,
      "utf8"
    );
  }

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
      if (options.pidFilePath && existsSync(options.pidFilePath)) {
        try {
          const parsed = JSON.parse(readFileSync(options.pidFilePath, "utf8")) as { pid?: number };
          if (parsed.pid === process.pid) unlinkSync(options.pidFilePath);
        } catch {
          // Ignore stale PID cleanup errors.
        }
      }
      await new Promise<void>((resClose) => server.close(() => resClose()));
    },
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  registryPath: string | undefined,
  uiDistDir: string,
  sseClients: Set<ServerResponse>,
  broadcast: () => Promise<void>
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  const method = (req.method ?? "GET").toUpperCase();

  if (method === "GET" && path === "/healthz") {
    sendJson(res, 200, { ok: true, service: "plan-taskos-observatory", version: "1.0.0-rc.1", repoRoot: state.repoRoot });
    return;
  }

  if (method === "GET" && path === "/.well-known/mw-capabilities") {
    sendJson(res, 200, {
      service: "mw-taskos",
      protocol: "1.1",
      endpoints: [
        "/healthz",
        "/api/snapshot",
        "/api/artifacts",
        "/api/stream",
        "/api/heartbeat",
        "/api/leases/reap",
        "/api/registry",
        "/api/reconciliation",
        "/api/ai/status",
        "/api/ai/analyze",
        "/api/proofs",
        "/api/graph",
        "/api/impact",
        "/api/memory/pitfalls",
        "/api/swarm/*",
        "/api/registry/scan",
        "/api/registry/select",
        "/api/plans/:id/reindex",
      ],
      capabilities: [
        "workgraph-dag",
        "universal-swarm",
        "workspace-registry-scan",
        "workspace-registry-select",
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
      ],
    });
    return;
  }

  if (method === "GET" && path === "/api/snapshot") {
    sendJson(res, 200, await collectObservatorySnapshot(state.store, state.repoRoot));
    return;
  }

  if (method === "GET" && path === "/api/artifacts") {
    const snapshot = await collectObservatorySnapshot(state.store, state.repoRoot);
    const planId = url.searchParams.get("plan_id");
    const taskCode = url.searchParams.get("task_code");
    const artifacts = snapshot.artifacts.filter((artifact) =>
      (!planId || artifact.planId === planId) && (!taskCode || artifact.taskCode === taskCode)
    );
    sendJson(res, 200, { repoRoot: state.repoRoot, artifacts });
    return;
  }

  if (method === "GET" && path === "/api/reconciliation") {
    const planId = url.searchParams.get("plan_id");
    if (!planId) {
      sendJson(res, 400, { ok: false, error: "plan_id is required" });
      return;
    }
    const targetParam = url.searchParams.get("targets");
    const targets = targetParam ? targetParam.split(",").map((value) => value.trim()).filter(Boolean) : undefined;
    sendJson(res, 200, await reconcilePlan(state.repoRoot, planId, { targets }));
    return;
  }

  if (method === "GET" && path === "/api/stream") {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
    res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`);
    return;
  }

  if (method === "GET" && path === "/api/registry") {
    sendJson(res, 200, { activeWorkspace: state.repoRoot, registry: state.registry });
    return;
  }

  if (method === "POST" && path === "/api/registry/scan") {
    state.registry = scanOsWorkspaces();
    saveRegistry(state.registry, registryPath);
    await broadcast();
    sendJson(res, 200, { ok: true, activeWorkspace: state.repoRoot, registry: state.registry });
    return;
  }

  if (method === "POST" && path === "/api/registry/select") {
    const body = await readJsonBody(req);
    const nextPath = typeof body.path === "string" ? resolve(body.path) : "";
    if (!nextPath || !existsSync(nextPath)) {
      sendJson(res, 400, { ok: false, error: "WORKSPACE_NOT_FOUND" });
      return;
    }
    const known = state.registry.entries.some((e) => resolve(e.path) === nextPath);
    if (!known) {
      // The registry may have been scanned from a narrower root; rescan the parent so a
      // sibling workspace can still be selected, then register it.
      const rescanned = scanOsWorkspaces({ roots: [dirname(nextPath)], maxDepth: 1 });
      const found = rescanned.entries.find((e) => resolve(e.path) === nextPath);
      if (!found) {
        sendJson(res, 400, { ok: false, error: "WORKSPACE_NOT_REGISTERED" });
        return;
      }
      state.registry = { ...state.registry, entries: [...state.registry.entries, found] };
      saveRegistry(state.registry, registryPath);
    }
    const nextDbPath = join(nextPath, ".plan", ".brain", "taskos.sqlite");
    const nextStore = await openBrainStore({ dbPath: nextDbPath });
    initializeBrainSchema(nextStore);
    if (state.ownsStore) state.store.close();
    state.store = nextStore;
    state.ownsStore = true;
    state.repoRoot = nextPath;
    await broadcast();
    sendJson(res, 200, { ok: true, activeWorkspace: state.repoRoot });
    return;
  }

  if (method === "GET" && path === "/api/ai/status") {
    sendJson(res, 200, await probeAiProvider());
    return;
  }

  if (method === "POST" && path === "/api/ai/analyze") {
    const body = await readJsonBody(req);
    const snap = await collectObservatorySnapshot(state.store, state.repoRoot);
    const result = await analyzeWorkspaceWithAi(snap, {
      mode: (typeof body.mode === "string" ? body.mode : "ask") as AnalysisMode,
      prompt: typeof body.prompt === "string" ? body.prompt : undefined,
      planId: typeof body.planId === "string" ? body.planId : undefined,
    });
    sendJson(res, 200, result);
    return;
  }

  if (method === "POST" && path === "/api/heartbeat") {
    const body = await readJsonBody(req);
    const record = recordAgentHeartbeat(state.store, {
      agentRuntime: String(body.agentRuntime ?? body.agent_runtime ?? "universal-agent"),
      sessionId: String(body.sessionId ?? body.session_id ?? `hb-${Date.now()}`),
      taskUrn: typeof body.taskUrn === "string" ? body.taskUrn : typeof body.task_urn === "string" ? body.task_urn : "",
      status: typeof body.status === "string" ? body.status : "working",
      note: typeof body.note === "string" ? body.note : "",
      modelTier: typeof body.modelTier === "string" ? body.modelTier : "fast",
    });
    await broadcast();
    sendJson(res, 200, { ok: true, heartbeat: record });
    return;
  }

  if (method === "POST" && path === "/api/leases/reap") {
    const body = await readJsonBody(req);
    let reaped = await reapExpiredLeases(state.store);
    if (body.force === true && typeof body.taskUrn === "string" && body.taskUrn) {
      state.store.transactionImmediate((tx) => {
        reaped += tx.run("UPDATE leases SET released = 1 WHERE task_urn = ? AND released = 0;", body.taskUrn).changes;
      });
    }
    await broadcast();
    sendJson(res, 200, { ok: true, reaped });
    return;
  }

  if (method === "GET" && path === "/api/swarm") {
    sendJson(res, 200, getSwarmSnapshot(state.store));
    return;
  }

  if (method === "POST" && path === "/api/swarm/title") {
    const body = await readJsonBody(req);
    const session = await initOrTitleSwarm(state.store, state.repoRoot, {
      title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : "WorkGraph Universal Swarm",
      planId: typeof body.planId === "string" ? body.planId : undefined,
      coordinatorRuntime: typeof body.coordinatorRuntime === "string" ? body.coordinatorRuntime : "observatory",
    });
    await broadcast();
    sendJson(res, 200, { ok: true, session });
    return;
  }

  if (method === "POST" && path === "/api/swarm/add") {
    const body = await readJsonBody(req);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      sendJson(res, 400, { ok: false, error: "NAME_REQUIRED" });
      return;
    }
    const added = await addSwarmWorker(state.store, state.repoRoot, {
      name,
      planId: typeof body.planId === "string" ? body.planId : undefined,
      taskCode: typeof body.taskCode === "string" && body.taskCode.trim() ? body.taskCode.trim() : undefined,
      role: (typeof body.role === "string" ? body.role : "worker") as SwarmRole,
      runtime: typeof body.runtime === "string" ? body.runtime : "auto",
      workspaceMode: body.workspaceMode === "worktree" ? "worktree" : "inherit",
      brief: typeof body.brief === "string" ? body.brief : undefined,
      spawn: body.spawn === true,
    });
    await broadcast();
    sendJson(res, 200, { ok: true, ...added });
    return;
  }

  if (method === "POST" && path === "/api/swarm/post") {
    const body = await readJsonBody(req);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      sendJson(res, 400, { ok: false, error: "TEXT_REQUIRED" });
      return;
    }
    const message = postSwarmMessage(state.store, state.repoRoot, {
      agent: typeof body.agent === "string" && body.agent.trim() ? body.agent.trim() : "owner",
      text,
      taskCode: typeof body.taskCode === "string" ? body.taskCode : undefined,
    });
    await broadcast();
    sendJson(res, 200, { ok: true, message });
    return;
  }

  if (method === "POST" && path === "/api/swarm/monitor") {
    const report = monitorSwarmStalls(state.store, state.repoRoot);
    await broadcast();
    sendJson(res, 200, { ok: true, ...report });
    return;
  }

  if (method === "POST" && path === "/api/swarm/kill") {
    const body = await readJsonBody(req);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      sendJson(res, 400, { ok: false, error: "NAME_REQUIRED" });
      return;
    }
    const resKill = await killSwarmMember(state.store, state.repoRoot, { name });
    await broadcast();
    sendJson(res, 200, { ok: true, ...resKill });
    return;
  }

  if (method === "POST" && path.startsWith("/api/plans/") && path.endsWith("/reindex")) {
    const planId = path.slice("/api/plans/".length, -"/reindex".length);
    if (!planId) {
      sendJson(res, 400, { ok: false, error: "PLAN_ID_REQUIRED" });
      return;
    }
    const bundle = await loadPlanBundle(state.repoRoot, planId);
    if (!bundle) {
      sendJson(res, 404, { ok: false, error: `plan not found: ${planId}` });
      return;
    }
    const result = await reindexBrainFromRepo(state.store, state.repoRoot, { planId });
    await broadcast();
    sendJson(res, 200, { ok: true, planId, result });
    return;
  }

  if (method === "GET" && path === "/api/proofs") {
    await handleProofs(req, res, state);
    return;
  }

  if (method === "GET" && path === "/api/graph") {
    await handleGraph(req, res, state);
    return;
  }

  if (method === "GET" && path === "/api/impact") {
    await handleImpact(req, res, state);
    return;
  }

  if (method === "GET" && path === "/api/memory/pitfalls") {
    await handleMemoryPitfalls(req, res, state);
    return;
  }

  if (method === "GET") {
    serveStaticUi(path, res, uiDistDir);
    return;
  }

  sendJson(res, 405, { error: "METHOD_NOT_ALLOWED" });
}
