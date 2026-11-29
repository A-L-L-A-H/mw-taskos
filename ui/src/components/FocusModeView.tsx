import { useCallback, useEffect, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import type { ObservatorySnapshot } from "../types";
import { MonitorTile } from "./MonitorTile";
import "./../styles/focus-mode.css";

interface Props {
  readonly snapshot: ObservatorySnapshot | null;
  readonly focusMode: boolean;
  readonly onToggleFocusMode: () => void;
}

const STORAGE_KEY = "mw-obs-focus-tiles";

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

  const health = snapshot?.health;
  const stalled = snapshot?.swarm.stalledMembers.length ?? 0;
  const proofCount = snapshot?.proofs.length ?? 0;

  const tiles = [
    { label: "Next action", value: snapshot?.nextAction?.label ?? "idle", detail: snapshot?.nextAction?.reason ?? "no action", accent: "yellow" as const, attention: snapshot?.nextAction?.kind !== "idle" },
    { label: "Service health", value: `${(snapshot?.services ?? []).filter((s) => s.online).length}/${snapshot?.services.length ?? 0}`, detail: `${health?.offlineServices ?? 0} offline services`, accent: "cyan" as const, attention: (health?.offlineServices ?? 0) > 0 },
    { label: "Active leases", value: health?.activeLeases ?? 0, detail: `${snapshot?.leases.length ?? 0} lease rows`, accent: "green" as const, attention: false },
    { label: "Blocked tasks", value: health?.blockedTasks ?? 0, detail: `${health?.readyTasks ?? 0} ready tasks`, accent: "magenta" as const, attention: (health?.blockedTasks ?? 0) > 0 },
    { label: "Stale leases", value: health?.staleLeases ?? 0, detail: "expired before snapshot time", accent: "yellow" as const, attention: (health?.staleLeases ?? 0) > 0 },
    { label: "Offline services", value: health?.offlineServices ?? 0, detail: "loopback probe misses", accent: "violet" as const, attention: (health?.offlineServices ?? 0) > 0 },
    { label: "Swarm stalls", value: stalled, detail: `${snapshot?.swarm.members.length ?? 0} swarm members`, accent: "magenta" as const, attention: stalled > 0 },
    { label: "Proofs", value: proofCount, detail: `${health?.proofCount ?? 0} health count`, accent: "green" as const, attention: false },
  ];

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
        <div className="obs-monitor-wall" aria-label="Decision cockpit monitor wall">
          {tiles.map((tile) => (
            <MonitorTile key={tile.label} {...tile} />
          ))}
        </div>
      </Panel>
    </div>
  );
}
