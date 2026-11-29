---
name: plan-taskos
description: Universal, vendor-agnostic Cognitive WorkGraph OS for decomposing any multi-step engineering goal into atomic micro-tasks with a local SQLite Brain, DAG-Merkle completion proofs, strict write-ownership isolation, native CLI authoring (`init`, `wave add`, `task add`, `compile-spec`), parallel worker dispatch (`export-swarm`), and stdio MCP integration.
---

# Plan-TaskOS: Universal Cognitive WorkGraph OS

Use this skill from any coding agent, CLI runtime, local LLM (Ollama, LM Studio, llama.cpp), IDE assistant, or cloud model (Claude, Codex/OpenAI, Gemini, DeepSeek, Qwen, RockSoul). Every artifact stays offline inside `.plan/<plan-id>/` as Markdown + JSON shards backed by a gitignored SQLite Brain (`.plan/.brain/taskos.sqlite`).

---

## 1. Universal Model Capability Tiers (Vendor-Agnostic)

Plans describe task difficulty using **capability tiers**, never vendor product names. The host runtime or orchestrator maps capability tiers in `execution_policy.model_routing`:

| Canonical Tier | Legacy Alias | Capability Profile | Example Local Models | Example Cloud / Hosted Models |
|---|---|---|---|---|
| `fast` | `flash` | Low latency, deterministic, narrow 1-3 file edits, formatting, tests | `ollama/qwen2.5-coder:7b` | Haiku / Mini / Flash / Lite |
| `standard` | `neon` | Balanced reasoning, multi-file wiring, debugging, API contracts | `ollama/qwen2.5-coder:32b` | Sonnet / GPT-4o / Pro |
| `deep` | `argon` | High-risk security, distributed consensus, deep refactor, architecture | `llama.cpp/deepseek-r1-70b` | Opus / o3 / Deep Think |
| `human` | `human` | External side effects (credentials, money, DNS, manual sign-off) | Interactive CLI / prompt | Human escalation gate |

- Failed tasks automatically escalate along `execution_policy.escalation_chain` (`["fast", "standard", "deep", "human"]`).
- Both canonical (`fast|standard|deep|human`) and legacy (`flash|neon|argon|human`) names pass schema validation. Always configure new plans with `fast|standard|deep|human`.

---

## 2. Research-First Evidence Protocol

Complete before decomposing risky changes:

1. Define the architectural decision and the exact failure mode to prevent.
2. Open primary sources (repo source files, official specs, papers, release changelogs) and record claims in `.plan/<plan-id>/evidence/evidence-ledger.json` (`id`, `source_type`, `title`, `url`, `accessed_at`, `claim`, `relevance`, `confidence`, `verified`).
3. Only mark `verified: true` after reading the primary source in the same run. Never treat search snippets or trending heuristics as proof.
4. Author `.plan/<plan-id>/ADR-001-<plan-id>.md` using [adr.template.md](templates/adr.template.md): document mainstream patterns vs deliberate departures and exact verification gates.
5. Do not fabricate missing verification outputs; if blocked by missing evidence or failed gates, stop and record `plan-taskos fail` or `plan-taskos block`.

---

## 3. Micro-Task Decomposition & Scope Discipline

- **File Budget:** 1 to 3 exact paths in `governance.owner_files`. Overflow directories or glob patterns go in `governance.owner_globs` (using forward-slash POSIX paths; in multi-repo workspaces prefix every path with `<repo>/`, e.g. `mw-core/src/index.ts`).
- **Acyclic Frontier (`disjoint-prover`):** Two tasks can share a path/glob ONLY if one depends on the other (`graph.depends_on` uses task `code`, e.g. `["T01"]`).
- **Spec 1:1 Parity:** Every task `code` must have a matching `## <CODE>` section in `specs/<wave-id>.md` and an entry in `knowledge.spec_files`.
- **Binary Acceptance Rubric (No Fluff):**
  - Maximum 5 `acceptance_criteria` per task.
  - Every criterion must evaluate cleanly to true or false via a command or deterministic assertion.
  - Forbidden words/punctuation in titles, `acceptance_criteria`, and `do_not`: em dashes, `proper`, `better`, `modern`, `clean`, `nice`, `good`, `best`, `optimized`, `robust`, `scalable`, `efficient`, `seamless`, `intuitive`, `elegant`, `smooth`, `user-friendly`, `bagus`, `rapih`, `State of the Art`, `AI Powered`, `Best Practice`.
  - Bad: `"Make auth handling cleaner and more robust."`
  - Good: `"auth.ts rejects expired JWT with HTTP 401 code TOKEN_EXPIRED in auth.test.ts."`

