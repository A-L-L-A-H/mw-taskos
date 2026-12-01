import { Panel } from "@moonwitness/ui/components/panel";
import { OperationsAgentCards } from "./OperationsSummary";
import { OperationsStatusBar } from "./OperationsStats";
import { OperationsPanelBody } from "./OperationsPanel";
import { ReapButton, ReleaseDialog } from "./OperationsDialogs";
import type { ActiveLeaseRow } from "../../types";
import type { LeaseFilters } from "../operations-helpers";
import type { OperationsData } from "./OperationsData";

interface Props {
  readonly data: OperationsData;
  readonly filters: LeaseFilters;
  readonly releaseTarget: ActiveLeaseRow | null;
  readonly updateFilter: <K extends keyof LeaseFilters>(key: K, value: LeaseFilters[K]) => void;
  readonly onReap: (taskUrn?: string) => void;
  readonly onRelease: (lease: ActiveLeaseRow) => void;
  readonly onClose: () => void;
}

export function OperationsShell({
  data,
  filters,
  releaseTarget,
  updateFilter,
  onReap,
  onRelease,
  onClose,
}: Props) {
  const {
    active,
    stale,
    annotated,
    heartbeats,
    agents,
    ecosystem,
    generatedAt,
    visibleLeases,
    visibleHeartbeats,
    runtimes,
    tiers,
    noData,
  } = data;

  return (
    <div className="obs-operations-view" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title={`Pinjam Crayon & Detak Jantung (${annotated.length} izin, ${heartbeats.length} absen)`}
        description={`Waktu snapshot ${generatedAt}. Crayon ngantuk artinya izin pegang file sudah lewat batas waktu.`}
        surface="default"
        frame="scuffed"
        actions={
          <ReapButton
            staleCount={stale.length}
            onReapAll={onReap}
            onReapOne={() => onRelease(stale[0].lease)}
          />
        }
      >
        <OperationsStatusBar
          activeCount={active.length}
          staleCount={stale.length}
          heartbeatCount={heartbeats.length}
          agentCount={agents.length}
          ecosystemCount={ecosystem.length}
        />
        <OperationsPanelBody
          filters={filters}
          active={active}
          stale={stale}
          visibleLeases={visibleLeases}
          visibleHeartbeats={visibleHeartbeats}
          runtimes={runtimes}
          tiers={tiers}
          noData={noData}
          updateFilter={updateFilter}
          onRelease={onRelease}
          onStaleCard={onRelease}
        />
      </Panel>

      <Panel
        title={`Detected agent processes (${agents.length}) and ecosystem (${ecosystem.length})`}
        description="Runtime detection from the live workspace. Counts come from the snapshot."
        surface="default"
        frame="line"
      >
        <OperationsAgentCards agents={agents} ecosystem={ecosystem} />
      </Panel>

      <ReleaseDialog lease={releaseTarget} onClose={onClose} onConfirm={onReap} />
    </div>
  );
}
