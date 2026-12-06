/**
 * T31a — Standalone MCP Tool Handlers.
 *
 * Typed MCP tool schemas + handlers over `BrainStorageDriver` + `repoRoot`.
 * Read tools are always available; controlled write tools are enabled only
 * when `--allow-write` is passed (read-only by default).
 *
 * Read: plan_list, plan_dag, plan_next, plan_recall, plan_impact, plan_graph
 * Write: plan_claim, plan_verify, plan_complete, plan_fail, plan_sync
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { discoverPlans, loadPlanBundle } from "../core/loader.js";
import { matchesTaskIdentifier } from "../core/urn.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../core/dag.js";
import { compileCognitiveMicroBrief } from "../runner/brief-compiler.js";
import { hybridRecall } from "../brain/hybrid-recall.js";
import { queryBlastRadiusImpact, exportSubgraph } from "../brain/knowledge-graph.js";
import { claimTaskLease, releaseTaskLease } from "../runner/lease-manager.js";
import { captureBaselineDirtyFiles } from "../runner/scope-gate.js";
import { completeMicroTask, recordMicroTaskFailure } from "../runner/proof-runner.js";
import { executeVerifyCommands } from "../runner/scope-gate.js";
import { runNonRemSleepConsolidation } from "../brain/episodic-memory.js";
import { SWARM_MCP_TOOLS, SWARM_TOOL_HANDLERS } from "./swarm-tools.js";
import { MESH_MCP_TOOLS, MESH_TOOL_HANDLERS } from "./mesh-tools.js";
import { MAGPIE_MCP_TOOLS, MAGPIE_TOOL_HANDLERS } from "./magpie-tools.js";
import type { LoadedPlanBundle, PlanTaskIR } from "../core/types.js";
import { reconcilePlan } from "../reconciliation/index.js";

export interface ToolContext {
  readonly store: BrainStorageDriver;
  readonly repoRoot: string;
  readonly allowWrite: boolean;
}

export interface McpToolSchema {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required?: readonly string[];
  };
  readonly requiresWrite?: boolean;
}

export const MCP_TOOLS: readonly McpToolSchema[] = [
  {
    name: "plan_list",
    description: "List all plans under .plan/ with per-wave task progress counts.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "plan_dag",
    description: "Return the DAG stats for a plan: wave counts, ready/active/blocked, and Boss Critical Path.",
    inputSchema: {
      type: "object",
      properties: { plan_id: { type: "string", description: "Plan ID (defaults to the first discovered plan)" } },
      required: [],
    },
  },
  {
    name: "plan_next",
    description: "Compile the O(1) Cognitive Micro-Brief for the next ready task of a plan.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        max_parallel: { type: "number", description: "Disjoint frontier size (default 4)" },
      },
      required: [],
    },
  },
  {
    name: "plan_recall",
    description: "Hybrid BM25 (+optional Ollama) semantic recall over the Cognitive Brain.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language query" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "plan_impact",
    description: "Compute the 2-hop blast radius of a file path or task URN from the Brain knowledge graph.",
    inputSchema: {
      type: "object",
      properties: { target: { type: "string", description: "Repo-relative file path or task URN" } },
      required: ["target"],
    },
  },
  {
    name: "plan_reconcile",
    description: "Read-only authority and projection reconciliation for a canonical plan.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        targets: { type: "array", items: { type: "string" } },
      },
      required: ["plan_id"],
    },
  },
  {
    name: "plan_graph",
    description: "Export a knowledge-graph subgraph (nodes + edges) as JSON.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        center_urn: { type: "string" },
        max_hops: { type: "number" },
      },
      required: [],
    },
  },
  {
    name: "plan_claim",
    description: "Claim a task lease (controlled write; requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string" },
        plan_id: { type: "string" },
        agent_runtime: { type: "string" },
        session_id: { type: "string" },
      },
      required: ["task_id"],
    },
    requiresWrite: true,
  },
  {
    name: "plan_verify",
    description: "Run the verify commands of a task and report results.",
    inputSchema: {
      type: "object",
      properties: { task_id: { type: "string" }, plan_id: { type: "string" } },
      required: ["task_id"],
    },
    requiresWrite: true,
  },
  {
    name: "plan_complete",
    description: "Mark a task complete with proof sealing (controlled write; requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string" },
        plan_id: { type: "string" },
        agent_runtime: { type: "string" },
        session_id: { type: "string" },
        commit: { type: "boolean" },
      },
      required: ["task_id", "session_id"],
    },
    requiresWrite: true,
  },
  {
    name: "plan_fail",
    description: "Record a task failure with reason (controlled write; requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: { task_id: { type: "string" }, plan_id: { type: "string" }, reason: { type: "string" } },
      required: ["task_id", "reason"],
    },
    requiresWrite: true,
  },
  {
    name: "plan_sync",
    description:
      "Run Non-REM sleep consolidation and report invariant proposals (controlled write; requires --allow-write).",
    inputSchema: { type: "object", properties: {}, required: [] },
    requiresWrite: true,
  },
  ...SWARM_MCP_TOOLS,
  ...MESH_MCP_TOOLS,
  ...MAGPIE_MCP_TOOLS,
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function resolveBundle(repoRoot: string, planId?: string): Promise<LoadedPlanBundle | null> {
  if (planId) {
    return loadPlanBundle(repoRoot, planId);
  }
  const plans = await discoverPlans(repoRoot);
  return plans[0] ?? null;
}

function allTasks(bundle: LoadedPlanBundle): PlanTaskIR[] {
  return bundle.waves.flatMap((w) => w.tasks);
}

function textResult(payload: unknown): { content: [{ type: "text"; text: string }] } {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export type ToolHandler = (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;

export const TOOL_HANDLERS: Readonly<Record<string, ToolHandler>> = {
  async plan_list(_args, ctx) {
    const plans = await discoverPlans(ctx.repoRoot);
    return plans.map((bundle) => {
      const total = allTasks(bundle).length;
      const done = allTasks(bundle).filter(
        (t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped"
      ).length;
      return {
        plan_id: bundle.manifest.plan_id,
        title: bundle.manifest.title,
        format: bundle.format,
        waves: bundle.waves.length,
        tasks: { total, done },
        source_path: bundle.source_path,
      };
    });
  },

  async plan_dag(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const dag = buildWorkGraphDag(allTasks(bundle));
    const byState = { ready: 0, active: 0, blocked: 0, done: 0, skipped: 0 };
    for (const node of dag.nodes) {
      byState[node.state] = (byState[node.state] ?? 0) + 1;
    }
    return {
      plan_id: bundle.manifest.plan_id,
      waves: bundle.waves.map((w) => ({
        wave_id: w.wave_id,
        title: w.title,
        tasks: w.tasks.length,
        done: w.tasks.filter((t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped").length,
      })),
      states: byState,
      critical_path: dag.criticalPathIds,
      cycles: dag.cycles,
    };
  },

  async plan_next(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const maxParallel = (args.max_parallel as number | undefined) ?? 4;
    const dag = buildWorkGraphDag(allTasks(bundle));
    const frontier = selectDisjointFrontier(dag, maxParallel);
    const next = frontier[0];
    if (!next) return { ready: false, reason: "no ready task in frontier" };
    const brief = compileCognitiveMicroBrief(ctx.store, bundle, next.code);
    return { ready: true, frontier: frontier.map((n) => n.code), brief };
  },

  async plan_recall(args, ctx) {
    const result = await hybridRecall(ctx.store, {
      query: String(args.query ?? ""),
      limit: (args.limit as number | undefined) ?? 8,
    });
    return result;
  },

  async plan_impact(args, ctx) {
    const target = String(args.target ?? "");
    if (!target) throw new Error("plan_impact requires 'target'");
    return queryBlastRadiusImpact(ctx.store, target);
  },

  async plan_reconcile(args, ctx) {
    return reconcilePlan(ctx.repoRoot, String(args.plan_id), {
      targets: Array.isArray(args.targets) ? args.targets.map(String) : undefined,
    });
  },

  async plan_graph(args, ctx) {
    return exportSubgraph(ctx.store, {
      planId: args.plan_id as string | undefined,
      centerUrn: args.center_urn as string | undefined,
      maxHops: args.max_hops as number | undefined,
    });
  },

  async plan_claim(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const task = allTasks(bundle).find((t) => matchesTaskIdentifier(t, String(args.task_id ?? "")));
    if (!task) throw new Error(`Task not found: ${args.task_id}`);
    const targetPaths = [...task.governance.owner_files, ...(task.governance.owner_globs ?? [])];
    const baselineDirtyFiles = await captureBaselineDirtyFiles(ctx.repoRoot, { targetPaths });
    return claimTaskLease(ctx.store, {
      taskUrn: task.urn,
      agentRuntime: (args.agent_runtime as string | undefined) ?? "mcp",
      sessionId: (args.session_id as string | undefined) ?? `mcp-${Date.now()}`,
      modelTier: task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier,
      repoRoot: ctx.repoRoot,
      baselineDirtyFiles,
    });
  },

  async plan_verify(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const task = allTasks(bundle).find((t) => matchesTaskIdentifier(t, String(args.task_id ?? "")));
    if (!task) throw new Error(`Task not found: ${args.task_id}`);
    const results = await executeVerifyCommands(
      task.verification.commands.map((c) => ({
        cmd: c.cmd,
        ...(c.cwd !== undefined ? { cwd: c.cwd } : {}),
        expectedExitCode: c.expected_exit_code ?? 0,
        ...(c.expected_output !== undefined ? { expectedOutput: c.expected_output } : {}),
      })),
      { cwd: ctx.repoRoot }
    );
    const ok = results.every((r, i) => {
      const expected = task.verification.commands[i]?.expected_exit_code ?? 0;
      return r.exitCode === expected;
    });
    return {
      ok,
      task_id: task.code,
      verify_commands: task.verification.commands,
      results,
    };
  },

  async plan_complete(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const task = allTasks(bundle).find((t) => matchesTaskIdentifier(t, String(args.task_id ?? "")));
    if (!task) throw new Error(`Task not found: ${args.task_id}`);
    return completeMicroTask(ctx.store, ctx.repoRoot, bundle.manifest.plan_id, task.code, {
      sessionId: String(args.session_id ?? "mcp"),
      agentRuntime: (args.agent_runtime as string | undefined) ?? "mcp",
      autoCommit: args.commit === true,
      requireCleanScope: bundle.manifest.execution_policy.require_clean_scope,
    });
  },

  async plan_fail(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const task = allTasks(bundle).find((t) => matchesTaskIdentifier(t, String(args.task_id ?? "")));
    if (!task) throw new Error(`Task not found: ${args.task_id}`);
    await recordMicroTaskFailure(ctx.store, ctx.repoRoot, bundle.manifest.plan_id, task.code, {
      taskCode: task.code,
      planId: bundle.manifest.plan_id,
      verifyResults: [],
      scopeCheck: { ok: false, ownedChanged: [], outOfScopeFiles: [] },
      attemptNumber: task.lifecycle.attempts + 1,
      reason: typeof args.reason === "string" ? args.reason : undefined,
    });
    return { ok: true, task_id: task.code };
  },

  async plan_sync(_args, ctx) {
    return runNonRemSleepConsolidation(ctx.store);
  },
  ...SWARM_TOOL_HANDLERS,
  ...MESH_TOOL_HANDLERS,
  ...MAGPIE_TOOL_HANDLERS,
};

/**
 * Dispatch a tools/call request. Write tools are rejected when the server was
 * not started with --allow-write.
 */
