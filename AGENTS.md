# AGENTS.md — TaskOS repo guide for coding agents

This file is the entry point for any coding agent working in `z:\repo\mw-taskos` (branch `dev`). Read it before editing files. TaskOS enforces strict write ownership; documentation and config must stay consistent with the code so verification gates remain meaningful.

## Repository structure

```text
src/
  cli*.ts              # CLI entrypoint and commands (authoring, exec, ops, swarm, setup)
  core/                # loader, validator, policy, dag, proof validation, urn
  runner/              # lease-manager, scope-gate, verifier, proof-runner, autopilot
  brain/               # storage adapters (sqlite/d1/turso), KG, episodic memory, merkle-dag
  server/              # Observatory HTTP, SSE, discovery, service-manager
  swarm/               # session/member/message manager, runtime spawner, telemetry
  adapters/            # docs, github, orm-http, plan-md, swarm, taskos-v2, telemetry
  mcp/                 # stdio JSON-RPC server + tool registry
ui/                    # React 19 + Vite UI (embedded into src/server/generated/embedded-ui.ts)
schemas/               # JSON Schema: manifest, wave, document, proof
scripts/               # build, CI guards, verify/smoke helpers
tests/ test/           # Vitest suites (see test/vitest.config.ts)
docs/                  # architecture, API, product, release documentation
.plan/                 # plan bundles, specs, evidence, SQLite Brain, local leases
```

## Mandatory commands

Run these from the repo root (`z:\repo\mw-taskos`):

```bash
bun install                         # install dependencies (pinned via bun.lock)
bun run typecheck                   # TypeScript check (tsc --noEmit -p tsconfig.check.json)
bun run test                        # typecheck + full Vitest suite
bun run test -- tests/<file>.test.ts # focused suite during a task
bun run build                       # sync schemas/UI then compile TypeScript
bun run lint                        # static lint gate
bun run format:check                # build/format guard
bun run verify:smoke                # smoke test + benchmark
```

PowerShell rule: never chain commands with `&&`; use `;` and check `$LASTEXITCODE`.

## File ownership rules

1. Edit only files listed in the task's `governance.owner_files` / `governance.owner_globs`. Never modify unrelated paths.
2. Never touch `.plan/.brain/`, `.plan/*/.leases.local.json`, compiled binaries (`.bin/`, `*.exe`, `*.dll`), or another agent's plan state.
3. Do not commit, push, or create PRs unless the task explicitly instructs it. Commit only owned paths via `git commit --only` when instructed.
4. Verify with the task's exact verification command; do not claim completion unless its exit code is 0.
5. Keep documentation assertions aligned with executable tests (for example, this file, `README.md`, and `tests/agent-config.test.ts` must agree on structure, commands, and ownership rules).

## Agent config sources

- This repository file: `AGENTS.md` (repo-local scope).
- Global plan-taskos skill: `C:\Users\bjo16\.gemini\config\skills\plan-taskos\SKILL.md` (vendor-agnostic WorkGraph discipline).
- Optional host adapters under `~/.agents/skills/plan-taskos`, `~/.gemini/config/skills/plan-taskos`, `~/.claude/skills/plan-taskos`, and similar directories are synced by `plan-taskos setup`; they must not override the ownership rules above.

See [README.md](./README.md) for product overview, CLI cheat sheet, and architecture.
