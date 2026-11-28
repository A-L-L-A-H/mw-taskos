import { useCallback, useEffect, useMemo, useState } from "react";
import { AppearanceMenu } from "@moonwitness/ui/components/appearance-menu";
import { Button } from "@moonwitness/ui/components/button";
import { FilterFacetBar, type FilterFacet } from "@moonwitness/ui/components/filter-facet-bar";
import { MetricTile } from "@moonwitness/ui/components/metric-tile";
import { PageHeader } from "@moonwitness/ui/components/page-header";
import { Progress } from "@moonwitness/ui/components/progress";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@moonwitness/ui/components/tabs";
import lockupUrl from "@moonwitness/assets/brand/moonwitness-lockup-dark.svg";
import type {
  AiProviderStatus,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  WorkspaceRegistryEntry,
  WorkspaceRegistry,
  SwarmSnapshot,
  EpisodeMetadata,
  ProofRow,
  DagNodeSnapshot,
} from "../types";
import { ActionFeedback, ErrorState, FetchStatus, NextActionBar, useFocusMode, useGlobalState } from "./ActionFeedback";
import { CommandView } from "./CommandView";
import { TimelineView } from "./TimelineView";
import { IntelligenceView } from "./IntelligenceView";
import { ProofsAndConnectView } from "./ProofsAndConnectView";
import { SwarmView } from "./SwarmView";
import { RadarView } from "./RadarView";
import { WorkGraphView } from "./WorkGraphView";
import { OperationsView } from "./OperationsView";
import { ReconciliationView } from "./ReconciliationView";
import { ProofChainView } from "./ProofChainView";
import { WorkspaceAtlasView } from "./WorkspaceAtlasView";
import { MemoryExplorerView } from "./MemoryExplorerView";
import { GovernanceView } from "./GovernanceView";
import { FocusModeView } from "./FocusModeView";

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

interface ObservatoryShellProps {
  snapshot: ObservatorySnapshot | null;
  workspaces: readonly WorkspaceRegistryEntry[];
  aiStatus: AiProviderStatus | null;
  selectedWorkspace: string;
  selectedPlan: string;
  tab: TabId;
  busy: boolean;
  mode: ThemeMode;
  density: SkinDensity;
  sseState: "connecting" | "live" | "reconnecting" | "offline";
  lastSnapshotTime: string | null;
  onWorkspaceChange: (value: string) => void;
  onPlanChange: (value: string) => void;
  onTabChange: (value: TabId) => void;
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
  toasts: Array<{ id: string; message: string; variant: "default" | "info" | "success" | "warning" | "destructive"; duration?: number }>;
  onDismissToast: (id: string) => void;
  onRefreshSnapshot: () => void;
  onRefreshRegistry: () => void;
}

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

