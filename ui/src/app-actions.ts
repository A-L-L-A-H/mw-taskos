import { useCallback } from "react";
import type { OrmSyncBadgeState, WorkspaceRegistryEntry } from "./types";
import { ALL_VALUE, type LegacyTabId, type TabId } from "./app-helpers";
import { tr } from "./i18n";

type Toast = (message: string, variant: "success" | "destructive" | "info" | "warning") => void;

interface Common {
  setBusy: (busy: boolean) => void;
  setTab: (tab: TabId | LegacyTabId) => void;
  showToast: Toast;
  loadSnapshot: (workspaceOverride?: string, accountOverride?: string) => Promise<void>;
}

export type InlineFlowAction = "kill" | "restart" | "escalate" | "handoff" | "reap";

export interface InlineActionTarget {
  readonly taskCode?: string;
  readonly memberName?: string;
  readonly taskUrn?: string;
  readonly fromSessionId?: string;
  readonly toSessionId?: string;
  readonly toAgentRuntime?: string;
  readonly targetTier?: string;
  readonly reason?: string;
  readonly runtime?: string;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function getTaskOsToken(): string | null {
  if (typeof document === "undefined") return null;
  const meta = document.querySelector('meta[name="taskos-token"]');
  const value = meta?.getAttribute("content")?.trim();
  return value || null;
}

export function taskOsFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (!MUTATING_METHODS.has(method)) {
    return fetch(input, init);
  }
  const headers = new Headers(init?.headers);
  const token = getTaskOsToken();
  if (token && !headers.has("X-TaskOS-Token")) {
    headers.set("X-TaskOS-Token", token);
  }
  return fetch(input, { ...init, headers });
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
      const response = await taskOsFetch("/api/registry/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: targetPath }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      setSelectedPlan(ALL_VALUE);
      await common.loadSnapshot(value);
      common.showToast(tr("action.workspaceSwitched"), "success");
    } catch (err) {
      common.showToast(tr("action.workspaceSwitchFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleScanOs = async () => {
    common.setBusy(true);
    try {
      const response = await taskOsFetch("/api/registry/scan", { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      const regData = (await response.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
      setWorkspaces(regData.registry.entries);
      common.showToast(tr("action.osScanCompleted"), "success");
    } catch (err) {
      common.showToast(tr("action.scanFailed", { error: errorText(err) }), "destructive");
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
      const response = await taskOsFetch(`/api/plans/${encodeURIComponent(plan)}/reindex`, { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      common.showToast(tr("action.reindexCompleted"), "success");
    } catch (err) {
      common.showToast(tr("action.reindexFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleReap = async (taskUrn?: string) => {
    common.setBusy(true);
    try {
      const response = await taskOsFetch("/api/leases/reap", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(taskUrn ? { force: true, taskUrn } : {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      const message = taskUrn ? `Released lease for ${taskUrn}` : "Expired leases reaped";
      common.showToast(message, "success");
    } catch (err) {
      common.showToast(tr("action.reapFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleKillMember = async (memberName: string) => {
    const clean = memberName.trim();
    if (!clean) return;
    common.setBusy(true);
    try {
      const response = await taskOsFetch("/api/swarm/kill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberName: clean }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      common.showToast(tr("action.killed", { name: clean }), "success");
    } catch (err) {
      common.showToast(tr("action.killFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleRestartMember = async (opts: {
    memberName: string;
    taskCode?: string;
    planId?: string;
    runtime?: string;
  }) => {
    const clean = opts.memberName.trim();
    if (!clean) return;
    common.setBusy(true);
    try {
      const plan = opts.planId ?? (selectedPlan !== ALL_VALUE ? selectedPlan : fallbackPlanId);
      const response = await taskOsFetch("/api/swarm/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: clean,
          planId: plan,
          taskCode: opts.taskCode,
          runtime: opts.runtime ?? "auto",
          spawn: true,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      common.showToast(tr("action.restarted", { name: clean }), "success");
    } catch (err) {
      common.showToast(tr("action.restartFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleEscalate = async (opts: {
    memberName?: string;
    taskUrn?: string;
    taskCode?: string;
    targetTier?: string;
    reason?: string;
  }) => {
    common.setBusy(true);
    try {
      const response = await taskOsFetch("/api/swarm/escalate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(opts.memberName ? { memberName: opts.memberName } : {}),
          ...(opts.taskUrn ? { taskUrn: opts.taskUrn } : {}),
          ...(opts.taskCode ? { taskCode: opts.taskCode } : {}),
          ...(opts.targetTier ? { targetTier: opts.targetTier } : {}),
          ...(opts.reason ? { reason: opts.reason } : {}),
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      const data = (await response.json()) as { previousTier?: string; nextTier?: string };
      await common.loadSnapshot();
      common.showToast(
        tr("action.escalated", {
          target: opts.memberName ?? opts.taskCode ?? opts.taskUrn ?? "target",
          from: data.previousTier ?? "",
          to: data.nextTier ?? "next",
        }),
        "warning",
      );
    } catch (err) {
      common.showToast(tr("action.escalateFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleHandoff = async (opts: {
    taskUrn: string;
    fromSessionId?: string;
    toSessionId: string;
    toAgentRuntime?: string;
    nextModelTier?: string;
    reason?: string;
    force?: boolean;
  }) => {
    common.setBusy(true);
    try {
      const response = await taskOsFetch("/api/leases/handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(opts),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      await common.loadSnapshot();
      common.showToast(tr("action.handedOff", { task: opts.taskUrn, session: opts.toSessionId }), "success");
    } catch (err) {
      common.showToast(tr("action.handoffFailed", { error: errorText(err) }), "destructive");
    } finally {
      common.setBusy(false);
    }
  };

  const handleOrmSync = async (
    mode: "check" | "apply" | "pull",
    planId?: string,
    onBadge?: (badge: OrmSyncBadgeState) => void,
  ): Promise<{ ok: boolean; data?: unknown; error?: string }> => {
    const targetPlan = planId ?? (selectedPlan !== ALL_VALUE ? selectedPlan : fallbackPlanId);
    common.setBusy(true);
    try {
      const response = await taskOsFetch("/api/orm/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, planId: targetPlan }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        diff?: { clean?: boolean; changes?: unknown[] };
      };
      if (!response.ok || data.ok === false) {
        const msg = data.error ?? `HTTP ${response.status}`;
        onBadge?.({
          state: "error",
          changesCount: 0,
          checkedAt: new Date().toISOString(),
          planId: targetPlan,
          message: msg,
        });
        common.showToast(tr("action.ormFailed", { mode, error: msg }), "destructive");
        return { ok: false, error: msg, data };
      }
      const changesCount = data.diff?.changes?.length ?? 0;
      const clean = data.diff?.clean ?? true;
      if (mode === "check") {
        onBadge?.({
          state: clean ? "in_sync" : "drift",
          changesCount,
          checkedAt: new Date().toISOString(),
          planId: targetPlan,
        });
      } else {
        onBadge?.({
          state: "in_sync",
          changesCount: 0,
          checkedAt: new Date().toISOString(),
          planId: targetPlan,
        });
        await common.loadSnapshot();
      }
      common.showToast(
        mode === "check"
          ? clean
            ? tr("action.ormInSync")
            : tr("action.ormDrift", { count: changesCount })
          : tr("action.ormCompleted", { mode }),
        clean || mode !== "check" ? "success" : "warning",
      );
      return { ok: true, data };
    } catch (err) {
      const msg = errorText(err);
      onBadge?.({
        state: "error",
        changesCount: 0,
        checkedAt: new Date().toISOString(),
        planId: targetPlan,
        message: msg,
      });
      common.showToast(tr("action.ormFailed", { mode, error: msg }), "destructive");
      return { ok: false, error: msg };
    } finally {
      common.setBusy(false);
    }
  };

  const handleNotify = async (event = "snapshot:requested", source = "observatory-ui") => {
    try {
      const response = await taskOsFetch("/api/events/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event, source }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      common.showToast(tr("action.notified", { event }), "info");
    } catch (err) {
      common.showToast(tr("action.notifyFailed", { error: errorText(err) }), "destructive");
    }
  };

  const handleInlineAction = async (action: InlineFlowAction, target: InlineActionTarget) => {
    if (action === "kill" && target.memberName) {
      await handleKillMember(target.memberName);
      return;
    }
    if (action === "restart") {
      const memberName = target.memberName ?? (target.taskCode ? `worker-${target.taskCode}` : "");
      if (memberName) {
        await handleRestartMember({
          memberName,
          taskCode: target.taskCode,
          runtime: target.runtime,
        });
      }
      return;
    }
    if (action === "escalate") {
      await handleEscalate({
        memberName: target.memberName,
        taskUrn: target.taskUrn,
        taskCode: target.taskCode,
        targetTier: target.targetTier,
        reason: target.reason,
      });
      return;
    }
    if (action === "handoff" && target.taskUrn) {
      await handleHandoff({
        taskUrn: target.taskUrn,
        fromSessionId: target.fromSessionId,
        toSessionId: target.toSessionId ?? `handoff-${Date.now()}`,
        toAgentRuntime: target.runtime,
        reason: target.reason ?? "observatory-inline-handoff",
        force: !target.fromSessionId,
      });
      return;
    }
    if (action === "reap") {
      await handleReap(target.taskUrn);
    }
  };

  return {
    handleReindex,
    handleReap,
    handleKillMember,
    handleRestartMember,
    handleEscalate,
    handleHandoff,
    handleOrmSync,
    handleNotify,
    handleInlineAction,
  };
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
      common.showToast(tr("action.navigatedTo", { target: nextAction.target }), "info");
    } else {
      const cmd = `plan-taskos inspect ${nextAction?.target ?? ""}`.trim();
      navigator.clipboard.writeText(cmd).then(() => {
        common.showToast(tr("action.copiedCommand", { command: cmd }), "success");
      });
    }
  }, [nextAction, common, tabForTarget]);

  const handleClaim = useCallback(() => {
    if (nextAction?.target) {
      common.setTab("operations");
      common.showToast(tr("action.navigatedClaim"), "info");
    } else {
      common.showToast(tr("action.noClaimTarget"), "warning");
    }
  }, [nextAction, common]);

  const handleVerify = useCallback(() => {
    if (nextAction?.target) {
      common.setTab(tabForVerify(nextAction.target));
      common.showToast(tr("action.navigatedVerify"), "info");
    } else {
      common.showToast(tr("action.noVerifyTarget"), "warning");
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
