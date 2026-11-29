---
name: plan-taskos
description: Plan and execute multi-step features as atomic micro-tasks with a local SQLite Cognitive Brain, DAG-Merkle proof-carrying completion, disjoint write-ownership guarantees, and multi-plane projections (`.plan/` Markdown, TaskOS v2, Docs, GitHub Issues, ORM, `/swarm`) in MoonWitness or any external Git repository via `plan-taskos` CLI and stdio MCP.
---

# Plan-TaskOS: Cognitive WorkGraph OS

Use this skill to plan a multi-step feature as sharded waves of 1 to 3 file micro-tasks, execute each micro-task with verification and a cryptographic completion proof, query a local Brain through a 2-hop knowledge graph and episodic pitfalls, or emit disjoint `/swarm` worker briefs from a ready DAG frontier.

The CLI runs offline in any Git repository. Plans live as human-readable Markdown and JSON shards under `.plan/`, and the Brain is a gitignored local SQLite database rebuilt from Git.

## 1. Research-First Audit Protocol

Complete this protocol before authoring a task. If no source is verified, report the evidence gap and stop.

1. Define the decision the plan must make and the failure mode it must prevent.
2. Build an evidence ledger at `.plan/<plan-id>/evidence/evidence-ledger.json`. One entry carries one claim. Record `id`, `source_type`, `title`, `url`, `accessed_at`, `claim`, `relevance`, `confidence`, and `verified`. Set `verified: true` only after opening the source in the same run.
3. Search papers, GitHub trending, engineering blogs, and local repo rules. Use trending only to identify common patterns to avoid. It is not proof that a design is correct.
4. Deduplicate claims by URL and claim text. Conflicting claims stay separate with different IDs.
5. Write the ADR. State the mainstream pattern, the deliberate departure, and the evidence IDs that support the departure.
6. Check invariants from workspace rules and repository gates before decomposition. Name the command that proves each invariant.
7. Break the decision into micro-tasks only after steps 1 to 6 are complete.

Evidence examples verified on 2026-11-27:
- `EV-001` from `https://arxiv.org/abs/2511.04064` states that success in end-to-end software development agents depends on task decomposition and collaboration strategy, with requirement omission and inadequate self-verification as primary bottlenecks. Relevance: split work into small verifiable tasks and carry self-verification commands in every task.
- `EV-002` from `https://arxiv.org/abs/2611.23260` describes agent engineering across requirements, design, implementation, testing, and maintenance. Relevance: plan as a lifecycle with gates instead of one large prompt.
- `EV-003` from `https://arxiv.org/abs/2610.39109` states that a claim resting only on an agent's own report is not proven. Relevance: attach evidence IDs and verify claims through commands.
- `EV-004` from `https://arxiv.org/abs/2503.16416` surveys evaluation methods across planning, tool use, benchmarks, and evaluation frameworks. Relevance: define a verify command for each task instead of relying on prose.

## 2. When to Use

- Planning: decompose a feature, migration, audit, or refactor into atomic micro-tasks with 1 to 3 owned files, 1 to 5 binary acceptance criteria, 1 verify command, and 1 atomic commit each.
- Executing: run the Flash Autonomous Loop in section 4. Claim the next ready task, implement, verify, seal the proof, and commit without holding more than one task's context.
- Querying: ask the Brain what to do next (`next`), why a file matters (`impact`), or what past failures touched these files (`recall`).
- Orchestrating: emit disjoint worker briefs for parallel `/swarm` execution with `export-swarm`.

## 3. Authoring Protocol (Plan Bundles)

A plan is a sharded bundle under `.plan/<plan-id>/`:

```
.plan/<plan-id>/
  manifest.json            header, execution_policy, projections, wave registry
  ADR-NNN-<slug>.md        immutable architectural decisions
  waves/W{n}-<slug>.json   structured 6-plane task IR (5 to 15 tasks per shard)
  specs/W{n}-<slug>.md     rich fenced code specs keyed 1:1 by task code
  evidence/evidence-ledger.json
  evidence/Txx.proof.json  runner-sealed proof envelopes
.plan/<plan-id>.md          projected Master Checklist and Progress Ledger
```

Scaffold a starter bundle:

```bash
plan-taskos init my-feature --title "My Feature"
```

Or copy the templates in this skill's templates directory. Fill the evidence ledger before filling task bodies. Validate with `plan-taskos lint`. It checks AJV schemas, spec parity, disjoint write ownership, cycles, task size, acceptance wording, and proof-chain integrity. It exits 1 on any error.

