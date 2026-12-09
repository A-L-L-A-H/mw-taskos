import { useT } from "../../i18n";
import { lazy, Suspense, useEffect, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { TabsContent } from "@moonwitness/ui/components/tabs";
import type { InlineActionTarget, InlineFlowAction } from "../../app-actions";
import type {
  AiProviderStatus,
  DagNodeSnapshot,
  EscalationItem,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  OrmSyncBadgeState,
  SchedulerStatus,
  WorkspaceRegistryEntry,
} from "../../types";
import { SkeletonRows } from "../ChangePulse";
import { TaskDrawer } from "../command-view/TaskDrawer";
import { PolicyWatchdogPanel } from "../panels/PolicyWatchdogPanel";
import { FlowBoard } from "../views/FlowBoard";
import { ALL_VALUE, type SseState, type TabId } from "./constants";

const LiveFlowView = lazy(() =>
  import("../views/LiveFlowView").then((m) => ({ default: m.LiveFlowView })),
);
const RiotStageView = lazy(() =>
  import("../views/RiotStageView").then((m) => ({ default: m.RiotStageView })),
);
const CommandView = lazy(() =>
  import("../views/CommandView").then((m) => ({ default: m.CommandView })),
);
const TimelineView = lazy(() =>
  import("../views/TimelineView").then((m) => ({ default: m.TimelineView })),
);
const IntelligenceView = lazy(() =>
  import("../views/IntelligenceView").then((m) => ({ default: m.IntelligenceView })),
);
const ProofsAndConnectView = lazy(() =>
  import("../views/ProofsAndConnectView").then((m) => ({ default: m.ProofsAndConnectView })),
);
const SwarmView = lazy(() =>
  import("../views/SwarmView").then((m) => ({ default: m.SwarmView })),
);
const RadarView = lazy(() =>
  import("../views/RadarView").then((m) => ({ default: m.RadarView })),
);
const WorkGraphView = lazy(() =>
  import("../views/WorkGraphView").then((m) => ({ default: m.WorkGraphView })),
);
const OperationsView = lazy(() =>
  import("../views/OperationsView").then((m) => ({ default: m.OperationsView })),
);
const ReconciliationView = lazy(() =>
  import("../views/ReconciliationView").then((m) => ({ default: m.ReconciliationView })),
);
const ProofChainView = lazy(() =>
  import("../views/ProofChainView").then((m) => ({ default: m.ProofChainView })),
);
const WorkspaceAtlasView = lazy(() =>
  import("../views/WorkspaceAtlasView").then((m) => ({ default: m.WorkspaceAtlasView })),
);
const MemoryExplorerView = lazy(() =>
  import("../views/MemoryExplorerView").then((m) => ({ default: m.MemoryExplorerView })),
);
const GovernanceView = lazy(() =>
  import("../views/GovernanceView").then((m) => ({ default: m.GovernanceView })),
);
const SettingsView = lazy(() =>
  import("../views/SettingsView").then((m) => ({ default: m.SettingsView })),
);
const DocsTunnelView = lazy(() =>
  import("../views/DocsTunnelView").then((m) => ({ default: m.DocsTunnelView })),
);

export interface ViewProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly aiStatus: AiProviderStatus | null;
  readonly schedulerStatus?: SchedulerStatus | null;
  readonly schedulerBusy?: boolean;
  readonly ormSyncStatus?: OrmSyncBadgeState;
  readonly selectedWorkspace: string;
  readonly selectedPlan: string;
  readonly selectedGithubAccount?: string;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly dagNodes: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
  readonly changedTaskCodes: ReadonlySet<string> | undefined;
  readonly inspectedTaskCode?: string | null;
  readonly initialSubmode?: string;
  readonly busy?: boolean;
  readonly focusMode: boolean;
  readonly sseState: SseState;
  readonly onReap: (taskUrn?: string) => void;
  readonly onInlineAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
  readonly onOrmSync?: (
    mode: "check" | "apply" | "pull",
    planId?: string,
  ) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
  readonly onRefreshSnapshot: () => void;
  readonly onRefreshRegistry: () => void;
  readonly onToggleFocusMode: () => void;
  readonly onNavigateTab: (tab: TabId) => void;
  readonly onInspectTaskCode: (taskCode: string | null) => void;
  readonly onSelectPlan?: (planId: string) => void;
  readonly onSelectGithubAccount?: (account: string) => void;
  readonly onTriggerSchedulerSync?: () => void;
  readonly onProbeAi?: () => void;
}

