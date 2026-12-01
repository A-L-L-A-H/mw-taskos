# FEATURE_IMPLEMENTATION_MATRIX — Prompt 04 Proposals & Core Capabilities

| Capability / Proposal ID | Classification | Status After Prompt 07 | Real API / CLI Link |
|---|---|---|---|
| **Disjoint Ownership Prover, Scope Gate & DAG-Merkle Proofs** | Core Keep | **Implemented & Verified** | `cli.ts`, `proof-runner/`, `GET /api/proofs` |
| **16-View Crayon Observatory UI + `CrayonTour` + `CLASH!!`** | Core Keep | **Implemented & Verified** | `ObservatoryShell.tsx`, `RiotStageView.tsx`, `GET /api/snapshot`, `GET /api/stream` |
| **`PROP-08` — Centralized `policy.json` Engine** | Prompt 04 P0 | **Implemented & Wired** | [src/core/policy.ts](file:///z:/repo/mw-taskos/src/core/policy.ts), `GET /api/policy`, `PolicyWatchdogPanel.tsx` |
| **`PROP-03` — Guarded Self-Healing Watchdog (`Auto-Reap` + `Auto-Sleep`)** | Prompt 04 P1 | **Implemented & Wired** | [src/server/watchdog.ts](file:///z:/repo/mw-taskos/src/server/watchdog.ts), `GET /api/automation/status`, `POST /api/automation/run` |
| **`PROP-02` (Lite) — UI Empty-State Plan Creation (`Buka Halaman Baru`)** | Prompt 04 P1 (Core Scaffold) | **Implemented & Wired** | `POST /api/plans/init`, [QuickPlanInitForm.tsx](file:///z:/repo/mw-taskos/ui/src/components/QuickPlanInitForm.tsx) *(drag-and-drop multi-wave wizard deferred — see `UNFINISHED_WORK.md`)* |
| **`PROP-06` — Predictive Pre-Edit Pitfalls in Micro-Brief** | Prompt 04 P1 | **Implemented Partially (Existing)** | `brief-compiler.ts` already queries top-3 `recallPitfallsForPaths` & 2-hop KG context cleanly; MCP tool parity stays active |
| **`PROP-01` — Per-Worker Git Worktree Isolation** | Prompt 04 P2 | **Deferred (Backlog)** | Honest status: `Swarm` schema supports `"worktree"` metadata, full `git worktree` runner isolation remains future P2 work |
| **`PROP-04`, `PROP-05`, `PROP-07`, `PROP-09`** | P2–P4 Roadmap | **Deferred (Specified Only)** | Documented in `docs/product/NEW_FEATURE_PROPOSALS.md`; NOT falsely mocked in UI |
