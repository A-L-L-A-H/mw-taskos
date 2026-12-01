import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { PageHeader } from "@moonwitness/ui/components/page-header";
import { Progress } from "@moonwitness/ui/components/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@moonwitness/ui/components/tabs";
import lockupUrl from "@moonwitness/assets/brand/moonwitness-lockup-dark.svg";
import type {
  AiProviderStatus,
  DagNodeSnapshot,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  WorkspaceRegistryEntry,
} from "../types";
import { ActionFeedback, ErrorState, FetchStatus, NextActionBar, useFocusMode, useGlobalState } from "./ActionFeedback";
import { CommandView } from "./views/CommandView";
import { FlowBoard } from "./views/FlowBoard";
import { LiveTicker } from "./views/LiveTicker";
import { SkeletonRows } from "./ChangePulse";
import { diffSnapshot, type SnapshotDiff } from "../lib/snapshotDiff";
import "../styles/motion.css";
import { TimelineView } from "./views/TimelineView";
import { IntelligenceView } from "./views/IntelligenceView";
import { ProofsAndConnectView } from "./views/ProofsAndConnectView";
import { SwarmView } from "./views/SwarmView";
import { RadarView } from "./views/RadarView";
import { WorkGraphView } from "./views/WorkGraphView";
import { OperationsView } from "./views/OperationsView";
import { ReconciliationView } from "./views/ReconciliationView";
import { ProofChainView } from "./views/ProofChainView";
import { WorkspaceAtlasView } from "./views/WorkspaceAtlasView";
import { MemoryExplorerView } from "./views/MemoryExplorerView";
import { GovernanceView } from "./views/GovernanceView";
import { FocusModeView } from "./views/FocusModeView";
import {
  aggregatePlans,
  buildHeaderFacets,
  flattenDag,
  selectedPlanOf,
} from "./observatory-shell/aggregate";
import {
  type TabId,
  type ThemeMode,
  type SkinDensity,
  type SseState,
  ALL_VALUE,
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
  selectedWorkspace: string;
  selectedPlan: string;
  tab: TabId;
  inspectedTaskCode?: string | null;
  busy: boolean;
  mode: ThemeMode;
  density: SkinDensity;
  sseState: SseState;
  lastSnapshotTime: string | null;
  onWorkspaceChange: (value: string) => void;
  onPlanChange: (value: string) => void;
  onTabChange: (value: TabId) => void;
  onInspectTaskCode?: (taskCode: string | null) => void;
  onModeChange: (mode: ThemeMode) => void;
  onDensityChange: (density: SkinDensity) => void;
  onScanOs: () => void;
  onReindex: () => void;
  onReap: (taskUrn?: string) => void;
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
    selectedWorkspace,
    selectedPlan,
    tab,
    inspectedTaskCode: propInspectedTaskCode,
    busy,
    mode,
    density,
    sseState,
    lastSnapshotTime,
    onWorkspaceChange,
    onPlanChange,
    onTabChange,
    onInspectTaskCode,
    onModeChange,
    onDensityChange,
    onScanOs,
    onReindex,
    onReap,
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

  const controls: Controls = {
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
  };

  const actions: Actions = {
    onWorkspaceChange,
    onPlanChange,
    onScanOs,
    onReindex,
    onModeChange,
    onDensityChange,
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
          <span className="obs-top-on-air">ON AIR</span>
          <span>TASKOS RIOT OS</span>
          <span style={{ color: "var(--riot-cyan)" }}>
            {plans.length} Plans · {workspaces.length} Workspaces · {activeSwarmMembers} Swarm
          </span>
        </div>
        <div className="obs-top-utility-actions">
          <Button
            size="sm"
            variant={focusMode ? "default" : "outline"}
            onClick={onToggleFocusMode}
            aria-pressed={focusMode}
          >
            {focusMode ? "Focus Mode: ON" : "Focus Mode: OFF"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPaletteOpen(true)}
            title="Open Command Palette (Ctrl+K / Cmd+K)"
          >
            ⌘K Palette
          </Button>
          <Button
            size="sm"
            variant={tab === "riot" ? "magenta" : "outline"}
            onClick={() => onTabChange(tab === "riot" ? "flow" : "riot")}
            title="Switch to Persona-5 Riot Observatory Stage"
          >
            {tab === "riot" ? "Riot Stage: ON" : "Riot Stage"}
          </Button>
        </div>
      </div>

      {showWelcome && (
        <section
          aria-label="First-Run Crayon Welcome"
          style={{
            margin: "0.75rem 0 1rem",
            padding: "1rem 1.25rem",
            borderRadius: "10px",
            border: "1px solid var(--riot-cyan, #22d3ee)",
            background: "rgba(15, 23, 42, 0.88)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <div style={{ maxWidth: "46rem" }}>
            <div style={{ fontWeight: 700, fontSize: "0.95rem", color: "#ffe600", marginBottom: "0.25rem" }}>
              Halo Wali Kelas! Selamat datang di Buku Gambar 24 Crayon
            </div>
            <div style={{ fontSize: "0.85rem", opacity: 0.9, lineHeight: 1.45 }}>
              Semua kotak crayon (24 coding agent &amp; IDE di PC kamu) sudah kita absen. Di sini setiap agen mewarnai
              di dalam garis (strict write-ownership) biar gak ada drama coret-coret file tetangga. Coba buka{" "}
              <strong>Riot Stage</strong> lalu pencet <strong>CLASH!!</strong> buat tes panggung!
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <Button
              size="sm"
              variant="magenta"
              onClick={() => {
                onTabChange("riot");
                dismissWelcome();
              }}
            >
              Buka Riot Stage
            </Button>
            <Button size="sm" variant="outline" onClick={dismissWelcome}>
              Siap, Bu Guru! (Tutup)
            </Button>
          </div>
        </section>
      )}

      {!focusMode && tab !== "riot" && (
        <>
          <div className="obs-page-header-wrap">
            <PageHeader
              title="TASKOS"
              accentTitle="OBSERVATORY"
              accent="yellow"
              treatment="display"
              breadcrumbs={
                <div className="obs-brand-crumb">
                  <img src={lockupUrl} alt="MoonWitness" className="obs-lockup" />
                  <span className="obs-subtitle">
                    {snapshot?.repoRoot ?? "discovering OS..."} ·{" "}
                    {snapshot?.generatedAt ? snapshot.generatedAt.slice(11, 19) + "Z" : ""}
                  </span>
                </div>
              }
              description={
                "Universal WorkGraph OS · " +
                `${plans.length} Plans · ${workspaces.length} Workspaces · ${activeSwarmMembers} Swarm Agents`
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

      {tab !== "riot" && (
        <NextActionBar
          nextAction={nextAction}
          onInspect={onInspect}
          onClaim={onClaim}
          onVerify={onVerify}
          onRecover={onRecover}
        />
      )}

      {!focusMode && tab !== "riot" && (
        <>
          <HealthAndMetrics
            snapshot={snapshot}
            workspaces={workspaces}
            activePlan={activePlan}
            selectedPlan={selectedPlan}
            activeSwarmMembers={activeSwarmMembers}
            onlineServices={onlineServices}
          />

          <LiveTicker events={snapshot?.timeline ?? []} onSelectTaskCode={setInspectedTaskCode} />
        </>
      )}

      {snapshot && plans.length === 0 && tab !== "riot" && (
        <section
          aria-label="Empty Plan State"
          style={{
            marginBottom: "1rem",
            padding: "1.1rem 1.25rem",
            borderRadius: "10px",
            border: "1px dashed rgba(255, 230, 0, 0.65)",
            background: "rgba(15, 23, 42, 0.72)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <div style={{ maxWidth: "44rem" }}>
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
          </div>
          <Button size="sm" variant="default" onClick={handleCopyInitCmd}>
            {copiedInitCmd ? "Tersalin! Paste di terminal" : "Copy Command Init"}
          </Button>
        </section>
      )}

      {activePlan && tab !== "riot" && (
        <div style={{ marginBottom: "1rem" }}>
          <Progress
            value={activePlan.done}
            max={Math.max(1, activePlan.total)}
            label={`${activePlan.title} — ${activePlan.done}/${activePlan.total} Tasks Sealed`}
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
            onClose={() => setInspectedTaskCode(null)}
            onJumpToWorkGraph={() => onTabChange("workgraph")}
          />
        </div>
      )}

      <main id="obs-main-content">
        <Tabs value={tab} onValueChange={(val) => onTabChange(val as TabId)} className="obs-tabs-container">
          <TabNav activeSwarmMembers={activeSwarmMembers} />
          <TabPanels
            views={{
              snapshot,
              workspaces,
              aiStatus,
              selectedWorkspace,
              selectedPlan,
              activePlan,
              dagNodes,
              cycles,
              criticalPathIds,
              changedTaskCodes: diff?.changedTaskCodes,
              focusMode,
              sseState,
              onReap,
              onRefreshSnapshot,
              onRefreshRegistry,
              onToggleFocusMode,
              onNavigateTab: onTabChange,
              onInspectTaskCode: setInspectedTaskCode,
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