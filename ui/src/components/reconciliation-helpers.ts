import { useEffect, useMemo, useState } from "react";
import type { ReconciliationFinding, ReconciliationReport } from "../types";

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

export function useReconciliation(planId: string | undefined) {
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
    fetch(`/api/reconciliation?plan_id=${encodeURIComponent(planId)}`, {
      signal: controller.signal,
    })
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
        setError(
          cause instanceof Error ? cause.message : "Unable to load reconciliation report."
        );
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
      if (needle !== "" && !`${finding.task_code ?? ""} ${finding.task_urn ?? ""}`
        .toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [findings, statusFilter, planeFilter, taskQuery]);

  const filteredKeys = new Set(visible.map((f, index) => findingKey(f, index)));
  const selected = visible.find(
    (finding, index) => filteredKeys.has(findingKey(finding, index))
      && selectedKey === findingKey(finding, index)
  ) ?? visible[0];

  return {
    report,
    state,
    error,
    statusFilter,
    setStatusFilter,
    planeFilter,
    setPlaneFilter,
    taskQuery,
    setTaskQuery,
    selectedKey,
    setSelectedKey,
    findings,
    planes,
    visible,
    selected,
  };
}

export function findingKey(finding: ReconciliationFinding, index: number): string {
  return `${finding.plane}:${finding.task_urn ?? index}`;
}

export { ALL };
export type ReconciliationData = ReturnType<typeof useReconciliation>;
