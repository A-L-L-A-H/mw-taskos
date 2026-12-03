# ADR-001 - Release Gate Integrity

## Status

accepted

## Context

The release pipeline (`.github/workflows/release.yml`) is supposed to guarantee that
no version tag is created unless the full CI gate (`verify (ubuntu-24.04)`,
`verify (windows-latest)`, `commitlint`, `security`) is green on the exact commit
being tagged. Two defects prevented that guarantee and caused the release gate to
stall indefinitely.

### Evidence of defect 1 - dispatch guard keyed on check-run *count*

Run `47038327940` ("Release (Bun / Container)", `workflow_dispatch`, head
`b0411e5`) sat in `in_progress` for over 20 minutes and had to be cancelled. Its
log records the exact decision:

```text
Using current HEAD: b0411e5b6daef99d8d5debc4b9a57fa153ed2c45
CI check-runs already present (3); skipping duplicate dispatch.
```

The three check-runs present on that commit were `promote` (skipped), `sync`
(success) and a Dependabot check-run - none of them are CI. Because the guard
tested `.total_count -eq 0`, the presence of *any* check-run suppressed
`gh workflow run ci.yml`. No `verify (ubuntu-24.04)`,
`verify (windows-latest)` or `security` check-run ever existed on `main` HEAD:

```text
TOTAL=7
  release-please | completed | cancelled
  binaries | completed | cancelled
  Dependabot | completed | success
  Dependabot | completed | failure
  Ensure main CI checks pass before tagging | completed | cancelled
  promote | completed | skipped
  sync | completed | success
```

The next step then polled for 1800s for check names that would never appear.

### Evidence of defect 2 - self re-dispatch loop

When the release-please job found no *open* release-please PR it searched for an
already-merged one and re-dispatched `release.yml`. That query is not scoped by
commit, so it matched the *historical* merge (`a8ee3b8`, released as `v1.2.0`):

```text
Release-please PR already merged at a8ee3b8223ac67fe3a852666d8cba919b84984cc, dispatching release workflow...
```

Run `46877112605` started at `2026-12-02T12:02:24Z`, immediately after `v1.2.0`
was published for that very commit, and spawned a chain of identical Release runs
(#27, #28, #29, #33 ...). Each redundant run re-armed the gate and idled for the
full timeout.

## Decision

1. **Key the dispatch guard on the required CI check names**, not on
   `.total_count`. Filter `/commits/{sha}/check-runs` for the exact names the
   release gate waits on; dispatch `ci.yml` only when none are present. Promotion,
   sync and Dependabot check-runs therefore can no longer suppress CI dispatch.
2. **Fail fast when required checks never appear.** `release-await-ci.mjs` gains a
   grace window; if none of the required check names exist after the grace period
   it exits `2` with an actionable message instead of idling for the whole
   timeout. Per-check pending/failure reporting is preserved.
3. **Never re-dispatch for an already released commit.** The re-dispatch branch is
   gated on the tag for the target SHA not existing yet, and the merged-PR lookup
   is scoped to the commit being processed.
4. **Keep the gate strict.** No path may create a tag without green
   `verify (ubuntu-24.04)`, `verify (windows-latest)`, `commitlint` and
   `security`. The fix removes false negatives (CI never dispatched) and false
   positives (unbounded re-dispatch); it never relaxes the gate.

## Consequences

- A promotion to `main` reliably dispatches CI and proceeds as soon as the full
  gate is green, instead of stalling for 30 minutes and failing.
- A commit that is already released terminates the pipeline quietly instead of
  launching redundant Release runs.
- A genuinely missing CI gate now fails in minutes with an explicit message
  naming the absent checks.
- `tests/release-gate-guard.test.ts` locks all three behaviours so the regression
  cannot silently return.
