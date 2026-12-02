import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import type { ObservatoryTaskRow } from "../../types";

interface Props {
  readonly task: ObservatoryTaskRow;
  readonly onClose: () => void;
  readonly onJumpToWorkGraph?: () => void;
}

export function TaskDrawer({ task, onClose, onJumpToWorkGraph }: Props) {
  const isGithub = task.source === "github";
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
              Buka Issue di GitHub ↗
            </a>
          ) : null}
          {onJumpToWorkGraph ? (
            <Button size="xs" variant="outline" onClick={onJumpToWorkGraph}>
              WorkGraph
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={onClose}>
            Tutup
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
            kelas: {task.workspaceName}
          </Badge>
        )}
        {task.githubAccount && (
          <Badge variant="cyan" size="sm">
            @{task.githubAccount}
          </Badge>
        )}
        {task.hasConflict && (
          <Badge variant="warning" size="sm">
            Konflik: {task.conflictKinds?.join(", ") || "metadata_mismatch"}
          </Badge>
        )}
        {(task.duplicateCount ?? 0) > 1 && (
          <Badge variant="default" size="sm">
            duplikat URN: {task.duplicateCount} sumber
          </Badge>
        )}
      </div>

      {task.acceptanceCriteria.length > 0 && (
        <div style={{ marginBottom: "0.55rem" }}>
          <div className="obs-card-meta" style={{ fontWeight: 700, marginBottom: "0.2rem" }}>
            Kriteria / Label:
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
            Perintah Verifikasi:
          </div>
          <pre className="obs-pre">{task.verifyCommands.map((v) => v.cmd).join("\n")}</pre>
        </div>
      )}

      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.45rem" }}>
        <span className="obs-card-meta">Depends on:</span>
        {task.dependsOn.length === 0 ? (
          <Badge variant="cyan" size="sm">
            Root Task
          </Badge>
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
