# Final QA Report — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

- **Release Candidate:** `@moonwitness/plan-taskos@1.0.0` ("TaskOS: Buku Gambar 24 Crayon")
- **Branch Verified:** `dev` (integrated through Prompts 01–08)
- **Runtime Baseline Tested:** Node.js `v24.22.3`, Bun `1.4.5`, Platform `win32/x64`
- **Release Gate Status:** **Ready for production approval** *(code verified locally on `dev` and awaiting maintainer sign-off for `dev -> main` merge, `v1.0.0` tag, and release publication — NOT yet deployed to production)*

---

## 1. Executive Test & Verification Matrix

| Gate | Command / Harness | Scope Covered | Observed Result |
| :--- | :--- | :--- | :--- |
| TypeScript Check (Root) | `bun run typecheck` (`tsc --noEmit -p tsconfig.check.json`) | Full `src/` and `tests/` | **PASS** (exit `0`) |
| TypeScript Check (UI) | `bun run --cwd ui typecheck` (`tsc -p tsconfig.json --noEmit`) | Observatory React 19 UI | **PASS** (exit `0`) |
| Build & Integrity Guard | `bun run format:check` (`node scripts/build/build-guard.mjs`) | Schema & UI sync guard | **PASS** (exit `0`) |
| Full Automated Test Suite | `bun run test` (`vitest run --config test/vitest.config.ts`) | Unit, integration, contract, DR, telemetry, DAG, Merkle, CLI, MCP | **40/40 test files passed — 555/555 tests passed** (`94.64s`) |
| Smoke & Latency Benchmark | `bun run verify:smoke` (`node scripts/verify/smoke-and-bench.mjs`) | Bundle budget, HTTP p50/p95/p99 & RPS, OWASP headers, WebP MIME, SQLite `BEGIN IMMEDIATE` & `PRAGMA integrity_check` | **PASS** (`0` HTTP errors, `0` SQLite errors, `integrityCheck: "ok"`) |
| Native Binary Build & Hash | `bun run build:bin` + `node scripts/build/checksums.mjs` | Single-file executable `.bin/plan-taskos.exe` + `.bin/SHA256SUMS.txt` | **PASS** (`118,865,408` bytes, SHA-256 `dbfb4a32a1c5508e768134bd1538c83c996168e984c9eb82aceb557c435f59cd`) |
| Live Daemon HTTP Verification | `.\.bin\plan-taskos.exe serve --port 4562` + `Invoke-WebRequest` | Live loopback UI + `/healthz` + security headers | **PASS** (HTTP `200` on `/` and `/healthz` with `nosniff`, `DENY`, `no-referrer`, strict CSP) |
| Cross-Device Visual E2E QA | Browser subagent QA (Prompt 07, verified at `89fea8e`) | Desktop `1440px`, Tablet `768px`, Mobile `375px` (`http://127.0.0.1:4562/`) | **PASS** (0 console errors, 0 broken `<img>` assets, interactive `POST /api/plans/init`, `POST /api/automation/run`, `/api/policy` verified) |
| Dependency Security Audit | `bun audit --json` (root & `ui/`) | `bun.lock` dependency graph | **PASS** (0 vulnerabilities reported; exit `0`) |

---

## 2. Critical User & System Paths Validated

1. **WorkGraph DAG, Validation & Disjoint Ownership (`tests/loader-validator.test.ts`, `tests/merkle-dag.test.ts`, `tests/proof-runner.test.ts`):**
   - AJV 2020 schema validation (`validatePlanBundle`), acyclic DAG construction (`buildWorkGraphDag`), parallel disjoint wave frontier selection (`selectDisjointFrontier`), out-of-scope write blocking, verification circuit breaking, and SHA-256 DAG-Merkle proof chaining (`verifyProofChain`) all pass.
2. **SQLite Brain & Concurrency (`tests/brain-sqlite.test.ts`, `tests/lease-lock.test.ts`, `tests/memory-sleep.test.ts`, `tests/knowledge-graph.test.ts`):**
   - `node:sqlite` WAL + FTS5 hybrid recall, `BEGIN IMMEDIATE` lease exclusivity (`LEASE_CONFLICT` on competing sessions, idempotent renewal on owning session), automatic expiry reaping, secret redaction on episodic memory writes, and non-REM consolidation verified.
3. **Observatory HTTP API, Guards & Live Watchdog (`tests/backend-contracts.test.ts`, `tests/observatory-server.test.ts`, `tests/intelligence-registry.test.ts`):**
   - Loopback `Host` validation (`403 FORBIDDEN_HOST`), same-origin `POST` enforcement (`403 CROSS_ORIGIN_FORBIDDEN`), chunked & content-length `415 UNSUPPORTED_MEDIA_TYPE` rejection, path traversal defense (`400 INVALID_PLAN_ID`), `/api/plans/init` creation & `409 PLAN_ALREADY_EXISTS` idempotency, `/api/policy` clamping, `/api/automation/run` tick execution, and OWASP headers across both JSON API and static UI verified.
4. **Disaster Recovery & Git Rebuild (`tests/backup-recovery.test.ts`):**
   - Verified both `.bak` snapshot restore from corrupted SQLite headers (`PRAGMA integrity_check === "ok"`) and full `.plan/.brain` wipe recovery from Git `.plan/` shards + `.plan/memory/episodes.jsonl` (`2/2` tests).

---

## 3. QA Gaps & Scope Notes

- **UI Unit Test Runner:** `ui/package.json` enforces TypeScript (`tsc`) and Vite production bundling; interactive UI runtime behavior was verified via live browser E2E inspection across `1440px`, `768px`, and `375px` viewports and contract tests against served routes rather than standalone React Testing Library unit tests (recorded in `docs/release/KNOWN_ISSUES.md`).
- **Linux/macOS Cross-Targets:** Cross-platform CI execution (`ubuntu-24.04`, `windows-latest`) runs on push to `dev`/`main` via `.github/workflows/ci.yml`; local validation in this session ran on `win32/x64`.
