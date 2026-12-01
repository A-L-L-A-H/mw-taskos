# Experiment Backlog

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Created:** 2026-12-02
**Policy:** Evidence before opinion — every hypothesis is cheap to state, expensive to assume

---

## 1. Purpose

A queue of testable product hypotheses. Each experiment must define: hypothesis, success metric, method, cost, risk, and a kill criterion. Nothing graduates from backlog to roadmap without a completed experiment or a strong evidence substitute (adoption data, feedback triangulation).

Because TaskOS is **local-first with no telemetry by default**, experiments rely on: opt-in anonymous analytics (see `PRODUCT_ANALYTICS_SPEC.md`), GitHub signals (downloads, issues, stars), direct user interviews, and in-repository instrumentation (CI benchmarks). Small sample sizes are a known limitation — experiments are directional, not causal proof.

## 2. Scoring Model

Prioritization: `ICE` (Impact × Confidence × Ease), each 1–5.

- **Impact:** How much this could move the core metric (activation/retention/reliability)
- **Confidence:** Strength of evidence the hypothesis is true
- **Ease:** How cheap to run given local-first constraints

## 3. Backlog

### Tier 1 — Next up (high score, low cost)

| ID | Hypothesis | Metric | Method | Cost | Risk | Kill criterion | ICE |
|----|-----------|--------|--------|------|------|----------------|-----|
| EXP-01 | Adding `--json` machine-readable output to `next`/`claim`/`verify`/`complete` increases agent-harness adoption | % of usage via JSON mode (opt-in analytics proxy: issue requests) | Implement flag, track GitHub issue requests + opt-in event | S | Low | <5 requests in 60 days, no measurable usage shift | 4×2×4 = 32 |
| EXP-02 | A `doctor` command (env check: Node version, bun, SQLite access, schema sync) reduces onboarding friction reports | Onboarding-related issues on GitHub | Add command; monitor issue categories 60 days | S | Low | No change in onboarding issue rate | 4×3×4 = 48 |
| EXP-03 | Interactive `init` wizard with crayon-themed prompts increases activation (init → first task completed) | Activation funnel in opt-in analytics + qualitative feedback | Build wizard behind flag; A/B not possible locally — sequential release comparison | M | Medium (confounds: release timing) | Activation doesn't improve in next release cycle | 4×2×3 = 24 |
| EXP-04 | Publishing to npm registry (currently binaries+GHCR only) unlocks a distinct installer segment | Weekly npm downloads, issue type mix | Publish package, measure 30 days | S | Low | <100 weekly downloads after 30 days and no new issue categories | 3×4×5 = 60 |

### Tier 2 — Validated interest, awaiting capacity

| ID | Hypothesis | Metric | Method | Cost | Risk | Kill criterion | ICE |
|----|-----------|--------|--------|------|------|----------------|-----|
| EXP-05 | Opt-in crash reporting (local file dump, user-chooses-to-share) surfaces runtime errors CI can't see | # of actionable crash reports | Build local crash dump; count voluntarily shared reports | M | Medium (privacy must be airtight) | <5 shared reports in 90 days, or privacy concerns dominate feedback | 3×2×3 = 18 |
| EXP-06 | DAG visualization in Observatory (beyond list view) increases time-in-UI and plan comprehension | Session length in opt-in analytics; qualitative comprehension testing | Add graph view behind flag | L | Medium | No measurable session-length change; comprehension unchanged in interviews | 3×2×2 = 12 |
| EXP-07 | `export-swarm` compatibility with more agent harnesses (beyond current format) grows ecosystem pull | GitHub issues/PRs referencing swarm exports | Extend format; watch ecosystem signals 60 days | M | Low | No ecosystem activity referencing it | 2×2×3 = 12 |
| EXP-08 | Turso/remote SQLite sync story (D1/Turso adapter exists) is a retention driver for multi-device users | Feature requests + retention interview signal | Interview current users about multi-device needs first (zero build cost) | S (interview) / L (build) | High (complexity vs local-first identity) | Interviews show <20% multi-device need | 2×1×2 = 4 |

### Tier 3 — Parking lot (interesting, not now)

| ID | Hypothesis | Why parked |
|----|-----------|------------|
| EXP-09 | VS Code extension wrapper increases daily activation | Large build cost; CLI+MCP already covers harness integration |
| EXP-10 | Team/multi-agent concurrent editing on one Brain | Conflicts with write-ownership isolation invariant; needs deep design |
| EXP-11 | Web-based Observatory (hosted) | Violates local-first boundary (ADR-005 loopback security) |

## 4. Experiment Record (completed)

| ID | Date run | Result | Decision | Evidence |
|----|----------|--------|----------|----------|
| — | — | — | — | — |

> No experiments have completed yet — this backlog was created post-launch (2026-12-02). First reviews of EXP-02 and EXP-04 are due 60 days after their ship dates.

## 5. Rules

1. One variable per experiment where possible.
2. State the kill criterion **before** running — no post-hoc moving of goalposts.
3. Small local-first samples = directional evidence. Correlation is not causation; document confounds.
4. Every graduated experiment links to a roadmap item in `PRODUCT_EVOLUTION_ROADMAP.md`.
5. Killed experiments stay in the record — negative results prevent re-litigation.
