/**
 * Shared HTTP plumbing for the Observatory server: JSON responses, body parsing,
 * static UI serving, and the mutable server state contract.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { BrainStorageDriver } from "../brain/storage.js";
import type { WorkspaceRegistry } from "./workspace-registry.js";
import type { WatchdogStatus, WatchdogTickResult } from "./watchdog.js";
import type { TaskosSyncSchedulerStatus, TaskosSyncSchedulerTickResult } from "../sync/scheduler.js";
import { EMBEDDED_UI_ASSETS } from "./generated/embedded-ui.js";

export class HttpRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const trimmed = hostHeader.trim().toLowerCase();
  const hostOnly = trimmed.startsWith("[")
    ? trimmed.slice(0, trimmed.indexOf("]") + 1)
    : trimmed.split(":")[0] ?? "";
  return hostOnly === "127.0.0.1" || hostOnly === "localhost" || hostOnly === "[::1]";
}

export function isSameOriginRequest(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    const originHost = parsedOrigin.hostname.toLowerCase();
    if (originHost !== "127.0.0.1" && originHost !== "localhost" && originHost !== "::1" && originHost !== "[::1]") {
      return false;
    }
    const hostHeader = req.headers.host;
    if (!hostHeader) return true;
    return parsedOrigin.host.toLowerCase() === hostHeader.trim().toLowerCase();
  } catch {
    return false;
  }
}

export interface MutableServerState {
  repoRoot: string;
  store: BrainStorageDriver;
  ownsStore: boolean;
  registry: WorkspaceRegistry;
}

export interface RouteContext {
  readonly state: MutableServerState;
  readonly sseClients: Set<ServerResponse>;
  readonly broadcast: () => Promise<void>;
  readonly resetDelta?: () => void;
  readonly registryPath?: string;
  readonly uiDistDir: string;
  readonly getWatchdogStatus?: () => WatchdogStatus;
  readonly runWatchdogNow?: () => Promise<WatchdogTickResult>;
  readonly getSchedulerStatus?: () => TaskosSyncSchedulerStatus;
  readonly runSchedulerNow?: () => Promise<TaskosSyncSchedulerTickResult>;
}

export type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: RouteContext
) => Promise<void> | void;

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

const CSP_HEADER =
  "default-src 'self'; " +
  "img-src 'self' data:; " +
  "style-src 'self' 'unsafe-inline'; " +
  "font-src 'self' data:; " +
  "connect-src 'self'; " +
  "frame-ancestors 'none'; " +
  "base-uri 'self'";

const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": CSP_HEADER,
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
};

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
  });
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > 256 * 1024) {
      req.destroy();
      throw new HttpRequestError(413, "REQUEST_TOO_LARGE");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpRequestError(400, "INVALID_JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpRequestError(400, "JSON_OBJECT_REQUIRED");
  }
  return parsed as Record<string, unknown>;
}

function serveFromDisk(normalized: string, res: ServerResponse, uiDistDir: string): boolean {
  const resolvedRoot = resolve(uiDistDir);
  const filePath = resolve(resolvedRoot, `.${normalized}`);
  const rel = relative(resolvedRoot, filePath);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || !existsSync(filePath)) return false;
  try {
    if (!statSync(filePath).isFile()) return false;
  } catch {
    return false;
  }
  const mime = MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": mime, ...STATIC_SECURITY_HEADERS });
  res.end(readFileSync(filePath));
  return true;
}

export function serveStaticUi(pathname: string, res: ServerResponse, uiDistDir?: string): void {
  const normalized = pathname === "/" ? "/index.html" : pathname;
  if (normalized.includes("..")) {
    sendJson(res, 400, { error: "INVALID_PATH" });
    return;
  }
  if (uiDistDir && existsSync(uiDistDir) && serveFromDisk(normalized, res, uiDistDir)) return;

  const asset = EMBEDDED_UI_ASSETS[normalized] ?? EMBEDDED_UI_ASSETS["/index.html"];
  if (asset) {
    res.writeHead(200, { "content-type": asset.mime, ...STATIC_SECURITY_HEADERS });
    res.end(Buffer.from(asset.base64, "base64"));
    return;
  }
  const fallback =
    "<!doctype html><html><body><h1>TaskOS Observatory</h1>" +
    "<p>API active at /api/snapshot</p></body></html>";
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...STATIC_SECURITY_HEADERS });
  res.end(fallback);
}
