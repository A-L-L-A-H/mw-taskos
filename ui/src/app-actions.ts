import { useCallback } from "react";
import type { AiProviderStatus, WorkspaceRegistryEntry } from "./types";
import { ALL_VALUE, type TabId } from "./app-helpers";

type Toast = (message: string, variant: "success" | "destructive" | "info" | "warning") => void;

interface Common {
  setBusy: (busy: boolean) => void;
  setTab: (tab: TabId) => void;
  showToast: Toast;
  loadSnapshot: (workspaceOverride?: string, accountOverride?: string) => Promise<void>;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function targetPathFor(
  value: string,
  workspaces: readonly WorkspaceRegistryEntry[],
  repoRoot: string | undefined,
): string | undefined {
  if (value !== ALL_VALUE) return value;
  const hub = workspaces.find((workspace) => workspace.kind === "plan-hub");
  return hub?.path ?? workspaces[0]?.path ?? repoRoot;
}

export function useWorkspaceActions(
  common: Common,
  workspaces: readonly WorkspaceRegistryEntry[],
  repoRoot: string | undefined,
  setSelectedWorkspace: (value: string) => void,
  setSelectedPlan: (value: string) => void,
  setWorkspaces: (value: readonly WorkspaceRegistryEntry[]) => void,
) {
  const handleSwitchWorkspace = async (value: string) => {
    setSelectedWorkspace(value);
    const targetPath = targetPathFor(value, workspaces, repoRoot);
    if (!targetPath) return;
    common.setBusy(true);
    try {
      const response = await fetch("/api/registry/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: targetPath }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      setSelectedPlan(ALL_VALUE);
      await common.loadSnapshot(value);
      common.showToast("Workspace switched successfully", "success");
    } catch (err) {
      common.showToast(`Failed to switch workspace: ${errorText(err)}`, "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleScanOs = async () => {
    common.setBusy(true);
    try {
      const response = await fetch("/api/registry/scan", { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      const regData = (await response.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
      setWorkspaces(regData.registry.entries);
      common.showToast("OS scan completed", "success");
    } catch (err) {
      common.showToast(`Scan failed: ${errorText(err)}`, "destructive");
    } finally {
      common.setBusy(false);
    }
  };
  return { handleSwitchWorkspace, handleScanOs };
}

export function useTaskActions(
  common: Common,
  selectedPlan: string,
  fallbackPlanId: string | undefined,
) {
  const handleReindex = async () => {
    const plan = selectedPlan !== ALL_VALUE ? selectedPlan : fallbackPlanId;
    if (!plan) return;
    common.setBusy(true);
    try {
      const response = await fetch(`/api/plans/${encodeURIComponent(plan)}/reindex`, { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      common.showToast("Reindex completed", "success");
    } catch (err) {
      common.showToast(`Reindex failed: ${errorText(err)}`, "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleReap = async (taskUrn?: string) => {
    common.setBusy(true);
    try {
      const response = await fetch("/api/leases/reap", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(taskUrn ? { force: true, taskUrn } : {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      const message = taskUrn ? `Released lease for ${taskUrn}` : "Expired leases reaped";
      common.showToast(message, "success");
    } catch (err) {
      common.showToast(`Reap failed: ${errorText(err)}`, "destructive");
    } finally {
      common.setBusy(false);
    }
  };
  return { handleReindex, handleReap };
}

interface NextAction {
  readonly label: string;
  readonly reason: string;
  readonly kind: string;
  readonly target?: string;
}

export function useDecisionActions(
  nextAction: NextAction | null | undefined,
  common: Common,
  handleReap: (taskUrn?: string) => Promise<void>,
  tabForTarget: (target: string, kind: string) => TabId,
  tabForVerify: (target: string) => TabId,
) {
  const handleInspect = useCallback(() => {
    if (nextAction?.target) {
      common.setTab(tabForTarget(nextAction.target, nextAction.kind));
      common.showToast(`Navigated to ${nextAction.target}`, "info");
    } else {
      const cmd = `plan-taskos inspect ${nextAction?.target ?? ""}`.trim();
      navigator.clipboard.writeText(cmd).then(() => {
        common.showToast(`Copied to clipboard: ${cmd}`, "success");
      });
    }
  }, [nextAction, common, tabForTarget]);

  const handleClaim = useCallback(() => {
    if (nextAction?.target) {
      common.setTab("operations");
      common.showToast("Navigated to Operations for claim", "info");
    } else {
      common.showToast("No task target for claim action", "warning");
    }
  }, [nextAction, common]);

  const handleVerify = useCallback(() => {
    if (nextAction?.target) {
      common.setTab(tabForVerify(nextAction.target));
      common.showToast("Navigated for verify", "info");
    } else {
      common.showToast("No task target for verify action", "warning");
    }
  }, [nextAction, common, tabForVerify]);

  const handleRecover = useCallback(async () => {
    const target = nextAction?.target;
    if (target && confirm(`Recover task ${target}? This will reap its lease.`)) {
      await handleReap(target);
    }
  }, [nextAction, handleReap]);
  return { handleInspect, handleClaim, handleVerify, handleRecover };
}
