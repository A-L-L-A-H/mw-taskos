import { Panel } from "@moonwitness/ui/components/panel";
import type { ReconciliationReport, ReconciliationStatus } from "../../types";

interface Props {
  readonly report: ReconciliationReport;
  readonly statuses: readonly ReconciliationStatus[];
}

export function ReconciliationSummary({ report, statuses }: Props) {
  return (
    <Panel
      title={`Reconciliation · ${report.plan_id}`}
      description={`Generated ${report.generated_at.slice(0, 19).replace("T", " ")}Z · no changes are made`}
      surface="default"
      frame="scuffed"
    >
      <div className="obs-grid-3">
        {statuses.map((status) => (
          <div key={status} className="obs-row">
            <span className="obs-mono">{status.replace("_", " ")}</span>
            <strong>{report.summary[status] ?? 0}</strong>
          </div>
        ))}
      </div>
    </Panel>
  );
}
