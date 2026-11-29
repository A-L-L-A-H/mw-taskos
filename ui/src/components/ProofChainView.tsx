import { useEffect, useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { CopyButton } from "@moonwitness/ui/components/copy-button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { SelectField } from "@moonwitness/ui/components/select-field";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@moonwitness/ui/components/table";
import type { ObservatoryPlanSnapshot, ProofRow } from "../types";
import "./../styles/proof-chain.css";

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

interface Props {
  readonly proofs: readonly ProofRow[];
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly selectedPlan: string | undefined;
}

const ALL_PLANS = "__all__";
const ALL_TASKS = "__all__";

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

function verifyLabel(exitCode: number): { variant: "clean" | "dirty"; label: string } {
  return exitCode === 0 ? { variant: "clean", label: "verified" } : { variant: "dirty", label: `exit ${exitCode}` };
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

export function ProofChainView({ proofs, plans, selectedPlan }: Props) {
  const [planFilter, setPlanFilter] = useState<string>(selectedPlan && selectedPlan !== ALL_PLANS ? selectedPlan : ALL_PLANS);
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

  return (
    <div className="obs-proof-chain" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={`Proof Chain Explorer (${rows.length} shown)`}
        description="Read-only DAG-Merkle proof detail from /api/proofs. Select a plan to load verified envelopes."
        surface="default"
        frame="scuffed"
      >
        <div className="obs-proof-filters">
          <label className="obs-mono" htmlFor="proof-plan">Plan</label>
          <SelectField id="proof-plan" controlSize="sm" value={planFilter} onChange={(e) => setPlanFilter(e.target.value)}>
            <option value={ALL_PLANS}>All plans (snapshot summary)</option>
            {planIds.map((id) => <option key={id} value={id}>{id}</option>)}
          </SelectField>
          <label className="obs-mono" htmlFor="proof-task">Task</label>
          <SelectField
            id="proof-task"
            controlSize="sm"
            value={taskFilter}
            disabled={planFilter === ALL_PLANS}
            onChange={(e) => setTaskFilter(e.target.value)}
          >
            <option value={ALL_TASKS}>All tasks</option>
            {taskCodes.map((code) => <option key={code} value={code}>{code}</option>)}
          </SelectField>
          {planFilter !== ALL_PLANS && data && (
            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
              <Badge variant={data.verification.valid ? "success" : "destructive"} size="sm">
                chain {data.verification.valid ? "valid" : "invalid"}
              </Badge>
              <Badge variant="default" size="sm">{data.counts.filtered}/{data.counts.total} proofs</Badge>
            </div>
          )}
        </div>

        {error && <ErrorState title="Proof detail failed" description={error} />}

        {rows.length === 0 ? (
          <EmptyState
            title="No proofs match the filters"
            description="A proof is sealed only after a task passes its verify gate."
            headingLevel={3}
          />
        ) : (
          <Table scrollLabel="Proof envelopes" density="compact">
            <TableHead>
              <TableRow>
                <TableHeader>Task</TableHeader>
                <TableHeader>Envelope hash</TableHeader>
                <TableHeader>Verify</TableHeader>
                <TableHeader>Recorded</TableHeader>
                <TableHeader>Copy</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((proof) => {
                const fullHash = proof.envelopeSha256;
                const exitCode = proof.verifyExitCode;
                const verification = verifyLabel(exitCode);
                return (
                  <TableRow key={`${proof.taskCode}:${proof.envelopeSha256}:${proof.recordedAt}`}>
                    <TableCell className="obs-mono">{proof.taskCode}</TableCell>
                    <TableCell className="obs-proof-hash" title={fullHash}>{fullHash}</TableCell>
                    <TableCell>
                      <StatusPill variant={verification.variant} size="sm">{verification.label}</StatusPill>
                    </TableCell>
                    <TableCell className="obs-mono">{proof.recordedAt.slice(0, 19)}Z</TableCell>
                    <TableCell><CopyButton value={fullHash} label="Copy hash" size="xs" /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>

      {data && data.proofs.length > 0 && (
        <Panel
          title="Envelope detail"
          description="Allowlisted fields only. Raw evidence is redacted server-side before it reaches this view."
          surface="default"
          frame="line"
        >
          <div className="obs-proof-details">
            {data.proofs.map((proof) => (
              <details key={proof.envelopeSha256}>
                <summary>
                  <span className="obs-mono">{proof.taskCode}</span>
                  <span className="obs-proof-hash">{proof.envelopeSha256}</span>
                </summary>
                <dl className="obs-proof-detail-grid">
                  <dt>Envelope SHA-256</dt><dd className="obs-proof-hash">{proof.envelopeSha256}</dd>
                  <dt>Merkle root (row)</dt><dd className="obs-proof-hash">{proof.merkleRoot}</dd>
                  <dt>Chain merkle root</dt><dd className="obs-proof-hash">{data.verification.merkleRoot}</dd>
                  <dt>Verify exit code</dt><dd>{proof.verifyExitCode}</dd>
                  <dt>Recorded at</dt><dd className="obs-mono">{proof.recordedAt}</dd>
                  <dt>Parent hashes</dt>
                  <dd>
                    {proof.parentProofHashes.length === 0 ? "none" : proof.parentProofHashes.map((hash) => (
                      <div key={hash} className="obs-proof-hash">
                        {hash} <CopyButton value={hash} label="Copy" size="xs" />
                      </div>
                    ))}
                  </dd>
                  <dt>Redacted evidence</dt><dd><pre className="obs-pre obs-proof-evidence">{proof.evidence}</pre></dd>
                </dl>
              </details>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
