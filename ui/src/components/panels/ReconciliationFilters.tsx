import { useT } from "../../i18n";
import { Input } from "@moonwitness/ui/components/input";
import { SelectField } from "@moonwitness/ui/components/select-field";
import type { ReconciliationStatus } from "../../types";
import { ALL } from "../reconciliation-helpers";

interface Props {
  readonly statuses: readonly ReconciliationStatus[];
  readonly planes: readonly string[];
  readonly statusFilter: string;
  readonly planeFilter: string;
  readonly taskQuery: string;
  readonly onStatusChange: (value: string) => void;
  readonly onPlaneChange: (value: string) => void;
  readonly onTaskChange: (value: string) => void;
}

export function ReconciliationFilters({
  statuses,
  planes,
  statusFilter,
  planeFilter,
  taskQuery,
  onStatusChange,
  onPlaneChange,
  onTaskChange,
}: Props) {
  const t = useT();
  return (
    <div className="obs-recon-filters">
      <label className="obs-mono" htmlFor="recon-status">Status</label>
      <SelectField
        id="recon-status"
        value={statusFilter}
        onChange={(event) => onStatusChange(event.target.value)}
      >
        <option value={ALL}>{t("legacy.allStatuses")}</option>
        {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
      </SelectField>
      <label className="obs-mono" htmlFor="recon-plane">Plane</label>
      <SelectField
        id="recon-plane"
        value={planeFilter}
        onChange={(event) => onPlaneChange(event.target.value)}
      >
        <option value={ALL}>{t("legacy.allPlanes")}</option>
        {planes.map((plane) => <option key={plane} value={plane}>{plane}</option>)}
      </SelectField>
      <label className="obs-mono" htmlFor="recon-task">Task</label>
      <Input
        id="recon-task"
        value={taskQuery}
        onChange={(event) => onTaskChange(event.target.value)}
        placeholder="task code or urn"
      />
    </div>
  );
}
