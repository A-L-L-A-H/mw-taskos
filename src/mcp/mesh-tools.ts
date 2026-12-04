/**
 * Global Cross-Project Mesh MCP Tools (`mesh_announce`, `mesh_who`, `mesh_post`, `mesh_read`).
 */

import { basename } from "node:path";
import {
  announceMeshPresence,
  listMeshPresence,
  listMeshPushTargets,
  postMeshMessage,
  readMeshMessages,
  registerMeshPushTarget,
  type MeshPresenceStatus,
  type MeshPushEventKind,
  type MeshPushTargetKind,
} from "../mesh/index.js";
import type { SwarmMcpContext, SwarmMcpToolSchema, SwarmToolHandler } from "./swarm-tools.js";

export const MESH_MCP_TOOLS: readonly SwarmMcpToolSchema[] = [
  {
    name: "mesh_announce",
    description:
      "Register or update this agent session's live presence and active file locks on the Global Cross-Project Mesh.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        agent: { type: "string" },
        runtime: { type: "string" },
        repo_root: { type: "string" },
        branch: { type: "string" },
        status: { type: "string", enum: ["working", "idle", "waiting", "offline"] },
        active_files: { type: "array", items: { type: "string" } },
        task_urn: { type: "string" },
      },
      required: ["agent"],
    },
    requiresWrite: true,
  },
  {
    name: "mesh_who",
    description:
      "List active coding-agent sessions and locked files across all repositories on the Global Mesh.",
    inputSchema: {
      type: "object",
      properties: {
        repo_filter: { type: "string" },
        include_stale: { type: "boolean" },
        stale_minutes: { type: "number" },
      },
      required: [],
    },
  },
  {
    name: "mesh_post",
    description:
      "Post a cross-project message or @mention handoff to a Global Mesh channel (#global, #<repo>, etc.).",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string", description: "Channel name (default 'global', or '#<repo>')." },
        from_session: { type: "string" },
        from_agent: { type: "string" },
        from_repo: { type: "string" },
        text: { type: "string" },
      },
      required: ["from_agent", "text"],
    },
    requiresWrite: true,
  },
  {
    name: "mesh_read",
    description: "Read Global Mesh messages across one channel or all channels ('*').",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string", description: "Channel name or '*' for all channels (default '*')." },
        since: { type: "number" },
        mentions_for: { type: "string" },
        limit: { type: "number" },
      },
      required: [],
    },
  },
  {
    name: "mesh_wait",
    description:
      "Block with zero LLM token consumption until a matching Global Mesh message arrives or timeout_sec elapses.",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        since: { type: "number" },
        mentions_for: { type: "string" },
        timeout_sec: { type: "number" },
        interval_ms: { type: "number" },
        mesh_db_path: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "mesh_push_register",
    description:
      "Register a Layer 2 loopback webhook or Antigravity ConversationService push wakeup target (requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        target_id: { type: "string" },
        agent: { type: "string" },
        kind: { type: "string", enum: ["webhook", "antigravity-conversation"] },
        endpoint: { type: "string" },
        headers: { type: "object" },
        events: { type: "array", items: { type: "string" } },
        mesh_db_path: { type: "string" },
      },
      required: ["agent", "endpoint"],
    },
    requiresWrite: true,
  },
  {
    name: "mesh_push_list",
    description: "List Layer 2 push wakeup targets registered on the Global Mesh.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string" },
        mesh_db_path: { type: "string" },
      },
      required: [],
    },
  },
];

