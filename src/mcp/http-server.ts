/**
 * MCP over HTTP (JSON-RPC 2.0) for the Observatory server.
 *
 * Reuses the same tool schemas (MCP_TOOLS) and handlers (callTool) as the stdio server.
 * Stateless per request; Bearer token from Authorization header passed to tool context.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { MCP_TOOLS, callTool, type ToolContext } from "./tools.js";
import { createRocksoulRegistry } from "./rocksoul-tools.js";

/** Structural subset of `http.IncomingMessage` this handler needs. */
export interface McpHttpRequest {
  readonly method?: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly url?: string;
  readonly [Symbol.asyncIterator]?: () => AsyncIterator<Buffer | string>;
}

/** Structural subset of `http.ServerResponse` this handler needs. */
export interface McpHttpResponse {
  writeHead: (status: number, headers: Record<string, string>) => void;
  end: (body: string) => void;
}

export interface McpHttpServerOptions {
  readonly repoRoot?: string;
  readonly allowWrite?: boolean;
  readonly store?: BrainStorageDriver;
  readonly includeRocksoul?: boolean;
}

const PROTOCOL_VERSION = "2025-03-26";

const ROCKSOUL_REGISTRY = createRocksoulRegistry();
const ROCKSOUL_TOOLS = ROCKSOUL_REGISTRY.registry.listTools();

export function listHttpMcpTools(includeRocksoul = true): Array<{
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
  error?: { code: number; message: string; data?: unknown };
}

function extractBearerToken(req: McpHttpRequest): string | undefined {
  const auth = req.headers["authorization"];
  if (!auth) return undefined;
  const parts = Array.isArray(auth) ? auth[0] : auth;
  const match = parts?.match(/^Bearer\s+(.+)$/i);
  return match?.[1];
}

export async function handleMcpRequest(
  req: McpHttpRequest,
  res: McpHttpResponse,
  options: McpHttpServerOptions
): Promise<void> {
  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json", Allow: "POST" });
    res.end(JSON.stringify({ error: "METHOD_NOT_ALLOWED" }));
    return;
  }

  const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!contentType.includes("application/json")) {
    res.writeHead(415, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "UNSUPPORTED_MEDIA_TYPE" }));
    return;
  }

  let body = "";
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    body += typeof chunk === "string" ? chunk : chunk.toString();
  }

  if (!body.trim()) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "EMPTY_REQUEST" }));
    return;
  }

  let json: JsonRpcRequest;
  try {
    json = JSON.parse(body);
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "INVALID_JSON" }));
    return;
  }

  if (json.jsonrpc !== "2.0") {
    sendError(res, json.id ?? null, -32600, "Invalid Request: jsonrpc must be '2.0'");
    return;
  }

  const id = json.id ?? null;
  const method = json.method;
  const params = json.params ?? {};

  // Handle core protocol methods
  if (method === "initialize") {
    sendResult(res, id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "plan-taskos-mcp", version: "1.0.0" },
    });
    return;
  }

  if (method === "notifications/initialized") {
    sendResult(res, id, {});
    return;
  }

  if (method === "ping") {
    sendResult(res, id, {});
    return;
  }

  if (method === "tools/list") {
    const includeRocksoul = options.includeRocksoul ?? true;
    sendResult(res, id, { tools: listHttpMcpTools(includeRocksoul) });
    return;
  }

  if (method === "tools/call") {
    const toolName = String(params.name ?? "");
    const args = (params.arguments as Record<string, unknown> | undefined) ?? {};

    const bearerToken = extractBearerToken(req);

    // Check if it's a Rocksoul tool
    if (ROCKSOUL_REGISTRY.registry.hasTool(toolName)) {
      const rocksoulCtx = {
        bearerToken,
        requestId: id,
      };
      try {
        const result = await ROCKSOUL_REGISTRY.registry.dispatchTool(toolName, args, rocksoulCtx);
        sendResult(res, id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      } catch (err: unknown) {
        sendError(res, id, -32000, (err as Error).message);
      }
      return;
    }

    // TaskOS tools
    const ctx: ToolContext = {
      store: options.store as BrainStorageDriver,
      repoRoot: options.repoRoot ?? process.cwd(),
      allowWrite: options.allowWrite ?? false,
    };

    const outcome = await callTool(toolName, args, ctx);

    if (outcome.ok) {
      sendResult(res, id, {
        content: [{ type: "text", text: JSON.stringify(outcome.result, null, 2) }],
      });
    } else {
      sendError(res, id, -32000, outcome.error);
    }
    return;
  }

  sendError(res, id, -32601, `Method not found: ${method}`);
}

function sendResult(res: { writeHead: (status: number, headers: Record<string, string>) => void; end: (body: string) => void }, id: number | string | null, result: unknown): void {
  const response: JsonRpcResponse = { jsonrpc: "2.0", id, result };
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(response));
}

function sendError(res: { writeHead: (status: number, headers: Record<string, string>) => void; end: (body: string) => void }, id: number | string | null, code: number, message: string): void {
  const response: JsonRpcResponse = { jsonrpc: "2.0", id, error: { code, message } };
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(response));
}
