import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { ErrorState } from "@moonwitness/ui/components/error-state";
import type { PitfallEpisode, PitfallResponse } from "../memory-explorer-helpers";

interface Props {
  readonly detail: PitfallResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
}

function MatchCard({ episode }: { readonly episode: PitfallEpisode }) {
  const pattern = episode.failure_pattern || "none";
  const owners = episode.owner_files.join(" · ") || "no owner files";
  return (
    <div key={episode.episode_id} className="obs-memory-match">
      <div>
        <Badge variant={episode.kind === "fix" ? "success" : "warning"} size="sm">
          {episode.kind}
        </Badge>
        <span className="obs-card-meta">
          score {episode.score} · overlap {episode.path_overlap_count}
        </span>
      </div>
      <p>{episode.summary}</p>
      <p className="obs-card-meta">failure pattern: {pattern}</p>
      <div className="obs-mono">{owners}</div>
    </div>
  );
}

export function MemoryMatches({ detail, loading, error }: Props) {
  const t = useT();
  if (loading) {
    return <p className="obs-card-meta" role="status">{t("legacy.loadingPitfallMatches")}</p>;
  }
  if (error) {
    return <ErrorState title={t("legacy.pitfallDetailFailed")} description={error} headingLevel={3} />;
  }
  if (!detail) return null;
  return (
    <div className="obs-memory-matches">
      <h3>Related pitfalls ({detail.count})</h3>
      {detail.episodes.length === 0 ? (
        <EmptyState
          title={t("legacy.noMatchingPitfalls")}
          description={t("legacy.thisEpisodeHasNoRelatedFailure")}
          headingLevel={4}
        />
      ) : (
        detail.episodes.map((episode) => (
          <MatchCard key={episode.episode_id} episode={episode} />
        ))
      )}
    </div>
  );
}
