/**
 * Unified Magpie Runner MCP Tools on `plan-taskos mcp`:
 * `swarm_agent_run`, `swarm_subswarm`, `swarm_audit_diff`, `swarm_job_status`, `swarm_job_cancel`, `swarm_models`.
 */

import { runMagpieAuditDiff } from "../swarm/magpie-audit.js";
import {
  cancelMagpieJob,
  getMagpieJobStatus,
  listMagpieModels,
  startMagpieJob,
} from "../swarm/magpie-jobs.js";
import { runMagpieAgent, type MagpieAgentRole } from "../swarm/magpie-runner.js";
import { runMagpieSubswarm, type MagpieSubswarmAgentSpec } from "../swarm/magpie-subswarm.js";
import type { SwarmMcpContext, SwarmMcpToolSchema, SwarmToolHandler } from "./swarm-tools.js";

export const MAGPIE_MCP_TOOLS: readonly SwarmMcpToolSchema[] = [
  {
    name: "swarm_agent_run",
    description:
      "Run an autonomous tool-calling Magpie worker agent inside scoped owner_files (requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        task: { type: "string" },
        role: {
          type: "string",
          enum: ["scout", "builder", "trapper", "reviewer", "taskos-ops", "git-shepherd", "ci-ops", "general"],
        },
        name: { type: "string" },
        owner_files: { type: "array", items: { type: "string" } },
        read_only: { type: "boolean" },
        model: { type: "string" },
        reasoning_effort: { type: "string" },
        max_turns: { type: "number" },
        allow_push: { type: "boolean" },
        async: { type: "boolean" },
      },
      required: ["task"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_subswarm",
    description:
      "Run a parallel wave-scheduled Magpie subswarm with topological depends_on ordering (requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        model: { type: "string" },
        max_concurrency: { type: "number" },
        allow_push: { type: "boolean" },
        async: { type: "boolean" },
        agents: { type: "array", items: { type: "object" } },
      },
      required: ["agents"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_audit_diff",
    description:
      "Run a read-only Hostile Prosecutor audit over tracked git diffs, untracked files, and context_files.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        git_ref: { type: "string" },
        paths: { type: "array", items: { type: "string" } },
        context_files: { type: "array", items: { type: "string" } },
        focus: { type: "string" },
        model: { type: "string" },
        reasoning_effort: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "swarm_job_status",
    description: "Inspect status, progress log, and result of an async swarm_agent_run / swarm_subswarm job.",
    inputSchema: {
      type: "object",
      properties: { job_id: { type: "string" }, tail_lines: { type: "number" } },
      required: [],
    },
  },
  {
    name: "swarm_job_wait",
    description: "Block with zero LLM tokens until a running Magpie background job finishes or timeout_sec elapses.",
    inputSchema: {
      type: "object",
      properties: {
        job_id: { type: "string" },
        timeout_sec: { type: "number" },
        interval_ms: { type: "number" },
        tail_lines: { type: "number" },
      },
      required: ["job_id"],
    },
  },
  {
    name: "swarm_job_cancel",
    description: "Cancel a running async Magpie swarm job (requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: { job_id: { type: "string" } },
      required: ["job_id"],
    },
    requiresWrite: true,
  },
  {
    name: "swarm_models",
    description: "List live routing groups and models from local Magpie Router (127.0.0.1:3425/v1).",
    inputSchema: {
      type: "object",
      properties: { base_url: { type: "string" } },
      required: [],
    },
  },
];

