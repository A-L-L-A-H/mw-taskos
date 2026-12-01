# INTEGRATION_STATUS — Real vs Optional/Sandbox Boundaries

| Integration Target | Runtime Status | How Verified | Notes on Sandbox / Offline Behavior |
|---|---|---|---|
| **UI <-> Loopback HTTP & SSE Server (`127.0.0.1`)** | **Live & Verified** | Live `.bin/plan-taskos.exe` + 3-viewport browser QA + `backend-contracts.test.ts` | Zero fake mocks in app views; all calls hit real SQLite & disk `.plan/` |
| **SQLite Brain & Swarm (`taskos.sqlite`)** | **Live & Verified** | `39` Vitest suites (`bun:sqlite` / `node:sqlite`) | WAL mode, immediate locks, additive migration safe |
| **24 Coding Agent Harnesses (`~/.gemini`, `~/.claude`, `~/.codex`, etc.)** | **Active Locally** | `Radar` UI (`21/24 detected` live) + `POST /api/agents/sync` + `setup-service.test.ts` | Inspects & writes local OS harness config directories |
| **Local AI Advisor (`127.0.0.1:3425/v1`)** | **Optional / Offline in Dev Test** | Mocked HTTP test (`intelligence-registry.test.ts`); live `/api/ai/status` probe | Gracefully reports `Asisten Lokal` offline when port `3425` is not running; never blocks UI |
| **Cloudflare D1 / Turso Adapters (`d1-store.ts`, `turso-store.ts`)** | **Adapter Code Verified / Unprovisioned Externally** | Storage driver unit tests | No live remote cloud credentials configured or mocked inside UI |
| **GitHub Release CI (`.github/workflows/release.yml`)** | **Configured / Triggered on Push/Release** | YAML workflow + local `npm pack --dry-run` + `checksums.mjs` | Builds 4-platform executables + `SHA256SUMS.txt` on tagged release |
