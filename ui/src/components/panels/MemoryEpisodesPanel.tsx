import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { PitfallRow } from "./PitfallRow";
import type { EpisodeMetadata } from "../../types";
import { MemoryFilters } from "./MemoryFilters";
import type { MemoryExplorerData } from "../memory-explorer-helpers";

interface Props {
  readonly data: MemoryExplorerData;
  readonly episodes: readonly EpisodeMetadata[];
}

export function MemoryEpisodesPanel({ data, episodes }: Props) {
  return (
    <Panel
      title={`Memory and Pitfall Explorer (${data.visible.length}/${episodes.length})`}
      description="Read-only episode metadata from the live snapshot. Detail requests never increment access_count."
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
          title="No episodes match the filters"
          description="Recorded failure and fix episodes appear here when the Brain has entries for this workspace."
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
