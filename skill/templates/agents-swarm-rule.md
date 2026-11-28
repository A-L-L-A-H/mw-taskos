## Universal WorkGraph Swarm Mandate (Wajib via `plan-taskos`)

- Every coding agent (`Antigravity`, `xKiro`/`KiroCrew`, `xKCode`, `Claude Code`, `Codex CLI`, `Gemini CLI`, `OpenCode`, `Cursor`, `Qoder`, `RockSoul`, `Aider`) MUST run multi-agent / `/swarm` coordination through **`plan-taskos swarm`** (or **`plan-taskos mcp --allow-write`** tools `swarm_title`, `swarm_add`, `swarm_post`, `swarm_read`, `swarm_wait`, `swarm_kill`).
- Native host subagent/swarm tools may act ONLY as execution launchers; canonical briefs, `@mentions`, `[done]` handoffs, member state (`waiting|working|stopped|killed`), disjoint file leases (`claim`), and DAG-Merkle proofs (`complete`) live in `.plan/.brain/taskos.sqlite` and `.plan/.swarm/plan.json` so any vendor runtime can collaborate live on `http://127.0.0.1:4550`.
- Install/refresh global skills, steering rules, MCP wiring, and OS service across all detected agents in one command: `plan-taskos setup`.