const EMPTY_SWARM = {
  session: null,
  members: [],
  messages: [],
  threads: [],
  head: 0,
  stalledMembers: [],
};

type FlowSubmode = "live" | "riot" | "workgraph";
type WorkboardSubmode = "kanban" | "table";
type SwarmSubmode = "all" | "radar" | "escalations" | "intel";
type OperationsSubmode = "all" | "leases" | "governance";
type ReconciliationSubmode = "reconciliation" | "proofs" | "timeline" | "connect";
type MemorySubmode = "all" | "atlas" | "memory" | "settings";

function deriveEscalations(snapshot: ObservatorySnapshot | null): readonly EscalationItem[] {
  if (!snapshot) return [];
  if (snapshot.escalations && snapshot.escalations.length > 0) return snapshot.escalations;
  const items: EscalationItem[] = [];
  for (const name of snapshot.swarm.stalledMembers) {
    const member = snapshot.swarm.members.find((m) => m.name === name);
    items.push({
      id: `stall:${name}`,
      kind: "member_stalled",
      target: name,
      taskCode: member?.task_code || undefined,
      taskUrn: member?.task_urn || undefined,
      severity: "warn",
      summary: `Swarm member @${name} is stalled`,
      at: member?.last_active_at ?? snapshot.generatedAt,
    });
  }
  for (const m of snapshot.swarm.members) {
    if (m.state !== "killed" && (m.model_tier === "human" || m.state === "errored")) {
      items.push({
        id: `member:${m.name}`,
        kind: "member_blocked",
        target: m.name,
        taskCode: m.task_code || undefined,
        taskUrn: m.task_urn || undefined,
        severity: "critical",
        summary: `@${m.name} (${m.state}, tier=${m.model_tier})`,
        at: m.last_active_at,
      });
    }
  }
  return items;
}

function FlowStudioPanel({
  snapshot,
  activePlan,
  aiStatus,
  sseState,
  dagNodes,
  cycles,
  criticalPathIds,
  changedTaskCodes,
  inspectedTaskCode,
  initialSubmode,
  onNavigateTab,
  onInspectTaskCode,
  onInlineAction,
}: Pick<
  ViewProps,
  | "snapshot"
  | "activePlan"
  | "aiStatus"
  | "sseState"
  | "dagNodes"
  | "cycles"
  | "criticalPathIds"
  | "changedTaskCodes"
  | "inspectedTaskCode"
  | "initialSubmode"
  | "onNavigateTab"
  | "onInspectTaskCode"
  | "onInlineAction"
>) {
  const t = useT();
  const [submode, setSubmode] = useState<FlowSubmode>(() =>
    initialSubmode === "riot" || initialSubmode === "workgraph" ? initialSubmode : "live",
  );

  useEffect(() => {
    if (initialSubmode === "riot" || initialSubmode === "workgraph") {
      setSubmode(initialSubmode);
    }
  }, [initialSubmode]);

  return (
    <TabsContent value="flow">
      <div className="obs-submode-bar" role="group" aria-label={t("legacy.flowStudioModes")}>
        <Button size="xs" variant={submode === "live" ? "default" : "outline"} onClick={() => setSubmode("live")}>{t("legacy.liveFlowCanvas")}</Button>
        <Button size="xs" variant={submode === "riot" ? "default" : "outline"} onClick={() => setSubmode("riot")}>{t("legacy.riotStage")}</Button>
        <Button size="xs" variant={submode === "workgraph" ? "default" : "outline"} onClick={() => setSubmode("workgraph")}>{t("legacy.workgraphMap")}</Button>
      </div>

      {submode === "live" && (
        <LiveFlowView
          snapshot={snapshot}
          activePlan={activePlan}
          selectedTaskCode={inspectedTaskCode}
          changedTaskCodes={changedTaskCodes}
          onSelectTask={(code) => onInspectTaskCode(code)}
          onAction={onInlineAction}
          onSwitchToWorkboard={() => onNavigateTab("command")}
        />
      )}

      {submode === "riot" && (
        <RiotStageView
          snapshot={snapshot}
          activePlan={activePlan}
          aiStatus={aiStatus}
          sseState={sseState}
          changedTaskCodes={changedTaskCodes}
          lastSnapshotTime={null}
          onNavigateTab={onNavigateTab}
          onInspectTaskCode={(code) => onInspectTaskCode(code)}
        />
      )}

      {submode === "workgraph" && (
        <WorkGraphView
          plan={activePlan}
          dag={dagNodes}
          cycles={cycles}
          criticalPathIds={criticalPathIds}
        />
      )}
    </TabsContent>
  );
}

