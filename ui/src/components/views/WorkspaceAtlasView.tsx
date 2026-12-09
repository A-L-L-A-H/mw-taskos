import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import type { WorkspaceRegistry, WorkspaceRegistryEntry } from "../../types";
import { useT } from "../../i18n";
import { AtlasEntryCard } from "../AtlasEntryCard";
import { useRegistryActions } from "../useRegistryActions";
import "../../styles/workspace-atlas.css";

interface Props {
  readonly registry: WorkspaceRegistry | null;
  readonly activeWorkspace: string;
  readonly onRefresh: () => void;
}

function filterEntries(entries: readonly WorkspaceRegistryEntry[], query: string) {
  const needle = query.trim().toLowerCase();
  if (needle === "") return entries;
  return entries.filter((entry) =>
    `${entry.path} ${entry.name} ${entry.kind}`.toLowerCase().includes(needle)
  );
}

function ScanButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <Button size="xs" variant="outline" disabled={busy} onClick={onClick}>
      {t("atlas.scan")}
    </Button>
  );
}

function EntryGrid({ entries, activeWorkspace, busy, onSelect }: {
  entries: readonly WorkspaceRegistryEntry[];
  activeWorkspace: string;
  busy: boolean;
  onSelect: (entry: WorkspaceRegistryEntry) => void;
}) {
  const t = useT();
  if (entries.length === 0) {
    return (
      <EmptyState
        title={t("atlas.emptyTitle")}
        description={t("atlas.emptyBody")}
        headingLevel={3}
      />
    );
  }
  return (
    <div className="obs-atlas-grid">
      {entries.map((entry) => (
        <AtlasEntryCard
          key={entry.path}
          entry={entry}
          active={entry.path === activeWorkspace}
          busy={busy}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

export function WorkspaceAtlasView({ registry, activeWorkspace, onRefresh }: Props) {
  const t = useT();
  const [query, setQuery] = useState("");
  const { busy, error, result, postRegistry, handleSelect } = useRegistryActions(onRefresh);
  const entries = registry?.entries ?? [];
  const visible = filterEntries(entries, query);

  return (
    <div className="obs-workspace-atlas" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={t("atlas.title", { count: entries.length })}
        description={t("atlas.meta", {
          active: activeWorkspace || t("atlas.notSelected"),
          updated: registry?.updatedAt ?? t("atlas.unknown"),
        })}
        surface="default"
        frame="scuffed"
        actions={
          <ScanButton
            busy={busy}
            onClick={() => void postRegistry(t("atlas.scan"), "/api/registry/scan")}
          />
        }
      >
        {error && <div className="obs-atlas-error" role="alert">{error}</div>}
        {result && <div className="obs-atlas-result" role="status">{result}</div>}

        <div className="obs-atlas-filters">
          <Input
            placeholder={t("atlas.searchPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: "min(100%, 22rem)" }}
          />
          <span className="obs-card-meta">{t("atlas.shown", { visible: visible.length, total: entries.length })}</span>
        </div>

        <EntryGrid
          entries={visible}
          activeWorkspace={activeWorkspace}
          busy={busy}
          onSelect={handleSelect}
        />
      </Panel>
    </div>
  );
}
