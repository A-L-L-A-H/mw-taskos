# API_ERROR_CATALOG — Standardized Status Codes & Error Tokens

All API errors return JSON with strict `content-type: application/json; charset=utf-8` and `x-content-type-options: nosniff` — zero HTML error pages or leaked stack traces.

| HTTP / MCP Status | Machine Error Token | Triggering Route / Logic | Remediation |
|---|---|---|---|
| `400 Bad Request` | `INVALID_JSON` / `JSON_OBJECT_REQUIRED` | Malformed JSON body or non-object payload (`[]`, scalar) | Send a valid JSON object `{ ... }` |
| `400 Bad Request` | `PLAN_ID_REQUIRED` / `INVALID_PLAN_ID` | Empty or unsafe `:id` (`../`, special chars) on `/api/plans/:id/reindex` | Match `^[a-z0-9][a-z0-9_-]{0,63}$` |
| `400 Bad Request` | `INVALID_ANALYSIS_MODE` | `mode` outside `ask \| diagnose \| dispatch \| health` | Pass a valid `AnalysisMode` |
| `400 Bad Request` | `INVALID_HEARTBEAT_STATUS` | `status` outside `working \| active \| idle \| waiting \| blocked \| done` | Supply a canonical agent heartbeat state |
| `400 Bad Request` | `NAME_REQUIRED` / `TEXT_REQUIRED` | Empty `name` (`/api/swarm/add`) or `text` (`/api/swarm/post`) | Provide non-empty string field |
| `400 Bad Request` | `WORKSPACE_NOT_FOUND` / `WORKSPACE_NOT_REGISTERED` | Missing disk directory or unregistered repo on `/api/registry/select` | Run `POST /api/registry/scan` first |
| `400 Bad Request` | `"plan_id is required"` | Missing `plan_id` query param on `/api/reconciliation` | Pass `?plan_id=<id>` |
| `403 Forbidden` | `FORBIDDEN_HOST` | Non-loopback HTTP `Host` header (DNS rebinding block) | Connect via `127.0.0.1` / `localhost` |
| `403 Forbidden` | `CROSS_ORIGIN_FORBIDDEN` | Cross-origin `Origin` header on `POST` mutation (CSRF guard) | Send `POST` from same loopback origin or omit browser `Origin` |
| `404 Not Found` | `plan not found: <id>` | Nonexistent bundle on `/api/plans/:id/reindex` | Initialize plan via `plan-taskos init` |
| `413 Payload Too Large` | `REQUEST_TOO_LARGE` | JSON body exceeds `256 KB` limit | Keep API payloads compact (`<= 256 KB`) |
| `415 Unsupported Media Type` | `UNSUPPORTED_MEDIA_TYPE` | `POST` body sent with non-`application/json` content type | Set `Content-Type: application/json` |
| `405 Method Not Allowed` | `METHOD_NOT_ALLOWED` | Unsupported HTTP verb (`PUT`, `DELETE`, `PATCH`) | Use documented `GET` or `POST` route |
| `503 Service Unavailable` | `WATCHDOG_UNAVAILABLE` | `POST /api/automation/run` when watchdog context is unattached | Inspect daemon configuration |