---

## 4. Native CLI Plan Authoring (Zero External Script Glue)

Author complete plans natively without writing external Python or shell JSON generators:

```bash
# 1. Scaffold a starter plan bundle
plan-taskos init <plan-id> --title "My Feature"

# 2. Add additional waves (creates waves/<W>.json + specs/<W>.md + updates manifest)
plan-taskos wave add <plan-id> --id W1 --title "Wave 1: Core" --depends-on W0

# 3. Append individual tasks (auto-writes spec stub + checks schema & DAG immediately)
plan-taskos task add <plan-id> --wave W1 --code T01 --title "Add JWT middleware" --owner "src/auth.ts,tests/auth.test.ts" --verify "bun test tests/auth.test.ts" --ac "Expired JWT returns 401;tests/auth.test.ts exits 0" --tier fast --risk R1

# 4. Or compile a complete multi-wave plan from one compact blueprint JSON
plan-taskos compile-spec <plan-id> --from blueprint.json

# 5. Validate full bundle before execution
plan-taskos lint <plan-id>
```

---

## 5. Read-Only Reconciliation

Before claiming or modifying work, audit a plan's canonical specification against its projections:

```bash
plan-taskos reconcile <plan-id> --target local,taskos --json
```

The command is read-only. Exit code `0` means all selected projections are in sync; exit code `2` means drift, conflict, or unreadable input. It never creates leases or changes task lifecycle. The same report is available through MCP as `plan_reconcile` and Observatory as `GET /api/reconciliation?plan_id=<id>`.

For historical plans such as `empire-convergence-v4`, inspect only. Do not activate, claim, or swarm them. `sovereign-empire-v5` remains the execution authority.

## 6. Autonomous Execution Loop (Single Agent & Parallel Swarm)

### Single-Agent Loop
```bash
plan-taskos serve --daemon --if-not-running
plan-taskos reindex --repo <root>
plan-taskos status [plan-id] --repo <root>
plan-taskos next [plan-id] --claim --agent <runtime-name> --session <id> --repo <root>
# Edit ONLY the task's owner_files / owner_globs
plan-taskos heartbeat <task-id> --agent <runtime-name> --status working --repo <root>
plan-taskos verify <task-id> --plan <plan-id> --repo <root>
plan-taskos complete <task-id> --plan <plan-id> --session <id> --commit --repo <root>
plan-taskos sleep --repo <root>
```

Notes on Observatory, Owner Onboarding, OS Auto-Discovery, and Local Intelligence:
- Always ensure `plan-taskos serve --daemon --if-not-running` is up at session start; if port `4550` is already active, it exits `0` immediately without conflicting.
- For one-time owner onboarding + OS auto-startup, run `plan-taskos setup` (scans OS workspaces, probes local Magpie AI, syncs global skills, writes `~/.plan-taskos/mcp.json`, registers Windows auto-startup / Linux `systemd` user service `~/.config/systemd/user/plan-taskos.service`, and starts Observatory). Manage the background service via `plan-taskos service [install|uninstall|status|start|stop|print-systemd]`.
- For owners/humans, run bare `plan-taskos serve` (zero flags): it auto-discovers folders named `repo*`, `.git/` repos, and `.plan/` bundles across OS drives, updates `~/.plan-taskos/registry.json`, and auto-connects to local Magpie AI (`http://127.0.0.1:3425/v1`, model `group/never-stuck`, apiKey `magpie`).
- Run `plan-taskos registry scan` to refresh discovered workspaces or `plan-taskos ask "<question>" [--mode diagnose|dispatch|health|ask]` for AI diagnostics over the live WorkGraph snapshot.

### Multi-Agent / Parallel Worker Dispatch (Universal Vendor-Agnostic Swarm)
ALL multi-agent orchestration (`/swarm`, subagents, parallel coding CLIs) MUST route through `plan-taskos swarm` + `plan-taskos mcp` as the single WorkGraph control plane and blackboard — never rely on vendor-locked coordination alone. Host runtimes (Antigravity, xKiro/Kiro/KiroCrew, xKCode, Claude Code, Codex, Gemini CLI, OpenCode, Cursor, Qoder, RockSoul, Aider, local Magpie) act strictly as execution workers:

