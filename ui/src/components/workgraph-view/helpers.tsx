import { Badge } from "@moonwitness/ui/components/badge";
import type { DagNodeSnapshot, ObservatoryPlanSnapshot, ObservatoryTaskRow } from "../../types";

const COMMAND_BUTTON_CLASS = "mw-ui-button mw-ui-button--outline";

export interface WorkGraphTableRow {
  readonly code: string;
  readonly title: string;
  readonly wave: string;
  readonly state: string;
  readonly depth: number;
  readonly dependsOn: string;
  readonly ownerFiles: string;
  readonly onCriticalPath: string;
  readonly inCycle: string;
  readonly risk: string;
}

export const WORKGRAPH_COLUMNS = [
  { key: "code", header: "CODE", width: "80px" },
  { key: "title", header: "TITLE", width: "200px" },
  { key: "wave", header: "WAVE", width: "60px" },
  { key: "state", header: "STATE", width: "90px" },
  { key: "depth", header: "DEPTH", width: "60px" },
  { key: "dependsOn", header: "DEPENDS ON", width: "200px" },
  { key: "ownerFiles", header: "OWNER FILES", width: "200px" },
  { key: "onCriticalPath", header: "CRITICAL", width: "70px" },
  { key: "inCycle", header: "CYCLE", width: "60px" },
  { key: "risk", header: "RISK", width: "60px" },
] as const;

export function buildTableRows(
  dag: readonly DagNodeSnapshot[],
  tasks: readonly ObservatoryTaskRow[],
  cycles: readonly (readonly string[])[],
): WorkGraphTableRow[] {
  const byCode = new Map(tasks.map((task) => [task.code, task]));
  return dag.map((node) => {
    const task = byCode.get(node.code);
    return {
      code: node.code,
      title: task?.title ?? node.title,
      wave: node.waveOrder > 0 ? `W${node.waveOrder}` : "?",
      state: node.state.toUpperCase(),
      depth: node.depth,
      dependsOn: node.dependsOn.length === 0 ? "—" : node.dependsOn.join(", "),
      ownerFiles: task?.ownerFiles.join(", ") ?? "—",
      onCriticalPath: node.onCriticalPath ? "✓" : "—",
      inCycle: cycles.some((cycle) => cycle.includes(node.code)) ? "✓" : "—",
      risk: task?.risk ?? "—",
    };
  });
}

export function stateBadgeVariant(state: string) {
  if (state === "done") return "success";
  if (state === "active") return "cyan";
  if (state === "ready") return "primary";
  if (state === "blocked") return "destructive";
  return "warning";
}

export function riskBadgeVariant(risk: string) {
  if (risk === "R3") return "destructive";
  if (risk === "R2") return "warning";
  return "default";
}

export function taskStatusVariant(status: string) {
  if (status === "done") return "success";
  if (status === "in_progress") return "cyan";
  if (status === "ready") return "primary";
  if (status === "blocked") return "destructive";
  return "default";
}

export const BADGE_STYLE = {
  maxWidth: "300px",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
} as const;

export function TableCellValue({ row, column }: { row: WorkGraphTableRow; column: string }) {
  if (column === "state") {
    return <Badge variant={stateBadgeVariant(row.state)} size="sm">{row.state}</Badge>;
  }
  if (column === "onCriticalPath" && row.onCriticalPath === "✓") {
    return <Badge variant="warning" size="sm">CP</Badge>;
  }
  if (column === "inCycle" && row.inCycle === "✓") {
    return <Badge variant="destructive" size="sm">CYCLE</Badge>;
  }
  if (column === "risk") {
    return <Badge variant={riskBadgeVariant(row.risk)} size="sm">{row.risk}</Badge>;
  }
  const value = row[column as keyof WorkGraphTableRow];
  return <span className="obs-mono">{String(value)}</span>;
}

export function EmptyPlanPanel() {
  return (
    <div className="obs-workgraph-view">
      <div className="obs-empty-state" style={{ textAlign: "center", padding: "3rem" }}>
        No plan selected
      </div>
    </div>
  );
}

export function ToggleViewButton({ showTable, onClick }: { showTable: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${COMMAND_BUTTON_CLASS} mw-ui-button--sm`}
      aria-pressed={showTable}
    >
      {showTable ? "Graph View" : "Table View"}
    </button>
  );
}
