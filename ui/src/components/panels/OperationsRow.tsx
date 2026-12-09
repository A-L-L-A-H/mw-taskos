import { useT } from "../../i18n";
import { Button } from "@moonwitness/ui/components/button";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@moonwitness/ui/components/table";
import type { ActiveLeaseRow, HeartbeatRow } from "../../types";
import {
  formatLeaseTime,
  leaseTaskCode,
  type LeaseWithStatus,
} from "../operations-helpers";

interface Props {
  readonly active: readonly LeaseWithStatus[];
  readonly stale: readonly LeaseWithStatus[];
  readonly heartbeats: readonly HeartbeatRow[];
}

function activeCard(entry: LeaseWithStatus) {
  const { lease } = entry;
  return {
    id: `active:${lease.taskUrn}`,
    title: leaseTaskCode(lease.taskUrn),
    detail: `${lease.agentRuntime} · ${lease.modelTier} · expires ${formatLeaseTime(lease.expiresAt)}`,
  };
}

function staleCard(entry: LeaseWithStatus) {
  const { lease } = entry;
  return {
    id: `stale:${lease.taskUrn}`,
    title: leaseTaskCode(lease.taskUrn),
    detail: `${lease.agentRuntime} · expired ${formatLeaseTime(lease.expiresAt)}`,
  };
}

function heartbeatCard(hb: HeartbeatRow) {
  return {
    id: `hb:${hb.heartbeat_id}`,
    title: leaseTaskCode(hb.task_urn),
    detail: `${hb.agent_runtime} · ${hb.status} · ${hb.recorded_at.slice(11, 19)}Z`,
  };
}

export function buildLeaseColumns({ active, stale, heartbeats }: Props) {
  return [
    {
      id: "active",
      title: "Active leases",
      count: active.length,
      cards: active.map(activeCard),
      emptyState: "No active leases.",
    },
    {
      id: "stale",
      title: "Stale leases",
      count: stale.length,
      cards: stale.map(staleCard),
      emptyState: "No stale leases.",
    },
    {
      id: "heartbeats",
      title: "Heartbeats",
      count: heartbeats.length,
      cards: heartbeats.slice(0, 20).map(heartbeatCard),
      emptyState: "No matching heartbeats.",
    },
  ];
}

export function findStaleLease(
  cardId: string,
  columnId: string,
  stale: readonly LeaseWithStatus[]
): ActiveLeaseRow | undefined {
  if (columnId !== "stale" || !cardId.startsWith("stale:")) return undefined;
  const urn = cardId.slice("stale:".length);
  return stale.find((entry) => entry.lease.taskUrn === urn)?.lease;
}

interface LeaseTableProps {
  readonly rows: readonly LeaseWithStatus[];
  readonly onRelease: (lease: ActiveLeaseRow) => void;
  readonly onHandoff?: (lease: ActiveLeaseRow) => void;
}

export function OperationsLeaseTable({ rows, onRelease, onHandoff }: LeaseTableProps) {
  const t = useT();
  return (
    <div style={{ marginTop: "1rem" }}>
      <Table scrollLabel="Filtered lease table" density="compact">
        <TableHead>
          <TableRow>
            <TableHeader>Task</TableHeader>
            <TableHeader>Runtime</TableHeader>
            <TableHeader>{t("legacy.modelTier")}</TableHeader>
            <TableHeader>Acquired</TableHeader>
            <TableHeader>Expires</TableHeader>
            <TableHeader>Status</TableHeader>
            <TableHeader>Action</TableHeader>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map(({ lease, status }) => (
            <TableRow key={`${lease.taskUrn}:${lease.sessionId}`}>
              <TableCell className="obs-mono">{leaseTaskCode(lease.taskUrn)}</TableCell>
              <TableCell>{lease.agentRuntime}</TableCell>
              <TableCell>{lease.modelTier}</TableCell>
              <TableCell className="obs-mono">{formatLeaseTime(lease.acquiredAt)}</TableCell>
              <TableCell className="obs-mono">{formatLeaseTime(lease.expiresAt)}</TableCell>
              <TableCell>
                <StatusCell status={status} />
              </TableCell>
              <TableCell>
                <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap" }}>
                  {onHandoff && (
                    <Button size="xs" variant="outline" onClick={() => onHandoff(lease)}>Handoff</Button>
                  )}
                  <Button size="xs" variant="outline" onClick={() => onRelease(lease)}>Release</Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={7}>{t("legacy.noLeasesMatchTheCurrentFilters")}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function StatusCell({ status }: { readonly status: string }) {
  return (
    <StatusPill
      variant={status === "stale" ? "dirty" : "live"}
      size="sm"
      pulse={status === "active"}
    >
      {status.toUpperCase()}
    </StatusPill>
  );
}

