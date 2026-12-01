# NEW_FEATURE_PROPOSALS — Engineered Feature Blueprints

Every proposal targets a concrete validated gap without bloating TaskOS away from single-binary local sovereignty.

---

## PROP-01 (Core): Per-Worker Git Worktree Isolation (*"Meja Kerja Terpisah"*)
1. **Feature Name:** Per-Worker Git Worktree Isolation (`worktree` lease mode).
2. **Problem Statement:** Even when `disjoint-prover.ts` guarantees non-overlapping `owner_files`, two parallel agents sharing one working directory still collide on build outputs (`dist/`), lockfiles, or temporary SQLite test databases.
3. **User Value:** Eliminates cross-agent build/test race conditions while keeping 1-click repo checkout simplicity.
4. **Business Value:** Increases safe max parallel agents from ~`2–3` to `4–8+` simultaneously without corrupted working trees.
5. **User Workflow:** Claiming via `next --claim --worktree` or `autopilot --worktree` provisions `.worktrees/<task-code>`, executes edits/verify inside that folder, and merges cleanly via fast-forward or cherry-pick on `complete --commit`.
6. **Functional Requirements:** Create/prune Git worktree per lease; compute `scope-gate.ts` relative to worktree root; merge changes safely to target branch on `complete`.
7. **Business Rules:** Worktree branch MUST be deleted automatically after clean merge (`released = 1`); never force-prune unmerged dirty worktrees without explicit `--force`.
8. **Data Requirements:** Add optional `worktree_path TEXT DEFAULT ''` column/metadata on `leases`.
9. **API Requirements:** Extend `claimTaskLease` input + `POST /api/swarm/add` (`workspace: "worktree"`) + `OperationsShell` badge.
10. **Dependencies:** `src/runner/lease-manager.ts`, `src/runner/scope-gate.ts`, Git `>= 2.30`.
11. **Edge Cases:** Windows file-locks on open `node_modules` junctions; dirty target branch at merge time; symlinks inside monorepos.
12. **Security Implications:** Restrict worktree paths strictly inside `<repoRoot>/.worktrees` (prevent `..` path traversal).
13. **Technical Complexity:** `High` (cross-platform Git cleanup & Windows path locks).
14. **Acceptance Criteria:** Two concurrent workers running `bun run test` on overlapping test temp files pass cleanly in parallel and merge cleanly.
15. **Success Metrics:** `0%` cross-worker cache/lockfile collisions across parallel wave runs.

---

## PROP-02 (Self-Service): Visual Plan & Boundary Studio (*"Buka Halaman Baru"*)
1. **Feature Name:** Visual Plan & Ownership Boundary Studio (`InitWizardModal`).
2. **Problem Statement:** Users launching via `.exe` double-click see `state-empty-sketchbook.webp` but still must copy a terminal command to initialize a `.plan` bundle.
3. **User Value:** Non-CLI operators create valid plans, waves, and disjoint `owner_files` visually inside the UI in `<60s`.
4. **Business Value:** Eliminates first-run CLI drop-off for GUI-first desktop users.
5. **User Workflow:** Click *"Buka Halaman Baru"* on empty state -> pick template or paste task list -> drag/assign file globs from repo tree -> click *Simpan & Cek Garis* (`lint` runs live).
6. **Functional Requirements:** Repo file-tree picker, wave/task builder, live `proveDisjointOwnership` overlap preview before saving.
7. **Business Rules:** Refuses saving plans containing cyclic dependencies or overlapping active task `owner_files`.
8. **Data Requirements:** Emits canonical `.plan/<id>/{manifest.json,waves/W0.json,specs/W0.md}`.
9. **API Requirements:** `POST /api/plans/init`, `GET /api/repo/tree`, `POST /api/plans/lint`.
10. **Dependencies:** `src/cli-authoring.ts`, `src/core/validator.ts`, `ObservatoryShell.tsx`.
11. **Edge Cases:** Attempting to overwrite an existing `plan_id`; paths outside workspace root.
12. **Security Implications:** Loopback-only mutation guarded by CSRF origin check + canonical path validation inside active workspace.
13. **Technical Complexity:** `Medium`.
14. **Acceptance Criteria:** UI-created `.plan` passes `plan-taskos lint` and appears immediately on `FlowBoard` & `RiotStage`.
15. **Success Metrics:** `>=80%` reduction in Time-to-First-Plan for `.exe` quick-launch users.

