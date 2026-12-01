import { useCallback, useState } from "react";
import type {
  AiProviderStatus,
  ObservatorySnapshot,
  WorkspaceRegistryEntry,
} from "./types";

export const ALL_VALUE = "__all__";


export type TabId =
  | "flow"
  | "riot"
  | "command"
  | "timeline"
  | "swarm"
  | "radar"
  | "intel"
  | "connect"
  | "reconciliation"
  | "workgraph"
  | "operations"
  | "proof-chain"
  | "workspace-atlas"
  | "memory"
  | "governance"
  | "focus";

type ErrorKey = "snapshot" | "registry" | "ai";
type SetError = (key: ErrorKey, error: Error | null) => void;
type Dispatch<T> = (value: T | ((previous: T) => T)) => void;

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

export function useSnapshotLoader(
  setError: SetError,
  setLastSnapshotTime: (time: string) => void,
) {
  const [snapshot, setSnapshot] = useState<ObservatorySnapshot | null>(null);
  const loadSnapshot = useCallback(async () => {
    try {
      const response = await fetch("/api/snapshot");
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      const data = (await response.json()) as ObservatorySnapshot;
      setSnapshot(data);
      setLastSnapshotTime(data.generatedAt);
      setError("snapshot", null);
    } catch (err) {
      setError("snapshot", toError(err));
    }
  }, [setError, setLastSnapshotTime]);
  return { snapshot, setSnapshot: setSnapshot as Dispatch<ObservatorySnapshot | null>, loadSnapshot };
}

export function useRegistryLoader(setError: SetError) {
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceRegistryEntry[]>([]);
  const [aiStatus, setAiStatus] = useState<AiProviderStatus | null>(null);
  const loadRegistryAndAi = useCallback(async () => {
    try {
      const [regRes, aiRes] = await Promise.all([fetch("/api/registry"), fetch("/api/ai/status")]);
      if (!regRes.ok) throw new Error(`HTTP ${regRes.status}: ${regRes.statusText}`);
      const regData = (await regRes.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
      setWorkspaces(regData.registry.entries);
      setError("registry", null);
      if (!aiRes.ok) throw new Error(`HTTP ${aiRes.status}: ${aiRes.statusText}`);
      setAiStatus((await aiRes.json()) as AiProviderStatus);
      setError("ai", null);
    } catch (err) {
      setError("registry", toError(err));
      setError("ai", toError(err));
    }
  }, [setError]);
  const setWorkspacesState = setWorkspaces as Dispatch<readonly WorkspaceRegistryEntry[]>;
  const setAiStatusState = setAiStatus as Dispatch<AiProviderStatus | null>;
  return {
    workspaces,
    setWorkspaces: setWorkspacesState,
    aiStatus,
    setAiStatus: setAiStatusState,
    loadRegistryAndAi,
  };
}

export function retryAi(
  setAiStatus: Dispatch<AiProviderStatus | null>,
  setError: SetError,
): () => void {
  return () => {
    fetch("/api/ai/status")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        setAiStatus(data as AiProviderStatus);
        setError("ai", null);
      })
      .catch((err) => setError("ai", toError(err)));
  };
}

const TARGET_RULES: readonly (readonly [string, TabId])[] = [
  ["workgraph", "workgraph"],
  ["operations", "operations"],
  ["proof", "proof-chain"],
  ["swarm", "swarm"],
  ["thread", "swarm"],
  ["reconcil", "reconciliation"],
  ["memory", "memory"],
  ["pitfall", "memory"],
  ["governance", "governance"],
  ["gate", "governance"],
  ["workspace", "workspace-atlas"],
  ["atlas", "workspace-atlas"],
];

export function tabForTarget(target: string, kind: string): TabId {
  if (kind === "inspect") return "workgraph";
  if (kind === "claim") return "operations";
  for (const [needle, tab] of TARGET_RULES) {
    if (target.includes(needle)) return tab;
  }
  return "flow";
}

export function tabForVerify(target: string): TabId {
  if (target.includes("proof")) return "proof-chain";
  if (target.includes("workgraph")) return "workgraph";
  return "operations";
}

