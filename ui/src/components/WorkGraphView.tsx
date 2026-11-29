import { useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import { Table, TableHead, TableBody, TableRow, TableHeader, TableCell } from "@moonwitness/ui/components/table";
import type { ObservatoryPlanSnapshot, ObservatoryTaskRow, DagNodeSnapshot } from "../types";
import { WorkGraphMap } from "./WorkGraphMap";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly dag: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
}

export function WorkGraphView({ plan, dag, cycles, criticalPathIds }: Props) {
  const [selectedNode, setSelectedNode] = useState<ObservatoryTaskRow | null>(null);
  const [showTable, setShowTable] = useState(false);

  const tasks = useMemo(() => plan?.tasks ?? [], [plan]);
  const dagNodes = useMemo(() => dag, [dag]);

  const taskByCode = useMemo(() => {
    const map = new Map<string, ObservatoryTaskRow>();
    for (const t of tasks) {
      map.set(t.code, t);
    }
    return map;
  }, [tasks]);

  // For table fallback - flatten to rows
  const tableRows = useMemo(() => {
    return dagNodes.map((node) => {
      const task = taskByCode.get(node.code);
      return {
        code: node.code,
        title: task?.title ?? node.title,
        wave: node.waveOrder > 0 ? `W${node.waveOrder}` : "?",
        state: node.state.toUpperCase(),
        depth: node.depth,
        dependsOn: node.dependsOn.length === 0 ? "—" : node.dependsOn.join(", "),
        ownerFiles: task?.ownerFiles.join(", ") ?? "—",
        onCriticalPath: node.onCriticalPath ? "✓" : "—",
        inCycle: cycles.some((c) => c.includes(node.code)) ? "✓" : "—",
        risk: task?.risk ?? "—",
      };
    });
  }, [dagNodes, taskByCode, cycles]);

  const columns = useMemo(() => [
    { key: "code", header: "CODE", width: "80px" },
    { key: "title", header: "TITLE" },
    { key: "wave", header: "WAVE", width: "60px" },
    { key: "state", header: "STATE", width: "90px" },
    { key: "depth", header: "DEPTH", width: "60px" },
    { key: "dependsOn", header: "DEPENDS ON" },
    { key: "ownerFiles", header: "OWNER FILES" },
    { key: "onCriticalPath", header: "CRITICAL", width: "70px" },
    { key: "inCycle", header: "CYCLE", width: "60px" },
    { key: "risk", header: "RISK", width: "60px" },
  ], []);

  if (!plan) {
    return (
      <Panel
        title="WorkGraph Dependency Map"
        description="Select a plan to visualize the task dependency graph"
        surface="default"
        frame="scuffed"
      >
        <div className="obs-empty-state" style={{ textAlign: "center", padding: "3rem", color: "var(--mw-ink-soft)" }}>
          No plan selected
        </div>
      </Panel>
    );
  }

  return (
    <div className="obs-workgraph-view" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title={`WorkGraph Dependency Map — ${plan.planId} (${tasks.length} tasks)`}
        description={`DAG visualization: ${dagNodes.length} nodes, ${cycles.length} cycle${cycles.length !== 1 ? "s" : ""}, ${criticalPathIds.length} on critical path`}
        surface="default"
        frame="scuffed"
        actions={
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={() => setShowTable(!showTable)}
              className="mw-ui-button mw-ui-button--outline mw-ui-button--sm"
              aria-pressed={showTable}
            >
              {showTable ? "Graph View" : "Table View"}
            </button>
          </div>
        }
      >
        {showTable ? (
          <div className="obs-workgraph-table" style={{ overflowX: "auto" }}>
            <Table scrollLabel="WorkGraph task table">
              <TableHead>
                <TableRow>
                  {columns.map((col) => (
                    <TableHeader key={col.key} style={{ width: col.width }}>
                      {col.header}
                    </TableHeader>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {tableRows.map((row) => (
                  <TableRow
                    key={row.code}
                    onClick={() => {
                      const task = taskByCode.get(row.code);
                      if (task) setSelectedNode(task);
                    }}
                    style={{ cursor: "pointer" }}
                    aria-selected={selectedNode?.code === row.code}
                  >
                    {columns.map((col) => (
                      <TableCell key={col.key}>
                        {(() => {
                          if (col.key === "state") {
                            const state = row.state.toLowerCase();
                            const variant = state === "done" ? "success" :
                              state === "active" ? "cyan" :
                              state === "ready" ? "primary" :
                              state === "blocked" ? "destructive" : "warning";
                            return <Badge variant={variant} size="sm">{row.state}</Badge>;
                          }
                          if (col.key === "onCriticalPath" && row.onCriticalPath === "✓") {
                            return <Badge variant="warning" size="sm">CP</Badge>;
                          }
                          if (col.key === "inCycle" && row.inCycle === "✓") {
                            return <Badge variant="destructive" size="sm">CYCLE</Badge>;
                          }
                          if (col.key === "risk") {
                            const variant = row.risk === "R3" ? "destructive" :
                              row.risk === "R2" ? "warning" : "default";
                            return <Badge variant={variant} size="sm">{row.risk}</Badge>;
                          }
                          return <span className="obs-mono">{row[col.key as keyof typeof row] as string}</span>;
                        })()}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="obs-workgraph-svg" style={{
            overflow: "auto",
            maxHeight: "70vh",
            border: "2px solid var(--mw-border)",
            borderRadius: "var(--mw-radius-md)",
            background: "var(--mw-paper)",
          }}>
            <WorkGraphMap
              planId={plan.planId}
              tasks={tasks}
              dagNodes={dagNodes}
              cycles={cycles}
              criticalPathIds={criticalPathIds}
              selectedNode={selectedNode}
              onSelectNode={setSelectedNode}
            />
          </div>
        )}

        {selectedNode && (
          <div className="obs-drawer" style={{ marginTop: "1rem" }} role="region" aria-labelledby="workgraph-detail-title">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
              <strong id="workgraph-detail-title" className="obs-code-tag">
                {selectedNode.code} · {selectedNode.waveId} ({selectedNode.risk})
              </strong>
              <button
                type="button"
                className="mw-ui-button mw-ui-button--outline mw-ui-button--xs"
                onClick={() => setSelectedNode(null)}
              >
                Close
              </button>
            </div>
            <div className="obs-card-meta" style={{ marginBottom: "0.35rem" }}>{selectedNode.urn}</div>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
              <span className="obs-card-meta">State:</span>
              <Badge variant={
                selectedNode.status === "done" ? "success" :
                selectedNode.status === "in_progress" ? "cyan" :
                selectedNode.status === "ready" ? "primary" :
                selectedNode.status === "blocked" ? "destructive" : "default"
              } size="sm">{selectedNode.status.toUpperCase()}</Badge>
              {selectedNode.onCriticalPath && <Badge variant="warning" size="sm">Critical Path</Badge>}
              <Badge variant="magenta" size="sm">{selectedNode.tier}</Badge>
              {selectedNode.ready && <Badge variant="cyan" size="sm">READY</Badge>}
              {selectedNode.attempts > 0 && <Badge variant="warning" size="sm">try:{selectedNode.attempts}</Badge>}
            </div>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
              <span className="obs-card-meta">Depends on:</span>
              {selectedNode.dependsOn.length === 0 ? (
                <Badge variant="cyan" size="sm">Root Task</Badge>
              ) : (
                selectedNode.dependsOn.map((dep) => <Badge key={dep} variant="default" size="sm">{dep}</Badge>)
              )}
            </div>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
              <span className="obs-card-meta">Verify commands:</span>
              {selectedNode.verifyCommands?.length === 0 ? (
                <Badge variant="default" size="sm">—</Badge>
              ) : (
                selectedNode.verifyCommands?.map((vc, i) => (
                  <Badge key={i} variant="default" size="sm" style={{ maxWidth: "300px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {vc.cmd}
                  </Badge>
                ))
              )}
            </div>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
              <span className="obs-card-meta">Invariants:</span>
              {selectedNode.invariants?.length === 0 ? (
                <Badge variant="default" size="sm">—</Badge>
              ) : (
                selectedNode.invariants?.map((inv, i) => (
                  <Badge key={i} variant="default" size="sm" style={{ maxWidth: "300px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {inv.rule}
                  </Badge>
                ))
              )}
            </div>
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
              <span className="obs-card-meta">Owner files:</span>
              {selectedNode.ownerFiles.length === 0 ? (
                <Badge variant="default" size="sm">glob-owned</Badge>
              ) : (
                selectedNode.ownerFiles.map((f, i) => (
                  <Badge key={i} variant="default" size="sm" style={{ maxWidth: "300px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {f}
                  </Badge>
                ))
              )}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}