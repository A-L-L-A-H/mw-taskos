# BUSINESS_LOGIC_TESTS — Backend, Contract, Security & Concurrency Evidence

**Latest Full Run:** 2026-12-02 · **Command:** `bun run typecheck && bun run --cwd ui typecheck && bun run test`  
**Result:** **39 test files passed (39), 551 tests passed (551)** · **0 failed, 0 skipped** · Duration `95.90s`.

## 1. New Backend Contract & Security Suite ([tests/backend-contracts.test.ts](file:///z:/repo/mw-taskos/tests/backend-contracts.test.ts))
- `loads centralized .plan/policy.json overrides and clamps out-of-range fields cleanly` (clamped `leaseTtlSec: 10 -> 60`, `maxParallel: 99 -> 24`, preserved valid `autoSleepMinEpisodes: 12` & `strictPreflight: true`, surfaced `2` warnings).
- `handles malformed JSON in .plan/policy.json without crashing` (fell back safely to `DEFAULT_WORKSPACE_POLICY` with `1` warning).
- `exposes /healthz v1.0.0, capabilities, /api/policy, and /api/automation/*` (verified live endpoints against ephemeral Observatory server).
- `enforces loopback Host, same-origin POST, content-type, HTTP method & path safety` (`403 FORBIDDEN_HOST`, `403 CROSS_ORIGIN_FORBIDDEN`, `415 UNSUPPORTED_MEDIA_TYPE` including chunked bodies, `405 METHOD_NOT_ALLOWED`, `400 INVALID_PLAN_ID` traversal block).
- `rejects invalid API input payloads deterministically` (`400 INVALID_ANALYSIS_MODE`, `400 INVALID_HEARTBEAT_STATUS`, `400 NAME_REQUIRED`, `400 TEXT_REQUIRED`, `400` missing `plan_id`).
- `prevents concurrent lease stealing, renews same session, and reaps expired leases idempotently` (`LEASE_CONFLICT` across competing sessions, renewal, `runWatchdogTick` reap `1 -> 0` idempotently while keeping unexpired leases).

## 2. Core Business-Logic Suites Included in Full Pass
- `tests/proof-runner.test.ts` (`4` tests, `3383ms`): out-of-scope rejection, `flash -> neon` escalation, circuit breaker block + lease release, DAG-Merkle chaining.
- `tests/lease-lock.test.ts` (`9` tests, `311ms`): SQLite `BEGIN IMMEDIATE` multi-agent lease safety.
- `tests/preflight-autopilot.test.ts` (`3` tests, `236ms`) & `tests/brief-compiler.test.ts` (`4` tests, `228ms`).
- `tests/observatory-server.test.ts` (`12` tests, `2038ms`) & `tests/intelligence-registry.test.ts` (`3` tests, `2237ms`).
- `tests/brain-sqlite.test.ts` (`7`), `tests/memory-sleep.test.ts` (`9`), `tests/knowledge-graph.test.ts` (`5`), `tests/merkle-dag.test.ts` (`21`), `tests/verify-policy.test.ts` (`61`), `tests/redaction-evidence.test.ts` (`39`), `tests/github-adapter-errors.test.ts` (`48`), plus `24` remaining suites totaling **551 passed tests**.
