import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { ReconciliationFinding } from "../types";

interface Props {
  readonly finding: ReconciliationFinding;
}

export function ReconciliationDiff({ finding }: Props) {
  const hasHashes = Boolean(finding.expected_hash || finding.observed_hash);

  return (
    <Panel
      title={`Inspector · ${finding.task_code ?? finding.task_urn ?? finding.plane}`}
      description={`Authority: ${finding.authority} · safe action: ${finding.safe_action}`}
      surface="default"
      frame="line"
    >
      <div className="obs-recon-inspector">
        <div className="obs-recon-inspector-head">
          <StatusPill variant={finding.status === "in_sync" ? "clean" : finding.needs_triage ? "dirty" : "absent"} size="sm">
            {finding.status}
          </StatusPill>
          <Badge variant={finding.needs_triage ? "warning" : "default"} size="sm">
            {finding.needs_triage ? "needs triage" : "no triage"}
          </Badge>
          <Badge variant="default" size="sm">{finding.plane}</Badge>
        </div>

        <p className="obs-card-title">{finding.message}</p>

        {hasHashes ? (
          <div className="obs-recon-hashes">
            <section aria-label="Expected projection">
              <h4>Expected</h4>
              <code>{finding.expected_hash ?? "not provided"}</code>
            </section>
            <section aria-label="Observed projection">
              <h4>Observed</h4>
              <code>{finding.observed_hash ?? "not provided"}</code>
            </section>
          </div>
        ) : (
          <p className="obs-card-meta">This finding has no expected or observed hash to compare.</p>
        )}

        <dl className="obs-recon-meta">
          <dt>Plane</dt><dd className="obs-mono">{finding.plane}</dd>
          <dt>Plan</dt><dd className="obs-mono">{finding.plan_id}</dd>
          <dt>Task code</dt><dd className="obs-mono">{finding.task_code ?? "—"}</dd>
          <dt>Task URN</dt><dd className="obs-mono">{finding.task_urn ?? "—"}</dd>
          <dt>Source</dt><dd className="obs-mono">{finding.source ?? "—"}</dd>
          <dt>Authority</dt><dd className="obs-mono">{finding.authority}</dd>
          <dt>Safe action</dt><dd className="obs-mono">{finding.safe_action}</dd>
          <dt>Needs triage</dt><dd>{finding.needs_triage ? "yes" : "no"}</dd>
        </dl>

        <p className="obs-card-meta">Inspection is read-only. This view does not apply, sync, or refresh projections.</p>
      </div>
    </Panel>
  );
}
