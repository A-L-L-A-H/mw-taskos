# Known Issues & Accepted Residual Risks — TaskOS (`@moonwitness/plan-taskos@1.2.0`)

Transparent register of non-blocking items intentionally deferred beyond `v1.0.0` or inherent to the local-first design.

---

| ID | Area | Severity | Description | Workaround / Planned Resolution |
| :--- | :--- | :--- | :--- | :--- |
| `KI-01` | Observability | **Low** | No Prometheus text-format `/metrics` endpoint or OpenTelemetry collector exporter is implemented yet; telemetry is JSON-only via `/healthz`, `/api/automation/status`, `/api/policy`, and `/api/snapshot`. | Poll `/api/automation/status` and `/healthz` for liveness & watchdog counters. Add `/metrics` exporter in `v1.1.0` if remote scraping is needed. |
| `KI-02` | DevOps / Security | **Low** | Release promotion waits for `docker-validate` and package JSON is guarded before release-please. Workflow actions remain pinned to immutable commit SHAs in the CI-pinned-actions check. | Keep the SHA-pin check in CI and validate workflow edits with `node scripts/ci/check-pinned-actions.mjs`. |
| `KI-03` | Build / Sibling Repo | **Medium** (Workflow Constraint) | `ui/package.json` consumes `@moonwitness/ui` and `@moonwitness/assets` via relative local paths (`file:../../mw-design/packages/*`). Consequently, CI runs without `ui/dist` and relies on `scripts/build/sync-ui.mjs` preserving committed `src/server/generated/embedded-ui.ts`. | Always run `bun run ui:build` locally before committing changes affecting `ui/` or `mw-design`. Publish `@moonwitness/*` packages to a registry to decouple in future. |
| `KI-04` | Windows Operations | **Low** | Windows locks `.bin/plan-taskos.exe` while `plan-taskos.exe serve` is running, causing `bun run build:bin` to fail until stopped. | Documented in `OPERATIONS_RUNBOOK.md`: stop the daemon before rebuilding `.bin/plan-taskos.exe`. |
| `KI-05` | Test Coverage | **Low** | `ui/` runs strict TypeScript (`tsc`) + Vite build + live 3-viewport browser E2E QA (`1440px`, `768px`, `375px`), while unit tests in `tests/` focus on core, brain, runner, CLI, server, and contract modules rather than component-level Vitest+jsdom tests under `ui/`. | Add React component unit tests under `ui/` in `v1.1.0` alongside E2E smoke checks. |
| `KI-06` | Snapshot Cold Probe | **Informational** | Once every `5000 ms` TTL expiration, a cold `GET /api/snapshot` call invokes OS process enumeration (`tasklist` + `powershell Get-CimInstance` on Windows / `ps` on Unix, ~1.1s on Windows); all warm reads within 5s complete in `13.8 ms` p50 (`18.2 ms` p95). | Expected trade-off for live cross-agent IDE/CLI process discovery; singleflight deduplicates concurrent cold callers cleanly. |
