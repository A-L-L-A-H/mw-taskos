/**
 * Global Mesh HTTP routes for Observatory (`GET /api/mesh`, `POST /api/mesh/announce`, `POST /api/mesh/post`).
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  announceMeshPresence,
  listMeshPresence,
  postMeshMessage,
  readMeshMessages,
  type MeshPresenceStatus,
} from "../mesh/index.js";
import { readJsonBody, sendJson, type MutableServerState } from "./observatory-http.js";

type Broadcast = () => Promise<void>;

export async function handleMeshSnapshot(
  url: URL,
  res: ServerResponse,
): Promise<void> {
  const channel = url.searchParams.get("channel") ?? "*";
  const since = Number(url.searchParams.get("since") ?? "0") || 0;
  const limit = Number(url.searchParams.get("limit") ?? "40") || 40;
  const includeStale = url.searchParams.get("includeStale") === "true";

  const [presence, feed] = await Promise.all([
    listMeshPresence({ includeStale }),
    readMeshMessages({ channel, since, limit }),
  ]);

  sendJson(res, 200, {
    ok: true,
    presence,
    messages: feed.messages,
    head: feed.head,
  });
}

export async function handleMeshAnnounce(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast,
): Promise<void> {
  const body = await readJsonBody(req);
  const agent = typeof body.agent === "string" && body.agent.trim() ? body.agent.trim() : "";
  if (!agent) {
    sendJson(res, 400, { ok: false, error: "AGENT_REQUIRED" });
    return;
  }
  const repoRoot =
    typeof body.repoRoot === "string" && body.repoRoot.trim() ? body.repoRoot.trim() : state.repoRoot;
  const sessionId =
    typeof body.sessionId === "string" && body.sessionId.trim()
      ? body.sessionId.trim()
      : `${agent}:${repoRoot}`;

  const presence = await announceMeshPresence({
    sessionId,
    agent,
    runtime: typeof body.runtime === "string" ? body.runtime : "http",
    repoRoot,
    branch: typeof body.branch === "string" ? body.branch : "",
    status: (typeof body.status === "string" ? body.status : "working") as MeshPresenceStatus,
    activeFiles: Array.isArray(body.activeFiles) ? body.activeFiles.map(String) : [],
    taskUrn: typeof body.taskUrn === "string" ? body.taskUrn : "",
  });

  await broadcast();
  sendJson(res, 200, { ok: true, presence });
}

export async function handleMeshPost(
  req: IncomingMessage,
  res: ServerResponse,
  state: MutableServerState,
  broadcast: Broadcast,
): Promise<void> {
  const body = await readJsonBody(req);
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    sendJson(res, 400, { ok: false, error: "TEXT_REQUIRED" });
    return;
  }
  const fromAgent =
    typeof body.fromAgent === "string" && body.fromAgent.trim() ? body.fromAgent.trim() : "agent";
  const fromRepo =
    typeof body.fromRepo === "string" && body.fromRepo.trim()
      ? body.fromRepo.trim()
      : state.repoRoot;
  const fromSession =
    typeof body.fromSession === "string" && body.fromSession.trim()
      ? body.fromSession.trim()
      : `${fromAgent}:${fromRepo}`;

  const message = await postMeshMessage({
    channel: typeof body.channel === "string" ? body.channel : "global",
    fromSession,
    fromAgent,
    fromRepo,
    text,
  });

  await broadcast();
  sendJson(res, 200, { ok: true, message });
}
