/**
 * Plan snapshot, DAG snapshot, health summary, and full Observatory snapshot assembly.
 */

import { createHash } from "node:crypto";
import type { BrainStorageDriver } from "../brain/storage.js";
import { discoverPlans } from "../core/loader.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../core/dag.js";
import { listActiveLeases } from "../runner/lease-manager.js";
import { listRecentHeartbeats } from "../cli-ops.js";
import {
  collectAgentTelemetry,
  detectAgentEcosystem,
  detectRunningAgents,
} from "../swarm/agent-ecosystem.js";
import { getSwarmSnapshot } from "../swarm/swarm-engine.js";
import { probeLocalServices, scanWorkspaceRepos } from "./discovery-services.js";
import { buildTimeline, collectArtifacts, deriveNextAction } from "./discovery-insights.js";
import type {
  DagNodeSnapshot,
  DagSnapshot,
  EpisodeMetadata,
  ObservatoryHealthSummary,
  ObservatoryPlanSnapshot,
  ObservatoryProofRow,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  ServiceSample,
} from "./discovery-types.js";
import type { PlanTaskIR } from "../core/types.js";

function toTaskRow(
  t: PlanTaskIR,
  planId: string,
  waveId: string,
  defaultTier: string,
  frontierSet: Set<string>,
  dagNodes: readonly { code: string; depth: number; onCriticalPath: boolean }[]
): ObservatoryTaskRow {
  const node = dagNodes.find((n) => n.code === t.code);
  return {
    code: t.code,
    urn: t.urn,
    planId,
    waveId,
    title: t.title,
    status: t.lifecycle.status,
    tier: t.lifecycle.model_tier ?? defaultTier,
    risk: t.lifecycle.risk_tier ?? "R1",
    attempts: t.lifecycle.attempts,
    ownerFiles: t.governance.owner_files,
    dependsOn: t.graph.depends_on,
    ready: frontierSet.has(t.code),
    kind: t.kind,
    deliveryStage: t.lifecycle.delivery_stage,
    ownerGlobs: t.governance.owner_globs ?? [],
    invariants: (t.governance.invariants ?? []).map((i) => ({ id: i.id, rule: i.rule })),
    doNot: t.governance.do_not ?? [],
    verifyCommands: t.verification.commands.map((c) => ({
      cmd: c.cmd,
      expectedExitCode: c.expected_exit_code,
      expectedOutput: c.expected_output,
    })),
    acceptanceCriteria: t.verification.acceptance_criteria,
    depth: node?.depth ?? 0,
    onCriticalPath: node?.onCriticalPath ?? false,
  };
}

const DONE_STATUSES = new Set(["done", "skipped"]);
const isDone = (s: string): boolean => DONE_STATUSES.has(s);

export function buildPlanSnapshot(bundle: Awaited<ReturnType<typeof discoverPlans>>[number]): ObservatoryPlanSnapshot {
  const allTasks = bundle.waves.flatMap((w) => w.tasks);
  const dagResult = buildWorkGraphDag(allTasks);
  const frontierSet = new Set(selectDisjointFrontier(dagResult, 8).map((n) => n.code));
  const done = allTasks.filter((t) => isDone(t.lifecycle.status)).length;
  const blocked = allTasks.filter((t) => t.lifecycle.status === "blocked").length;
  const inProgress = allTasks.filter((t) => t.lifecycle.status === "in_progress").length;
  const defaultTier = bundle.manifest.execution_policy.default_model_tier;

  const tasks: ObservatoryTaskRow[] = bundle.waves.flatMap((wave) =>
    wave.tasks.map((t) =>
      toTaskRow(t, bundle.manifest.plan_id, wave.wave_id, defaultTier, frontierSet, dagResult.nodes)
    )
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
}

export function buildDagSnapshot(bundle: Awaited<ReturnType<typeof discoverPlans>>[number]): DagSnapshot {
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
}

function buildHealth(
  plans: readonly ObservatoryPlanSnapshot[],
  leaseCount: number,
  staleLeases: number,
  repos: readonly { dirtyCount: number }[],
  services: readonly { online: boolean }[],
  proofCount: number
): ObservatoryHealthSummary {
  const readyTasks = plans.reduce(
    (count, plan) =>
      count +
      plan.tasks.filter(
        (task) => task.ready && task.status !== "done" && task.status !== "skipped"
      ).length,
    0
  );
  return {
    readyTasks,
    blockedTasks: plans.reduce((count, plan) => count + plan.blocked, 0),
    inProgressTasks: plans.reduce((count, plan) => count + plan.inProgress, 0),
    activeLeases: leaseCount,
    staleLeases,
    dirtyRepositories: repos.filter((repo) => repo.dirtyCount > 0).length,
    offlineServices: services.filter((service) => !service.online).length,
    proofCount,
  };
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

  const plans: ObservatoryPlanSnapshot[] = bundles.map(buildPlanSnapshot);
  const heartbeats = listRecentHeartbeats(store, 25);
  const proofs = store.all(
    "SELECT task_code, plan_id, envelope_sha256, recorded_at " +
      "FROM proof_ledger ORDER BY recorded_at DESC LIMIT 25;"
  ) as ObservatoryProofRow[];
  const episodes = store.all(
    "SELECT kind, summary_redacted, failure_pattern, recorded_at " +
      "FROM episodic_memory ORDER BY recorded_at DESC LIMIT 20;"
  ) as ObservatorySnapshot["episodes"][number][];
  const rawEcosystem = detectAgentEcosystem(detectedAgents);
  const telemetry = await collectAgentTelemetry({
    ecosystem: rawEcosystem,
    heartbeats,
    leases,
    repoRoot,
    knownRepoNames: repos.map((r) => r.name),
  });
  const agentEcosystem = telemetry.ecosystem;
  const agentSessions = telemetry.sessions;
  const swarm = getSwarmSnapshot(store);

  const staleLeaseCount = leases.filter((lease) => Date.parse(lease.expiresAt) <= Date.now()).length;
  const health = buildHealth(plans, leases.length, staleLeaseCount, repos, services, proofs.length);
  const artifacts = await collectArtifacts(repoRoot);
  const timeline = buildTimeline(heartbeats, leases, proofs, artifacts);
  const nextAction = deriveNextAction(plans, leases, services, repos, proofs.length);
  const dag: DagSnapshot[] = bundles.map(buildDagSnapshot);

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
    provenanceHash: createHash("sha256")
      .update(`${ep.kind}:${ep.summary_redacted}:${ep.recorded_at}`)
      .digest("hex")
      .slice(0, 16),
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
    agentSessions,
    swarm,
    repos,
    dag,
    serviceSamples,
    episodeMetadata,
  };
}