function WorkboardPanel({
  snapshot,
  workspaces,
  activePlan,
  selectedPlan,
  selectedGithubAccount,
  schedulerStatus,
  schedulerBusy,
  changedTaskCodes,
  busy,
  onSelectPlan,
  onSelectGithubAccount,
  onTriggerSchedulerSync,
  onNavigateTab,
  onReap,
  onInlineAction,
}: Pick<
  ViewProps,
  | "snapshot"
  | "workspaces"
  | "activePlan"
  | "selectedPlan"
  | "selectedGithubAccount"
  | "schedulerStatus"
  | "schedulerBusy"
  | "changedTaskCodes"
  | "busy"
  | "onSelectPlan"
  | "onSelectGithubAccount"
  | "onTriggerSchedulerSync"
  | "onNavigateTab"
  | "onReap"
  | "onInlineAction"
>) {
  const t = useT();
  const [submode, setSubmode] = useState<WorkboardSubmode>("kanban");
  const [selectedTask, setSelectedTask] = useState<ObservatoryTaskRow | null>(null);

  return (
    <TabsContent value="command">
      <div className="obs-submode-bar" role="group" aria-label={t("legacy.workboardViews")}>
        <Button size="xs" variant={submode === "kanban" ? "default" : "outline"} onClick={() => setSubmode("kanban")}>
          Kanban / Queue
        </Button>
        <Button size="xs" variant={submode === "table" ? "default" : "outline"} onClick={() => setSubmode("table")}>
          Virtualized Table &amp; Leases
        </Button>
      </div>

      {submode === "kanban" ? (
        <>
          <FlowBoard
            plan={activePlan}
            plans={snapshot?.plans ?? []}
            selectedPlan={selectedPlan}
            onSelectPlan={onSelectPlan}
            availableGithubAccounts={snapshot?.availableGithubAccounts ?? []}
            selectedGithubAccount={selectedGithubAccount}
            onSelectGithubAccount={onSelectGithubAccount}
            conflictCount={snapshot?.stats?.conflictCount ?? snapshot?.conflicts?.length ?? 0}
            workspaceCount={workspaces.length}
            schedulerStatus={schedulerStatus}
            schedulerBusy={schedulerBusy}
            onTriggerSchedulerSync={onTriggerSchedulerSync}
            mode={snapshot?.mode}
            changedTaskCodes={changedTaskCodes}
            onSelectTask={(task) => setSelectedTask((prev) => (prev?.urn === task.urn ? null : task))}
          />
          {selectedTask && (
            <div style={{ marginTop: "0.75rem" }}>
              <TaskDrawer
                task={selectedTask}
                leases={snapshot?.leases ?? []}
                swarmMembers={snapshot?.swarm.members ?? []}
                busy={busy}
                onAction={onInlineAction}
                onClose={() => setSelectedTask(null)}
                onJumpToWorkGraph={() => onNavigateTab("flow")}
              />
            </div>
          )}
        </>
      ) : (
        <CommandView
          plan={activePlan}
          leases={snapshot?.leases ?? []}
          heartbeats={snapshot?.heartbeats ?? []}
          detectedAgents={snapshot?.detectedAgents ?? []}
          swarmMembers={snapshot?.swarm.members ?? []}
          busy={busy}
          changedTaskCodes={changedTaskCodes}
          onReap={onReap}
          onAction={onInlineAction}
        />
      )}
    </TabsContent>
  );
}

