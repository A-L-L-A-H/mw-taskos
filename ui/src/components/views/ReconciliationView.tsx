import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Panel } from "@moonwitness/ui/components/panel";
import "../../styles/reconciliation.css";
import { useReconciliation } from "../reconciliation-helpers";
import { ReconciliationFilters } from "../panels/ReconciliationFilters";
import { ReconciliationSummary } from "../panels/ReconciliationSummary";
import { ReconciliationTable } from "../panels/ReconciliationTable";
import { ReconciliationDiff } from "../panels/ReconciliationDiff";
import type { ReconciliationStatus } from "../../types";

interface Props { readonly planId?: string; }

import {
  ReconciliationLoading,
  ReconciliationEmpty,
  ReconciliationError,
} from "../panels/ReconciliationStates";

const statuses: readonly ReconciliationStatus[] = [
  "in_sync",
  "missing",
  "added",
  "changed",
  "stale",
  "conflict",
  "unreadable",
  "unauthorized",
];

export function ReconciliationView({ planId }: Props) {
  const rec = useReconciliation(planId);

  if (rec.state === "loading") return <ReconciliationLoading planId={planId} />;
  if (rec.state === "error") return <ReconciliationError error={rec.error} />;
  if (rec.state === "empty") return <ReconciliationEmpty />;
  if (!rec.report) return null;

  return (
    <div className="obs-reconciliation" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <ReconciliationSummary report={rec.report} statuses={statuses} />

      <Panel
        title={`Temuan Cek Ulang (${rec.visible.length}/${rec.findings.length})`}
        description={`Target buku: ${rec.report.targets.join(", ")}`}
        surface="default"
      >
        <ReconciliationFilters
          statuses={statuses}
          planes={rec.planes}
          statusFilter={rec.statusFilter}
          planeFilter={rec.planeFilter}
          taskQuery={rec.taskQuery}
          onStatusChange={rec.setStatusFilter}
          onPlaneChange={rec.setPlaneFilter}
          onTaskChange={rec.setTaskQuery}
        />

        {rec.visible.length === 0 ? (
          <EmptyState
            title="Gak ada temuan yang cocok sama filter"
            description="Coba ubah filter status, plane, atau kode tugas."
            headingLevel={3}
          />
        ) : (
          <ReconciliationTable
            findings={rec.visible}
            selectedKey={rec.selectedKey}
            onRowClick={rec.setSelectedKey}
          />
        )}
      </Panel>

      {rec.selected && <ReconciliationDiff finding={rec.selected} />}
    </div>
  );
}
