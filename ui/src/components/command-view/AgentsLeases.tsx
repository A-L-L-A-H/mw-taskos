import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import type { ActiveLeaseRow, DetectedProcessAgent, HeartbeatRow } from "../../types";
import { statusVariant } from "./helpers";

interface Props {
  readonly leases: readonly ActiveLeaseRow[];
  readonly heartbeats: readonly HeartbeatRow[];
  readonly detectedAgents: readonly DetectedProcessAgent[];
  readonly onReap: (taskUrn?: string) => void;
}

function DetectedAgents({ agents }: { agents: readonly DetectedProcessAgent[] }) {
  const t = useT();
  return (
    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
      {agents.length === 0 ? (
        <span className="obs-card-meta">{t("legacy.noExternalAgentCliProcessesCurrently")}</span>
      ) : (
        agents.map((agent) => (
          <Badge key={agent.id} variant="cyan">{agent.name} ({agent.processCount})</Badge>
        ))
      )}
    </div>
  );
}

function LeaseRow({ lease, onReap }: { lease: ActiveLeaseRow; onReap: (urn: string) => void }) {
  return (
    <div className="obs-row">
      <div>
        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
          <Badge variant="primary" size="sm">{lease.agentRuntime}</Badge>
          <Badge variant="magenta" size="sm">{lease.modelTier}</Badge>
          <span className="obs-mono">{lease.sessionId}</span>
        </div>
        <div className="obs-mono" style={{ marginTop: "0.25rem" }}>{lease.taskUrn}</div>
        <div className="obs-card-meta">expires {lease.expiresAt}</div>
      </div>
      <Button size="xs" variant="destructive" onClick={() => onReap(lease.taskUrn)}>
        Release
      </Button>
    </div>
  );
}

function HeartbeatRow({ beat }: { beat: HeartbeatRow }) {
  const t = useT();
  const note = beat.note ? `- ${beat.note}` : "";
  return (
    <div className="obs-row">
      <div>
        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
          <Badge variant={statusVariant(beat.status)} size="sm">{beat.status}</Badge>
          <strong className="obs-mono">{beat.agent_runtime}</strong>
          <span className="obs-card-meta">{beat.model_tier}</span>
        </div>
        <div className="obs-mono" style={{ marginTop: "0.2rem" }}>
          {beat.task_urn || "(no task)"} {note}
        </div>
      </div>
      <span className="obs-card-meta">{beat.recorded_at.slice(11, 19)}Z</span>
    </div>
  );
}

export function AgentsLeases({ leases, heartbeats, detectedAgents, onReap }: Props) {
  return (
    <>
      <DetectedAgents agents={detectedAgents} />
      <div className="obs-list">
        {leases.map((lease) => (
          <LeaseRow key={lease.taskUrn + lease.sessionId} lease={lease} onReap={onReap} />
        ))}
        {heartbeats.map((beat) => (
          <HeartbeatRow key={beat.heartbeat_id} beat={beat} />
        ))}
      </div>
    </>
  );
}
