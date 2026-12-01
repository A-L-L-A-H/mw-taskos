import { useMemo, useState } from "react";
import { Panel } from "@moonwitness/ui/components/panel";
import type { DagNodeSnapshot, ObservatoryPlanSnapshot, ObservatoryTaskRow } from "../../types";
import { WorkGraphMap } from "../WorkGraphMap";
import {
  buildTableRows,
  EmptyPlanPanel,
  ToggleViewButton,
  WORKGRAPH_COLUMNS,
} from "../workgraph-view/helpers";
import { WorkGraphNodeDrawer } from "../workgraph-view/WorkGraphNodeDrawer";
import { WorkGraphTable } from "../workgraph-view/WorkGraphTable";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly dag: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
}

const SVG_STYLE = {
  overflow: "auto",
  maxHeight: "70vh",
  border: "2px solid var(--mw-border)",
  borderRadius: "var(--mw-radius-md)",
  background: "var(--mw-paper)",
} as const;

export function WorkGraphView({ plan, dag, cycles, criticalPathIds }: Props) {
  const [selectedNode, setSelectedNode] = useState<ObservatoryTaskRow | null>(null);
  const [showTable, setShowTable] = useState(false);

  const tasks = useMemo(() => plan?.tasks ?? [], [plan]);
  const byCode = useMemo(() => new Map(tasks.map((task) => [task.code, task])), [tasks]);
  const rows = useMemo(() => buildTableRows(dag, tasks, cycles), [dag, tasks, cycles]);

  if (!plan) return <EmptyPlanPanel />;

  const description = `DAG visualization: ${dag.length} nodes, ${cycles.length} cycle${
    cycles.length !== 1 ? "s" : ""
  }, ${criticalPathIds.length} on critical path`;

  return (
    <div className="obs-workgraph-view" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title={`WorkGraph Dependency Map — ${plan.planId} (${tasks.length} tasks)`}
        description={description}
        surface="default"
        frame="scuffed"
        actions={
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <ToggleViewButton showTable={showTable} onClick={() => setShowTable(!showTable)} />
          </div>
        }
      >
        {showTable ? (
          <WorkGraphTable
            rows={rows}
            selectedCode={selectedNode?.code}
            taskByCode={byCode}
            onSelect={setSelectedNode}
          />
        ) : (
          <div className="obs-workgraph-svg" style={SVG_STYLE}>
            <WorkGraphMap
              planId={plan.planId}
              tasks={tasks}
              dagNodes={dag}
              cycles={cycles}
              criticalPathIds={criticalPathIds}
              selectedNode={selectedNode}
              onSelectNode={setSelectedNode}
            />
          </div>
        )}

        {selectedNode && (
          <WorkGraphNodeDrawer node={selectedNode} onClose={() => setSelectedNode(null)} />
        )}
      </Panel>
    </div>
  );
}
