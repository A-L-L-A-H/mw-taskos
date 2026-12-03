import { lazy, Suspense, useState } from "react";
import { TabsContent } from "@moonwitness/ui/components/tabs";
import type {
  AiProviderStatus,
  DagNodeSnapshot,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  SchedulerStatus,
  WorkspaceRegistryEntry,
} from "../../types";
import { SkeletonRows } from "../ChangePulse";
import { TaskDrawer } from "../command-view/TaskDrawer";
import { FlowBoard } from "../views/FlowBoard";
import { ALL_VALUE, type SseState, type TabId } from "./constants";

const RiotStageView = lazy(() => import("../views/RiotStageView").then((m) => ({ default: m.RiotStageView })));
const CommandView = lazy(() => import("../views/CommandView").then((m) => ({ default: m.CommandView })));
const TimelineView = lazy(() => import("../views/TimelineView").then((m) => ({ default: m.TimelineView })));
const IntelligenceView = lazy(() => import("../views/IntelligenceView").then((m) => ({ default: m.IntelligenceView })));
const ProofsAndConnectView = lazy(() =>
  import("../views/ProofsAndConnectView").then((m) => ({ default: m.ProofsAndConnectView })),
);
const SwarmView = lazy(() => import("../views/SwarmView").then((m) => ({ default: m.SwarmView })));
const RadarView = lazy(() => import("../views/RadarView").then((m) => ({ default: m.RadarView })));
const WorkGraphView = lazy(() => import("../views/WorkGraphView").then((m) => ({ default: m.WorkGraphView })));
const OperationsView = lazy(() => import("../views/OperationsView").then((m) => ({ default: m.OperationsView })));
const ReconciliationView = lazy(() =>
  import("../views/ReconciliationView").then((m) => ({ default: m.ReconciliationView })),
);
const ProofChainView = lazy(() => import("../views/ProofChainView").then((m) => ({ default: m.ProofChainView })));
const WorkspaceAtlasView = lazy(() =>
  import("../views/WorkspaceAtlasView").then((m) => ({ default: m.WorkspaceAtlasView })),
);
const MemoryExplorerView = lazy(() =>
  import("../views/MemoryExplorerView").then((m) => ({ default: m.MemoryExplorerView })),
);
const GovernanceView = lazy(() => import("../views/GovernanceView").then((m) => ({ default: m.GovernanceView })));
const FocusModeView = lazy(() => import("../views/FocusModeView").then((m) => ({ default: m.FocusModeView })));

export interface ViewProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly aiStatus: AiProviderStatus | null;
  readonly schedulerStatus?: SchedulerStatus | null;
  readonly schedulerBusy?: boolean;
  readonly selectedWorkspace: string;
  readonly selectedPlan: string;
  readonly selectedGithubAccount?: string;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly dagNodes: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
  readonly changedTaskCodes: ReadonlySet<string> | undefined;
  readonly focusMode: boolean;
  readonly sseState: SseState;
  readonly onReap: (taskUrn?: string) => void;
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

function FlowPanel({
  snapshot,
  workspaces,
  activePlan,
  selectedPlan,
  selectedGithubAccount,
  schedulerStatus,
  schedulerBusy,
  changedTaskCodes,
  onSelectPlan,
  onSelectGithubAccount,
  onTriggerSchedulerSync,
  onNavigateTab,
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
  | "onSelectPlan"
  | "onSelectGithubAccount"
  | "onTriggerSchedulerSync"
  | "onNavigateTab"
>) {
  const [selectedTask, setSelectedTask] = useState<ObservatoryTaskRow | null>(null);
  return (
    <TabsContent value="flow">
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
            onClose={() => setSelectedTask(null)}
            onJumpToWorkGraph={() => onNavigateTab("workgraph")}
          />
        </div>
      )}
    </TabsContent>
  );
}

function CommandPanel({
  snapshot,
  activePlan,
  changedTaskCodes,
  onReap,
}: Pick<ViewProps, "snapshot" | "activePlan" | "changedTaskCodes" | "onReap">) {
  return (
    <TabsContent value="command">
      <CommandView
        plan={activePlan}
        leases={snapshot?.leases ?? []}
        heartbeats={snapshot?.heartbeats ?? []}
        detectedAgents={snapshot?.detectedAgents ?? []}
        changedTaskCodes={changedTaskCodes}
        onReap={onReap}
      />
    </TabsContent>
  );
}