export const MESH_TOOL_HANDLERS: Readonly<Record<string, SwarmToolHandler>> = {
  async mesh_announce(args, ctx: SwarmMcpContext) {
    const repoRoot = String(args.repo_root ?? ctx.repoRoot);
    const agent = String(args.agent ?? "agent").trim() || "agent";
    const sessionId = String(args.session_id ?? `${agent}:${basename(repoRoot)}`);
    return announceMeshPresence({
      sessionId,
      agent,
      runtime: typeof args.runtime === "string" ? args.runtime : "mcp",
      repoRoot,
      branch: typeof args.branch === "string" ? args.branch : "",
      status: (typeof args.status === "string" ? args.status : "working") as MeshPresenceStatus,
      activeFiles: Array.isArray(args.active_files) ? args.active_files.map(String) : [],
      taskUrn: typeof args.task_urn === "string" ? args.task_urn : "",
    });
  },

  async mesh_who(args) {
    const presence = await listMeshPresence({
      repoFilter: typeof args.repo_filter === "string" ? args.repo_filter : undefined,
      includeStale: args.include_stale === true,
      staleMinutes: typeof args.stale_minutes === "number" ? args.stale_minutes : undefined,
    });
    return { count: presence.length, presence };
  },

  async mesh_post(args, ctx: SwarmMcpContext) {
    const fromAgent = String(args.from_agent ?? "agent").trim() || "agent";
    const fromRepo = String(args.from_repo ?? basename(ctx.repoRoot)).trim() || "repo";
    const fromSession = String(args.from_session ?? `${fromAgent}:${fromRepo}`);
    const text = String(args.text ?? "").trim();
    if (!text) throw new Error("mesh_post requires non-empty 'text'");
    return postMeshMessage({
      channel: typeof args.channel === "string" ? args.channel : "global",
      fromSession,
      fromAgent,
      fromRepo,
      text,
    });
  },

  async mesh_read(args) {
    return readMeshMessages({
      channel: typeof args.channel === "string" ? args.channel : "*",
      since: typeof args.since === "number" ? args.since : 0,
      mentionsFor: typeof args.mentions_for === "string" ? args.mentions_for : undefined,
      limit: typeof args.limit === "number" ? args.limit : 30,
    });
  },

  async mesh_wait(args) {
    const channel = typeof args.channel === "string" ? args.channel : "*";
    const since = Math.max(0, Number(args.since ?? 0));
    const mentionsFor = typeof args.mentions_for === "string" ? args.mentions_for : undefined;
    const timeoutMs = Math.min(Math.max(Number(args.timeout_sec ?? 30), 0.1), 300) * 1000;
    const intervalMs = Math.min(Math.max(Number(args.interval_ms ?? 500), 50), 5000);
    const meshDbPath = typeof args.mesh_db_path === "string" ? args.mesh_db_path : undefined;

    const deadline = Date.now() + timeoutMs;
    while (true) {
      const feed = await readMeshMessages({ channel, since, mentionsFor, limit: 50, meshDbPath });
      if (feed.messages.length > 0) {
        return { ok: true, timedOut: false, messages: feed.messages, head: feed.head };
      }
      if (Date.now() >= deadline) {
        return { ok: true, timedOut: true, messages: [], head: feed.head };
      }
      await new Promise((r) => setTimeout(r, Math.min(intervalMs, Math.max(10, deadline - Date.now()))));
    }
  },

  async mesh_push_register(args) {
    const agent = String(args.agent ?? "").trim();
    const endpoint = String(args.endpoint ?? "").trim();
    const kind: MeshPushTargetKind =
      args.kind === "antigravity-conversation" ? "antigravity-conversation" : "webhook";
    const headers: Record<string, string> = {};
    if (args.headers && typeof args.headers === "object" && !Array.isArray(args.headers)) {
      for (const [k, v] of Object.entries(args.headers)) {
        if (typeof v === "string") headers[k] = v;
      }
    }
    const events = Array.isArray(args.events)
      ? args.events.filter(
          (e): e is MeshPushEventKind => e === "mention" || e === "job_done" || e === "job_error",
        )
      : undefined;
    return registerMeshPushTarget(
      {
        targetId: typeof args.target_id === "string" ? args.target_id : undefined,
        agent,
        kind,
        endpoint,
        headers,
        events,
      },
      typeof args.mesh_db_path === "string" ? args.mesh_db_path : undefined,
    );
  },

  async mesh_push_list(args) {
    const targets = await listMeshPushTargets({
      agent: typeof args.agent === "string" ? args.agent : undefined,
      meshDbPath: typeof args.mesh_db_path === "string" ? args.mesh_db_path : undefined,
    });
    return { count: targets.length, targets };
  },
};
