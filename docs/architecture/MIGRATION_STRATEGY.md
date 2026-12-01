# MIGRATION_STRATEGY — Reversible Schema & Data Evolution

## 1. Versioning & Current Migration Pattern ([src/brain/schema.ts](file:///z:/repo/mw-taskos/src/brain/schema.ts))
- Schema version tracked inside `brain_meta` (`key = 'schema_version'`, currently `'1.0.0'`).
- **Additive Evolution:** New columns use idempotent `ALTER TABLE ... ADD COLUMN ... DEFAULT ...` (observed at line 226 for `leases.baseline_dirty_json`), guaranteeing existing DBs open cleanly with zero destructive drops.

## 2. Forward Migration Rules (For `PROP-01`, `PROP-03`, `PROP-05`)
Any future schema bump (`1.0.0 -> 1.1.0`) MUST follow this 5-step safety protocol:
1. **Automatic Backup:** Copy `.plan/.brain/taskos.sqlite` -> `taskos.sqlite.bak-<version>` before executing non-trivial DDL.
2. **Additive-First DDL:** Add new tables (`agent_telemetry_spans`) or nullable/defaulted columns (`leases.worktree_path TEXT DEFAULT ''`, `leases.pid INTEGER`) rather than dropping or renaming live columns in place.
3. **Staging Verification:** Run Vitest migration fixture tests importing a `v1.0.0` DB snapshot and asserting zero lost proofs, leases, or episodes.
4. **Canonical Reindex Recovery:** If a local index corrupts, `.plan/<id>/` Git files reconstruct `nodes`, `edges`, and `fts_index` via `plan-taskos reindex`.
5. **Reversible Rollback Plan:** Restore `taskos.sqlite.bak-<version>` + checkout prior CLI binary tag cleanly, with zero canonical `.plan/` data loss.
