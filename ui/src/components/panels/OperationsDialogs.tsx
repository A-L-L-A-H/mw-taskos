import { useT } from "../../i18n";
import { Button } from "@moonwitness/ui/components/button";
import { ConfirmDialog } from "@moonwitness/ui/components/confirm-dialog";
import type { ActiveLeaseRow } from "../../types";
import { leaseTaskCode } from "../operations-helpers";

export function ReapButton({
  staleCount,
  onReapAll,
  onReapOne,
}: {
  readonly staleCount: number;
  readonly onReapAll: () => void;
  readonly onReapOne: () => void;
}) {
  const t = useT();
  const handleClick = () => {
    if (staleCount === 1) onReapOne();
    else onReapAll();
  };
  return (
    <Button size="sm" variant="outline" disabled={staleCount === 0} onClick={handleClick}>{t("legacy.reapExpired")}</Button>
  );
}


export function ReleaseDialog({
  lease,
  onClose,
  onConfirm,
}: {
  readonly lease: ActiveLeaseRow | null;
  readonly onClose: () => void;
  readonly onConfirm: (urn: string) => void;
}) {
  const t = useT();
  const description = lease
    ? `Release the lease held by ${lease.agentRuntime} for ${leaseTaskCode(lease.taskUrn)}?`
    : "";
  return (
    <ConfirmDialog
      open={lease !== null}
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={t("legacy.releaseLease")}
      description={description}
      consequence="The task returns to the ready frontier and another agent may claim it."
      confirmLabel="Release lease"
      destructive
      onConfirm={() => {
        if (lease) onConfirm(lease.taskUrn);
        onClose();
      }}
    />
  );
}
