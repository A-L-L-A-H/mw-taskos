import { useState } from "react";
import { taskOsFetch } from "../app-actions";
import type { WorkspaceRegistryEntry } from "../types";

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

function getErrorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "network error";
}

export function useRegistryActions(onRefresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const postRegistry = async (label: string, url: string, payload?: unknown) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await taskOsFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload ? JSON.stringify(payload) : "{}",
      });
      const text = await response.text();
      if (!response.ok) throw new Error(readErrorMessage(text, response.status));
      setResult(`${label} succeeded.`);
      onRefresh();
    } catch (cause) {
      setError(`${label} failed: ${getErrorMessage(cause)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSelect = (entry: WorkspaceRegistryEntry) => {
    void postRegistry("Select workspace", "/api/registry/select", { path: entry.path });
  };

  return { busy, error, result, postRegistry, handleSelect };
}
