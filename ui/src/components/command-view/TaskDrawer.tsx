import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import type { ObservatoryTaskRow } from "../../types";

interface Props {
  readonly task: ObservatoryTaskRow;
  readonly onClose: () => void;
  readonly onJumpToWorkGraph?: () => void;
}

export function TaskDrawer({ task, onClose, onJumpToWorkGraph }: Props) {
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
          alignItems: "center",
          gap: "0.5rem",
          marginBottom: "0.45rem",
        }}
      >
        <strong id={`drawer-title-${task.urn}`} className="obs-code-tag">
          {task.code} · {task.waveId} ({task.risk})
        </strong>
        <div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
          {onJumpToWorkGraph ? (
            <Button size="xs" variant="outline" onClick={onJumpToWorkGraph}>
              WorkGraph
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
      <div className="obs-card-meta" style={{ marginBottom: "0.35rem" }}>{task.urn}</div>
      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginBottom: "0.4rem" }}>
        <span className="obs-card-meta">Depends on:</span>
        {task.dependsOn.length === 0 ? (
          <Badge variant="cyan" size="sm">Root Task</Badge>
        ) : (
          task.dependsOn.map((dep) => <Badge key={dep} variant="default" size="sm">{dep}</Badge>)
        )}
      </div>
      <pre className="obs-pre">{task.ownerFiles.join("\n")}</pre>
    </div>
  );
}
