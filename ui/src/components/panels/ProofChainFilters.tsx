import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { SelectField } from "@moonwitness/ui/components/select-field";
import { ALL_PLANS, ALL_TASKS } from "../proof-chain-helpers";

interface Props {
  readonly planFilter: string;
  readonly taskFilter: string;
  readonly planIds: readonly string[];
  readonly taskCodes: readonly string[];
  readonly hasData: boolean;
  readonly valid: boolean;
  readonly filtered: number;
  readonly total: number;
  readonly onPlanChange: (value: string) => void;
  readonly onTaskChange: (value: string) => void;
}

export function ProofChainFilters({
  planFilter,
  taskFilter,
  planIds,
  taskCodes,
  hasData,
  valid,
  filtered,
  total,
  onPlanChange,
  onTaskChange,
}: Props) {
  const t = useT();
  return (
    <div className="obs-proof-filters">
      <label className="obs-mono" htmlFor="proof-plan">Plan</label>
      <SelectField
        id="proof-plan"
        value={planFilter}
        onChange={(event) => onPlanChange(event.target.value)}
      >
        <option value={ALL_PLANS}>All plans (snapshot summary)</option>
        {planIds.map((id) => <option key={id} value={id}>{id}</option>)}
      </SelectField>
      <label className="obs-mono" htmlFor="proof-task">Task</label>
      <SelectField
        id="proof-task"
        value={taskFilter}
        disabled={planFilter === ALL_PLANS}
        onChange={(event) => onTaskChange(event.target.value)}
      >
        <option value={ALL_TASKS}>{t("legacy.allTasks")}</option>
        {taskCodes.map((code) => <option key={code} value={code}>{code}</option>)}
      </SelectField>
      {planFilter !== ALL_PLANS && hasData && (
        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
          <Badge variant={valid ? "success" : "destructive"} size="sm">
            chain {valid ? "valid" : "invalid"}
          </Badge>
          <Badge variant="default" size="sm">{filtered}/{total} proofs</Badge>
        </div>
      )}
    </div>
  );
}
