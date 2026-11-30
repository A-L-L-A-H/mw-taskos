/**
 * Auto-Discovery Radar for TaskOS Observatory.
 * Discovers local plans, active leases, coding agents, loopback services, and workspace git repos.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import { extname, join, relative } from "node:path";
import { promisify } from "node:util";
import type { BrainStorageDriver } from "../brain/storage.js";
import { discoverPlans } from "../core/loader.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../core/dag.js";
import { listActiveLeases, type ActiveLease } from "../runner/lease-manager.js";
import { listRecentHeartbeats, type HeartbeatRecord } from "../cli-ops.js";
import {
  detectAgentEcosystem,
  detectRunningAgents,
  type AgentEcosystemEntry,
  type DetectedProcessAgent,
} from "../swarm/agent-ecosystem.js";
import { getSwarmSnapshot, type SwarmSnapshot } from "../swarm/swarm-engine.js";

const execFileAsync = promisify(execFile);

export interface DiscoveredService {
  readonly id: string;
  readonly name: string;
  readonly port: number;
  readonly url: string;
  readonly online: boolean;
  readonly latencyMs: number;
}

export type { DetectedProcessAgent };

export interface WorkspaceRepoState {
  readonly name: string;
  readonly branch: string;
  readonly dirtyCount: number;
}

export interface ObservatoryTaskRow {
  readonly code: string;
  readonly urn: string;
  readonly planId: string;
  readonly waveId: string;
  readonly title: string;
  readonly status: string;
  readonly tier: string;
  readonly risk: string;
  readonly attempts: number;
  readonly ownerFiles: readonly string[];
  readonly dependsOn: readonly string[];
  readonly ready: boolean;
}

export interface ObservatoryPlanSnapshot {
  readonly planId: string;
  readonly title: string;
  readonly total: number;
  readonly done: number;
  readonly blocked: number;
  readonly inProgress: number;
  readonly pct: number;
  readonly frontier: readonly string[];
  readonly waves: readonly { id: string; title: string; done: number; total: number }[];
  readonly tasks: readonly ObservatoryTaskRow[];
}

export interface ObservatoryHealthSummary {
  readonly readyTasks: number;
  readonly blockedTasks: number;
  readonly inProgressTasks: number;
  readonly activeLeases: number;
  readonly staleLeases: number;
  readonly dirtyRepositories: number;
  readonly offlineServices: number;
  readonly proofCount: number;
}

export interface ObservatoryNextAction {
  readonly kind: "claim" | "inspect" | "recover" | "verify" | "idle";
  readonly label: string;
  readonly planId?: string;
  readonly taskCode?: string;
  readonly reason: string;
}

export interface ObservatoryTimelineEvent {
  readonly id: string;
  readonly kind: "heartbeat" | "lease" | "proof" | "artifact";
  readonly at: string;
  readonly label: string;
  readonly detail: string;
  readonly planId?: string;
  readonly taskCode?: string;
}

export interface ObservatoryArtifact {
  readonly id: string;
  readonly path: string;
  readonly kind: "proof" | "evidence" | "report" | "screenshot" | "other";
  readonly sha256: string;
  readonly size: number;
  readonly modifiedAt: string;
  readonly planId?: string;
  readonly taskCode?: string;
}

export interface DagNodeSnapshot {
  readonly code: string;
  readonly urn: string;
  readonly title: string;
  readonly state: "done" | "active" | "ready" | "blocked" | "skipped";
  readonly depth: number;
  readonly dependsOn: readonly string[];
  readonly ownerFiles: readonly string[];
  readonly onCriticalPath: boolean;
  readonly priority: string;
  readonly waveOrder: number;
}

export interface DagSnapshot {
  readonly planId: string;
  readonly nodes: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
  readonly adjacency: readonly { readonly from: string; readonly to: string }[];
}

export interface ServiceSample {
  readonly serviceId: string;
  readonly timestamp: string;
  readonly online: boolean;
  readonly latencyMs: number;
}

export interface EpisodeMetadata {
  readonly id: string;
  readonly kind: string;
  readonly summaryRedacted: string;
  readonly failurePattern: string;
  readonly recordedAt: string;
  readonly taskUrn?: string;
  readonly taskCode?: string;
  readonly path?: string;
  readonly importance: number;
  readonly accessCount: number;
  readonly status: string;
  readonly provenanceHash: string;
}

export interface ObservatorySnapshot {
  readonly generatedAt: string;
  readonly repoRoot: string;
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly health: ObservatoryHealthSummary;
  readonly nextAction: ObservatoryNextAction;
  readonly artifacts: readonly ObservatoryArtifact[];
  readonly timeline: readonly ObservatoryTimelineEvent[];
  readonly leases: readonly ActiveLease[];
  readonly heartbeats: readonly HeartbeatRecord[];
  readonly proofs: readonly { task_code: string; plan_id: string; envelope_sha256: string; recorded_at: string }[];
  readonly episodes: readonly { kind: string; summary_redacted: string; failure_pattern: string; recorded_at: string }[];
  readonly services: readonly DiscoveredService[];
  readonly detectedAgents: readonly DetectedProcessAgent[];
  readonly agentEcosystem: readonly AgentEcosystemEntry[];
  readonly swarm: SwarmSnapshot;
  readonly repos: readonly WorkspaceRepoState[];
  readonly dag: readonly DagSnapshot[];
  readonly serviceSamples: readonly ServiceSample[];
  readonly episodeMetadata: readonly EpisodeMetadata[];
}

const LOOPBACK_SERVICES: readonly { id: string; name: string; port: number; path: string }[] = [
  { id: "local-ai-gateway", name: "Local AI Gateway", port: 3425, path: "/v1/models" },
  { id: "rocksoul-cockpit", name: "RockSoul Cockpit", port: 4500, path: "/health" },
  { id: "rocksoul-gateway", name: "RockSoul Gateway", port: 4510, path: "/health" },
  { id: "rocksoul-core", name: "RockSoul Core", port: 4520, path: "/health" },
  { id: "rocksoul-mcp", name: "RockSoul MCP", port: 4530, path: "/health" },
  { id: "rocksoul-sandbox", name: "RockSoul Sandbox", port: 4540, path: "/health" },
  { id: "mw-echo", name: "MW Echo", port: 4310, path: "/healthz" },
  { id: "mw-lab", name: "MW Lab Git", port: 4400, path: "/healthz" },
  { id: "mw-rid", name: "MW RID Auth", port: 4480, path: "/healthz" },
  { id: "mw-dock", name: "MW Dock API", port: 4000, path: "/livez" },
  { id: "ollama", name: "Ollama Local AI", port: 11434, path: "/api/tags" },
  { id: "lm-studio", name: "LM Studio", port: 1234, path: "/v1/models" },
  { id: "verdaccio", name: "Verdaccio Registry", port: 4873, path: "/-/ping" },
];

export { detectRunningAgents };

let cachedRepos: { root: string; expiresAt: number; data: WorkspaceRepoState[] } | null = null;

async function probeSingleService(spec: { id: string; name: string; port: number; path: string }): Promise<DiscoveredService> {
  const url = `http://127.0.0.1:${spec.port}`;
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 220);
  const headers: Record<string, string> =
    spec.port === 3425 ? { authorization: `Bearer ${process.env.TASKOS_AI_API_KEY ?? "magpie"}` } : {};
  try {
    const res = await fetch(`${url}${spec.path}`, { headers, signal: controller.signal });
    return { id: spec.id, name: spec.name, port: spec.port, url, online: res.status < 500, latencyMs: Date.now() - start };
  } catch {
    return { id: spec.id, name: spec.name, port: spec.port, url, online: false, latencyMs: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

const PROBE_CACHE_TTL_MS = 5000;
let cachedProbes: { expiresAt: number; data: DiscoveredService[] } | null = null;

export async function probeLocalServices(): Promise<DiscoveredService[]> {
  if (cachedProbes && Date.now() < cachedProbes.expiresAt) {
    return cachedProbes.data;
  }
  const data = await Promise.all(LOOPBACK_SERVICES.map((svc) => probeSingleService(svc)));
  cachedProbes = { expiresAt: Date.now() + PROBE_CACHE_TTL_MS, data };
  return data;
}

async function readSingleRepoState(name: string, repoDir: string): Promise<WorkspaceRepoState> {
  try {
    const [br, st] = await Promise.all([
      execFileAsync("git", ["-C", repoDir, "rev-parse", "--abbrev-ref", "HEAD"], { timeout: 1500, windowsHide: true }),
      execFileAsync("git", ["-C", repoDir, "status", "--porcelain=v1", "-z"], { timeout: 1500, windowsHide: true }),
    ]);
    const dirtyCount = st.stdout.split("\0").filter((entry) => entry.length >= 4).length;
    return { name, branch: br.stdout.trim() || "detached", dirtyCount };
  } catch {
    return { name, branch: "unknown", dirtyCount: 0 };
  }
}

export async function scanWorkspaceRepos(repoRoot: string): Promise<WorkspaceRepoState[]> {
  const now = Date.now();
  if (cachedRepos && cachedRepos.root === repoRoot && cachedRepos.expiresAt > now) {
    return cachedRepos.data;
  }
  const candidates: Array<{ name: string; dir: string }> = [];
  if (existsSync(join(repoRoot, ".git"))) {
    candidates.push({ name: repoRoot.split(/[\\/]/).pop() ?? "repo", dir: repoRoot });
  } else if (existsSync(repoRoot)) {
    for (const entry of readdirSync(repoRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = join(repoRoot, entry.name);
      if (existsSync(join(dir, ".git"))) candidates.push({ name: entry.name, dir });
    }
  }
  const data = await Promise.all(candidates.map((c) => readSingleRepoState(c.name, c.dir)));
  cachedRepos = { root: repoRoot, expiresAt: now + 5000, data };
  return data;
}

async function collectArtifacts(repoRoot: string): Promise<ObservatoryArtifact[]> {
  const artifactRoot = join(repoRoot, ".plan");
  if (!existsSync(artifactRoot)) return [];
  const found: ObservatoryArtifact[] = [];
  const walk = (directory: string, depth: number): void => {
    if (depth > 5 || found.length >= 200) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".brain" || entry.name === "node_modules") continue;
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath, depth + 1);
        continue;
      }
      const lowerName = entry.name.toLowerCase();
      const isCandidate = lowerName.endsWith(".proof.json") || lowerName.endsWith(".md") || lowerName.endsWith(".png") || lowerName.endsWith(".json");
      if (!isCandidate) continue;
      try {
        const fileStat = statSync(absolutePath);
        if (fileStat.size > 10 * 1024 * 1024) continue;
        const bytes = readFileSync(absolutePath);
        const relativePath = relative(repoRoot, absolutePath).replaceAll("\\", "/");
        const kind: ObservatoryArtifact["kind"] = lowerName.endsWith(".proof.json") ? "proof" : lowerName.endsWith(".png") ? "screenshot" : lowerName.includes("report") || lowerName.includes("audit") ? "report" : "evidence";
        found.push({
          id: createHash("sha256").update(relativePath).digest("hex").slice(0, 16),
          path: relativePath,
          kind,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          size: fileStat.size,
          modifiedAt: fileStat.mtime.toISOString(),
        });
      } catch {
        continue;
      }
    }
  };
  walk(artifactRoot, 0);
  return found.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt));
}

function buildTimeline(
  heartbeats: readonly HeartbeatRecord[],
  leases: readonly ActiveLease[],
  proofs: readonly ObservatorySnapshot["proofs"][number][],
  artifacts: readonly ObservatoryArtifact[]
): ObservatoryTimelineEvent[] {
  const events: ObservatoryTimelineEvent[] = [
    ...heartbeats.map((heartbeat) => ({
      id: `heartbeat:${heartbeat.heartbeat_id}`,
      kind: "heartbeat" as const,
      at: heartbeat.recorded_at,
      label: `${heartbeat.agent_runtime} · ${heartbeat.status}`,
      detail: heartbeat.note || heartbeat.task_urn || "workspace heartbeat",
      taskCode: heartbeat.task_urn.split("/").pop(),
    })),
    ...leases.map((lease) => ({
      id: `lease:${lease.taskUrn}:${lease.sessionId}`,
      kind: "lease" as const,
      at: lease.acquiredAt,
      label: `Lease · ${lease.agentRuntime}`,
      detail: `${lease.taskUrn} · expires ${lease.expiresAt}`,
      taskCode: lease.taskUrn.split("/").pop(),
    })),
    ...proofs.map((proof) => ({
      id: `proof:${proof.envelope_sha256}`,
      kind: "proof" as const,
      at: proof.recorded_at,
      label: `Proof sealed · ${proof.task_code}`,
      detail: proof.envelope_sha256,
      planId: proof.plan_id,
      taskCode: proof.task_code,
    })),
    ...artifacts.map((artifact) => ({
      id: `artifact:${artifact.id}`,
      kind: "artifact" as const,
      at: artifact.modifiedAt,
      label: `${artifact.kind} · ${artifact.path}`,
      detail: `${artifact.size} bytes · ${artifact.sha256.slice(0, 16)}`,
      planId: artifact.planId,
      taskCode: artifact.taskCode,
    })),
  ];
  return events.sort((left, right) => right.at.localeCompare(left.at)).slice(0, 100);
}
function deriveNextAction(plans: readonly ObservatoryPlanSnapshot[], leases: readonly ActiveLease[], services: readonly DiscoveredService[], repos: readonly WorkspaceRepoState[], proofCount: number): ObservatoryNextAction {
  const staleLease = leases.find((lease) => Date.parse(lease.expiresAt) <= Date.now());
  if (staleLease) return { kind: "recover", label: `Release ${staleLease.taskUrn}`, taskCode: staleLease.taskUrn, reason: "Lease expiry detected; reclaim before new work." };
  const blocked = plans.flatMap((plan) => plan.tasks.filter((task) => task.status === "blocked").map((task) => ({ plan, task })))[0];
  if (blocked) return { kind: "inspect", label: `Inspect ${blocked.task.code}`, planId: blocked.plan.planId, taskCode: blocked.task.code, reason: `${blocked.plan.planId} has a blocked task on the active frontier.` };
  const ready = plans.flatMap((plan) => plan.tasks.filter((task) => task.ready && task.status !== "done" && task.status !== "skipped").map((task) => ({ plan, task })))[0];
  if (ready) return { kind: "claim", label: `Claim ${ready.task.code}`, planId: ready.plan.planId, taskCode: ready.task.code, reason: `${ready.plan.planId} exposes an executable frontier task.` };
  const offline = services.find((service) => !service.online);
  if (offline) return { kind: "inspect", label: `Inspect ${offline.name}`, reason: `${offline.name} is offline on port ${offline.port}.` };
  const dirtyRepo = repos.find((repo) => repo.dirtyCount > 0);
  if (dirtyRepo) return { kind: "verify", label: `Verify ${dirtyRepo.name}`, reason: `${dirtyRepo.name} has ${dirtyRepo.dirtyCount} uncommitted changes.` };
  if (proofCount === 0 && plans.length > 0) return { kind: "verify", label: "Seal first proof", reason: "No proof envelope is recorded for the discovered plans." };
  return { kind: "idle", label: "No action required", reason: "The workspace has no detected recovery, frontier, or verification action." };
}

export async function collectObservatorySnapshot(
  store: BrainStorageDriver,
  repoRoot: string
): Promise<ObservatorySnapshot> {
  const [bundles, leases, services, detectedAgents, repos] = await Promise.all([
    discoverPlans(repoRoot),
    listActiveLeases(store),
    probeLocalServices(),
    detectRunningAgents(),
    scanWorkspaceRepos(repoRoot),
  ]);

  const plans: ObservatoryPlanSnapshot[] = bundles.map((bundle) => {
    const allTasks = bundle.waves.flatMap((w) => w.tasks);
    const dagResult = buildWorkGraphDag(allTasks);
    const frontierSet = new Set(selectDisjointFrontier(dagResult, 8).map((n) => n.code));
    const isDone = (s: string) => s === "done" || s === "skipped";
    const done = allTasks.filter((t) => isDone(t.lifecycle.status)).length;
    const blocked = allTasks.filter((t) => t.lifecycle.status === "blocked").length;
    const inProgress = allTasks.filter((t) => t.lifecycle.status === "in_progress").length;

    const tasks: ObservatoryTaskRow[] = bundle.waves.flatMap((wave) =>
      wave.tasks.map((t) => ({
        code: t.code,
        urn: t.urn,
        planId: bundle.manifest.plan_id,
        waveId: wave.wave_id,
        title: t.title,
        status: t.lifecycle.status,
        tier: t.lifecycle.model_tier ?? bundle.manifest.execution_policy.default_model_tier,
        risk: t.lifecycle.risk_tier ?? "R1",
        attempts: t.lifecycle.attempts,
        ownerFiles: t.governance.owner_files,
        dependsOn: t.graph.depends_on,
        ready: frontierSet.has(t.code),
        kind: t.kind,
        deliveryStage: t.lifecycle.delivery_stage,
        ownerGlobs: t.governance.owner_globs ?? [],
        invariants: t.governance.invariants ?? [],
        doNot: t.governance.do_not ?? [],
        verifyCommands: t.verification.commands.map((c) => ({
          cmd: c.cmd,
          expectedExitCode: c.expected_exit_code,
          expectedOutput: c.expected_output,
        })),
        acceptanceCriteria: t.verification.acceptance_criteria,
        depth: dagResult.nodes.find((n) => n.code === t.code)?.depth ?? 0,
        onCriticalPath: dagResult.nodes.find((n) => n.code === t.code)?.onCriticalPath ?? false,
      }))
    );

    return {
      planId: bundle.manifest.plan_id,
      title: bundle.manifest.title,
      total: allTasks.length,
      done,
      blocked,
      inProgress,
      pct: allTasks.length === 0 ? 0 : Math.round((done / allTasks.length) * 100),
      frontier: [...frontierSet],
      waves: bundle.waves.map((w) => ({
        id: w.wave_id,
        title: w.title,
        done: w.tasks.filter((t) => isDone(t.lifecycle.status)).length,
        total: w.tasks.length,
      })),
      tasks,
    };
  });

  const heartbeats = listRecentHeartbeats(store, 25);
  const proofs = store.all(
    "SELECT task_code, plan_id, envelope_sha256, recorded_at FROM proof_ledger ORDER BY recorded_at DESC LIMIT 25;"
  ) as ObservatorySnapshot["proofs"][number][];
  const episodes = store.all(
    "SELECT kind, summary_redacted, failure_pattern, recorded_at FROM episodic_memory ORDER BY recorded_at DESC LIMIT 20;"
  ) as ObservatorySnapshot["episodes"][number][];
  const agentEcosystem = detectAgentEcosystem(detectedAgents);
  const swarm = getSwarmSnapshot(store);

  const health: ObservatoryHealthSummary = {
    readyTasks: plans.reduce((count, plan) => count + plan.tasks.filter((task) => task.ready && task.status !== "done" && task.status !== "skipped").length, 0),
    blockedTasks: plans.reduce((count, plan) => count + plan.blocked, 0),
    inProgressTasks: plans.reduce((count, plan) => count + plan.inProgress, 0),
    activeLeases: leases.length,
    staleLeases: leases.filter((lease) => Date.parse(lease.expiresAt) <= Date.now()).length,
    dirtyRepositories: repos.filter((repo) => repo.dirtyCount > 0).length,
    offlineServices: services.filter((service) => !service.online).length,
    proofCount: proofs.length,
  };
  const artifacts = await collectArtifacts(repoRoot);
  const timeline = buildTimeline(heartbeats, leases, proofs, artifacts);
  const nextAction = deriveNextAction(plans, leases, services, repos, proofs.length);

  const dag: DagSnapshot[] = bundles.map((bundle) => {
    const allTasks = bundle.waves.flatMap((w) => w.tasks);
    const dagResult = buildWorkGraphDag(allTasks);
    const nodes: DagNodeSnapshot[] = dagResult.nodes.map((n) => ({
      code: n.code,
      urn: n.urn,
      title: n.title,
      state: n.state,
      depth: n.depth,
      dependsOn: n.dependsOn,
      ownerFiles: n.ownerFiles,
      onCriticalPath: n.onCriticalPath,
      priority: n.priority,
      waveOrder: n.waveOrder,
    }));
    const adjacency: { from: string; to: string }[] = [];
    dagResult.adjacency.forEach((targets, from) => {
      for (const to of targets) {
        adjacency.push({ from, to });
      }
    });
    return {
      planId: bundle.manifest.plan_id,
      nodes,
      cycles: dagResult.cycles,
      criticalPathIds: dagResult.criticalPathIds,
      adjacency,
    };
  });

  const serviceSamples: ServiceSample[] = services.map((svc) => ({
    serviceId: svc.id,
    timestamp: new Date().toISOString(),
    online: svc.online,
    latencyMs: svc.latencyMs,
  }));

  const episodeMetadata: EpisodeMetadata[] = episodes.map((ep, idx) => ({
    id: `ep:${ep.recorded_at}:${idx}`,
    kind: ep.kind,
    summaryRedacted: ep.summary_redacted,
    failurePattern: ep.failure_pattern,
    recordedAt: ep.recorded_at,
    importance: 5,
    accessCount: 0,
    status: "recorded",
    provenanceHash: createHash("sha256").update(`${ep.kind}:${ep.summary_redacted}:${ep.recorded_at}`).digest("hex").slice(0, 16),
  }));

  return {
    generatedAt: new Date().toISOString(),
    repoRoot,
    plans,
    health,
    nextAction,
    artifacts,
    timeline,
    leases,
    heartbeats,
    proofs,
    episodes,
    services,
    detectedAgents,
    agentEcosystem,
    swarm,
    repos,
    dag,
    serviceSamples,
    episodeMetadata,
  };
}
