# Postmortem: &lt;TITLE&gt;

**Date:** YYYY-MM-DD
**Severity:** SEV1 | SEV2 | SEV3 | SEV4
**Status:** Draft | Mitigated | Resolved
**Report owner:** &lt;name / handle&gt;
**Reviewed by:** &lt;name / handle&gt;

---

## Summary

One paragraph: what happened, who/what was affected, for how long, and current state.

## Timeline (UTC)

| Time | Event | Source |
|------|-------|--------|
| HH:MM | First failure / trigger | CI run / report |
| HH:MM | Detected | &lt;monitor, person, or pipeline&gt; |
| HH:MM | Declared incident | GitHub issue #N |
| HH:MM | Mitigation applied | commit / revert / flag |
| HH:MM | Verified recovered | green run / user confirmation |

## User Impact

- Affected versions: &lt;e.g. v1.1.0&gt;
- Affected surfaces: &lt;CLI, MCP, Observatory, release artifacts&gt;
- Estimated exposure: &lt;downloads, runs, users — or "Unknown, local-first product"&gt;

## Root Cause

The technical cause, stated precisely. Distinguish "proximate cause" (what directly failed) from "underlying cause" (why the system allowed it).

## Contributing Factors

- Systems/processes that allowed the failure to occur or delayed detection.

## Detection Gap

How was it detected, and why not earlier? What signal was missing?

## Response

What we did, in order. Include what worked and what didn't.

## Recovery

How service was restored and how recovery was verified.

## Corrective Actions

| # | Action | Type | Owner | Due | Verification | Status |
|---|--------|------|-------|-----|--------------|--------|
| 1 | &lt;specific change&gt; | Corrective / Preventive | &lt;owner&gt; | YYYY-MM-DD | &lt;PR, CI run, test&gt; | Open |

## Lessons Learned

What we will do differently. One line each.

## Evidence

Links: failing CI runs, commits, issues, PRs, screenshots. Do not alter the originals.