---

## PROP-03 (Automation): Guarded Self-Healing Class Monitor
1. **Feature Name:** Guarded Self-Healing Daemon Watchdog (`Auto-Reap` + `Auto-Sleep`).
2. **Problem Statement:** Sleeping agents leave stale leases blocking waves and raw failure episodes pile up until someone manually runs `lease reap` or `sleep`.
3. **User Value:** Zero manual babysitting—dead locks clear cleanly and Brain stays fast.
4. **Business Value:** Cuts stalled multi-agent queue wait times automatically.
5. **User Workflow:** Background timer checks expired leases + unconsolidated episodes, heals safely, and logs a notification card in `CORETAN LIVE KELAS`.
6. **Functional Requirements:** Periodic daemon tick checking `expires_at <= now` AND `!isPidAlive(pid)` -> release lease + reset task `ready`; idle check -> trigger Non-REM sleep.
7. **Business Rules:** **NEVER** reap a lease whose recorded PID heartbeat ran within grace window (`120s`); never delete source files.
8. **Data Requirements:** Optional `pid INTEGER` in `leases`, audit rows in `trace_log` / timeline.
9. **API Requirements:** `GET /api/automation/status`, config flags in `policy.json`.
10. **Dependencies:** `PROP-08`, `src/runner/lease-manager.ts`, `src/brain/episodic-memory.ts`.
11. **Edge Cases:** Clock skew, container PID reuse, concurrent manual `complete` racing the reaper.
12. **Security Implications:** Zero shell execution; SQLite-only transaction (`BEGIN IMMEDIATE`).
13. **Technical Complexity:** `Low–Medium`.
14. **Acceptance Criteria:** Simulated dead lease + stale PID resets to `ready` within `<= 65s` with audit event.
15. **Success Metrics:** Mean-Time-to-Recovery (MTTR) for orphaned tasks drops below `2 minutes`.

---

## PROP-04 (Advanced): Async MCP Tasks Protocol for Long `verify` Runs
1. **Feature Name:** Async MCP Task Handles (`start_verify` / `poll_task`).
2. **Problem Statement:** Synchronous stdio MCP calls timeout inside IDEs when `verify` runs 90+ second build/test suites.
3. **User Value:** Coding agents never lose verification feedback or abort mid-test.
4. **Business Value:** Raises end-to-end autonomous task completion reliability across Claude/Cursor/Codex MCP clients.
5. **User Workflow:** Agent invokes async `verify` -> receives `{ taskId, status: "running" }` -> polls until `done`/`failed` with captured log excerpt.
6. **Functional Requirements:** In-memory job registry + ring-buffered stdout/stderr chunks + bounded runtime cap.
7. **Business Rules:** Max 1 concurrent `verify` job per `taskUrn`; redacted output via `redaction.ts`.
8. **Data Requirements:** Transient run state + final persisted `verify_exit_code` in SQLite.
9. **API Requirements:** MCP tools `taskos_task_status`, `taskos_verify_async` in `src/mcp/tools.ts`.
10. **Dependencies:** `src/mcp/stdio-server.ts`, `src/runner/scope-gate.ts`.
11. **Edge Cases:** IDE client disconnects mid-verify (kill child tree cleanly).
12. **Security Implications:** Reuse strict verify-policy allowlist (`src/core/verify-policy.ts`), no arbitrary command injection.
13. **Technical Complexity:** `Medium`.
14. **Acceptance Criteria:** A 15-second verify script returns immediate task handle `<50ms` and resolves cleanly via polling.
15. **Success Metrics:** `0%` MCP RPC timeout errors on multi-minute builds.

---

