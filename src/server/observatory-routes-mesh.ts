/**
 * Global Mesh HTTP routes for Observatory (`GET /api/mesh`, `POST /api/mesh/announce`, `POST /api/mesh/post`).
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  announceMeshPresence,
  listMeshPresence,
  listMeshPushTargets,
  postMeshMessage,
  readMeshMessages,
  registerMeshPushTarget,
  unregisterMeshPushTarget,
  type MeshPresenceStatus,
  type MeshPushEventKind,
  type MeshPushTargetKind,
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

export async function handleMeshPushTargets(
  url: URL,
  res: ServerResponse,
): Promise<void> {
  const agent = url.searchParams.get("agent")?.trim() || undefined;
  const targets = await listMeshPushTargets({ agent });
  sendJson(res, 200, { ok: true, count: targets.length, targets });
}

export async function handleMeshPushRegister(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(req);
  const agent = typeof body.agent === "string" ? body.agent.trim() : "";
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  if (!agent) {
    sendJson(res, 400, { ok: false, error: "AGENT_REQUIRED" });
    return;
  }
  if (!endpoint) {
    sendJson(res, 400, { ok: false, error: "ENDPOINT_REQUIRED" });
    return;
  }
  const kind: MeshPushTargetKind =
    body.kind === "antigravity-conversation" ? "antigravity-conversation" : "webhook";
  const events = Array.isArray(body.events)
    ? body.events.filter(
        (e): e is MeshPushEventKind => e === "mention" || e === "job_done" || e === "job_error",
      )
    : undefined;
  const headers: Record<string, string> = {};
  if (body.headers && typeof body.headers === "object" && !Array.isArray(body.headers)) {
    for (const [k, v] of Object.entries(body.headers)) {
      if (typeof v === "string") headers[k] = v;
    }
  }
  try {
    const target = await registerMeshPushTarget({
      targetId: typeof body.targetId === "string" ? body.targetId : undefined,
      agent,
      kind,
      endpoint,
      headers,
      events,
      allowRemote: body.allowRemote === true,
    });
    sendJson(res, 200, { ok: true, target });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sendJson(res, msg === "PUSH_TARGET_NON_LOOPBACK" ? 403 : 400, { ok: false, error: msg });
  }
}

export async function handleMeshPushUnregister(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(req);
  const targetId =
    typeof body.targetId === "string"
      ? body.targetId.trim()
      : typeof body.target_id === "string"
        ? body.target_id.trim()
        : "";
  if (!targetId) {
    sendJson(res, 400, { ok: false, error: "TARGET_ID_REQUIRED" });
    return;
  }
  const result = await unregisterMeshPushTarget(targetId);
  sendJson(res, 200, result);
}
