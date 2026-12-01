# ADR-004 — In-Process Event Bus + Debounced Filesystem Watch + SSE Deltas

- **Status:** Accepted
- **Context:** Observatory UI needs sub-second live updates when CLI commands, MCP agents, or IDE edits mutate `.plan/` files without introducing Redis, RabbitMQ, or heavy polling.
- **Options Considered:**
  1. UI polling `/api/snapshot` every `1s` (wasteful CPU/IO).
  2. External pub-sub message broker (violation of single-binary zero-infra goal).
  3. In-process `EventEmitter` + recursive `fs.watch(".plan")` (`150ms` debounce, ignoring `.brain/` WAL churn) -> SSE `/api/stream` (`task.update` delta frames).
- **Decision:** Use [observatory-events.ts](file:///z:/repo/mw-taskos/src/server/observatory-events.ts) debounced bus + SSE `observatory-delta.ts` + UI `deltaReducer.ts`.
- **Trade-Offs & Consequences:** Minimal CPU idle footprint; relies on OS `fs.watch` fidelity (falling back cleanly to manual refresh & `Snapshot` retries if a platform drops watch events).
- **Revisit Conditions:** Revisit if cross-host LAN multiplayer (`PROP-09`) requires signed delta replication over WebSockets.
