---
name: plan-taskos
description: Universal, vendor-agnostic Cognitive WorkGraph OS for WorkGraph v2 plans (init, wave add, task add, compile-spec), DAG-Merkle completion proofs, strict write-ownership isolation, parallel worker dispatch, split-authority sync, and stdio MCP integration.
---

# Plan-TaskOS: Universal Cognitive WorkGraph OS

Use this skill from any coding agent, CLI runtime, local LLM, IDE assistant, or hosted model. Artifacts stay in `.plan/<plan-id>/` as Markdown + JSON shards backed by a gitignored SQLite Brain (`.plan/.brain/taskos.sqlite`).

TaskOS is the control plane of the current three-domain ecosystem: TaskOS itself, the A-L-L-A-H portal/content domain, and the MoonWitness corpus/identity/research domain. The other domains remain authorities for their own files; TaskOS plans, leases, verifies, and reconciles work across them.

---

## 1. WorkGraph v2 and capability tiers

WorkGraph v2 uses canonical URNs (`urn:mw:work:<org>/<repo>:<plan>:<wave>/<task>`), explicit `work_status`/`delivery_stage` enums, and split-authority projections (`local`, `brain`, `board`). Source contracts live in `contracts/workgraph/v2`; local validation is covered by `tests/workgraph-contract.test.ts`.

| Canonical Tier | Legacy Alias | Use                                         |
| -------------- | ------------ | ------------------------------------------- |
| `fast`         | `flash`      | narrow edits, formatting, focused tests     |
| `standard`     | `neon`       | multi-file wiring, debugging, API contracts |
| `deep`         | `argon`      | security, migrations, architecture          |
| `human`        | `human`      | credentials, money, DNS, external approval  |

Configure new plans with canonical tier names. Escalation follows `fast -> standard -> deep -> human`.

---

## 2. Research-first evidence and ADRs

Before risky decomposition: define the failure mode, read primary sources, record claims in `.plan/<plan-id>/evidence/evidence-ledger.json`, and write the ADR. Mark `verified: true` only after reading the source in the same run. Never fabricate verification output.

Security changes must account for ADR-005: Observatory is local-only, loopback-bound, same-origin checked, zero-CDN, and mutating requests require `X-TaskOS-Token`. The token is generated locally per boot; it is not a cloud credential.

---

## 3. Micro-task decomposition and scope discipline

- Keep 1–3 exact paths in `governance.owner_files`; overflow goes in `governance.owner_globs`.
- Shared paths are allowed only along a `graph.depends_on` edge (disjoint-prover).
- Every task code needs a matching `## <CODE>` spec section and `knowledge.spec_files` entry.
- Use at most five binary acceptance criteria. Forbidden filler words: em dashes, `proper`, `better`, `modern`, `clean`, `nice`, `good`, `best`, `optimized`, `robust`, `scalable`, `efficient`, `seamless`, `intuitive`, `elegant`, `smooth`, `user-friendly`, `bagus`, `rapih`, `State of the Art`, `AI Powered`, `Best Practice`.

---

## 4. Native CLI plan authoring

```bash
plan-taskos init <plan-id> --title "<title>"
plan-taskos wave add <plan-id> --id W1 --title "<title>" --depends-on W0
plan-taskos task add <plan-id> --wave W1 --code T01 --title "<title>" \
  --owner "src/a.ts,tests/a.test.ts" --verify "node --version" \
  --ac "node exists" --tier fast --risk R1
plan-taskos compile-spec <plan-id> --from blueprint.json
plan-taskos lint <plan-id>
```

---

## 5. Reconciliation and sync invariants I1–I6

```bash
plan-taskos reconcile <plan-id> --target local,taskos --json
plan-taskos sync --target md|taskos|docs|github|orm [--check|--apply]
```

`reconcile` is read-only: exit `0` means in sync, exit `2` means drift or conflict. Split-authority sync obeys:

| Invariant | Rule                                                                   |
| --------- | ---------------------------------------------------------------------- |
| I1        | Field ownership is disjoint across Git/Brain/board.                    |
| I2        | Concurrency uses compare-and-swap; stale writes fail with HTTP 409.    |
| I3        | Echo updates from the board are suppressed.                            |
| I4        | `--pull` never writes a dirty Git working tree or roadmap file.        |
| I5        | Tombstones prune removed tasks without deleting authoritative history. |
| I6        | apply -> pull -> apply reaches an empty diff (fixed point).            |

Implementation lives in `src/reconciliation/` and `src/sync/`. Historical plans are inspect-only; do not activate or claim them without explicit owner instruction.

---

## 6. Autonomous execution and parallel swarm

```bash
plan-taskos serve --daemon --if-not-running
plan-taskos reindex --repo <root>
plan-taskos next [plan-id] --claim --agent <runtime> --session <id> --repo <root>
# edit only owner files
plan-taskos heartbeat <task-id> --agent <runtime> --status working --repo <root>
plan-taskos verify <task-id> --plan <plan-id> --repo <root>
plan-taskos complete <task-id> --plan <plan-id> --session <id> --commit --repo <root>
```

For parallel work, route coordination through `plan-taskos swarm`, `plan-taskos mesh`, and `plan-taskos mcp`. Use disjoint workers, post `[done]` results, and wait with zero-cron reactive wakeups. `src/mesh/` holds the cross-project store and push dispatcher; `src/sync/` holds queue/scheduler/client logic.

---

## 7. Observatory and MCP

Observatory has six workspaces: Flow Studio (including p5.js Live Flow Studio), Workboard, Fleet & Swarm, Leases & Watchdog, Proofs & Sync, Workspaces & Brain. It binds loopback and guards mutations with `X-TaskOS-Token`.

MCP is read-only by default (`plan-taskos mcp`); `--allow-write` enables mutations. The published tool list is `skill/mcp-manifest.json` and is parity-tested by `tests/mcp-manifest-parity.test.ts`.

---

## 8. Operational safety

- PowerShell: never chain with `&&`; use `;` and check `$LASTEXITCODE`.
- Keep one `.plan/` root per workspace; pass `--repo <root>`.
- Never commit `.plan/.brain/`, lease files, or compiled binaries. Do not push or create PRs without explicit instruction.
- Run `bun run skill:sync` in CI; it never writes outside the repository by default.
