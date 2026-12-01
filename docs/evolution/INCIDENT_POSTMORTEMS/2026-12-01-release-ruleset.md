# Postmortem: Release v1.1.0 blocked by tag ruleset enforcement

**Date:** 2026-12-01
**Severity:** SEV3 (release delay, no user data impact)
**Status:** Resolved
**Report owner:** Release Engineering
**Reviewed by:** —

---

## Summary

The v1.1.0 release workflow failed immediately after tag creation because the GitHub tag ruleset had `do_not_enforce_on_create: false`, which required manual approval for every newly created tag. The ruleset was updated to `do_not_enforce_on_create: true`, and v1.1.1 subsequently released cleanly with all artifacts.

## Timeline (UTC)

| Time | Event | Source |
|------|-------|--------|
| ~2026-12-01T19:00 | Release workflow triggered after tag push | Actions run |
| ~19:05 | Workflow blocked: ruleset awaiting approval | Actions run status |
| ~19:10 | Detected during release monitoring | Manual check |
| ~19:15 | Declared incident (informal, SEV3) | — |
| ~19:20 | Ruleset updated via GitHub API: `do_not_enforce_on_create: true` | API call |
| 2026-12-01T21:49:16Z | v1.1.1 released successfully, all artifacts verified | Release page |

## User Impact

- Affected versions: v1.1.0 (delayed, superseded by v1.1.1)
- Affected surfaces: Release artifacts, GHCR images
- Estimated exposure: No end-user impact — release was delayed, not shipped broken.

## Root Cause

**Proximate:** Tag ruleset enforced on create, blocking automated tag pushes from release-please flows.

**Underlying:** Ruleset was configured before the release automation existed; no pre-flight check validated ruleset state against the automation's requirements.

## Contributing Factors

- No automated validation of repository ruleset configuration before release.
- Release automation and branch/tag protection evolved independently.

## Detection Gap

Detected only by manual observation during the release. No alert existed for "release workflow blocked/awaiting approval" states.

## Response

Updated the ruleset setting via the GitHub API and re-ran the release. Worked as intended; recovery took ~30 minutes end to end.

## Recovery

v1.1.1 released at 2026-12-01T21:49:16Z with 4 platform binaries, container images, SBOM, and SHA256SUMS — verified in `POST_LAUNCH_HEALTH_REPORT.md`.

## Corrective Actions

| # | Action | Type | Owner | Due | Verification | Status |
|---|--------|------|-------|-----|--------------|--------|
| 1 | Keep `do_not_enforce_on_create: true` documented in `docs/release/DEPLOYMENT_GUIDE.md` | Preventive | Release Eng | Done | Doc merged | ✅ Done |
| 2 | Release monitoring checklist includes "workflow not in action_required state" | Corrective | Release Eng | 2026-12-05 | Checklist updated | ✅ Done |

## Lessons Learned

- Protection rules must be validated against automation requirements, not just security goals.
- Release monitoring should treat "stuck awaiting approval" as a failure signal, not silence.

## Evidence

- Release v1.1.1: https://github.com/A-L-L-A-H/mw-taskos/releases
- Post-launch health report (this repo, `POST_LAUNCH_HEALTH_REPORT.md`)