export function ObservatoryShell(props: ObservatoryShellProps) {
  const {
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
    onWorkspaceChange,
    onPlanChange,
    onTabChange,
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

  const dagNodes = useMemo(() => {
    if (!snapshot?.dag) return [] as readonly DagNodeSnapshot[];
    return snapshot.dag.flatMap((d) => d.nodes) as readonly DagNodeSnapshot[];
  }, [snapshot?.dag]);

  const cycles = useMemo(() => {
    if (!snapshot?.dag) return [] as readonly (readonly string[])[];
    return snapshot.dag.flatMap((d) => d.cycles) as readonly (readonly string[])[];
  }, [snapshot?.dag]);

  const criticalPathIds = useMemo(() => {
    if (!snapshot?.dag) return [] as readonly string[];
    return snapshot.dag.flatMap((d) => d.criticalPathIds) as readonly string[];
  }, [snapshot?.dag]);

  const allPlansAggregate = useMemo<ObservatoryPlanSnapshot | undefined>(() => {
    if (plans.length === 0) return undefined;
    if (plans.length === 1) return plans[0];
    const total = plans.reduce((acc, p) => acc + p.total, 0);
    const done = plans.reduce((acc, p) => acc + p.done, 0);
    const blocked = plans.reduce((acc, p) => acc + p.blocked, 0);
    const inProgress = plans.reduce((acc, p) => acc + p.inProgress, 0);
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
    const frontier = plans.flatMap((p) => p.frontier);
    const waves = plans.flatMap((p) =>
      p.waves.map((w) => ({
        id: `${p.planId}:${w.id}`,
        title: `[${p.planId}] ${w.title}`,
        done: w.done,
        total: w.total,
      }))
    );
    const tasks = plans.flatMap((p) =>
      p.tasks.map((t) => ({
        ...t,
        waveId: `${p.planId}:${t.waveId}`,
      }))
    );
    return {
      planId: ALL_VALUE,
      title: `ALL PLANS (${plans.length})`,
      total,
      done,
      blocked,
      inProgress,
      pct,
      frontier,
      waves,
      tasks,
    };
  }, [plans]);

  const activePlan =
    selectedPlan === ALL_VALUE
      ? allPlansAggregate
      : plans.find((p) => p.planId === selectedPlan) ?? allPlansAggregate;

  const onlineServices = snapshot?.services.filter((s) => s.online).length ?? 0;
  const activeSwarmMembers = snapshot?.swarm.members.filter((m) => m.state !== "killed").length ?? 0;
  const health = snapshot?.health;
  const nextAction = snapshot?.nextAction ?? null;

  const activeHeaderFacets = useMemo<FilterFacet[]>(() => {
    const list: FilterFacet[] = [];
    if (selectedWorkspace !== ALL_VALUE) {
      const found = workspaces.find((w) => w.path === selectedWorkspace);
      list.push({ id: "workspace", label: "Workspace", value: found?.name ?? selectedWorkspace });
    }
    if (selectedPlan !== ALL_VALUE) {
      list.push({ id: "plan", label: "Plan", value: selectedPlan });
    }
    return list;
  }, [selectedWorkspace, selectedPlan, workspaces]);

  return (
    <div className="obs-shell">
      {/* Toast notifications */}
      <div className="obs-toast-container" role="region" aria-live="polite" aria-label="Notifications">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`obs-toast obs-toast-${toast.variant}`}
            role="alert"
            aria-live="polite"
          >
            <span>{toast.message}</span>
            <button
              className="obs-toast-close"
              onClick={() => onDismissToast(toast.id)}
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* Global error state */}
      <ErrorState
        errors={errors}
        onDismiss={onDismissError}
        onRetrySnapshot={onRetrySnapshot}
        onRetryRegistry={onRetryRegistry}
        onRetryAi={onRetryAi}
      />

      {/* SSE fetch status */}
      <FetchStatus
        sseState={sseState}
        lastSnapshotTime={lastSnapshotTime}
        onRetry={onRetrySnapshot}
      />

      {/* Focus mode toggle */}
      <div className="obs-focus-toggle" style={{ marginBottom: "0.5rem" }}>
        <Button
          size="sm"
          variant={focusMode ? "default" : "outline"}
          onClick={onToggleFocusMode}
          aria-pressed={focusMode}
        >
          {focusMode ? "Focus Mode: ON" : "Focus Mode: OFF"}
        </Button>
      </div>

      <div className="obs-page-header-wrap">
        <PageHeader
          title="TASKOS"
          accentTitle="OBSERVATORY"
          accent="yellow"
          treatment="display"
          scale="hero"
          breadcrumbs={
            <div className="obs-brand-crumb">
              <img src={lockupUrl} alt="MoonWitness" className="obs-lockup" />
              <span className="obs-subtitle">
                {snapshot?.repoRoot ?? "discovering OS..."} ·{" "}
                {snapshot?.generatedAt ? snapshot.generatedAt.slice(11, 19) + "Z" : ""}
              </span>
            </div>
          }
          description={`Universal WorkGraph OS · ${plans.length} Plans · ${workspaces.length} Workspaces · ${activeSwarmMembers} Swarm Agents`}
          actions={
            <div className="obs-controls" role="group" aria-label="Observatory controls">
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginRight: "1rem", paddingRight: "1rem", borderRight: "2px dashed var(--mw-border-subtle)" }}>
                <StatusPill variant={sseState === "live" ? "live" : sseState === "reconnecting" ? "reconnecting" : "offline"} size="sm" pulse={sseState === "live" || sseState === "reconnecting"}>
                  {sseState === "live" ? "Connected" : sseState === "reconnecting" ? "Reconnecting" : "Offline"}
                </StatusPill>
                {aiStatus?.baseUrl?.includes("3425") && (
                  <StatusPill variant="magpie" size="sm" pulse aria-live="polite">
                    Local AI
                  </StatusPill>
                )}
              </div>
              <label htmlFor="workspace-select" className="obs-mono" style={{marginRight: "0.35rem"}}>
                WORKSPACE
              </label>
              <select
                id="workspace-select"
                aria-label="Workspace selector"
                className="obs-select"
                value={selectedWorkspace}
                onChange={(e) => void onWorkspaceChange(e.target.value)}
              >
                <option value={ALL_VALUE}>
                  ALL WORKSPACES ({workspaces.length || 1})
                </option>
                {workspaces.map((w) => (
                  <option key={w.path} value={w.path}>
                    {w.name} ({w.kind}{w.planIds.length ? ` · ${w.planIds.length} plans` : ""})
                  </option>
                ))}
              </select>
              <label htmlFor="plan-select" className="obs-mono" style={{marginLeft: "0.75rem", marginRight: "0.35rem"}}>
                PLAN
              </label>
              <select
                id="plan-select"
                aria-label="Plan selector"
                className="obs-select"
                value={selectedPlan}
                onChange={(e) => onPlanChange(e.target.value)}
              >
                <option value={ALL_VALUE}>
                  ALL PLANS ({allPlansAggregate ? `${allPlansAggregate.done}/${allPlansAggregate.total}` : "0/0"})
                </option>
                {plans.map((p) => (
                  <option key={p.planId} value={p.planId}>
                    {p.planId} ({p.done}/{p.total})
                  </option>
                ))}
              </select>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void onScanOs()}>
                Scan OS
              </Button>
              <Button size="sm" variant="default" disabled={busy} onClick={() => void onReindex()}>
                Reindex
              </Button>
              <AppearanceMenu
                mode={mode}
                onModeChange={onModeChange}
                density={density}
                onDensityChange={onDensityChange}
              />
            </div>
          }
        />
      </div>

      {activeHeaderFacets.length > 0 && (
        <div style={{ marginBottom: "0.9rem" }}>
          <FilterFacetBar
            facets={activeHeaderFacets}
            onFacetRemove={(id) => {
              if (id === "workspace") onWorkspaceChange(ALL_VALUE);
              if (id === "plan") onPlanChange(ALL_VALUE);
            }}
          />
        </div>
      )}

      {/* Next action bar with buttons */}
      <NextActionBar
        nextAction={nextAction}
        onInspect={onInspect}
        onClaim={onClaim}
        onVerify={onVerify}
        onRecover={onRecover}
      />

      <section className="obs-health-strip" aria-label="Workspace health">
        <span><strong>{health?.readyTasks ?? 0}</strong> ready</span>
        <span><strong>{health?.blockedTasks ?? 0}</strong> blocked</span>
        <span><strong>{health?.activeLeases ?? 0}</strong> leases</span>
        <span><strong>{health?.staleLeases ?? 0}</strong> stale</span>
        <span><strong>{health?.dirtyRepositories ?? 0}</strong> dirty repos</span>
        <span><strong>{health?.offlineServices ?? 0}</strong> offline services</span>
        <span><strong>{health?.proofCount ?? 0}</strong> proofs</span>
      </section>

      <section className="obs-metrics" aria-label="Key metrics">
        <MetricTile
          label={selectedPlan === ALL_VALUE ? "All Plans Completion" : "Plan Completion"}
          value={activePlan ? `${activePlan.done}/${activePlan.total}` : "0/0"}
          detail={activePlan ? `${activePlan.pct}% · blocked ${activePlan.blocked}` : "no plans"}
          accent="yellow"
          surface="default"
          frame="scuffed"
          size="default"
        />
        <MetricTile
          label="Active Leases & Swarm"
          value={snapshot?.leases.length ?? 0}
          detail={`Swarm: ${activeSwarmMembers} · Live CLIs: ${snapshot?.detectedAgents.length ?? 0}`}
          accent="cyan"
          surface="default"
          frame="scuffed"
          size="default"
        />
        <MetricTile
          label="Local Services"
          value={`${onlineServices}/${snapshot?.services.length ?? 0}`}
          detail="RockSoul · Echo · Lab · RID"
          accent="green"
          surface="default"
          frame="scuffed"
          size="default"
        />
        <MetricTile
          label="OS Registry & Proofs"
          value={workspaces.length}
          detail={`Repos: ${snapshot?.repos.length ?? 0} · Proofs: ${snapshot?.proofs.length ?? 0}`}
          accent="magenta"
          surface="default"
          frame="scuffed"
          size="default"
        />
      </section>

      {activePlan && (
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

      <Tabs value={tab} onValueChange={(val) => onTabChange(val as TabId)} className="obs-tabs-container">
        <TabsList className="obs-tabs" aria-label="Observatory sections">
          <TabsTrigger value="command">Command Center</TabsTrigger>
          <TabsTrigger value="timeline">Plan → Proof Timeline</TabsTrigger>
          <TabsTrigger value="swarm">Swarm Board ({activeSwarmMembers})</TabsTrigger>
          <TabsTrigger value="radar">Agent & Service Radar</TabsTrigger>
          <TabsTrigger value="intel">WorkGraph Intelligence</TabsTrigger>
          <TabsTrigger value="connect">Proofs & Agent Connect</TabsTrigger>
          <TabsTrigger value="reconciliation">Reconciliation</TabsTrigger>
          <TabsTrigger value="workgraph">WorkGraph Map</TabsTrigger>
          <TabsTrigger value="operations">Lease & Agent Ops</TabsTrigger>
          <TabsTrigger value="proof-chain">Proof Chain</TabsTrigger>
          <TabsTrigger value="workspace-atlas">Workspace Atlas</TabsTrigger>
          <TabsTrigger value="memory">Memory Explorer</TabsTrigger>
          <TabsTrigger value="governance">Governance Board</TabsTrigger>
          <TabsTrigger value="focus">Focus Mode</TabsTrigger>
        </TabsList>

        <TabsContent value="command">
          <CommandView
            plan={activePlan}
            leases={snapshot?.leases ?? []}
            heartbeats={snapshot?.heartbeats ?? []}
            detectedAgents={snapshot?.detectedAgents ?? []}
            onReap={onReap}
          />
        </TabsContent>

        <TabsContent value="timeline">
          <TimelineView
            events={snapshot?.timeline ?? []}
            artifacts={snapshot?.artifacts ?? []}
          />
        </TabsContent>

        <TabsContent value="swarm">
          <SwarmView
            swarm={snapshot?.swarm ?? { session: null, members: [], messages: [], threads: [], head: 0, stalledMembers: [] }}
            plan={activePlan}
            onRefresh={onRefreshSnapshot}
          />
        </TabsContent>

        <TabsContent value="radar">
          <RadarView
            services={snapshot?.services ?? []}
            repos={snapshot?.repos ?? []}
            ecosystem={snapshot?.agentEcosystem ?? []}
            serviceSamples={snapshot?.serviceSamples ?? []}
          />
        </TabsContent>

        <TabsContent value="intel">
          <IntelligenceView
            aiStatus={aiStatus}
            activePlanId={activePlan?.planId}
            onRefreshStatus={onRefreshSnapshot}
          />
        </TabsContent>

        <TabsContent value="connect">
          <ProofsAndConnectView
            proofs={snapshot?.proofs ?? []}
            episodes={snapshot?.episodes ?? []}
            repoRoot={snapshot?.repoRoot ?? ""}
            serverUrl={window.location.origin}
          />
        </TabsContent>

        <TabsContent value="reconciliation">
          <ReconciliationView planId={activePlan?.planId} />
        </TabsContent>

        <TabsContent value="workgraph">
          <WorkGraphView
            plan={activePlan}
            dag={dagNodes}
            cycles={cycles}
            criticalPathIds={criticalPathIds}
          />
        </TabsContent>

        <TabsContent value="operations">
          <OperationsView snapshot={snapshot} onReap={onReap} />
        </TabsContent>

        <TabsContent value="proof-chain">
          <ProofChainView
            proofs={snapshot?.proofs ?? []}
            plans={snapshot?.plans ?? []}
            selectedPlan={selectedPlan === ALL_VALUE ? undefined : selectedPlan}
          />
        </TabsContent>

        <TabsContent value="workspace-atlas">
          <WorkspaceAtlasView
            registry={{ schemaVersion: "1.0.0", updatedAt: new Date().toISOString(), entries: workspaces }}
            activeWorkspace={selectedWorkspace}
            onRefresh={onRefreshRegistry}
          />
        </TabsContent>

        <TabsContent value="memory">
          <MemoryExplorerView episodes={snapshot?.episodeMetadata ?? []} />
        </TabsContent>

        <TabsContent value="governance">
          <GovernanceView plan={activePlan} />
        </TabsContent>

        <TabsContent value="focus">
          <FocusModeView
            snapshot={snapshot}
            focusMode={focusMode}
            onToggleFocusMode={onToggleFocusMode}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}