function EscalationsPanel({
  escalations,
  busy,
  onInlineAction,
}: {
  readonly escalations: readonly EscalationItem[];
  readonly busy?: boolean;
  readonly onInlineAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
}) {
  const t = useT();
  return (
    <Panel
      title={`Escalations & Stalls (${escalations.length})`}
      description={t("legacy.liveStalledMembersHumanTierEscalations")}
      surface="default"
      frame="scuffed"
    >
      {escalations.length === 0 ? (
        <EmptyState
          title={t("legacy.noActiveEscalations")}
          description={t("legacy.allSwarmMembersAndTasksAre")}
          headingLevel={3}
        />
      ) : (
        <div className="obs-list">
          {escalations.map((esc) => (
            <div key={esc.id} className="obs-row" style={{ gap: "0.75rem" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                  <Badge variant={esc.severity === "critical" ? "destructive" : "warning"} size="sm">
                    {esc.severity.toUpperCase()}
                  </Badge>
                  <strong className="obs-mono">{esc.target}</strong>
                  {esc.taskCode && <Badge variant="cyan" size="sm">{esc.taskCode}</Badge>}
                </div>
                <div className="obs-card-meta" style={{ marginTop: "0.2rem" }}>
                  {esc.summary}
                </div>
              </div>
              {onInlineAction && (
                <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", flexShrink: 0 }}>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      onInlineAction("escalate", {
                        memberName: esc.target,
                        taskCode: esc.taskCode,
                        taskUrn: esc.taskUrn,
                      })
                    }
                  >
                    Escalate
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      onInlineAction("restart", {
                        memberName: esc.target,
                        taskCode: esc.taskCode,
                        taskUrn: esc.taskUrn,
                      })
                    }
                  >
                    Restart
                  </Button>
                  <Button
                    size="xs"
                    variant="destructive"
                    disabled={busy}
                    onClick={() =>
                      onInlineAction("kill", {
                        memberName: esc.target,
                        taskCode: esc.taskCode,
                        taskUrn: esc.taskUrn,
                      })
                    }
                  >
                    Kill
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function FleetSwarmPanel({
  snapshot,
  activePlan,
  aiStatus,
  busy,
  initialSubmode,
  onRefreshSnapshot,
  onProbeAi,
  onInlineAction,
}: Pick<
  ViewProps,
  | "snapshot"
  | "activePlan"
  | "aiStatus"
  | "busy"
  | "initialSubmode"
  | "onRefreshSnapshot"
  | "onProbeAi"
  | "onInlineAction"
>) {
  const t = useT();
  const [submode, setSubmode] = useState<SwarmSubmode>(() =>
    initialSubmode === "radar" || initialSubmode === "intel" || initialSubmode === "escalations"
      ? initialSubmode
      : "all",
  );
  useEffect(() => {
    if (initialSubmode === "radar" || initialSubmode === "intel" || initialSubmode === "escalations") {
      setSubmode(initialSubmode);
    }
  }, [initialSubmode]);

  const escalations = deriveEscalations(snapshot);
  const safePlanId = activePlan?.planId === ALL_VALUE ? undefined : activePlan?.planId;

  return (
    <TabsContent value="swarm">
      <div className="obs-submode-bar" role="group" aria-label="Fleet & Swarm sections">
        <Button size="xs" variant={submode === "all" ? "default" : "outline"} onClick={() => setSubmode("all")}>
          All Fleet &amp; Swarm
        </Button>
        <Button size="xs" variant={submode === "radar" ? "default" : "outline"} onClick={() => setSubmode("radar")}>{t("legacy.agentTelemetry")}</Button>
        <Button size="xs" variant={submode === "escalations" ? "default" : "outline"} onClick={() => setSubmode("escalations")}>
          Escalations ({escalations.length})
        </Button>
        <Button size="xs" variant={submode === "intel" ? "default" : "outline"} onClick={() => setSubmode("intel")}>{t("legacy.aiAdvisor")}</Button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {(submode === "all" || submode === "escalations") && (
          <EscalationsPanel escalations={escalations} busy={busy} onInlineAction={onInlineAction} />
        )}
        {submode === "all" && (
          <SwarmView
            swarm={snapshot?.swarm ?? EMPTY_SWARM}
            plan={activePlan}
            onRefresh={onRefreshSnapshot}
          />
        )}
        {(submode === "all" || submode === "radar") && (
          <RadarView
            services={snapshot?.services ?? []}
            repos={snapshot?.repos ?? []}
            ecosystem={snapshot?.agentEcosystem ?? []}
            agentSessions={snapshot?.agentSessions ?? []}
            swarmMembers={snapshot?.swarm.members ?? []}
            serviceSamples={snapshot?.serviceSamples ?? []}
            busy={busy}
            onRefresh={onRefreshSnapshot}
            onAction={onInlineAction}
          />
        )}
        {(submode === "all" || submode === "intel") && (
          <IntelligenceView
            aiStatus={aiStatus}
            activePlanId={safePlanId}
            onProbeAi={onProbeAi ?? onRefreshSnapshot}
          />
        )}
      </div>
    </TabsContent>
  );
}

function OperationsWatchdogPanel({
  snapshot,
  activePlan,
  initialSubmode,
  onReap,
  onInlineAction,
}: Pick<ViewProps, "snapshot" | "activePlan" | "initialSubmode" | "onReap" | "onInlineAction">) {
  const t = useT();
  const [submode, setSubmode] = useState<OperationsSubmode>(() =>
    initialSubmode === "governance" ? "governance" : "all",
  );
  useEffect(() => {
    if (initialSubmode === "governance") setSubmode("governance");
  }, [initialSubmode]);

  return (
    <TabsContent value="operations">
      <div className="obs-submode-bar" role="group" aria-label="Leases & Watchdog views">
        <Button size="xs" variant={submode === "all" ? "default" : "outline"} onClick={() => setSubmode("all")}>
          All Leases &amp; Policy
        </Button>
        <Button size="xs" variant={submode === "leases" ? "default" : "outline"} onClick={() => setSubmode("leases")}>
          Leases &amp; Reap/Handoff
        </Button>
        <Button size="xs" variant={submode === "governance" ? "default" : "outline"} onClick={() => setSubmode("governance")}>
          Policy &amp; Governance
        </Button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {(submode === "all" || submode === "leases") && (
          <>
            <PolicyWatchdogPanel />
            <OperationsView snapshot={snapshot} onReap={onReap} onAction={onInlineAction} />
          </>
        )}
        {(submode === "all" || submode === "governance") && (
          <GovernanceView plan={activePlan} />
        )}
      </div>
    </TabsContent>
  );
}

function ReconciliationAndProofsPanel({
  snapshot,
  activePlan,
  selectedPlan,
  ormSyncStatus,
  initialSubmode,
  onOrmSync,
}: Pick<
  ViewProps,
  "snapshot" | "activePlan" | "selectedPlan" | "ormSyncStatus" | "initialSubmode" | "onOrmSync"
>) {
  const t = useT();
  const [submode, setSubmode] = useState<ReconciliationSubmode>(() =>
    initialSubmode === "proofs" || initialSubmode === "timeline" || initialSubmode === "connect"
      ? initialSubmode
      : "reconciliation",
  );
  useEffect(() => {
    if (initialSubmode === "proofs" || initialSubmode === "timeline" || initialSubmode === "connect") {
      setSubmode(initialSubmode);
    }
  }, [initialSubmode]);

  const safePlanId = activePlan?.planId === ALL_VALUE ? undefined : activePlan?.planId;
  return (
    <TabsContent value="reconciliation">
      <div className="obs-submode-bar" role="group" aria-label="Proofs & Sync sections">
        <Button
          size="xs"
          variant={submode === "reconciliation" ? "default" : "outline"}
          onClick={() => setSubmode("reconciliation")}
        >
          ORM Sync &amp; Reconciliation
        </Button>
        <Button
          size="xs"
          variant={submode === "proofs" ? "default" : "outline"}
          onClick={() => setSubmode("proofs")}
        >
          Proof Chain ({snapshot?.proofs.length ?? 0})
        </Button>
        <Button
          size="xs"
          variant={submode === "timeline" ? "default" : "outline"}
          onClick={() => setSubmode("timeline")}
        >
          Timeline ({snapshot?.timeline.length ?? 0})
        </Button>
        <Button
          size="xs"
          variant={submode === "connect" ? "default" : "outline"}
          onClick={() => setSubmode("connect")}
        >
          Connect &amp; MCP
        </Button>
      </div>

      {submode === "reconciliation" && (
        <ReconciliationView
          planId={safePlanId}
          ormSyncStatus={ormSyncStatus}
          onOrmSync={onOrmSync}
        />
      )}
      {submode === "proofs" && (
        <ProofChainView
          proofs={snapshot?.proofs ?? []}
          plans={snapshot?.plans ?? []}
          selectedPlan={selectedPlan === ALL_VALUE ? undefined : selectedPlan}
        />
      )}
      {submode === "timeline" && (
        <TimelineView
          events={snapshot?.timeline ?? []}
          artifacts={snapshot?.artifacts ?? []}
        />
      )}
      {submode === "connect" && (
        <ProofsAndConnectView
          proofs={snapshot?.proofs ?? []}
          episodes={snapshot?.episodes ?? []}
          repoRoot={snapshot?.repoRoot ?? ""}
          serverUrl={typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4550"}
        />
      )}
    </TabsContent>
  );
}

function WorkspacesAndBrainPanel({
  snapshot,
  workspaces,
  selectedWorkspace,
  initialSubmode,
  onRefreshRegistry,
}: Pick<
  ViewProps,
  "snapshot" | "workspaces" | "selectedWorkspace" | "initialSubmode" | "onRefreshRegistry"
>) {
  const t = useT();
  const [submode, setSubmode] = useState<MemorySubmode>(() =>
    initialSubmode === "atlas" || initialSubmode === "memory" || initialSubmode === "settings"
      ? initialSubmode
      : "all",
  );
  useEffect(() => {
    if (initialSubmode === "atlas" || initialSubmode === "memory" || initialSubmode === "settings") {
      setSubmode(initialSubmode);
    }
  }, [initialSubmode]);

  return (
    <TabsContent value="memory">
      <div className="obs-submode-bar" role="group" aria-label="Workspaces & Brain sections">
        <Button size="xs" variant={submode === "all" ? "default" : "outline"} onClick={() => setSubmode("all")}>
          All Workspaces &amp; Brain
        </Button>
        <Button size="xs" variant={submode === "atlas" ? "default" : "outline"} onClick={() => setSubmode("atlas")}>
          Workspace Atlas ({workspaces.length})
        </Button>
        <Button size="xs" variant={submode === "memory" ? "default" : "outline"} onClick={() => setSubmode("memory")}>
          Brain Memory ({snapshot?.episodeMetadata.length ?? 0})
        </Button>
        <Button size="xs" variant={submode === "settings" ? "default" : "outline"} onClick={() => setSubmode("settings")}>
          Settings
        </Button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        {(submode === "all" || submode === "atlas") && (
          <WorkspaceAtlasView
            registry={{
              schemaVersion: "1.0.0",
              updatedAt: new Date().toISOString(),
              entries: workspaces,
            }}
            activeWorkspace={selectedWorkspace}
            onRefresh={onRefreshRegistry}
          />
        )}
        {(submode === "all" || submode === "memory") && (
          <MemoryExplorerView episodes={snapshot?.episodeMetadata ?? []} />
        )}
        {(submode === "all" || submode === "settings") && <SettingsView />}
      </div>
    </TabsContent>
  );
}

export function TabPanels({ views }: { views: ViewProps }) {
  const t = useT();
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
    activePlan,
    dagNodes,
    cycles,
    criticalPathIds,
    changedTaskCodes,
    inspectedTaskCode,
    initialSubmode,
    busy,
    sseState,
    onReap,
    onInlineAction,
    onOrmSync,
    onRefreshSnapshot,
    onRefreshRegistry,
    onNavigateTab,
    onInspectTaskCode,
    onSelectPlan,
    onSelectGithubAccount,
    onTriggerSchedulerSync,
    onProbeAi,
  } = views;

  return (
    <Suspense fallback={<SkeletonRows rows={4} label={t("legacy.loadingObservatoryWorkspace")} />}>
      <FlowStudioPanel
        snapshot={snapshot}
        activePlan={activePlan}
        aiStatus={aiStatus}
        sseState={sseState}
        dagNodes={dagNodes}
        cycles={cycles}
        criticalPathIds={criticalPathIds}
        changedTaskCodes={changedTaskCodes}
        inspectedTaskCode={inspectedTaskCode}
        initialSubmode={initialSubmode}
        onNavigateTab={onNavigateTab}
        onInspectTaskCode={onInspectTaskCode}
        onInlineAction={onInlineAction}
      />

      <WorkboardPanel
        snapshot={snapshot}
        workspaces={workspaces}
        activePlan={activePlan}
        selectedPlan={selectedPlan}
        selectedGithubAccount={selectedGithubAccount}
        schedulerStatus={schedulerStatus}
        schedulerBusy={schedulerBusy}
        changedTaskCodes={changedTaskCodes}
        busy={busy}
        onSelectPlan={onSelectPlan}
        onSelectGithubAccount={onSelectGithubAccount}
        onTriggerSchedulerSync={onTriggerSchedulerSync}
        onNavigateTab={onNavigateTab}
        onReap={onReap}
        onInlineAction={onInlineAction}
      />

      <FleetSwarmPanel
        snapshot={snapshot}
        activePlan={activePlan}
        aiStatus={aiStatus}
        busy={busy}
        initialSubmode={initialSubmode}
        onRefreshSnapshot={onRefreshSnapshot}
        onProbeAi={onProbeAi}
        onInlineAction={onInlineAction}
      />

      <OperationsWatchdogPanel
        snapshot={snapshot}
        activePlan={activePlan}
        initialSubmode={initialSubmode}
        onReap={onReap}
        onInlineAction={onInlineAction}
      />

      <ReconciliationAndProofsPanel
        snapshot={snapshot}
        activePlan={activePlan}
        selectedPlan={selectedPlan}
        ormSyncStatus={ormSyncStatus}
        initialSubmode={initialSubmode}
        onOrmSync={onOrmSync}
      />

      <WorkspacesAndBrainPanel
        snapshot={snapshot}
        workspaces={workspaces}
        selectedWorkspace={selectedWorkspace}
        initialSubmode={initialSubmode}
        onRefreshRegistry={onRefreshRegistry}
      />

      <TabsContent value="docs">
        <DocsTunnelView />
      </TabsContent>
    </Suspense>
  );
}

