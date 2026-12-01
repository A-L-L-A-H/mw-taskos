import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { WorkspaceRegistryEntry } from "../types";

interface Props {
  readonly entry: WorkspaceRegistryEntry;
  readonly active: boolean;
  readonly busy: boolean;
  readonly onSelect: (entry: WorkspaceRegistryEntry) => void;
}

function AtlasStats({ entry, planCount, repoCount, lastSeen }: {
  entry: WorkspaceRegistryEntry;
  planCount: number;
  repoCount: number;
  lastSeen: string;
}) {
  return (
    <div className="obs-atlas-stats">
      <div><span className="obs-card-meta">kind</span><Badge variant="default" size="sm">{entry.kind}</Badge></div>
      <div><span className="obs-card-meta">plans</span><strong>{planCount}</strong></div>
      <div><span className="obs-card-meta">repos</span><strong>{repoCount}</strong></div>
      <div><span className="obs-card-meta">score</span><strong>{entry.score}</strong></div>
      <div>
        <span className="obs-card-meta">last seen</span>
        <strong className="obs-mono">{lastSeen}</strong>
      </div>
    </div>
  );
}

export function AtlasEntryCard({ entry, active, busy, onSelect }: Props) {
  const planCount = entry.planIds.length;
  const repoCount = entry.gitRepoCount;
  const statusVariant = active ? "live" : entry.lastSeenAt ? "ready" : "absent";
  const lastSeen = entry.lastSeenAt || "—";

  return (
    <article className="obs-atlas-card" data-active={active}>
      <div className="obs-atlas-card-head">
        <strong className="obs-mono">{entry.name}</strong>
        <StatusPill variant={statusVariant} size="sm" pulse={false}>
          {active ? "ACTIVE" : "REGISTERED"}
        </StatusPill>
      </div>

      <div className="obs-card-meta obs-atlas-path">{entry.path}</div>

      <AtlasStats entry={entry} planCount={planCount} repoCount={repoCount} lastSeen={lastSeen} />

      <Button
        size="sm"
        variant="outline"
        disabled={busy || active}
        onClick={() => onSelect(entry)}
      >
        {active ? "Active workspace" : "Select workspace"}
      </Button>
    </article>
  );
}
