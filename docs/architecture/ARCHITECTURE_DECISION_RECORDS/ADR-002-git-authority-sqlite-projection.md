# ADR-002 — Git Split-Authority + Rebuildable SQLite Projection

- **Status:** Accepted
- **Context:** AI plans, specs, and ownership rules must survive laptop cleanups, Git clones, and branch switches without binary database conflicts. Conversely, querying DAGs, leases, FTS5 search, and episodic memory needs fast indexed SQL.
- **Options Considered:**
  1. Store plans exclusively inside SQLite (loses Git diffability and mergeability).
  2. Store plans only as flat JSON/Markdown parsed on every command (slow for 2-hop KG queries and concurrent lease locking).
  3. **Split-Authority:** Git-tracked `.plan/<id>/` JSON + Markdown are canonical source of truth; `.plan/.brain/taskos.sqlite` is a rebuildable local index/operational state store (`plan-taskos reindex`).
- **Decision:** Adopt Split-Authority with explicit `sync` & read-only `reconcile` audit commands.
- **Trade-Offs & Consequences:** Writes to task completion must update both SQLite (`nodes`/`proof_ledger`) and `.plan/<id>/waves/*.json` cleanly; transient leases (`.leases.local.json`) remain node-local.
- **Revisit Conditions:** Revisit if distributed multi-writer conflict resolution across remote cloud databases becomes mandatory.
