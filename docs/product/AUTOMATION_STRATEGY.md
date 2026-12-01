# AUTOMATION_STRATEGY — Low-Maintenance & Guarded Self-Healing

**Core Rule:** Automate repetitive housekeeping and diagnostics; **NEVER silently alter source code, delete user branches, or force-pass failed tests without cryptographic auditability.**

## 1. Zero-Intervention Workflows (Safety-Bounded)
| Workflow | Trigger Condition | Safe Automated Action | Strict Safety Guard / Audit Trail |
|---|---|---|---|
| **Stale Lease Auto-Reap (`PROP-03`)** | Daemon idle poll (every `60s`) finds `expires_at <= now` AND zero active matching PID heartbeat | Marks lease `released = 1`, moves orphaned `in_progress` node safely back to `ready` | Never touches files in working tree; appends `lease.auto_reaped` event to timeline + SQLite log |
| **Non-REM Sleep Consolidation (`PROP-03`)** | Wave completion (`pct === 100`) or `>15 min` idle + `>=20` unconsolidated raw episodes | Runs `runNonRemSleepConsolidation` to deduplicate & score episodic memory | Idempotent SQLite transaction; original `provenance_sha256` preserved |
| **OS Workspace & Agent Auto-Refresh** | Explicit `setup` run or periodic daemon tick when workspace mtimes change | Refreshes `.plan` status & live PID telemetry | Read-only OS probe; zero writes to target Git repos unless synced intentionally |
| **Git Pre-Commit Preflight Hook** | Developer-installed `.git/hooks/pre-commit` calling `plan-taskos preflight --strict` | Checks 2-hop KG blast radius & overlapping active pitfalls | Read-only check; prints warnings/blockers without mutating staged diff |

## 2. Centralized Policy Controls (`PROP-08`)
Eliminates scattered hardcoded magic numbers (e.g., `ttlSec = 900` in `claimTaskLease` vs `1800` in `handleLeaseClaim` vs hardcoded `maxParallel = 3` in `autopilot.ts`) into one versioned `.plan/policy.json` (or `~/.plan-taskos/policy.json`) covering:
- `leaseTtlSec` (default `900`), `autoReapStale` (`true`/`false`),
- `escalationLadder` (`["flash", "standard", "deep"]`),
- `strictPreflight` (`false` default),
- `autoSleepThresholdEpisodes` (`20`).

## 3. Operational Visibility & Zero Manual Chores
Every automated maintenance tick surfaces a compact structured badge (`Crayon Ngantuk Dibangunkan`, `Tidur Siang Brain OK`) inside `CORETAN LIVE KELAS` and `trace_log` so humans always stay informed as *Wali Kelas* with zero manual CLI housekeeping.
