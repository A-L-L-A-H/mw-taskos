# DATA_FLOW — Consistency Boundaries, Read/Write Paths & Concurrency

## 1. Per-Workflow Consistency Requirements
| Workflow | Consistency Model | Mechanism |
|---|---|---|
| **Lease Claim / Release / Complete** | **Strong (Immediate Serializable Write)** | SQLite `BEGIN IMMEDIATE` (`transactionImmediate`), `busy_timeout = 5000` |
| **Proof Envelope Sealing** | **Atomic Write-Through (Ledger + File + Wave JSON)** | Verify exit `0` + scope gate pass BEFORE writing `evidence/<task>.proof.json`, `proof_ledger`, and `waves/W*.json` |
| **Observatory UI Live Telemetry** | **Eventual (`~150ms` debounce)** | `fs.watch(".plan")` + `EventEmitter` -> SSE `task.update` delta -> React `deltaReducer.ts` |
| **Workspace OS Discovery** | **Cached Registry (`~/.plan-taskos/registry.json`)** | Refreshed explicitly via `setup`, `registry scan`, or UI `Absen OS` button |

## 2. End-to-End Write -> UI Reactive Read Path
1. **Mutation (`CLI` / `MCP` / `HTTP POST`):** Updates SQLite (`taskos.sqlite`) and/or canonical `.plan/<id>/` JSON.
2. **Notification (`observatory-events.ts`):** Direct bus `emit(...)` OR `.plan/` filesystem change triggers `scheduleTrigger`, ignoring `.brain/` SQLite WAL churn (`if (file.includes(".brain/")) return;`) to prevent feedback loops.
3. **Coalescing:** `150ms` debounce merges rapid bursts into one snapshot recomputation (`broadcast()`).
4. **Delta Diffusion:** `observatory-delta.ts` diffs previous vs current snapshot and streams compact JSON frames over `/api/stream` (SSE) to connected `EventSource` clients.
5. **UI Render:** React `deltaReducer` applies incremental task updates while `snapshotDiff.ts` triggers subtle 1-shot `ChangePulse` animations.

## 3. Race-Condition Mitigations Observed
- **Concurrent Claims on Same Task:** Two CLI processes calling `next --claim` hit SQLite `BEGIN IMMEDIATE`; winner inserts lease, loser receives `LEASE_CONFLICT` cleanly.
- **Cross-Worker File Edits During Parallel Wave:** `collectSiblingScopePatterns` joins active leases AND proofs sealed since `leaseAcquiredAt`, blocking out-of-scope baseline slippage.
- **Read-Only Detail Queries (`access_count` Purity):** `ProofChainView` & `MemoryExplorerView` read endpoints inspect SQLite without mutating episodic recall counters.
