/**
 * T13 — 13-table cognitive brain & swarm schema (idempotent DDL).
 *
 * Core tables: nodes, edges, fts_index (FTS5 porter unicode61), embeddings,
 * episodic_memory, proof_ledger, leases, brain_meta, agent_heartbeats;
 * Swarm tables: swarm_sessions, swarm_members, swarm_messages, swarm_threads.
 * Income Engine tables: income_atoms, income_release_ledger,
 * income_decisions, income_witness_reports (ADR-006).
 */

export const BRAIN_SCHEMA_VERSION = "1.0.0";

const NODES_DDL = `
CREATE TABLE IF NOT EXISTS nodes (
  urn TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  wave_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'backlog',
  delivery_stage TEXT NOT NULL DEFAULT 'local',
  owner_files TEXT NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`;

const EDGES_DDL = `
CREATE TABLE IF NOT EXISTS edges (
  src_urn TEXT NOT NULL,
  rel TEXT NOT NULL,
  dst_urn TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (src_urn, rel, dst_urn)
);
CREATE INDEX IF NOT EXISTS idx_edges_to ON edges (dst_urn);
CREATE INDEX IF NOT EXISTS idx_edges_rel ON edges (rel);
`;

const FTS_DDL = `
CREATE VIRTUAL TABLE IF NOT EXISTS fts_index USING fts5(
  urn UNINDEXED,
  kind UNINDEXED,
  plan_id UNINDEXED,
  title,
  body,
  tokenize = 'porter unicode61'
);
`;

const EMBEDDINGS_DDL = `
CREATE TABLE IF NOT EXISTS embeddings (
  urn TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vector BLOB NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`;

const EPISODIC_MEMORY_DDL = `
CREATE TABLE IF NOT EXISTS episodic_memory (
  episode_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'failure',
  summary_redacted TEXT NOT NULL,
  failure_pattern TEXT NOT NULL DEFAULT '',
  owner_files TEXT NOT NULL DEFAULT '[]',
  task_urn TEXT NOT NULL DEFAULT '',
  plan_id TEXT NOT NULL DEFAULT '',
  importance_bps INTEGER NOT NULL DEFAULT 5000,
  access_count INTEGER NOT NULL DEFAULT 0,
  last_accessed_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  reversible INTEGER NOT NULL DEFAULT 1,
  provenance_sha256 TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_episodic_status ON episodic_memory (status);
`;

const PROOF_LEDGER_DDL = `
CREATE TABLE IF NOT EXISTS proof_ledger (
  envelope_sha256 TEXT PRIMARY KEY,
  task_urn TEXT NOT NULL,
  task_code TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  wave_id TEXT NOT NULL DEFAULT '',
  verify_exit_code INTEGER NOT NULL,
  parent_proof_hashes TEXT NOT NULL DEFAULT '[]',
  merkle_root TEXT NOT NULL DEFAULT '',
  evidence_json TEXT NOT NULL DEFAULT '{}',
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_proof_task ON proof_ledger (task_urn);
`;

const LEASES_DDL = `
CREATE TABLE IF NOT EXISTS leases (
  lease_id TEXT PRIMARY KEY,
  task_urn TEXT NOT NULL,
  agent_runtime TEXT NOT NULL,
  session_id TEXT NOT NULL,
  model_tier TEXT NOT NULL DEFAULT 'flash',
  acquired_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  renewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  released INTEGER NOT NULL DEFAULT 0,
  baseline_dirty_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_leases_task ON leases (task_urn);
CREATE INDEX IF NOT EXISTS idx_leases_session ON leases (session_id);
CREATE INDEX IF NOT EXISTS idx_leases_agent ON leases (agent_runtime);
`;

const BRAIN_META_DDL = `
CREATE TABLE IF NOT EXISTS brain_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
`;

const NODE_INDEXES_DDL = `
CREATE INDEX IF NOT EXISTS idx_nodes_plan ON nodes (plan_id);
CREATE INDEX IF NOT EXISTS idx_nodes_code ON nodes (code);
CREATE INDEX IF NOT EXISTS idx_nodes_kind ON nodes (kind);
`;

