import { useEffect, useMemo, useRef, useState } from "react";
import type { ObservatoryPlanSnapshot, ProofRow } from "../types";

const ALL_PLANS = "__all__";
const ALL_TASKS = "__all__";

interface ProofDetail {
  readonly taskCode: string;
  readonly envelopeSha256: string;
  readonly recordedAt: string;
  readonly verifyExitCode: number;
  readonly parentProofHashes: readonly string[];
  readonly merkleRoot: string;
  readonly evidence: string;
}

interface ProofRowView {
  readonly taskCode: string;
  readonly planId: string;
  readonly envelopeSha256: string;
  readonly recordedAt: string;
  readonly verifyExitCode: number;
}

interface ProofsResponse {
  readonly planId: string;
  readonly taskCode: string | null;
  readonly proofs: readonly ProofDetail[];
  readonly verification: {
    readonly valid: boolean;
    readonly failedProofs: readonly string[];
    readonly merkleRoot: string;
  };
  readonly counts: { readonly total: number; readonly filtered: number };
}

function safeErrorMessage(text: string, status: number): string {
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

function mapSnapshotProofs(proofs: readonly ProofRow[]): readonly ProofRowView[] {
  return proofs.map((proof) => ({
    taskCode: proof.task_code,
    planId: proof.plan_id,
    envelopeSha256: proof.envelope_sha256,
    recordedAt: proof.recorded_at,
    verifyExitCode: 0,
  }));
}

export function useProofChain(
  proofs: readonly ProofRow[],
  plans: readonly ObservatoryPlanSnapshot[],
  selectedPlan: string | undefined
) {
  const [planFilter, setPlanFilter] = useState<string>(
    selectedPlan && selectedPlan !== ALL_PLANS ? selectedPlan : ALL_PLANS
  );
  const [taskFilter, setTaskFilter] = useState<string>(ALL_TASKS);
  const [data, setData] = useState<ProofsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPlanFilter(selectedPlan && selectedPlan !== ALL_PLANS ? selectedPlan : ALL_PLANS);
    setTaskFilter(ALL_TASKS);
  }, [selectedPlan]);

  const planIds = useMemo(() => {
    const fromPlans = plans.map((p) => p.planId).filter((id) => id !== ALL_PLANS);
    const fromProofs = proofs.map((p) => p.plan_id);
    return [...new Set([...fromPlans, ...fromProofs])].sort((a, b) => a.localeCompare(b));
  }, [plans, proofs]);

  const taskCodes = useMemo(() => {
    const matching = proofs.filter((p) => planFilter === ALL_PLANS || p.plan_id === planFilter);
    return [...new Set(matching.map((p) => p.task_code))].sort((a, b) => a.localeCompare(b));
  }, [proofs, planFilter]);

  useEffect(() => {
    if (planFilter === ALL_PLANS) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ plan_id: planFilter });
    if (taskFilter !== ALL_TASKS) params.set("task_code", taskFilter);
    fetch(`/api/proofs?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const text = await response.text();
        if (!response.ok) throw new Error(safeErrorMessage(text, response.status));
        return JSON.parse(text) as ProofsResponse;
      })
      .then((payload) => setData(payload))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Unable to load proof detail.");
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [planFilter, taskFilter]);

  const rows: readonly (ProofRowView | ProofDetail)[] = planFilter === ALL_PLANS
    ? mapSnapshotProofs(proofs)
    : (data?.proofs ?? []);

  const seenProofsRef = useRef<Set<string>>(new Set());
  const freshProofKeys = useMemo(() => {
    const fresh = new Set<string>();
    for (const proof of rows) {
      const key = `${proof.taskCode}:${proof.envelopeSha256}`;
      if (!seenProofsRef.current.has(key)) fresh.add(key);
    }
    return fresh;
  }, [rows]);

  useEffect(() => {
    for (const proof of rows) {
      seenProofsRef.current.add(`${proof.taskCode}:${proof.envelopeSha256}`);
    }
  }, [rows]);

  return {
    planFilter,
    setPlanFilter,
    taskFilter,
    setTaskFilter,
    planIds,
    taskCodes,
    data,
    loading,
    error,
    rows,
    freshProofKeys,
  };
}

export type ProofChainData = ReturnType<typeof useProofChain>;
export { ALL_PLANS, ALL_TASKS };
export type { ProofDetail, ProofRowView, ProofsResponse };
