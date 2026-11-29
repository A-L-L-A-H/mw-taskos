import type { ActiveLeaseRow, DetectedProcessAgent, HeartbeatRow } from "../types.js";

export type LeaseStatus = "active" | "stale" | "released";

export interface LeaseWithStatus {
  readonly lease: ActiveLeaseRow;
  readonly status: LeaseStatus;
  readonly expiresAtMs: number;
}

export interface LeaseFilters {
  readonly runtime: string;
  readonly tier: string;
  readonly task: string;
  readonly status: "all" | LeaseStatus;
}

export const EMPTY_LEASE_FILTERS: LeaseFilters = {
  runtime: "all",
  tier: "all",
  task: "",
  status: "all",
};

export function isLeaseStale(lease: ActiveLeaseRow, snapshotTimeMs: number): boolean {
  const expiresAtMs = Date.parse(lease.expiresAt);
  return Number.isFinite(expiresAtMs) && expiresAtMs < snapshotTimeMs;
}

export function annotateLeases(
  leases: readonly ActiveLeaseRow[],
  snapshotTimeMs: number
): readonly LeaseWithStatus[] {
  return leases.map((lease) => ({
    lease,
    status: isLeaseStale(lease, snapshotTimeMs) ? "stale" : "active",
    expiresAtMs: Date.parse(lease.expiresAt),
  }));
}

export function filterLeases(
  leases: readonly LeaseWithStatus[],
  filters: LeaseFilters
): readonly LeaseWithStatus[] {
  return leases.filter(({ lease, status }) => {
    if (filters.runtime !== "all" && lease.agentRuntime !== filters.runtime) return false;
    if (filters.tier !== "all" && lease.modelTier !== filters.tier) return false;
    if (filters.status !== "all" && status !== filters.status) return false;
    if (filters.task.trim() !== "") {
      const needle = filters.task.trim().toLowerCase();
      if (!lease.taskUrn.toLowerCase().includes(needle)) return false;
    }
    return true;
  });
}

export function filterHeartbeats(
  heartbeats: readonly HeartbeatRow[],
  taskQuery: string,
  runtime: string
): readonly HeartbeatRow[] {
  const needle = taskQuery.trim().toLowerCase();
  return heartbeats.filter((hb) => {
    if (runtime !== "all" && hb.agent_runtime !== runtime) return false;
    if (needle !== "" && !hb.task_urn.toLowerCase().includes(needle)) return false;
    return true;
  });
}

export function distinctRuntimes(
  leases: readonly ActiveLeaseRow[],
  heartbeats: readonly HeartbeatRow[],
  agents: readonly DetectedProcessAgent[]
): readonly string[] {
  const set = new Set<string>();
  for (const lease of leases) set.add(lease.agentRuntime);
  for (const hb of heartbeats) set.add(hb.agent_runtime);
  for (const agent of agents) set.add(agent.name);
  return [...set].sort((a, b) => a.localeCompare(b));
}

export function distinctTiers(leases: readonly ActiveLeaseRow[]): readonly string[] {
  return [...new Set(leases.map((l) => l.modelTier))].sort((a, b) => a.localeCompare(b));
}

export function formatLeaseTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toISOString().slice(11, 19) + "Z";
}

export function leaseTaskCode(urn: string): string {
  return urn.split("/").pop() ?? urn;
}
