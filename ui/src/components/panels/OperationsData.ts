import { useMemo } from "react";
import type { ObservatorySnapshot } from "../../types";
import {
  annotateLeases,
  distinctRuntimes,
  distinctTiers,
  EMPTY_LEASE_FILTERS,
  filterHeartbeats,
  filterLeases,
  type LeaseFilters,
} from "../operations-helpers";

export function useOperationsData(
  snapshot: ObservatorySnapshot | null,
  filters: LeaseFilters
) {
  const leases = snapshot?.leases ?? [];
  const heartbeats = snapshot?.heartbeats ?? [];
  const agents = snapshot?.detectedAgents ?? [];
  const ecosystem = snapshot?.agentEcosystem ?? [];
  const generatedAt = snapshot?.generatedAt ?? new Date().toISOString();

  const annotated = useMemo(
    () => annotateLeases(leases, Date.parse(generatedAt)),
    [leases, generatedAt]
  );
  const visibleLeases = useMemo(() => filterLeases(annotated, filters), [annotated, filters]);
  const visibleHeartbeats = useMemo(
    () => filterHeartbeats(heartbeats, filters.task, filters.runtime),
    [heartbeats, filters.task, filters.runtime]
  );
  const runtimes = useMemo(
    () => distinctRuntimes(leases, heartbeats, agents),
    [leases, heartbeats, agents]
  );
  const tiers = useMemo(() => distinctTiers(leases), [leases]);

  const active = annotated.filter((entry) => entry.status === "active");
  const stale = annotated.filter((entry) => entry.status === "stale");

  return {
    leases,
    heartbeats,
    agents,
    ecosystem,
    generatedAt,
    annotated,
    visibleLeases,
    visibleHeartbeats,
    runtimes,
    tiers,
    active,
    stale,
    noData: leases.length === 0 && heartbeats.length === 0,
  };
}

export type OperationsData = ReturnType<typeof useOperationsData>;
export { EMPTY_LEASE_FILTERS };
