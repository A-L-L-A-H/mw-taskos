/**
 * Parallel Wave-Scheduled Magpie Subswarm Engine.
 */

import {
  runMagpieAgent,
  type MagpieAgentRole,
  type MagpieReviewLoopConfig,
  type RunMagpieAgentResult,
} from "./magpie-runner.js";
import type { MagpieRouterCaller, MagpieJobStore } from "./magpie-jobs.js";
import { recordMagpieJobToDb, updateMagpieJobProgress } from "./magpie-jobs.js";
import { initializeBrainSchema } from "../brain/schema.js";
import { announceMeshPresence } from "../mesh/mesh-store.js";
import crypto from "node:crypto";
import os from "node:os";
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
  /** When set, subagents are persisted to `swarm_members` + `magpie_jobs` (hierarchy registration). */
  readonly store?: MagpieJobStore;
  /** Parent session/member name (default `orchestrator`). */
  readonly parentSession?: string;
  /** Depth of the parent; children register at parentDepth + 1. */
  readonly parentDepth?: number;
  readonly swarmId?: string;
  /** Announce children on the mesh (default: only when `meshDbPath` is provided). */
  readonly registerMesh?: boolean;
}

const PROCESS_START_ISO = new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString();

/** Deterministic unique session id: `magpie:${parent}:${name}:${depth}:${shortId}`. */
export function buildMagpieSessionId(parent: string, name: string, depth: number, seed: string): string {
  const shortId = crypto.createHash("sha1").update(`${parent}|${name}|${depth}|${seed}`).digest("hex").slice(0, 8);
  return `magpie:${parent}:${name}:${depth}:${shortId}`;
}

export interface RegisterMagpieMemberInput {
  readonly store: MagpieJobStore;
  readonly sessionId: string;
  readonly displayName: string;
  readonly parentSession: string;
  readonly depth: number;
  readonly jobId: string;
  readonly swarmId?: string;
  readonly model?: string;
  readonly state?: "waiting" | "working" | "stopped" | "errored";
  readonly crashReason?: string;
  readonly cwd?: string;
  readonly pid?: number;
}

/** Upsert one subagent into `swarm_members` (name = sessionId) with parent->child hierarchy & process identity. */
export function registerMagpieMember(input: RegisterMagpieMemberInput): void {
  initializeBrainSchema(input.store);
  const now = new Date().toISOString();
  input.store.run(
    `INSERT INTO swarm_members (
       name, swarm_id, role, runtime, model, state, workspace_path, last_active_at,
       parent_member, depth, job_id, pid, process_start_time, host_id, last_heartbeat_at, crash_reason, meta_json
     ) VALUES (?, ?, 'worker', 'magpie', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET
       state = excluded.state,
       model = excluded.model,
       last_active_at = excluded.last_active_at,
       last_heartbeat_at = excluded.last_heartbeat_at,
       crash_reason = excluded.crash_reason,
       job_id = excluded.job_id;`,
    input.sessionId,
    input.swarmId ?? "default",
    input.model ?? "",
    input.state ?? "working",
    input.cwd ?? "",
    now,
    input.parentSession,
    input.depth,
    input.jobId,
    input.pid ?? process.pid,
    PROCESS_START_ISO,
    os.hostname(),
    now,
    input.crashReason ?? "",
    JSON.stringify({ displayName: input.displayName }),
  );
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

  const store = options.store;
  const parentSession = options.parentSession ?? "orchestrator";
  const childDepth = (options.parentDepth ?? 0) + 1;
  const runSeed = crypto.randomBytes(4).toString("hex");
  const announceMesh = store !== undefined && (options.registerMesh ?? options.meshDbPath !== undefined);
  const sessionIds = new Map<string, string>();
  const jobIds = new Map<string, string>();
  const safe = (fn: () => void): void => {
    try {
      fn();
    } catch {
      // Hierarchy registration is best-effort; never fail the subswarm.
    }
  };
  const announce = async (spec: MagpieSubswarmAgentSpec, sessionId: string, status: "working" | "idle" | "offline", wave: number): Promise<void> => {
    if (!announceMesh) return;
    try {
      await announceMeshPresence(
        {
          sessionId,
          agent: spec.name,
          runtime: "magpie",
          repoRoot: spec.cwd || options.cwd,
          status,
          taskUrn: `wave:${wave}`,
          pid: process.pid,
          processStartTime: PROCESS_START_ISO,
          hostId: os.hostname(),
          parentSession,
          depth: childDepth,
        },
        options.meshDbPath,
      );
    } catch {
      // best-effort
    }
  };
  if (store) {
    for (const spec of options.agents) {
      sessionIds.set(spec.name, buildMagpieSessionId(parentSession, spec.name, childDepth, `${runSeed}:${spec.name}`));
      jobIds.set(spec.name, `mjob-${crypto.createHash("sha1").update(`${runSeed}:${spec.name}`).digest("hex").slice(0, 10)}`);
    }
    for (const [w, wave] of waves.entries()) {
      for (const spec of wave) {
        const sessionId = sessionIds.get(spec.name)!;
        const jobId = jobIds.get(spec.name)!;
        safe(() => {
          registerMagpieMember({
            store,
            sessionId,
            displayName: spec.name,
            parentSession,
            depth: childDepth,
            jobId,
            swarmId: options.swarmId,
            model: spec.model || options.model,
            state: "waiting",
            cwd: spec.cwd || options.cwd,
          });
          recordMagpieJobToDb(store, {
            job_id: jobId,
            parent_session: parentSession,
            agent_name: spec.name,
            depth: childDepth,
            status: "running",
            model: spec.model || options.model || "",
          });
        });
        void w;
      }
    }
  }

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

      const sessionId = sessionIds.get(spec.name);
      const jobId = jobIds.get(spec.name);
      const markState = (state: "working" | "stopped" | "errored", crashReason = ""): void => {
        if (!store || !sessionId || !jobId) return;
        safe(() =>
          registerMagpieMember({
            store,
            sessionId,
            displayName: spec.name,
            parentSession,
            depth: childDepth,
            jobId,
            swarmId: options.swarmId,
            model: spec.model || options.model,
            state,
            crashReason,
            cwd: spec.cwd || options.cwd,
          }),
        );
      };
      markState("working");
      if (sessionId) await announce(spec, sessionId, "working", w + 1);

      let res: RunMagpieAgentResult;
      try {
        res = await executeAgent({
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
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        markState("errored", message.slice(0, 300));
        if (store && jobId) safe(() => updateMagpieJobProgress(store, jobId, { status: "error", error_text: message.slice(0, 500) }));
        if (sessionId) await announce(spec, sessionId, "offline", w + 1);
        throw err;
      }

      markState("stopped");
      if (store && jobId) {
        safe(() =>
          updateMagpieJobProgress(store, jobId, {
            status: "done",
            model: res.model,
            turns: res.turns,
            tokens_in: res.tokens_in,
            tokens_out: res.tokens_out,
          }),
        );
      }
      if (sessionId) await announce(spec, sessionId, "idle", w + 1);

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
