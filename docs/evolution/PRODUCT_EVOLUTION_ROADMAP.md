# Product Evolution Roadmap

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Current version:** v1.1.1
**Created:** 2026-12-02
**Cadence:** Quarterly refresh (next: 2027-04)
**Sources:** Post-launch health report, user feedback report, adoption review, UX review, technical health report, experiment backlog

---

## 1. Vision

TaskOS is the vendor-neutral Cognitive WorkGraph OS: a local-first, evidence-gated execution layer that turns any engineering goal into provable, resumable work — for humans, CLIs, and agents alike. Evolution follows one principle: **the product earns every change with evidence, and never abandons local-first.**

## 2. Evolution Pillars

| Pillar | Meaning | Guardrail |
|--------|---------|-----------|
| P1 · Provable execution | Every completed task carries DAG-Merkle proof | Never weaken verify policy to ship faster |
| P2 · Local-first trust | All core operations offline; zero telemetry by default | No network dependency in core paths (ADR-001/005) |
| P3 · Agent-native ergonomics | MCP + CLI + swarm export work flawlessly across harnesses | Vendor-neutral; no single-harness lock-in |
| P4 · Delightful craft | The 24-crayon identity: playful, precise, human | Identity work must not cost usability |

## 3. Roadmap by Horizon

### Horizon 1 — Stabilize & Learn (v1.2.x, ~Q1 2027)

> Theme: instrument the loop, close known gaps. Mostly completed small items + first experiments.

| Item | Pillar | Source | Status |
|------|--------|--------|--------|
| `doctor` command (env diagnostics) | P3 | EXP-02 | Planned |
| `--json` output mode for lifecycle commands | P3 | EXP-01 | Planned |
| npm registry publication | P3 | EXP-04 | Planned |
| Opt-in crash reporting (local dump, share-by-choice) | P2 | EXP-05, health report action | Planned |
| Coverage threshold gate + advisory scan in CI | P1 | Technical health actions | Planned |
| Onboarding: interactive `init` wizard (crayon-themed) | P4 | EXP-03, UX review | Planned |
| a11y fixes in Observatory (contrast, keyboard) | P4 | UX review findings | Planned |

**Exit criteria for H1:** activation funnel measurable (opt-in), zero SEV1/2 open, onboarding issue rate down.

### Horizon 2 — Deepen the Loop (v1.3–v1.5, ~H1–H2 2027)

> Theme: the continuous improvement loop becomes product surface, not just process.

| Item | Pillar | Source |
|------|--------|--------|
| DAG graph visualization in Observatory | P4 | EXP-06 |
| Feedback command (`plan-taskos feedback`) — in-product, local-file based | P2 | Feedback intelligence spec |
| Postmortem/retro templates as first-class `docs` scaffolding | P1 | Incident process |
| Experiment/AB support in analytics spec (opt-in cohorts) | P2 | Analytics spec |
| Multi-harness swarm export formats | P3 | EXP-07 |
| Health snapshot command (`plan-taskos health`) surfacing Brain stats | P1 | Technical health report |

**Gate:** H2 items only start after H1 exit criteria met. No scope adds without an impact review (per governance rules).

### Horizon 3 — Frontier (v2.x, 2027+, speculative)

> Theme: scale the trust model. Each item needs a validated experiment or strong demand signal first.

| Item | Pillar | Gate |
|------|--------|------|
| Multi-device sync via Turso/remote adapter | P2 | EXP-08 interviews: >20% multi-device need |
| VS Code extension wrapper | P3 | EXP-09 validated |
| Team/concurrent Brain editing with CRDT proofs | P1 | Deep design doc + write-ownership invariant preserved |
| Hosted Observatory | P2 | **Blocked by ADR-005** — would need a new ADR overturning local-first boundary |

## 4. Continuous Improvement Loop (how this roadmap stays alive)

```mermaid
flowchart LR
    A[Signals: opt-in analytics, GitHub, feedback, CI health] --> B[Reviews: health, adoption, UX, technical]
    B --> C{Experiment needed?}
    C -- yes --> D[EXPERIMENT_BACKLOG.md]
    C -- no --> E[Direct to roadmap]
    D --> F{Evidence supports?}
    F -- yes --> E
    F -- no --> G[Kill + record]
    E --> H[Quarterly roadmap refresh]
    H --> I[Ship via release train]
    I --> A
```

- **Signals in** (weekly/monthly/quarterly per `MAINTENANCE_CALENDAR.md`)
- **Experiments gate** scope changes (`EXPERIMENT_BACKLOG.md` rules)
- **Roadmap refresh** quarterly, with diff from previous version noted
- **Ship** through the automated release train (release-please → CI → auto-merge → release)

## 5. Non-Goals (explicit)

| Non-goal | Reason |
|----------|--------|
| Telemetry by default | Violates local-first trust (P2) |
| Cloud execution of task graphs | Proof chains must be verifiable locally |
| Chasing single-harness deep integrations | Vendor-neutral is the moat (P3) |
| Vanity metrics in decisions | Evidence-based evolution only |

## 6. Change Log

| Date | Change | Rationale |
|------|--------|-----------|
| 2026-12-02 | Roadmap created from Prompt 09 outputs | Consolidation of all post-launch intelligence deliverables |

> Quarterly refresh appends a row — never edits history.
