import { tr } from "./i18n";
import { useCallback, useState } from "react";
import type { ObservedAppState } from "./app-state-types";
import type { OrmSyncBadgeState, SchedulerStatus } from "./types";
import { useGlobalState, useFocusMode } from "./components/ActionFeedback";
import {
  taskOsFetch,
  useDecisionActions,
  useTaskActions,
  useWorkspaceActions,
} from "./app-actions";
import {
  ALL_VALUE,
  tabForTarget,
  tabForVerify,
  retryAi,
  useRegistryLoader,
  useSnapshotLoader,
  type LegacyTabId,
} from "./app-helpers";
import {
  resolveTabAlias,
  resolveTabSubmode,
} from "./components/observatory-shell/constants";
import {
  readInitialDensity,
  readInitialDoodlebook,
  readInitialMode,
  readInitialUrlState,
  useSseStream,
  useThemePersistence,
  useUrlStateSync,
} from "./app-state-hooks";

interface AppCore {
  setBusy: (busy: boolean) => void;
  setTab: (tab: LegacyTabId) => void;
  showToast: (message: string, variant: "success" | "destructive" | "info" | "warning") => void;
  loadSnapshot: () => Promise<void>;
  workspaces: ObservedAppState["workspaces"];
  repoRoot: string | undefined;
  setSelectedWorkspace: (value: string) => void;
  setSelectedPlan: (value: string) => void;
  setWorkspaces: (value: ObservedAppState["workspaces"]) => void;
  selectedPlan: string;
  planId: string | undefined;
  nextAction: Parameters<typeof useDecisionActions>[0];
  setAiStatus: Parameters<typeof retryAi>[0];
  setError: (key: "snapshot" | "registry" | "ai", error: Error | null) => void;
  loadRegistryAndAi: () => Promise<void>;
}

function useAppActions(core: AppCore) {
  const common = {
    setBusy: core.setBusy,
    setTab: core.setTab,
    showToast: core.showToast,
    loadSnapshot: core.loadSnapshot,
  };
  const workspaceActions = useWorkspaceActions(
    common,
    core.workspaces,
    core.repoRoot,
    core.setSelectedWorkspace,
    core.setSelectedPlan,
    core.setWorkspaces,
  );
  const taskActions = useTaskActions(common, core.selectedPlan, core.planId);
  const decisionActions = useDecisionActions(
    core.nextAction,
    common,
    taskActions.handleReap,
    tabForTarget,
    tabForVerify,
  );
  const retrySnapshot = useCallback(() => void core.loadSnapshot(), [core.loadSnapshot]);
  const retryRegistry = useCallback(() => void core.loadRegistryAndAi(), [core.loadRegistryAndAi]);
  return {
    ...workspaceActions,
    ...taskActions,
    ...decisionActions,
    retrySnapshot,
    retryRegistry,
    retryAi: retryAi(core.setAiStatus, core.setError),
  };
}

