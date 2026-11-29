# @moonwitness/plan-taskos — Cognitive WorkGraph OS CLI & Observatory

Standalone CLI, single-file native executable, stdio MCP server, and Realtime Web Observatory for atomic micro-task planning with a local SQLite Brain, DAG-Merkle proof-carrying completion, strict write-ownership isolation, OS-wide workspace auto-discovery, and local Magpie AI intelligence.

## What it does

- Decomposes multi-step goals natively (`init`, `wave add`, `task add`, `compile-spec`) into 1–3 file atomic micro-tasks with binary acceptance criteria and runnable verification gates.
- Executes an autonomous claim -> edit -> verify -> DAG-Merkle proof seal loop (`next --claim`, `claim`, `verify`, `complete --commit`) with claim-time baseline dirty-file capture and scoped multi-repo isolation.
- Launches a single-pane zero-CDN **Realtime Observatory (`plan-taskos serve`)** built with `@moonwitness/ui` & `@moonwitness/assets`: auto-discovers OS `repo*`, `.git/`, and `.plan/` directories (`~/.plan-taskos/registry.json`), tracks live agent leases/heartbeats via SSE, probes local services, and auto-connects to local Magpie AI (`http://127.0.0.1:3425/v1`, model `group/never-stuck`).
- Supports idempotent `plan-taskos serve --daemon --if-not-running` so AI agents auto-start the observatory safely and skip cleanly when already running.

## Quick start

```bash
# First-time owner onboarding: scans OS repos, probes Magpie AI, syncs skills,
# writes MCP config, registers Windows autostart / Linux systemd user service, and starts Observatory
plan-taskos setup

# Start Observatory with zero flags (auto-discovers OS workspaces & connects to Magpie :3425)
npx @moonwitness/plan-taskos serve --open

# Or via compiled native binary (Windows)
plan-taskos serve --open

# Inspect or manage OS autostart service (Windows ONLOGON/HKCU Run, Linux systemd --user)
plan-taskos service status
plan-taskos service print-systemd

# AI agent idempotent startup + loop
plan-taskos serve --daemon --if-not-running
plan-taskos status --repo z:\repo
plan-taskos next --claim --agent <runtime> --session <id> --repo z:\repo
plan-taskos heartbeat V5-02 --agent <runtime> --status working --repo z:\repo
plan-taskos complete V5-02 --session <id> --commit --repo z:\repo

# Query local Magpie Intelligence on live progress/blockers
plan-taskos ask "Which tasks are ready and who is working on what?"
```

## Commands

| Command | Purpose |
|---|---|
| `setup [--port 4550] [--dry-run] [--uninstall] [--no-service]` | One-command owner onboarding: OS scan, Magpie AI probe, skill sync, MCP config, Windows/systemd autostart, start Observatory |
| `service [install\|uninstall\|status\|start\|stop\|print-systemd]` | Manage Windows autostart (`ONLOGON` / `HKCU Run`) or Linux `systemd` user unit |
| `serve [--port 4550] [--daemon] [--if-not-running] [--open]` | Start OS-auto-discovering Realtime Observatory UI + SSE + Magpie AI |
| `registry [list\|scan]` | List or rescan OS folders (`repo*`, `.git/`, `.plan/`) into `~/.plan-taskos/registry.json` |
| `ask <question> [--mode diagnose\|dispatch\|health\|ask]` | Query local Magpie AI (`http://127.0.0.1:3425/v1`, `group/never-stuck`) on live WorkGraph |
| `init <plan-id> --title <t>` | Scaffold a new `.plan/<id>/` bundle |
| `wave add <plan-id> --id <W> --title <t>` | Add wave JSON + spec Markdown shard |
| `task add <plan-id> --wave <W> --code <C> ...` | Add schema-validated micro-task + 1:1 spec section |
| `compile-spec [plan-id] --from <blueprint.json>` | Compile compact JSON blueprint into lint-clean bundle |
| `status [plan-id]` | Show wave completion percentage, leases, and ready frontier |
| `lint [plan-id]` | Validate AJV schemas, spec parity, ownership disjointness, cycles, and proofs |
| `reindex` | Rebuild `.plan/.brain/taskos.sqlite` from Git |
| `dag [plan-id]` | Compute wave stats, ready frontier, and Critical Path |
| `next [plan-id] [--claim]` | Compile O(1) Cognitive Micro-Brief and claim exclusive lease |
| `recall <query>` / `impact <file-or-urn>` | Hybrid BM25 recall and 2-hop dependency blast radius |
| `claim` / `verify` / `complete [--commit]` / `fail` / `block` | Atomic lease, command runner, DAG-Merkle proof sealer, circuit breaker |
| `heartbeat <task> --agent <id>` / `lease [list\|reap]` / `watch` | Cross-agent live telemetry, stale lease cleanup, terminal live watch |
| `export-swarm [plan-id] --wave <W>` | Emit disjoint worker briefs routed by capability tier |
| `sync [--target md\|taskos\|docs\|github\|orm]` | Run Split-Authority projection adapters |
| `reconcile <plan-id> [--target local,taskos] [--json]` | Read-only authority/projection drift report |
| `doctor` | Verify bundle schemas, SQLite integrity, proof chains, and stale leases |
| `mcp [--allow-write]` | Start stdio JSON-RPC MCP server |

## Verify

```bash
bun run ui:build
bun run build
bun run test
```

## Configuration

| File / Env | Purpose |
|---|---|
| `.plan/<id>/manifest.json` | Execution policy, universal capability tiers (`fast\|standard\|deep\|human`), `model_routing`, wave index |
| `.plan/<id>/waves/W{n}.json` & `specs/W{n}.md` | Structured 6-plane task IR paired 1:1 with fenced Markdown specs |
| `~/.plan-taskos/registry.json` | Auto-discovered OS workspace registry (`plan-hub`, `repo-hub`, `git-repo`) |
| `TASKOS_AI_BASE_URL` / `TASKOS_AI_MODEL` / `TASKOS_AI_API_KEY` | Override local AI endpoint (defaults: `http://127.0.0.1:3425/v1`, `group/never-stuck`, `magpie`) |

## Notes

- **Vendor-neutral & local-first.** Canonical capability tiers (`fast`, `standard`, `deep`, `human`) map dynamically to any local or hosted runtime, while remaining backward-compatible with `flash`, `neon`, `argon`.
- **Read-only reconciliation.** `reconcile` compares canonical plans with supported local and TaskOS projections without changing leases or lifecycle state; MCP exposes `plan_reconcile`, and Observatory serves `GET /api/reconciliation?plan_id=<id>`.
- Installed skills sync automatically into `~/.gemini/config/skills/plan-taskos` and `~/.agents/skills/plan-taskos` via `scripts/install-cli.ps1`.
