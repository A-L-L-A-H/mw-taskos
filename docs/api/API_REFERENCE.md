# API_REFERENCE — Observatory Loopback HTTP/SSE & MCP Contracts

**Protocol Version:** `1.1` · **Service Version:** `1.0.0` · **Default Base URL:** `http://127.0.0.1:4550`

## Security & Transport Guards Applied to Every Route
- **Host Header Validation:** Non-loopback `Host` headers (`127.0.0.1`, `localhost`, `[::1]`) are rejected with `403 FORBIDDEN_HOST`.
- **POST Origin & Media-Type Guards:** Cross-origin `POST` requests return `403 CROSS_ORIGIN_FORBIDDEN`; non-JSON `Content-Type` with body returns `415 UNSUPPORTED_MEDIA_TYPE`; payloads >`256 KB` return `413 REQUEST_TOO_LARGE`.

---

## Core, Policy & Automation Endpoints

| Method & Path | Purpose | Request Schema / Query | Response (`200`) & Side Effects | Errors & Idempotency |
|---|---|---|---|---|
| `GET /healthz` | Liveness & active repo probe | None | `{ ok, service, version: "1.0.0", repoRoot }` (read-only) | Idempotent `403` |
| `GET /.well-known/mw-capabilities` | Service discovery manifest | None | `{ service, protocol, endpoints[], capabilities[] }` (read-only) | Idempotent `403` |
| `GET /api/policy` | Resolved `.plan/policy.json` | None | `{ ok, repoRoot, policy, sources[], warnings[] }` (read-only) | Idempotent `403` |
| `GET /api/automation/status` | Guarded watchdog state | None | `{ ok, watchdog: { enabled, running, totalTicks, totalLeasesReaped, totalSleepRuns, lastRunAt, lastError, policy } }` | Idempotent `403` |
| `POST /api/automation/run` | Trigger 1 manual watchdog pass | `{}` optional | `{ ok, tick, watchdog }` · Reaps expired leases / runs idle sleep if threshold hit | Idempotent · `503 WATCHDOG_UNAVAILABLE` |
| `GET /api/snapshot` | Full Observatory UI snapshot | None | Full `ObservatorySnapshot` JSON (read-only) | Idempotent |
| `GET /api/stream` | Live Server-Sent Events stream | `EventSource` | Streams `event: task.update` deltas & `event: snapshot` every 15 ticks | Read-only stream |
| `GET /api/artifacts` | Hash-indexed `.plan/` artifacts | `?plan_id=&task_code=` | `{ repoRoot, artifacts[] }` (read-only) | Idempotent |
| `GET /api/reconciliation` | Read-only authority/projection audit | `?plan_id=<id>` (required), `?targets=` | `ReconciliationReport` JSON | `400 plan_id is required` |

## Agent, Registry, Detail & Swarm Endpoints

| Method & Path | Purpose & Validation | Request Schema | Response & Side Effects | Errors |
|---|---|---|---|---|
| `POST /api/plans/init` | Create new canonical `.plan/<id>` bundle + reindex SQLite (`^[a-z0-9][a-z0-9_-]{0,63}$`) | `{ planId, title }` | `201 { ok, planId, title, scaffolded[], reindex }` · Writes files, broadcasts | `400 INVALID_PLAN_ID`, `400 TITLE_REQUIRED`, `409 PLAN_ALREADY_EXISTS` |
| `POST /api/plans/:id/reindex` | Rebuild SQLite index for plan (`^[a-z0-9][a-z0-9_-]{0,63}$`) | Path param `id` | `{ ok, planId, result }` · Reindexes SQLite & broadcasts | `400 INVALID_PLAN_ID`, `404 plan not found` |
| `POST /api/heartbeat` | Record agent telemetry (`status` ∈ `working,active,idle,waiting,blocked,done`) | `{ agentRuntime, sessionId, taskUrn?, status?, note?, modelTier? }` | `{ ok, heartbeat }` · Inserts `agent_heartbeats`, broadcasts | `400 INVALID_HEARTBEAT_STATUS` |
| `POST /api/leases/reap` | Reap expired leases (or forced target) | `{ force?: boolean, taskUrn?: string }` | `{ ok, reaped }` · Marks expired/forced leases released, broadcasts | `400 INVALID_JSON` |
| `POST /api/agents/sync` | Provision `SKILL.md` & MCP across 24 agents | `{}` optional | `{ ok, synced, targets[], steeringTargets[], mcpTargets[] }` | Writes agent config dirs |
| `GET /api/ai/status` | Probe local Magpie/Ollama AI gateway | None | `{ online, provider, baseUrl, model }` | `200` (graceful `online: false`) |
| `POST /api/ai/analyze` | AI diagnosis (`mode` ∈ `ask,diagnose,dispatch,health`) | `{ mode?, prompt?, planId? }` | `AiAnalysisResult` JSON (read-only) | `400 INVALID_ANALYSIS_MODE` |
| `GET /api/registry` | Current workspace registry | None | `{ activeWorkspace, registry }` | `200` |
| `POST /api/registry/scan` | Re-scan local Git repos | `{}` optional | `{ ok, activeWorkspace, registry }` · Persists `registry.json` | `200` |
| `POST /api/registry/select` | Switch active repo & SQLite store | `{ path: string }` | `{ ok, activeWorkspace }` · Rebinds store & broadcasts | `400 WORKSPACE_NOT_FOUND` / `WORKSPACE_NOT_REGISTERED` |
| `GET /api/proofs`, `/api/graph`, `/api/impact`, `/api/memory/pitfalls` | Read-only forensic detail queries | Query string per route | Allowlisted & redacted envelopes/subgraphs/impacts/pitfalls | `400` on invalid params |
| `GET /api/swarm` | Current swarm board state | None | `SwarmSnapshot` JSON | `200` |
| `POST /api/swarm/title` | Title/init swarm session | `{ title?, planId?, coordinatorRuntime? }` | `{ ok, session }` · Updates `swarm_sessions` | `400` on invalid JSON |
| `POST /api/swarm/add` | Add swarm worker (`name` required) | `{ name, planId?, taskCode?, role?, runtime?, workspaceMode?, brief?, spawn? }` | `{ ok, member, briefSeq }` · Writes member + brief post | `400 NAME_REQUIRED` |
| `POST /api/swarm/post` | Post blackboard message (`text` required) | `{ agent?, text, taskCode? }` | `{ ok, message }` · Appends `swarm_messages` | `400 TEXT_REQUIRED` |
| `POST /api/swarm/monitor` | Check stalled swarm workers | `{}` optional | `{ ok, stalled[], notifiedSeqs[] }` | `200` |
| `POST /api/swarm/kill` | End swarm worker & clean up | `{ name }` | `{ ok, ... }` | `400` if missing name |
