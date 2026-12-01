# Observability Report — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

Observability coverage for the local CLI, SQLite Brain, background watchdog, and HTTP + SSE Observatory daemon (`src/server/`).

---

## 1. Live Endpoints & Health/Diagnostic Surfaces

| Surface | Endpoint / File | Payload / Signal Exposed | Verification |
| :--- | :--- | :--- | :--- |
| **Liveness & Version Probe** | `GET /healthz` (`src/server/observatory-routes-core.ts`) | `{ ok: true, service: "plan-taskos-observatory", version: "1.0.0", repoRoot }` | `tests/backend-contracts.test.ts`, `verify:smoke` (`0.451 ms` p50), live `:4562` |
| **Capability Discovery** | `GET /.well-known/mw-capabilities` | Complete machine-readable `endpoints[]` + `capabilities[]` manifest | `tests/backend-contracts.test.ts` |
| **Watchdog Telemetry** | `GET /api/automation/status`, `POST /api/automation/run` | `running`, `enabled`, `totalTicks`, `totalLeasesReaped`, `totalSleepRuns`, `lastRunAt`, `lastDurationMs`, `lastError`, plus policy bounds | `tests/backend-contracts.test.ts`, live UI `Policy & Watchdog` drawer |
| **Policy & Config Warnings** | `GET /api/policy` | Effective policy parameters, override `sources[]`, and parse/clamping `warnings[]` | `tests/backend-contracts.test.ts` |
| **Realtime Delta Event Stream** | `GET /api/stream` (SSE) + `src/server/observatory-delta.ts` + `src/server/observatory-events.ts` | Typed delta updates (`heartbeat`, `lease`, `plan`, `swarm`) pushed to connected Observatory clients with `sseClients` tracking | `tests/observatory-server.test.ts`, live UI E2E |
| **Full Workspace Telemetry** | `GET /api/snapshot`, `GET /api/swarm` | Plan/wave/task DAG, frontier, active leases, heartbeats, proof chain rows, episodic memory pitfalls, detected agent processes, loopback service health probes, dirty Git workspace status | `tests/intelligence-registry.test.ts`, `verify:smoke` |
| **Immutable Audit Trail** | `proof_ledger` + `.plan/<plan-id>/evidence/*.proof.json` + `.plan/memory/episodes.jsonl` | SHA-256 DAG-Merkle verification records and redacted failure/learning history | `tests/merkle-dag.test.ts`, `tests/proof-runner.test.ts` |

---

## 2. CI Telemetry Gate & Known Observability Gaps

- **CI Check (`.github/workflows/ci.yml` L93–96):** Explicitly verifies `/health|/metrics` endpoints exist in TypeScript source (`grep -R --include='*.ts' -E '/health|/metrics' .`) and fails silently only if absent (now satisfied by `/healthz`).
- **Structured Local Logging:** CLI `--json` flags emit deterministic JSON for machine parsing; Observatory writes PID lockfile when configured (`pidFilePath`) for idempotent daemon checks.
- **Identified Honest Gap (Post-1.0 Backlog):** There is currently **no Prometheus text-format `/metrics` exporter** or OpenTelemetry collector span pipeline. All runtime metrics are exposed as JSON via `/healthz`, `/api/automation/status`, `/api/policy`, and `/api/snapshot`. Tracked in `docs/release/KNOWN_ISSUES.md`.