export function useAppState(): ObservedAppState {
  const [initialUrl] = useState(readInitialUrlState);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>(initialUrl.workspace);
  const [selectedPlan, setSelectedPlan] = useState<string>(initialUrl.plan);
  const [selectedGithubAccount, setSelectedGithubAccount] = useState<string>(ALL_VALUE);
  const [schedulerBusy, setSchedulerBusy] = useState(false);
  const [ormSyncStatus, setOrmSyncStatus] = useState<OrmSyncBadgeState>({
    state: "unchecked",
    changesCount: 0,
  });
  const [tab, setTab] = useState<ObservedAppState["tab"]>(initialUrl.tab);
  const [initialSubmode, setInitialSubmode] = useState<string | undefined>(initialUrl.submode);
  const handleTabChange = useCallback((nextTab: LegacyTabId) => {
    const resolved = resolveTabAlias(nextTab);
    const sub = resolveTabSubmode(nextTab);
    if (sub) setInitialSubmode(sub);
    setTab(resolved);
  }, []);
  const [inspectedTaskCode, setInspectedTaskCode] = useState<string | null>(initialUrl.task);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ObservedAppState["mode"]>(readInitialMode);
  const [density, setDensity] = useState<ObservedAppState["density"]>(readInitialDensity);
  const [doodlebook, setDoodlebook] = useState<boolean>(readInitialDoodlebook);
  const [sseState, setSseState] = useState<ObservedAppState["sseState"]>("connecting");
  const [lastSnapshotTime, setLastSnapshotTime] = useState<string | null>(null);
  const { toasts, showToast, dismissToast, errors, setError, dismissError } = useGlobalState();
  const { isFocusMode: focusMode, toggleFocusMode } = useFocusMode();
  const { snapshot, setSnapshot, loadSnapshot } = useSnapshotLoader(
    setError,
    setLastSnapshotTime,
    selectedWorkspace,
    selectedGithubAccount,
  );
  const {
    workspaces,
    setWorkspaces,
    aiStatus,
    setAiStatus,
    schedulerStatus,
    setSchedulerStatus,
    loadRegistryAndAi,
  } = useRegistryLoader(setError);
  useThemePersistence(mode, density, doodlebook);
  useUrlStateSync(
    { tab, workspace: selectedWorkspace, plan: selectedPlan, task: inspectedTaskCode },
    { setTab, setSelectedWorkspace, setSelectedPlan, setInspectedTaskCode },
  );
  useSseStream(
    loadSnapshot,
    loadRegistryAndAi,
    setSnapshot,
    setLastSnapshotTime,
    setSseState,
    selectedWorkspace,
    selectedGithubAccount,
  );
  const actions = useAppActions({
    setBusy, setTab: handleTabChange, showToast, loadSnapshot, workspaces,
    repoRoot: snapshot?.repoRoot,
    setSelectedWorkspace, setSelectedPlan, setWorkspaces,
    selectedPlan, planId: snapshot?.plans[0]?.planId,
    nextAction: snapshot?.nextAction,
    setAiStatus, setError, loadRegistryAndAi,
  });

  const handleGithubAccountChange = useCallback(
    (account: string) => {
      setSelectedGithubAccount(account);
      setSelectedPlan(ALL_VALUE);
      void loadSnapshot(selectedWorkspace, account);
    },
    [loadSnapshot, selectedWorkspace],
  );

  const handleTriggerSchedulerSync = useCallback(async () => {
    setSchedulerBusy(true);
    try {
      const response = await taskOsFetch("/api/scheduler/run", { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      const data = (await response.json()) as {
        ok: boolean;
        result?: {
          syncedTasks: number;
          syncedWorkspaces: number;
          polledIssues: number;
          error?: string | null;
          status?: SchedulerStatus;
        };
      };
      if (data.result?.status) {
        setSchedulerStatus(data.result.status);
      }
      await loadSnapshot();
      await loadRegistryAndAi();
      showToast(
        tr("action.cloudSyncDone", {
          tasks: data.result?.syncedTasks ?? 0,
          issues: data.result?.polledIssues ?? 0,
        }),
        data.ok ? "success" : "warning",
      );
    } catch (err) {
      showToast(tr("action.cloudSyncFailed", { error: err instanceof Error ? err.message : String(err) }), "destructive");
    } finally {
      setSchedulerBusy(false);
    }
  }, [loadRegistryAndAi, loadSnapshot, setSchedulerStatus, showToast]);

  return {
    snapshot,
    workspaces,
    aiStatus,
    schedulerStatus,
    schedulerBusy,
    ormSyncStatus,
    selectedWorkspace,
    selectedPlan,
    selectedGithubAccount,
    tab,
    initialSubmode,
    inspectedTaskCode,
    busy,
    mode,
    density,
    doodlebook,
    sseState,
    lastSnapshotTime,
    onWorkspaceChange: actions.handleSwitchWorkspace,
    onPlanChange: setSelectedPlan,
    onGithubAccountChange: handleGithubAccountChange,
    onTriggerSchedulerSync: handleTriggerSchedulerSync,
    onTabChange: handleTabChange,
    onInspectTaskCode: setInspectedTaskCode,
    onModeChange: setMode,
    onDensityChange: setDensity,
    onDoodlebookChange: setDoodlebook,
    onScanOs: actions.handleScanOs,
    onReindex: actions.handleReindex,
    onReap: actions.handleReap,
    onInlineAction: actions.handleInlineAction,
    onOrmSync: (ormMode, planId) => actions.handleOrmSync(ormMode, planId, setOrmSyncStatus),
    onNotify: actions.handleNotify,
    onRetrySnapshot: actions.retrySnapshot,
    onRetryRegistry: actions.retryRegistry,
    onRetryAi: actions.retryAi,
    onInspect: actions.handleInspect,
    onClaim: actions.handleClaim,
    onVerify: actions.handleVerify,
    onRecover: actions.handleRecover,
    focusMode,
    onToggleFocusMode: toggleFocusMode,
    errors,
    onDismissError: dismissError,
    toasts,
    onDismissToast: dismissToast,
    onRefreshSnapshot: loadSnapshot,
    onRefreshRegistry: loadRegistryAndAi,
  };
}
