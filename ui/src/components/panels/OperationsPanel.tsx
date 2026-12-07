import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { KanbanBoard } from "@moonwitness/ui/components/kanban-board";
import type { KanbanColumn } from "@moonwitness/ui/components/kanban-board";
import type { ActiveLeaseRow, HeartbeatRow } from "../../types";
import type { LeaseFilters, LeaseWithStatus } from "../operations-helpers";
import {
  buildLeaseColumns,
  findStaleLease,
  OperationsLeaseTable,
} from "./OperationsRow";
import { LeaseFiltersBar } from "./OperationsFilters";

interface Props {
  readonly filters: LeaseFilters;
  readonly active: readonly LeaseWithStatus[];
  readonly stale: readonly LeaseWithStatus[];
  readonly visibleLeases: readonly LeaseWithStatus[];
  readonly visibleHeartbeats: readonly HeartbeatRow[];
  readonly runtimes: readonly string[];
  readonly tiers: readonly string[];
  readonly noData: boolean;
  readonly updateFilter: <K extends keyof LeaseFilters>(key: K, value: LeaseFilters[K]) => void;
  readonly onRelease: (lease: ActiveLeaseRow) => void;
  readonly onHandoff?: (lease: ActiveLeaseRow) => void;
  readonly onStaleCard: (lease: ActiveLeaseRow) => void;
}

export function OperationsPanelBody({
  filters,
  active,
  stale,
  visibleLeases,
  visibleHeartbeats,
  runtimes,
  tiers,
  noData,
  updateFilter,
  onRelease,
  onHandoff,
  onStaleCard,
}: Props) {
  const columns: KanbanColumn[] = buildLeaseColumns({
    active,
    stale,
    heartbeats: visibleHeartbeats,
  });
  const handleCardAction = (cardId: string, columnId: string) => {
    const lease = findStaleLease(cardId, columnId, stale);
    if (lease) onStaleCard(lease);
  };
  if (noData) {
    return (
      <EmptyState
        title="No lease or heartbeat data"
        description="The daemon has not recorded any active lease or heartbeat for this workspace."
        headingLevel={3}
      />
    );
  }
  return (
    <>
      <LeaseFiltersBar
        filters={filters}
        runtimes={runtimes}
        tiers={tiers}
        updateFilter={updateFilter}
      />
      <KanbanBoard
        columns={columns}
        onCardAction={handleCardAction}
        aria-label="Lease and heartbeat lanes"
      />
      <OperationsLeaseTable rows={visibleLeases} onRelease={onRelease} onHandoff={onHandoff} />
    </>
  );
}
