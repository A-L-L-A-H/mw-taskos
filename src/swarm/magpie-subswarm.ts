/**
 * Parallel Wave-Scheduled Magpie Subswarm Engine.
 */

import {
  runMagpieAgent,
  type MagpieAgentRole,
  type MagpieReviewLoopConfig,
  type RunMagpieAgentResult,
} from "./magpie-runner.js";
import type { MagpieRouterCaller } from "./magpie-jobs.js";
import type { GitRunner } from "../runner/scope-gate.js";

export interface MagpieSubswarmAgentSpec {
  readonly name: string;
  readonly role?: MagpieAgentRole;
  readonly task: string;
  readonly cwd?: string;
  readonly owner_files?: readonly string[];
  readonly read_only?: boolean;
  readonly model?: string;
  readonly reasoning_effort?: string;
  readonly max_turns?: number;
  readonly allow_push?: boolean;
  readonly review_loop?: boolean | MagpieReviewLoopConfig;
  readonly depends_on?: readonly string[];
}

export interface RunMagpieSubswarmOptions {
  readonly cwd: string;
  readonly model?: string;
  readonly max_concurrency?: number;
  readonly allow_push?: boolean;
  readonly review_loop?: boolean | MagpieReviewLoopConfig;
  readonly agents: readonly MagpieSubswarmAgentSpec[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (line: string) => void;
  readonly baseUrl?: string;
  readonly meshDbPath?: string;
  readonly gitRunner?: GitRunner;
  readonly callRouter?: MagpieRouterCaller;
  readonly agentExecutor?: (opts: Parameters<typeof runMagpieAgent>[0]) => Promise<RunMagpieAgentResult>;
}

export interface RunMagpieSubswarmResult {
  readonly waves: number;
  readonly agent_count: number;
  readonly agents: readonly RunMagpieAgentResult[];
  readonly scope_violations: readonly string[];
}

export function buildSubswarmWaves(agents: readonly MagpieSubswarmAgentSpec[]): MagpieSubswarmAgentSpec[][] {
  const byName = new Map<string, MagpieSubswarmAgentSpec>();
  for (const agent of agents) {
    if (!agent.name || byName.has(agent.name)) {
      throw new Error(`Invalid or duplicate subswarm agent name: '${agent.name}'`);
    }
    byName.set(agent.name, agent);
  }
  for (const agent of agents) {
    for (const dep of agent.depends_on ?? []) {
      if (!byName.has(dep)) {
        throw new Error(`Agent '${agent.name}' depends_on unknown agent '${dep}'`);
      }
      if (dep === agent.name) {
        throw new Error(`Agent '${agent.name}' cannot depend on itself`);
      }
    }
  }

  const remaining = new Set(byName.keys());
  const completed = new Set<string>();
  const waves: MagpieSubswarmAgentSpec[][] = [];

  while (remaining.size > 0) {
    const wave: MagpieSubswarmAgentSpec[] = [];
    for (const name of remaining) {
      const spec = byName.get(name)!;
      const deps = spec.depends_on ?? [];
      if (deps.every((d) => completed.has(d))) {
        wave.push(spec);
      }
    }
    if (wave.length === 0) {
      throw new Error(`Dependency cycle detected across subswarm agents: ${[...remaining].join(", ")}`);
    }
    waves.push(wave);
    for (const spec of wave) {
      remaining.delete(spec.name);
      completed.add(spec.name);
    }
  }

  return waves;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (queue.length > 0) {
      const next = queue.shift();
      if (next !== undefined) await worker(next);
    }
  });
  await Promise.all(workers);
}

export async function runMagpieSubswarm(options: RunMagpieSubswarmOptions): Promise<RunMagpieSubswarmResult> {
  const waves = buildSubswarmWaves(options.agents);
  const concurrency = Math.min(Math.max(Number(options.max_concurrency) || 4, 1), 8);
  const globalAllowPush = Boolean(options.allow_push);
  const executeAgent = options.agentExecutor ?? runMagpieAgent;

  const resultsByName = new Map<string, RunMagpieAgentResult>();
  const orderedResults: RunMagpieAgentResult[] = [];

  for (let w = 0; w < waves.length; w++) {
    const wave = waves[w]!;
    options.onProgress?.(`WAVE ${w + 1} starting: ${wave.map((a) => a.name).join(", ")}`);

    await runWithConcurrency(wave, concurrency, async (spec) => {
      const upstreamContext = (spec.depends_on ?? [])
        .map((depName) => {
          const depRes = resultsByName.get(depName);
          return depRes ? `### Upstream output from ${depName}:\n${depRes.text}` : "";
        })
        .filter(Boolean)
        .join("\n\n");

      const fullTask = upstreamContext
        ? `${spec.task}\n\n---\n${upstreamContext}`
        : spec.task;

      const allowAgentPush = Boolean(globalAllowPush && spec.allow_push);
      const effectiveReviewLoop = spec.review_loop !== undefined ? spec.review_loop : options.review_loop;

      const res = await executeAgent({
        cwd: spec.cwd || options.cwd,
        task: fullTask,
        role: spec.role,
        name: spec.name,
        owner_files: spec.owner_files,
        read_only: spec.read_only,
        model: spec.model || options.model,
        reasoning_effort: spec.reasoning_effort,
        max_turns: spec.max_turns,
        allow_push: allowAgentPush,
        review_loop: effectiveReviewLoop,
        signal: options.signal,
        onProgress: options.onProgress,
        baseUrl: options.baseUrl,
        meshDbPath: options.meshDbPath,
        gitRunner: options.gitRunner,
        callRouter: options.callRouter,
      });

      resultsByName.set(spec.name, res);
      orderedResults.push(res);
    });
  }

  return {
    waves: waves.length,
    agent_count: orderedResults.length,
    agents: orderedResults,
    scope_violations: orderedResults.flatMap((r) => r.scope_violations),
  };
}
