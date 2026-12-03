# ADR-001: Unified Global Magpie Runner MCP and Subject Agent Adapter

## Status

accepted

## Context

Three components currently overlap across local agent execution and swarm coordination:

1. `magpie-llm` plugin (`~/.gemini/config/plugins/magpie-llm/mcp/`) implements an autonomous tool-calling Magpie runner (`magpie_agent_run`, `magpie_subswarm`, `magpie_audit_diff`, `magpie_job_status`, `magpie_job_cancel`), but it is tied to Antigravity's plugin directory and duplicates `git status` scope checking and workspace presence hooks.
2. `mw-taskos` (`plan-taskos`) already acts as the universal cross-IDE MCP control plane (`~/.plan-taskos/mesh.sqlite`, baseline-delta `scope-gate.ts`, `.plan/` DAG + Merkle proofs, Observatory `:4550`, and `sync-manager.ts` distributing skills to 24 coding agents).
3. `the-subject` contains `packages/provider-subject-agent` (`agentLoop.ts` with `contextKernel`, `greenAnchor`, `repoSkeleton`), which is coupled to `@thesubject/*` Effect workspace packages (`@thesubject/contracts`, `@thesubject/provider-core`, `@thesubject/llm-router`, `@thesubject/shared`).

Maintaining two separate swarm/runner MCP servers creates duplicated scope logic and forces every coding agent to install two MCPs. Extracting `provider-subject-agent` into a standalone repository right now would add 3-repo contract churn prematurely.

## Decision

Adopt a strict 3-layer separation without merging repositories and without premature extraction:

1. **Magpie Hub (`127.0.0.1:3425`)**: Pure local LLM router (`group/never-stuck`, `mw-code`, `mw-reason`) and shared utility MCP (`memory`, `vision`, `artifacts`, `web-search`).
2. **`mw-taskos` (`plan-taskos` binary + Observatory `:4550`)**: The single global MCP server (`plan-taskos mcp --allow-write`) for all coding agents (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro, The Subject). Port the autonomous Magpie job manager, tool-calling runner, wave subswarm scheduler, and hostile diff auditor into `mw-taskos/src/swarm/`, reusing `scope-gate.ts` (baseline-delta) and `mesh-store.ts` in-process.
3. **`the-subject`**: Remains the multi-surface GUI (Web/Desktop/Mobile) and home of `provider-subject-agent`. Register a `subject-agent` runtime adapter in `mw-taskos` (`src/swarm/builtin-adapters.ts`) so `mw-taskos` can invoke a future headless `subject agent run` CLI cleanly. Extract `provider-subject-agent` to its own repository only after that headless bridge is proven and decoupled from `OrchestrationV2*`.

## Verification Gates

- Unit tests per module in `test/*.test.ts` via `npx vitest run --config test/vitest.config.ts`
- `npx tsc --noEmit -p tsconfig.check.json`
- `plan-taskos lint unified-magpie-mcp --repo .` (`errors=0, conflicts=0, cycles=0`)
