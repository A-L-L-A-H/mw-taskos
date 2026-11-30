import { useEffect, useMemo, useState } from "react";
import type { EpisodeMetadata } from "../types";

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

export function useMemoryExplorer(episodes: readonly EpisodeMetadata[]) {
  const [kindFilter, setKindFilter] = useState("__all__");
  const [pathQuery, setPathQuery] = useState("");
  const [selected, setSelected] = useState<EpisodeMetadata | null>(null);
  const [detail, setDetail] = useState<PitfallResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kinds = useMemo(
    () => [...new Set(episodes.map((ep) => ep.kind))].sort(),
    [episodes]
  );
  const paths = useMemo(
    () => [...new Set(episodes.map((ep) => ep.path).filter(
      (path): path is string => Boolean(path)
    ))].sort(),
    [episodes]
  );
  const visible = useMemo(() => {
    const needle = pathQuery.trim().toLowerCase();
    return episodes.filter((episode) => {
      if (kindFilter !== "__all__" && episode.kind !== kindFilter) return false;
      const haystack = `${episode.path ?? ""} ${episode.taskCode ?? ""} ${episode.failurePattern ?? ""}`;
      if (needle !== "" && !haystack.toLowerCase().includes(needle)) return false;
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

  return {
    kindFilter,
    setKindFilter,
    pathQuery,
    setPathQuery,
    selected,
    setSelected,
    detail,
    loading,
    error,
    kinds,
    paths,
    visible,
  };
}

export type MemoryExplorerData = ReturnType<typeof useMemoryExplorer>;
export type { PitfallEpisode, PitfallResponse };
