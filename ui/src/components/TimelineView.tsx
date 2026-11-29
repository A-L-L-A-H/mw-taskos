import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import type { ObservatoryArtifact, ObservatoryTimelineEvent } from "../types";

interface Props {
  readonly events: readonly ObservatoryTimelineEvent[];
  readonly artifacts: readonly ObservatoryArtifact[];
}

export function TimelineView({ events, artifacts }: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel title={`Plan → Proof Timeline (${events.length})`} description="Chronological evidence from heartbeats, leases, proof seals, and artifacts." surface="default" frame="scuffed">
        <div className="obs-list">
          {events.length === 0 ? <span className="obs-card-meta">No execution evidence recorded.</span> : events.map((event) => (
            <div className="obs-row" key={event.id}>
              <div>
                <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                  <Badge variant={event.kind === "proof" ? "success" : event.kind === "heartbeat" ? "cyan" : "default"} size="sm">{event.kind}</Badge>
                  <strong>{event.label}</strong>
                </div>
                <div className="obs-card-meta">{event.detail}</div>
              </div>
              <time className="obs-card-meta" dateTime={event.at}>{event.at.slice(0, 19).replace("T", " ")}Z</time>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title={`Artifact Bridge (${artifacts.length})`} description="Hashed files discovered under the canonical .plan directory." surface="default">
        <div className="obs-list">
          {artifacts.length === 0 ? <span className="obs-card-meta">No linked artifacts found.</span> : artifacts.slice(0, 40).map((artifact) => (
            <div className="obs-row" key={artifact.id}>
              <div><Badge variant="magenta" size="sm">{artifact.kind}</Badge><div className="obs-mono">{artifact.path}</div><div className="obs-card-meta">{artifact.sha256.slice(0, 24)}… · {artifact.size} bytes</div></div>
              <span className="obs-card-meta">{artifact.taskCode ?? artifact.planId ?? "unlinked"}</span>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
