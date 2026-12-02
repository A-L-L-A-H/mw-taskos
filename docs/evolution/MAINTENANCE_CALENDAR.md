# Maintenance Calendar

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version at creation:** v1.1.1
**Created:** 2026-12-02
**Review cadence:** Monthly health, quarterly deep review

---

## Purpose

Recurring, low-ceremony maintenance to keep TaskOS healthy without heroics. Each item lists owner, cadence, trigger, and the verification that closes it. Items are done in the open: each recurring task closes with a commit, issue, or report — never a silent no-op.

## Recurring Schedule

### Weekly

| Task | Owner | Trigger | Verification |
|------|-------|---------|--------------|
| Triage new issues (bug/feature/incident labels + severity) | Product Eng | New issue | All new issues labeled within 7 days |
| Check CI health on `dev` + `main` (last 10 runs, failures, `action_required` states) | Release Eng | Monday | Note in weekly log; incident if SEV2+ |
| Review Dependabot PRs (approve/merge or close with reason) | Product Eng | Monday | No Dependabot PR older than 7 days |
| Verify release artifacts still downloadable (latest release) | Release Eng | Friday | Spot-check release page + checksums |

### Monthly

| Task | Owner | Trigger | Verification |
|------|-------|---------|--------------|
| **Technical Health Report** refresh | Product Eng | 1st of month | `docs/evolution/TECHNICAL_HEALTH_REPORT.md` updated (re-verify signals, don't copy forward) |
| Dependency review: new majors available? advisories against lockfile? | Product Eng | 1st of month | Section updated in health report; update PRs if needed |
| Security advisory scan (GHSA/OSV against `bun.lock`) | Release Eng | 1st of month | Scan output attached; remediation plan if findings |
| Review open incidents/postmortem actions due this month | Product Eng | 1st of month | Due actions verified or re-dated with reason |
| Check tag/branch ruleset configuration still matches automation | Release Eng | 15th of month | Config diff reviewed; drift documented |

### Quarterly

| Task | Owner | Trigger | Verification |
|------|-------|---------|--------------|
| **Product Evolution Roadmap** refresh | Product Eng | Jan/Apr/Jul/Oct | `docs/evolution/PRODUCT_EVOLUTION_ROADMAP.md` updated |
| UX & Design Quality review (visual consistency, a11y, token drift, CLI friction) | Product Eng | Quarterly | `docs/evolution/UX_CONTINUOUS_IMPROVEMENT.md` updated |
| Adoption & retention review | Product Eng | Quarterly | `docs/evolution/ADOPTION_AND_RETENTION_REVIEW.md` updated |
| Event taxonomy audit (naming, properties, retention compliance) | Product Eng | Quarterly | `docs/evolution/EVENT_TAXONOMY.md` reviewed; changes versioned |
| Restore/backup drill: fresh clone → install binary → init → next → verify → complete | Release Eng | Quarterly | Drill log entry with pass/fail |
| Node LTS window check: engines range still supported? | Release Eng | Quarterly | Health report section updated |

### Annually

| Task | Owner | Trigger | Verification |
|------|-------|---------|--------------|
| Full data retention & privacy review (analytics opt-in policy, stored data classes) | Product Eng | January | `docs/evolution/PRODUCT_ANALYTICS_SPEC.md` reviewed |
| License & compliance review | Product Eng | January | Any license changes documented |
| Disaster recovery tabletop (what if repo/registry lost?) | Release Eng | January | Written tabletop exercise with lessons |

## Event-Driven (Not Scheduled)

| Event | Task |
|-------|------|
| New CVE against a dependency | Advisory scan → remediation PR within severity-based SLA: critical 48h, high 7d, medium 30d |
| Node major release | Evaluate engines range; widen or bump with compatibility tests |
| Incident (SEV1/SEV2) | Postmortem per `INCIDENT_POSTMORTEMS/README.md` within 48h/72h |
| Release shipped | Post-launch health spot-check (pipeline green, artifacts present) within 24h |
| Deprecation of an integration (e.g. schema registry) | Migration note + version bump per `docs/architecture/MIGRATION_STRATEGY.md` |

## SLA Summary

| Severity | Response | Resolution target |
|----------|----------|-------------------|
| SEV1 | Immediate | 24h mitigation |
| SEV2 | Same day | 72h |
| SEV3 | Next business day | 2 weeks |
| SEV4 | As convenient | Best effort |

## Maintenance Log

| Date | Task | Result | Evidence |
|------|------|--------|----------|
| 2026-12-02 | Initial calendar created; Prompt 09 reports consolidated into `docs/evolution/` | ✅ Done | This commit |
| 2026-12-02 | Postmortems written for 2026-12-01 release incidents | ✅ Done | `INCIDENT_POSTMORTEMS/` |
| 2026-12-02 | Autonomous release train: post-merge self-dispatch + `action_required` auto-approval | ✅ Done | Commit `ci(release): make release train fully autonomous`; `tests/release-automation.test.ts`; `docs/release/DEVOPS_READINESS.md` |

> Append entries; never rewrite history.