import * as Ajv2020Namespace from "ajv/dist/2020.js";

type AjvValidateFn = ((data: unknown) => boolean) & {
  errors?: Array<{ instancePath?: string; message?: string }>;
};

function unwrapCallable<T>(mod: unknown, namedKey?: string): T {
  let current: unknown = mod;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof current === "function") return current as T;
    if (!current || typeof current !== "object") break;
    const record = current as Record<string, unknown>;
    if (namedKey && typeof record[namedKey] === "function") {
      return record[namedKey] as T;
    }
    if ("default" in record && record.default !== undefined) {
      current = record.default;
      continue;
    }
    break;
  }
  return current as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Ajv2020Class = unwrapCallable<new (opts?: Record<string, unknown>) => any>(Ajv2020Namespace, "Ajv2020");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ajvInstance: any = null;
const toolValidators = new Map<string, AjvValidateFn>();

function validateMcpToolArgs(schema: McpToolSchema, args: unknown): string | null {
  if (!schema.inputSchema || typeof schema.inputSchema !== "object") return null;
  let validator = toolValidators.get(schema.name);
  if (!validator) {
    try {
      if (!ajvInstance) {
        ajvInstance = new Ajv2020Class({ allErrors: true, strict: false });
      }
      validator = ajvInstance.compile(schema.inputSchema) as AjvValidateFn;
      toolValidators.set(schema.name, validator);
    } catch {
      return null;
    }
  }
  const valid = validator(args ?? {});
  if (!valid && validator.errors && validator.errors.length > 0) {
    const err = validator.errors[0];
    const path = err?.instancePath ? ` at '${err.instancePath}'` : "";
    return `Invalid arguments for tool '${schema.name}'${path}: ${err?.message ?? "validation failed"}`;
  }
  return null;
}

export async function callTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  const schema = MCP_TOOLS.find((t) => t.name === name);
  if (!schema) {
    return { ok: false, error: `Unknown tool: ${name}` };
  }
  if (schema.requiresWrite && !ctx.allowWrite) {
    return {
      ok: false,
      error: `Tool '${name}' is a controlled write tool; restart the server with --allow-write to enable it`,
    };
  }
  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    return { ok: false, error: `No handler registered for tool: ${name}` };
  }
  const validationError = validateMcpToolArgs(schema, args);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  try {
    return { ok: true, result: await handler(args ?? {}, ctx) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export { releaseTaskLease };
