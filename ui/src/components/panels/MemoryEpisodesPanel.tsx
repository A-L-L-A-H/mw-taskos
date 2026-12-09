import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { PitfallRow } from "./PitfallRow";
import type { EpisodeMetadata } from "../../types";
import { MemoryFilters } from "./MemoryFilters";
import type { MemoryExplorerData } from "../memory-explorer-helpers";
import { useT } from "../../i18n";

interface Props {
  readonly data: MemoryExplorerData;
  readonly episodes: readonly EpisodeMetadata[];
}

export function MemoryEpisodesPanel({ data, episodes }: Props) {
  const t = useT();
  return (
    <Panel
      title={t("memory.episodesTitle", { visible: data.visible.length, total: episodes.length })}
      description={t("memory.episodesDesc")}
      surface="default"
      frame="scuffed"
    >
      <MemoryFilters
        kinds={data.kinds}
        paths={data.paths}
        kindFilter={data.kindFilter}
        pathQuery={data.pathQuery}
        onKindChange={data.setKindFilter}
        onQueryChange={data.setPathQuery}
      />
      {data.visible.length === 0 ? (
        <EmptyState
          title={t("memory.emptyEpisodes")}
          description={t("memory.emptyEpisodesHint")}
          headingLevel={3}
        />
      ) : (
        <div className="obs-pitfall-list">
          {data.visible.map((episode) => (
            <PitfallRow
              key={episode.id}
              episode={episode}
              onInspect={data.setSelected}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}
