import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { PageHeader } from "@moonwitness/ui/components/page-header";
import { Progress } from "@moonwitness/ui/components/progress";
import { Tabs } from "@moonwitness/ui/components/tabs";
import crayonLockupDarkUrl from "@moonwitness/assets/illustrations/crayon-pack/brand/crayon-lockup-dark.webp";
import crayonLockupLightUrl from "@moonwitness/assets/illustrations/crayon-pack/brand/crayon-lockup-light.webp";
import emptySketchbookUrl from "@moonwitness/assets/illustrations/crayon-pack/states/state-empty-sketchbook.webp";
import doodlebookLogoUrl from "@moonwitness/assets/illustrations/doodlebook/doodlebook-logo-mark.svg";
import doodleStarUrl from "@moonwitness/assets/materials/doodle-star.svg";
import { CrayonMark } from "./CrayonIcons";
import { CrayonTour } from "./CrayonTour";
import { QuickPlanInitForm } from "./QuickPlanInitForm";
import type { InlineActionTarget, InlineFlowAction } from "../app-actions";
import type {
  AiProviderStatus,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  OrmSyncBadgeState,
  SchedulerStatus,
  WorkspaceRegistryEntry,
} from "../types";
import { ErrorState, FetchStatus, NextActionBar } from "./ActionFeedback";
import { SkeletonRows } from "./ChangePulse";
import { LiveTicker } from "./views/LiveTicker";
import { diffSnapshot, type SnapshotDiff } from "../lib/snapshotDiff";
import "../styles/motion.css";
import {
  aggregatePlans,
  buildHeaderFacets,
  flattenDag,
  selectedPlanOf,
} from "./observatory-shell/aggregate";
import {
  type LegacyTabId,
  type TabId,
  type ThemeMode,
  type SkinDensity,
  type SseState,
  ALL_VALUE,
  resolveTabAlias,
} from "./observatory-shell/constants";
import { CommandPalette } from "./CommandPalette";
import { TaskDrawer } from "./command-view/TaskDrawer";
import { ToastStack } from "./observatory-shell/ToastStack";
import { HeaderControls } from "./observatory-shell/HeaderControls";
import { HeaderFacets } from "./observatory-shell/HeaderFacets";
import { HealthAndMetrics } from "./observatory-shell/HealthAndMetrics";
import { TabNav } from "./observatory-shell/TabNav";
import { TabPanels } from "./observatory-shell/TabPanels";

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

function applyThemeDom(mode: ThemeMode, density: SkinDensity) {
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
}

interface Controls {
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly allPlansAggregate: ObservatoryPlanSnapshot | undefined;
  readonly selectedWorkspace: string;
  readonly selectedPlan: string;
  readonly busy: boolean;
  readonly sseState: SseState;
  readonly aiStatus: AiProviderStatus | null;
  readonly mode: ThemeMode;
  readonly density: SkinDensity;
}

interface Actions {
  readonly onWorkspaceChange: (value: string) => void;
  readonly onPlanChange: (value: string) => void;
  readonly onScanOs: () => void;
  readonly onReindex: () => void;
  readonly onModeChange: (mode: ThemeMode) => void;
  readonly onDensityChange: (density: SkinDensity) => void;
}

