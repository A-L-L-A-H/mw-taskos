/**
 * Plan snapshot, DAG snapshot, health summary, single-workspace Observatory snapshot,
 * and multi-workspace federated snapshot assembly with filtering and URN deduplication.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { initializeBrainSchema } from "../brain/schema.js";
import { InMemoryBrainStore, openBrainStore, type BrainStorageDriver } from "../brain/storage.js";
import { discoverPlans } from "../core/loader.js";
import { buildWorkGraphDag, selectDisjointFrontier } from "../core/dag.js";
import { parseWorkUrn } from "../core/urn.js";
import type { LoadedPlanBundle, PlanTaskIR } from "../core/types.js";
import {
  listActiveLeases,
  listStaleAndReapedLeases,
  type ActiveLease,
  type StaleLeaseRecord,
} from "../runner/lease-manager.js";
import { listLatestHeartbeatsPerSession, type HeartbeatRecord } from "../cli-ops.js";
import {
  collectAgentTelemetry,
  detectAgentEcosystem,
  detectRunningAgents,
} from "../swarm/agent-ecosystem.js";
import { getSwarmSnapshot } from "../swarm/swarm-engine.js";
import { probeLocalServices, scanWorkspaceRepos } from "./discovery-services.js";
import { buildTimeline, collectArtifacts, deriveNextAction } from "./discovery-insights.js";
import {
  detectGithubAccountsForDir,
  loadOrScanRegistry,
  type WorkspaceRegistry,
  type WorkspaceRegistryEntry,
} from "./workspace-registry.js";
import type {
  DagNodeSnapshot,
  DagSnapshot,
  DetectedProcessAgent,
  DiscoveredService,
  EpisodeMetadata,
  ObservatoryArtifact,
  ObservatoryEpisodeRow,
  ObservatoryHealthSummary,
  ObservatoryPlanSnapshot,
  ObservatoryProofRow,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  ServiceSample,
  WorkspaceRepoState,
} from "./discovery-types.js";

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

interface HostDiscoveryContext {
  readonly services: DiscoveredService[];
  readonly detectedAgents: DetectedProcessAgent[];
}

async function collectSnapshotWithHost(
  store: BrainStorageDriver,
  repoRoot: string,
  host?: HostDiscoveryContext
): Promise<{
  snapshot: ObservatorySnapshot;
  bundles: readonly LoadedPlanBundle[];
  staleLeaseRecords: readonly StaleLeaseRecord[];
}> {
  const [bundles, leases, services, detectedAgents, repos] = await Promise.all([
    discoverPlans(repoRoot),
    listActiveLeases(store),
    host ? Promise.resolve(host.services) : probeLocalServices(),
    host ? Promise.resolve(host.detectedAgents) : detectRunningAgents(),
    scanWorkspaceRepos(repoRoot),
  ]);

  const plans: ObservatoryPlanSnapshot[] = bundles.map(buildPlanSnapshot);
  const heartbeats = listLatestHeartbeatsPerSession(store, 50);
  const proofs = store.all(
    "SELECT task_code, plan_id, envelope_sha256, recorded_at " +
      "FROM proof_ledger ORDER BY recorded_at DESC LIMIT 25;"
  ) as ObservatoryProofRow[];
  const episodes = store.all(
    "SELECT kind, summary_redacted, failure_pattern, recorded_at " +
      "FROM episodic_memory ORDER BY recorded_at DESC LIMIT 20;"
  ) as ObservatoryEpisodeRow[];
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

  const staleLeaseRecords = listStaleAndReapedLeases(store);
  const staleLeaseCount = staleLeaseRecords.length;
  const health = buildHealth(plans, leases.length, staleLeaseCount, repos, services, proofs.length);
  const artifacts = await collectArtifacts(repoRoot);
  const timeline = buildTimeline(heartbeats, leases, proofs, artifacts);
  const nextAction = deriveNextAction(plans, leases, services, repos, proofs.length, staleLeaseRecords);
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
    bundles,
    staleLeaseRecords,
    snapshot: {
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
    },
  };
}

export async function collectObservatorySnapshot(
  store: BrainStorageDriver,
  repoRoot: string
): Promise<ObservatorySnapshot> {
  const { snapshot } = await collectSnapshotWithHost(store, repoRoot);
  return snapshot;
}

export type FederatedScope = "global" | "workspace" | "github-account";

export interface FederatedSnapshotFilter {
  readonly scope?: FederatedScope;
  readonly workspace?: string;
  readonly githubAccount?: string;
}

export interface CollectFederatedSnapshotOptions {
  readonly registry?: WorkspaceRegistry;
  readonly registryPath?: string;
  readonly activeRepoRoot?: string;
  readonly activeStore?: BrainStorageDriver;
  readonly storesByWorkspace?: ReadonlyMap<string, BrainStorageDriver>;
  readonly filter?: FederatedSnapshotFilter;
}

export interface FederatedTaskSource {
  readonly workspacePath: string;
  readonly workspaceName: string;
  readonly githubAccount?: string;
  readonly planId: string;
  readonly waveId: string;
  readonly code: string;
  readonly title: string;
  readonly status: string;
  readonly deliveryStage: string;
  readonly attempts: number;
  readonly tier: string;
  readonly risk: string;
  readonly ready: boolean;
  readonly ownerFiles: readonly string[];
  readonly dependsOn: readonly string[];
}

export type UrnConflictKind =
  | "status_mismatch"
  | "title_mismatch"
  | "ownership_mismatch"
  | "dependency_mismatch"
  | "delivery_stage_mismatch"
  | "metadata_mismatch";

export interface FederatedUrnConflict {
  readonly urn: string;
  readonly kinds: readonly UrnConflictKind[];
  readonly reason: string;
  readonly chosenWorkspacePath: string;
  readonly occurrences: readonly FederatedTaskSource[];
}

export interface FederatedDedupedUrn {
  readonly urn: string;
  readonly count: number;
  readonly conflicted: boolean;
  readonly chosenWorkspacePath: string;
  readonly workspaces: readonly string[];
}

export interface FederatedTaskRow extends ObservatoryTaskRow {
  readonly workspacePath: string;
  readonly workspaceName: string;
  readonly githubAccount?: string;
  readonly hasConflict: boolean;
  readonly conflictKinds: readonly UrnConflictKind[];
  readonly duplicateCount: number;
  readonly sources: readonly FederatedTaskSource[];
}

export interface FederatedPlanSnapshot extends ObservatoryPlanSnapshot {
  readonly workspacePath: string;
  readonly workspaceName: string;
  readonly githubAccount?: string;
  readonly repoOrg?: string;
}

export interface FederatedWorkspaceDescriptor {
  readonly path: string;
  readonly name: string;
  readonly kind: WorkspaceRegistryEntry["kind"];
  readonly planIds: readonly string[];
  readonly githubAccount?: string;
  readonly githubAccounts: readonly string[];
}

export interface FederatedWorkspaceSummary extends FederatedWorkspaceDescriptor {
  readonly status: "ok" | "missing" | "error";
  readonly error?: string;
  readonly planCount: number;
  readonly taskCount: number;
  readonly repoCount: number;
}

export interface FederatedSnapshotStats {
  readonly totalWorkspaces: number;
  readonly matchedWorkspaces: number;
  readonly failedWorkspaces: number;
  readonly totalRawTasks: number;
  readonly deduplicatedTasks: number;
  readonly duplicateUrnCount: number;
  readonly conflictCount: number;
}

export interface FederatedSnapshot extends ObservatorySnapshot {
  readonly mode: "federated";
  readonly filter: {
    readonly scope: FederatedScope;
    readonly workspace?: string;
    readonly githubAccount?: string;
  };
  readonly workspaces: readonly FederatedWorkspaceSummary[];
  readonly availableWorkspaces: readonly FederatedWorkspaceDescriptor[];
  readonly availableGithubAccounts: readonly string[];
  readonly plans: readonly FederatedPlanSnapshot[];
  readonly tasks: readonly FederatedTaskRow[];
  readonly conflicts: readonly FederatedUrnConflict[];
  readonly dedupedUrns: readonly FederatedDedupedUrn[];
  readonly stats: FederatedSnapshotStats;
}

function canonicalWorkspaceKey(absPath: string): string {
  const trimmed = absPath.replace(/[\\/]+$/, "") || absPath;
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

function dedupeStringsCaseInsensitive(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const trimmed = val.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function describeRegistryEntry(entry: WorkspaceRegistryEntry): FederatedWorkspaceDescriptor {
  const absPath = resolve(entry.path);
  const detected = existsSync(absPath)
    ? detectGithubAccountsForDir(absPath, entry.planIds.length > 0 ? entry.planIds : undefined)
    : [];
  const githubAccounts = dedupeStringsCaseInsensitive([
    ...(entry.githubAccount ? [entry.githubAccount] : []),
    ...(entry.githubAccounts ?? []),
    ...detected,
  ]);
  return {
    path: absPath,
    name: entry.name,
    kind: entry.kind,
    planIds: [...entry.planIds],
    githubAccount: githubAccounts[0],
    githubAccounts,
  };
}

function normalizeRegistryEntries(options?: CollectFederatedSnapshotOptions): WorkspaceRegistryEntry[] {
  const registry =
    options?.registry ??
    loadOrScanRegistry({
      registryPath: options?.registryPath,
      ...(options?.activeRepoRoot ? { roots: [options.activeRepoRoot] } : {}),
    });

  const rawEntries: WorkspaceRegistryEntry[] =
    registry.entries.length > 0
      ? [...registry.entries]
      : options?.activeRepoRoot
        ? [
            {
              path: resolve(options.activeRepoRoot),
              name: resolve(options.activeRepoRoot).split(/[\\/]/).pop() ?? "workspace",
              kind: existsSync(join(options.activeRepoRoot, ".plan")) ? "plan-hub" : "git-repo",
              planIds: [],
              gitRepoCount: existsSync(join(options.activeRepoRoot, ".git")) ? 1 : 0,
              score: 1,
              lastSeenAt: new Date().toISOString(),
            },
          ]
        : [];

  const seen = new Set<string>();
  const deduped: WorkspaceRegistryEntry[] = [];
  for (const entry of rawEntries) {
    const absPath = resolve(entry.path);
    const key = canonicalWorkspaceKey(absPath);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ ...entry, path: absPath });
  }
  return deduped;
}

function resolveEffectiveFilter(
  filter: FederatedSnapshotFilter | undefined,
  activeRepoRoot: string | undefined
): { readonly scope: FederatedScope; readonly workspace?: string; readonly githubAccount?: string } {
  const workspace = filter?.workspace?.trim() || undefined;
  const githubAccount = filter?.githubAccount?.trim() || undefined;
  const scope: FederatedScope =
    filter?.scope ??
    (workspace ? "workspace" : githubAccount ? "github-account" : "global");

  if (scope === "workspace") {
    return {
      scope,
      workspace: workspace ?? activeRepoRoot,
      ...(githubAccount ? { githubAccount } : {}),
    };
  }
  if (scope === "github-account") {
    return {
      scope,
      ...(workspace ? { workspace } : {}),
      githubAccount,
    };
  }
  return {
    scope: "global",
    ...(workspace ? { workspace } : {}),
    ...(githubAccount ? { githubAccount } : {}),
  };
}

function matchesWorkspaceFilter(
  descriptor: FederatedWorkspaceDescriptor,
  targetWorkspace: string | undefined
): boolean {
  if (!targetWorkspace) return false;
  const resolvedTarget = canonicalWorkspaceKey(resolve(targetWorkspace));
  if (canonicalWorkspaceKey(descriptor.path) === resolvedTarget) return true;
  return descriptor.name.toLowerCase() === targetWorkspace.toLowerCase();
}

function resolvePlanGithubAccount(
  bundle: LoadedPlanBundle,
  descriptor: FederatedWorkspaceDescriptor
): string | undefined {
  const repoOrg = bundle.manifest.repo.org.trim();
  const primaryWsAccount = descriptor.githubAccount;
  if (repoOrg && repoOrg.toLowerCase() !== "org") return repoOrg;
  return primaryWsAccount ?? (repoOrg || undefined);
}

function planMatchesGithubAccount(
  bundle: LoadedPlanBundle,
  remoteAccounts: readonly string[],
  targetAccountLower: string
): boolean {
  const repoOrgLower = bundle.manifest.repo.org.trim().toLowerCase();
  if (repoOrgLower === targetAccountLower) return true;
  for (const wave of bundle.waves) {
    for (const task of wave.tasks) {
      const parsed = parseWorkUrn(task.urn);
      if (parsed?.org.toLowerCase() === targetAccountLower) return true;
    }
  }
  if (!repoOrgLower || repoOrgLower === "org") {
    return remoteAccounts.some((acc) => acc.toLowerCase() === targetAccountLower);
  }
  return false;
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const a = [...left].sort();
  const b = [...right].sort();
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

function detectConflictKinds(
  baseline: FederatedTaskSource,
  candidate: FederatedTaskSource
): UrnConflictKind[] {
  const kinds: UrnConflictKind[] = [];
  if (baseline.status !== candidate.status) kinds.push("status_mismatch");
  if (baseline.deliveryStage !== candidate.deliveryStage) kinds.push("delivery_stage_mismatch");
  if (baseline.title !== candidate.title) kinds.push("title_mismatch");
  if (!sameStringSet(baseline.ownerFiles, candidate.ownerFiles)) kinds.push("ownership_mismatch");
  if (!sameStringSet(baseline.dependsOn, candidate.dependsOn)) kinds.push("dependency_mismatch");
  if (
    baseline.planId !== candidate.planId ||
    baseline.waveId !== candidate.waveId ||
    baseline.code !== candidate.code ||
    baseline.tier !== candidate.tier ||
    baseline.risk !== candidate.risk ||
    baseline.attempts !== candidate.attempts
  ) {
    kinds.push("metadata_mismatch");
  }
  return kinds;
}

function toTaskSource(
  task: ObservatoryTaskRow,
  workspacePath: string,
  workspaceName: string,
  githubAccount: string | undefined
): FederatedTaskSource {
  return {
    workspacePath,
    workspaceName,
    ...(githubAccount ? { githubAccount } : {}),
    planId: task.planId,
    waveId: task.waveId,
    code: task.code,
    title: task.title,
    status: task.status,
    deliveryStage: task.deliveryStage,
    attempts: task.attempts,
    tier: task.tier,
    risk: task.risk,
    ready: task.ready,
    ownerFiles: task.ownerFiles,
    dependsOn: task.dependsOn,
  };
}

interface RawTaskOccurrence {
  readonly task: ObservatoryTaskRow;
  readonly source: FederatedTaskSource;
}

function deduplicateTaskOccurrences(
  rawOccurrences: readonly RawTaskOccurrence[],
  activeRepoRoot?: string
): {
  tasks: FederatedTaskRow[];
  conflicts: FederatedUrnConflict[];
  dedupedUrns: FederatedDedupedUrn[];
} {
  const byUrn = new Map<string, RawTaskOccurrence[]>();
  for (const occ of rawOccurrences) {
    const existing = byUrn.get(occ.task.urn);
    if (existing) existing.push(occ);
    else byUrn.set(occ.task.urn, [occ]);
  }

  const activeKey = activeRepoRoot ? canonicalWorkspaceKey(resolve(activeRepoRoot)) : null;
  const tasks: FederatedTaskRow[] = [];
  const conflicts: FederatedUrnConflict[] = [];
  const dedupedUrns: FederatedDedupedUrn[] = [];

  for (const [urn, group] of byUrn.entries()) {
    const chosenOcc =
      (activeKey
        ? group.find((occ) => canonicalWorkspaceKey(occ.source.workspacePath) === activeKey)
        : undefined) ?? group[0]!;

    const conflictKindSet = new Set<UrnConflictKind>();
    const baseline = group[0]!.source;
    for (let idx = 1; idx < group.length; idx++) {
      for (const kind of detectConflictKinds(baseline, group[idx]!.source)) {
        conflictKindSet.add(kind);
      }
    }

    const conflictKinds = [...conflictKindSet];
    const hasConflict = conflictKinds.length > 0;
    const sources = group.map((g) => g.source);
    const workspaces = [...new Set(sources.map((s) => s.workspacePath))];

    if (group.length > 1) {
      dedupedUrns.push({
        urn,
        count: group.length,
        conflicted: hasConflict,
        chosenWorkspacePath: chosenOcc.source.workspacePath,
        workspaces,
      });
    }

    if (hasConflict) {
      conflicts.push({
        urn,
        kinds: conflictKinds,
        reason: `${urn} has conflicting definitions across ${workspaces.length} workspace(s): ${conflictKinds.join(", ")}`,
        chosenWorkspacePath: chosenOcc.source.workspacePath,
        occurrences: sources,
      });
    }

    tasks.push({
      ...chosenOcc.task,
      workspacePath: chosenOcc.source.workspacePath,
      workspaceName: chosenOcc.source.workspaceName,
      ...(chosenOcc.source.githubAccount ? { githubAccount: chosenOcc.source.githubAccount } : {}),
      hasConflict,
      conflictKinds,
      duplicateCount: group.length,
      sources,
    });
  }

  return { tasks, conflicts, dedupedUrns };
}

function buildDeduplicatedHealth(
  tasks: readonly FederatedTaskRow[],
  leases: readonly ActiveLease[],
  repos: readonly WorkspaceRepoState[],
  services: readonly DiscoveredService[],
  proofCount: number,
  staleLeaseRecords?: readonly StaleLeaseRecord[]
): ObservatoryHealthSummary {
  const readyTasks = tasks.filter(
    (task) => task.ready && task.status !== "done" && task.status !== "skipped"
  ).length;
  const blockedTasks = tasks.filter((task) => task.status === "blocked").length;
  const inProgressTasks = tasks.filter((task) => task.status === "in_progress").length;
  const staleLeases =
    staleLeaseRecords !== undefined
      ? staleLeaseRecords.length
      : leases.filter((lease) => Date.parse(lease.expiresAt) <= Date.now()).length;

  return {
    readyTasks,
    blockedTasks,
    inProgressTasks,
    activeLeases: leases.length,
    staleLeases,
    dirtyRepositories: repos.filter((repo) => repo.dirtyCount > 0).length,
    offlineServices: services.filter((service) => !service.online).length,
    proofCount,
  };
}

/**
 * Collect and merge snapshots across all registered workspaces with
 * Global / Workspace / GitHub Account filtering and URN deduplication
 * (surfacing divergent conflicts cleanly instead of dropping them silently).
 */
