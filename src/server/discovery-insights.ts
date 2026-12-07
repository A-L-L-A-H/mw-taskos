/**
 * Artifact collection, timeline assembly, and next-action derivation
 * for the TaskOS Observatory.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import { join, relative } from "node:path";
import type { ActiveLease } from "../runner/lease-manager.js";
import type { HeartbeatRecord } from "../cli-ops.js";
import type {
  DiscoveredService,
  ObservatoryArtifact,
  ObservatoryNextAction,
  ObservatoryPlanSnapshot,
  ObservatoryProofRow,
  ObservatoryTimelineEvent,
  WorkspaceRepoState,
} from "./discovery-types.js";

function classifyArtifact(lowerName: string): ObservatoryArtifact["kind"] {
  if (lowerName.endsWith(".proof.json")) return "proof";
  if (lowerName.endsWith(".png")) return "screenshot";
  if (lowerName.includes("report") || lowerName.includes("audit")) return "report";
  return "evidence";
}

function readArtifactFile(repoRoot: string, absolutePath: string, lowerName: string): ObservatoryArtifact | null {
  const fileStat = statSync(absolutePath);
  if (fileStat.size > 10 * 1024 * 1024) return null;
  const bytes = readFileSync(absolutePath);
  const relativePath = relative(repoRoot, absolutePath).replaceAll("\\", "/");
  const kind = classifyArtifact(lowerName);
  return {
    id: createHash("sha256").update(relativePath).digest("hex").slice(0, 16),
    path: relativePath,
    kind,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: fileStat.size,
    modifiedAt: fileStat.mtime.toISOString(),
  };
}

function isArtifactCandidate(lowerName: string): boolean {
  return (
    lowerName.endsWith(".proof.json") ||
    lowerName.endsWith(".md") ||
    lowerName.endsWith(".png") ||
    lowerName.endsWith(".json")
  );
}

function isSkippableArtifact(name: string): boolean {
  return name === ".brain" || name === "node_modules";
}

function collectArtifactsInDir(repoRoot: string, directory: string, found: ObservatoryArtifact[], depth: number): void {
  if (depth > 5 || found.length >= 200) return;
  let entries: Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (isSkippableArtifact(entry.name)) continue;
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectArtifactsInDir(repoRoot, absolutePath, found, depth + 1);
      continue;
    }
    const lowerName = entry.name.toLowerCase();
    if (!isArtifactCandidate(lowerName)) continue;
    try {
      const artifact = readArtifactFile(repoRoot, absolutePath, lowerName);
      if (artifact) found.push(artifact);
    } catch {
      continue;
    }
  }
}

export async function collectArtifacts(repoRoot: string): Promise<ObservatoryArtifact[]> {
  const artifactRoot = join(repoRoot, ".plan");
  if (!existsSync(artifactRoot)) return [];
  const found: ObservatoryArtifact[] = [];
  collectArtifactsInDir(repoRoot, artifactRoot, found, 0);
  return found.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt));
}

export function buildTimeline(
  heartbeats: readonly HeartbeatRecord[],
  leases: readonly ActiveLease[],
  proofs: readonly ObservatoryProofRow[],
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

type ActionKind = ObservatoryNextAction["kind"];

function nextAction(
  kind: ActionKind,
  label: string,
  reason: string,
  refs?: { readonly planId?: string; readonly taskCode?: string }
): ObservatoryNextAction {
  return { kind, label, reason, ...refs };
}

function firstTaskByStatus(
  plans: readonly ObservatoryPlanSnapshot[],
  test: (task: ObservatoryPlanSnapshot["tasks"][number]) => boolean
): { plan: ObservatoryPlanSnapshot; task: ObservatoryPlanSnapshot["tasks"][number] } | undefined {
  return plans.flatMap((plan) =>
    plan.tasks.filter(test).map((task) => ({ plan, task }))
  )[0];
}

export function deriveNextAction(
  plans: readonly ObservatoryPlanSnapshot[],
  leases: readonly ActiveLease[],
  services: readonly DiscoveredService[],
  repos: readonly WorkspaceRepoState[],
  proofCount: number,
  staleLeases?: readonly (ActiveLease & { readonly released?: number })[]
): ObservatoryNextAction {
  const unreapedExpired = staleLeases?.find(
    (lease) => lease.released === undefined || lease.released === 0
  );
  const staleLease =
    unreapedExpired ?? leases.find((lease) => Date.parse(lease.expiresAt) <= Date.now());
  if (staleLease) {
    return nextAction(
      "recover",
      `Release ${staleLease.taskUrn}`,
      "Lease expiry detected; reclaim before new work.",
      { taskCode: staleLease.taskUrn }
    );
  }

  const blocked = firstTaskByStatus(plans, (task) => task.status === "blocked");
  if (blocked) {
    return nextAction(
      "inspect",
      `Inspect ${blocked.task.code}`,
      `${blocked.plan.planId} has a blocked task on the active frontier.`,
      { planId: blocked.plan.planId, taskCode: blocked.task.code }
    );
  }

  const ready = firstTaskByStatus(plans, (task) => task.ready && task.status !== "done" && task.status !== "skipped");
  if (ready) {
    return nextAction(
      "claim",
      `Claim ${ready.task.code}`,
      `${ready.plan.planId} exposes an executable frontier task.`,
      { planId: ready.plan.planId, taskCode: ready.task.code }
    );
  }

  return nextIdleAction(plans, services, repos, proofCount);
}

function nextIdleAction(
  plans: readonly ObservatoryPlanSnapshot[],
  services: readonly DiscoveredService[],
  repos: readonly WorkspaceRepoState[],
  proofCount: number
): ObservatoryNextAction {
  const offline = services.find((service) => !service.online);
  if (offline) {
    return nextAction(
      "inspect",
      `Inspect ${offline.name}`,
      `${offline.name} is offline on port ${offline.port}.`
    );
  }
  const dirtyRepo = repos.find((repo) => repo.dirtyCount > 0);
  if (dirtyRepo) {
    return nextAction(
      "verify",
      `Verify ${dirtyRepo.name}`,
      `${dirtyRepo.name} has ${dirtyRepo.dirtyCount} uncommitted changes.`
    );
  }
  if (proofCount === 0 && plans.length > 0) {
    return nextAction("verify", "Seal first proof", "No proof envelope is recorded for the discovered plans.");
  }
  return nextAction(
    "idle",
    "No action required",
    "The workspace has no detected recovery, frontier, or verification action."
  );
}
