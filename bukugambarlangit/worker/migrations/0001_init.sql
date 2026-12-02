-- bukugambarlangit-worker D1 schema (mw-taskos-cloud)
-- Migration 0001: initial tasks, workspaces, applied_mutations, and sync_audit tables.

CREATE TABLE IF NOT EXISTS tasks (
  tenant_id TEXT NOT NULL,
  urn TEXT NOT NULL,
  source TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private',
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, urn)
);

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_visibility_deleted_updated
  ON tasks (tenant_id, visibility, deleted, updated_at);

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_updated
  ON tasks (tenant_id, updated_at);

CREATE TABLE IF NOT EXISTS workspaces (
  tenant_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_workspaces_tenant_updated
  ON workspaces (tenant_id, updated_at);

CREATE TABLE IF NOT EXISTS applied_mutations (
  mutation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_applied_mutations_tenant
  ON applied_mutations (tenant_id, applied_at);

CREATE TABLE IF NOT EXISTS sync_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  op TEXT NOT NULL,
  urn TEXT,
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_audit_tenant_occurred
  ON sync_audit (tenant_id, occurred_at);
