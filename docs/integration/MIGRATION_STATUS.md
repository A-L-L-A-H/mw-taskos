# MIGRATION_STATUS — Schema, Policy & Backward Compatibility

1. **SQLite Schema Version (`brain_meta.schema_version`):** Remains cleanly at `"1.0.0"` (`src/brain/schema.ts`), with comment accurately updated to document the **13-table + 13-index** Brain & Swarm store. Existing databases migrate automatically via additive `ALTER TABLE` guards.
2. **Centralized Policy Backward Compatibility (`src/core/policy.ts`):**
   - Repos without `.plan/policy.json` inherit safe defaults (`leaseTtlSec: 900`, `maxParallel: 3`, `autoReapEnabled: true`, `autoReapIntervalSec: 60`, `autoSleepEnabled: true`, `autoSleepMinEpisodes: 20`, `strictPreflight: false`).
   - Invalid or extreme override values clamp cleanly (`warnings[]` surfaced via `GET /api/policy`) rather than throwing fatal startup crashes.
3. **API & Route Additions:**
   - Added `POST /api/plans/init`, `GET /api/policy`, `GET /api/automation/status`, `POST /api/automation/run`.
   - Zero breaking changes to existing routes (`/api/snapshot`, `/api/stream`, `/api/plans/:id/reindex`, `/api/proofs`, etc.), CLI `--json` flags, `TAB_GROUPS`, or `FlowLaneId`.
4. **Embedded UI Asset Packaging:** Both [embedded-ui.ts](file:///z:/repo/mw-taskos/src/server/generated/embedded-ui.ts) (via `sync-ui.mjs`) and disk serving ([observatory-http.ts](file:///z:/repo/mw-taskos/src/server/observatory-http.ts)) serve `.webp`, `.jpg`, and `.jpeg` assets with proper image MIME types.
