import { MetricTile } from "@moonwitness/ui/components/metric-tile";
import { SkeletonRows } from "../ChangePulse";
import type { ObservatoryPlanSnapshot, ObservatorySnapshot, WorkspaceRegistryEntry } from "../../types";
import { ALL_VALUE } from "./constants";

interface Props {
  readonly snapshot: ObservatorySnapshot | null;
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly selectedPlan: string;
  readonly activeSwarmMembers: number;
  readonly onlineServices: number;
}

function HealthStrip({ snapshot }: { snapshot: ObservatorySnapshot | null }) {
  const health = snapshot?.health;
  return (
    <section className="obs-health-strip" aria-label="Workspace health">
      <span><strong>{health?.readyTasks ?? 0}</strong> ready</span>
      <span><strong>{health?.blockedTasks ?? 0}</strong> blocked</span>
      <span><strong>{health?.activeLeases ?? 0}</strong> leases</span>
      <span><strong>{health?.staleLeases ?? 0}</strong> stale</span>
      <span><strong>{health?.dirtyRepositories ?? 0}</strong> dirty repos</span>
      <span><strong>{health?.offlineServices ?? 0}</strong> offline services</span>
      <span><strong>{health?.proofCount ?? 0}</strong> proofs</span>
    </section>
  );
}

function Metrics({
  snapshot,
  workspaces,
  activePlan,
  selectedPlan,
  activeSwarmMembers,
  onlineServices,
}: Props) {
  if (snapshot === null) {
    return <SkeletonRows rows={4} label="Loading observatory snapshot" />;
  }
  return (
    <section className="obs-metrics" aria-label="Key metrics">
      <MetricTile
        label={selectedPlan === ALL_VALUE ? "All Plans Completion" : "Plan Completion"}
        value={activePlan ? `${activePlan.done}/${activePlan.total}` : "0/0"}
        detail={activePlan ? `${activePlan.pct}% · blocked ${activePlan.blocked}` : "no plans"}
        accent="yellow"
        surface="paper"
        frame="torn"
        size="default"
      />
      <MetricTile
        label="Active Leases & Swarm"
        value={snapshot.leases.length}
        detail={`Swarm: ${activeSwarmMembers} · Live CLIs: ${snapshot.detectedAgents.length}`}
        accent="cyan"
        surface="paper"
        frame="torn"
        size="default"
      />
      <MetricTile
        label="Local Services"
        value={`${onlineServices}/${snapshot.services.length}`}
        detail="RockSoul · Echo · Lab · RID"
        accent="green"
        surface="paper"
        frame="torn"
        size="default"
      />
      <MetricTile
        label="OS Registry & Proofs"
        value={workspaces.length}
        detail={`Repos: ${snapshot.repos.length} · Proofs: ${snapshot.proofs.length}`}
        accent="magenta"
        surface="paper"
        frame="torn"
        size="default"
      />
    </section>
  );
}

export function HealthAndMetrics(props: Props) {
  return (
    <>
      <HealthStrip snapshot={props.snapshot} />
      <Metrics {...props} />
    </>
  );
}
