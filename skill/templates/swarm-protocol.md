# Universal Swarm Protocol (`plan-taskos swarm`)

A vendor-neutral, Antigravity-inspired multi-agent swarm OS backed by `.plan/.brain/taskos.sqlite`, `.plan/.swarm/plan.json`, and `plan-taskos mcp --allow-write`.

## 1. Core Design (Zero Vendor Lock-In)
- **WorkGraph Control Plane (`plan-taskos`):** Owns task readiness, disjoint file locks (`claim`), verification (`verify`), DAG-Merkle proofs (`complete`), message blackboard (`swarm post`/`read`/`wait`), member states (`waiting`, `working`, `stopped`, `killed`), and Observatory SSE UI (`http://127.0.0.1:4550`).
- **Execution Adapters (Pluggable Workers):** Any runtime can participate on the exact same board:
  - `xkiro` / `kiro` / `kirocrew`, `xkcode`
  - `claude`, `codex`, `gemini`, `opencode`, `aider`
  - `antigravity`, `cursor`, `windsurf`, `qoder`, `cline`, `rocksoul`, `magpie`

## 2. Blackboard & Message Etiquette
- Briefs are public `#seq` messages calling `@<worker-name>`.
- Tag a target member (`@coordinator`, `@verifier`, `@all`) when handing off or asking questions.
- Cite prior posts by `#seq` when replying (`See #42`).
- Mark completion strictly with `[done]` in the message body (`@verifier [done] DG-01 sealed`).
- Never leave unfinished work untracked: sleep via `plan-taskos swarm wait --agent <name> --since <head>` or MCP `swarm_wait`.

## 3. Native Host vs Headless Spawner Modes
- **Host-Native Mode (Antigravity / IDE Teams):** Coordinator uses the IDE's native agent spawner while syncing every session, worker, brief, post, thread, and proof into `plan-taskos swarm` / `plan-taskos mcp --allow-write`.
- **Headless Multi-Vendor CLI Mode:** Coordinator passes `--spawn` to `plan-taskos swarm add <name> --task <CODE> --runtime <xkiro|claude|codex|gemini|opencode|magpie> --workspace worktree --spawn`. Logs stream to `.plan/.brain/swarm-logs/<name>.log`.