function TimelinePanel({ snapshot }: Pick<ViewProps, "snapshot">) {
  return (
    <TabsContent value="timeline">
      <TimelineView
        events={snapshot?.timeline ?? []}
        artifacts={snapshot?.artifacts ?? []}
      />
    </TabsContent>
  );
}

function SwarmPanel({
  snapshot,
  activePlan,
  onRefreshSnapshot,
}: Pick<ViewProps, "snapshot" | "activePlan" | "onRefreshSnapshot">) {
  return (
    <TabsContent value="swarm">
      <SwarmView
        swarm={snapshot?.swarm ?? EMPTY_SWARM}
        plan={activePlan}
        onRefresh={onRefreshSnapshot}
      />
    </TabsContent>
  );
}

function RadarPanel({
  snapshot,
  onRefreshSnapshot,
}: Pick<ViewProps, "snapshot" | "onRefreshSnapshot">) {
  return (
    <TabsContent value="radar">
      <RadarView
        services={snapshot?.services ?? []}
        repos={snapshot?.repos ?? []}
        ecosystem={snapshot?.agentEcosystem ?? []}
        agentSessions={snapshot?.agentSessions ?? []}
        serviceSamples={snapshot?.serviceSamples ?? []}
        onRefresh={onRefreshSnapshot}
      />
    </TabsContent>
  );
}

function IntelPanel({
  aiStatus,
  activePlan,
  onRefreshSnapshot,
  onProbeAi,
}: Pick<ViewProps, "aiStatus" | "activePlan" | "onRefreshSnapshot" | "onProbeAi">) {
  const safePlanId = activePlan?.planId === ALL_VALUE ? undefined : activePlan?.planId;
  return (
    <TabsContent value="intel">
      <IntelligenceView
        aiStatus={aiStatus}
        activePlanId={safePlanId}
        onProbeAi={onProbeAi ?? onRefreshSnapshot}
      />
    </TabsContent>
  );
}

function ConnectPanel({ snapshot }: Pick<ViewProps, "snapshot">) {
  return (
    <TabsContent value="connect">
      <ProofsAndConnectView
        proofs={snapshot?.proofs ?? []}
        episodes={snapshot?.episodes ?? []}
        repoRoot={snapshot?.repoRoot ?? ""}
        serverUrl={window.location.origin}
      />
    </TabsContent>
  );
}

function ReconciliationPanel({ activePlan }: Pick<ViewProps, "activePlan">) {
  const safePlanId = activePlan?.planId === ALL_VALUE ? undefined : activePlan?.planId;
  return (
    <TabsContent value="reconciliation">
      <ReconciliationView planId={safePlanId} />
    </TabsContent>
  );
}

function WorkGraphPanel({
  activePlan,
  dagNodes,
  cycles,
  criticalPathIds,
}: Pick<ViewProps, "activePlan" | "dagNodes" | "cycles" | "criticalPathIds">) {
  return (
    <TabsContent value="workgraph">
      <WorkGraphView
        plan={activePlan}
        dag={dagNodes}
        cycles={cycles}
        criticalPathIds={criticalPathIds}
      />
    </TabsContent>
  );
}

function OperationsPanel({ snapshot, onReap }: Pick<ViewProps, "snapshot" | "onReap">) {
  return (
    <TabsContent value="operations">
      <OperationsView snapshot={snapshot} onReap={onReap} />
    </TabsContent>
  );
}

function ProofChainPanel({
  snapshot,
  selectedPlan,
}: Pick<ViewProps, "snapshot" | "selectedPlan">) {
  return (
    <TabsContent value="proof-chain">
      <ProofChainView
        proofs={snapshot?.proofs ?? []}
        plans={snapshot?.plans ?? []}
        selectedPlan={selectedPlan === ALL_VALUE ? undefined : selectedPlan}
      />
    </TabsContent>
  );
}

function WorkspaceAtlasPanel({
  workspaces,
  selectedWorkspace,
  onRefreshRegistry,
}: Pick<ViewProps, "workspaces" | "selectedWorkspace" | "onRefreshRegistry">) {
  return (
    <TabsContent value="workspace-atlas">
      <WorkspaceAtlasView
        registry={{
          schemaVersion: "1.0.0",
          updatedAt: new Date().toISOString(),
          entries: workspaces,
        }}
        activeWorkspace={selectedWorkspace}
        onRefresh={onRefreshRegistry}
      />
    </TabsContent>
  );
}

