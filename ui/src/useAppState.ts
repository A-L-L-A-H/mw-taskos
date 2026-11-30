import { useCallback, useState } from "react";
import type { ObservedAppState } from "./app-state-types";
import { useGlobalState, useFocusMode } from "./components/ActionFeedback";
import { useDecisionActions, useTaskActions, useWorkspaceActions } from "./app-actions";
import {
  ALL_VALUE,
  tabForTarget,
  tabForVerify,
  retryAi,
  useRegistryLoader,
  useSnapshotLoader,
} from "./app-helpers";
import {
  readInitialDensity,
  readInitialMode,
  useSseStream,
  useThemePersistence,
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
  setAiStatus: (value: ObservedAppState["aiStatus"]) => void;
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
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>(ALL_VALUE);
  const [selectedPlan, setSelectedPlan] = useState<string>(ALL_VALUE);
  const [tab, setTab] = useState<ObservedAppState["tab"]>("flow");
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
    busy,
    mode,
    density,
    sseState,
    lastSnapshotTime,
    onWorkspaceChange: actions.handleSwitchWorkspace,
    onPlanChange: setSelectedPlan,
    onTabChange: setTab,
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
