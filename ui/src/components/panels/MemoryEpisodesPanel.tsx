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
      title={`Laci Ingatan & Jebakan (${data.visible.length}/${episodes.length})`}
      description="Metadata catatan baca-saja dari snapshot live. Ngintip detail gak bakal ngubah hitungan akses."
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
          title="Belum ada catatan pelajaran yang cocok"
          description="Catatan salah coret & cara benerinnya muncul di sini kalau Brain punya histori untuk kelas ini."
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
