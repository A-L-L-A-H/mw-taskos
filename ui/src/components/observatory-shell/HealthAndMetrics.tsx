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
    { label: "siap diwarnai", value: value(health?.readyTasks) },
    { label: "ketahan", value: value(health?.blockedTasks) },
    { label: "dipegang crayon", value: value(health?.activeLeases) },
    { label: "crayon ngantuk", value: value(health?.staleLeases) },
    { label: "meja berantakan", value: value(health?.dirtyRepositories) },
    { label: "mesin tidur", value: value(health?.offlineServices) },
    { label: "stempel 100", value: value(health?.proofCount) },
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
    return <SkeletonRows rows={4} label="Membuka buku gambar..." />;
  }
  const githubPlan = snapshot.plans.find((p) => p.planId === "github-issues" || p.source === "github");
  const githubCount = githubPlan?.total ?? 0;
  const conflictCount = snapshot.stats?.conflictCount ?? snapshot.conflicts?.length ?? 0;
  return (
    <section className="obs-metrics" aria-label="Key metrics">
      <MetricTile
        label={selectedPlan === ALL_VALUE ? "Progres Semua Buku" : "Progres Buku Gambar"}
        value={activePlan ? `${activePlan.done}/${activePlan.total}` : "0/0"}
        detail={
          activePlan
            ? `${activePlan.pct}% · ketahan ${activePlan.blocked}${githubCount > 0 ? ` · GH ${githubCount}` : ""}`
            : "belum ada buku"
        }
        accent="yellow"
        surface="paper"
        frame="torn"
        size="default"
      />
      <MetricTile
        label="Crayon & Kelas Swarm"
        value={snapshot.leases.length}
        detail={`Swarm: ${activeSwarmMembers} · Crayon CLI: ${snapshot.detectedAgents.length}`}
        accent="cyan"
        surface="paper"
        frame="torn"
        size="default"
      />
      <MetricTile
        label="Mesin Kelas Lokal"
        value={`${onlineServices}/${snapshot.services.length}`}
        detail="RockSoul · Echo · Lab · RID"
        accent="green"
        surface="paper"
        frame="torn"
        size="default"
      />
      <MetricTile
        label="Daftar Kelas & Stempel Sah"
        value={workspaces.length}
        detail={
          snapshot.mode === "federated"
            ? `Buku: ${snapshot.plans.length} · Stempel: ${snapshot.proofs.length}${conflictCount > 0 ? ` · Konflik: ${conflictCount}` : ""}`
            : `Repo: ${snapshot.repos.length} · Stempel 100: ${snapshot.proofs.length}`
        }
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
