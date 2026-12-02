import { useCallback, useState } from "react";
import type {
  AiProviderStatus,
  ObservatorySnapshot,
  SchedulerStatus,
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

export function buildSnapshotUrl(selectedWorkspace: string, selectedGithubAccount: string): string {
  if (selectedGithubAccount && selectedGithubAccount !== ALL_VALUE) {
    const params = new URLSearchParams({ scope: "github-account", githubAccount: selectedGithubAccount });
    return `/api/snapshot/federated?${params.toString()}`;
  }
  if (selectedWorkspace && selectedWorkspace !== ALL_VALUE) {
    const params = new URLSearchParams({ scope: "workspace", workspace: selectedWorkspace });
    return `/api/snapshot/federated?${params.toString()}`;
  }
  return "/api/snapshot/federated";
}

export function useSnapshotLoader(
  setError: SetError,
  setLastSnapshotTime: (time: string) => void,
  selectedWorkspace: string = ALL_VALUE,
  selectedGithubAccount: string = ALL_VALUE,
) {
  const [snapshot, setSnapshot] = useState<ObservatorySnapshot | null>(null);
  const loadSnapshot = useCallback(
    async (workspaceOverride?: string, accountOverride?: string) => {
      const ws = workspaceOverride ?? selectedWorkspace;
      const acct = accountOverride ?? selectedGithubAccount;
      const url = buildSnapshotUrl(ws, acct);
      try {
        let response = await fetch(url);
        if (!response.ok && url !== "/api/snapshot") {
          response = await fetch("/api/snapshot");
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        const data = (await response.json()) as ObservatorySnapshot;
        setSnapshot(data);
        setLastSnapshotTime(data.generatedAt);
        setError("snapshot", null);
      } catch (err) {
        setError("snapshot", toError(err));
      }
    },
    [setError, setLastSnapshotTime, selectedWorkspace, selectedGithubAccount],
  );
  return { snapshot, setSnapshot: setSnapshot as Dispatch<ObservatorySnapshot | null>, loadSnapshot };
}

export function useRegistryLoader(setError: SetError) {
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceRegistryEntry[]>([]);
  const [aiStatus, setAiStatus] = useState<AiProviderStatus | null>(null);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const loadRegistryAndAi = useCallback(async () => {
    try {
      const [regRes, aiRes, schedRes] = await Promise.all([
        fetch("/api/registry"),
        fetch("/api/ai/status"),
        fetch("/api/scheduler/status").catch(() => null),
      ]);
      if (!regRes.ok) throw new Error(`HTTP ${regRes.status}: ${regRes.statusText}`);
      const regData = (await regRes.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
      setWorkspaces(regData.registry.entries);
      setError("registry", null);
      if (schedRes && schedRes.ok) {
        const schedData = (await schedRes.json()) as { scheduler?: SchedulerStatus };
        if (schedData.scheduler) setSchedulerStatus(schedData.scheduler);
      }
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
    schedulerStatus,
    setSchedulerStatus,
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

