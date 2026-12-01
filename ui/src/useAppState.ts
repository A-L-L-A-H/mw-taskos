import { useCallback, useState } from "react";
import type { ObservedAppState } from "./app-state-types";
import { useGlobalState, useFocusMode } from "./components/ActionFeedback";
import { useDecisionActions, useTaskActions, useWorkspaceActions } from "./app-actions";
import {
  tabForTarget,
  tabForVerify,
  retryAi,
  useRegistryLoader,
  useSnapshotLoader,
} from "./app-helpers";
import {
  readInitialDensity,
  readInitialMode,
  readInitialUrlState,
  useSseStream,
  useThemePersistence,
  useUrlStateSync,
} from "./app-state-hooks";

interface AppCore {
  setBusy: (busy: boolean) => void;
  setTab: (tab: ObservedAppState["tab"]) => void;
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
  const [tab, setTab] = useState<ObservedAppState["tab"]>(initialUrl.tab);
  const [inspectedTaskCode, setInspectedTaskCode] = useState<string | null>(initialUrl.task);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ObservedAppState["mode"]>(readInitialMode);
  const [density, setDensity] = useState<ObservedAppState["density"]>(readInitialDensity);
  const [sseState, setSseState] = useState<ObservedAppState["sseState"]>("connecting");
  const [lastSnapshotTime, setLastSnapshotTime] = useState<string | null>(null);
  const { toasts, showToast, dismissToast, errors, setError, dismissError } = useGlobalState();
  const { isFocusMode: focusMode, toggleFocusMode } = useFocusMode();
  const { snapshot, setSnapshot, loadSnapshot } = useSnapshotLoader(setError, setLastSnapshotTime);
  const { workspaces, setWorkspaces, aiStatus, setAiStatus, loadRegistryAndAi } = useRegistryLoader(setError);
  useThemePersistence(mode, density);
  useUrlStateSync(
    { tab, workspace: selectedWorkspace, plan: selectedPlan, task: inspectedTaskCode },
    { setTab, setSelectedWorkspace, setSelectedPlan, setInspectedTaskCode },
  );
  useSseStream(loadSnapshot, loadRegistryAndAi, setSnapshot, setLastSnapshotTime, setSseState);
  const actions = useAppActions({
    setBusy, setTab, showToast, loadSnapshot, workspaces,
    repoRoot: snapshot?.repoRoot,
    setSelectedWorkspace, setSelectedPlan, setWorkspaces,
    selectedPlan, planId: snapshot?.plans[0]?.planId,
    nextAction: snapshot?.nextAction,
    setAiStatus, setError, loadRegistryAndAi,
  });
  return {
    snapshot,
    workspaces,
    aiStatus,
    selectedWorkspace,
    selectedPlan,
    tab,
    inspectedTaskCode,
    busy,
    mode,
    density,
    sseState,
    lastSnapshotTime,
    onWorkspaceChange: actions.handleSwitchWorkspace,
    onPlanChange: setSelectedPlan,
    onTabChange: setTab,
    onInspectTaskCode: setInspectedTaskCode,
    onModeChange: setMode,
    onDensityChange: setDensity,
    onScanOs: actions.handleScanOs,
    onReindex: actions.handleReindex,
    onReap: actions.handleReap,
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
