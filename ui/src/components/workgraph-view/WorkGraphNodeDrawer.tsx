import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import type { ObservatoryTaskRow } from "../../types";
import { BADGE_STYLE, taskStatusVariant } from "./helpers";

const COMMAND_BUTTON_CLASS = "mw-ui-button mw-ui-button--outline mw-ui-button--xs";
const ROW_STYLE = {
  display: "flex",
  gap: "0.35rem",
  flexWrap: "wrap",
  marginBottom: "0.5rem",
} as const;

interface Props {
  readonly node: ObservatoryTaskRow;
  readonly onClose: () => void;
}

function TaskPills({ node }: { node: ObservatoryTaskRow }) {
  const t = useT();
  return (
    <div style={ROW_STYLE}>
      <span className="obs-card-meta">State:</span>
      <Badge variant={taskStatusVariant(node.status)} size="sm">
        {node.status.toUpperCase()}
      </Badge>
      {node.onCriticalPath && <Badge variant="warning" size="sm">{t("legacy.criticalPath")}</Badge>}
      <Badge variant="magenta" size="sm">{node.tier}</Badge>
      {node.ready && <Badge variant="cyan" size="sm">READY</Badge>}
      {node.attempts > 0 && <Badge variant="warning" size="sm">try:{node.attempts}</Badge>}
    </div>
  );
}

function ValueBadges({
  label,
  values,
  empty,
}: {
  label: string;
  values: readonly string[];
  empty: string;
}) {
  return (
    <div style={ROW_STYLE}>
      <span className="obs-card-meta">{label}:</span>
      {values.length === 0 ? (
        <Badge variant="default" size="sm">{empty}</Badge>
      ) : (
        values.map((value, i) => (
          <Badge key={i} variant="default" size="sm" style={BADGE_STYLE}>
            {value}
          </Badge>
        ))
      )}
    </div>
  );
}

export function WorkGraphNodeDrawer({ node, onClose }: Props) {
  const t = useT();
  const verifyCommands = (node.verifyCommands ?? []).map((vc) => vc.cmd);
  const invariants = (node.invariants ?? []).map((inv) => inv.rule);
  return (
    <div
      className="obs-drawer"
      style={{ marginTop: "1rem" }}
      role="region"
      aria-labelledby="workgraph-detail-title"
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "0.5rem",
        }}
      >
        <strong id="workgraph-detail-title" className="obs-code-tag">
          {node.code} · {node.waveId} ({node.risk})
        </strong>
        <Button size="sm" variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
      <div className="obs-card-meta" style={{ marginBottom: "0.35rem" }}>{node.urn}</div>
      <TaskPills node={node} />
      <ValueBadges label={t("legacy.dependsOn")} values={node.dependsOn} empty="Root Task" />
      <ValueBadges label={t("legacy.verifyCommands")} values={verifyCommands} empty="—" />
      <ValueBadges label="Invariants" values={invariants} empty="—" />
      <ValueBadges label={t("legacy.ownerFiles")} values={node.ownerFiles} empty="glob-owned" />
    </div>
  );
}
