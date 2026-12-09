import { useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Panel } from "@moonwitness/ui/components/panel";
import "../../styles/reconciliation.css";
import { taskOsFetch } from "../../app-actions";
import { useReconciliation } from "../reconciliation-helpers";
import { ReconciliationFilters } from "../panels/ReconciliationFilters";
import { ReconciliationSummary } from "../panels/ReconciliationSummary";
import { ReconciliationTable } from "../panels/ReconciliationTable";
import { ReconciliationDiff } from "../panels/ReconciliationDiff";
import type { OrmSyncBadgeState, ReconciliationStatus } from "../../types";
import { useT } from "../../i18n";

interface Props {
  readonly planId?: string;
  readonly ormSyncStatus?: OrmSyncBadgeState;
  readonly onOrmSync?: (
    mode: "check" | "apply" | "pull",
    planId?: string,
  ) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
}

import {
  ReconciliationLoading,
  ReconciliationEmpty,
  ReconciliationError,
} from "../panels/ReconciliationStates";

const statuses: readonly ReconciliationStatus[] = [
  "in_sync",
  "missing",
  "added",
  "changed",
  "stale",
  "conflict",
  "unreadable",
  "unauthorized",
];

function OrmSyncToolbar({
  planId,
  ormSyncStatus,
  onOrmSync,
}: Props) {
  const t = useT();
  const [busyMode, setBusyMode] = useState<"check" | "apply" | "pull" | null>(null);
  const [localResult, setLocalResult] = useState<string | null>(null);

  const runMode = async (mode: "check" | "apply" | "pull") => {
    setBusyMode(mode);
    setLocalResult(null);
    try {
      if (onOrmSync) {
        const res = await onOrmSync(mode, planId);
        setLocalResult(res.ok ? `ORM ${mode} completed.` : `ORM ${mode} failed: ${res.error ?? "error"}`);
      } else {
        const response = await taskOsFetch("/api/orm/sync", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode, planId }),
        });
        const data = (await response.json()) as { ok?: boolean; error?: string };
        setLocalResult(
          response.ok && data.ok !== false
            ? `ORM ${mode} completed.`
            : `ORM ${mode} failed: ${data.error ?? response.status}`,
        );
      }
    } catch (err) {
      setLocalResult(`ORM ${mode} failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyMode(null);
    }
  };

  const boardHref = planId
    ? `/board/projects?plan=${encodeURIComponent(planId)}`
    : "/board/projects";

  return (
    <Panel
      title={t("reconciliation.ormTitle")}
      description={t("reconciliation.ormDescription")}
      surface="default"
      frame="line"
      actions={
        <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
          <Button
            size="xs"
            variant="outline"
            disabled={busyMode !== null || !planId}
            onClick={() => void runMode("check")}
          >
            {busyMode === "check" ? t("reconciliation.checking") : t("reconciliation.check")}
          </Button>
          <Button
            size="xs"
            variant="default"
            disabled={busyMode !== null || !planId}
            onClick={() => void runMode("apply")}
          >
            {busyMode === "apply" ? t("reconciliation.applying") : t("reconciliation.apply")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busyMode !== null || !planId}
            onClick={() => void runMode("pull")}
          >
            {busyMode === "pull" ? t("reconciliation.pulling") : t("reconciliation.pull")}
          </Button>
          <a
            href={boardHref}
            target="_blank"
            rel="noreferrer"
            className="obs-code-tag"
            style={{ padding: "0.25rem 0.5rem" }}
          >
            Open Board ↗
          </a>
        </div>
      }
    >
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        <Badge
          variant={
            ormSyncStatus?.state === "in_sync"
              ? "success"
              : ormSyncStatus?.state === "drift"
                ? "warning"
                : ormSyncStatus?.state === "error"
                  ? "destructive"
                  : "default"
          }
          size="sm"
        >
          ORM State: {ormSyncStatus?.state ?? "unchecked"}
        </Badge>
        {ormSyncStatus?.checkedAt && (
          <span className="obs-card-meta">Checked {ormSyncStatus.checkedAt.slice(11, 19)}Z</span>
        )}
        {localResult && (
          <span className="obs-card-meta" role="status">
            {localResult}
          </span>
        )}
      </div>
    </Panel>
  );
}

export function ReconciliationView({ planId, ormSyncStatus, onOrmSync }: Props) {
  const t = useT();
  const rec = useReconciliation(planId);

  return (
    <div className="obs-reconciliation" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <OrmSyncToolbar planId={planId} ormSyncStatus={ormSyncStatus} onOrmSync={onOrmSync} />

      {rec.state === "loading" && <ReconciliationLoading planId={planId} />}
      {rec.state === "error" && <ReconciliationError error={rec.error} />}
      {rec.state === "empty" && <ReconciliationEmpty />}
      {rec.state === "ready" && rec.report && (
        <>
          <ReconciliationSummary report={rec.report} statuses={statuses} />

          <Panel
            title={t("reconciliation.findingsTitle", { visible: rec.visible.length, total: rec.findings.length })}
            description={t("reconciliation.targets", { targets: rec.report.targets.join(", ") })}
            surface="default"
          >
            <ReconciliationFilters
              statuses={statuses}
              planes={rec.planes}
              statusFilter={rec.statusFilter}
              planeFilter={rec.planeFilter}
              taskQuery={rec.taskQuery}
              onStatusChange={rec.setStatusFilter}
              onPlaneChange={rec.setPlaneFilter}
              onTaskChange={rec.setTaskQuery}
            />

            {rec.visible.length === 0 ? (
              <EmptyState
                title={t("reconciliation.emptyTitle")}
                description={t("reconciliation.emptyBody")}
                headingLevel={3}
              />
            ) : (
              <ReconciliationTable
                findings={rec.visible}
                selectedKey={rec.selectedKey}
                onRowClick={rec.setSelectedKey}
              />
            )}
          </Panel>

          {rec.selected && <ReconciliationDiff finding={rec.selected} />}
        </>
      )}
    </div>
  );
}
