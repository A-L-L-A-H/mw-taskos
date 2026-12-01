# DATA_DICTIONARY — Complete SQLite Schema Dictionary

Verified verbatim against [src/brain/schema.ts](file:///z:/repo/mw-taskos/src/brain/schema.ts) (`BRAIN_SCHEMA_VERSION = "1.0.0"`).

## 1. Core Knowledge & Execution Tables
- **`nodes`:** `urn` (TEXT PK), `kind` (TEXT), `code` (TEXT), `title` (TEXT), `plan_id` (TEXT), `wave_id` (TEXT), `status` (TEXT default `'backlog'`), `delivery_stage` (TEXT default `'local'`), `owner_files` (JSON array TEXT), `attempts` (INTEGER), `metadata_json` (TEXT), `created_at` (ISO TEXT), `updated_at` (ISO TEXT).
  - *Indexes:* `idx_nodes_plan(plan_id)`, `idx_nodes_code(code)`, `idx_nodes_kind(kind)`.
- **`edges`:** Composite PK `(src_urn, rel, dst_urn)`, `metadata_json` (TEXT).
  - *Indexes:* `idx_edges_to(dst_urn)`, `idx_edges_rel(rel)`.
- **`fts_index` (FTS5 Virtual Table):** `urn UNINDEXED`, `kind UNINDEXED`, `plan_id UNINDEXED`, `title`, `body` (`tokenize = 'porter unicode61'`).
- **`embeddings`:** `urn` (TEXT PK), `model` (TEXT), `dim` (INTEGER), `vector` (BLOB), `updated_at` (TEXT).
- **`episodic_memory`:** `episode_id` (TEXT PK), `kind` (TEXT default `'failure'`), `summary_redacted` (TEXT), `failure_pattern` (TEXT), `owner_files` (TEXT), `task_urn` (TEXT), `plan_id` (TEXT), `importance_bps` (INTEGER default `5000`), `access_count` (INTEGER default `0`), `last_accessed_at` (TEXT), `status` (TEXT default `'active'`), `reversible` (INTEGER default `1`), `provenance_sha256` (TEXT), `recorded_at` (TEXT).
  - *Index:* `idx_episodic_status(status)`.
- **`proof_ledger`:** `envelope_sha256` (TEXT PK), `task_urn` (TEXT), `task_code` (TEXT), `plan_id` (TEXT), `wave_id` (TEXT), `verify_exit_code` (INTEGER), `parent_proof_hashes` (JSON array TEXT), `merkle_root` (TEXT), `evidence_json` (TEXT), `recorded_at` (TEXT).
  - *Index:* `idx_proof_task(task_urn)`.
- **`leases`:** `lease_id` (TEXT PK), `task_urn` (TEXT), `agent_runtime` (TEXT), `session_id` (TEXT), `model_tier` (TEXT default `'flash'`), `acquired_at` (TEXT), `expires_at` (TEXT), `renewed_at` (TEXT), `released` (INTEGER default `0`), `baseline_dirty_json` (TEXT default `'[]'`).
  - *Indexes:* `idx_leases_task(task_urn)`, `idx_leases_session(session_id)`, `idx_leases_agent(agent_runtime)`.
- **`agent_heartbeats`:** `heartbeat_id` (TEXT PK), `agent_runtime` (TEXT), `session_id` (TEXT), `task_urn` (TEXT), `status` (TEXT default `'working'`), `note` (TEXT), `model_tier` (TEXT default `'fast'`), `recorded_at` (TEXT).
  - *Index:* `idx_heartbeats_recorded(recorded_at DESC)`.
- **`brain_meta`:** `key` (TEXT PK), `value` (TEXT).

## 2. Multi-Agent Swarm Coordination Tables
- **`swarm_sessions`:** `swarm_id` (TEXT PK), `plan_id`, `title`, `coordinator_runtime`, `workspace_root`, `status`, `created_at`, `updated_at`.
- **`swarm_members`:** `name` (TEXT PK), `swarm_id`, `role`, `runtime`, `model`, `model_tier`, `state`, `workspace_mode`, `workspace_path`, `task_code`, `task_urn`, `pid` (INTEGER nullable), `last_read_seq` (INTEGER), `last_post_seq` (INTEGER), `last_active_at`, `meta_json`.
  - *Index:* `idx_swarm_members_swarm(swarm_id, state)`.
- **`swarm_messages`:** `seq` (INTEGER PK AUTOINCREMENT), `swarm_id`, `agent`, `kind`, `text`, `mentions_json`, `task_code`, `created_at`.
  - *Index:* `idx_swarm_messages_swarm_seq(swarm_id, seq)`.
- **`swarm_threads`:** `thread_id` (TEXT PK), `swarm_id`, `title`, `goal`, `members_json`, `status`, `updated_at`.
