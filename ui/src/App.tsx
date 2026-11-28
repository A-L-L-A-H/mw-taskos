import { useCallback, useEffect, useMemo, useState } from "react";
import { AppearanceMenu } from "@moonwitness/ui/components/appearance-menu";
import { Button } from "@moonwitness/ui/components/button";
import { FilterFacetBar, type FilterFacet } from "@moonwitness/ui/components/filter-facet-bar";
import { MetricTile } from "@moonwitness/ui/components/metric-tile";
import { PageHeader } from "@moonwitness/ui/components/page-header";
import { Progress } from "@moonwitness/ui/components/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@moonwitness/ui/components/tabs";
import lockupUrl from "@moonwitness/assets/brand/moonwitness-lockup-dark.svg";
import type { AiProviderStatus, ObservatoryPlanSnapshot, ObservatorySnapshot, WorkspaceRegistryEntry } from "./types";
import { CommandView } from "./components/CommandView";
import { SwarmView } from "./components/SwarmView";
import { RadarView } from "./components/RadarView";
import { ProofsAndConnectView } from "./components/ProofsAndConnectView";
import { IntelligenceView } from "./components/IntelligenceView";
import { ReconciliationView } from "./components/ReconciliationView";
import { TimelineView } from "./components/TimelineView";
import { StatusPill } from "@moonwitness/ui/components/status-pill";

type TabId = "command" | "timeline" | "swarm" | "radar" | "intel" | "connect" | "reconciliation";
type ThemeMode = "light" | "dark" | "high-contrast";
type SkinDensity = "comfortable" | "compact";

const ALL_VALUE = "__all__";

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

  const loadSnapshot = useCallback(async () => {
    const response = await fetch("/api/snapshot");
    if (response.ok) setSnapshot((await response.json()) as ObservatorySnapshot);
  }, []);

  const loadRegistryAndAi = useCallback(async () => {
    const [regRes, aiRes] = await Promise.all([fetch("/api/registry"), fetch("/api/ai/status")]);
    if (regRes.ok) {
      const regData = (await regRes.json()) as { registry: { entries: WorkspaceRegistryEntry[] } };
      setWorkspaces(regData.registry.entries);
    }
    if (aiRes.ok) setAiStatus((await aiRes.json()) as AiProviderStatus);
  }, []);

  useEffect(() => {
    applyThemeDom(mode, density);
  }, [mode, density]);

  useEffect(() => {
    void loadSnapshot();
    void loadRegistryAndAi();
    const es = new EventSource("/api/stream");
    es.addEventListener("snapshot", (ev) => {
      setSnapshot(JSON.parse((ev as MessageEvent<string>).data) as ObservatorySnapshot);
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

  const plans = snapshot?.plans ?? [];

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
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReindex = async () => {
    const targetPlanId =
      selectedPlan !== ALL_VALUE ? selectedPlan : plans[0]?.planId;
    if (!targetPlanId) return;
    setBusy(true);
    try {
      await fetch(`/api/plans/${encodeURIComponent(targetPlanId)}/reindex`, { method: "POST" });
      await loadSnapshot();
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
    } finally {
      setBusy(false);
    }
  };

  const onlineServices = snapshot?.services.filter((s) => s.online).length ?? 0;
  const activeSwarmMembers = snapshot?.swarm.members.filter((m) => m.state !== "killed").length ?? 0;
  const health = snapshot?.health;
  const nextAction = snapshot?.nextAction;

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
                <StatusPill variant={sseState === "live" ? "live" : sseState === "reconnecting" ? "reconnecting" : "offline"} size="sm" pulse>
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
                onChange={(e) => void handleSwitchWorkspace(e.target.value)}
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
                onChange={(e) => setSelectedPlan(e.target.value)}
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
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleScanOs()}>
                Scan OS
              </Button>
              <Button size="sm" variant="default" disabled={busy} onClick={() => void handleReindex()}>
                Reindex
              </Button>
              <AppearanceMenu
                mode={mode}
                onModeChange={setMode}
                density={density}
                onDensityChange={setDensity}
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
              if (id === "workspace") void handleSwitchWorkspace(ALL_VALUE);
              if (id === "plan") setSelectedPlan(ALL_VALUE);
            }}
          />
        </div>
      )}

      {nextAction && (
        <section className="obs-next-action" aria-label="Next executable action">
          <div>
            <span className="obs-eyebrow">NEXT ACTION</span>
            <strong>{nextAction.label}</strong>
            <span className="obs-card-meta">{nextAction.reason}</span>
          </div>
          <span className="obs-action-kind">{nextAction.kind}</span>
        </section>
      )}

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

      <Tabs value={tab} onValueChange={(val) => setTab(val as TabId)} className="obs-tabs-container">
        <TabsList className="obs-tabs" aria-label="Observatory sections">
          <TabsTrigger value="command">Command Center</TabsTrigger>
          <TabsTrigger value="timeline">Plan → Proof Timeline</TabsTrigger>
          <TabsTrigger value="swarm">Swarm Board ({activeSwarmMembers})</TabsTrigger>
          <TabsTrigger value="radar">Agent & Service Radar</TabsTrigger>
          <TabsTrigger value="intel">WorkGraph Intelligence</TabsTrigger>
          <TabsTrigger value="connect">Proofs & Agent Connect</TabsTrigger>
          <TabsTrigger value="reconciliation">Reconciliation</TabsTrigger>
        </TabsList>

        <TabsContent value="command">
          <CommandView
            plan={activePlan}
            leases={snapshot?.leases ?? []}
            heartbeats={snapshot?.heartbeats ?? []}
            detectedAgents={snapshot?.detectedAgents ?? []}
            onReap={(urn) => void handleReap(urn)}
          />
        </TabsContent>

        <TabsContent value="timeline">
          <TimelineView events={snapshot?.timeline ?? []} artifacts={snapshot?.artifacts ?? []} />
        </TabsContent>

        <TabsContent value="swarm">
          <SwarmView
            swarm={snapshot?.swarm ?? { session: null, members: [], messages: [], threads: [], head: 0, stalledMembers: [] }}
            plan={activePlan}
            onRefresh={() => void loadSnapshot()}
          />
        </TabsContent>

        <TabsContent value="radar">
          <RadarView
            services={snapshot?.services ?? []}
            repos={snapshot?.repos ?? []}
            ecosystem={snapshot?.agentEcosystem ?? []}
          />
        </TabsContent>

        <TabsContent value="intel">
          <IntelligenceView
            aiStatus={aiStatus}
            activePlanId={selectedPlan === ALL_VALUE ? plans[0]?.planId : activePlan?.planId}
            onRefreshStatus={() => void loadRegistryAndAi()}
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
          <ReconciliationView planId={selectedPlan === ALL_VALUE ? undefined : selectedPlan} />
        </TabsContent>
      </Tabs>
    </div>
  );
}