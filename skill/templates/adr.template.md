# ADR-001: My Plan

- **Status:** Accepted
- **Date:** YYYY-MM-DD
- **Plan Tracker:** `.plan/my-plan.md`
- **Evidence Ledger:** `.plan/my-plan/evidence/evidence-ledger.json`

## 1. Context and Problem Statement

Describe the exact failure mode, architectural bottleneck, or product need that motivates this plan. Reference current behavior and why it no longer holds.

## 2. Evidence Table

| ID | Source type | URL | Accessed | Claim | Relevance | Confidence |
|---|---|---|---|---|---|
| EV-001 | paper | https://example.org/paper | YYYY-MM-DD | One claim supported by the source | Why it affects this decision | high |

Set `verified: true` in the ledger only after opening the source in the same run. Do not copy a claim from a search result snippet.

## 3. Mainstream Pattern vs Deliberate Departure

| Mainstream pattern | Deliberate departure | Evidence |
|---|---|---|
| What most similar implementations do | What this plan does instead and why | EV-001 |

## 4. Decision Drivers

- Micro-task atomicity: each micro-task owns 1 to 3 files, 1 to 5 binary acceptance criteria, 1 verify command, and 1 atomic commit.
- Zero coupling: list the module boundaries this plan must not cross.
- Determinism: every guarantee must be statically checkable or unit tested.

## 5. Architectural Decisions

### Decision 1: Short Name

- Chosen: what was decided, concretely.
- Rejected: the main alternative and why it loses, with latency, complexity, dependency weight, or determinism as the reason.
- Consequence: what becomes true, and what trade-off is accepted.

## 6. Repository Gate Invariants

| Gate | Command or check | Requirement |
|---|---|---|
| Schema and ownership | `plan-taskos lint` | Zero validation errors, ownership conflicts, or cycles. |
| Tests | `<your test command>` | All tests pass before any task may complete. |
