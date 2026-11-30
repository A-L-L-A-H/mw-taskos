import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { ErrorState } from "@moonwitness/ui/components/error-state";
import { Panel } from "@moonwitness/ui/components/panel";

export function ReconciliationLoading({ planId }: { readonly planId: string | undefined }) {
  return (
    <Panel title="Reconciliation" description="Read-only projection check" surface="default">
      <p className="obs-card-meta" role="status">Reading projections for {planId}...</p>
    </Panel>
  );
}

export function ReconciliationError({ error }: { readonly error: string | null }) {
  return (
    <ErrorState
      title="Reconciliation unavailable"
      description={error ?? "The read-only check could not be completed."}
    />
  );
}

export function ReconciliationEmpty() {
  return (
    <Panel title="Reconciliation" description="Read-only projection check" surface="default">
      <EmptyState
        title="Select a plan"
        description="Choose one plan to compare its canonical specification with projections."
        headingLevel={3}
      />
    </Panel>
  );
}
