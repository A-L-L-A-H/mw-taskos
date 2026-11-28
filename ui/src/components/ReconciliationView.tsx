import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { SelectField } from "@moonwitness/ui/components/select-field";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@moonwitness/ui/components/table";
import type { ReconciliationFinding, ReconciliationReport, ReconciliationStatus } from "../types";
import { ReconciliationDiff } from "./ReconciliationDiff";
import "./../styles/reconciliation.css";

interface Props { readonly planId?: string; }

const statuses: ReconciliationStatus[] = ["in_sync", "missing", "added", "changed", "stale", "conflict", "unreadable", "unauthorized"];
const ALL = "__all__";

function readErrorMessage(text: string, status: number): string {
  const trimmed = text.trim();
  if (trimmed === "") return `Request failed with HTTP ${status}.`;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && "error" in parsed) {
      const value = (parsed as { error?: unknown }).error;
      if (typeof value === "string" && value.trim() !== "") return value;
    }
  } catch {
    // The server does not always return JSON.
  }
  return trimmed.slice(0, 240);
}

export function ReconciliationView({ planId }: Props) {
  const [report, setReport] = useState<ReconciliationReport | null>(null);
  const [state, setState] = useState<"loading" | "empty" | "ready" | "error">("empty");
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>(ALL);
  const [planeFilter, setPlaneFilter] = useState<string>(ALL);
  const [taskQuery, setTaskQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!planId) {
      setReport(null);
      setState("empty");
      return;
    }
    const controller = new AbortController();
    setState("loading");
    setError(null);
    fetch(`/api/reconciliation?plan_id=${encodeURIComponent(planId)}`, { signal: controller.signal })
      .then(async (response) => {
        const text = await response.text();
        if (!response.ok) throw new Error(readErrorMessage(text, response.status));
        return JSON.parse(text) as ReconciliationReport;
      })
      .then((value) => {
        setReport(value);
        setState("ready");
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Unable to load reconciliation report.");
        setState("error");
      });
    return () => controller.abort();
  }, [planId]);

  const findings = report?.findings ?? [];

  const planes = useMemo(
    () => [...new Set(findings.map((f) => f.plane))].sort((a, b) => a.localeCompare(b)),
    [findings]
  );

  const visible = useMemo(() => {
    const needle = taskQuery.trim().toLowerCase();
    return findings.filter((finding) => {
      if (statusFilter !== ALL && finding.status !== statusFilter) return false;
      if (planeFilter !== ALL && finding.plane !== planeFilter) return false;
      if (needle !== "" && !`${finding.task_code ?? ""} ${finding.task_urn ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [findings, statusFilter, planeFilter, taskQuery]);

  const filteredKeys = new Set(visible.map((f, index) => `${f.plane}:${f.task_urn ?? index}`));
  const selected = visible.find((finding, index) => filteredKeys.has(`${finding.plane}:${finding.task_urn ?? index}`) && selectedKey === `${finding.plane}:${finding.task_urn ?? index}`)
    ?? visible[0];

  if (state === "loading") {
    return (
      <Panel title="Reconciliation" description="Read-only projection check" surface="default">
        <p className="obs-card-meta" role="status">Reading projections for {planId}...</p>
      </Panel>
    );
  }
  if (state === "error") {
    return (
      <ErrorState
        title="Reconciliation unavailable"
        description={error ?? "The read-only check could not be completed."}
      />
    );
  }
  if (state === "empty") {
    return (
      <Panel title="Reconciliation" description="Read-only projection check" surface="default">
        <EmptyState
          title="Select a plan"
          description="Choose one plan to compare its canonical specification with projections."
          headingLevel={3}
        />
      </Panel>
    );
  }
  if (!report) return null;

  return (
    <div className="obs-reconciliation" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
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

      <Panel title={`Findings (${visible.length}/${findings.length})`} description={`Targets: ${report.targets.join(", ")}`} surface="default">
        <div className="obs-recon-filters">
          <label className="obs-mono" htmlFor="recon-status">Status</label>
          <SelectField id="recon-status" controlSize="sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value={ALL}>All statuses</option>
            {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
          </SelectField>
          <label className="obs-mono" htmlFor="recon-plane">Plane</label>
          <SelectField id="recon-plane" controlSize="sm" value={planeFilter} onChange={(e) => setPlaneFilter(e.target.value)}>
            <option value={ALL}>All planes</option>
            {planes.map((plane) => <option key={plane} value={plane}>{plane}</option>)}
          </SelectField>
          <label className="obs-mono" htmlFor="recon-task">Task</label>
          <input
            id="recon-task"
            className="obs-input"
            value={taskQuery}
            onChange={(e) => setTaskQuery(e.target.value)}
            placeholder="task code or urn"
          />
        </div>

        {visible.length === 0 ? (
          <EmptyState
            title="No findings match the filters"
            description="Adjust status, plane, or task filters to inspect other findings."
            headingLevel={3}
          />
        ) : (
          <Table scrollLabel="Reconciliation findings" density="compact">
            <TableHead>
              <TableRow>
                <TableHeader>Status</TableHeader>
                <TableHeader>Plane</TableHeader>
                <TableHeader>Task</TableHeader>
                <TableHeader>Authority</TableHeader>
                <TableHeader>Triage</TableHeader>
                <TableHeader>Safe action</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {visible.map((finding, index) => {
                const key = `${finding.plane}:${finding.task_urn ?? index}`;
                return (
                  <TableRow
                    key={key}
                    onClick={() => setSelectedKey(key)}
                    aria-selected={selected === finding}
                    className="obs-recon-row"
                  >
                    <TableCell>
                      <StatusPill variant={finding.status === "in_sync" ? "clean" : finding.needs_triage ? "dirty" : "absent"} size="sm">
                        {finding.status}
                      </StatusPill>
                    </TableCell>
                    <TableCell className="obs-mono">{finding.plane}</TableCell>
                    <TableCell className="obs-mono">{finding.task_code ?? finding.task_urn ?? "—"}</TableCell>
                    <TableCell className="obs-mono">{finding.authority}</TableCell>
                    <TableCell>{finding.needs_triage ? "yes" : "no"}</TableCell>
                    <TableCell className="obs-mono">{finding.safe_action}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>

      {selected && <ReconciliationDiff finding={selected} />}
    </div>
  );
}