```bash
# 1. Start/name swarm & organize threads (writes SQLite + .plan/.swarm/plan.json)
plan-taskos swarm title "Feature Wave" --plan <plan-id> --repo <root>
plan-taskos swarm thread --id t-core --title "Core Engine" --goal "Complete W1" --members "worker-a,worker-b" --repo <root>

# 2. Add disjoint workers (claims WorkGraph lease, compiles Micro-Brief, posts #seq brief; add --spawn for headless CLI execution)
plan-taskos swarm add worker-a --task T01 --runtime auto --workspace inherit --repo <root>
plan-taskos swarm add worker-b --task T02 --runtime universal-ai --workspace worktree --spawn --repo <root>
plan-taskos swarm add monitor --role monitor --repo <root>

# 3. Worker loop: read -> claim/heartbeat -> verify -> complete -> post [done] -> wait
plan-taskos swarm read --since 0 --agent worker-a --repo <root>
plan-taskos heartbeat T01 --agent worker-a --status working --repo <root>
plan-taskos verify T01 --plan <plan-id> --repo <root>
plan-taskos complete T01 --plan <plan-id> --session swarm-worker-a --repo <root>
plan-taskos swarm post --agent worker-a "@coordinator [done] T01 sealed" --repo <root>
plan-taskos swarm wait --agent worker-a --since <head> --repo <root>

# 4. Stall monitor, model switch & cleanup (kill releases leases & removes temp worktrees)
plan-taskos swarm monitor --stall-minutes 15 --repo <root>
plan-taskos swarm model worker-a --model tier:deep --reason "quota fallback" --repo <root>
plan-taskos swarm kill worker-a --repo <root>
```

4. **Concurrent Shared-Worktree Exemption:** `complete` allows sibling files actively leased or concurrently completed in the same plan while failing closed (`SCOPE_VIOLATION`) on any unowned edit.
5. **Verify before Retry:** on failure, run `plan-taskos recall "<error or file>"` and `plan-taskos fail <id> --reason "<root cause>"` before retrying at the escalated capability tier (`fast -> standard -> deep`).

See [templates/swarm-protocol.md](templates/swarm-protocol.md), [templates/swarm-coordinator.prompt.md](templates/swarm-coordinator.prompt.md), [templates/swarm-worker.prompt.md](templates/swarm-worker.prompt.md), [templates/swarm-monitor.prompt.md](templates/swarm-monitor.prompt.md), and [templates/universal-steering.md](templates/universal-steering.md).

---

## 6. Brain Intelligence, Projections & MCP Server

- **Brain Queries:**
  - `plan-taskos recall "<query>" --repo <root>`: hybrid BM25 + optional local embedding recall across episodes, specs, ADRs, and nodes.
  - `plan-taskos impact <file-or-urn> --repo <root>`: 2-hop blast radius across tasks and invariants.
  - `plan-taskos doctor --repo <root>`: validates bundle schemas, SQLite `PRAGMA integrity_check`, proof SHA-256 chains, and stale leases.
- **Projections:** `plan-taskos sync --target md|taskos|docs|github|orm [--check|--apply]` keeps external views synchronized via Split-Authority without overwriting git-owned DAG/proof state.
- **MCP Server (Any MCP-Capable Runtime):**
  - Read-only: `plan-taskos mcp` (`plan_list`, `plan_dag`, `plan_next`, `plan_recall`, `plan_impact`, `plan_graph`).
  - Controlled write: `plan-taskos mcp --allow-write` (adds `plan_claim`, `plan_verify`, `plan_complete`, `plan_fail`, `plan_sync`).
  - See [mcp-manifest.json](mcp-manifest.json).

---

## 7. Operational & Cross-Platform Safety Rules

- **PowerShell:** Never chain commands with `&&`; use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`.
- **Single `.plan/` Root:** Always pass `--repo <workspace-root>`. Never create `.plan/` inside child micro-repos or worktrees.
- **Clean Git Hygiene:** Never commit `.plan/.brain/`, `.plan/*/.leases.local.json`, or compiled binaries (`.bin/`, `*.exe`, `*.dll`). Every task commits strictly via `git commit --only` over owned paths.
- **Remote Safety:** Never run `git push`, create PRs, or force-merge without explicit owner instruction.
