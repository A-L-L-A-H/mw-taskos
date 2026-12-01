# END_TO_END_WORKFLOWS — Verified Data & Control Flows

Every workflow below executes end-to-end across **User Action -> UI -> HTTP Security Guard -> Domain Service -> SQLite/Filesystem -> SSE/JSON Response -> Live UI State**:

## Workflow 1 — Live Policy & Watchdog Control (`?tab=governance`)
1. **Trigger:** User opens **Tata Tertib** (`/?tab=governance`).
2. **Reads:** `PolicyWatchdogPanel` executes `Promise.all([fetch("/api/policy"), fetch("/api/automation/status")])` -> verified HTTP `200`, rendering `TTL Izin: 900s`, `Maks Paralel: 3`, `Auto-Reap: 60s`, `Total Tick`.
3. **Mutation:** User clicks **"Jalankan Penjaga Sekarang"** -> `POST /api/automation/run` passes `isLoopbackHostHeader`, `isSameOriginRequest`, `application/json` guard -> executes `runWatchdogTick` -> `reapExpiredLeases` + threshold sleep check (`BEGIN IMMEDIATE`).
4. **Live UI Sync:** Returns `{ ok: true, tick, watchdog }` -> `PolicyWatchdogPanel` immediately increments `Total Tick` (`0 -> 1`), sets `Terakhir` timestamp, and displays tick summary without full page reload.

## Workflow 2 — Visual Empty Sketchbook -> Canonical Plan (`POST /api/plans/init`)
1. **Trigger:** User fills `planId` + `title` inside `QuickPlanInitForm` (visible when `plans.length === 0`) and submits **"Buka Halaman Baru"**.
2. **Validation:** Client checks non-empty fields; server validates `^[a-z0-9][a-z0-9_-]{0,63}$/i` (`400 INVALID_PLAN_ID`), non-empty title (`400 TITLE_REQUIRED`), and rejects collisions (`409 PLAN_ALREADY_EXISTS`).
3. **Persistence & Broadcast:** `scaffoldPlanBundle` writes `.plan/<id>/{manifest.json,waves/W0.json,specs/W0.md,ADR-001-*.md}` + `<id>.md`, `reindexBrainFromRepo` populates SQLite `nodes`/`fts_index`, `broadcast()` emits SSE delta, `201 Created` invokes `onCreated()` -> UI refreshes cleanly into active plan view.

## Workflow 3 — Negative Security & Concurrency Paths (Tested in `tests/backend-contracts.test.ts`)
- Cross-origin `POST` -> `403 CROSS_ORIGIN_FORBIDDEN`.
- Chunked or explicit non-JSON `POST` body -> `415 UNSUPPORTED_MEDIA_TYPE`.
- Competing session claiming held task URN -> `LEASE_CONFLICT` (`claimTaskLease`).
