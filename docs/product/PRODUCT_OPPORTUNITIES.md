# PRODUCT_OPPORTUNITIES — Market Research & Value Discovery

**Research Date:** 2026-12-02 · Synthesized from verified 2025–2026 engineering, academic, and ecosystem sources.

## 1. Verified Industry & Academic Opportunity Signals
1. **Git Worktree Isolation Beyond Static Globs:** Tools like *Conductor* and modern parallel coding harnesses clone light per-agent **Git worktrees** so agents run `npm test`, linters, and builds inside isolated working directories without trashing shared `node_modules` or untracked caches (Research: *Conductor / Tembo multi-agent Git worktree patterns*, 2025–2026). TaskOS already has static `disjoint-prover.ts`; combining it with ephemeral per-worker Git worktrees eliminates the last class of shared-directory collisions (build caches, lockfiles, temp test outputs).
2. **Async MCP Tasks for Long Verification Cycles:** Model Context Protocol extensions recognize that builds and full test suites exceed synchronous stdio RPC timeouts (Research: *MCP Tasks specification & async tool execution*, 2025–2026). Adding async task handles (`task_id` status/poll) prevents IDE timeouts during `verify`.
3. **OpenTelemetry GenAI (`gen_ai.*`) Local FinOps Telemetry:** OpenTelemetry's `open-telemetry/semantic-conventions-genai` (`invoke_agent`, `execute_tool`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`) standardizes privacy-preserving agent trace attributes without storing raw prompt text. Local-first tools like `KryptosAI/agent-observability` prove developers strongly value per-session cost/tool granularity stored in local SQLite.
4. **Cross-Boundary Friction Between CLI Authoring & Visual Oversight:** While `Pameran Riot` and `FlowBoard` make *watching* agents effortless, *authoring* the first `.plan` bundle (`init` -> `wave add` -> `task add` -> `compile-spec`) still pushes non-CLI users back to terminal flags. Visual plan creation directly addresses onboarding drop-off.
5. **Proactive Self-Healing Classroom Maintenance:** Instead of waiting for a human *Wali Kelas* to notice an expired 15-minute lease or an un-consolidated episodic memory backlog, deterministic bounded automation (with immutable audit logs) removes manual chores safely.

## 2. Unsolved User Problems -> TaskOS Competitive Advantage
| Unsolved Developer Pain | Conventional Tool Workaround | TaskOS Advantage Opportunity |
|---|---|---|
| Two agents edit disjoint `.ts` files, yet both write `dist/` or SQLite test artifacts | Manual container scripts or broken repo state | **Meja Kerja Terpisah:** Auto-managed Git worktree per claimed task with fast branch merge on `complete` |
| Long test suites timeout IDE MCP tool calls | Agent retries blindly or skips verification | **Async MCP Task Handles:** Non-blocking start/poll verification with full captured logs |
| Blind spend across Claude/Codex/Gemini loops ("Which wave burned my tokens?") | Uploading code telemetry to SaaS observability clouds | **100% Local `gen_ai.*` + FinOps Ledger:** Local SQLite token/latency attribution per crayon & wave |
| Non-technical stakeholders cannot verify "Did tests actually pass?" | Pasting raw terminal scrollback into Slack/PRs | **Risograph Proof Certificate:** One-click signed HTML/Markdown `Stempel Bintang 100` card |
