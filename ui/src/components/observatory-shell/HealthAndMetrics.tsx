import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type {
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  OrmSyncBadgeState,
  WorkspaceRegistryEntry,
} from "../../types";
import type { SseState, TabId } from "./constants";

interface Props {
  readonly snapshot: ObservatorySnapshot | null;
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly selectedPlan: string;
  readonly activeSwarmMembers: number;
  readonly onlineServices: number;
  readonly sseState?: SseState;
  readonly lastSnapshotTime?: string | null;
  readonly ormSyncStatus?: OrmSyncBadgeState;
  readonly onNavigateTab?: (tab: TabId) => void;
}

function countActiveAgents(snapshot: ObservatorySnapshot | null, activeSwarmMembers: number): number {
  if (!snapshot) return 0;
  const liveSessions = (snapshot.agentSessions ?? []).filter(
    (s) => s.status === "working" || s.status === "active",
  ).length;
  const workingSwarm = snapshot.swarm.members.filter((m) => m.state === "working").length;
  return Math.max(liveSessions, workingSwarm, activeSwarmMembers);
}

function countDeadOrStalled(snapshot: ObservatorySnapshot | null): {
  readonly dead: number;
  readonly stalled: number;
  readonly total: number;
} {
  if (!snapshot) return { dead: 0, stalled: 0, total: 0 };
  const dead = snapshot.swarm.members.filter(
    (m) => m.state === "errored" || m.state === "stopped",
  ).length;
  const stalled = snapshot.swarm.stalledMembers.length + (snapshot.health.staleLeases ?? 0);
  return { dead, stalled, total: dead + stalled };
}

function sseVariant(sseState: SseState): "live" | "reconnecting" | "offline" {
  if (sseState === "live") return "live";
  if (sseState === "reconnecting" || sseState === "connecting") return "reconnecting";
  return "offline";
}

function ormBadgeVariant(
  orm: OrmSyncBadgeState | undefined,
): "success" | "warning" | "destructive" | "default" {
  if (!orm || orm.state === "unchecked") return "default";
  if (orm.state === "in_sync") return "success";
  if (orm.state === "drift") return "warning";
  return "destructive";
}

function ormBadgeLabel(orm: OrmSyncBadgeState | undefined): string {
  if (!orm || orm.state === "unchecked") return "ORM: unchecked";
  if (orm.state === "in_sync") return "ORM: in sync";
  if (orm.state === "drift") return `ORM: ${orm.changesCount} drift`;
  return "ORM: error";
}

export function HealthAndMetrics({
  snapshot,
  workspaces,
  activePlan,
  activeSwarmMembers,
  onlineServices,
  sseState = "connecting",
  lastSnapshotTime,
  ormSyncStatus,
  onNavigateTab,
}: Props) {
  const t = useT();
  const activeAgents = countActiveAgents(snapshot, activeSwarmMembers);
  const alerts = countDeadOrStalled(snapshot);
  const openLeases = snapshot?.health.activeLeases ?? snapshot?.leases.length ?? 0;
  const staleLeases = snapshot?.health.staleLeases ?? 0;
  const escalationCount = snapshot?.escalations?.length ?? 0;

  return (
    <section
      className="obs-telemetry-bar"
      aria-label={t("legacy.telemetryBar")}
      data-testid="telemetry-bar"
    >
      <div className="obs-telemetry-item">
        <StatusPill variant={activeAgents > 0 ? "live" : "ready"} size="sm" pulse={activeAgents > 0}>
          {activeAgents} active agents
        </StatusPill>
      </div>

      <button
        type="button"
        className="obs-telemetry-item obs-telemetry-btn"
        onClick={() => onNavigateTab?.(alerts.total > 0 || escalationCount > 0 ? "swarm" : "operations")}
        title={t("legacy.inspectStalledDeadAgentsAndEscalations")}
      >
        <Badge
          variant={alerts.total > 0 || escalationCount > 0 ? "destructive" : "success"}
          size="sm"
        >
          {alerts.total > 0 || escalationCount > 0
            ? `Alert: ${alerts.dead} dead · ${alerts.stalled} stalled${escalationCount > 0 ? ` · ${escalationCount} esc` : ""}`
            : "0 dead / stalled"}
        </Badge>
      </button>

      <button
        type="button"
        className="obs-telemetry-item obs-telemetry-btn"
        onClick={() => onNavigateTab?.("operations")}
        title={t("legacy.openLeasesWatchdog")}
      >
        <Badge variant={staleLeases > 0 ? "warning" : "cyan"} size="sm">
          Leases: {openLeases} open{staleLeases > 0 ? ` (${staleLeases} stale)` : ""}
        </Badge>
      </button>

      <button
        type="button"
        className="obs-telemetry-item obs-telemetry-btn"
        onClick={() => onNavigateTab?.("command")}
        title={t("legacy.openWorkboard")}
      >
        <Badge variant={activePlan?.pct === 100 ? "success" : "default"} size="sm">
          Tasks: {activePlan ? `${activePlan.done}/${activePlan.total} (${activePlan.pct}%)` : "0/0"}
        </Badge>
      </button>

      <button
        type="button"
        className="obs-telemetry-item obs-telemetry-btn"
        onClick={() => onNavigateTab?.("reconciliation")}
        title={t("legacy.openProofsSyncOrm")}
      >
        <Badge variant={ormBadgeVariant(ormSyncStatus)} size="sm">
          {ormBadgeLabel(ormSyncStatus)}
        </Badge>
      </button>

      <div className="obs-telemetry-item obs-telemetry-meta">
        <span className="obs-mono">
          {workspaces.length} ws · {onlineServices}/{snapshot?.services.length ?? 0} svc
        </span>
      </div>

      <div className="obs-telemetry-item obs-telemetry-sse">
        <StatusPill variant={sseVariant(sseState)} size="sm" pulse={sseState === "live" || sseState === "reconnecting"}>
          SSE: {sseState}
        </StatusPill>
        {lastSnapshotTime && (
          <span className="obs-mono" style={{ fontSize: "0.7rem", opacity: 0.78 }}>
            {lastSnapshotTime.slice(11, 19)}Z
          </span>
        )}
      </div>
    </section>
  );
}
