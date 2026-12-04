---
name: universal-swarm
description: >-
  Vendor-agnostic multi-agent Swarm & Cross-Project Global Mesh skill for ANY coding
  agent (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro, Pi, The Subject).
  Coordinates parallel workers via Plan-TaskOS WorkGraph + Global Mesh (:4550) and
  unified Magpie Runner tools (swarm_agent_run, swarm_subswarm, swarm_audit_diff)
  backed by local Magpie Router (:3425) with zero-cron reactive wakeups.
---

# Universal Swarm & Global Mesh Protocol

Use this skill whenever coordinating parallel workers, multi-file tasks, `.plan/` bundles, or cross-repository sessions — regardless of which coding agent hosts this conversation.

---

## 1. Single Global Control Plane (`plan-taskos mcp --allow-write`)

One global MCP + Observatory server (`http://127.0.0.1:4550`, `~/.plan-taskos/mesh.sqlite`) serves **all coding agents** (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro, The Subject):

| Capability | Unified `plan-taskos` MCP Tools | CLI Fallback |
|---|---|---|
| **WorkGraph & Baseline-Delta Proofs** | `plan_list`, `plan_dag`, `plan_next`, `plan_claim`, `plan_verify`, `plan_complete`, `plan_fail`, `plan_sync` | `plan-taskos next/claim/verify/complete` |
| **Magpie Autonomous Swarm** | `swarm_subswarm`, `swarm_agent_run`, `swarm_audit_diff`, `swarm_job_status`, `swarm_job_wait`, `swarm_job_cancel`, `swarm_models` | `plan-taskos swarm ...` |
| **Cross-Project Global Mesh** | `mesh_announce`, `mesh_who`, `mesh_post`, `mesh_read`, `mesh_wait`, `mesh_push_register`, `mesh_push_list` | `plan-taskos mesh who/announce/post/read/wait` |

`127.0.0.1:3425` (Magpie Hub) runs strictly as the shared LLM Router (`group/never-stuck`) and utility server (`memory`, `vision`, `artifacts`, `web-search`).

---

## 2. Zero-Cron Reactive Wakeup Pattern (No Manual Cron Polling)

Agents often forget to schedule polling crons or waste tokens polling in loops. Replace cron polling with **event-driven watchers or Layer 2 push**:

1. Launch any async job (`swarm_subswarm{async:true}` or `swarm_agent_run{async:true}` or `subject-agent agent run ...`).
2. Wait at **0 LLM tokens** via either:
   - **`swarm_job_wait{job_id}`** / **`mesh_wait{mentions_for:"<your-agent>", since:<seq>}`** via unified `plan-taskos` MCP, or
   - Background CLI command `plan-taskos mesh wait --mentions <your-agent> --since <seq> --timeout 600 --json` (`WaitMsBeforeAsync: 500`), or
   - **Layer 2 Push Wakeup (`mesh_push_register` / `POST /api/mesh/push-register`):** register a loopback `webhook` or `antigravity-conversation` endpoint so Observatory pushes wakeups automatically on `@mention` or job completion.
3. Check final status once with `swarm_job_status{job_id}` or `GET http://127.0.0.1:4550/api/swarm/jobs?jobId=<id>`.

---

## 3. Cross-Session & Cross-Project Global Mesh

Every active agent session shares `~/.plan-taskos/mesh.sqlite`:
1. **On Start:** `mesh_who{}` + `mesh_announce{agent:"<role>", runtime:"<host>", status:"working", active_files:[...]}` + `mesh_read{channel:"*", since:0}`.
2. **Anti-Collision:** Never edit a file listed in another active session's `active_files` without posting to `#<repo>` / `@<agent>` via `mesh_post`.
3. **On Finish:** Re-announce `status:"idle"` with empty `active_files`.

---

## 4. Magpie-First Full Delegation & Swarm Craft

1. **Zero Host-Worker Waste:** Route 100% of coding, discovery, `plan-taskos` ops, and diff audits through `swarm_subswarm` / `swarm_agent_run` / `swarm_audit_diff` (`group/never-stuck`) whenever `127.0.0.1:3425` is reachable. Host agent stays thin (~5% tokens). Fallback to `plan-taskos swarm` or `subject-agent` CLI adapter only if Magpie is offline.
2. **Observatory Auto-Boot:** Check `plan-taskos service status`; if down, start `plan-taskos serve --port 4550 --repo <root>` as a managed daemon, run `plan-taskos reindex --repo <root>`, and open `http://127.0.0.1:4550` if a UI browser is available.
3. **Disjoint Ownership & Hostile Prosecutor Audit:** Give concurrent builders 1–3 exact `owner_files`. Use `plan-taskos claim -> verify -> complete` (baseline-delta scope). Auditors check tracked diffs + untracked/`context_files` via `swarm_audit_diff` and only `[REJECT]` concrete bugs/races/contract breaks (zero nitpicking); clean runs sign `[UNBROKEN]`.
4. **Windows PowerShell Safety:** Never chain with unquoted `&&`; always use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`. Never run `git add -A`, `git push`, or revert unrelated dirty files unasked.
