# @moonwitness/plan-taskos — Cognitive WorkGraph OS SDK

Standalone CLI & library for **atomic micro-task planning and execution** with a local SQLite "Cognitive Brain", DAG-Merkle proof-carrying completion, disjoint write-ownership guarantees, and multi-plane projections.

## What it does

- Decomposes features into **atomic micro-tasks** (1–3 owned files, binary acceptance criteria, 1 verify command).
- Runs the **Flash Autonomous Loop** — claim → implement → verify → seal proof → commit — without ever holding more than one task's context.
- **Local SQLite Brain** rebuilt deterministically from Git in <150 ms (WAL + FTS5 + episodic memory).
- **Disjoint ownership prover** guarantees parallel workers never collide on files.
- **DAG-Merkle proofs** (RFC 6962) link every task to its dependency chain — tamper-evident, skip-proof.
- **Multi-plane projections** from a single source:
  - `.plan/<id>.md` (observatory-compatible Markdown)
  - TaskOS v2 (`docs/tasks/tasks.json`)
  - Docs knowledge graph
  - GitHub Issues (adaptive fold: plan / wave / task)
  - ORM Project → Milestone → Task
  - `/swarm` worker briefs (model-tier routed)
- **MCP stdio server** (read-only by default, `--allow-write` for controlled writes).
- **Zero external runtime deps** — runs offline in any Git repo.

## Quick start

```bash
# Install as workspace dependency
bun add @moonwitness/plan-taskos

# Scaffold a new plan
plan-taskos init my-feature --title "My Feature"

# Validate schemas, ownership, cycles
plan-taskos lint

# Rebuild brain from Git
plan-taskos reindex

# Get next ready task with cognitive brief
plan-taskos next --claim

# Implement the task (edit only its owner_files)

# Verify + seal proof (+ optional atomic commit)
plan-taskos complete <task-id> --commit

# Project to all planes
plan-taskos sync
```

## Commands

| Command | Purpose |
|---|---|
| `init <plan-id> --title <t>` | Scaffold a new plan bundle |
| `lint [plan-id]` | AJV + spec parity + disjoint prover + cycles + proofs |
| `reindex` | Rebuild `.plan/.brain/taskos.sqlite` from Git |
| `dag [plan-id]` | Wave stats + frontier + Boss Critical Path |
| `next [plan-id] [--claim]` | O(1) Cognitive Micro-Brief + lease |
| `recall <query>` | Hybrid BM25 + Ollama recall |
| `impact <file-or-urn>` | 2-hop blast radius |
| `claim <task-id>` | Acquire lease |
| `verify <task-id>` | Run task's verify commands |
| `complete <task-id> [--commit]` | Seal proof + optional atomic commit |
| `fail <task-id> --reason <m>` | Record failure |
| `block <task-id> --reason <m>` | Mark blocked |
| `sleep` | Non-REM episodic consolidation |
| `sync [--target md\|taskos\|docs\|github\|orm] [--check]` | Split-Authority projections |
| `intake --github-issue <path>` | Convert GitHub issue to intake draft |
| `export-swarm [plan-id] [--wave W1] [--max-parallel 4]` | Disjoint `/swarm` briefs |
| `doctor` | Local health check (brain, proof, DAG, leases) |
| `mcp [--allow-write]` | Start stdio JSON-RPC MCP server |

## Architecture highlights

| Layer | Purpose |
|---|---|
| **Core** | URN, paths, redaction, types, loader, validator, disjoint prover, DAG, authority |
| **Brain** | SQLite WAL+FTS5, schema, reindex, knowledge-graph, hybrid-recall, episodic-memory, merkle-dag |
| **Runner** | Brief compiler, lease manager, scope gate, proof runner |
| **Adapters** | plan-md, taskos-v2, docs, github, orm-http, swarm, telemetry |
| **MCP** | stdio server (read/write) |

## Integration

| Consumer | How it connects |
|---|---|
| `mw-xv` / `mw-dock` | Workspace dependency `../mw-taskos`; scripts `plan:lint`, `plan:reindex`, `plan:next`, `plan:sync`, `plan:mcp` |
| `mcp-moonwitness` | Read-only MCP `plan_brain.ts` queries |
| `orm-project` | HTTP payload `plan-sync` + `work-contract` via `orm-http.adapter.ts` |
| Desktop Observatory | Consumes projected `.plan/<id>.md` |

## Boundaries (what mw-taskos is NOT)

- ❌ **Worker daemon / swarm executor** — exports briefs only; execution lives in `mw-xv` `/swarm` + AGENTS.md rules.
- ❌ **ORM models** — projects payloads to `orm-project` HTTP endpoints; does not define DB schema.
- ❌ **Web UI / dashboard** — Observatory in `mw-xv/apps/desktop` renders projected Markdown.
- ❌ **Cloud AI / embeddings** — loopback Ollama only; no external API keys.
- ❌ **Authentication / multi-tenancy** — runs offline in any Git repo.

## Verify

```bash
npm run build
npm run lint
npm test
npm run typecheck
```

## Configuration

| File | Purpose |
|---|---|
| `.plan/<id>/manifest.json` | Header, execution policy, projections, wave registry |
| `.plan/<id>/waves/W{n}.json` | Structured task IR (5–15 tasks per shard) |
| `.plan/<id>/specs/W{n}.md` | Rich fenced code specs keyed 1:1 by task code |
| `.plan/<id>/ADR-*.md` | Immutable architectural decisions |
| `.plan/<id>/evidence/*.proof.json` | Runner-sealed proof envelopes (append-only) |
| `.plan/<id>.md` | Projected Master Checklist + Progress Ledger |

## Notes

- **Vendor-neutral by design.** `ModelTier` (`fast | standard | deep | human`, with legacy aliases `flash | neon | argon`) is a capability tier, not a product name. Map it to any runtime via `execution_policy.model_routing` or `--model-routing`. Semantic recall accepts any loopback `POST /api/embeddings` service (Ollama is an example, not a requirement). Telemetry sinks are plain functions consumable by any OTLP/OTel collector or pager.
- Plans are repo-agnostic and live in `.plan/<plan-id>/` of the consuming repository.
- The Brain DB (`.plan/.brain/`) and lease mirrors are gitignored and rebuilt deterministically from Git.
- Secrets are scrubbed from all recall output and proof envelopes via `redactSensitiveText`.
- On Windows PowerShell, chain commands with `; if ($?) { ... }`, never `&&`.

## License

ISC