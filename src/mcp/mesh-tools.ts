/**
 * Global Cross-Project Mesh MCP Tools (`mesh_announce`, `mesh_who`, `mesh_post`, `mesh_read`).
 */

import { basename } from "node:path";
import {
  announceMeshPresence,
  listMeshPresence,
  postMeshMessage,
  readMeshMessages,
  type MeshPresenceStatus,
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
};
