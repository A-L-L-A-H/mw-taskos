# ADR-006 — Income Engine: Shipped Value, Not Revenue

## Status

accepted

## Context

The ALLAH Enterprise OS lists an "Income Engine" layer with four named components — Atom Deploy, Merkle Craft Ledger, Decision Arbitrage and Witness Report. The name implies earnings. This repository has no payment provider, no customer, no invoice, no currency and no pricing table. Nothing in the codebase can observe a transaction.

The supporting machinery does exist. `src/brain/merkle-dag.ts` already implements RFC 6962 leaf and node hashing. The Brain store has a `proof_ledger` table that holds sealed proof envelopes with `commit_sha`, `verify_exit_code` and `owner_files_verified`. The proof runner produces those envelopes per task. What does not exist is anything that connects a commit to a check-run, chains releases, or records a decision with its premise.

Recording fake revenue would be worse than recording none: a dashboard that displays a number nobody can audit trains the operator to distrust every other number in it.

## Decision

Build a read-only observation layer at `src/income/`. It observes existing proof, Git and CI evidence and writes only its own append-only ledgers to the Brain store. Four components:

**Atom Deploy.** `sealReleaseAtom` seals one immutable release atom per exact 40- or 64-hex commit SHA. It gathers proof envelopes from `proof_ledger` where `verify_exit_code = 0`, `owner_files_verified` is true and `commit_sha` matches. CI state for that SHA is resolved through `src/income/ci.ts` by calling `gh api repos/<slug>/commits/<sha>/check-runs`, returning `green`, `red`, `pending` or `unavailable`. The gate is fail-closed: `unavailable` is never treated as green, offline runs produce no atom, and an atom with a non-green CI state is never inserted. The atom certifies that a SHA is releasable. This repository contains no deploy executor, so shipping to an environment remains out of scope.

**Merkle Craft Ledger.** Atoms are appended to `income_release_ledger` with `prev_atom_sha256` from the previous row and a running `merkle_root` computed by the existing `computeMerkleRoot` over every atom leaf up to that sequence. Hashing is reused from `src/brain/merkle-dag.ts`; no hashing is reimplemented. `verifyReleaseChain` recomputes each leaf, root and prev link.

**Decision Arbitrage.** `income_decisions` stores the chosen option, the alternatives, the rationale and a list of machine-checkable premises (`file-sha256`, `file-exists`, `task-done`). `recheckDecisionPremises` is read-only: when a premise's current value no longer matches the pinned value, the premise is flagged `changed` and the decision moves to `needs_review`. Superseding inserts a new row carrying `supersedes`; history is never rewritten.

**Witness Report.** `buildWitnessReport` assembles atoms shipped in a time window, the union of touched artifact paths, the ledger root and chain validity, proof count and summed `duration_ms`, plus attention items (decisions needing review, chain breaks, non-green atoms). Every report emits `revenue.measured=false` and `cost.measured=false` with an explicit reason.

The measured quantity is shipped value and proven delivery: commits that shipped, on which SHA, backed by which proof chain, with what duration. That is the whole vocabulary of this layer.

## Consequences

- Every claim this layer makes is auditable against the Brain store. `revenue.measured=false` appears in every report payload, so no consumer can mistake it for earnings.
- The CI gate's fail-closed behaviour means offline or unauthenticated environments record nothing. This is correct: an unobserved CI run is not evidence of anything.
- Tamper-evidence is bounded. Recomputing the RFC 6962 chain detects accidental or partial edits to `income_atoms`, but an actor with write access to the SQLite file can rewrite all rows consistently. Without an externally anchored and signed root — for example a signed git tag — a coordinated rewrite is undetectable.
- Durability is bounded. The income tables are not rebuilt by `reindex`, because `reindex` reconstructs `nodes`, `edges` and `fts_index` from Git shards only. Losing or rebuilding the Brain store loses atoms, ledger entries, decisions and reports. Regenerating a witness report restores its view; the atom history itself is gone.
- The layer uses the synchronous `BrainStorageDriver`. The D1 and Turso async adapters are not wired for these tables, so income is local-SQLite and in-memory only for now.
- Deployment and payment integration are explicitly out of scope. Wiring a real release executor or a currency source means a separate integration, and any report that names a revenue figure without one is false.
