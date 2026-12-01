import { useState } from "react";
import { TabsContent } from "@moonwitness/ui/components/tabs";
import type {
  AiProviderStatus,
  DagNodeSnapshot,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
  WorkspaceRegistryEntry,
} from "../../types";
import { TaskDrawer } from "../command-view/TaskDrawer";
import { CommandView } from "../views/CommandView";
import { FlowBoard } from "../views/FlowBoard";
import { RiotStageView } from "../views/RiotStageView";
import { TimelineView } from "../views/TimelineView";
import { IntelligenceView } from "../views/IntelligenceView";
import { ProofsAndConnectView } from "../views/ProofsAndConnectView";
import { SwarmView } from "../views/SwarmView";
import { RadarView } from "../views/RadarView";
import { WorkGraphView } from "../views/WorkGraphView";
import { OperationsView } from "../views/OperationsView";
import { ReconciliationView } from "../views/ReconciliationView";
import { ProofChainView } from "../views/ProofChainView";
import { WorkspaceAtlasView } from "../views/WorkspaceAtlasView";
import { MemoryExplorerView } from "../views/MemoryExplorerView";
import { GovernanceView } from "../views/GovernanceView";
import { FocusModeView } from "../views/FocusModeView";
import { ALL_VALUE, type SseState, type TabId } from "./constants";

export interface ViewProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly aiStatus: AiProviderStatus | null;
  readonly selectedWorkspace: string;
  readonly selectedPlan: string;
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
}

const EMPTY_SWARM = {
  session: null,
  members: [],
  messages: [],
  threads: [],
  head: 0,
  stalledMembers: [],
};

function FlowPanel({ activePlan, changedTaskCodes }: Pick<ViewProps, "activePlan" | "changedTaskCodes">) {
  const [selectedTask, setSelectedTask] = useState<ObservatoryTaskRow | null>(null);
  return (
    <TabsContent value="flow">
      <FlowBoard
        plan={activePlan}
        changedTaskCodes={changedTaskCodes}
        onSelectTask={(task) => setSelectedTask((prev) => (prev?.urn === task.urn ? null : task))}
      />
      {selectedTask && <TaskDrawer task={selectedTask} onClose={() => setSelectedTask(null)} />}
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
}: Pick<ViewProps, "aiStatus" | "activePlan" | "onRefreshSnapshot">) {
  const safePlanId = activePlan?.planId === ALL_VALUE ? undefined : activePlan?.planId;
  return (
    <TabsContent value="intel">
      <IntelligenceView
        aiStatus={aiStatus}
        activePlanId={safePlanId}
        onRefreshStatus={onRefreshSnapshot}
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
    snapshot, workspaces, aiStatus, selectedWorkspace, selectedPlan, activePlan,
    dagNodes, cycles, criticalPathIds, changedTaskCodes,
    focusMode, sseState, onReap, onRefreshSnapshot, onRefreshRegistry, onToggleFocusMode,
    onNavigateTab, onInspectTaskCode,
  } = views;
  return (
    <>
      <FlowPanel activePlan={activePlan} changedTaskCodes={changedTaskCodes} />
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
      <IntelPanel aiStatus={aiStatus} activePlan={activePlan} onRefreshSnapshot={onRefreshSnapshot} />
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
    </>
  );
}

