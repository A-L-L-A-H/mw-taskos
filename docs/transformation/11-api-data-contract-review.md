# 11 — API & Data Contract Review

## 1. HTTP & SSE Server Contracts (`src/server/observatory-routes-*.ts`)
All Observatory endpoints bind strictly to loopback (`127.0.0.1` by default) and return deterministic JSON:
- `GET /healthz`: Daemon liveness check used by `cli-setup.ts`, `cli-commands-serve.ts`, and health probes.
- `GET /api/snapshot` & `GET /api/stream`: Initial snapshot + live Server-Sent Events stream (`observatory-delta.ts`).
- `GET /api/proofs` & detail endpoints (`detail-endpoints.ts`, `detail-proofs.ts`, `detail-memory.ts`, `detail-graph.ts`): Read-only redacted proof envelopes, WorkGraph subgraphs, and episodic metadata (`detail` inspection never mutates `access_count`).
- `POST /api/registry/scan`, `POST /api/registry/select`: Local OS workspace discovery & active workspace switching.
- `POST /api/agents/sync`: Syncs universal skill/steering/MCP config across detected local coding agents.
- `POST /api/swarm/*`: Blackboard control actions (`/api/swarm/monitor`, `/api/swarm/kill`, etc.).
- `POST /api/ai/analyze`: Proxies read-only analysis requests to optional local AI provider (`127.0.0.1:3425/v1` default).

## 2. CLI `--json` & Machine Token Stability Guarantees
Every CLI transformation preserves **100% machine parity**:
- `plan-taskos setup --json`, `doctor --json`, `preflight --json`, `autopilot --json` emit unchanged structured JSON schemas.
- Non-JSON text outputs retain canonical parseable status markers (`PASS`, `FAIL`, `BLOCKED`, `DRY-RUN`, `DISPATCHED`) while adopting Crayon voice framing for human operators.
- `FlowLaneId` (`ready | claimed | verifying | sealed`) and `TAB_GROUPS` group labels (`Observe | Act | Verify | Explore`) remain frozen API contracts for URL routing and tests.
