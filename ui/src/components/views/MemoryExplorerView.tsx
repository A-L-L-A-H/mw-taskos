import type { EpisodeMetadata } from "../../types";
import { useMemoryExplorer } from "../memory-explorer-helpers";
import { MemoryEpisodesPanel } from "../panels/MemoryEpisodesPanel";
import { MemoryDetailSheet } from "../panels/MemoryDetailSheet";
import "../../styles/memory-explorer.css";

interface Props {
  readonly episodes: readonly EpisodeMetadata[];
}

export function MemoryExplorerView({ episodes }: Props) {
  const data = useMemoryExplorer(episodes);
  const closeDetail = (open: boolean) => {
    if (!open) data.setSelected(null);
  };

  return (
    <div className="obs-memory-explorer" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <MemoryEpisodesPanel data={data} episodes={episodes} />
      <MemoryDetailSheet
        selected={data.selected}
        detail={data.detail}
        loading={data.loading}
        error={data.error}
        onOpenChange={closeDetail}
      />
    </div>
  );
}
