/**
 * Mesh Relay server.
 *
 * Serves the shared Mesh state over HTTP so agents on different devices can
 * coordinate through one authoritative relay. The data shape matches
 * `src/mesh/mesh-store.ts`; the relay only adds a `relay_claims` table and a
 * token gate. Loopback by default (ADR-005); a deployment sets HOST=0.0.0.0
 * behind a TLS-terminating proxy and a token from `TASKOS_RELAY_TOKEN`.
 */

import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { NodeSqliteBrainStore } from "../brain/sqlite-store.js";
import { hasValidTaskOsToken, isMutatingMethod } from "../server/observatory-http.js";
import { withMeshStore } from "../mesh/mesh-store.js";
import { handleRelayRoute } from "./routes.js";
import { startRelayReaper } from "./lease.js";
import type { RelayHandle, RelayOptions } from "./types.js";

export const RELAY_CLAIMS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS relay_claims (
    claim_id     TEXT PRIMARY KEY,
    task_urn     TEXT NOT NULL UNIQUE,
    agent        TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    owner_files  TEXT NOT NULL DEFAULT '[]',
    claimed_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_relay_claims_expires ON relay_claims(expires_at);
`;

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

/**
 * Loopback requests are trusted when no token is configured; any non-loopback
 * request always needs a token. When a token is configured, both need it.
 */
export function requiresToken(host: string, token: string | undefined): boolean {
  if (token && token.trim().length > 0) return isMutatingMethod("POST");
  return !isLoopbackHost(host);
}

export function verifyRelayToken(token: string, expected: string): boolean {
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function ensureRelaySchema(dbPath: string): Promise<void> {
  await withMeshStore((store) => {
    store.exec(RELAY_CLAIMS_SCHEMA);
  }, dbPath);
}

export async function startRelayServer(options: RelayOptions): Promise<RelayHandle> {
  await ensureRelaySchema(options.dbPath);
  const store = new NodeSqliteBrainStore(options.dbPath);
  await store.ensureDb();

  const reaper = startRelayReaper(store, options.reapIntervalMs);

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://relay.local");
    const method = (req.method ?? "GET").toUpperCase();

    if (url.pathname === "/healthz") {
      sendJson(res, 200, { ok: true, service: "mesh-relay" });
      return;
    }

    const mutating = isMutatingMethod(method);
    if (mutating && options.token && !hasValidTaskOsToken(req, options.token)) {
      sendJson(res, 401, { error: "UNAUTHORIZED" });
      return;
    }
    if (mutating && !options.token && !isLoopbackRequest(req)) {
      sendJson(res, 403, { error: "TOKEN_REQUIRED_FOR_REMOTE" });
      return;
    }

    void handleRelayRoute(req, res, url, store, options)
      .then((handled) => {
        if (!handled) sendJson(res, 404, { error: "NOT_FOUND" });
      })
      .catch((err: Error) => {
        if (!res.headersSent) sendJson(res, 500, { error: err.message });
      });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port, options.host, () => resolveListen());
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : options.port;

  return {
    port,
    url: `http://${options.host}:${port}`,
    token: options.token,
    allowRemotePush: options.allowRemotePush,
    close: async () => {
      reaper.stop();
      store.close();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

function isLoopbackRequest(req: IncomingMessage): boolean {
  const remote = req.socket.remoteAddress ?? "";
  return (
    remote === "127.0.0.1" ||
    remote === "::1" ||
    remote === "::ffff:127.0.0.1" ||
    remote === ""
  );
}

export type { RelayHandle, RelayOptions } from "./types.js";
