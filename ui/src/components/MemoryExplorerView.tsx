import { useEffect, useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { SelectField } from "@moonwitness/ui/components/select-field";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@moonwitness/ui/components/sheet";
import type { EpisodeMetadata } from "../types";
import { PitfallRow } from "./PitfallRow";
import "./../styles/memory-explorer.css";

interface PitfallEpisode {
  readonly episode_id: string;
  readonly kind: string;
  readonly summary: string;
  readonly failure_pattern: string;
  readonly owner_files: readonly string[];
  readonly score: number;
  readonly path_overlap_count: number;
}

interface PitfallResponse {
  readonly taskUrn: string | null;
  readonly paths: readonly string[];
  readonly episodes: readonly PitfallEpisode[];
  readonly count: number;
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

export function MemoryExplorerView({ episodes }: { readonly episodes: readonly EpisodeMetadata[] }) {
  const [kindFilter, setKindFilter] = useState("__all__");
  const [pathQuery, setPathQuery] = useState("");
  const [selected, setSelected] = useState<EpisodeMetadata | null>(null);
  const [detail, setDetail] = useState<PitfallResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kinds = useMemo(() => [...new Set(episodes.map((ep) => ep.kind))].sort(), [episodes]);
  const paths = useMemo(() => [...new Set(episodes.map((ep) => ep.path).filter((path): path is string => Boolean(path)))].sort(), [episodes]);

  const visible = useMemo(() => {
    const needle = pathQuery.trim().toLowerCase();
    return episodes.filter((episode) => {
      if (kindFilter !== "__all__" && episode.kind !== kindFilter) return false;
      if (needle !== "" && !`${episode.path ?? ""} ${episode.taskCode ?? ""} ${episode.failurePattern ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [episodes, kindFilter, pathQuery]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setDetail(null);

    const params = new URLSearchParams();
    if (selected.path) params.set("paths", selected.path);
    else if (selected.taskUrn) params.set("task_urn", selected.taskUrn);

    if ([...params.keys()].length === 0) {
      setLoading(false);
      return;
    }

    fetch(`/api/memory/pitfalls?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const text = await response.text();
        if (!response.ok) throw new Error(readErrorMessage(text, response.status));
        return JSON.parse(text) as PitfallResponse;
      })
      .then((value) => setDetail(value))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Unable to load pitfall detail.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [selected]);

  return (
    <div className="obs-memory-explorer" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={`Memory and Pitfall Explorer (${visible.length}/${episodes.length})`}
        description="Read-only episode metadata from the live snapshot. Detail requests never increment access_count."
        surface="default"
        frame="scuffed"
      >
        <div className="obs-memory-filters">
          <label className="obs-mono" htmlFor="memory-kind">Kind</label>
          <SelectField id="memory-kind" controlSize="sm" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="__all__">All kinds</option>
            {kinds.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
          </SelectField>
          <label className="obs-mono" htmlFor="memory-path">Path / task / pattern</label>
          <input
            id="memory-path"
            className="obs-input"
            value={pathQuery}
            onChange={(e) => setPathQuery(e.target.value)}
            placeholder="filter by path, task, or failure pattern"
          />
          <select className="obs-select" value={paths.find((path) => path === pathQuery) ?? ""} onChange={(e) => setPathQuery(e.target.value)}>
            <option value="">All paths</option>
            {paths.map((path) => <option key={path} value={path}>{path}</option>)}
          </select>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            title="No episodes match the filters"
            description="Recorded failure and fix episodes appear here when the Brain has entries for this workspace."
            headingLevel={3}
          />
        ) : (
          <div className="obs-pitfall-list">
            {visible.map((episode) => (
              <PitfallRow key={episode.id} episode={episode} onInspect={setSelected} />
            ))}
          </div>
        )}
      </Panel>

      <Sheet open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Pitfall detail</SheetTitle>
            <SheetDescription>Redacted summary, failure pattern, and provenance from /api/memory/pitfalls.</SheetDescription>
          </SheetHeader>
          {selected && (
            <div className="obs-memory-detail">
              <dl>
                <dt>Episode ID</dt><dd className="obs-mono">{selected.id}</dd>
                <dt>Kind</dt><dd>{selected.kind}</dd>
                <dt>Status</dt><dd>{selected.status}</dd>
                <dt>Task</dt><dd className="obs-mono">{selected.taskCode ?? selected.taskUrn ?? "—"}</dd>
                <dt>Path</dt><dd className="obs-mono">{selected.path ?? "—"}</dd>
                <dt>Importance</dt><dd>{selected.importance}</dd>
                <dt>Access count</dt><dd>{selected.accessCount}</dd>
                <dt>Provenance hash</dt><dd className="obs-mono">{selected.provenanceHash}</dd>
                <dt>Summary (redacted)</dt><dd>{selected.summaryRedacted}</dd>
                <dt>Failure pattern</dt><dd>{selected.failurePattern || "none"}</dd>
              </dl>

              {loading && <p className="obs-card-meta" role="status">Loading pitfall matches...</p>}
              {error && <ErrorState title="Pitfall detail failed" description={error} headingLevel={3} />}
              {detail && (
                <div className="obs-memory-matches">
                  <h3>Related pitfalls ({detail.count})</h3>
                  {detail.episodes.length === 0 ? (
                    <EmptyState title="No matching pitfalls" description="This episode has no related failure entries for the selected path or task." headingLevel={4} />
                  ) : (
                    detail.episodes.map((episode) => (
                      <div key={episode.episode_id} className="obs-memory-match">
                        <div>
                          <Badge variant={episode.kind === "fix" ? "success" : "warning"} size="sm">{episode.kind}</Badge>
                          <span className="obs-card-meta">score {episode.score} · overlap {episode.path_overlap_count}</span>
                        </div>
                        <p>{episode.summary}</p>
                        <p className="obs-card-meta">failure pattern: {episode.failure_pattern || "none"}</p>
                        <div className="obs-mono">{episode.owner_files.join(" · ") || "no owner files"}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