Task size rules:
- 1 to 3 owner files per task.
- 1 to 5 acceptance criteria per task.
- Each criterion must be testable as true or false.
- 1 verify command that exits 0 on success.
- Owner files must not overlap with any other task in the same frontier.

Antislop rules for task text:
- No em dashes. Use a comma, period, or colon.
- No `AI Powered`, `Revolutionary`, `Next Generation`, `Seamless`, `Cutting Edge`, `Game Changer`, `Paradigm Shift`, `Best Practice`, or `State of the Art`.
- No `bagus`, `rapih`, `proper`, `better`, `modern`, `user-friendly`, `clean`, `nice`, `good`, `best`, `optimized`, `robust`, `scalable`, `efficient`, `intuitive`, `elegant`, or `smooth` without a measurable check.
- Replace a vague claim with a command and an expected output.

Bad: `Make the validator more robust and user-friendly.`
Good: `validator.ts rejects owner_files.length > 3 with code TASK_TOO_LARGE.`

## 4. Flash Autonomous Loop (5 Commands)

```text
1. plan-taskos reindex
2. plan-taskos next --claim
3. Edit only the task's owner_files
4. plan-taskos complete <task-id> --commit
5. plan-taskos sync
```

Notes:
- `next --claim` acquires a SQLite `BEGIN IMMEDIATE` lease. Stale leases are reaped so parallel agents do not double-claim.
- `complete` verifies commands, checks scope, scrubs secrets, and seals a DAG-Merkle proof that references predecessor proof hashes.
- Failed verification escalates model tier along `escalation_chain` (canonically `fast` -> `standard` -> `deep` -> `human`; legacy aliases `flash` -> `neon` -> `argon` remain supported) and blocks the task after `max_attempts_per_task`. Use `plan-taskos fail <id> --reason <msg>`.
- Run `plan-taskos sleep` after a burst of execution for episodic consolidation. Invariant proposals are never promoted automatically.

## 5. Brain Queries

```bash
plan-taskos recall "why does the lease manager retry BEGIN IMMEDIATE"
plan-taskos impact src/runner/lease-manager.ts
plan-taskos dag
```

## 6. Multi-Plane Projections and Orchestration

`plan-taskos sync [--target md|taskos|docs|github|orm] [--check]` runs a Split-Authority projection bus. Each plane owns disjoint fields and skips unchanged content.

- Git plan bundle owns specs, DAG, owner files, verify commands, and proofs.
- `.plan/<id>.md` is projected deterministically for Desktop Observatory.
- TaskOS v2 rolls statuses and priorities up bijectively.
- Docs gets ADR and spec registry entries.
- GitHub Issues fold adaptively by plan, wave, or task inside managed fences. Human notes are preserved.
- ORM maps Plan to project, Wave to milestone, Task to task, and AC to acceptance criterion.

For parallel swarms:

```bash
plan-taskos export-swarm [plan-id] --wave W1 --max-parallel 4
```

## 7. MCP Server

Read tools: `plan_list`, `plan_dag`, `plan_next`, `plan_recall`, `plan_impact`, `plan_graph`.
Write tools that require `--allow-write`: `plan_claim`, `plan_verify`, `plan_complete`, `plan_fail`, `plan_sync`.

```bash
plan-taskos mcp
plan-taskos mcp --allow-write
```

See `mcp-manifest.json` next to this file for a client entry.

## 8. Git Hygiene Invariants

- The Brain DB and lease mirrors are gitignored. Never commit `.plan/.brain/` or `.plan/*/.leases.local.json`.
- Every task lands as one atomic `git commit --only <owner-files>`. Never use `git add -A`.
- On Windows PowerShell, chain commands with `; if ($?) { ... }`, not `&&`.
- Never push, create a PR, create a GitHub issue, or merge without an explicit user request.
- CI must be green before any merge. Never force-merge a failing PR.

## 9. Boundaries (What This Skill Is NOT)

- Not a swarm worker daemon. `export-swarm` emits briefs only.
- Not an ORM schema owner. The HTTP adapter builds payloads only.
- Not a Web UI. The Markdown projection is consumed by Desktop Observatory.
- Not a cloud-AI client. Semantic recall is loopback only.
- Not a telemetry sink. Events are plain functions for any collector.
- Not authentication or multi-tenancy.

## 10. Workspace Rule (MoonWitness)

There is exactly one `.plan/` at the workspace root. Do not create `.plan/` inside individual `mw-*/` repos or worktrees. Point `--repo` at the workspace root.
