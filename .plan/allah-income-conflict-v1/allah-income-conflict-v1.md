# `@moonwitness/plan-taskos` — ALLAH OS: Income Engine + Conflict Resolution (Flash-Ready · 15 Micro-Tasks)

- **Plan ID:** `allah-income-conflict-v1`
- **ADR:** `.plan/allah-income-conflict-v1/ADR-001-allah-income-conflict-v1.md`
- **Total Micro-Tasks:** `15` (`T01`–`T15`)
- **Target Branch:** `main`
- **Merkle Root:** `0000000000000000...`

---

## 1. Disjoint File Ownership & Dependency DAG (Zero Overlap Guarantee)

| Wave | Playbook | Tasks | Exclusive File Ownership | Depends On |
|---|---|---|---|---|
| **W0** | `.plan/allah-income-conflict-v1/waves/W0.json` + `` | `W0-01`, `W0-02`, `W0-03` | `src/income/types.ts`, `src/brain/schema.ts`, `src/reconciliation/resolver.ts`, `docs/architecture/ARCHITECTURE_DECISION_RECORDS/ADR-006-income-engine.md` |  |
| **W1** | `.plan/allah-income-conflict-v1/waves/W1.json` + `` | `W1-01`, `W1-02`, `W1-03`, `W1-04`, `W1-05`, `W1-06`, `W1-07` | `src/reconciliation/resolver.ts`, `src/adapters/orm-http.adapter.ts`, `src/adapters/github/resolve.ts`, `src/adapters/plan-md.adapter.ts`, `src/adapters/taskos-v2.adapter.ts`, `src/income/ci.ts`, `src/income/atoms.ts`, `src/income/ledger.ts`, `src/income/decisions.ts`, `src/income/witness.ts` | `W0` |
| **W2** | `.plan/allah-income-conflict-v1/waves/W2.json` + `` | `W2-01`, `W2-02`, `W2-03` | `src/cli-commands-serve.ts`, `src/cli.ts`, `src/income/cli.ts`, `src/mcp/tools.ts`, `src/cli-help.ts`, `src/income/index.ts`, `src/index.ts`, `src/server/observatory-routes-core.ts` | `W1` |
| **W3** | `.plan/allah-income-conflict-v1/waves/W3.json` + `` | `W3-01`, `W3-02` | `tests/reconciliation-resolver.test.ts`, `tests/income-engine.test.ts`, `docs/architecture/ARCHITECTURE_DECISION_RECORDS/ADR-006-income-engine.md` | `W2` |

---

## 2. Global Micro-Task Checklist

### Wave W0 — Foundation: ADRs + Brain schema DDL + core types (`.plan/allah-income-conflict-v1/waves/W0.json`)

- [ ] **W0-01** — Income types + Brain DDL (4 new tables)
- [ ] **W0-02** — ResolutionPolicy schema + loader + default policy
- [ ] **W0-03** — ADR-006 Income Engine (read-only, no-revenue)

### Wave W1 — Income Engine core: ci gate, atoms, ledger, decisions, witness (`.plan/allah-income-conflict-v1/waves/W1.json`)

- [ ] **W1-01** — ResolutionEngine: finding→repair + ResolutionProof emission
- [ ] **W1-02** — ORM Repair: applyOrmRepairs(bundle, findings, options)
- [ ] **W1-03** — GitHub Repair: applyGitHubConflict + applyGitHubNeedsTriage
- [ ] **W1-04** — Markdown/TaskOS Refresh: implement applySync for 'refresh' safe_action
- [ ] **W1-05** — Income CI Gate: green check-runs for exact SHA
- [ ] **W1-06** — Income Atom Deploy + Merkle Craft Ledger
- [ ] **W1-07** — Decision Arbitrage + Witness Report

### Wave W2 — Income CLI + dispatch + help + tests (`.plan/allah-income-conflict-v1/waves/W2.json`)

- [ ] **W2-01** — CLI resolve command + cmdIncome dispatch
- [ ] **W2-02** — MCP plan_resolve tool + CLI help entries
- [ ] **W2-03** — Income barrel + SDK export + Observability route for resolve

### Wave W3 — Conflict resolver + resolve CLI + tests (`.plan/allah-income-conflict-v1/waves/W3.json`)

- [ ] **W3-01** — Reconciliation resolver tests
- [ ] **W3-02** — Income engine tests + ADR-006 finalization

---

## 3. Execution Progress Ledger

| Wave | Task Range | Completed Tasks | Last Commit SHA | Latest Verification Evidence |
|---|---|---|---|---|
| W0 | `W0-01`–`W0-03` | `0 / 3` | — | — |
| W1 | `W1-01`–`W1-07` | `0 / 7` | — | — |
| W2 | `W2-01`–`W2-03` | `0 / 3` | — | — |
| W3 | `W3-01`–`W3-02` | `0 / 2` | — | — |