export const MAGPIE_TOOL_HANDLERS: Readonly<Record<string, SwarmToolHandler>> = {
  async swarm_agent_run(args, ctx: SwarmMcpContext) {
    const cwd = String(args.cwd ?? ctx.repoRoot);
    const task = String(args.task ?? "").trim();
    if (!task) throw new Error("swarm_agent_run requires non-empty 'task'");

    const execOpts = {
      cwd,
      task,
      role: (args.role as MagpieAgentRole | undefined) ?? "general",
      name: typeof args.name === "string" ? args.name : "magpie-agent",
      owner_files: Array.isArray(args.owner_files) ? args.owner_files.map(String) : undefined,
      read_only: typeof args.read_only === "boolean" ? args.read_only : undefined,
      model: typeof args.model === "string" ? args.model : undefined,
      reasoning_effort: typeof args.reasoning_effort === "string" ? args.reasoning_effort : undefined,
      max_turns: typeof args.max_turns === "number" ? args.max_turns : undefined,
      allow_push: args.allow_push === true,
    };

    if (args.async === true) {
      return startMagpieJob({
        label: `agent:${execOpts.name}(${execOpts.role})`,
        fn: ({ signal, log }) => runMagpieAgent({ ...execOpts, signal, onProgress: log }),
      });
    }
    return runMagpieAgent(execOpts);
  },

  async swarm_subswarm(args, ctx: SwarmMcpContext) {
    const cwd = String(args.cwd ?? ctx.repoRoot);
    const agents = Array.isArray(args.agents) ? (args.agents as MagpieSubswarmAgentSpec[]) : [];
    if (agents.length === 0) throw new Error("swarm_subswarm requires non-empty 'agents' array");

    const execOpts = {
      cwd,
      model: typeof args.model === "string" ? args.model : undefined,
      max_concurrency: typeof args.max_concurrency === "number" ? args.max_concurrency : undefined,
      allow_push: args.allow_push === true,
      agents,
    };

    if (args.async === true) {
      return startMagpieJob({
        label: `subswarm:${agents.map((a) => a.name).join(",")}`,
        fn: ({ signal, log }) => runMagpieSubswarm({ ...execOpts, signal, onProgress: log }),
      });
    }
    return runMagpieSubswarm(execOpts);
  },

  async swarm_audit_diff(args, ctx: SwarmMcpContext) {
    const verdict = await runMagpieAuditDiff({
      cwd: String(args.cwd ?? ctx.repoRoot),
      git_ref: typeof args.git_ref === "string" ? args.git_ref : undefined,
      paths: Array.isArray(args.paths) ? args.paths.map(String) : undefined,
      context_files: Array.isArray(args.context_files) ? args.context_files.map(String) : undefined,
      focus: typeof args.focus === "string" ? args.focus : undefined,
      model: typeof args.model === "string" ? args.model : undefined,
      reasoning_effort: typeof args.reasoning_effort === "string" ? args.reasoning_effort : undefined,
    });
    return { verdict };
  },

  async swarm_job_status(args) {
    return getMagpieJobStatus(
      typeof args.job_id === "string" ? args.job_id : undefined,
      typeof args.tail_lines === "number" ? args.tail_lines : 20,
    );
  },

  async swarm_job_wait(args) {
    const jobId = String(args.job_id ?? "").trim();
    if (!jobId) throw new Error("swarm_job_wait requires non-empty 'job_id'");
    const timeoutMs = Math.min(Math.max(Number(args.timeout_sec ?? 30), 0.1), 300) * 1000;
    const intervalMs = Math.min(Math.max(Number(args.interval_ms ?? 250), 25), 5000);
    const tailLines = typeof args.tail_lines === "number" ? args.tail_lines : 20;

    const deadline = Date.now() + timeoutMs;
    while (true) {
      const snap = getMagpieJobStatus(jobId, tailLines);
      if (snap.error_code === "JOB_NOT_FOUND") {
        return { ...snap, timedOut: false };
      }
      if (snap.status && snap.status !== "running") {
        return { ...snap, timedOut: false };
      }
      if (Date.now() >= deadline) {
        return { ...snap, timedOut: true };
      }
      await new Promise((r) => setTimeout(r, Math.min(intervalMs, Math.max(10, deadline - Date.now()))));
    }
  },

  async swarm_job_cancel(args) {
    return cancelMagpieJob(String(args.job_id ?? ""));
  },

  async swarm_models(args) {
    return listMagpieModels({
      baseUrl: typeof args.base_url === "string" ? args.base_url : undefined,
    });
  },
};
