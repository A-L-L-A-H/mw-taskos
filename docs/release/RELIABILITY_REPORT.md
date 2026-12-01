# Reliability Report — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

- **Architecture Pattern:** Git-portable authoritative `.plan/` JSON/Markdown shards + derived local `node:sqlite` WAL Brain (zero external database or cloud broker dependency)

---

## 1. Concurrency, Fault Isolation & Data Integrity Controls

| Mechanism | Source Implementation | Behavior Under Fault / Contention | Verification |
| :--- | :--- | :--- | :--- |
| **Atomic Task Lease Locking** | `src/runner/lease-manager.ts` (`claimTaskLease`, `renewTaskLease`, `releaseTaskLease`) | Uses SQLite `BEGIN IMMEDIATE` transactions. Expired leases are atomically reaped prior to new acquisition; competing sessions receive deterministic `LEASE_CONFLICT`. | `tests/lease-lock.test.ts` (`9/9`), `tests/backend-contracts.test.ts`, `verify:smoke` (`200` renew cycles, `0` errors) |
| **Verification Escalation & Circuit Breaker** | `src/runner/proof-runner.ts` | Bounded retry policy (`max_attempts_per_task`): failed verifications record redacted failure episodes, escalate model tier along `escalation_chain`, and trip cleanly to `blocked` while releasing the lease so sibling disjoint tasks proceed. | `tests/proof-runner.test.ts` (`4/4`) |
| **Background Watchdog Resilience** | `src/server/watchdog.ts` (`createWatchdog`, `runWatchdogTick`) | Runs guarded periodic maintenance (`watchdogIntervalMs`, default `60000 ms`, policy-bounded): reaps stale TTL leases, optionally runs bounded non-REM sleep consolidation on episodic memory thresholds, prevents overlapping ticks via `tickInFlight` lock, records `lastError` cleanly on exception without crashing the HTTP server, and cleanly unrefs/clears timers on `server.close()`. | `tests/backend-contracts.test.ts`, `src/server/watchdog.ts` |
| **Workspace Policy Fault Tolerance** | `src/core/policy.ts` (`loadWorkspacePolicy`) | Clamps out-of-range numeric configuration (`leaseTtlSec` `[60..86400]`, `maxParallel` `[1..24]`, etc.) and handles malformed `.plan/policy.json` by falling back to safe defaults with structured warnings. | `tests/backend-contracts.test.ts` |
| **Idempotent Daemon Startup & Live Stream** | `src/server/observatory-server.ts`, `ui/src/hooks/` | `plan-taskos serve` detects healthy already-running loopback instance cleanly; SSE `/api/stream` computes delta snapshots (`observatory-delta.ts`) and cleans closed clients from `sseClients`. Frontend renders React Error Boundary fallback UI cleanly if a component throws. | `tests/intelligence-registry.test.ts`, `tests/obs/` (`65` obs tests) |
| **Singleflight Process Probe Caching** | `src/swarm/detector.ts`, `src/swarm/agent-telemetry.ts` | Shares one in-flight OS process enumeration promise across concurrent `/api/snapshot` callers (`5000 ms` TTL), preventing thundering-herd `powershell` / `tasklist` process spawns. | `bun run verify:smoke` (`0` errors under 30 sequential calls) |

---

## 3. Disaster Recovery Verification

Verified automatically via `tests/backup-recovery.test.ts` (`2/2` passing inside full 40-file suite):
1. **SQLite Corruption -> `.bak` Snapshot Restore:** Overwrote SQLite primary file with corrupt bytes (`CORRUPTED_SQLITE_HEADER_BYTES`), restored clean checkpointed `.bak`, reopened via `openBrainStore`, verified `PRAGMA integrity_check === "ok"`, exact node count preservation, and intact `episodic_memory` row retrieval.
2. **Total `.plan/.brain` Loss -> Git Reconstruction:** Deleted entire `.plan/.brain` directory, initialized fresh schema, ran `reindexBrainFromRepo`, and verified `PRAGMA integrity_check === "ok"`, full node graph parity, and full `episodic_memory` recovery from `.plan/memory/episodes.jsonl`.
