import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import type { InlineActionTarget, InlineFlowAction } from "../../app-actions";
import { OperationsAgentCards } from "./OperationsSummary";
import { OperationsStatusBar } from "./OperationsStats";
import { OperationsPanelBody } from "./OperationsPanel";
import { ReapButton, ReleaseDialog } from "./OperationsDialogs";
import type { ActiveLeaseRow } from "../../types";
import type { LeaseFilters } from "../operations-helpers";
import type { OperationsData } from "./OperationsData";

interface Props {
  readonly data: OperationsData;
  readonly filters: LeaseFilters;
  readonly releaseTarget: ActiveLeaseRow | null;
  readonly updateFilter: <K extends keyof LeaseFilters>(key: K, value: LeaseFilters[K]) => void;
  readonly onReap: (taskUrn?: string) => void;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
  readonly onRelease: (lease: ActiveLeaseRow) => void;
  readonly onClose: () => void;
}

export function OperationsShell({
  data,
  filters,
  releaseTarget,
  updateFilter,
  onReap,
  onAction,
  onRelease,
  onClose,
}: Props) {
  const [handoffTarget, setHandoffTarget] = useState<ActiveLeaseRow | null>(null);
  const [toSessionId, setToSessionId] = useState("");
  const [handoffReason, setHandoffReason] = useState("");
  const {
    active,
    stale,
    annotated,
    heartbeats,
    agents,
    ecosystem,
    generatedAt,
    visibleLeases,
    visibleHeartbeats,
    runtimes,
    tiers,
    noData,
  } = data;

  return (
    <div className="obs-operations-view" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title={`Pinjam Crayon & Detak Jantung (${annotated.length} izin, ${heartbeats.length} absen)`}
        description={`Waktu snapshot ${generatedAt}. Crayon ngantuk artinya izin pegang file sudah lewat batas waktu.`}
        surface="default"
        frame="scuffed"
        actions={
          <ReapButton
            staleCount={stale.length}
            onReapAll={onReap}
            onReapOne={() => onRelease(stale[0].lease)}
          />
        }
      >
        <OperationsStatusBar
          activeCount={active.length}
          staleCount={stale.length}
          heartbeatCount={heartbeats.length}
          agentCount={agents.length}
          ecosystemCount={ecosystem.length}
        />
        {handoffTarget && onAction && (
          <form
            className="obs-row"
            style={{ marginBottom: "0.75rem", flexWrap: "wrap", gap: "0.45rem" }}
            onSubmit={(e) => {
              e.preventDefault();
              onAction("handoff", {
                taskUrn: handoffTarget.taskUrn,
                fromSessionId: handoffTarget.sessionId,
                toSessionId: toSessionId.trim() || `handoff-${Date.now()}`,
                reason: handoffReason.trim() || "operations-handoff",
              });
              setHandoffTarget(null);
              setToSessionId("");
              setHandoffReason("");
            }}
          >
            <span className="obs-mono">
              Handoff {handoffTarget.taskUrn} (from {handoffTarget.sessionId})
            </span>
            <Input
              placeholder="Target session ID..."
              value={toSessionId}
              onChange={(e) => setToSessionId(e.target.value)}
              style={{ width: "12rem" }}
            />
            <Input
              placeholder="Reason (optional)"
              value={handoffReason}
              onChange={(e) => setHandoffReason(e.target.value)}
              style={{ width: "13rem" }}
            />
            <Button size="xs" variant="default" type="submit">
              Confirm Handoff
            </Button>
            <Button size="xs" variant="outline" type="button" onClick={() => setHandoffTarget(null)}>
              Cancel
            </Button>
          </form>
        )}
        <OperationsPanelBody
          filters={filters}
          active={active}
          stale={stale}
          visibleLeases={visibleLeases}
          visibleHeartbeats={visibleHeartbeats}
          runtimes={runtimes}
          tiers={tiers}
          noData={noData}
          updateFilter={updateFilter}
          onRelease={onRelease}
          onHandoff={onAction ? (lease) => setHandoffTarget(lease) : undefined}
          onStaleCard={onRelease}
        />
      </Panel>

      <Panel
        title={`Detected agent processes (${agents.length}) and ecosystem (${ecosystem.length})`}
        description="Runtime detection from the live workspace. Counts come from the snapshot."
        surface="default"
        frame="line"
      >
        <OperationsAgentCards agents={agents} ecosystem={ecosystem} />
      </Panel>

      <ReleaseDialog lease={releaseTarget} onClose={onClose} onConfirm={onReap} />
    </div>
  );
}
