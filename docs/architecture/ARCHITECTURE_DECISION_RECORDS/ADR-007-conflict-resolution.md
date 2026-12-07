# ADR-007 — Policy-Bounded Conflict Resolution

## Status

accepted

## Context

`reconcilePlan` in `src/reconciliation/index.ts` detects drift across six planes and emits `ReconciliationFinding[]`. Every finding that is not `in_sync` carries a `safe_action`, but no component acts on it. `safe_action: "refresh"` has no executor, `safe_action: "triage"` has no queue, and the `unauthorized` status is declared in `ReconciliationStatus` and counted in the summary yet never emitted by any finding. The `rejectedFields` output of `reconcileTaskPlanes` in `src/core/authority.ts` never reaches `ReconciliationReport`.

Two exit-code behaviours also disagree: `plan-taskos reconcile` exits 2 when the report is not clean, while `plan-taskos sync --target orm --check` exits 0 even when the diff is not clean.

An automatic repair path is needed, but an automatic repair path that guesses is worse than none. Split-authority ownership means the correct repair depends on which plane owns the field, and two classes of drift are destructive if resolved automatically: a tombstone means the authoritative task was removed, and an unknown projection may be a task that another agent created and has not yet committed.

## Decision

Add a resolver at `src/reconciliation/resolver.ts` beside the existing `index.ts`.

**Policy file.** `ResolutionPolicy` declares one strategy group per conflict class and is loaded from `.plan/<plan-id>/resolution-policy.json`, falling back to the repository root and then `~/.plan-taskos/`. `defaults.dryRun` is `true` and `defaults.maxBatch` is `5`. No repair is applied until an operator passes `--apply`.

**Strategy matrix.**

| Conflict class | Strategy | Default | Action |
| --- | --- | --- | --- |
| `git_spec` drift on markdown, taskos_v2, swarm | `gitSpecToProjection` | enabled | re-render projection from git_spec |
| ORM `changed` on git_spec-owned fields | `ormChanged` | disabled | CAS POST `/plan-sync` with `base_rev` |
| ORM `status_drift` on brain-owned fields | `ormStatusDrift` | disabled | refresh Brain metadata only, no ORM push |
| ORM `tombstoned` | `ormTombstone` | disabled, action `triage` | never auto-delete |
| ORM unknown projection | `ormAdded` | disabled, action `triage` | escalate |
| GitHub duplicate managed markers | `githubConflict` | disabled | consolidate, preserve the maintainer note |
| GitHub closed issue with drift | `githubNeedsTriage` | disabled, action `escalate` | reopen or escalate |
| Cross-plane authority violation | `unauthorizedPlane` | disabled | escalate only, never auto-fix |

**Proof trail.** Every applied repair emits a `ResolutionProof` carrying the originating finding, the strategy that fired, before and after hashes, the CAS outcome and a `ProofEnvelope` link when a task was modified. `plan-taskos resolve` prints a `ResolutionReport` with counts of applied, skipped, escalated and errors. Exit codes are 0 when clean, 2 when unresolved escalations or errors remain, and 1 on a usage error.

**Invariant compliance.** The resolver respects the sync invariants:

- I1 — a repair only writes fields owned by the plane that is authoritative for them.
- I2 — ORM writes carry `base_rev`; a stale value yields 409 and the caller must re-pull and re-apply.
- I3 — projection refreshes are not echoed back as authority changes.
- I4 — a repair never writes a dirty Git working tree; `ormChanged` requires a clean tree.
- I5 — tombstones are recorded, not deleted.
- I6 — apply, pull, apply reaches a fixed point.

## Consequences

- Detected drift becomes repairable without hand-editing projections, and every repair carries a hash pair and an envelope link.
- The default posture is conservative: three of eight strategies are enabled, two escalate by construction, and tombstones are never auto-resolved.
- `plan-taskos reconcile` and `plan-taskos sync --check` keep their current exit-code behaviour. The new command carries its own contract rather than changing an existing one, so scripts depending on the old codes are unaffected.
- The `unauthorized` status becomes reachable through the resolver rather than staying a counted but unemitted constant.
- A repair that was applied by an earlier run but produced an inconsistent result is detectable by comparing the before and after hashes in the stored proof.
