# ADR-001: <Plan Title>

- **Status:** Accepted
- **Date:** YYYY-MM-DD
- **Plan ID:** `my-plan`
- **Plan Tracker:** `.plan/my-plan.md`
- **Evidence Ledger:** `.plan/my-plan/evidence/evidence-ledger.json`

## 1. Context & Failure Mode Statement

Describe the exact bug, scaling bottleneck, or architectural constraint motivating this change. Include measured baseline facts (commands run, file paths, latency/error counts) before any implementation begins.

## 2. Explicit Scope, Constraints & Non-Goals

- **In Scope:** Exact target modules, CLI contracts, and schemas covered.
- **Constraints:** Runtime LTS pins, zero-egress/offline rules, file/complexity budgets, protected D12 surfaces.
- **Non-Goals:** Work intentionally deferred or excluded to prevent scope creep.

## 3. Evidence Ledger Summary

| ID | Source Type | Location / URL | Accessed | Verified Claim | Impact on Design |
|---|---|---|---|---|---|
| `EV-001` | workspace / docs / paper | `<path-or-url>` | `YYYY-MM-DD` | One factual claim read directly from primary source | Exact architectural rule derived |

## 4. Mainstream Pattern vs Deliberate Departure

| Mainstream Pattern | Deliberate Departure | Evidence |
|---|---|---|
| Standard heavy vendor-coupled approach | Self-contained, deterministic, vendor-agnostic MoonWitness design | `EV-001` |

## 5. Options Considered & Decision Matrix

### Decision 1: `<Short Title>`
- **Chosen:** Concrete mechanism chosen and capability tier assignment strategy (`fast`/`standard`/`deep`).
- **Rejected:** Main alternative and concrete rejection reason (latency, vendor lock-in, non-determinism, complexity).
- **Trade-offs & Rollback:** What trade-off is accepted and how to revert safely (`git revert` / feature toggle / digest rollback).

## 6. Mandatory Verification Gates

| Gate | Command | Pass Condition |
|---|---|---|
| Schema & Ownership | `plan-taskos lint my-plan` | `errors=0, conflicts=0, cycles=0` |
| Health & Brain | `plan-taskos doctor` | Every check reports `PASS` |
| Quality & Tests | `<stack build && test command>` | Exit code `0` with all cases passing |
