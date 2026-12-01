# TaskOS Evolution — Post-Launch Intelligence (Prompt 09)

**Product:** TaskOS (`@moonwitness/plan-taskos`) · **Baseline version:** v1.1.1 · **Created:** 2026-12-02

This directory holds the continuous product evolution system: post-launch health instrumentation, analytics governance, feedback intelligence, and the roadmap machinery that turns real-world signal into prioritized change.

## Document Index

| Document | Purpose | Refresh cadence |
|----------|---------|-----------------|
| [POST_LAUNCH_HEALTH_REPORT.md](POST_LAUNCH_HEALTH_REPORT.md) | Post-release stabilization check: availability, errors, latency, jobs, DB, auth, journeys, integrations vs baseline | Per release + spot-check |
| [PRODUCT_ANALYTICS_SPEC.md](PRODUCT_ANALYTICS_SPEC.md) | Privacy-first, opt-in analytics architecture (SQLite storage, anonymized identity, retention) | Quarterly |
| [EVENT_TAXONOMY.md](EVENT_TAXONOMY.md) | Complete event catalog: name, trigger, properties, context, classification, retention, destination, owner | Quarterly |
| [USER_FEEDBACK_REPORT.md](USER_FEEDBACK_REPORT.md) | Feedback categorized by problem, frequency, severity, segment; bias analysis; action items | Monthly |
| [ADOPTION_AND_RETENTION_REVIEW.md](ADOPTION_AND_RETENTION_REVIEW.md) | Activation, feature adoption, cohort retention, churn risks, with formulas and limitations | Quarterly |
| [UX_CONTINUOUS_IMPROVEMENT.md](UX_CONTINUOUS_IMPROVEMENT.md) | CLI & Observatory UX quality: token drift, a11y, responsive, interaction friction | Quarterly |
| [INCIDENT_POSTMORTEMS/](INCIDENT_POSTMORTEMS/README.md) | Blameless postmortem process, template, and incident log | Per incident |
| [TECHNICAL_HEALTH_REPORT.md](TECHNICAL_HEALTH_REPORT.md) | Dependency health, advisories, build, tests, debt register with scores | Monthly |
| [MAINTENANCE_CALENDAR.md](MAINTENANCE_CALENDAR.md) | Weekly/monthly/quarterly/annual maintenance schedule with SLAs and log | Continuous |
| [EXPERIMENT_BACKLOG.md](EXPERIMENT_BACKLOG.md) | Testable hypotheses with metrics, kill criteria, and ICE scoring | Continuous |
| [PRODUCT_EVOLUTION_ROADMAP.md](PRODUCT_EVOLUTION_ROADMAP.md) | Evidence-gated horizons H1–H3, pillars, non-goals, improvement loop | Quarterly |

## How the Loop Works

1. **Signals** come in (opt-in analytics, GitHub activity, feedback, CI health) — cadence defined in the maintenance calendar.
2. **Reviews** update the standing reports (health, UX, adoption, technical).
3. **Uncertain ideas** become experiments with pre-declared kill criteria.
4. **Validated changes** enter the roadmap horizons, gated by exit criteria.
5. **Shipping** flows through the automated release train; every release gets a health spot-check.

## Governing Constraints

- **Local-first:** zero telemetry by default; analytics strictly opt-in and local (see the analytics spec).
- **Evidence over opinion:** no roadmap change without signal; correlation ≠ causation is documented, not hidden.
- **Blameless:** incidents produce system fixes, never blame; history is appended, never rewritten.
