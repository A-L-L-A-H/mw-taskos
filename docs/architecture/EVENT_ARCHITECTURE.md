# EVENT_ARCHITECTURE — Event Bus, Debouncing & Bounded Background Work

## 1. Existing In-Process Event System ([observatory-events.ts](file:///z:/repo/mw-taskos/src/server/observatory-events.ts))
- **Event Catalog:** `plan:changed`, `swarm:changed`, `lease:changed`, `agent:changed`, `snapshot:requested`.
- **Debounce & Loop Prevention:** Coalesces rapid file saves within `150ms`; ignores `.plan/.brain/` WAL writes (`file.includes(".brain/")`) so database updates caused by reading/recording never trigger infinite UI refresh storms.
- **Why Synchronous + In-Process Bus Beats Heavy External Brokers:** TaskOS executes inside single-workstation latency constraints (`<5ms` local SQLite queries). Spinning up Redis/BullMQ/Kafka would add runtime weight, port configuration failures, and zero functional benefit at 1–24 local agents.

## 2. Ordering, Idempotency & Deduplication
- **Swarm Message Total Order:** Enforced monotonically via SQLite `seq INTEGER PRIMARY KEY AUTOINCREMENT` on `swarm_messages` paired with composite index `(swarm_id, seq)`.
- **SSE Reconnection Safety:** `FetchStatus.tsx` tracks live/reconnecting state and fetches fresh `/api/snapshot` on reconnect so missed intermediate SSE frames never leave permanent stale state.

## 3. Planned Asynchronous Additions (Bounded Scope from Prompt 04)
- **Guarded Watchdog Timer (`PROP-03`):** Single `setInterval` (`60s`) inside running Observatory daemon; idempotent lease reap when `expires_at <= now` AND `!isPidAlive`. No external worker queue needed.
- **Async MCP Task Runner (`PROP-04`):** In-process `Map<taskId, VerifyJob>` bounded to max `1` active verify subprocess per `taskUrn`, auto-cleaning child trees on MCP client stdio EOF.
