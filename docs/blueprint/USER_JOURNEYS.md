# USER_JOURNEYS — End-to-End Scenarios

## Journey 1 — Non-CLI Double-Click (Windows `.exe`)
1. User downloads `plan-taskos.exe` and double-clicks it (`argv.length === 0 && isCompiledBinary() && process.stdin.isTTY`).
2. Console displays the `TASKOS: BUKU GAMBAR 24 CRAYON (v1.0.0)` banner.
3. Process spawns background Observatory daemon (`127.0.0.1:4550`), opens `http://127.0.0.1:4550/?tab=riot`, and exits the transient console cleanly.
4. User lands on **Pameran Riot**, watches active workspace state, and sees `CrayonTour` welcoming them as *Wali Kelas*.

## Journey 2 — Developer Workstation Onboarding (`plan-taskos setup`)
1. Developer runs `plan-taskos setup`.
2. CLI scans OS Git repositories (`~/.plan-taskos/registry.json`), probes optional local Magpie/Ollama AI (`127.0.0.1:3425/v1`), distributes `SKILL.md` + MCP configuration to detected agent harnesses (Claude, Codex, Gemini, Qoder, WorkBuddy, Magpie, etc.), installs OS autostart (unless `--no-service`), and starts the daemon.
3. CLI prints the Crayon Checklist (`[Kelas]`, `[Asisten AI]`, `[24 Crayon]`, `[Pameran]`) and opens `?tab=riot` automatically unless `--no-open` is passed.

## Journey 3 — From Empty Sketchbook to *Stempel Bintang 100*
1. Repo has zero plans -> Observatory displays `state-empty-sketchbook.webp` + 1-click Copy button for `plan-taskos init misi-pertama --title "Gambar Pertama"`.
2. Waves & tasks are authored via `wave add` / `task add` / `compile-spec` -> verified with `lint` & `preflight` (*Cek Rautan*).
3. `autopilot` or manual `next --claim` assigns pairwise-disjoint tasks to agents without file conflicts -> humans track movement in real time across `Meja Kerja` (`FlowBoard`) and `Pameran Riot`.
4. Agent runs `verify` + `complete --commit` -> seals SHA-256 DAG-Merkle proof (`Stempel Bintang 100`), updates Boss HP toward `0%`, and triggers `CLASH!!` celebration on the Riot Stage.