export async function collectFederatedSnapshot(
  options?: CollectFederatedSnapshotOptions
): Promise<FederatedSnapshot> {
  const effectiveFilter = resolveEffectiveFilter(options?.filter, options?.activeRepoRoot);
  const registryEntries = normalizeRegistryEntries(options);
  const availableWorkspaces = registryEntries.map(describeRegistryEntry);
  const availableGithubAccounts = dedupeStringsCaseInsensitive(
    availableWorkspaces.flatMap((ws) => ws.githubAccounts)
  ).sort((a, b) => a.localeCompare(b));

  const targetAccountLower = effectiveFilter.githubAccount?.toLowerCase();
  const matchedDescriptors = availableWorkspaces.filter((descriptor) => {
    if (
      (effectiveFilter.scope === "workspace" || effectiveFilter.workspace) &&
      !matchesWorkspaceFilter(descriptor, effectiveFilter.workspace)
    ) {
      return false;
    }
    if (effectiveFilter.scope === "github-account" && !targetAccountLower) {
      return false;
    }
    if (targetAccountLower) {
      return descriptor.githubAccounts.some((acc) => acc.toLowerCase() === targetAccountLower);
    }
    return true;
  });

  const [services, detectedAgents] = await Promise.all([
    probeLocalServices(),
    detectRunningAgents(),
  ]);
  const hostContext: HostDiscoveryContext = { services, detectedAgents };

  const activeKey = options?.activeRepoRoot
    ? canonicalWorkspaceKey(resolve(options.activeRepoRoot))
    : null;
  const storesByKey = new Map<string, BrainStorageDriver>();
  if (options?.storesByWorkspace) {
    for (const [wsPath, store] of options.storesByWorkspace.entries()) {
      storesByKey.set(canonicalWorkspaceKey(resolve(wsPath)), store);
    }
  }

  const openedStores: BrainStorageDriver[] = [];
  const workspaceSummaries: FederatedWorkspaceSummary[] = [];
  const mergedPlans: FederatedPlanSnapshot[] = [];
  const rawTaskOccurrences: RawTaskOccurrence[] = [];
  const mergedLeases: ActiveLease[] = [];
  const mergedStaleLeases: StaleLeaseRecord[] = [];
  const mergedHeartbeats: HeartbeatRecord[] = [];
  const mergedProofs: ObservatoryProofRow[] = [];
  const mergedEpisodes: ObservatoryEpisodeRow[] = [];
  const mergedEpisodeMetadata: EpisodeMetadata[] = [];
  const mergedArtifacts: ObservatoryArtifact[] = [];
  const mergedRepos: WorkspaceRepoState[] = [];
  const mergedDag: DagSnapshot[] = [];
  const mergedSessions: NonNullable<ObservatorySnapshot["agentSessions"]>[number][] = [];
  const seenLeaseKeys = new Set<string>();
  const seenStaleLeaseKeys = new Set<string>();
  const seenHeartbeatIds = new Set<string>();
  const seenProofKeys = new Set<string>();
  const seenRepoKeys = new Set<string>();

  let primarySnapshot: ObservatorySnapshot | null = null;
  let failedWorkspaces = 0;

  try {
    for (const descriptor of matchedDescriptors) {
      if (!existsSync(descriptor.path)) {
        failedWorkspaces++;
        workspaceSummaries.push({
          ...descriptor,
          status: "missing",
          error: `Workspace path does not exist: ${descriptor.path}`,
          planCount: 0,
          taskCount: 0,
          repoCount: 0,
        });
        continue;
      }

      try {
        const wsKey = canonicalWorkspaceKey(descriptor.path);
        let wsStore = storesByKey.get(wsKey);
        if (!wsStore && options?.activeStore && activeKey === wsKey) {
          wsStore = options.activeStore;
        }
        if (!wsStore) {
          const sqlitePath = join(descriptor.path, ".plan", ".brain", "taskos.sqlite");
          if (existsSync(sqlitePath)) {
            wsStore = await openBrainStore({ dbPath: sqlitePath, mode: "sqlite" });
          } else {
            wsStore = new InMemoryBrainStore();
          }
          initializeBrainSchema(wsStore);
          openedStores.push(wsStore);
        }

        const { snapshot, bundles, staleLeaseRecords } = await collectSnapshotWithHost(
          wsStore,
          descriptor.path,
          hostContext
        );

        if (!primarySnapshot || (activeKey && wsKey === activeKey)) {
          primarySnapshot = snapshot;
        }

        const bundleByPlanId = new Map<string, LoadedPlanBundle>();
        for (const b of bundles) bundleByPlanId.set(b.manifest.plan_id, b);

        let wsTaskCount = 0;
        let wsPlanCount = 0;

        const remoteAccounts = dedupeStringsCaseInsensitive([
          ...detectGithubAccountsForDir(descriptor.path, []),
        ]);

        for (let idx = 0; idx < snapshot.plans.length; idx++) {
          const plan = snapshot.plans[idx]!;
          const bundle = bundleByPlanId.get(plan.planId);
          if (
            targetAccountLower &&
            bundle &&
            !planMatchesGithubAccount(bundle, remoteAccounts, targetAccountLower)
          ) {
            continue;
          }

          const planGithubAccount = bundle
            ? resolvePlanGithubAccount(bundle, descriptor)
            : descriptor.githubAccount;

          wsPlanCount++;
          wsTaskCount += plan.tasks.length;
          mergedPlans.push({
            ...plan,
            workspacePath: descriptor.path,
            workspaceName: descriptor.name,
            ...(planGithubAccount ? { githubAccount: planGithubAccount } : {}),
            ...(bundle?.manifest.repo.org ? { repoOrg: bundle.manifest.repo.org } : {}),
          });

          const dagSnap = snapshot.dag.find((d) => d.planId === plan.planId);
          if (dagSnap) mergedDag.push(dagSnap);

          for (const task of plan.tasks) {
            rawTaskOccurrences.push({
              task,
              source: toTaskSource(task, descriptor.path, descriptor.name, planGithubAccount),
            });
          }
        }

        for (const lease of snapshot.leases) {
          const leaseKey = `${lease.taskUrn}::${lease.sessionId}`;
          if (seenLeaseKeys.has(leaseKey)) continue;
          seenLeaseKeys.add(leaseKey);
          mergedLeases.push(lease);
        }

        for (const stale of staleLeaseRecords) {
          const staleKey = `${stale.taskUrn}::${stale.sessionId}::${stale.released}::${stale.expiresAt}`;
          if (seenStaleLeaseKeys.has(staleKey)) continue;
          seenStaleLeaseKeys.add(staleKey);
          mergedStaleLeases.push(stale);
        }

        for (const hb of snapshot.heartbeats) {
          if (seenHeartbeatIds.has(hb.heartbeat_id)) continue;
          seenHeartbeatIds.add(hb.heartbeat_id);
          mergedHeartbeats.push(hb);
        }

        for (const proof of snapshot.proofs) {
          const proofKey = `${proof.plan_id}:${proof.task_code}:${proof.envelope_sha256}`;
          if (seenProofKeys.has(proofKey)) continue;
          seenProofKeys.add(proofKey);
          mergedProofs.push(proof);
        }

        mergedEpisodes.push(...snapshot.episodes);
        mergedEpisodeMetadata.push(...snapshot.episodeMetadata);

        for (const artifact of snapshot.artifacts) {
          mergedArtifacts.push({
            ...artifact,
            path: `${descriptor.name}/${artifact.path}`,
          });
        }

        for (const repo of snapshot.repos) {
          const repoKey = `${wsKey}::${repo.name.toLowerCase()}`;
          if (seenRepoKeys.has(repoKey)) continue;
          seenRepoKeys.add(repoKey);
          mergedRepos.push(repo);
        }

        if (snapshot.agentSessions) {
          mergedSessions.push(...snapshot.agentSessions);
        }

        workspaceSummaries.push({
          ...descriptor,
          status: "ok",
          planCount: wsPlanCount,
          taskCount: wsTaskCount,
          repoCount: snapshot.repos.length,
        });
      } catch (error) {
        failedWorkspaces++;
        workspaceSummaries.push({
          ...descriptor,
          status: "error",
          error: error instanceof Error ? error.message : String(error),
          planCount: 0,
          taskCount: 0,
          repoCount: 0,
        });
      }
    }
  } finally {
    for (const opened of openedStores) {
      opened.close();
    }
  }

  mergedHeartbeats.sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  mergedProofs.sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  mergedEpisodes.sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  mergedArtifacts.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

  const { tasks, conflicts, dedupedUrns } = deduplicateTaskOccurrences(
    rawTaskOccurrences,
    options?.activeRepoRoot
  );

  const generatedAt = new Date().toISOString();
  const repoRoot =
    options?.activeRepoRoot ??
    matchedDescriptors[0]?.path ??
    availableWorkspaces[0]?.path ??
    process.cwd();

  const serviceSamples: ServiceSample[] = services.map((svc) => ({
    serviceId: svc.id,
    timestamp: generatedAt,
    online: svc.online,
    latencyMs: svc.latencyMs,
  }));

  const rawEcosystem = detectAgentEcosystem(detectedAgents);
  const health = buildDeduplicatedHealth(
    tasks,
    mergedLeases,
    mergedRepos,
    services,
    mergedProofs.length,
    mergedStaleLeases
  );
  const timeline = buildTimeline(
    mergedHeartbeats.slice(0, 50),
    mergedLeases,
    mergedProofs.slice(0, 50),
    mergedArtifacts.slice(0, 100)
  );
  const nextAction = deriveNextAction(
    mergedPlans,
    mergedLeases,
    services,
    mergedRepos,
    mergedProofs.length,
    mergedStaleLeases
  );

  const fallbackSwarm =
    primarySnapshot?.swarm ??
    (() => {
      const mem = new InMemoryBrainStore();
      initializeBrainSchema(mem);
      const s = getSwarmSnapshot(mem);
      mem.close();
      return s;
    })();

  return {
    mode: "federated",
    generatedAt,
    repoRoot,
    filter: effectiveFilter,
    workspaces: workspaceSummaries,
    availableWorkspaces,
    availableGithubAccounts,
    plans: mergedPlans,
    tasks,
    conflicts,
    dedupedUrns,
    stats: {
      totalWorkspaces: availableWorkspaces.length,
      matchedWorkspaces: matchedDescriptors.length,
      failedWorkspaces,
      totalRawTasks: rawTaskOccurrences.length,
      deduplicatedTasks: tasks.length,
      duplicateUrnCount: dedupedUrns.length,
      conflictCount: conflicts.length,
    },
    health,
    nextAction,
    artifacts: mergedArtifacts.slice(0, 200),
    timeline,
    leases: mergedLeases,
    heartbeats: mergedHeartbeats.slice(0, 50),
    proofs: mergedProofs.slice(0, 50),
    episodes: mergedEpisodes.slice(0, 40),
    services,
    detectedAgents,
    agentEcosystem: primarySnapshot?.agentEcosystem ?? rawEcosystem,
    agentSessions: mergedSessions,
    swarm: fallbackSwarm,
    repos: mergedRepos,
    dag: mergedDag,
    serviceSamples,
    episodeMetadata: mergedEpisodeMetadata.slice(0, 40),
  };
}
