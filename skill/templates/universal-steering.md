---
inclusion: always
---

# Plan-TaskOS Mandatory WorkGraph & Universal Swarm Standard

This rule applies uniformly to every coding runtime, IDE assistant, CLI agent, or local LLM working in this workspace:

1. **Always Start Observatory Non-Blocking:**
   Run `plan-taskos serve --daemon --if-not-running` at session start. If port `4550` is already running, continue immediately.
2. **Claim Before Editing:**
   Always run `plan-taskos next --claim` or `plan-taskos claim <CODE> --repo <root>` and stream progress via `plan-taskos heartbeat <CODE> --agent <runtime> --status working`.
3. **Mandatory Universal Swarm (`/swarm`):**
   Multi-agent work MUST coordinate over `plan-taskos swarm` CLI or `plan-taskos mcp --allow-write` (`swarm_title`, `swarm_add`, `swarm_post`, `swarm_read`, `swarm_wait`, `swarm_kill`). Never lock orchestration to a single vendor's closed blackboard; host runtimes act strictly as interchangeable execution workers.
4. **Verify & Seal Proof:**
   Finish every task with `plan-taskos verify <CODE>` and `plan-taskos complete <CODE>` (plus `--commit` when ready).