function MemoryPanel({ snapshot }: Pick<ViewProps, "snapshot">) {
  return (
    <TabsContent value="memory">
      <MemoryExplorerView episodes={snapshot?.episodeMetadata ?? []} />
    </TabsContent>
  );
}

function GovernancePanel({ activePlan }: Pick<ViewProps, "activePlan">) {
  return (
    <TabsContent value="governance">
      <GovernanceView plan={activePlan} />
    </TabsContent>
  );
}

function FocusPanel({
  snapshot,
  focusMode,
  onToggleFocusMode,
}: Pick<ViewProps, "snapshot" | "focusMode" | "onToggleFocusMode">) {
  return (
    <TabsContent value="focus">
      <FocusModeView
        snapshot={snapshot}
        focusMode={focusMode}
        onToggleFocusMode={onToggleFocusMode}
      />
    </TabsContent>
  );
}

export function TabPanels({ views }: { views: ViewProps }) {
  const {
    snapshot, workspaces, aiStatus, schedulerStatus, schedulerBusy, selectedWorkspace, selectedPlan,
    selectedGithubAccount, activePlan, dagNodes, cycles, criticalPathIds, changedTaskCodes,
    focusMode, sseState, onReap, onRefreshSnapshot, onRefreshRegistry, onToggleFocusMode,
    onNavigateTab, onInspectTaskCode, onSelectPlan, onSelectGithubAccount, onTriggerSchedulerSync,
    onProbeAi,
  } = views;
  return (
    <Suspense fallback={<SkeletonRows rows={4} label="Membuka halaman kelas..." />}>
      <FlowPanel
        snapshot={snapshot}
        workspaces={workspaces}
        activePlan={activePlan}
        selectedPlan={selectedPlan}
        selectedGithubAccount={selectedGithubAccount}
        schedulerStatus={schedulerStatus}
        schedulerBusy={schedulerBusy}
        changedTaskCodes={changedTaskCodes}
        onSelectPlan={onSelectPlan}
        onSelectGithubAccount={onSelectGithubAccount}
        onTriggerSchedulerSync={onTriggerSchedulerSync}
        onNavigateTab={onNavigateTab}
      />
      <TabsContent value="riot">
        <RiotStageView
          snapshot={snapshot}
          activePlan={activePlan}
          aiStatus={aiStatus}
          sseState={sseState}
          onNavigateTab={onNavigateTab}
          onInspectTaskCode={(code) => onInspectTaskCode(code)}
        />
      </TabsContent>
      <CommandPanel
        snapshot={snapshot}
        activePlan={activePlan}
        changedTaskCodes={changedTaskCodes}
        onReap={onReap}
      />
      <TimelinePanel snapshot={snapshot} />
      <SwarmPanel snapshot={snapshot} activePlan={activePlan} onRefreshSnapshot={onRefreshSnapshot} />
      <RadarPanel snapshot={snapshot} onRefreshSnapshot={onRefreshSnapshot} />
      <IntelPanel aiStatus={aiStatus} activePlan={activePlan} onRefreshSnapshot={onRefreshSnapshot} onProbeAi={onProbeAi} />
      <ConnectPanel snapshot={snapshot} />
      <ReconciliationPanel activePlan={activePlan} />
      <WorkGraphPanel
        activePlan={activePlan}
        dagNodes={dagNodes}
        cycles={cycles}
        criticalPathIds={criticalPathIds}
      />
      <OperationsPanel snapshot={snapshot} onReap={onReap} />
      <ProofChainPanel snapshot={snapshot} selectedPlan={selectedPlan} />
      <WorkspaceAtlasPanel
        workspaces={workspaces}
        selectedWorkspace={selectedWorkspace}
        onRefreshRegistry={onRefreshRegistry}
      />
      <MemoryPanel snapshot={snapshot} />
      <GovernancePanel activePlan={activePlan} />
      <FocusPanel snapshot={snapshot} focusMode={focusMode} onToggleFocusMode={onToggleFocusMode} />
    </Suspense>
  );
}

