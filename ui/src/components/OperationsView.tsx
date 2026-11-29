import { useMemo, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { ConfirmDialog } from "@moonwitness/ui/components/confirm-dialog";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { KanbanBoard, type KanbanColumn } from "@moonwitness/ui/components/kanban-board";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusBar } from "@moonwitness/ui/components/status-bar";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@moonwitness/ui/components/table";
import type { ActiveLeaseRow, DetectedProcessAgent, HeartbeatRow, ObservatorySnapshot } from "../types";
import {
  annotateLeases,
  distinctRuntimes,
  distinctTiers,
  EMPTY_LEASE_FILTERS,
  filterHeartbeats,
  filterLeases,
  formatLeaseTime,
  leaseTaskCode,
  type LeaseFilters,
} from "./operations-helpers";

interface Props {
  readonly snapshot: ObservatorySnapshot | null;
  readonly onReap: (taskUrn?: string) => void;
}

export function OperationsView({ snapshot, onReap }: Props) {
  const [filters, setFilters] = useState<LeaseFilters>(EMPTY_LEASE_FILTERS);
  const [releaseTarget, setReleaseTarget] = useState<ActiveLeaseRow | null>(null);

  const leases = snapshot?.leases ?? [];
  const heartbeats = snapshot?.heartbeats ?? [];
  const agents = snapshot?.detectedAgents ?? [];
  const ecosystem = snapshot?.agentEcosystem ?? [];
  const generatedAt = snapshot?.generatedAt ?? new Date().toISOString();
  const snapshotTime = Date.parse(generatedAt);

  const annotated = useMemo(() => annotateLeases(leases, snapshotTime), [leases, snapshotTime]);
  const visibleLeases = useMemo(() => filterLeases(annotated, filters), [annotated, filters]);
  const visibleHeartbeats = useMemo(
    () => filterHeartbeats(heartbeats, filters.task, filters.runtime),
    [heartbeats, filters.task, filters.runtime]
  );
  const runtimes = useMemo(() => distinctRuntimes(leases, heartbeats, agents), [leases, heartbeats, agents]);
  const tiers = useMemo(() => distinctTiers(leases), [leases]);

  const active = annotated.filter((entry) => entry.status === "active");
  const stale = annotated.filter((entry) => entry.status === "stale");

  const columns: KanbanColumn[] = [
    {
      id: "active",
      title: "Active leases",
      count: active.length,
      cards: active.map(({ lease }) => ({
        id: `active:${lease.taskUrn}`,
        title: leaseTaskCode(lease.taskUrn),
        detail: `${lease.agentRuntime} · ${lease.modelTier} · expires ${formatLeaseTime(lease.expiresAt)}`,
      })),
      emptyState: "No active leases.",
    },
    {
      id: "stale",
      title: "Stale leases",
      count: stale.length,
      cards: stale.map(({ lease }) => ({
        id: `stale:${lease.taskUrn}`,
        title: leaseTaskCode(lease.taskUrn),
        detail: `${lease.agentRuntime} · expired ${formatLeaseTime(lease.expiresAt)}`,
      })),
      emptyState: "No stale leases.",
    },
    {
      id: "heartbeats",
      title: "Heartbeats",
      count: visibleHeartbeats.length,
      cards: visibleHeartbeats.slice(0, 20).map((hb) => ({
        id: `hb:${hb.heartbeat_id}`,
        title: leaseTaskCode(hb.task_urn),
        detail: `${hb.agent_runtime} · ${hb.status} · ${hb.recorded_at.slice(11, 19)}Z`,
      })),
      emptyState: "No matching heartbeats.",
    },
  ];

  const handleCardAction = (cardId: string, columnId: string) => {
    if (columnId === "stale" && cardId.startsWith("stale:")) {
      const urn = cardId.slice("stale:".length);
      const lease = stale.find((entry) => entry.lease.taskUrn === urn)?.lease;
      if (lease) setReleaseTarget(lease);
    }
  };

  const updateFilter = <K extends keyof LeaseFilters>(key: K, value: LeaseFilters[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const noData = leases.length === 0 && heartbeats.length === 0;

  return (
    <div className="obs-operations-view" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title={`Lease and Agent Operations (${annotated.length} leases, ${heartbeats.length} heartbeats)`}
        description={`Snapshot time ${generatedAt}. Stale means expiresAt is before the snapshot time.`}
        surface="default"
        frame="scuffed"
        actions={
          <Button size="sm" variant="outline" disabled={stale.length === 0} onClick={() => {
            if (stale.length === 1) setReleaseTarget(stale[0].lease);
            else onReap();
          }}>
            Reap expired
          </Button>
        }
      >
        <StatusBar
          steps={[
            { id: "active", label: "Active", state: "active", count: active.length },
            { id: "stale", label: "Stale", state: stale.length > 0 ? "active" : "done", count: stale.length },
            { id: "heartbeats", label: "Heartbeats", state: "done", count: heartbeats.length },
            { id: "agents", label: "Agents", state: "done", count: agents.length + ecosystem.length },
          ]}
        />

        <div className="obs-ops-filters" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", margin: "1rem 0" }}>
          <label className="obs-mono" htmlFor="ops-runtime">Runtime</label>
          <select id="ops-runtime" className="obs-select" value={filters.runtime} onChange={(e) => updateFilter("runtime", e.target.value)}>
            <option value="all">All</option>
            {runtimes.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <label className="obs-mono" htmlFor="ops-tier">Tier</label>
          <select id="ops-tier" className="obs-select" value={filters.tier} onChange={(e) => updateFilter("tier", e.target.value)}>
            <option value="all">All</option>
            {tiers.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <label className="obs-mono" htmlFor="ops-task">Task</label>
          <input id="ops-task" className="obs-input" value={filters.task} onChange={(e) => updateFilter("task", e.target.value)} placeholder="task code or URN" />
          <label className="obs-mono" htmlFor="ops-status">Status</label>
          <select id="ops-status" className="obs-select" value={filters.status} onChange={(e) => updateFilter("status", e.target.value as LeaseFilters["status"])}>
            <option value="all">All</option>
            <option value="active">Active</option>
            <option value="stale">Stale</option>
          </select>
        </div>

        {noData ? (
          <EmptyState
            title="No lease or heartbeat data"
            description="The daemon has not recorded any active lease or heartbeat for this workspace."
            headingLevel={3}
          />
        ) : (
          <>
            <KanbanBoard columns={columns} onCardAction={handleCardAction} aria-label="Lease and heartbeat lanes" />

            <div style={{ marginTop: "1rem" }}>
              <Table scrollLabel="Filtered lease table" density="compact">
                <TableHead>
                  <TableRow>
                    <TableHeader>Task</TableHeader>
                    <TableHeader>Runtime</TableHeader>
                    <TableHeader>Model tier</TableHeader>
                    <TableHeader>Acquired</TableHeader>
                    <TableHeader>Expires</TableHeader>
                    <TableHeader>Status</TableHeader>
                    <TableHeader>Action</TableHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {visibleLeases.map(({ lease, status }) => (
                    <TableRow key={`${lease.taskUrn}:${lease.sessionId}`}>
                      <TableCell className="obs-mono">{leaseTaskCode(lease.taskUrn)}</TableCell>
                      <TableCell>{lease.agentRuntime}</TableCell>
                      <TableCell>{lease.modelTier}</TableCell>
                      <TableCell className="obs-mono">{formatLeaseTime(lease.acquiredAt)}</TableCell>
                      <TableCell className="obs-mono">{formatLeaseTime(lease.expiresAt)}</TableCell>
                      <TableCell>
                        <StatusPill variant={status === "stale" ? "dirty" : "live"} size="sm" pulse={status === "active"}>
                          {status.toUpperCase()}
                        </StatusPill>
                      </TableCell>
                      <TableCell>
                        <Button size="xs" variant="outline" onClick={() => setReleaseTarget(lease)}>Release</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {visibleLeases.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7}>No leases match the current filters.</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Panel>

      <Panel
        title={`Detected agent processes (${agents.length}) and ecosystem (${ecosystem.length})`}
        description="Runtime detection from the live workspace. Counts come from the snapshot."
        surface="default"
        frame="line"
      >
        {agents.length === 0 && ecosystem.length === 0 ? (
          <EmptyState title="No agents detected" description="No local agent process or ecosystem entry is available." headingLevel={3} />
        ) : (
          <div className="obs-grid-3">
            {ecosystem.map((entry) => (
              <div key={entry.id} className="obs-agent-card" data-installed={entry.installed} data-running={entry.running}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>{entry.name}</strong>
                  <StatusPill variant={entry.running ? "live" : entry.installed ? "ready" : "absent"} size="sm" pulse={entry.running}>
                    {entry.running ? `RUNNING (${entry.processCount})` : entry.installed ? "INSTALLED" : "ABSENT"}
                  </StatusPill>
                </div>
                <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                  <Badge variant={entry.skillSynced ? "success" : "default"} size="sm">skill:{entry.skillSynced ? "ok" : "-"}</Badge>
                  <Badge variant={entry.steeringSynced ? "success" : "default"} size="sm">steering:{entry.steeringSynced ? "ok" : "-"}</Badge>
                  <Badge variant={entry.mcpConfigured ? "success" : "default"} size="sm">mcp:{entry.mcpConfigured ? "ok" : "-"}</Badge>
                </div>
              </div>
            ))}
            {agents.map((agent: DetectedProcessAgent) => (
              <div key={agent.id} className="obs-agent-card" data-running>
                <strong>{agent.name}</strong>
                <Badge variant="cyan" size="sm">{agent.processCount} process(es)</Badge>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={releaseTarget !== null}
        onOpenChange={(open) => { if (!open) setReleaseTarget(null); }}
        title="Release lease"
        description={releaseTarget ? `Release the lease held by ${releaseTarget.agentRuntime} for ${leaseTaskCode(releaseTarget.taskUrn)}?` : ""}
        consequence="The task returns to the ready frontier and another agent may claim it."
        confirmLabel="Release lease"
        destructive
        onConfirm={() => {
          if (releaseTarget) onReap(releaseTarget.taskUrn);
          setReleaseTarget(null);
        }}
      />
    </div>
  );
}
