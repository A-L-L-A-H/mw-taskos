# DOMAIN_MODEL — Bounded Contexts, Aggregates, Invariants & Events

## 1. Bounded Contexts & Clear Module Ownership

| Bounded Context | Owning Directory | Core Responsibility |
|---|---|---|
| **Planning & Verification** | `src/core/` | Parse/validate `.plan/` manifests & waves, prove static disjoint `owner_files`, compute DAG & critical path, scrub secrets |
| **Execution & Leases** | `src/runner/` | Acquire/renew/reap atomic leases, capture dirty baselines, run allowlisted verify cmds, seal Merkle proofs, dispatch autopilot |
| **Cognitive Brain & Memory** | `src/brain/` | Persist SQLite tables, index Git shards (`reindex`), 2-hop blast-radius KG queries, BM25+Ollama recall, Non-REM sleep |
| **Swarm & Ecosystem** | `src/swarm/` | Detect 24 coding IDEs/CLIs, provision skills/MCP, coordinate swarm members/threads/messages |
| **Observatory & Projections** | `src/server/`, `src/adapters/`, `src/reconciliation/`, `src/mcp/` | External transports (HTTP/SSE, stdio MCP, GitHub/Markdown/Docs adapters) |

## 2. Core Aggregates, Entities & Value Objects
- **Aggregate Root — `PlanBundle` (`manifest.json` + `waves[]` + `tasks[]`):** Identified by `plan_id`. Enforces DAG acyclicity (`cycles.length === 0`) and static pairwise disjointness (`DisjointOwnershipProof`).
- **Aggregate Root — `TaskLease` (`leases` table):** Keyed by `task_urn`. Value Objects: `WorkURN`, `ModelTier` (`fast|flash|standard|deep|neon|human`), `baseline_dirty_json`.
  - *Invariant:* At most one active (`released = 0 AND expires_at > now`) lease per `task_urn`. Only matching `session_id` can renew or release without reap.
- **Aggregate Root — `ProofEnvelope` (`proof_ledger` + `evidence/<task>.proof.json`):** Keyed by immutable SHA-256 `envelope_sha256`.
  - *Invariant:* Sealed ONLY if predecessor `depends_on` are terminal (`done|skipped`), verify commands exit `0`, and changed files outside baseline fall strictly inside owned scope & outside active sibling scopes.
- **Domain Entity — `EpisodicMemory` (`episodic_memory`):** Redacted failure/fix lessons (`summary_redacted`, `importance_bps`, `provenance_sha256`).
- **Domain Events:** `plan:changed`, `lease:changed`, `agent:changed`, `swarm:changed`, `snapshot:requested` (emitted inside `ObservatoryEventBus`).
