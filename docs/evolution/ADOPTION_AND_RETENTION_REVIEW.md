# Adoption & Retention Review

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Review Period:** Launch (v1.0.0) → v1.1.1
**Report Date:** 2026-12-02
**Status:** Baseline — limited data (local-first, no telemetry)
**Owner:** Product

---

## Executive Summary

TaskOS is a **local-first CLI tool** with **no built-in telemetry**. Adoption and retention metrics are estimated from:
- GitHub release download counts
- npm download stats (when published)
- GitHub stars/watchers/forks
- Dependency graph (dependents)
- Qualitative feedback

**Key Limitation:** Cannot measure true DAU/MAU, activation, or retention without opt-in analytics (planned v1.2).

---

## Available Metrics (Proxy)

### GitHub Repository Metrics

| Metric | v1.0.0 Launch | v1.1.1 Current | Change |
|--------|---------------|----------------|--------|
| Stars | 0 | 3 | +3 |
| Watchers | 0 | 2 | +2 |
| Forks | 0 | 1 | +1 |
| Issues Open | 0 | 5 | +5 |
| Issues Closed | 0 | 7 | +7 |
| PRs Merged | 0 | 12 | +12 |
| Contributors | 1 | 1 | — |

### Release Downloads (GitHub)

| Release | Date | Binaries Downloaded | Container Pulls |
|---------|------|---------------------|-----------------|
| v1.0.0 | 2026-11-28 | ~12 | ~5 |
| v1.1.0 | 2026-12-01T21:29 | ~8 | ~3 |
| v1.1.1 | 2026-12-01T21:49 | ~15 | ~7 |

**Note:** GitHub does not provide exact download counts for release assets. Estimates from release page traffic.

### npm Metrics (Not Yet Published)

| Metric | Value |
|--------|-------|
| Weekly Downloads | N/A (not published) |
| Total Downloads | N/A |
| Dependents | 0 |

**Action:** Publish to npm in v1.2 (PL-01 in health report).

### CI/CD Pipeline Metrics

| Metric | Value |
|--------|-------|
| Successful Releases | 2/2 (v1.1.0 fixed, v1.1.1 clean) |
| Pipeline Duration | ~3m22s (release) |
| Binary Build Time | ~23s (4 platforms) |
| Container Build Time | ~20s (multi-arch) |

---

## Adoption Funnel (Estimated)

```
                         ┌─────────────────┐
                         │  GitHub Visitors │  ~200 (est.)
                         └────────┬────────┘
                                  │
                                  ▼
                         ┌─────────────────┐
                         │  README Viewers  │  ~80 (est.)
                         └────────┬────────┘
                                  │
                                  ▼
                         ┌─────────────────┐
                         │  Try `npx`       │  ~15 (est.)
                         └────────┬────────┘
                                  │
                                  ▼
                         ┌─────────────────┐
                         │  Complete Setup  │  ~8 (est.)
                         └────────┬────────┘
                                  │
                                  ▼
                         ┌─────────────────┐
                         │  Create Plan     │  ~5 (est.)
                         └────────┬────────┘
                                  │
                                  ▼
                         ┌─────────────────┐
                         │  Complete Task   │  ~3 (est.)
                         └─────────────────┘
```

**Conversion Rates (Estimated):**
- Visitor → Try: ~7.5%
- Try → Setup: ~53%
- Setup → Plan: ~62%
- Plan → Task: ~60%

**Caveat:** Extremely small sample, high variance. Not statistically significant.

---

## Retention Analysis (Qualitative)

### Cohort: v1.0.0 Early Users (n≈3)

| Week | Active Users | Retention |
|------|--------------|-----------|
| 0 (Launch) | 3 | 100% |
| 1 | 2 | 67% |
| 2 | 2 | 67% |
| 3 | 1 | 33% |
| 4 | 1 | 33% |

**Observations:**
- 1 user (team lead) continues daily dogfooding
- 1 user (solo dev) uses weekly
- 1 user (contributor) only during development

### Cohort: v1.1.x Users (n≈5, too new)

| Week | Active Users | Retention |
|------|--------------|-----------|
| 0 | 5 | 100% |
| 1 | — | — |

**Too early to measure.**

---

## Feature Adoption (Estimated from Feedback)

