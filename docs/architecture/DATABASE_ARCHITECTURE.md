# DATABASE_ARCHITECTURE — SQLite WAL Storage, Integrity & Lifecycle

**Observed Schema Source:** [src/brain/schema.ts](file:///z:/repo/mw-taskos/src/brain/schema.ts) (`BRAIN_SCHEMA_VERSION = "1.0.0"`), [src/brain/sqlite-store.ts](file:///z:/repo/mw-taskos/src/brain/sqlite-store.ts)

## 1. Schema Audit Finding
- While the file comment in `src/brain/schema.ts` still references `"7-table cognitive brain schema"`, the actual DDL deploys **13 tables (12 standard tables + 1 FTS5 virtual table `fts_index`)** and **13 secondary indexes**, reflecting the expansion into agent heartbeats and unified multi-agent Swarm storage.
- **SQLite PRAGMA Posture (`sqlite-store.ts` lines 109–112):**
  - `PRAGMA journal_mode = WAL;` (concurrent reads during active writes)
  - `PRAGMA synchronous = NORMAL;` (high write throughput paired safely with WAL)
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;` (5s contention grace window across parallel agent CLIs)

## 2. Transaction & Concurrency Engineering
- **Immediate Write Locks:** Critical mutations (`claimTaskLease`, `blockTask`, `persistEscalation`, proof sealing) execute inside `BEGIN IMMEDIATE ... COMMIT` (`transactionImmediate`) so SQLite acquires the write lock upfront and eliminates read-to-write upgrade deadlocks.
- **Denormalization Strategy (Intentional):** JSON array/object columns (`nodes.owner_files`, `proof_ledger.parent_proof_hashes`, `leases.baseline_dirty_json`, `swarm_messages.mentions_json`) keep related lists atomic per row without excessive join tables across small plan graphs (`<500` tasks per repo).

## 3. Data Privacy, Retention & Recovery
- **Privacy Minimization:** `episodic_memory` stores `summary_redacted` (scrubbed by `redaction.ts`), never raw environment secrets or user prompt dumps.
- **Backup & Restore:** Canonical plan metadata lives in Git `.plan/<id>/`; `plan-taskos reindex` deterministically rebuilds `nodes`, `edges`, and `fts_index` from Git shards at any time. Operational `proof_ledger` envelopes double-write to Git-trackable `evidence/<task>.proof.json`. Pre-migration database backups copy `taskos.sqlite` -> `taskos.sqlite.bak` cleanly.
- **Retention & Archival:** Closed/expired leases are reaped safely (`DELETE FROM leases WHERE expires_at <= now`); episodic memories consolidate cleanly via `runNonRemSleepConsolidation` rather than unbounded growth.
