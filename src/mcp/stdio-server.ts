/**
 * T31b — Zero-Dependency JSON-RPC 2.0 Stdio MCP Server.
 *
 * Hand-rolled transport: `initialize`, `tools/list`, `tools/call`, `ping`.
 * Diagnostics go strictly to stderr; stdout carries only JSON-RPC frames.
 * Clean shutdown on stdin EOF.
 */

import { createInterface } from "node:readline";
import { openBrainStore, type BrainStorageDriver } from "../brain/storage.js";
import { initializeBrainSchema } from "../brain/schema.js";
import { callTool, MCP_TOOLS } from "./tools.js";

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

function respondToToolCall(req: JsonRpcRequest, ctx: Parameters<typeof callTool>[2]): void {
  const name = String(req.params?.name ?? "");
  const args = (req.params?.arguments as Record<string, unknown> | undefined) ?? {};
  void callTool(name, args, ctx).then((outcome) => {
    if (outcome.ok) {
      respond(req.id ?? null, { content: [{ type: "text", text: JSON.stringify(outcome.result, null, 2) }] });
    } else {
      respond(req.id ?? null, undefined, { code: -32000, message: outcome.error });
    }
  });
}

function respondToListTools(id: JsonRpcRequest["id"]): void {
  respond(id ?? null, {
    tools: MCP_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  });
}

type MethodHandler = (req: JsonRpcRequest, ctx: Parameters<typeof callTool>[2]) => { shutdown: boolean };

const METHOD_HANDLERS: ReadonlyMap<string, MethodHandler> = new Map<string, MethodHandler>([
  [
    "initialize",
    (req) => {
      respond(req.id ?? null, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "plan-taskos", version: "1.0.0" },
      });
      return { shutdown: false };
    },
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
    (req, ctx) => {
      respondToToolCall(req, ctx);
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
      respond(req.id ?? null, {});
      return { shutdown: true };
    },
  ],
]);

function handleRequest(req: JsonRpcRequest, ctx: Parameters<typeof callTool>[2]): { shutdown: boolean } {
  const handler = METHOD_HANDLERS.get(req.method);
  if (handler) return handler(req, ctx);
  respond(req.id ?? null, undefined, { code: -32601, message: `Method not found: ${req.method}` });
  return { shutdown: false };
}

function processLine(line: string, ctx: Parameters<typeof callTool>[2], shutdown: () => Promise<void>): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    respond(null, undefined, { code: -32700, message: "Parse error" });
    return;
  }
  if (handleRequest(req, ctx).shutdown) {
    void shutdown();
  }
}

function waitForShutdown(isDone: () => boolean): Promise<void> {
  return new Promise<void>((resolve) => {
    const check = (): void => {
      if (isDone()) resolve();
      else setTimeout(check, 50);
    };
    check();
  });
}

function createShutdownHandler(
  rl: ReturnType<typeof createInterface>,
  store: BrainStorageDriver,
  markDone: () => void
): () => void {
  let shuttingDown = false;
  return () => {
    if (shuttingDown) return;
    shuttingDown = true;
    markDone();
    rl.close();
    log("stdin EOF, shutting down");
    store.close();
  };
}

function attachServerListeners(
  rl: ReturnType<typeof createInterface>,
  ctx: Parameters<typeof callTool>[2],
  shutdown: () => void
): void {
  rl.on("line", (line) => processLine(line, ctx, async () => shutdown()));
  rl.on("close", shutdown);
}

/**
 * Run the stdio JSON-RPC server until stdin EOF. Resolves after shutdown.
 */
export async function runStdioServer(options: StdioServerOptions = {}): Promise<void> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const allowWrite = options.allowWrite ?? false;
  const dbPath = options.dbPath ?? ".plan/.brain/taskos.sqlite";
  const store = options.store ?? (await openBrainStore({ dbPath }));
  initializeBrainSchema(store);
  log(`started (repoRoot=${repoRoot}, allowWrite=${allowWrite}, store=${store.mode})`);

  const rl = createInterface({ input: process.stdin, terminal: false });
  let done = false;
  const shutdown = createShutdownHandler(rl, store, () => {
    done = true;
  });

  attachServerListeners(rl, { store, repoRoot, allowWrite }, shutdown);
  await waitForShutdown(() => done && storeIsClosed(store));
}

function storeIsClosed(_store: BrainStorageDriver): boolean {
  // InMemory/Sqlite close() are synchronous; the flag is our source of truth.
  return true;
}
