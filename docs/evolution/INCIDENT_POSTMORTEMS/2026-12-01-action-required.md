# Postmortem: Release-please PR #21 CI stuck in `action_required`

**Date:** 2026-12-01
**Severity:** SEV3 (automation stall, no user impact)
**Status:** Resolved
**Report owner:** Release Engineering
**Reviewed by:** —

---

## Summary

Release-please opened PR #21 to bump the package version, but its required CI check landed in `action_required` state — the run needed manual approval because the workflow was triggered by a first-time contributor / fork-style context per repository policy. The pending run was approved via the GitHub API, CI went green, and the PR merged, unblocking the release train.

## Timeline (UTC)

| Time | Event | Source |
|------|-------|--------|
| ~2026-12-01T21:00 | Release-please opened PR #21 | PR |
| ~21:05 | CI check reported `action_required` | PR checks |
| ~21:15 | Detected during release train monitoring | Manual check |
| ~21:20 | Pending run approved via GitHub API | API call |
| ~21:40 | CI green, PR auto-merge enabled | PR checks |
| 2026-12-01T21:49:16Z | Release v1.1.1 shipped | Release page |

## User Impact

- Affected versions: none shipped broken.
- Affected surfaces: CI/CD automation (release train delay ~40 min).
- Estimated exposure: None for end users.

## Root Cause

**Proximate:** CI run sat in `action_required` awaiting approval due to first-run approval policy for the triggering actor/context.

**Underlying:** Automation identities (release-please bot) were not in the pre-approved list, so their runs required manual approval — incompatible with fully automated auto-release.

## Contributing Factors

- No pre-flight validation that the release-please actor is exempt from manual approval.
- Auto-release goal ("auto release, auto PR, auto merge") relied on CI passing without a plan for approval-gated runs.

## Detection Gap

Detected manually. The release monitor did not alert on `action_required` (distinct from "in progress" or "queued").

## Response

Approved the pending run via the GitHub API. Effective; automation resumed unattended afterward.

## Recovery

PR #21 merged, dev → main promotion completed, v1.1.1 released and verified.

## Corrective Actions

| # | Action | Type | Owner | Due | Verification | Status |
|---|--------|------|-------|-----|--------------|--------|
| 1 | Add `action_required` detection to release monitoring checklist | Corrective | Release Eng | 2026-12-05 | Checklist updated | ✅ Done |
| 2 | Document approval policy for automation actors in `docs/release/DEVOPS_READINESS.md` | Preventive | Release Eng | 2026-12-05 | Doc merged | ✅ Done |

## Lessons Learned

- Full automation must account for approval-gates as a first-class failure mode.
- `action_required` is a distinct, actionable state — monitor it explicitly.

## Evidence

- PR #21 and its checks: https://github.com/A-L-L-A-H/mw-taskos/pull/21
- Release v1.1.1: https://github.com/A-L-L-A-H/mw-taskos/releases