## PROP-05 (Operational): OpenTelemetry GenAI (`gen_ai.*`) Local Export & FinOps Cost Ledger
1. **Feature Name:** Local `gen_ai.*` Trace & Wave Cost Attribution Ledger.
2. **Problem Statement:** `AgentTelemetryBoard` shows active processes & models, but teams cannot answer *"How many tokens/ms did Wave 1 consume per agent role?"*
3. **User Value:** Clear cost/latency transparency per wave and crayon runtime, stored locally.
4. **Business Value:** Enables optimizing model tier escalation (`flash` -> `standard` -> `deep`) with real data.
5. **User Workflow:** Heartbeat & proof completion accept optional `gen_ai.usage.*` fields; OTLP JSON export writes locally or pipes to local collectors; `Radar` shows wave cost summary.
6. **Functional Requirements:** Optional OTLP/HTTP local emitter, redacted span attributes (`gen_ai.operation.name`, `gen_ai.request.model`, token counts — **no prompt text**), SQLite summary view.
7. **Business Rules:** Prompt/completion bodies stripped by default to protect code privacy.
8. **Data Requirements:** `agent_telemetry_spans` table (model, tier, duration_ms, input_tokens, output_tokens, est_cost_usd_micros).
9. **API Requirements:** `POST /api/telemetry/span`, `GET /api/telemetry/finops`.
10. **Dependencies:** `src/swarm/agent-telemetry.ts`, `src/brain/schema.ts`, `RadarView.tsx`.
11. **Edge Cases:** Unknown/custom local Ollama model pricing (`$0.00` local baseline).
12. **Security Implications:** Zero external OTLP egress unless user explicitly configures local endpoint URL.
13. **Technical Complexity:** `Medium`.
14. **Acceptance Criteria:** Every completed task attributes latency + optional token counts cleanly to `task_code` and `agent_runtime`.
15. **Success Metrics:** 100% of `complete` proofs carry reproducible execution duration & model tier attribution.

---

## PROP-06 (Intelligent): Predictive Pre-Edit Pitfall & Blast-Radius Advisor
1. **Feature Name:** Real-Time File-Open Impact & Pitfall Warning (`pre-edit` MCP & UI Hook).
2. **Problem Statement:** `preflight` only warns *after* edits exist in Git dirty diff; agents step on historical failure traps *before* checking preflight.
3. **User Value:** Surfacing known pitfalls and critical-path warnings at file-claim or MCP read time prevents wasted attempts.
4. **Business Value:** Improves first-pass `verify` pass rates and reduces token retries.
5. **User Workflow:** `next --claim` & `mcp` claim response automatically embed top-3 overlapping historical `failure_pattern` warnings + 2-hop dependents for `owner_files`.
6. **Functional Requirements:** Query `recallPitfallsForPaths` + `queryBlastRadiusImpact` automatically inside `compileCognitiveMicroBrief`.
7. **Business Rules:** Inject max `3` concise pitfall bullets (`<=300` chars) so micro-brief stays O(1) compact; never mutate `access_count` during passive reads.
8. **Data Requirements:** Reuses existing `episodic_memory`, `edges`, and `nodes` tables.
9. **API Requirements:** Automatic enrichment inside `plan-taskos next --json` and `taskos_next` MCP tool.
10. **Dependencies:** `src/runner/brief-compiler.ts`, `src/brain/episodic-memory.ts`.
11. **Edge Cases:** Empty episodic DB returns zero overhead gracefully.
12. **Security Implications:** Uses redacted `summary_redacted` exclusively.
13. **Technical Complexity:** `Low`.
14. **Acceptance Criteria:** Claiming a file with recorded past failure includes its redacted pitfall fix in the micro-brief automatically.
15. **Success Metrics:** Higher first-pass proof completion rate vs repeated escalation attempts.

---

## PROP-07 (Collaboration): Portable Risograph Proof Certificate Export
1. **Feature Name:** Shareable `Stempel Bintang 100` Proof Certificate (`export-proof --format html|md`).
2. **Problem Statement:** Code reviewers & non-technical leads want fast proof that verification passed and stays inside owned files without cloning the SQLite Brain.
3. **User Value:** Clean, verifiable comic/risograph summary card pasteable into PRs or opened offline as standalone HTML.
4. **Business Value:** Builds organizational trust in multi-agent deliverables.
5. **User Workflow:** Click *"Cetak Sertifikat Stempel"* in `ProofChainView` or run `plan-taskos proof-card <plan-id>`.
6. **Functional Requirements:** Render self-contained HTML (using `CrayonMarkMono` inline SVG) or Markdown badge table containing wave completion, disjoint proof SHA-256, parent hashes, and redacted check commands.
7. **Business Rules:** Explicitly omits private host paths (`/Users/...` scrubbed to repo-relative) and redacted command env secrets.
8. **Data Requirements:** Reads `proof_ledger` & bundle manifest.
9. **API Requirements:** `GET /api/proofs/export?plan=<id>&format=html|md`.
10. **Dependencies:** `src/adapters/github/render.ts`, `src/core/redaction.ts`, `ProofChainView.tsx`.
11. **Edge Cases:** Partially completed plans display clear `"INCOMPLETE"` watermark instead of `"SEALED"`.
12. **Security Implications:** Server-side path & secret redaction mandatory before export.
13. **Technical Complexity:** `Low`.
14. **Acceptance Criteria:** Exported Markdown renders cleanly in GitHub PR descriptions; HTML renders offline without external URLs.
15. **Success Metrics:** Adoption of `proof-card` embeds inside PR close workflows.

