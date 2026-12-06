import { useState } from "react";
import type { InlineActionTarget, InlineFlowAction } from "../../app-actions";
import type { ActiveLeaseRow, ObservatorySnapshot } from "../../types";
import { EMPTY_LEASE_FILTERS, type LeaseFilters } from "../operations-helpers";
import { useOperationsData } from "../panels/OperationsData";
import { OperationsShell } from "../panels/OperationsShell";

interface Props {
  readonly snapshot: ObservatorySnapshot | null;
  readonly onReap: (taskUrn?: string) => void;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
}

export function OperationsView({ snapshot, onReap, onAction }: Props) {
  const [filters, setFilters] = useState<LeaseFilters>(EMPTY_LEASE_FILTERS);
  const [releaseTarget, setReleaseTarget] = useState<ActiveLeaseRow | null>(null);
  const data = useOperationsData(snapshot, filters);

  const updateFilter = <K extends keyof LeaseFilters>(key: K, value: LeaseFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };
  const close = () => setReleaseTarget(null);

  return (
    <OperationsShell
      data={data}
      filters={filters}
      releaseTarget={releaseTarget}
      updateFilter={updateFilter}
      onReap={onReap}
      onAction={onAction}
      onRelease={setReleaseTarget}
      onClose={close}
    />
  );
}