const AGENT_HEARTBEATS_DDL = `
CREATE TABLE IF NOT EXISTS agent_heartbeats (
  heartbeat_id TEXT PRIMARY KEY,
  agent_runtime TEXT NOT NULL,
  session_id TEXT NOT NULL,
  task_urn TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'working',
  note TEXT NOT NULL DEFAULT '',
  model_tier TEXT NOT NULL DEFAULT 'fast',
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_heartbeats_recorded ON agent_heartbeats (recorded_at DESC);
`;

const SWARM_SESSIONS_DDL = `
CREATE TABLE IF NOT EXISTS swarm_sessions (
  swarm_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  coordinator_runtime TEXT NOT NULL DEFAULT 'universal',
  workspace_root TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`;

const SWARM_MEMBERS_DDL = `
CREATE TABLE IF NOT EXISTS swarm_members (
  name TEXT PRIMARY KEY,
  swarm_id TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL DEFAULT 'worker',
  runtime TEXT NOT NULL DEFAULT 'auto',
  model TEXT NOT NULL DEFAULT 'tier:standard',
  model_tier TEXT NOT NULL DEFAULT 'standard',
  state TEXT NOT NULL DEFAULT 'waiting',
  workspace_mode TEXT NOT NULL DEFAULT 'inherit',
  workspace_path TEXT NOT NULL DEFAULT '',
  task_code TEXT NOT NULL DEFAULT '',
  task_urn TEXT NOT NULL DEFAULT '',
  pid INTEGER,
  last_read_seq INTEGER NOT NULL DEFAULT 0,
  last_post_seq INTEGER NOT NULL DEFAULT 0,
  last_active_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_swarm_members_swarm ON swarm_members (swarm_id, state);
`;

const SWARM_MESSAGES_DDL = `
CREATE TABLE IF NOT EXISTS swarm_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  swarm_id TEXT NOT NULL DEFAULT 'default',
  agent TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'post',
  text TEXT NOT NULL,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  task_code TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_swarm_messages_swarm_seq ON swarm_messages (swarm_id, seq);
`;

const SWARM_THREADS_DDL = `
CREATE TABLE IF NOT EXISTS swarm_threads (
  thread_id TEXT PRIMARY KEY,
  swarm_id TEXT NOT NULL DEFAULT 'default',
  title TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  members_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`;

const MAGPIE_JOBS_DDL = `
CREATE TABLE IF NOT EXISTS magpie_jobs (
  job_id TEXT PRIMARY KEY,
  parent_job_id TEXT DEFAULT '',
  parent_session TEXT DEFAULT '',
  agent_name TEXT DEFAULT '',
  depth INTEGER DEFAULT 0,
  status TEXT NOT NULL,
  model TEXT DEFAULT '',
  turns INTEGER DEFAULT 0,
  tokens_in INTEGER DEFAULT 0,
  tokens_out INTEGER DEFAULT 0,
  last_progress_at TEXT DEFAULT '',
  log_file TEXT DEFAULT '',
  error_text TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_magpie_jobs_status ON magpie_jobs (status);
`;

/**
 * Income Engine tables (ADR-006).
 *
 * These record shipped value and proven delivery. No revenue or cost column
 * exists: the engine measures neither. Rows are append-only ledgers.
 */
const INCOME_ATOMS_DDL = `
CREATE TABLE IF NOT EXISTS income_atoms (
  atom_sha256 TEXT PRIMARY KEY,
  commit_sha TEXT NOT NULL UNIQUE,
  plan_id TEXT NOT NULL DEFAULT '',
  ci_state TEXT NOT NULL,
  ci_source TEXT NOT NULL DEFAULT '',
  ci_run_id TEXT NOT NULL DEFAULT '',
  ci_run_url TEXT NOT NULL DEFAULT '',
  artifacts_json TEXT NOT NULL DEFAULT '[]',
  proof_hashes_json TEXT NOT NULL DEFAULT '[]',
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_income_atoms_plan ON income_atoms (plan_id);
`;

