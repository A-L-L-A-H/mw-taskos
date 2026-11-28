import { useCallback, useEffect, useState } from "react";
import { ObservatoryShell } from "./components/ObservatoryShell";
import type { AiProviderStatus, ObservatoryPlanSnapshot, ObservatorySnapshot, WorkspaceRegistryEntry } from "./types";
import { useGlobalState, useFocusMode } from "./components/ActionFeedback";

const ALL_VALUE = "__all__";

type TabId =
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

type ThemeMode = "light" | "dark" | "high-contrast";
type SkinDensity = "comfortable" | "compact";

function readInitialMode(): ThemeMode {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-theme") : null;
  if (saved === "light" || saved === "dark" || saved === "high-contrast") return saved;
  return "dark";
}

function readInitialDensity(): SkinDensity {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-density") : null;
  if (saved === "compact") return "compact";
  return "comfortable";
}

export function App() {
  const [snapshot, setSnapshot] = useState<ObservatorySnapshot | null>(null);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>(ALL_VALUE);
  const [selectedPlan, setSelectedPlan] = useState<string>(ALL_VALUE);
  const [workspaces, setWorkspaces] = useState<readonly WorkspaceRegistryEntry[]>([]);
  const [aiStatus, setAiStatus] = useState<AiProviderStatus | null>(null);
  const [tab, setTab] = useState<TabId>("command");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ThemeMode>(readInitialMode);
  const [density, setDensity] = useState<SkinDensity>(readInitialDensity);
  const [sseState, setSseState] = useState<"connecting" | "live" | "reconnecting" | "offline">("connecting");
  const [lastSnapshotTime, setLastSnapshotTime] = useState<string | null>(null);

  const { toasts, showToast, dismissToast, errors, setError, dismissError, clearErrors } = useGlobalState();
  const { isFocusMode: focusMode, toggleFocusMode } = useFocusMode();

  const loadSnapshot = useCallback(async () => {
    try {
      const response = await fetch("/api/snapshot");
      if (response.ok) {
        const data = (await response.json()) as ObservatorySnapshot;
        setSnapshot(data);
        setLastSnapshotTime(data.generatedAt);
        setError("snapshot", null);
      } else {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
    } catch (err) {
      setError("snapshot", err instanceof Error ? err : new Error(String(err)));
    }
  }, [setError]);

  const loadRegistryAndAi = useCallback(async () => {
    try {
      const [regRes, aiRes] = await Promise.all([fetch("/api/registry"), fetch("/api/ai/status")]);
      if (regRes.ok) {
        const regData = (await regRes.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
        setWorkspaces(regData.registry.entries);
        setError("registry", null);
      } else {
        throw new Error(`HTTP ${regRes.status}: ${regRes.statusText}`);
      }
      if (aiRes.ok) {
        setAiStatus((await aiRes.json()) as AiProviderStatus);
        setError("ai", null);
      } else {
        throw new Error(`HTTP ${aiRes.status}: ${aiRes.statusText}`);
      }
    } catch (err) {
      setError("registry", err instanceof Error ? err : new Error(String(err)));
      setError("ai", err instanceof Error ? err : new Error(String(err)));
    }
  }, [setError]);

  const handleSwitchWorkspace = async (value: string) => {
    setSelectedWorkspace(value);
    const targetPath =
      value === ALL_VALUE
        ? workspaces.find((w) => w.kind === "plan-hub")?.path ?? workspaces[0]?.path ?? snapshot?.repoRoot
        : value;
    if (!targetPath) return;
    setBusy(true);
    try {
      await fetch("/api/registry/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: targetPath }),
      });
      setSelectedPlan(ALL_VALUE);
      await loadSnapshot();
      showToast("Workspace switched successfully", "success");
    } catch (err) {
      showToast(`Failed to switch workspace: ${err instanceof Error ? err.message : String(err)}`, "destructive");
    } finally {
      setBusy(false);
    }
  };

  const handleScanOs = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/registry/scan", { method: "POST" });
      if (response.ok) {
        const regData = (await response.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
        setWorkspaces(regData.registry.entries);
        showToast("OS scan completed", "success");
      } else {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
    } catch (err) {
      showToast(`Scan failed: ${err instanceof Error ? err.message : String(err)}`, "destructive");
    } finally {
      setBusy(false);
    }
  };

  const handleReindex = async () => {
    const targetPlanId = selectedPlan !== ALL_VALUE ? selectedPlan : snapshot?.plans[0]?.planId;
    if (!targetPlanId) return;
    setBusy(true);
    try {
      await fetch(`/api/plans/${encodeURIComponent(targetPlanId)}/reindex`, { method: "POST" });
      await loadSnapshot();
      showToast("Reindex completed", "success");
    } catch (err) {
      showToast(`Reindex failed: ${err instanceof Error ? err.message : String(err)}`, "destructive");
    } finally {
      setBusy(false);
    }
  };

  const handleReap = async (taskUrn?: string) => {
    setBusy(true);
    try {
      await fetch("/api/leases/reap", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(taskUrn ? { force: true, taskUrn } : {}),
      });
      await loadSnapshot();
      showToast(taskUrn ? `Released lease for ${taskUrn}` : "Expired leases reaped", "success");
    } catch (err) {
      showToast(`Reap failed: ${err instanceof Error ? err.message : String(err)}`, "destructive");
    } finally {
      setBusy(false);
    }
  };

  const handleRetrySnapshot = useCallback(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleRetryRegistry = useCallback(() => {
    void loadRegistryAndAi();
  }, [loadRegistryAndAi]);

  const handleRetryAi = useCallback(() => {
    fetch("/api/ai/status")
      .then((res) => res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`)))
      .then((data) => { setAiStatus(data as AiProviderStatus); setError("ai", null); })
      .catch((err) => setError("ai", err instanceof Error ? err : new Error(String(err))));
  }, [setError]);

  const handleDismissError = useCallback((key: "snapshot" | "registry" | "ai") => {
    dismissError(key);
  }, [dismissError]);

  const handleInspect = useCallback(() => {
    const nextAction = snapshot?.nextAction;
    if (nextAction?.target) {
      // Navigate to relevant tab based on target
      if (nextAction.target.includes("workgraph") || nextAction.kind === "inspect") {
        setTab("workgraph");
      } else if (nextAction.target.includes("operations") || nextAction.kind === "claim") {
        setTab("operations");
      } else if (nextAction.target.includes("proof")) {
        setTab("proof-chain");
      } else if (nextAction.target.includes("swarm") || nextAction.target.includes("thread")) {
        setTab("swarm");
      } else if (nextAction.target.includes("reconcil")) {
        setTab("reconciliation");
      } else if (nextAction.target.includes("memory") || nextAction.target.includes("pitfall")) {
        setTab("memory");
      } else if (nextAction.target.includes("governance") || nextAction.target.includes("gate")) {
        setTab("governance");
      } else if (nextAction.target.includes("workspace") || nextAction.target.includes("atlas")) {
        setTab("workspace-atlas");
      }
      showToast(`Navigated to ${nextAction.target}`, "info");
    } else {
      // Copy CLI command to clipboard
      const cmd = `plan-taskos inspect ${nextAction?.target ?? ""}`.trim();
      navigator.clipboard.writeText(cmd).then(() => {
        showToast(`Copied to clipboard: ${cmd}`, "success");
      });
    }
  }, [snapshot?.nextAction, showToast]);

  const handleClaim = useCallback(() => {
    const nextAction = snapshot?.nextAction;
    if (nextAction?.target) {
      // Navigate to Operations tab for claim actions
      setTab("operations");
      showToast(`Navigated to Operations for claim`, "info");
    } else {
      showToast("No task target for claim action", "warning");
    }
  }, [snapshot?.nextAction, showToast]);

  const handleVerify = useCallback(() => {
    const nextAction = snapshot?.nextAction;
    if (nextAction?.target) {
      // Navigate to appropriate tab based on target
      if (nextAction.target.includes("proof")) {
        setTab("proof-chain");
      } else if (nextAction.target.includes("workgraph")) {
        setTab("workgraph");
      } else {
        setTab("operations");
      }
      showToast(`Navigated for verify`, "info");
    } else {
      showToast("No task target for verify action", "warning");
    }
  }, [snapshot?.nextAction, showToast]);

  const handleRecover = useCallback(async () => {
    const nextAction = snapshot?.nextAction;
    if (nextAction?.target && confirm(`Recover task ${nextAction.target}? This will reap its lease.`)) {
      await handleReap(nextAction.target);
    }
  }, [snapshot?.nextAction, handleReap]);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.density = density;
    document.documentElement.classList.toggle("dark", mode === "dark");
    document.documentElement.classList.toggle("high-contrast", mode === "high-contrast");
    try {
      localStorage.setItem("mw-obs-theme", mode);
      localStorage.setItem("mw-obs-density", density);
    } catch {
      // Ignore storage restriction errors.
    }
  }, [mode, density]);

  useEffect(() => {
    void loadSnapshot();
    void loadRegistryAndAi();
    const es = new EventSource("/api/stream");
    es.addEventListener("snapshot", (ev) => {
      const data = JSON.parse((ev as MessageEvent<string>).data) as ObservatorySnapshot;
      setSnapshot(data);
      setLastSnapshotTime(data.generatedAt);
    });
    es.onopen = () => setSseState("live");
    es.onerror = () => {
      if (es.readyState === EventSource.CONNECTING) {
        setSseState("reconnecting");
      } else {
        setSseState("offline");
      }
    };
    return () => es.close();
  }, [loadSnapshot, loadRegistryAndAi]);

  return (
    <ObservatoryShell
      snapshot={snapshot}
      workspaces={workspaces}
      aiStatus={aiStatus}
      selectedWorkspace={selectedWorkspace}
      selectedPlan={selectedPlan}
      tab={tab}
      busy={busy}
      mode={mode}
      density={density}
      sseState={sseState}
      lastSnapshotTime={lastSnapshotTime}
      onWorkspaceChange={handleSwitchWorkspace}
      onPlanChange={setSelectedPlan}
      onTabChange={setTab}
      onModeChange={setMode}
      onDensityChange={setDensity}
      onScanOs={handleScanOs}
      onReindex={handleReindex}
      onReap={handleReap}
      onRetrySnapshot={handleRetrySnapshot}
      onRetryRegistry={handleRetryRegistry}
      onRetryAi={handleRetryAi}
      onInspect={handleInspect}
      onClaim={handleClaim}
      onVerify={handleVerify}
      onRecover={handleRecover}
      focusMode={focusMode}
      onToggleFocusMode={toggleFocusMode}
      errors={errors}
      onDismissError={handleDismissError}
      toasts={toasts}
      onDismissToast={dismissToast}
      onRefreshSnapshot={loadSnapshot}
      onRefreshRegistry={loadRegistryAndAi}
    />
  );
}