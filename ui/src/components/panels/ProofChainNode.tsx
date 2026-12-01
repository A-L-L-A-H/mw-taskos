import { CopyButton } from "@moonwitness/ui/components/copy-button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@moonwitness/ui/components/table";
import type { ProofDetail, ProofRowView } from "../proof-chain-helpers";

interface Props {
  readonly rows: readonly (ProofRowView | ProofDetail)[];
  readonly freshProofKeys: ReadonlySet<string>;
}

const CLEAN = { variant: "clean", label: "verified" } as const;

function verifyLabel(exitCode: number) {
  return exitCode === 0 ? CLEAN : ({ variant: "dirty", label: `exit ${exitCode}` } as const);
}

function ProofChainNode({
  proof,
  fresh,
}: {
  readonly proof: ProofRowView | ProofDetail;
  readonly fresh: boolean;
}) {
  const fullHash = proof.envelopeSha256;
  const verification = verifyLabel(proof.verifyExitCode);
  return (
    <TableRow
      key={`${proof.taskCode}:${fullHash}:${proof.recordedAt}`}
      data-sealed={proof.envelopeSha256 ? "true" : "false"}
      data-fresh={fresh ? "true" : "false"}
    >
      <TableCell className="obs-mono">{proof.taskCode}</TableCell>
      <TableCell className="obs-proof-hash" title={fullHash}>{fullHash}</TableCell>
      <TableCell>
        <StatusPill variant={verification.variant} size="sm">
          {verification.label}
        </StatusPill>
      </TableCell>
      <TableCell className="obs-mono">{proof.recordedAt.slice(0, 19)}Z</TableCell>
      <TableCell>
        <CopyButton value={fullHash} label="Copy hash" size="xs" />
      </TableCell>
    </TableRow>
  );
}

export function ProofChainTable({ rows, freshProofKeys }: Props) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No proofs match the filters"
        description="A proof is sealed only after a task passes its verify gate."
        headingLevel={3}
      />
    );
  }
  return (
    <Table scrollLabel="Proof envelopes" density="compact">
      <TableHead>
        <TableRow>
          <TableHeader>Task</TableHeader>
          <TableHeader>Envelope hash</TableHeader>
          <TableHeader>Verify</TableHeader>
          <TableHeader>Recorded</TableHeader>
          <TableHeader>Copy</TableHeader>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((proof) => (
          <ProofChainNode
            key={proof.envelopeSha256}
            proof={proof}
            fresh={freshProofKeys.has(`${proof.taskCode}:${proof.envelopeSha256}`)}
          />
        ))}
      </TableBody>
    </Table>
  );
}
