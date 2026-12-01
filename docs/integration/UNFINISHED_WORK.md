# UNFINISHED_WORK — Transparent Residual Backlog & Deferrals

Per engineering honesty standards, every item below is **NOT** claimed complete and remains explicitly tracked for future post-`v1.0.0` sprints:

| Item / Proposal | Category | Current State | Why Deferred / Blockers |
|---|---|---|---|
| **Full Drag-and-Drop Multi-Wave Plan & File-Glob Studio (`PROP-02` Extended)** | UI Feature | Empty-state `QuickPlanInitForm.tsx` (`POST /api/plans/init`) IS live; visual multi-wave task dependency + file-tree glob picker is NOT built yet | Requires dedicated `/api/repo/tree` endpoint & multi-step authoring drawer |
| **Per-Worker Git Worktree Execution Mode (`PROP-01`)** | Runner Isolation | Swarm table schema stores `workspaceMode`; `runner/lease-manager` & `proof-runner` still operate in primary repo root | Requires cross-platform Windows worktree lock/cleanup stress testing |
| **Async MCP Task Handles (`PROP-04`)** | MCP Protocol | Synchronous MCP tools run cleanly; async polling handle for >60s builds deferred | Needs MCP client polling spec validation across Claude/Codex/Cursor |
| **Local OTel `gen_ai.*` & FinOps Cost Ledger (`PROP-05`)** | Telemetry | Process/model/lease telemetry works live; token usage & USD estimation spans deferred | Needs additive `agent_telemetry_spans` SQLite migration (`v1.1.0`) |
| **Risograph Proof Certificate Export (`PROP-07`)** | Export | `ProofChainView` & CLI proofs work live; standalone printable HTML certificate export deferred | Low risk enhancement for Sprint 3 |
| **Tab Consolidation (`?tab=connect` vs `?tab=proof-chain`) & Badge Stripe Refinement** | UX Polish | Both tabs live cleanly without errors; `success` badge stripe contrast behind white text can be simplified | Minor visual polish |
| **Remote Cloud DB / Live Magpie AI E2E Verification** | External Integration | Adapter code & mocked tests pass (`552/552`); live Cloudflare D1 / Turso / `:3425` Magpie server were offline/unprovisioned during QA | Environment-dependent optional external services |
