import type {
  AiProviderStatus,
  ObservatorySnapshot,
  OrmSyncBadgeState,
  SchedulerStatus,
  WorkspaceRegistryEntry,
} from "./types";
import type { LegacyTabId, TabId } from "./app-helpers";
import type { InlineActionTarget, InlineFlowAction } from "./app-actions";
import type { ThemeMode, SkinDensity, SseState } from "./components/observatory-shell/constants";

type ToastVariant = "default" | "info" | "success" | "warning" | "destructive";

export interface ObservedAppState {
  snapshot: ObservatorySnapshot | null;
  workspaces: readonly WorkspaceRegistryEntry[];
  aiStatus: AiProviderStatus | null;
  schedulerStatus: SchedulerStatus | null;
  schedulerBusy: boolean;
  ormSyncStatus: OrmSyncBadgeState;
  selectedWorkspace: string;
  selectedPlan: string;
  selectedGithubAccount: string;
  tab: TabId;
  initialSubmode?: string;
  inspectedTaskCode: string | null;
  busy: boolean;
  mode: ThemeMode;
  density: SkinDensity;
  doodlebook: boolean;
  sseState: SseState;
  lastSnapshotTime: string | null;
  onWorkspaceChange: (value: string) => void;
  onPlanChange: (value: string) => void;
  onGithubAccountChange: (account: string) => void;
  onTriggerSchedulerSync: () => void;
  onTabChange: (value: TabId | LegacyTabId) => void;
  onInspectTaskCode: (taskCode: string | null) => void;
  onModeChange: (mode: ThemeMode) => void;
  onDensityChange: (density: SkinDensity) => void;
  onDoodlebookChange: (enabled: boolean) => void;
  onScanOs: () => void;
  onReindex: () => void;
  onReap: (taskUrn?: string) => void;
  onInlineAction: (action: InlineFlowAction, target: InlineActionTarget) => void;
  onOrmSync: (mode: "check" | "apply" | "pull", planId?: string) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  onNotify: (event?: string, source?: string) => void;
  onRetrySnapshot: () => void;
  onRetryRegistry: () => void;
  onRetryAi: () => void;
  onInspect: () => void;
  onClaim: () => void;
  onVerify: () => void;
  onRecover: () => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  errors: { snapshot?: Error; registry?: Error; ai?: Error };
  onDismissError: (key: "snapshot" | "registry" | "ai") => void;
  toasts: Array<{ id: string; message: string; variant: ToastVariant; duration?: number }>;
  onDismissToast: (id: string) => void;
  onRefreshSnapshot: () => void;
  onRefreshRegistry: () => void;
}
