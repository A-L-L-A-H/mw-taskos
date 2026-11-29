import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { EpisodeMetadata } from "../types";

interface Props {
  readonly episode: EpisodeMetadata;
  readonly onInspect: (episode: EpisodeMetadata) => void;
}

export function PitfallRow({ episode, onInspect }: Props) {
  return (
    <article className="obs-pitfall-row">
      <div className="obs-pitfall-row-head">
        <StatusPill variant={episode.kind === "fix" ? "clean" : "dirty"} size="sm">
          {episode.kind}
        </StatusPill>
        <Badge variant={episode.taskCode ? "cyan" : "default"} size="sm">
          {episode.taskCode ?? "no task"}
        </Badge>
        <span className="obs-card-meta">{episode.recordedAt.slice(0, 19)}Z</span>
      </div>

      <p className="obs-card-title">{episode.summaryRedacted}</p>
      <p className="obs-card-meta">
        failure pattern: {episode.failurePattern || "none"} · importance {episode.importance} · access {episode.accessCount} · status {episode.status}
      </p>
      <div className="obs-pitfall-paths">
        <span className="obs-mono">{episode.path ?? episode.taskUrn ?? "no path"}</span>
        <span className="obs-mono">proof {episode.provenanceHash}</span>
      </div>
      <Button size="xs" variant="outline" onClick={() => onInspect(episode)}>Inspect pitfall</Button>
    </article>
  );
}
