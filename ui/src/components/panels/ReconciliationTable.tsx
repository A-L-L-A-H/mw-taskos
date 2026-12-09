import { useT } from "../../i18n";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@moonwitness/ui/components/table";
import type { ReconciliationFinding } from "../../types";
import { findingKey } from "../reconciliation-helpers";

interface Props {
  readonly findings: readonly ReconciliationFinding[];
  readonly selectedKey: string | null;
  readonly onRowClick: (key: string) => void;
}

function FindingRow({
  finding,
  index,
  isSelected,
  onClick,
}: {
  readonly finding: ReconciliationFinding;
  readonly index: number;
  readonly isSelected: boolean;
  readonly onClick: () => void;
}) {
  const t = useT();
  const key = findingKey(finding, index);
  const variant = finding.status === "in_sync"
    ? "clean"
    : finding.needs_triage
      ? "dirty"
      : "absent";
  return (
    <TableRow
      key={key}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      aria-selected={isSelected}
      className="obs-recon-row"
    >
      <TableCell>
        <StatusPill variant={variant} size="sm">{finding.status}</StatusPill>
      </TableCell>
      <TableCell className="obs-mono">{finding.plane}</TableCell>
      <TableCell className="obs-mono">{finding.task_code ?? finding.task_urn ?? "—"}</TableCell>
      <TableCell className="obs-mono">{finding.authority}</TableCell>
      <TableCell>{finding.needs_triage ? "yes" : "no"}</TableCell>
      <TableCell className="obs-mono">{finding.safe_action}</TableCell>
    </TableRow>
  );
}

export function ReconciliationTable({ findings, selectedKey, onRowClick }: Props) {
  const t = useT();
  return (
    <Table scrollLabel="Reconciliation findings" density="compact">
      <TableHead>
        <TableRow>
          <TableHeader>Status</TableHeader>
          <TableHeader>Plane</TableHeader>
          <TableHeader>Task</TableHeader>
          <TableHeader>Authority</TableHeader>
          <TableHeader>Triage</TableHeader>
          <TableHeader>{t("legacy.safeAction")}</TableHeader>
        </TableRow>
      </TableHead>
      <TableBody>
        {findings.map((finding, index) => (
          <FindingRow
            key={findingKey(finding, index)}
            finding={finding}
            index={index}
            isSelected={selectedKey === findingKey(finding, index)}
            onClick={() => onRowClick(findingKey(finding, index))}
          />
        ))}
      </TableBody>
    </Table>
  );
}