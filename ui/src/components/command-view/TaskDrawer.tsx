import { useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import type { InlineActionTarget, InlineFlowAction } from "../../app-actions";
import { useT } from "../../i18n";
import type { ActiveLeaseRow, ObservatoryTaskRow, SwarmMemberRow } from "../../types";

interface Props {
  readonly task: ObservatoryTaskRow;
  readonly leases?: readonly ActiveLeaseRow[];
  readonly swarmMembers?: readonly SwarmMemberRow[];
  readonly busy?: boolean;
  readonly onAction?: (action: InlineFlowAction, target: InlineActionTarget) => void;
  readonly onClose: () => void;
  readonly onJumpToWorkGraph?: () => void;
}

export function TaskDrawer({
  task,
  leases = [],
  swarmMembers = [],
  busy = false,
  onAction,
  onClose,
  onJumpToWorkGraph,
}: Props) {
  const t = useT();
  const isGithub = task.source === "github";
  const [handoffTarget, setHandoffTarget] = useState("");
  const activeLease = leases.find((l) => l.taskUrn === task.urn);
  const activeMember = swarmMembers.find(
    (m) => m.state !== "killed" && (m.task_urn === task.urn || m.task_code === task.code),
  );
  const memberName = activeMember?.name;

  return (
    <div
      id={`drawer-${task.urn}`}
      className="obs-drawer"
      role="region"
      aria-labelledby={`drawer-title-${task.urn}`}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: "0.65rem",
          marginBottom: "0.45rem",
        }}
      >
        <div>
          <strong id={`drawer-title-${task.urn}`} className="obs-code-tag">
            {task.code} · {task.waveId} ({task.risk})
          </strong>
          <div style={{ fontWeight: 700, fontSize: "0.95rem", marginTop: "0.2rem" }}>
            {task.title}
          </div>
        </div>
        <div style={{ display: "flex", gap: "0.35rem", alignItems: "center", flexWrap: "wrap" }}>
          {task.githubUrl ? (
            <a
              href={task.githubUrl}
              target="_blank"
              rel="noreferrer"
              className="obs-gh-link"
              style={{ marginLeft: 0, padding: "0.24rem 0.5rem" }}
            >
              {t("workboard.openIssue")}
            </a>
          ) : null}
          {onJumpToWorkGraph ? (
            <Button size="xs" variant="outline" onClick={onJumpToWorkGraph}>
              WorkGraph
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={onClose}>
            {t("app.close")}
          </Button>
        </div>
      </div>

      <div className="obs-card-meta" style={{ marginBottom: "0.45rem" }}>
        {task.urn}
      </div>

      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.55rem" }}>
        <Badge variant={isGithub ? "magenta" : "cyan"} size="sm">
          {isGithub ? "GitHub Issue" : `Plan: ${task.planId}`}
        </Badge>
        <Badge variant={task.status === "done" ? "success" : "default"} size="sm">
          {task.status} · {task.deliveryStage}
        </Badge>
        <Badge variant="default" size="sm">
          tier: {task.tier}
        </Badge>
        {task.workspaceName && (
          <Badge variant="default" size="sm">
            {t("taskDrawer.workspaceBadge", { name: task.workspaceName })}
          </Badge>
        )}
        {task.githubAccount && (
          <Badge variant="cyan" size="sm">
            @{task.githubAccount}
          </Badge>
        )}
        {task.hasConflict && (
          <Badge variant="warning" size="sm">
            {t("taskDrawer.conflictBadge", { kinds: task.conflictKinds?.join(", ") || "metadata_mismatch" })}
          </Badge>
        )}
        {(task.duplicateCount ?? 0) > 1 && (
          <Badge variant="default" size="sm">
            {t("taskDrawer.duplicateBadge", { count: task.duplicateCount ?? 0 })}
          </Badge>
        )}
      </div>

      {onAction && !isGithub && (
        <div
          className="obs-drawer-actions"
          role="group"
          aria-label={t("legacy.taskInlineControls")}
          style={{
            display: "flex",
            gap: "0.4rem",
            flexWrap: "wrap",
            alignItems: "center",
            marginBottom: "0.65rem",
            padding: "0.45rem 0.55rem",
            border: "1px dashed var(--mw-border-subtle, #475569)",
            borderRadius: "6px",
          }}
        >
          {memberName && (
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() =>
                onAction("kill", {
                  memberName,
                  taskCode: task.code,
                  taskUrn: task.urn,
                })
              }
            >
              Kill @{memberName}
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() =>
              onAction("restart", {
                memberName: memberName ?? `worker-${task.code}`,
                taskCode: task.code,
                taskUrn: task.urn,
                runtime: activeMember?.runtime ?? activeLease?.agentRuntime,
              })
            }
          >
            Restart / Spawn
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() =>
              onAction("escalate", {
                memberName,
                taskCode: task.code,
                taskUrn: task.urn,
              })
            }
          >
            Escalate
          </Button>
          {activeLease && (
            <>
              <Input
                value={handoffTarget}
                onChange={(e) => setHandoffTarget(e.target.value)}
                placeholder={t("legacy.targetSessionId")}
                aria-label={t("legacy.handoffTargetSessionId")}
                style={{ width: "11rem", height: "1.7rem", fontSize: "0.75rem" }}
              />
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  onAction("handoff", {
                    taskUrn: task.urn,
                    taskCode: task.code,
                    fromSessionId: activeLease.sessionId,
                    toSessionId: handoffTarget.trim() || `handoff-${task.code}-${Date.now()}`,
                  });
                  setHandoffTarget("");
                }}
              >
                Handoff
              </Button>
              <Button
                size="xs"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  onAction("reap", {
                    taskUrn: task.urn,
                    taskCode: task.code,
                  })
                }
              >{t("legacy.reapLease")}</Button>
            </>
          )}
        </div>
      )}

      {task.acceptanceCriteria.length > 0 && (
        <div style={{ marginBottom: "0.55rem" }}>
          <div className="obs-card-meta" style={{ fontWeight: 700, marginBottom: "0.2rem" }}>
            {t("taskDrawer.criteriaLabel")}
          </div>
          <ul style={{ margin: 0, paddingLeft: "1.15rem", fontSize: "0.78rem", lineHeight: 1.45 }}>
            {task.acceptanceCriteria.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {task.verifyCommands.length > 0 && (
        <div style={{ marginBottom: "0.55rem" }}>
          <div className="obs-card-meta" style={{ fontWeight: 700, marginBottom: "0.2rem" }}>
            {t("taskDrawer.verifyLabel")}
          </div>
          <pre className="obs-pre">{task.verifyCommands.map((v) => v.cmd).join("\n")}</pre>
        </div>
      )}

      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.45rem" }}>
        <span className="obs-card-meta">{t("taskDrawer.dependsOnLabel")}</span>
        {task.dependsOn.length === 0 ? (
          <Badge variant="cyan" size="sm">{t("legacy.rootTask")}</Badge>
        ) : (
          task.dependsOn.map((dep) => (
            <Badge key={dep} variant="default" size="sm">
              {dep}
            </Badge>
          ))
        )}
      </div>

      {task.ownerFiles.length > 0 && (
        <div>
          <div className="obs-card-meta" style={{ fontWeight: 700, marginBottom: "0.2rem" }}>
            {isGithub ? "URL Referensi:" : "Garis Batas File (ownerFiles):"}
          </div>
          <pre className="obs-pre">{task.ownerFiles.join("\n")}</pre>
        </div>
      )}
    </div>
  );
}
