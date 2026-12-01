# Backup & Recovery Guide — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

---

## 1. Data Classification & Recovery Objectives (RPO / RTO)

| Data Asset | Storage Location | Source-of-Truth Class | Recovery Target |
| :--- | :--- | :--- | :--- |
| Plan manifests, wave DAGs, specs, ADRs | `.plan/<plan-id>/` (`manifest.json`, `waves/*.json`, `specs/*.md`) | **Authoritative (Git-tracked)** | **RPO:** Latest commit (`0` on committed shards)<br>**RTO:** `< 5s` via `reindex` |
| Episodic failure/lesson log | `.plan/memory/episodes.jsonl` | **Authoritative (Git-portable append log)** | **RPO:** Last `recordEpisode` flush<br>**RTO:** `< 5s` via `reindex` |
| DAG-Merkle verification proofs | `.plan/<plan-id>/evidence/*.proof.json` | **Authoritative (SHA-256 sealed)** | **RPO:** Last passing verify (`0`)<br>**RTO:** `< 5s` via `reindex` |
| Derived SQLite Brain (nodes, edges, FTS5, active leases, heartbeats, swarm board) | `.plan/.brain/taskos.sqlite` (`WAL` mode, gitignored) | **Derived / Ephemeral Runtime Cache** | **RPO:** Snapshot interval (for transient swarm/leases); `0` for plan/proof/episode graph<br>**RTO:** `< 5s` (`.bak` copy or `reindex`) |

---

## 2. Backup Procedure (Clean WAL Snapshot)

Because `NodeSqliteBrainStore` runs in `WAL` mode, copying `.plan/.brain/taskos.sqlite` while open without checkpointing WAL frames can omit recent writes.
- **Recommended Safe Snapshot Steps:**
  1. Stop the Observatory daemon / MCP server (closing `NodeSqliteBrainStore` flushes & checkpoints WAL cleanly) — **or** run SQLite online checkpointing (`PRAGMA wal_checkpoint(TRUNCATE)`) while idle.
  2. Copy `.plan/.brain/taskos.sqlite` to a dated backup path (e.g. `.plan/.brain/taskos.sqlite.YYYYMMDD-HHMM.bak`) alongside committing `.plan/` and `.plan/memory/episodes.jsonl` to Git.

---

## 3. Recovery Procedures

### Scenario A — Restore Corrupted `taskos.sqlite` from `.bak` Snapshot
1. Stop any running `plan-taskos` daemon/MCP processes touching `.plan/.brain/`.
2. Remove orphaned `-wal` and `-shm` sidecar files (`taskos.sqlite-wal`, `taskos.sqlite-shm`).
3. Copy clean backup `.bak` over `.plan/.brain/taskos.sqlite`.
4. Open DB and verify `PRAGMA integrity_check` returns `"ok"`, then run `plan-taskos reindex` to reconcile any newer `.plan/` commits.

### Scenario B — Complete Loss of `.plan/.brain/` (Rebuild from Git Source of Truth)
1. Stop any running `plan-taskos` daemon.
2. Delete damaged `.plan/.brain/` directory if unreadable.
3. Run `plan-taskos reindex` (calls `openBrainStore`, `initializeBrainSchema`, `reindexBrainFromRepo`).
4. All plans, waves, tasks, dependencies, invariants, `evidence/*.proof.json`, and `episodes.jsonl` entries are rebuilt deterministically into a fresh SQLite Brain.

---

## 4. Automated DR Drill Evidence (`tests/backup-recovery.test.ts`)

Executed cleanly in this release cycle (`bun run test`, **2/2 tests passed in `135 ms`** inside the full `40/40` test run):
1. **Corruption Drill:** Scaffolded plan, indexed Brain, recorded episodic pitfall, closed cleanly to `.bak`, deleted WAL sidecars, overwrote `taskos.sqlite` with invalid header bytes (`CORRUPTED_SQLITE_HEADER_BYTES`), restored `.bak`, reopened via `openBrainStore`, and verified `PRAGMA integrity_check === "ok"` with 100% node count and episode retention.
2. **Total Wipe Rebuild Drill:** Deleted entire `.plan/.brain/` directory recursively, initialized fresh store via `initializeBrainSchema` + `reindexBrainFromRepo`, and verified `PRAGMA integrity_check === "ok"`, 100% node count parity, and full recovery of episodic memory from `.plan/memory/episodes.jsonl`.
