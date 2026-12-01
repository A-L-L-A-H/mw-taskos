# PRODUCT_SUCCESS_METRICS — Local-First Product & Engineering KPIs

Because TaskOS is **100% local-first with zero external SaaS analytics**, every KPI is measurable deterministically from SQLite (`taskos.sqlite`), `.plan/` bundles, and build pipelines without phone-home telemetry.

## 1. Outcome & Reliability Metrics
| Metric Name | Exact Formula / Source | Baseline Target (`v1.0+`) |
|---|---|---|
| **Merge-Conflict / Scope-Violation Rate** | `COUNT(episodic_memory WHERE failure_pattern = 'scope_violation') / COUNT(proof_ledger)` | `< 2%` (target `0%` with `PROP-01` worktrees) |
| **First-Pass Proof Seal Rate** | `COUNT(nodes WHERE status = 'done' AND attempts <= 1) / COUNT(nodes WHERE status = 'done')` | `>= 85%` (lifted by `PROP-06` pre-edit advisories) |
| **Stale Lease Recovery Latency (MTTR)** | Median elapsed sec between `leases.expires_at` and release/reap event | `<= 120s` under `PROP-03` watchdog |
| **Disjoint Parallelism Factor** | `AVG(frontierCount)` dispatched cleanly without overlap conflicts (`autopilot`) | `>= 3` concurrent tasks per wave on multi-module repos |
| **Verify Pass-Through (MCP Async Reliability)** | `%` of MCP `verify` invocations completing without RPC timeout | `100%` (`PROP-04`) |

## 2. Experience & Craft Health Budgets
- **Time-to-First-Plan (`PROP-02` target):** From `.exe` double-click or `setup` to first validated `.plan` wave `< 60 seconds`.
- **Entry Bundle Budget:** `vite build` entry JS chunk `< 500 kB` (`439.53 kB` verified currently) and build latency `< 1 second` (`440ms` currently).
- **Automated Quality Floor:** `100%` pass rate across `bun run typecheck`, `bun run --cwd ui typecheck`, `bun run test` (`38/38` files, `545/545` tests), `0` console errors across `1440x900` & `375x812` browser passes.
