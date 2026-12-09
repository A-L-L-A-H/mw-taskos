import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { ReconciliationFinding } from "../../types";

interface Props {
  readonly finding: ReconciliationFinding;
}

function statusVariant(finding: ReconciliationFinding) {
  if (finding.status === "in_sync") return "clean";
  return finding.needs_triage ? "dirty" : "absent";
}

function HashComparison({ finding }: Props) {
  const t = useT();
  const hasHashes = Boolean(finding.expected_hash || finding.observed_hash);
  if (!hasHashes) {
    return <p className="obs-card-meta">{t("legacy.thisFindingHasNoExpectedOr")}</p>;
  }
  return (
    <div className="obs-recon-hashes">
      <section aria-label={t("legacy.expectedProjection")}>
        <h4>Expected</h4>
        <code>{finding.expected_hash ?? "not provided"}</code>
      </section>
      <section aria-label={t("legacy.observedProjection")}>
        <h4>Observed</h4>
        <code>{finding.observed_hash ?? "not provided"}</code>
      </section>
    </div>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="obs-mono">{value}</dd>
    </>
  );
}

function triageLabelText(needsTriage: boolean): string {
  return needsTriage ? "yes" : "no";
}

function FindingMeta({ finding }: Props) {
  const t = useT();
  return (
    <dl className="obs-recon-meta">
      <MetaRow label="Plane" value={finding.plane} />
      <MetaRow label="Plan" value={finding.plan_id} />
      <MetaRow label={t("legacy.taskCode")} value={finding.task_code ?? "—"} />
      <MetaRow label={t("legacy.taskUrn")} value={finding.task_urn ?? "—"} />
      <MetaRow label="Source" value={finding.source ?? "—"} />
      <MetaRow label="Authority" value={finding.authority} />
      <MetaRow label={t("legacy.safeAction")} value={finding.safe_action} />
      <MetaRow label={t("legacy.needsTriage")} value={triageLabelText(finding.needs_triage)} />
    </dl>
  );
}

function FindingHead({ finding }: Props) {
  const t = useT();
  const triageVariant = finding.needs_triage ? "warning" : "default";
  const triageLabel = finding.needs_triage ? "needs triage" : "no triage";
  return (
    <div className="obs-recon-inspector-head">
      <StatusPill variant={statusVariant(finding)} size="sm">{finding.status}</StatusPill>
      <Badge variant={triageVariant} size="sm">{triageLabel}</Badge>
      <Badge variant="default" size="sm">{finding.plane}</Badge>
    </div>
  );
}

export function ReconciliationDiff({ finding }: Props) {
  return (
    <Panel
      title={`Inspector · ${finding.task_code ?? finding.task_urn ?? finding.plane}`}
      description={`Authority: ${finding.authority} · safe action: ${finding.safe_action}`}
      surface="default"
      frame="line"
    >
      <div className="obs-recon-inspector">
        <FindingHead finding={finding} />
        <p className="obs-card-title">{finding.message}</p>
        <HashComparison finding={finding} />
        <FindingMeta finding={finding} />
        <p className="obs-card-meta">
          Inspection is read-only. This view does not apply, sync, or refresh projections.
        </p>
      </div>
    </Panel>
  );
}
