import { useCallback, useEffect, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import type { ObservatorySnapshot } from "../../types";
import { MonitorTile } from "../panels/MonitorTile";
import { buildTiles, type FocusTile } from "../focusTiles";
import "../../styles/focus-mode.css";

interface Props {
  readonly snapshot: ObservatorySnapshot | null;
  readonly focusMode: boolean;
  readonly onToggleFocusMode: () => void;
}

const STORAGE_KEY = "mw-obs-focus-tiles";

function MonitorWall({ tiles }: { tiles: readonly FocusTile[] }) {
  return (
    <div className="obs-monitor-wall" aria-label="Decision cockpit monitor wall">
      {tiles.map((tile) => <MonitorTile key={tile.label} {...tile} />)}
    </div>
  );
}

export function FocusModeView({ snapshot, focusMode, onToggleFocusMode }: Props) {
  const [compact, setCompact] = useState(() => {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(STORAGE_KEY) === "compact";
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, compact ? "compact" : "full");
    } catch {
      // Ignore storage restrictions.
    }
  }, [compact]);

  const toggleCompact = useCallback(() => setCompact((current) => !current), []);
  const tiles = buildTiles(snapshot);

  return (
    <div className={`obs-focus-mode${compact ? " obs-focus-mode--compact" : ""}`} data-focus={focusMode}>
      <Panel
        title={`Focus Mode · Monitor Wall (${tiles.length} tiles)`}
        description="Snapshot-only signals. This view does not start any request beyond the shell SSE feed."
        surface="default"
        frame="scuffed"
        actions={
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <Button size="xs" variant="outline" onClick={toggleCompact}>
              {compact ? "Show details" : "Hide details"}
            </Button>
            <Button size="xs" variant="default" onClick={onToggleFocusMode}>
              {focusMode ? "Exit focus" : "Enter focus"}
            </Button>
          </div>
        }
      >
        <MonitorWall tiles={tiles} />
      </Panel>
    </div>
  );
}
