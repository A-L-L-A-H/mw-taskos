# ADR-001 — ALLAH OS: Income Engine + Conflict Resolution

## Status

accepted

## Context

The ALLAH Enterprise OS covers thirty-plus layers. Two of them have no implementation in this repository.

**Conflict resolution.** `reconcilePlan` in `src/reconciliation/index.ts` already detects drift across six planes — local, markdown, github, orm, swarm and taskos — and emits `ReconciliationFinding[]` with a `safe_action` of `none`, `inspect`, `refresh` or `triage`. Detection is complete; repair does not exist. Every conflict terminates at `needs_triage=true` with no executor, so an operator must resolve each finding by hand. Split-authority ownership is already enforced by `FIELD_AUTHORITY_MAP` in `src/core/authority.ts`, but its `rejectedFields` output never reaches `ReconciliationReport`.

**Income engine.** Nothing in `src/`, `docs/` or `.plan/` mentions income, revenue or monetization. The supporting machinery does exist: RFC 6962 hashing in `src/brain/merkle-dag.ts`, the `proof_ledger` table in the Brain store, and the proof runner that seals envelopes. What is missing is the layer that turns shipped, proven work into an owner-visible record.

The name "Income Engine" is misleading on its own. This repository has no payment provider, no customer and no currency. The layer therefore measures shipped value and proven delivery, and every report must state that revenue is not measured.

## Decision

Build two layers as separate but related areas.

**Conflict resolution** lives at `src/reconciliation/resolver.ts` beside the existing `index.ts`. It consumes `ReconciliationFinding[]` and applies policy-bounded repairs. A `ResolutionPolicy` file controls which strategies are enabled, with `dryRun=true` as the default so no repair is applied until an operator passes `--apply`. Every applied repair emits a `ResolutionProof` carrying before and after hashes, the strategy that fired and a `ProofEnvelope` link. Tombstones and unknown projections are never auto-resolved; they escalate to human triage. All resolution respects sync invariants I1 through I6, including compare-and-swap with a 409 on stale writes and never writing a dirty Git working tree.

**Income engine** lives at `src/income/`. It is read-only with respect to the codebase and writes only its own append-only ledgers into the Brain store. Atom Deploy seals one immutable release atom per exact commit SHA after green CI check-runs and matching proof evidence are observed, and fails closed otherwise. Merkle Craft Ledger chains those atoms through the existing `hashProofLeaf` and `computeMerkleRoot` without reimplementing hashing. Decision Arbitrage stores the chosen option, the alternatives and machine-checkable premises, and flags a decision when a premise no longer holds. Witness Report assembles shipped value, touched files, chain state and measured duration, and emits `revenue.measured=false` and `cost.measured=false`.

Neither layer adds a dependency. Both are exposed through the CLI, and the conflict resolver is also exposed as an MCP tool that is read-only unless write mode is enabled.

## Consequences

- Operators can repair detected drift without hand-editing projections, and every repair is provable.
- The owner gains a record of what shipped, on which SHA, with which proof chain, and which technical decisions still rest on a premise that has since changed.
- Revenue remains unmeasured by design. Any claim of earnings from this layer is false.
- Tamper-evidence is bounded: a coordinated rewrite of the SQLite file is undetectable without an externally anchored root such as a signed tag.
- Durability is bounded: the income tables are not rebuilt by `reindex`, so they are lost if the Brain projection is rebuilt from Git shards.
