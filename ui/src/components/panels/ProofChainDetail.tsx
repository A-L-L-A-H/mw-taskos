import { CopyButton } from "@moonwitness/ui/components/copy-button";
import type { ProofDetail, ProofsResponse } from "../proof-chain-helpers";

interface Props {
  readonly data: ProofsResponse;
}

function ProofDetailCard({
  proof,
  merkleRoot,
}: {
  readonly proof: ProofDetail;
  readonly merkleRoot: string;
}) {
  return (
    <details key={proof.envelopeSha256}>
      <summary>
        <span className="obs-mono">{proof.taskCode}</span>
        <span className="obs-proof-hash">{proof.envelopeSha256}</span>
      </summary>
      <dl className="obs-proof-detail-grid">
        <dt>Envelope SHA-256</dt>
        <dd className="obs-proof-hash">{proof.envelopeSha256}</dd>
        <dt>Merkle root (row)</dt>
        <dd className="obs-proof-hash">{proof.merkleRoot}</dd>
        <dt>Chain merkle root</dt>
        <dd className="obs-proof-hash">{merkleRoot}</dd>
        <dt>Verify exit code</dt><dd>{proof.verifyExitCode}</dd>
        <dt>Recorded at</dt><dd className="obs-mono">{proof.recordedAt}</dd>
        <dt>Parent hashes</dt>
        <dd>
          {proof.parentProofHashes.length === 0 ? "none" : proof.parentProofHashes.map((hash) => (
            <div key={hash} className="obs-proof-hash">
              {hash} <CopyButton value={hash} label="Copy" size="xs" />
            </div>
          ))}
        </dd>
        <dt>Redacted evidence</dt>
        <dd><pre className="obs-pre obs-proof-evidence">{proof.evidence}</pre></dd>
      </dl>
    </details>
  );
}

export function ProofChainDetails({ data }: Props) {
  if (data.proofs.length === 0) return null;
  return (
    <div className="obs-proof-details">
      {data.proofs.map((proof) => (
        <ProofDetailCard
          key={proof.envelopeSha256}
          proof={proof}
          merkleRoot={data.verification.merkleRoot}
        />
      ))}
    </div>
  );
}