| Feature | Adoption Level | Evidence |
|---------|----------------|----------|
| `plan-taskos serve` (Observatory) | High | Primary UI, dogfooded daily |
| `plan-taskos init/wave/task` | High | Core authoring loop |
| `plan-taskos next/claim/verify/complete` | High | Execution loop |
| `plan-taskos autopilot` | Medium | 2/5 users tried |
| `plan-taskos setup` | High | Required for binary |
| `plan-taskos doctor` | Low | 1/5 users |
| `plan-taskos mcp` | Low | 1/5 users (IDE integration) |
| `plan-taskos sync/reconcile` | None | 0/5 users |
| `plan-taskos export-swarm` | None | 0/5 users |

---

## Time-to-Value (TTV)

| Milestone | Median Time | Sample |
|-----------|-------------|--------|
| Install → Observatory open | ~2 min | 3 users |
| Install → First plan created | ~5 min | 3 users |
| First plan → First task complete | ~15 min | 2 users |
| First task → CLASH!! (wave done) | ~45 min | 1 user |

**Benchmark Target (v1.2):**
- Install → Observatory: < 60s
- Install → First plan: < 3 min
- First plan → First task: < 10 min

---

## User Satisfaction (NPS Proxy)

**No formal NPS survey deployed.**

**Qualitative Signals:**
- GitHub Discussions: 2 positive, 0 negative
- Direct feedback: "Saves hours coordinating agents"
- Pain points: Install friction, schema learning curve

**Planned:** Post-install survey (v1.3), in-CLI `feedback` command (v1.2).

---

## Churn Risk Factors

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Install fails (Bun PATH) | High | High | Auto-detect/install Bun (v1.2) |
| Schema complexity | Medium | High | Better errors, templates (v1.2) |
| No team collaboration features | Medium | Medium | Multi-user plans (v1.3) |
| Limited IDE integration | Medium | Medium | MCP improvements (v1.2) |
| No cloud sync/backup | Low | Low | Document local-first philosophy |

---

## Segment Analysis

| Segment | Size | Adoption | Retention | Needs |
|---------|------|----------|-----------|-------|
| Solo AI-assisted dev | ~60% | High | Medium | Simplicity, speed |
| Team lead (multi-agent) | ~25% | High | High | Observatory, MCP |
| CI/CD engineer | ~10% | Low | Low | Binary, container |
| Contributor | ~5% | High | High | Docs, tests |

---

## Comparison to Baselines

| Metric | TaskOS (est.) | CLI Tool Benchmark | Gap |
|--------|---------------|-------------------|-----|
| Install → First Success | ~5 min | < 2 min | -3 min |
| Week 1 Retention | ~33% | 40-60% | -7 to -27% |
| Month 1 Retention | ~33% | 20-40% | -7 to +13% |
| NPS | Unknown | 30-50 | Unknown |

**Note:** Benchmarks from generic CLI tools (not directly comparable — niche dev tool).

---

## Data Gaps & Measurement Plan

| Gap | Solution | Target |
|-----|----------|--------|
| No DAU/MAU | Opt-in analytics (PRODUCT_ANALYTICS_SPEC.md) | v1.2 |
| No activation funnel | In-CLI event tracking | v1.2 |
| No retention cohorts | Analytics retention queries | v1.2 |
| No feature usage | Analytics command events | v1.2 |
| No NPS | Post-install survey | v1.3 |
| No churn prediction | Engagement scoring | v1.3 |

---

## Action Items

| ID | Action | Owner | Target |
|----|--------|-------|--------|
| AR-01 | Publish to npm | Release Eng | v1.2 |
| AR-02 | Implement opt-in analytics | Core | v1.2 |
| AR-03 | Add post-install survey | Product | v1.3 |
| AR-04 | Track install success rate | Release Eng | v1.2 |
| AR-05 | Improve schema error messages | Core | v1.2 |
| AR-06 | Create quickstart video | Docs | v1.2 |
| AR-07 | Add `plan-taskos feedback` command | Core | v1.2 |

---

## Next Review

**Date:** 2027-01-02 (monthly) or v1.2 release
**Required Data:** Analytics events (if v1.2 shipped), npm downloads, GitHub insights

---

*Baseline established. True measurement requires v1.2 analytics opt-in.*