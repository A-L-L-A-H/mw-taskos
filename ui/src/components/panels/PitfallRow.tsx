import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { EpisodeMetadata } from "../../types";

interface Props {
  readonly episode: EpisodeMetadata;
  readonly onInspect: (episode: EpisodeMetadata) => void;
}

function PitfallHead({ episode }: { episode: EpisodeMetadata }) {
  const statusVariant = episode.kind === "fix" ? "clean" : "dirty";
  const taskLabel = episode.taskCode ?? "no task";
  return (
    <div className="obs-pitfall-row-head">
      <StatusPill variant={statusVariant} size="sm">{episode.kind}</StatusPill>
      <Badge variant={episode.taskCode ? "cyan" : "default"} size="sm">{taskLabel}</Badge>
      <span className="obs-card-meta">{episode.recordedAt.slice(0, 19)}Z</span>
    </div>
  );
}

function pitfallMeta(episode: EpisodeMetadata): string {
  const pattern = episode.failurePattern || "none";
  return [
    `failure pattern: ${pattern}`,
    `importance ${episode.importance}`,
    `access ${episode.accessCount}`,
    `status ${episode.status}`,
  ].join(" · ");
}

function PitfallPaths({ episode }: { episode: EpisodeMetadata }) {
  const pathLabel = episode.path ?? episode.taskUrn ?? "no path";
  return (
    <div className="obs-pitfall-paths">
      <span className="obs-mono">{pathLabel}</span>
      <span className="obs-mono">proof {episode.provenanceHash}</span>
    </div>
  );
}

export function PitfallRow({ episode, onInspect }: Props) {
  const t = useT();
  return (
    <article className="obs-pitfall-row">
      <PitfallHead episode={episode} />
      <p className="obs-card-title">{episode.summaryRedacted}</p>
      <p className="obs-card-meta">{pitfallMeta(episode)}</p>
      <PitfallPaths episode={episode} />
      <Button size="xs" variant="outline" onClick={() => onInspect(episode)}>{t("legacy.inspectPitfall")}</Button>
    </article>
  );
}
