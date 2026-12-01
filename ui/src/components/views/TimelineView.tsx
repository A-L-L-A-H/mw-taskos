import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import type { ObservatoryArtifact, ObservatoryTimelineEvent } from "../../types";

interface Props {
  readonly events: readonly ObservatoryTimelineEvent[];
  readonly artifacts: readonly ObservatoryArtifact[];
}

function eventVariant(kind: string) {
  if (kind === "proof") return "success";
  return kind === "heartbeat" ? "cyan" : "default";
}

function EventRow({ event }: { event: ObservatoryTimelineEvent }) {
  return (
    <div className="obs-row" key={event.id}>
      <div>
        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
          <Badge variant={eventVariant(event.kind)} size="sm">{event.kind}</Badge>
          <strong>{event.label}</strong>
        </div>
        <div className="obs-card-meta">{event.detail}</div>
      </div>
      <time className="obs-card-meta" dateTime={event.at}>
        {event.at.slice(0, 19).replace("T", " ")}Z
      </time>
    </div>
  );
}

function EventList({ events }: Pick<Props, "events">) {
  return (
    <Panel
      title={`Jejak Gambar → Stempel 100 (${events.length})`}
      description="Urutan kronologis dari detak jantung agen, izin crayon, stempel bukti, & artefak."
      surface="default"
      frame="scuffed"
    >
      <div className="obs-list">
        {events.length === 0 ? (
          <span className="obs-card-meta">Belum ada bukti coretan yang tercatat.</span>
        ) : (
          events.map((event) => <EventRow key={event.id} event={event} />)
        )}
      </div>
    </Panel>
  );
}

function ArtifactRow({ artifact }: { artifact: ObservatoryArtifact }) {
  const hash = artifact.sha256.slice(0, 24);
  return (
    <div className="obs-row" key={artifact.id}>
      <div>
        <Badge variant="magenta" size="sm">{artifact.kind}</Badge>
        <div className="obs-mono">{artifact.path}</div>
        <div className="obs-card-meta">{hash}… · {artifact.size} bytes</div>
      </div>
      <span className="obs-card-meta">
        {artifact.taskCode ?? artifact.planId ?? "belum dikaitkan"}
      </span>
    </div>
  );
}

function ArtifactList({ artifacts }: Pick<Props, "artifacts">) {
  return (
    <Panel
      title={`Rak Karya & Artefak (${artifacts.length})`}
      description="File ber-hash di dalam folder resmi .plan."
      surface="default"
    >
      <div className="obs-list">
        {artifacts.length === 0 ? (
          <span className="obs-card-meta">Belum ada karya yang tersimpan.</span>
        ) : (
          artifacts.slice(0, 40).map((artifact) => (
            <ArtifactRow key={artifact.id} artifact={artifact} />
          ))
        )}
      </div>
    </Panel>
  );
}

export function TimelineView({ events, artifacts }: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <EventList events={events} />
      <ArtifactList artifacts={artifacts} />
    </div>
  );
}
