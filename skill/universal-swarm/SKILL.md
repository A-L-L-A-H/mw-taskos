---
name: universal-swarm
description: Vendor-agnostic multi-agent Swarm and Cross-Project Global Mesh skill for any coding agent, backed by the local TaskOS WorkGraph control plane, mesh store, and Magpie runner tools.
---

# Universal Swarm & Global Mesh Protocol

Use this whenever coordinating parallel workers, multi-file tasks, `.plan/` bundles, or cross-repository sessions. TaskOS is the single WorkGraph control plane; host runtimes are execution workers.

---

## 1. Control plane and work domains

One local MCP/Observatory server (`http://127.0.0.1:4550`, `~/.plan-taskos/mesh.sqlite`) serves all agents. The current three-domain ecosystem is TaskOS (control plane), A-L-L-A-H (portal/content authority), and MoonWitness (corpus/identity/research authority). WorkGraph v2 URNs and split-authority projections are defined in `contracts/workgraph/v2` and enforced by `src/core/`, `src/reconciliation/`, and `src/sync/`.

| Capability | MCP tools | CLI fallback |
|---|---|---|
| WorkGraph and proofs | `plan_list`, `plan_query`, `plan_dag`, `plan_next`, `plan_claim`, `plan_verify`, `plan_complete`, `plan_fail`, `plan_sync` | `plan-taskos next/claim/verify/complete` |
| Swarm board | `swarm_title`, `swarm_add`, `swarm_post`, `swarm_read`, `swarm_wait`, `swarm_status`, `swarm_model`, `swarm_thread`, `swarm_monitor`, `swarm_kill` | `plan-taskos swarm ...` |
| Global mesh | `mesh_announce`, `mesh_who`, `mesh_post`, `mesh_read`, `mesh_wait`, `mesh_push_register`, `mesh_push_list` | `plan-taskos mesh who/announce/post/read/wait` |
| Magpie runner | `swarm_agent_run`, `swarm_subswarm`, `swarm_audit_diff`, `swarm_job_status`, `swarm_job_wait`, `swarm_job_cancel`, `swarm_models` | local Magpie HTTP bridge |

Local model routing (`127.0.0.1:3425`, `group/never-stuck`) is a router, not an authority.

---

## 2. Zero-cron reactive wakeups

Launch async work, then wait at zero LLM tokens with `swarm_job_wait`, `mesh_wait`, or `plan-taskos mesh wait --mentions <agent> --since <seq>`. Layer 2 push uses `mesh_push_register` / `POST /api/mesh/push-register`. Check final status once; do not poll in tight loops.

---

## 3. Cross-session mesh discipline

1. On start: `mesh_who` + `mesh_announce` + `mesh_read`.
2. Never edit another session's advertised `active_files` without posting to that channel and agent.
3. On finish: announce `idle` with empty `active_files`.

The mesh store is `src/mesh/mesh-store.ts`; the loopback push dispatcher is `src/mesh/push-dispatcher.ts`.

---

## 4. Sync invariants and hostile audits

Split-authority sync (I1–I6) is the authority boundary: field ownership, CAS 409, echo suppression, pull safety, tombstones, and fixed-point convergence. Auditors must verify these before signing `[UNBROKEN]`; concrete regressions get `[REJECT]` with file/line evidence. Zero nitpicking on taste.

---

## 5. Local-only security and Observatory

ADR-005 applies: loopback host, same-origin checks, embedded zero-CDN UI, and `X-TaskOS-Token` on all mutating HTTP requests. Do not expose Observatory on an untrusted network and do not bypass the token header. Observatory has six workspaces: Flow Studio (p5.js Live Flow), Workboard, Fleet & Swarm, Leases & Watchdog, Proofs & Sync, Workspaces & Brain.

---

## 6. Cross-platform safety

PowerShell: never chain with `&&`; use `;` and check `$LASTEXITCODE`. Never run `git add -A`, `git push`, or revert unrelated dirty files without explicit instruction. Keep one `.plan/` root per workspace and pass `--repo <root>`.