---

## PROP-08 (Administrative): Centralized Policy Engine (`policy.json`)
1. **Feature Name:** Unified Policy & Rule Configuration (`.plan/policy.json`).
2. **Problem Statement:** Core limits (`ttlSec = 900` vs `1800`, `maxParallel = 3`, escalation tiers) are hardcoded inconsistently across `lease-manager.ts`, `state.ts`, and `autopilot.ts`.
3. **User Value:** Teams configure timeouts, parallel caps, and strict preflight rules in one auditable JSON file validated by AJV.
4. **Business Value:** Removes configuration drift and per-module hardcoding maintenance debt.
5. **User Workflow:** Edit `.plan/policy.json` (or view in `Tata Tertib` tab); runtime loaders apply repo overrides cleanly over safe defaults.
6. **Functional Requirements:** AJV schema for `policy.json`, merged resolver (`defaults <- user ~/.plan-taskos/policy.json <- repo .plan/policy.json`).
7. **Business Rules:** Reject invalid negative TTLs or `max_attempts < 1` during `plan-taskos doctor`.
8. **Data Requirements:** Embedded `schemas/policy.schema.json`.
9. **API Requirements:** Expose resolved policy inside `/api/snapshot` & `Tata Tertib` (`GovernanceView.tsx`).
10. **Dependencies:** `src/core/embedded-schemas.ts`, `lease-manager.ts`, `autopilot.ts`, `GovernanceView.tsx`.
11. **Edge Cases:** Missing `policy.json` falls back cleanly to backward-compatible defaults (`ttlSec: 900`, `maxParallel: 3`).
12. **Security Implications:** Schema strictly forbids executable shell strings inside policy config.
13. **Technical Complexity:** `Low`.
14. **Acceptance Criteria:** Setting `leaseTtlSec: 600` in `.plan/policy.json` consistently configures both `claim` and `completeMicroTask`.
15. **Success Metrics:** Eliminates all divergent hardcoded TTL/concurrency magic numbers across `src/runner/`.

---

## PROP-09 (Future Expansion): Opt-In Encrypted LAN Peer Sync for Small Team Swarms
1. **Feature Name:** P2P Encrypted LAN Swarm Bridge (`plan-taskos peer`).
2. **Problem Statement:** Two developers sitting in the same room running local agents against shared feature branches cannot share live Riot Stage telemetry without deploying a central server.
3. **User Value:** Peer-to-peer read-only board visibility across team laptops on the same LAN.
4. **Business Value:** Opens small-studio multiplayer use cases without sacrificing zero-cloud sovereignty.
5. **User Workflow:** Explicitly start `plan-taskos serve --peer-key <psk>` -> pair two instances over mDNS/LAN -> watch combined crayon boards.
6. **Functional Requirements:** Signed, pre-shared-key encrypted read-only delta exchange (`task.update` + redacted heartbeats only).
7. **Business Rules:** **OFF by default**; never auto-opens non-loopback ports unless `--peer-key` is explicitly passed.
8. **Data Requirements:** Peer public key / PSK hash & signed delta sequence cursor.
9. **API Requirements:** Separate authenticated websocket/HTTP endpoint isolated from local loopback control APIs.
10. **Dependencies:** `observatory-delta.ts`, `redaction.ts`.
11. **Edge Cases:** Split-brain sequences, untrusted LAN port scans.
12. **Security Implications:** High scrutiny required: mutual HMAC/AEAD auth, zero unauthenticated write endpoints exposed off-localhost.
13. **Technical Complexity:** `High`.
14. **Acceptance Criteria:** Without `--peer-key`, zero external sockets bind outside `127.0.0.1`; paired peers reject tampered payloads.
15. **Success Metrics:** `<200ms` LAN delta sync latency in 2–5 laptop studio sessions.
