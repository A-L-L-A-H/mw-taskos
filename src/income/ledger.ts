/**
 * Income Engine — Merkle Craft Ledger (W1-06).
 *
 * Append-only chain of sealed release atoms. Each row links to the previous
 * atom hash and carries a running RFC 6962 root over every atom leaf up to its
 * sequence. Verification recomputes each leaf from its stored payload, every
 * running root, and every previous link.
 *
 * Hashing is delegated to the existing RFC 6962 helpers — never reimplemented.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { computeMerkleRoot, hashProofLeaf } from "../brain/merkle-dag.js";
import type { ProofEnvelopeDraft } from "../brain/merkle-dag.js";
import { INCOME_SCHEMA_VERSION } from "./types.js";
import type {
  ChainBreak,
  ChainVerification,
  IncomeAtomRow,
  LedgerEntry,
} from "./types.js";

interface LedgerRow {
  readonly seq: number;
  readonly atom_sha256: string;
  readonly prev_atom_sha256: string;
  readonly merkle_root: string;
  readonly payload_json: string;
  readonly recorded_at: string;
}

/**
 * Append a sealed atom to the release ledger.
 *
 * The new row stores the previous row's `atom_sha256` as `prev_atom_sha256`
 * (empty for the first row) and a running `merkle_root` over all atom leaves
 * through this sequence. The atom's canonical payload is copied so the leaf
 * can be recomputed later.
 */
export function appendReleaseAtom(
  store: BrainStorageDriver,
  atom: IncomeAtomRow
): LedgerEntry {
  return store.transactionImmediate((tx) => {
    const last = tx.get<{ atom_sha256: string }>(
      `SELECT atom_sha256 FROM income_release_ledger ORDER BY seq DESC LIMIT 1;`
    );
    const prevAtomSha256 = last?.atom_sha256 ?? "";

    const existing = tx.all<{ atom_sha256: string }>(
      `SELECT atom_sha256 FROM income_release_ledger;`
    );
    const leaves = [...existing.map((row) => row.atom_sha256), atom.atom_sha256];
    const merkleRoot = computeMerkleRoot(leaves);
    const recordedAt = new Date().toISOString();

    const result = tx.run(
      `INSERT INTO income_release_ledger
       (atom_sha256, prev_atom_sha256, merkle_root, payload_json, recorded_at)
       VALUES (?, ?, ?, ?, ?);`,
      atom.atom_sha256,
      prevAtomSha256,
      merkleRoot,
      atom.payload_json,
      recordedAt
    );

    return {
      schema_version: INCOME_SCHEMA_VERSION,
      seq: Number(result.lastInsertRowid),
      atom_sha256: atom.atom_sha256,
      prev_atom_sha256: prevAtomSha256,
      merkle_root: merkleRoot,
      recorded_at: recordedAt,
    };
  });
}

function parsePayload(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Verify the whole release chain in sequence order.
 *
 * For each row: recompute the leaf from `payload_json` and compare it to the
 * stored `atom_sha256` (and confirm that hash exists in `income_atoms`);
 * recompute the running Merkle root over leaves through that row; confirm
 * `prev_atom_sha256` equals the previous row's atom hash (empty for the first
 * row). Every break is reported; the first break's sequence is surfaced.
 */
export function verifyReleaseChain(store: BrainStorageDriver): ChainVerification {
  const rows = store.all<LedgerRow>(
    `SELECT seq, atom_sha256, prev_atom_sha256, merkle_root, payload_json, recorded_at
     FROM income_release_ledger ORDER BY seq ASC;`
  );
  const atomRows = store.all<{ atom_sha256: string }>(
    `SELECT atom_sha256 FROM income_atoms;`
  );
  const knownAtoms = new Set(atomRows.map((row) => row.atom_sha256));

  const breaks: ChainBreak[] = [];
  const leaves: string[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;

    const payload = parsePayload(row.payload_json);
    let leaf: string;
    if (!payload) {
      breaks.push({
        seq: row.seq,
        kind: "leaf_mismatch",
        message: `payload_json for seq ${row.seq} is not a JSON object`,
      });
      leaf = row.atom_sha256;
    } else {
      leaf = hashProofLeaf(payload as unknown as ProofEnvelopeDraft);
      if (leaf !== row.atom_sha256) {
        breaks.push({
          seq: row.seq,
          kind: "leaf_mismatch",
          message: `leaf hash for seq ${row.seq} does not match stored atom_sha256`,
        });
      }
    }

    if (!knownAtoms.has(row.atom_sha256)) {
      breaks.push({
        seq: row.seq,
        kind: "leaf_mismatch",
        message: `atom ${row.atom_sha256} for seq ${row.seq} is missing from income_atoms`,
      });
    }

    leaves.push(leaf);
    const expectedRoot = computeMerkleRoot(leaves);
    if (expectedRoot !== row.merkle_root) {
      breaks.push({
        seq: row.seq,
        kind: "root_mismatch",
        message: `merkle_root for seq ${row.seq} does not match the recomputed root`,
      });
    }

    const expectedPrev = index === 0 ? "" : rows[index - 1]!.atom_sha256;
    if (row.prev_atom_sha256 !== expectedPrev) {
      breaks.push({
        seq: row.seq,
        kind: "prev_link_mismatch",
        message: `prev_atom_sha256 for seq ${row.seq} does not match the previous atom`,
      });
    }
  }

  return {
    valid: breaks.length === 0,
    broken_at_seq: breaks[0]?.seq ?? null,
    breaks,
  };
}
