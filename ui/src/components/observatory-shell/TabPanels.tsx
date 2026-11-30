import { TabsContent } from "@moonwitness/ui/components/tabs";
import type {
  AiProviderStatus,
  DagNodeSnapshot,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  WorkspaceRegistryEntry,
} from "../../types";
import { CommandView } from "../CommandView";
import { FlowBoard } from "../FlowBoard";
import { TimelineView } from "../TimelineView";
import { IntelligenceView } from "../IntelligenceView";
import { ProofsAndConnectView } from "../ProofsAndConnectView";
import { SwarmView } from "../SwarmView";
import { RadarView } from "../RadarView";
import { WorkGraphView } from "../WorkGraphView";
import { OperationsView } from "../OperationsView";
import { ReconciliationView } from "../ReconciliationView";
import { ProofChainView } from "../ProofChainView";
import { WorkspaceAtlasView } from "../WorkspaceAtlasView";
import { MemoryExplorerView } from "../MemoryExplorerView";
import { GovernanceView } from "../GovernanceView";
import { FocusModeView } from "../FocusModeView";
import { ALL_VALUE } from "./constants";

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
  readonly onReap: (taskUrn?: string) => void;
  readonly onRefreshSnapshot: () => void;
  readonly onRefreshRegistry: () => void;
  readonly onToggleFocusMode: () => void;
}

const EMPTY_SWARM = {
  session: null,
  members: [],
  messages: [],
  threads: [],
  head: 0,
  stalledMembers: [],
};

export function TabPanels({ views }: { views: ViewProps }) {
  const {
    snapshot, workspaces, aiStatus, selectedWorkspace, selectedPlan, activePlan,
    dagNodes, cycles, criticalPathIds, changedTaskCodes,
    focusMode, onReap, onRefreshSnapshot, onRefreshRegistry, onToggleFocusMode,
  } = views;
  return (
    <>
      <TabsContent value="flow">
        <FlowBoard plan={activePlan} changedTaskCodes={changedTaskCodes} />
      </TabsContent>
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
      <TabsContent value="timeline">
        <TimelineView
          events={snapshot?.timeline ?? []}
          artifacts={snapshot?.artifacts ?? []}
        />
      </TabsContent>
      <TabsContent value="swarm">
        <SwarmView
          swarm={snapshot?.swarm ?? EMPTY_SWARM}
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
          registry={{
            schemaVersion: "1.0.0",
            updatedAt: new Date().toISOString(),
            entries: workspaces,
          }}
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
    </>
  );
}

