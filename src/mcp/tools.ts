/**
 * T31a + W2.05 — Standalone MCP Tool Handlers (Token-Sliced Overhaul).
 *
 * Typed MCP tool schemas + handlers over `BrainStorageDriver` + `repoRoot`.
 * Read tools are always available; controlled write tools are enabled only
 * when `--allow-write` is passed (read-only by default).
 *
 * Read: plan_list, plan_query, plan_dag, plan_next, plan_recall, plan_impact,
 *       plan_reconcile, plan_graph, plan_lint_fix (read-only unless fix=true),
 *       agent_fleet
 * Write: plan_claim, plan_verify, plan_complete, plan_fail, plan_escalate,
 *        plan_sleep, plan_sync
 */

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrainStorageDriver } from "../brain/storage.js";
import { discoverPlans, loadPlanBundle } from "../core/loader.js";
import { matchesTaskIdentifier } from "../core/urn.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../core/dag.js";
import { validatePlanBundle } from "../core/validator.js";
import { normalizeRepoPath } from "../core/paths.js";
import { normalizeModelTier, type LoadedPlanBundle, type ModelTier, type PlanTaskIR } from "../core/types.js";
import { compileCognitiveMicroBrief } from "../runner/brief-compiler.js";
import { hybridRecall } from "../brain/hybrid-recall.js";
import { queryBlastRadiusImpact, exportSubgraph } from "../brain/knowledge-graph.js";
import {
  claimTaskLease,
  listActiveLeases,
  listStaleAndReapedLeases,
  releaseTaskLease,
} from "../runner/lease-manager.js";
import { captureBaselineDirtyFiles, executeVerifyCommands } from "../runner/scope-gate.js";
import { completeMicroTask, recordMicroTaskFailure } from "../runner/proof-runner.js";
import { blockTask, persistEscalation, resolveEscalationDecision } from "../runner/proof-runner/state.js";
import { runNonRemSleepConsolidation } from "../brain/episodic-memory.js";
import { reconcilePlan } from "../reconciliation/index.js";
import { buildPlanSyncPayload } from "../adapters/orm-http.adapter.js";
import { projectBundleToTaskosV2 } from "../adapters/taskos-v2.adapter.js";
import { detectAvailableSwarmRuntimes } from "../swarm/runtime-spawner.js";
import { SWARM_MCP_TOOLS, SWARM_TOOL_HANDLERS } from "./swarm-tools.js";
import { MESH_MCP_TOOLS, MESH_TOOL_HANDLERS } from "./mesh-tools.js";
import { MAGPIE_MCP_TOOLS, MAGPIE_TOOL_HANDLERS } from "./magpie-tools.js";
import * as Ajv2020Namespace from "ajv/dist/2020.js";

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
    name: "plan_query",
    description:
      "Query and paginate compact task rows by plan_id, wave_id, status, priority, model_tier, ready_only, or search.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string", description: "Plan ID (defaults to the first discovered plan)" },
        wave_id: { type: "string", description: "Filter by wave ID" },
        status: { type: "string", description: "Filter by task status (todo, in_progress, done, blocked, skipped)" },
        priority: { type: "string", description: "Filter by priority (p0, p1, p2, p3)" },
        model_tier: { type: "string", description: "Filter by model tier (fast, standard, deep, human)" },
        ready_only: { type: "boolean", description: "Only return tasks currently ready in the DAG" },
        search: { type: "string", description: "Case-insensitive substring match against code, display_code, or title" },
        limit: { type: "number", description: "Page size (default 25, max 100)" },
        offset: { type: "number", description: "Pagination offset (default 0)" },
      },
      required: [],
    },
  },
  {
    name: "plan_dag",
    description:
      "Return the DAG stats for a plan: wave counts, ready/active/blocked, frontier, and Boss Critical Path. Supports wave_id, compact, and frontier_limit.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string", description: "Plan ID (defaults to the first discovered plan)" },
        wave_id: { type: "string", description: "Optional wave ID slice" },
        compact: { type: "boolean", description: "Return compact summary without full wave/critical-path arrays" },
        frontier_limit: { type: "number", description: "Max ready frontier task codes to return (default 10)" },
      },
      required: [],
    },
  },
  {
    name: "plan_next",
    description:
      "Compile the O(1) Cognitive Micro-Brief for the next ready task (or specific task_id) of a plan. Supports wave_id, task_id, max_chars, and format (json|markdown|both).",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        wave_id: { type: "string", description: "Optional wave ID filter" },
        task_id: { type: "string", description: "Optional explicit task code/URN instead of next frontier task" },
        max_parallel: { type: "number", description: "Disjoint frontier size (default 4)" },
        max_chars: { type: "number", description: "Optional character budget for rendered micro-brief" },
        format: {
          type: "string",
          enum: ["json", "markdown", "both"],
          description: "Output format: 'json' (default compact, no markdown duplication), 'markdown', or 'both'",
        },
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
    description: "Read-only authority and projection reconciliation for a canonical plan (with local swarm/markdown readers).",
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
    name: "plan_resolve",
    description:
      "Apply policy-bounded conflict resolution to a plan. Dry-run by default; apply requires allow-write.",
    requiresWrite: true,
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        targets: { type: "array", items: { type: "string" } },
        policy: { type: "string", description: "Path to a ResolutionPolicy JSON file" },
        apply: { type: "boolean", description: "Write repairs (requires allow-write)" },
      },
      required: ["plan_id"],
    },
  },
  {
    name: "plan_graph",
    description:
      "Export a bounded knowledge-graph subgraph (nodes + edges) as JSON. Defaults to 100 nodes / 200 edges max; supports kind, wave_id, status, and summary_only.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        center_urn: { type: "string" },
        max_hops: { type: "number" },
        limit: { type: "number", description: "Max nodes to return (default 100, max 500)" },
        edge_limit: { type: "number", description: "Max edges to return (default 200, max 1000)" },
        kind: { type: "string", description: "Filter nodes by kind" },
        wave_id: { type: "string", description: "Filter nodes by wave_id" },
        status: { type: "string", description: "Filter nodes by status" },
        summary_only: { type: "boolean", description: "Return counts by kind/status only without node/edge payloads" },
      },
      required: [],
    },
  },
  {
    name: "plan_lint_fix",
    description:
      "Validate a plan bundle and optionally apply safe v1 auto-repairs when fix=true (fix=true requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string", description: "Plan ID (defaults to the first discovered plan)" },
        fix: { type: "boolean", description: "Apply safe v1 auto-repairs to wave JSON files (requires --allow-write)" },
      },
      required: [],
    },
  },
  {
    name: "agent_fleet",
    description:
      "Unified read-only fleet summary: active leases, stale/reaped leases, latest heartbeat per session, and detected runtimes.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max heartbeat sessions to return (default 25)" },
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
    name: "plan_escalate",
    description:
      "Escalate a task model tier, block a task, or hand off its lease (controlled write; requires --allow-write).",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string" },
        plan_id: { type: "string" },
        action: { type: "string", enum: ["escalate", "block", "handoff"] },
        reason: { type: "string" },
        target_tier: { type: "string", enum: ["fast", "standard", "deep", "human"] },
        session_id: { type: "string" },
        agent_runtime: { type: "string" },
      },
      required: ["task_id", "action", "reason"],
    },
    requiresWrite: true,
  },
  {
    name: "plan_sleep",
    description:
      "Run Non-REM sleep consolidation over episodic memory and report invariant proposals (controlled write; requires --allow-write).",
    inputSchema: { type: "object", properties: {}, required: [] },
    requiresWrite: true,
  },
  {
    name: "plan_sync",
    description:
      "Invoke projection sync/reconciliation for a plan (target: orm|github|docs|taskos|md, mode: check|apply|pull). Empty args fall back to Non-REM sleep consolidation for backward compatibility.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string", description: "Plan ID (defaults to the first discovered plan)" },
        target: { type: "string", enum: ["orm", "github", "docs", "taskos", "md"] },
        mode: { type: "string", enum: ["check", "apply", "pull"] },
      },
      required: [],
    },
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

