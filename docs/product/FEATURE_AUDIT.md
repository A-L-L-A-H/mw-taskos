# FEATURE_AUDIT — Complete Forensic Feature Inventory & Classification

**Audit Date:** 2026-12-02 · **Scope:** All CLI, Core, Brain, Runner, MCP, Server, and 16 Observatory UI capabilities (`z:\repo\mw-taskos`).

## 1. Strategic Classification Summary
- **KEEP (Core Moats):** Disjoint Ownership Prover, Baseline-Aware Scope Gate, DAG-Merkle Proof Sealing, SQLite 7-Table Brain + Non-REM Episodic Memory, Stdio MCP Server, Riot Stage Canvas, 4-Lane FlowBoard, Single-Binary Quick-Launcher.
- **IMPROVE (High-ROI Friction Removal):** `plan-taskos setup` auto-configuration, `autopilot` dispatcher, `preflight` impact checks, nested sub-panel Crayon terminology inside `ui/src/components/panels/*`.
- **CONSOLIDATE (Reduce Redundant Navigation Overlap):**
  1. `ProofsAndConnectView` (`?tab=connect`) + `ProofChainView` (`?tab=proof-chain`): Both display proof lists (`proof_ledger`), overlapping conceptually; keep `?tab=connect` focused strictly on **Agent Connect / MCP / Skill Templates**, redirecting deep proof inspection exclusively to **Rantai Stempel (`?tab=proof-chain`)**.
  2. `CommandView` lease sidebar (`AgentsLeases`) + `OperationsView` (`Pinjam Crayon`): Consolidate deep lease filtering/reaping inside `Pinjam Crayon`, keeping `Papan Piket` clean as a concise task+claim trigger.
- **REBUILD / REPLACE:** None (existing engineering core passes `545/545` tests cleanly; refactor selectively via roadmap rather than destructive rewrites).
- **REMOVE:** Zero removals recommended without impact—every exposed module traces cleanly to active routes or CLI commands.
- **MISSING (High-Value Capability Gaps):** Per-worker Git Worktree Isolation, Visual Plan & Boundary Studio in UI, Guarded Self-Healing Daemon Watchdog, Async MCP Tasks, OpenTelemetry GenAI (`gen_ai.*`) Local Export & FinOps Cost Ledger, Risograph Proof Certificate Export.

---

## 2. Detailed Feature Inventory Matrix

| Feature | Business Purpose & User Problem | Implementation & Dependencies | Limitations / Tech Debt | Classification & Opportunity |
|---|---|---|---|---|
| **Disjoint Ownership Prover** | Prevent multi-agent file collisions before execution starts | `src/core/disjoint-prover.ts` (`depends_on` transitive closure + `globsMayOverlap`) | Operates statically on declared patterns only; assumes shared working tree | **KEEP** — Pair with Git worktree isolation (`PROP-01`) |
| **Baseline-Aware Scope Gate & Proof Runner** | Stop fake completion by verifying out-of-scope edits & test exit codes | `src/runner/scope-gate.ts`, `src/runner/proof-runner/` (`baseline_dirty_json`, `collectSiblingScopePatterns`, Merkle ledger) | `handleLeaseClaim` uses hardcoded `ttlSec: 1800` vs `claimTaskLease` default `900s` (`lease-manager.ts`); no centralized policy file | **IMPROVE** — Centralize TTL & retry policy in `policy.json` (`PROP-08`) |
| **Atomic Lease Manager (`leases`)** | Lock-free concurrent task claims (`BEGIN IMMEDIATE`) & reaper | `src/runner/lease-manager.ts`, `leases` SQLite table + `.leases.local.json` | Requires manual `lease reap` / button click when an agent dies mid-task | **IMPROVE** — Add opt-in guarded auto-reap timer (`PROP-03`) |
| **SQLite Brain, KG & Non-REM Sleep** | Persist DAG nodes, edges, FTS5 search, 2-hop impact, & episodic pitfalls locally | `src/brain/{schema,storage,knowledge-graph,episodic-memory,hybrid-recall}.ts` (7 tables) | Requires manual `sleep` / `reindex`; detail fetches preserve `access_count` nicely but no proactive IDE push warnings | **KEEP / IMPROVE** — Auto-sleep on idle & pre-edit MCP advisories (`PROP-03`, `PROP-06`) |
| **Stdio JSON-RPC MCP Server** | Expose TaskOS safely to Claude, Cursor, Gemini CLI, Codex, etc. | `src/mcp/{stdio-server,tools,swarm-tools}.ts` | Synchronous tool request-response stalls or times out on long multi-minute `verify` suites | **IMPROVE** — Support async MCP Tasks polling (`PROP-04`) |
| **CLI Onboarding & Quick-Launcher** | Zero-friction startup (`setup`, `.exe` double-click, `doctor`, `preflight`, `autopilot`) | `src/cli.ts`, `src/cli-setup.ts`, `src/cli-preflight.ts`, `src/runner/autopilot.ts` | Creating plans (`init`, `wave add`, `task add`, `compile-spec`) still requires terminal commands | **IMPROVE** — Add Visual Plan Studio (`PROP-02`) |
| **Observatory 16-Tab Web UI** | Real-time spatial & forensic inspection (`FlowBoard`, `RiotStage`, `WorkGraph`, `ProofChain`, `Radar`) | `ui/src/components/{views,panels,riot}/`, `observatory-server.ts` SSE | Slight surface overlap between `connect` vs `proof-chain` and `command` vs `operations`; some nested panel headings need Crayon polish | **CONSOLIDATE / IMPROVE** — Sharpen tab boundaries & child panel copy |
| **Swarm Coordinator & 24-Agent Ecosystem** | Auto-detect 24 IDEs/CLIs, sync `SKILL.md` + MCP, spawn workers on shared board | `src/swarm/{detector,agent-ecosystem,agent-telemetry,runtime-spawner,swarm-engine}.ts` | Tracks live processes/heartbeats/leases, but lacks structured LLM token/cost attribution per wave | **IMPROVE** — Add `gen_ai.*` local cost ledger (`PROP-05`) |
| **Split-Authority Adapters (`sync`, `reconcile`, `intake`)** | Project `.plan/` state to Markdown, GitHub issues/PRs, ORM HTTP, Swarm | `src/adapters/*.ts`, `src/reconciliation/index.ts` | Read-only audit works cleanly; lacks standalone shareable Risograph Proof Certificate export for human PR reviewers | **KEEP / IMPROVE** — Add Risograph Proof Card export (`PROP-07`) |
