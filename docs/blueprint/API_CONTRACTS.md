# API_CONTRACTS — HTTP, SSE, MCP & CLI Guarantees

## 1. Observatory Loopback HTTP & SSE Endpoints (Observed in `src/server/`)
Bound strictly to `127.0.0.1` (`--host` configurable; default port `4550`):

| Endpoint | Subsystem Route | Contract & Usage |
|---|---|---|
| `GET /healthz` | `observatory-http.ts` | Returns HTTP `200`; polled by `cli-setup.ts` (`waitForHealth`) & daemon startup |
| `GET /assets/*` | `observatory-http.ts` | Serves `ui/dist` or embedded `embedded-ui.ts` (`image/webp`, `image/svg+xml`, `woff2`, JS/CSS) |
| `GET /api/snapshot` | `observatory-routes-core.ts` | Full `ObservatorySnapshot` JSON (plans, DAG, leases, heartbeats, proofs, services, ecosystem, swarm) |
| `GET /api/stream` | `observatory-routes-core.ts` | Server-Sent Events live `task.update` delta frames & heartbeat ticks |
| `POST /api/plans/:id/reindex` | `observatory-routes-core.ts` | Rebuilds SQLite Brain (`taskos.sqlite`) & WorkGraph edges for selected plan |
| `POST /api/leases/reap` | `observatory-routes-agent.ts` | Reaps expired or forced task leases |
| `POST /api/heartbeat` | `observatory-routes-agent.ts` | Records running agent session heartbeat (`agentId`, `taskCode`, `status`, `model`) |
| `GET /api/proofs`, `/api/graph`, `/api/impact`, `/api/artifacts`, `/api/reconciliation`, `/api/memory/pitfalls` | `observatory-routes-detail.ts` | Read-only allowlisted detail inspection (server-side redacted; never increments episodic `access_count`) |
| `GET /api/registry`, `POST /api/registry/scan`, `POST /api/registry/select` | `observatory-routes-registry.ts` | Workspace auto-discovery & active repo selection |
| `GET /api/ai/status`, `POST /api/ai/analyze` | `observatory-routes-core.ts` | Optional local AI gateway (`127.0.0.1:3425/v1`) advisor status & diagnostic prompt execution |
| `POST /api/agents/sync` | `observatory-routes-agent.ts` | Syncs universal `SKILL.md` & MCP configs across detected local agent homes |
| `POST /api/swarm/*` | `observatory-routes-swarm.ts` | Swarm board lifecycle (`/monitor`, `/kill`, `/post`, `/add`, `/title`) |

## 2. CLI `--json` & Machine Compatibility Rules
- `setup --json`, `doctor --json`, `preflight --json`, `autopilot --json`, `status --json` preserve stable JSON keys regardless of Crayon copy updates in human text mode.
- Standard text markers (`PASS`, `FAIL`, `BLOCKED`, `DRY-RUN`, `DISPATCHED`) MUST stay verbatim at fixed positions for shell scripting compatibility.
- Stdio JSON-RPC MCP (`plan-taskos mcp [--allow-write]`) maintains read-only default safety unless `--allow-write` is explicitly supplied.