export function ObservatoryShell(props: {
  snapshot: ObservatorySnapshot | null;
  workspaces: readonly WorkspaceRegistryEntry[];
  aiStatus: AiProviderStatus | null;
  schedulerStatus?: SchedulerStatus | null;
  schedulerBusy?: boolean;
  ormSyncStatus?: OrmSyncBadgeState;
  selectedWorkspace: string;
  selectedPlan: string;
  selectedGithubAccount?: string;
  tab: TabId;
  initialSubmode?: string;
  inspectedTaskCode?: string | null;
  busy: boolean;
  mode: ThemeMode;
  density: SkinDensity;
  sseState: SseState;
  lastSnapshotTime: string | null;
  onWorkspaceChange: (value: string) => void;
  onPlanChange: (value: string) => void;
  onGithubAccountChange?: (account: string) => void;
  onTriggerSchedulerSync?: () => void;
  onTabChange: (value: TabId | LegacyTabId) => void;
  onInspectTaskCode?: (taskCode: string | null) => void;
  onModeChange: (mode: ThemeMode) => void;
  onDensityChange: (density: SkinDensity) => void;
  onScanOs: () => void;
  onReindex: () => void;
  onReap: (taskUrn?: string) => void;
  onInlineAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
  onOrmSync?: (
    mode: "check" | "apply" | "pull",
    planId?: string,
  ) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  onNotify?: (event?: string, source?: string) => void;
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
  doodlebook?: boolean;
  onDoodlebookChange?: (enabled: boolean) => void;
  toasts: Array<{
    id: string;
    message: string;
    variant: "default" | "info" | "success" | "warning" | "destructive";
    duration?: number;
  }>;
  onDismissToast: (id: string) => void;
  onRefreshSnapshot: () => void;
  onRefreshRegistry: () => void;
}) {
  const {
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
    inspectedTaskCode: propInspectedTaskCode,
    busy,
    mode,
    density,
    doodlebook,
    sseState,
    lastSnapshotTime,
    onWorkspaceChange,
    onPlanChange,
    onGithubAccountChange,
    onTriggerSchedulerSync,
    onTabChange,
    onInspectTaskCode,
    onModeChange,
    onDensityChange,
    onDoodlebookChange,
    onScanOs,
    onReindex,
    onReap,
    onInlineAction,
    onOrmSync,
    onRetrySnapshot,
    onRetryRegistry,
    onRetryAi,
    onInspect,
    onClaim,
    onVerify,
    onRecover,
    focusMode,
    onToggleFocusMode,
    errors,
    onDismissError,
    toasts,
    onDismissToast,
    onRefreshSnapshot,
    onRefreshRegistry,
  } = props;

  const plans = snapshot?.plans ?? [];
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showWelcome, setShowWelcome] = useState(() => {
    try {
      return typeof localStorage !== "undefined" && !localStorage.getItem("mw-obs-onboarded");
    } catch {
      return false;
    }
  });
  const [copiedInitCmd, setCopiedInitCmd] = useState(false);
  const [localInspectedTaskCode, setLocalInspectedTaskCode] = useState<string | null>(null);
  const inspectedTaskCode = propInspectedTaskCode !== undefined ? propInspectedTaskCode : localInspectedTaskCode;
  const setInspectedTaskCode = onInspectTaskCode ?? setLocalInspectedTaskCode;

  const initSampleCmd = 'plan-taskos init misi-pertama --title "Gambar Pertama"';

  const dismissWelcome = () => {
    try {
      localStorage.setItem("mw-obs-onboarded", "1");
    } catch {
      // Ignore storage restriction errors.
    }
    setShowWelcome(false);
  };

  const handleCopyInitCmd = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(initSampleCmd).catch(() => {});
    }
    setCopiedInitCmd(true);
    window.setTimeout(() => setCopiedInitCmd(false), 2000);
  };

  const inspectedTask = useMemo(() => {
    if (!inspectedTaskCode) return null;
    if (selectedPlan !== ALL_VALUE) {
      const scoped = plans.find((p) => p.planId === selectedPlan);
      const hit = scoped?.tasks.find((t) => t.code === inspectedTaskCode || t.urn === inspectedTaskCode);
      if (hit) return hit;
    }
    for (const plan of plans) {
      const hit = plan.tasks.find((t) => t.code === inspectedTaskCode || t.urn === inspectedTaskCode);
      if (hit) return hit;
    }
    return null;
  }, [plans, inspectedTaskCode, selectedPlan]);

  const { nodes: dagNodes, cycles, criticalPathIds } = useMemo(
    () => flattenDag(snapshot),
    [snapshot?.dag],
  );

  const allPlansAggregate = useMemo(
    () => aggregatePlans(plans),
    [plans],
  );

  const activePlan = useMemo(
    () => selectedPlanOf(plans, selectedPlan, allPlansAggregate),
    [plans, selectedPlan, allPlansAggregate],
  );

  const onlineServices = snapshot?.services.filter((s) => s.online).length ?? 0;
  const activeSwarmMembers = snapshot?.swarm.members.filter((m) => m.state !== "killed").length ?? 0;
  const health = snapshot?.health;
  const nextAction = snapshot?.nextAction ?? null;

  const previousSnapshotRef = useRef<ObservatorySnapshot | null>(null);
  const diff = useMemo<SnapshotDiff | null>(() => {
    if (!snapshot) return null;
    return diffSnapshot(previousSnapshotRef.current, snapshot);
  }, [snapshot]);

  useEffect(() => {
    if (snapshot) {
      previousSnapshotRef.current = snapshot;
    }
  }, [snapshot]);

  const activeHeaderFacets = useMemo(
    () => buildHeaderFacets(workspaces, selectedWorkspace, selectedPlan),
    [workspaces, selectedWorkspace, selectedPlan],
  );

  const controls = {
    workspaces,
    plans,
    allPlansAggregate,
    selectedWorkspace,
    selectedPlan,
    busy,
    sseState,
    aiStatus,
    mode,
    density,
    doodlebook,
  };

  const actions = {
    onWorkspaceChange,
    onPlanChange,
    onScanOs,
    onReindex,
    onModeChange,
    onDensityChange,
    onDoodlebookChange,
  };

  return (
    <div className="obs-shell" data-focus-mode={focusMode ? "on" : "off"}>
      <a href="#obs-main-content" className="obs-skip-link" style={{ position: "absolute", left: "-9999px" }}>
        Skip to main content
      </a>
      <ToastStack toasts={toasts} onDismiss={onDismissToast} />

      <ErrorState
        errors={errors}
        onDismiss={onDismissError}
        onRetrySnapshot={onRetrySnapshot}
        onRetryRegistry={onRetryRegistry}
        onRetryAi={onRetryAi}
      />

      <FetchStatus
        sseState={sseState}
        lastSnapshotTime={lastSnapshotTime}
        onRetry={onRetrySnapshot}
      />

      <div className="obs-focus-toggle obs-top-utility">
        <div className="obs-top-utility-brand">
          <CrayonMark size={18} />
          <span className="obs-top-on-air">ON AIR</span>
          <span>TASKOS // 24 CRAYON</span>
          <span style={{ color: "var(--riot-cyan)" }}>
            {plans.length} Buku · {workspaces.length} Kelas · {activeSwarmMembers} Swarm
          </span>
        </div>
        <div className="obs-top-utility-actions">
          <Button
            size="sm"
            variant={focusMode ? "default" : "outline"}
            onClick={onToggleFocusMode}
            aria-pressed={focusMode}
          >
            {focusMode ? "Mode Fokus: ON" : "Mode Fokus: OFF"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPaletteOpen(true)}
            title="Buka Command Palette (Ctrl+K / Cmd+K)"
          >
            ⌘K Palette
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onTabChange("riot")}
            title="Buka Riot Stage di Flow Studio"
          >
            Riot Stage
          </Button>
        </div>
      </div>

      {showWelcome && (
        <CrayonTour
          activeSwarmMembers={activeSwarmMembers}
          workspaceCount={workspaces.length}
          onOpenTab={onTabChange}
          onDismiss={dismissWelcome}
        />
      )}

      {!focusMode && (
        <>
          <div className="obs-page-header-wrap">
            <div className="obs-brand-strip">
              {doodlebook ? (
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }} title="DOODLEBOOK Skin Active">
                  <img
                    src={doodlebookLogoUrl}
                    alt="DOODLEBOOK"
                    style={{ height: "32px", width: "auto" }}
                  />
                  <span
                    style={{
                      fontFamily: "var(--mw-font-mono, monospace)",
                      fontWeight: 800,
                      fontSize: "0.85rem",
                      color: "var(--riot-yellow)",
                      letterSpacing: "0.06em",
                      textTransform: "uppercase",
                    }}
                  >
                    DOODLEBOOK · POWERED BY TASKOS
                  </span>
                  <img
                    src={doodleStarUrl}
                    alt="Star"
                    style={{ width: "16px", height: "16px", opacity: 0.9 }}
                  />
                </div>
              ) : (
                <img
                  src={mode === "light" ? crayonLockupLightUrl : crayonLockupDarkUrl}
                  alt="TaskOS Buku Gambar 24 Crayon"
                  className="obs-lockup-banner"
                />
              )}
              <span className="obs-subtitle">
                {snapshot?.repoRoot ?? "lagi ngabsen kelas..."} ·{" "}
                {snapshot?.generatedAt ? snapshot.generatedAt.slice(11, 19) + "Z" : ""}
              </span>
            </div>
            <PageHeader
              title={doodlebook ? "DOODLEBOOK" : "TASKOS"}
              accentTitle={doodlebook ? "FUNKY GRUNGE OBSERVATORY" : "BUKU GAMBAR 24 CRAYON"}
              accent="yellow"
              treatment="display"
              description={
                (doodlebook ? "Doodlebook Activity Hub · Powered by TaskOS · " : "Mewarnai di dalam garis · ") +
                `${plans.length} Buku · ${workspaces.length} Kelas · ${activeSwarmMembers} Crayon Aktif`
              }
              actions={<HeaderControls controls={controls} actions={actions} />}
            />
          </div>

          <HeaderFacets
            facets={activeHeaderFacets}
            onWorkspaceChange={onWorkspaceChange}
            onPlanChange={onPlanChange}
          />
        </>
      )}

      <NextActionBar
        nextAction={nextAction}
        onInspect={onInspect}
        onClaim={onClaim}
        onVerify={onVerify}
        onRecover={onRecover}
      />

      <HealthAndMetrics
        snapshot={snapshot}
        workspaces={workspaces}
        activePlan={activePlan}
        selectedPlan={selectedPlan}
        activeSwarmMembers={activeSwarmMembers}
        onlineServices={onlineServices}
        sseState={sseState}
        lastSnapshotTime={lastSnapshotTime}
        ormSyncStatus={ormSyncStatus}
        onNavigateTab={onTabChange}
      />

      {!focusMode && (
        <LiveTicker events={snapshot?.timeline ?? []} onSelectTaskCode={setInspectedTaskCode} />
      )}

      {snapshot && plans.length === 0 && (
        <section
          aria-label="Empty Plan State"
          style={{
            marginBottom: "1rem",
            padding: "1.1rem 1.25rem",
            borderRadius: "10px",
            border: "2px dashed var(--riot-yellow, rgba(255, 230, 0, 0.75))",
            background: "var(--riot-card, rgba(15, 23, 42, 0.8))",
            color: "var(--riot-fg, #f8fafc)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "1rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "1rem", flex: "1 1 28rem" }}>
            <img
              src={emptySketchbookUrl}
              alt="Buku Gambar Masih Putih Bersih"
              style={{
                width: "84px",
                height: "84px",
                borderRadius: "8px",
                objectFit: "cover",
                border: "2px solid var(--riot-border-strong, #475569)",
                flexShrink: 0,
              }}
            />
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.95rem", marginBottom: "0.25rem" }}>
                Halaman buku gambarmu masih putih bersih nih, Guru!
              </div>
              <div style={{ fontSize: "0.85rem", opacity: 0.88, marginBottom: "0.5rem" }}>
                Kotak crayon 24 warna sudah siap di meja, masa anak-anak kelas disuruh bengong doang? Yuk bikin halaman
                rencana pertama biar mereka mulai mewarnai di dalam garis:
              </div>
              <code
                style={{
                  display: "inline-block",
                  padding: "0.3rem 0.55rem",
                  borderRadius: "6px",
                  background: "rgba(0, 0, 0, 0.45)",
                  color: "var(--riot-cyan, #22d3ee)",
                  fontSize: "0.8rem",
                }}
              >
                {initSampleCmd}
              </code>
              <QuickPlanInitForm onCreated={onRefreshSnapshot} />
            </div>
          </div>
          <Button size="sm" variant="default" onClick={handleCopyInitCmd}>
            {copiedInitCmd ? "Tersalin! Paste di terminal" : "Copy Command Init"}
          </Button>
        </section>
      )}

      {activePlan && (
        <div style={{ marginBottom: "1rem" }}>
          <Progress
            value={activePlan.done}
            max={Math.max(1, activePlan.total)}
            label={`${activePlan.title} — ${activePlan.done}/${activePlan.total} Tugas Disegel Bintang 100`}
            showValue
            variant={activePlan.pct === 100 ? "success" : "cyan"}
            size="md"
          />
        </div>
      )}

      {inspectedTask && (
        <div style={{ marginBottom: "1rem" }}>
          <TaskDrawer
            task={inspectedTask}
            leases={snapshot?.leases ?? []}
            swarmMembers={snapshot?.swarm.members ?? []}
            busy={busy}
            onAction={onInlineAction}
            onClose={() => setInspectedTaskCode(null)}
            onJumpToWorkGraph={() => onTabChange("workgraph")}
          />
        </div>
      )}

      <main id="obs-main-content">
        {snapshot === null && (
          <div style={{ marginBottom: "1rem" }}>
            <SkeletonRows rows={4} label="Membuka buku gambar..." />
          </div>
        )}
        <Tabs value={tab} onValueChange={(val) => onTabChange(resolveTabAlias(val))} className="obs-tabs-container">
          <TabNav
            activeSwarmMembers={activeSwarmMembers}
            activeLeases={snapshot?.health.activeLeases ?? snapshot?.leases.length ?? 0}
            escalationCount={
              (snapshot?.escalations?.length ?? 0) + (snapshot?.swarm.stalledMembers.length ?? 0)
            }
          />
          <TabPanels
            views={{
              snapshot,
              workspaces,
              aiStatus,
              schedulerStatus,
              schedulerBusy,
              ormSyncStatus,
              selectedWorkspace,
              selectedPlan,
              selectedGithubAccount,
              activePlan,
              dagNodes,
              cycles,
              criticalPathIds,
              changedTaskCodes: diff?.changedTaskCodes,
              inspectedTaskCode,
              initialSubmode,
              busy,
              focusMode,
              sseState,
              onReap,
              onInlineAction,
              onOrmSync,
              onRefreshSnapshot,
              onRefreshRegistry,
              onToggleFocusMode,
              onNavigateTab: onTabChange,
              onInspectTaskCode: setInspectedTaskCode,
              onSelectPlan: onPlanChange,
              onSelectGithubAccount: onGithubAccountChange,
              onTriggerSchedulerSync,
              onProbeAi: onRetryAi,
            }}
          />
        </Tabs>
      </main>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        plans={plans}
        workspaces={workspaces}
        activeTab={tab}
        focusMode={focusMode}
        onSelectTab={onTabChange}
        onSelectWorkspace={onWorkspaceChange}
        onInspectTask={setInspectedTaskCode}
        onScanOs={onScanOs}
        onReindex={onReindex}
        onReap={() => onReap()}
        onToggleFocusMode={onToggleFocusMode}
      />
    </div>
  );
}