const INCOME_RELEASE_LEDGER_DDL = `
CREATE TABLE IF NOT EXISTS income_release_ledger (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  atom_sha256 TEXT NOT NULL,
  prev_atom_sha256 TEXT NOT NULL DEFAULT '',
  merkle_root TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_income_ledger_atom ON income_release_ledger (atom_sha256);
`;

const INCOME_DECISIONS_DDL = `
CREATE TABLE IF NOT EXISTS income_decisions (
  decision_id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  chosen TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  task_urn TEXT NOT NULL DEFAULT '',
  supersedes TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_income_decisions_status ON income_decisions (status);
`;

const INCOME_WITNESS_REPORTS_DDL = `
CREATE TABLE IF NOT EXISTS income_witness_reports (
  report_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_income_witness_plan ON income_witness_reports (plan_id);
`;

/** Hierarchy / process-identity columns added to swarm_members (idempotent). */
export const SWARM_MEMBERS_MIGRATION_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ["parent_member", "TEXT DEFAULT ''"],
  ["depth", "INTEGER DEFAULT 0"],
  ["job_id", "TEXT DEFAULT ''"],
  ["pid", "INTEGER"],
  ["process_start_time", "TEXT DEFAULT ''"],
  ["host_id", "TEXT DEFAULT ''"],
  ["last_heartbeat_at", "TEXT DEFAULT ''"],
  ["crash_reason", "TEXT DEFAULT ''"],
  ["meta_json", "TEXT DEFAULT '{}'"],
];

export const BRAIN_SCHEMA_DDL: readonly string[] = [
  NODES_DDL,
  EDGES_DDL,
  FTS_DDL,
  EMBEDDINGS_DDL,
  EPISODIC_MEMORY_DDL,
  PROOF_LEDGER_DDL,
  LEASES_DDL,
  BRAIN_META_DDL,
  NODE_INDEXES_DDL,
  AGENT_HEARTBEATS_DDL,
  SWARM_SESSIONS_DDL,
  SWARM_MEMBERS_DDL,
  SWARM_MESSAGES_DDL,
  SWARM_THREADS_DDL,
  MAGPIE_JOBS_DDL,
  INCOME_ATOMS_DDL,
  INCOME_RELEASE_LEDGER_DDL,
  INCOME_DECISIONS_DDL,
  INCOME_WITNESS_REPORTS_DDL,
];

/** Apply the full idempotent schema to a brain store. */
export function initializeBrainSchema(store: { exec: (sql: string) => void }): void {
  for (const ddl of BRAIN_SCHEMA_DDL) {
    store.exec(ddl);
  }
  try {
    store.exec("ALTER TABLE leases ADD COLUMN baseline_dirty_json TEXT NOT NULL DEFAULT '[]';");
  } catch {
    // Column already exists on fresh or migrated DBs.
  }
  for (const [col, decl] of SWARM_MEMBERS_MIGRATION_COLUMNS) {
    try {
      store.exec(`ALTER TABLE swarm_members ADD COLUMN ${col} ${decl};`);
    } catch {
      // Column already exists.
    }
  }
  store.exec(
    `INSERT INTO brain_meta (key, value) VALUES ('schema_version', '${BRAIN_SCHEMA_VERSION}')
     ON CONFLICT(key) DO NOTHING;`
  );
}

export function getBrainMeta(store: { get?: unknown; exec: (sql: string) => void }, key: string): string | undefined {
  const getter = store as unknown as {
    get: (sql: string, ...params: unknown[]) => { value?: string } | undefined;
  };
  if (typeof getter.get !== "function") return undefined;
  const row = getter.get("SELECT value FROM brain_meta WHERE key = ?;", key);
  return row?.value;
}

export function setBrainMeta(
  store: { run: (sql: string, ...params: unknown[]) => unknown },
  key: string,
  value: string
): void {
  store.run(
    "INSERT INTO brain_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;",
    key,
    value
  );
}
