# ERD — Entity-Relationship Diagram (All 13 Brain & Swarm Tables)

Verified directly against `BRAIN_SCHEMA_DDL` in [src/brain/schema.ts](file:///z:/repo/mw-taskos/src/brain/schema.ts).

```mermaid
erDiagram
  nodes {
    TEXT urn PK
    TEXT kind
    TEXT code
    TEXT title
    TEXT plan_id
    TEXT wave_id
    TEXT status
    TEXT delivery_stage
    TEXT owner_files
    INTEGER attempts
    TEXT metadata_json
  }
  edges {
    TEXT src_urn PK
    TEXT rel PK
    TEXT dst_urn PK
    TEXT metadata_json
  }
  fts_index {
    TEXT urn UNINDEXED
    TEXT title
    TEXT body
  }
  embeddings {
    TEXT urn PK
    TEXT model
    INTEGER dim
    BLOB vector
  }
  episodic_memory {
    TEXT episode_id PK
    TEXT kind
    TEXT summary_redacted
    TEXT failure_pattern
    TEXT task_urn
    TEXT plan_id
    INTEGER importance_bps
    INTEGER access_count
    TEXT provenance_sha256
  }
  proof_ledger {
    TEXT envelope_sha256 PK
    TEXT task_urn
    TEXT task_code
    TEXT plan_id
    TEXT wave_id
    INTEGER verify_exit_code
    TEXT parent_proof_hashes
    TEXT merkle_root
  }
  leases {
    TEXT lease_id PK
    TEXT task_urn
    TEXT agent_runtime
    TEXT session_id
    TEXT model_tier
    TEXT expires_at
    INTEGER released
    TEXT baseline_dirty_json
  }
  agent_heartbeats {
    TEXT heartbeat_id PK
    TEXT agent_runtime
    TEXT session_id
    TEXT task_urn
    TEXT status
    TEXT recorded_at
  }
  swarm_sessions {
    TEXT swarm_id PK
    TEXT plan_id
    TEXT title
    TEXT coordinator_runtime
    TEXT status
  }
  swarm_members {
    TEXT name PK
    TEXT swarm_id
    TEXT role
    TEXT runtime
    TEXT state
    TEXT task_urn
    INTEGER pid
  }
  swarm_messages {
    INTEGER seq PK
    TEXT swarm_id
    TEXT agent
    TEXT kind
    TEXT text
    TEXT task_code
  }
  swarm_threads {
    TEXT thread_id PK
    TEXT swarm_id
    TEXT title
    TEXT status
  }
  brain_meta {
    TEXT key PK
    TEXT value
  }

  nodes ||--o{ edges : "src_urn / dst_urn"
  nodes ||--o| embeddings : "urn"
  nodes ||--o| fts_index : "urn"
  nodes ||--o{ proof_ledger : "task_urn"
  nodes ||--o{ leases : "task_urn"
  nodes ||--o{ episodic_memory : "task_urn"
  nodes ||--o{ agent_heartbeats : "task_urn"
  swarm_sessions ||--o{ swarm_members : "swarm_id"
  swarm_sessions ||--o{ swarm_messages : "swarm_id"
  swarm_sessions ||--o{ swarm_threads : "swarm_id"
```
