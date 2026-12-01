# FRONTEND_BACKEND_MAPPING — UI Surfaces to Server Contracts

| UI Surface / Component | Backend Route(s) & Events | Method | State Synchronization |
|---|---|---|---|
| **Shell Core & `FlowBoard` (`ObservatoryShell.tsx`)** | `/api/snapshot`, `/api/stream` (SSE) | `GET` | Initial snapshot + `deltaReducer` incremental updates + `snapshotDiff` pulses |
| **Header Actions (`HeaderControls.tsx`)** | `/api/registry/scan`, `/api/plans/:id/reindex`, `/api/registry/select` | `POST` | Busy disable lock + error banner + SSE broadcast refresh |
| **Quick Plan Init (`QuickPlanInitForm.tsx`)** | `/api/plans/init` | `POST` | Inline validation + 409 conflict alert + `onRefreshSnapshot()` on `201` |
| **Tata Tertib (`GovernanceView` + `PolicyWatchdogPanel.tsx`)** | `/api/policy`, `/api/automation/status`, `/api/automation/run` | `GET`, `POST` | Fetches on mount & refresh; button updates live `watchdog.totalTicks` & tick banner |
| **Pinjam Crayon (`OperationsView` + `OperationsStats.tsx`)** | `/api/snapshot`, `/api/leases/reap` | `GET`, `POST` | Live lease age calculation + `ReapButton` triggers SQLite reap & SSE update |
| **Absen 24 Crayon (`RadarView` + `AgentTelemetryBoard.tsx`)** | `/api/snapshot`, `/api/agents/sync` | `GET`, `POST` | Syncs 24-agent harnesses (`Skill`/`Steering`/`MCP`) + refreshes telemetry |
| **Kelas Swarm (`SwarmView.tsx`)** | `/api/swarm`, `/api/swarm/{title,add,post,monitor,kill}` | `GET`, `POST` | Displays coordinator & worker threads + live action banners |
| **Rantai Stempel & Laci Ingatan (`ProofChainView`, `MemoryExplorerView`)** | `/api/proofs`, `/api/memory/pitfalls`, `/api/graph`, `/api/impact` | `GET` | Read-only redacted forensic fetches (no side effects on recall counters) |
| **Buku Pintar (`IntelligenceView.tsx`)** | `/api/ai/status`, `/api/ai/analyze` | `GET`, `POST` | Shows local AI gateway state + on-demand prompt answers |
