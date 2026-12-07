/**
 * T31b — Zero-Dependency JSON-RPC 2.0 Stdio MCP Server.
 *
 * Hand-rolled transport: `initialize`, `tools/list`, `tools/call`, `ping`.
 * Diagnostics go strictly to stderr; stdout carries only JSON-RPC frames.
 * Clean shutdown on stdin EOF.
 */

import { join } from "node:path";
import { createInterface } from "node:readline";
import { openBrainStore, type BrainStorageDriver } from "../brain/storage.js";
import { initializeBrainSchema } from "../brain/schema.js";
import { callTool, MCP_TOOLS } from "./tools.js";
import { createRocksoulRegistry } from "./rocksoul-tools.js";
import { APP_VERSION } from "../core/version.js";

const ROCKSOUL_REGISTRY = createRocksoulRegistry();
const ROCKSOUL_TOOLS = ROCKSOUL_REGISTRY.registry.listTools();

export function listStdioMcpTools(includeRocksoul = true): Array<{
  name: string;
  description: string;
  inputSchema: unknown;
}> {
  const base = MCP_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
  if (!includeRocksoul) return base;
  return [
    ...base,
    ...ROCKSOUL_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  ];
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const PROTOCOL_VERSION = "2024-11-05";

export interface StdioServerOptions {
  readonly repoRoot?: string;
  readonly allowWrite?: boolean;
  readonly dbPath?: string;
  readonly store?: BrainStorageDriver;
}

function respond(id: JsonRpcRequest["id"] | undefined, result?: unknown, error?: JsonRpcResponse["error"]): void {
  const response: JsonRpcResponse = { jsonrpc: "2.0", id: id ?? null };
  if (error) {
    response.error = error;
  } else {
    response.result = result;
  }
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

function log(message: string): void {
  process.stderr.write(`[plan-taskos-mcp] ${message}\n`);
}

function respondToToolCall(
  req: JsonRpcRequest,
  ctx: Parameters<typeof callTool>[2],
  trackInFlight: (p: Promise<unknown>) => void
): void {
  const name = String(req.params?.name ?? "");
  const args = (req.params?.arguments as Record<string, unknown> | undefined) ?? {};
  if (ROCKSOUL_REGISTRY.registry.hasTool(name)) {
    const p = Promise.resolve(ROCKSOUL_REGISTRY.registry.dispatchTool(name, args, { requestId: req.id ?? null }))
      .then((result) => {
        respond(req.id ?? null, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      })
      .catch((err: Error) => {
        respond(req.id ?? null, undefined, { code: -32000, message: err.message });
      });
    trackInFlight(p);
    return;
  }
  const p = callTool(name, args, ctx)
    .then((outcome) => {
      if (outcome.ok) {
        respond(req.id ?? null, { content: [{ type: "text", text: JSON.stringify(outcome.result, null, 2) }] });
      } else {
        respond(req.id ?? null, undefined, { code: -32000, message: outcome.error });
      }
    })
    .catch((err: Error) => {
      respond(req.id ?? null, undefined, { code: -32000, message: err.message });
    });
  trackInFlight(p);
}

function respondToListTools(id: JsonRpcRequest["id"]): void {
  respond(id ?? null, {
    tools: listStdioMcpTools(true),
  });
}

type MethodHandler = (
  req: JsonRpcRequest,
  ctx: Parameters<typeof callTool>[2],
  trackInFlight: (p: Promise<unknown>) => void
) => { shutdown: boolean };

const METHOD_HANDLERS: ReadonlyMap<string, MethodHandler> = new Map<string, MethodHandler>([
  [
    "initialize",
    (req) => {
      respond(req.id ?? null, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "plan-taskos", version: APP_VERSION },
      });
      return { shutdown: false };
    },
  ],
  [
    "notifications/initialized",
    () => ({ shutdown: false }),
  ],
  [
    "ping",
    (req) => {
      respond(req.id ?? null, {});
      return { shutdown: false };
    },
  ],
  [
    "tools/list",
    (req) => {
      respondToListTools(req.id);
      return { shutdown: false };
    },
  ],
  [
    "tools/call",
    (req, ctx, trackInFlight) => {
      respondToToolCall(req, ctx, trackInFlight);
      return { shutdown: false };
    },
  ],
  [
    "shutdown",
    (req) => {
      respond(req.id ?? null, {});
      return { shutdown: true };
    },
  ],
  [
    "exit",
    (req) => {
      if (req.id !== undefined) respond(req.id, {});
      return { shutdown: true };
    },
  ],
]);

function handleRequest(
  req: JsonRpcRequest,
  ctx: Parameters<typeof callTool>[2],
  trackInFlight: (p: Promise<unknown>) => void
): { shutdown: boolean } {
  const isNotification = !("id" in req) || req.id === undefined;
  const handler = METHOD_HANDLERS.get(req.method);
  if (handler) return handler(req, ctx, trackInFlight);
  // JSON-RPC 2.0 §4.1: Servers MUST NOT reply to notifications.
  if (!isNotification) {
    respond(req.id ?? null, undefined, { code: -32601, message: `Method not found: ${req.method}` });
  }
  return { shutdown: false };
}

function processLine(
  line: string,
  ctx: Parameters<typeof callTool>[2],
  trackInFlight: (p: Promise<unknown>) => void,
  shutdown: () => Promise<void>
): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    respond(null, undefined, { code: -32700, message: "Parse error" });
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof (parsed as JsonRpcRequest).method !== "string") {
    respond(null, undefined, { code: -32600, message: "Invalid Request" });
    return;
  }
  if (handleRequest(parsed as JsonRpcRequest, ctx, trackInFlight).shutdown) {
    void shutdown();
  }
}

function createShutdownHandler(
  rl: ReturnType<typeof createInterface>,
  store: BrainStorageDriver,
  inFlight: Set<Promise<unknown>>,
  onDone: () => void
): () => Promise<void> {
  let shuttingDown = false;
  return async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    rl.close();
    if (inFlight.size > 0) {
      await Promise.allSettled([...inFlight]);
    }
    log("stdin EOF, shutting down");
    store.close();
    onDone();
  };
}

function attachServerListeners(
  rl: ReturnType<typeof createInterface>,
  ctx: Parameters<typeof callTool>[2],
  inFlight: Set<Promise<unknown>>,
  shutdown: () => Promise<void>
): void {
  const trackInFlight = (p: Promise<unknown>): void => {
    inFlight.add(p);
    void p.finally(() => inFlight.delete(p));
  };
  rl.on("line", (line) => processLine(line, ctx, trackInFlight, shutdown));
  rl.on("close", () => {
    void shutdown();
  });
}

/**
 * Run the stdio JSON-RPC server until stdin EOF. Resolves after shutdown.
 */
export async function runStdioServer(options: StdioServerOptions = {}): Promise<void> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const allowWrite = options.allowWrite ?? false;
  const dbPath = options.dbPath ?? join(repoRoot, ".plan", ".brain", "taskos.sqlite");
  const store = options.store ?? (await openBrainStore({ dbPath }));
  initializeBrainSchema(store);
  log(`started (repoRoot=${repoRoot}, allowWrite=${allowWrite}, store=${store.mode})`);

  const rl = createInterface({ input: process.stdin, terminal: false });
  const inFlight = new Set<Promise<unknown>>();
  await new Promise<void>((resolveDone) => {
    const shutdown = createShutdownHandler(rl, store, inFlight, resolveDone);
    attachServerListeners(rl, { store, repoRoot, allowWrite }, inFlight, shutdown);
  });
}
