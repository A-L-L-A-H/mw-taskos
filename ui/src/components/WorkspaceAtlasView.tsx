import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import type { WorkspaceRegistry, WorkspaceRegistryEntry } from "../types";
import { AtlasEntryCard } from "./AtlasEntryCard";
import "./../styles/workspace-atlas.css";

interface Props {
  readonly registry: WorkspaceRegistry | null;
  readonly activeWorkspace: string;
  readonly onRefresh: () => void;
}

function readErrorMessage(text: string, status: number): string {
  const trimmed = text.trim();
  if (trimmed === "") return `Request failed with HTTP ${status}.`;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && "error" in parsed) {
      const value = (parsed as { error?: unknown }).error;
      if (typeof value === "string" && value.trim() !== "") return value;
    }
  } catch {
    // The server does not always return JSON.
  }
  return trimmed.slice(0, 240);
}

export function WorkspaceAtlasView({ registry, activeWorkspace, onRefresh }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const entries = registry?.entries ?? [];
  const needle = query.trim().toLowerCase();
  const visible = entries.filter((entry) =>
    needle === "" || `${entry.path} ${entry.name} ${entry.kind}`.toLowerCase().includes(needle)
  );

  const postRegistry = async (label: string, url: string, payload?: unknown) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload ? JSON.stringify(payload) : "{}",
      });
      const text = await response.text();
      if (!response.ok) throw new Error(readErrorMessage(text, response.status));
      setResult(`${label} succeeded.`);
      onRefresh();
    } catch (cause) {
      setError(`${label} failed: ${cause instanceof Error ? cause.message : "network error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSelect = (entry: WorkspaceRegistryEntry) => {
    void postRegistry("Select workspace", "/api/registry/select", { path: entry.path });
  };

  return (
    <div className="obs-workspace-atlas" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={`Workspace Atlas (${entries.length} entries)`}
        description={`Active: ${activeWorkspace || "none"} · Registry updated ${registry?.updatedAt ?? "unknown"}`}
        surface="default"
        frame="scuffed"
        actions={
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void postRegistry("Scan OS", "/api/registry/scan")}>
            Scan OS
          </Button>
        }
      >
        {error && <div className="obs-atlas-error" role="alert">{error}</div>}
        {result && <div className="obs-atlas-result" role="status">{result}</div>}

        <div className="obs-atlas-filters">
          <Input
            placeholder="Filter by path, name, or kind..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: "min(100%, 22rem)" }}
          />
          <span className="obs-card-meta">{visible.length}/{entries.length} shown</span>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            title="No workspace entries"
            description="Run Scan OS to discover local workspaces, or adjust the filter."
            headingLevel={3}
          />
        ) : (
          <div className="obs-atlas-grid">
            {visible.map((entry) => (
              <AtlasEntryCard
                key={entry.path}
                entry={entry}
                active={entry.path === activeWorkspace}
                busy={busy}
                onSelect={handleSelect}
              />
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