function allTasksWithWave(bundle: LoadedPlanBundle): Array<{ waveId: string; task: PlanTaskIR }> {
  return bundle.waves.flatMap((w) => w.tasks.map((task) => ({ waveId: w.wave_id, task })));
}

async function applySafeV1AutoRepairs(
  repoRoot: string,
  bundle: LoadedPlanBundle
): Promise<{ fixedCount: number; repairs: string[] }> {
  const repairs: string[] = [];
  if (bundle.format !== "plan-taskos/v1") {
    return { fixedCount: 0, repairs };
  }
  const wavesDir = join(repoRoot, ".plan", bundle.manifest.plan_id, "waves");
  for (const wave of bundle.waves) {
    const wavePath = join(wavesDir, `${wave.wave_id}.json`);
    let raw: string;
    try {
      raw = await readFile(wavePath, "utf8");
    } catch {
      continue;
    }
    let parsed: { tasks?: Array<Record<string, unknown>> };
    try {
      parsed = JSON.parse(raw) as { tasks?: Array<Record<string, unknown>> };
    } catch {
      continue;
    }
    if (!Array.isArray(parsed.tasks)) continue;
    let mutated = false;

    for (const task of parsed.tasks) {
      const code = String(task.code ?? "");
      if (typeof task.title === "string" && task.title !== task.title.trim()) {
        task.title = task.title.trim();
        mutated = true;
        repairs.push(`${code}: trimmed title whitespace`);
      }
      if (!task.display_code && code) {
        task.display_code = code;
        mutated = true;
        repairs.push(`${code}: set default display_code`);
      }
      const graph = task.graph as { depends_on?: unknown } | undefined;
      if (graph && Array.isArray(graph.depends_on)) {
        const deduped = [...new Set(graph.depends_on.map(String))];
        if (deduped.length !== graph.depends_on.length) {
          graph.depends_on = deduped;
          mutated = true;
          repairs.push(`${code}: deduplicated depends_on`);
        }
      }
      const governance = task.governance as { owner_files?: unknown } | undefined;
      if (governance && Array.isArray(governance.owner_files)) {
        const normalized: string[] = [];
        let changed = false;
        for (const item of governance.owner_files) {
          const str = String(item);
          try {
            const norm = normalizeRepoPath(str);
            if (norm !== str) changed = true;
            normalized.push(norm);
          } catch {
            normalized.push(str);
          }
        }
        const deduped = [...new Set(normalized)];
        if (changed || deduped.length !== governance.owner_files.length) {
          governance.owner_files = deduped;
          mutated = true;
          repairs.push(`${code}: normalized/deduplicated owner_files`);
        }
      }
    }

    if (mutated) {
      await writeFile(wavePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
    }
  }
  return { fixedCount: repairs.length, repairs };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export type ToolHandler = (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;

export const TOOL_HANDLERS: Readonly<Record<string, ToolHandler>> = {
  async plan_list(_args, ctx) {
    const plans = await discoverPlans(ctx.repoRoot);
    return plans.map((bundle) => {
      const tasks = allTasks(bundle);
      const done = tasks.filter(
        (t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped"
      ).length;
      return {
        plan_id: bundle.manifest.plan_id,
        title: bundle.manifest.title,
        format: bundle.format,
        waves: bundle.waves.length,
        tasks: { total: tasks.length, done },
        source_path: bundle.source_path,
      };
    });
  },

  async plan_query(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);

    const waveFilter = typeof args.wave_id === "string" && args.wave_id ? args.wave_id : undefined;
    const statusFilter = typeof args.status === "string" && args.status ? args.status : undefined;
    const priorityFilter = typeof args.priority === "string" && args.priority ? args.priority : undefined;
    const tierFilter = typeof args.model_tier === "string" && args.model_tier ? args.model_tier : undefined;
    const readyOnly = args.ready_only === true;
    const search = typeof args.search === "string" && args.search.trim() ? args.search.trim().toLowerCase() : undefined;

    const rawLimit = typeof args.limit === "number" && Number.isFinite(args.limit) ? Math.floor(args.limit) : 25;
    const limit = Math.max(1, Math.min(rawLimit, 100));
    const rawOffset = typeof args.offset === "number" && Number.isFinite(args.offset) ? Math.floor(args.offset) : 0;
    const offset = Math.max(0, rawOffset);

    let readySet: Set<string> | undefined;
    if (readyOnly) {
      const dag = buildWorkGraphDag(allTasks(bundle));
      readySet = new Set(dag.nodes.filter((n) => n.state === "ready").map((n) => n.code));
    }

    const filtered = allTasksWithWave(bundle).filter(({ waveId, task }) => {
      if (waveFilter && waveId !== waveFilter) return false;
      if (statusFilter && task.lifecycle.status !== statusFilter) return false;
      if (priorityFilter && task.lifecycle.priority !== priorityFilter) return false;
      if (tierFilter) {
        const effectiveTier = task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier;
        if (normalizeModelTier(effectiveTier) !== normalizeModelTier(tierFilter as ModelTier)) return false;
      }
      if (readySet && !readySet.has(task.code)) return false;
      if (search) {
        const hay = `${task.code} ${task.display_code ?? ""} ${task.title}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const page = filtered.slice(offset, offset + limit).map(({ waveId, task }) => ({
      code: task.code,
      display_code: task.display_code ?? task.code,
      title: task.title,
      status: task.lifecycle.status,
      priority: task.lifecycle.priority ?? null,
      wave_id: waveId,
      depends_on: task.graph.depends_on,
    }));

    return {
      plan_id: bundle.manifest.plan_id,
      total: filtered.length,
      offset,
      limit,
      has_more: offset + page.length < filtered.length,
      tasks: page,
    };
  },

  async plan_dag(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);

    const waveFilter = typeof args.wave_id === "string" && args.wave_id ? args.wave_id : undefined;
    const compact = args.compact === true;
    const frontierLimit =
      typeof args.frontier_limit === "number" && Number.isFinite(args.frontier_limit) && args.frontier_limit > 0
        ? Math.min(Math.floor(args.frontier_limit), 100)
        : 10;

    const selectedWaves = waveFilter ? bundle.waves.filter((w) => w.wave_id === waveFilter) : bundle.waves;
    const selectedTasks = selectedWaves.flatMap((w) => w.tasks);
    const dag = buildWorkGraphDag(selectedTasks);
    const frontier = selectDisjointFrontier(dag, frontierLimit).map((n) => n.code);

    const byState = { ready: 0, active: 0, blocked: 0, done: 0, skipped: 0 };
    for (const node of dag.nodes) {
      byState[node.state] = (byState[node.state] ?? 0) + 1;
    }

    if (compact) {
      return {
        plan_id: bundle.manifest.plan_id,
        ...(waveFilter ? { wave_id: waveFilter } : {}),
        states: byState,
        frontier,
        critical_path_length: dag.criticalPathIds.length,
        cycles_count: dag.cycles.length,
      };
    }

    return {
      plan_id: bundle.manifest.plan_id,
      ...(waveFilter ? { wave_id: waveFilter } : {}),
      waves: selectedWaves.map((w) => ({
        wave_id: w.wave_id,
        title: w.title,
        tasks: w.tasks.length,
        done: w.tasks.filter((t) => t.lifecycle.status === "done" || t.lifecycle.status === "skipped").length,
      })),
      states: byState,
      frontier,
      critical_path: dag.criticalPathIds,
      cycles: dag.cycles,
    };
  },

  async plan_next(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);

    const waveFilter = typeof args.wave_id === "string" && args.wave_id ? args.wave_id : undefined;
    const explicitTaskId = typeof args.task_id === "string" && args.task_id ? args.task_id : undefined;
    const maxParallel = (args.max_parallel as number | undefined) ?? 4;
    const maxChars = typeof args.max_chars === "number" && Number.isFinite(args.max_chars) ? args.max_chars : undefined;
    const format = (args.format as "json" | "markdown" | "both" | undefined) ?? "json";

    const candidateTasks = waveFilter
      ? bundle.waves.filter((w) => w.wave_id === waveFilter).flatMap((w) => w.tasks)
      : allTasks(bundle);

    const dag = buildWorkGraphDag(candidateTasks);
    const frontier = selectDisjointFrontier(dag, maxParallel);

    let targetCode: string | undefined;
    if (explicitTaskId) {
      const matched = candidateTasks.find((t) => matchesTaskIdentifier(t, explicitTaskId));
      if (!matched) throw new Error(`Task not found: ${explicitTaskId}`);
      targetCode = matched.code;
    } else {
      targetCode = frontier[0]?.code;
    }

    if (!targetCode) return { ready: false, reason: "no ready task in frontier" };

    const fullBrief = compileCognitiveMicroBrief(ctx.store, bundle, targetCode, {
      repoRoot: ctx.repoRoot,
      ...(maxChars !== undefined ? { maxChars } : {}),
    });

    const frontierCodes = frontier.map((n) => n.code);

    if (format === "markdown") {
      return {
        ready: true,
        task_code: targetCode,
        frontier: frontierCodes,
        markdown: fullBrief.renderedMarkdown,
        truncated: fullBrief.truncated,
      };
    }

    if (format === "both") {
      return {
        ready: true,
        task_code: targetCode,
        frontier: frontierCodes,
        brief: fullBrief,
      };
    }

    // Default compact "json": omit renderedMarkdown to avoid 2x token duplication
    const { renderedMarkdown: _omitted, ...compactBrief } = fullBrief;
    return {
      ready: true,
      task_code: targetCode,
      frontier: frontierCodes,
      brief: compactBrief,
    };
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

  async plan_resolve(args, ctx) {
    const planId = String(args.plan_id ?? "");
    if (!planId) throw new Error("plan_resolve requires 'plan_id'");
    const { loadResolutionPolicy, parseResolutionPolicy, resolveFindings } =
      await import("../reconciliation/resolver.js");
    let policy = await loadResolutionPolicy(ctx.repoRoot, planId);
    if (typeof args.policy === "string" && args.policy) {
      const { readFile } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      policy = parseResolutionPolicy(JSON.parse(await readFile(resolve(ctx.repoRoot, args.policy), "utf8")));
    }
    const apply = args.apply === true;
    if (apply && !ctx.allowWrite) throw new Error("plan_resolve --apply requires allow-write");
    const report = await reconcilePlan(ctx.repoRoot, planId, {
      targets: Array.isArray(args.targets) ? args.targets.map(String) : undefined,
    });
    return resolveFindings(planId, report.findings, policy, { dryRun: !apply });
  },

  async plan_reconcile(args, ctx) {
    return reconcilePlan(ctx.repoRoot, String(args.plan_id), {
      targets: Array.isArray(args.targets) ? args.targets.map(String) : undefined,
      readers: {
        markdownPlanRoot: ctx.repoRoot,
        swarm: { store: ctx.store },
      },
    });
  },

  async plan_graph(args, ctx) {
    return exportSubgraph(ctx.store, {
      planId: args.plan_id as string | undefined,
      centerUrn: args.center_urn as string | undefined,
      maxHops: args.max_hops as number | undefined,
      limit: args.limit as number | undefined,
      edgeLimit: args.edge_limit as number | undefined,
      kind: args.kind as string | undefined,
      waveId: args.wave_id as string | undefined,
      status: args.status as string | undefined,
      summaryOnly: args.summary_only === true,
    });
  },

  async plan_lint_fix(args, ctx) {
    const fix = args.fix === true;
    if (fix && !ctx.allowWrite) {
      throw new Error("Tool 'plan_lint_fix' with fix=true requires --allow-write");
    }
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);

    const before = await validatePlanBundle(bundle, { repoRoot: ctx.repoRoot });
    if (!fix) {
      return {
        plan_id: bundle.manifest.plan_id,
        fixed_count: 0,
        repairs: [],
        valid: before.valid,
        errors: before.errors,
        warnings: before.warnings,
      };
    }

    const { fixedCount, repairs } = await applySafeV1AutoRepairs(ctx.repoRoot, bundle);
    const reloaded = (await resolveBundle(ctx.repoRoot, bundle.manifest.plan_id)) ?? bundle;
    const after = await validatePlanBundle(reloaded, { repoRoot: ctx.repoRoot });
    return {
      plan_id: bundle.manifest.plan_id,
      fixed_count: fixedCount,
      repairs,
      before_errors: before.errors.length,
      after_errors: after.errors.length,
      valid: after.valid,
      errors: after.errors,
      warnings: after.warnings,
    };
  },

  async agent_fleet(args, ctx) {
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit) && args.limit > 0
        ? Math.min(Math.floor(args.limit), 100)
        : 25;
    const activeLeases = await listActiveLeases(ctx.store);
    const staleLeases = listStaleAndReapedLeases(ctx.store);

    const allHeartbeats = ctx.store.all(
      `SELECT heartbeat_id, agent_runtime, session_id, task_urn, status, note, model_tier, recorded_at
       FROM agent_heartbeats
       ORDER BY recorded_at DESC;`
    ) as Array<{
      heartbeat_id: string;
      agent_runtime: string;
      session_id: string;
      task_urn: string;
      status: string;
      note: string;
      model_tier: string;
      recorded_at: string;
    }>;

    const seenSessions = new Set<string>();
    const heartbeats: typeof allHeartbeats = [];
    for (const hb of allHeartbeats) {
      if (seenSessions.has(hb.session_id)) continue;
      seenSessions.add(hb.session_id);
      heartbeats.push(hb);
      if (heartbeats.length >= limit) break;
    }

    const detectedRuntimes = detectAvailableSwarmRuntimes(ctx.repoRoot);

    return {
      active_leases: activeLeases,
      stale_leases: staleLeases,
      heartbeats,
      detected_runtimes: detectedRuntimes,
      counts: {
        active_leases: activeLeases.length,
        stale_leases: staleLeases.length,
        heartbeats: heartbeats.length,
        detected_runtimes: detectedRuntimes.length,
      },
    };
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

  async plan_escalate(args, ctx) {
    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);
    const task = allTasks(bundle).find((t) => matchesTaskIdentifier(t, String(args.task_id ?? "")));
    if (!task) throw new Error(`Task not found: ${args.task_id}`);

    const action = String(args.action) as "escalate" | "block" | "handoff";
    const reason = String(args.reason ?? "");
    const sessionId = typeof args.session_id === "string" && args.session_id ? args.session_id : undefined;
    const currentTier: ModelTier =
      task.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier ?? "fast";
    const requestedTier = typeof args.target_tier === "string" ? (args.target_tier as ModelTier) : undefined;
    const attempts = task.lifecycle.attempts;

    let leaseReleased = false;
    if (sessionId) {
      const release = await releaseTaskLease(ctx.store, task.urn, sessionId, ctx.repoRoot);
      leaseReleased = release.ok;
    }

    if (action === "block") {
      const tier = requestedTier ?? currentTier;
      await blockTask(ctx.store, ctx.repoRoot, bundle.manifest.plan_id, task.code, {
        reason,
        attempts,
        modelTier: tier,
      });
      return {
        ok: true,
        action,
        task_id: task.code,
        plan_id: bundle.manifest.plan_id,
        previous_tier: currentTier,
        model_tier: tier,
        status: "blocked",
        reason,
        lease_released: leaseReleased,
      };
    }

    if (action === "escalate") {
      const decision = resolveEscalationDecision(bundle.manifest.execution_policy, currentTier, attempts + 1);
      const nextTier = requestedTier ?? decision.nextTier;
      await persistEscalation(ctx.store, ctx.repoRoot, bundle.manifest.plan_id, task.code, attempts + 1, nextTier);
      return {
        ok: true,
        action,
        task_id: task.code,
        plan_id: bundle.manifest.plan_id,
        previous_tier: currentTier,
        model_tier: nextTier,
        reason,
        lease_released: leaseReleased,
      };
    }

    // handoff
    const nextTier = requestedTier ?? currentTier;
    if (requestedTier) {
      await persistEscalation(ctx.store, ctx.repoRoot, bundle.manifest.plan_id, task.code, attempts, nextTier);
    }
    return {
      ok: true,
      action: "handoff",
      task_id: task.code,
      plan_id: bundle.manifest.plan_id,
      previous_tier: currentTier,
      model_tier: nextTier,
      reason,
      lease_released: leaseReleased,
    };
  },

  async plan_sleep(_args, ctx) {
    return runNonRemSleepConsolidation(ctx.store);
  },

  async plan_sync(args, ctx) {
    const hasSyncArgs =
      typeof args.target === "string" || typeof args.mode === "string" || typeof args.plan_id === "string";
    if (!hasSyncArgs) {
      // Backward-compatible fallback when invoked with empty `{}`
      return runNonRemSleepConsolidation(ctx.store);
    }

    const bundle = await resolveBundle(ctx.repoRoot, args.plan_id as string | undefined);
    if (!bundle) throw new Error(`Plan not found: ${args.plan_id ?? "(none discovered)"}`);

    const target = (args.target as "orm" | "github" | "docs" | "taskos" | "md" | undefined) ?? "taskos";
    const mode = (args.mode as "check" | "apply" | "pull" | undefined) ?? "check";
    const reconcileTarget = target === "docs" ? "md" : target;

    const report = await reconcilePlan(ctx.repoRoot, bundle.manifest.plan_id, {
      targets: [reconcileTarget],
      readers: {
        markdownPlanRoot: ctx.repoRoot,
        swarm: { store: ctx.store },
      },
    });

    if (target === "orm") {
      const payload = buildPlanSyncPayload(bundle);
      return {
        ok: true,
        plan_id: bundle.manifest.plan_id,
        target,
        mode,
        reconciliation: report,
        payload_summary: {
          project_code: payload.project.code,
          milestones: payload.milestones.length,
          tasks: payload.tasks.length,
        },
      };
    }

    if (target === "taskos") {
      const projection = projectBundleToTaskosV2(bundle);
      return {
        ok: true,
        plan_id: bundle.manifest.plan_id,
        target,
        mode,
        reconciliation: report,
        projection_summary: {
          plan_id: bundle.manifest.plan_id,
          tasks: projection.tasks.length,
        },
      };
    }

    return {
      ok: true,
      plan_id: bundle.manifest.plan_id,
      target,
      mode,
      reconciliation: report,
    };
  },

  ...SWARM_TOOL_HANDLERS,
  ...MESH_TOOL_HANDLERS,
  ...MAGPIE_TOOL_HANDLERS,
};

// ---------------------------------------------------------------------------
// Dispatch & Ajv argument validation
// ---------------------------------------------------------------------------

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
