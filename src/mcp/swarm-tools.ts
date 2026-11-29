/**
 * MCP Swarm Tool Schemas & Handlers — Universal `/swarm` primitives for all MCP agents.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import {
  addSwarmWorker,
  getSwarmSnapshot,
  initOrTitleSwarm,
  killSwarmMember,
  monitorSwarmStalls,
  postSwarmMessage,
  readSwarmBoard,
  switchSwarmModel,
  upsertSwarmThread,
  waitSwarmBoard,
  type SwarmRole,
} from "../swarm/swarm-engine.js";

export interface SwarmMcpToolSchema {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required?: readonly string[];
  };
  readonly requiresWrite?: boolean;
}

export interface SwarmMcpContext {
  readonly store: BrainStorageDriver;
  readonly repoRoot: string;
  readonly allowWrite: boolean;
}

export type SwarmToolHandler = (args: Record<string, unknown>, ctx: SwarmMcpContext) => Promise<unknown>;

export const SWARM_MCP_TOOLS: readonly SwarmMcpToolSchema[] = [
  {
    name: "swarm_status",
    description: "Inspect universal swarm session, member states, runtime adapters, threads, and latest board head.",
    inputSchema: { type: "object", properties: { swarm_id: { type: "string" } }, required: [] },
  },
  {
    name: "swarm_read",
    description: "Read swarm blackboard messages since a sequence number or specific sequence IDs.",
    inputSchema: {
      type: "object",
      properties: {
        swarm_id: { type: "string" },
        since: { type: "number" },
        seqs: { type: "array", items: { type: "number" } },
        limit: { type: "number" },
        reader_agent: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "swarm_title",
    description: "Create or title a universal WorkGraph swarm session (requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        plan_id: { type: "string" },
        coordinator_runtime: { type: "string" },
        swarm_id: { type: "string" },
      },
      required: ["title"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_add",
    description: "Spawn or register a swarm worker/verifier/monitor onto a disjoint task and post its @brief.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        task_code: { type: "string" },
        plan_id: { type: "string" },
        role: { type: "string", enum: ["worker", "verifier", "monitor"] },
        runtime: { type: "string" },
        model: { type: "string" },
        workspace_mode: { type: "string", enum: ["inherit", "worktree"] },
        brief: { type: "string" },
        spawn: { type: "boolean" },
      },
      required: ["name"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_post",
    description: "Post a message to the universal swarm board supporting @mentions and [done] markers.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string" },
        text: { type: "string" },
        task_code: { type: "string" },
        swarm_id: { type: "string" },
      },
      required: ["agent", "text"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_wait",
    description: "Park a swarm member cleanly and wake on new board messages mentioning it or @all.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string" },
        since: { type: "number" },
        mentions_only: { type: "boolean" },
        timeout_sec: { type: "number" },
      },
      required: ["agent", "since"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_model",
    description: "Switch an active swarm member's model/tier without losing task state or history.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" }, model: { type: "string" }, reason: { type: "string" } },
      required: ["name", "model"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_thread",
    description: "Create or update an overview thread grouping swarm workers under a clear sub-goal.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        goal: { type: "string" },
        members: { type: "array", items: { type: "string" } },
      },
      required: ["id", "title"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_monitor",
    description: "Run deterministic stall detection across working swarm members and post nudge notices.",
    inputSchema: { type: "object", properties: { stall_minutes: { type: "number" } }, required: [] },
    requiresWrite: true,
  },
  {
    name: "swarm_kill",
    description: "Terminate a finished swarm worker, clean its worktree, and release its leases.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    requiresWrite: true,
  },
];

export const SWARM_TOOL_HANDLERS: Readonly<Record<string, SwarmToolHandler>> = {
  async swarm_status(args, ctx) {
    return getSwarmSnapshot(ctx.store, (args.swarm_id as string | undefined) ?? "default");
  },
  async swarm_read(args, ctx) {
    return readSwarmBoard(ctx.store, {
      swarmId: args.swarm_id as string | undefined,
      since: typeof args.since === "number" ? args.since : undefined,
      seqs: Array.isArray(args.seqs) ? (args.seqs as number[]) : undefined,
      limit: typeof args.limit === "number" ? args.limit : undefined,
      readerAgent: args.reader_agent as string | undefined,
    });
  },
  async swarm_title(args, ctx) {
    return initOrTitleSwarm(ctx.store, ctx.repoRoot, {
      title: String(args.title ?? "WorkGraph Universal Swarm"),
      planId: args.plan_id as string | undefined,
      coordinatorRuntime: args.coordinator_runtime as string | undefined,
      swarmId: args.swarm_id as string | undefined,
    });
  },
  async swarm_add(args, ctx) {
    return addSwarmWorker(ctx.store, ctx.repoRoot, {
      name: String(args.name ?? ""),
      taskCode: args.task_code as string | undefined,
      planId: args.plan_id as string | undefined,
      role: (args.role as SwarmRole | undefined) ?? "worker",
      runtime: (args.runtime as string | undefined) ?? "auto",
      model: args.model as string | undefined,
      workspaceMode: (args.workspace_mode as "inherit" | "worktree" | undefined) ?? "inherit",
      brief: args.brief as string | undefined,
      spawn: args.spawn === true,
    });
  },
  async swarm_post(args, ctx) {
    return postSwarmMessage(ctx.store, ctx.repoRoot, {
      agent: String(args.agent ?? "coordinator"),
      text: String(args.text ?? ""),
      taskCode: args.task_code as string | undefined,
      swarmId: args.swarm_id as string | undefined,
    });
  },
  async swarm_wait(args, ctx) {
    return waitSwarmBoard(ctx.store, {
      agent: String(args.agent ?? ""),
      since: Number(args.since ?? 0),
      mentionsOnly: args.mentions_only !== false,
      timeoutSec: typeof args.timeout_sec === "number" ? args.timeout_sec : 20,
    });
  },
  async swarm_model(args, ctx) {
    return switchSwarmModel(ctx.store, ctx.repoRoot, {
      name: String(args.name ?? ""),
      model: String(args.model ?? ""),
      reason: args.reason as string | undefined,
    });
  },
  async swarm_thread(args, ctx) {
    return upsertSwarmThread(ctx.store, ctx.repoRoot, {
      id: String(args.id ?? ""),
      title: String(args.title ?? ""),
      goal: String(args.goal ?? ""),
      members: Array.isArray(args.members) ? (args.members as string[]) : [],
    });
  },
  async swarm_monitor(args, ctx) {
    return monitorSwarmStalls(ctx.store, ctx.repoRoot, {
      stallMinutes: typeof args.stall_minutes === "number" ? args.stall_minutes : 15,
    });
  },
  async swarm_kill(args, ctx) {
    return killSwarmMember(ctx.store, ctx.repoRoot, { name: String(args.name ?? "") });
  },
};
