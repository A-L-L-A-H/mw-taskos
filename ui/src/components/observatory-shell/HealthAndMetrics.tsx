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

function healthTiles(snapshot: ObservatorySnapshot | null) {
  const health = snapshot?.health;
  const value = (n: number | undefined) => n ?? 0;
  return [
    { label: "ready", value: value(health?.readyTasks) },
    { label: "blocked", value: value(health?.blockedTasks) },
    { label: "leases", value: value(health?.activeLeases) },
    { label: "stale", value: value(health?.staleLeases) },
    { label: "dirty repos", value: value(health?.dirtyRepositories) },
    { label: "offline services", value: value(health?.offlineServices) },
    { label: "proofs", value: value(health?.proofCount) },
  ];
}

function HealthStrip({ snapshot }: { snapshot: ObservatorySnapshot | null }) {
  const tiles = healthTiles(snapshot);
  return (
    <section className="obs-health-strip" aria-label="Workspace health">
      {tiles.map((tile) => (
        <span key={tile.label}>
          <strong>{tile.value}</strong> {tile.label}
        </span>
      ))}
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
