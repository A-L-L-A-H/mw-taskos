import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { useT } from "../../i18n";

export function ReconciliationLoading({ planId }: { readonly planId: string | undefined }) {
  const t = useT();
  return (
    <Panel title={t("reconciliation.title")} description={t("reconciliation.subtitle")} surface="default">
      <p className="obs-card-meta" role="status">{t("reconciliation.reading", { planId: planId ?? "—" })}</p>
    </Panel>
  );
}

export function ReconciliationError({ error }: { readonly error: string | null }) {
  const t = useT();
  return (
    <ErrorState
      title={t("reconciliation.unavailable")}
      description={error ?? t("reconciliation.checkFailed")}
    />
  );
}

export function ReconciliationEmpty() {
  const t = useT();
  return (
    <Panel title={t("reconciliation.title")} description={t("reconciliation.subtitle")} surface="default">
      <EmptyState
        title={t("reconciliation.selectPlan")}
        description={t("reconciliation.selectPlanHint")}
        headingLevel={3}
      />
    </Panel>
  );
}
