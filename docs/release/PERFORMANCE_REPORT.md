# Performance Report — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

All metrics below were measured directly via `bun run verify:smoke` (`scripts/verify/smoke-and-bench.mjs`) on Node.js `v24.22.3` (`win32/x64`) against the compiled production `dist/` + embedded UI bundle. Zero metrics are estimated or synthetic.

---

## 1. Bundle & Binary Size Budget

| Artifact | Path / File | Measured Size | Budget / Target | Status |
| :--- | :--- | :--- | :--- | :--- |
| Primary UI JS Entry | `index-Dy2Pdpi_.js` | **441,377 B (`431.03 kB`)** | `< 500 kB` | **PASS** |
| Embedded UI Assets | `src/server/generated/embedded-ui.ts` | **93** embedded assets (**13 `.webp`** images) | Lazy/embedded zero-CDN assets | **PASS** |
| Standalone Windows Executable | `.bin/plan-taskos.exe` | **118,865,408 B (~113.4 MiB)** | Single self-contained binary | **PASS** |

---

## 2. Empirical `/api/snapshot` Bottleneck Discovery & Optimization (Before vs After)

Running `verify:smoke` initially flagged `GET /api/snapshot` exceeding the `200 ms` p95 interactive target because `collectObservatorySnapshot` spawned uncached OS process enumeration (`tasklist` + `powershell Get-CimInstance Win32_Process`) on every snapshot call.

Adding a `5000 ms` TTL + singleflight promise deduplication cache in `src/swarm/detector.ts` (`detectRunningAgents`) and `src/swarm/agent-telemetry.ts` (`listRawProcesses`) — while keeping SQLite `leases`, `heartbeats`, `proofs`, `episodes`, `swarm`, and `.plan/` reads uncached — produced the following measured improvement:

| Metric (`GET /api/snapshot`, `n = 30`, warmup `5`) | Before Caching | After `5000 ms` Process Probe Cache | Improvement |
| :--- | :--- | :--- | :--- |
| `min` | `979.646 ms` | **`10.551 ms`** | **92.9x faster** |
| **`p50` (Median)** | `1161.188 ms` | **`13.797 ms`** | **84.2x faster** |
| **`p95`** | `1529.873 ms` | **`18.197 ms`** | **84.1x faster** |
| `p99` / `max` | `1554.630 ms` | **`20.064 ms`** | **77.5x faster** |
| Throughput (`rps`) | `0.8 rps` | **`71.0 rps`** | **88.8x higher** |
| Errors | `0` | **`0`** | — |

*(Note: Cold cache miss once every 5s still executes the ~1.1s OS process query outside steady-state interactive reads and is shared cleanly via singleflight across concurrent callers.)*

---

## 3. HTTP Endpoint Latency & Throughput (After Final Build)

| Endpoint | Requests (`+5` warmup) | Errors | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Throughput (RPS) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /healthz` | `100` | `0` | `0.300` | `0.451` | `0.760` | `1.192` | `1.358` | `2016.1` |
| `GET /api/policy` | `100` | `0` | `0.351` | `0.416` | `0.583` | `0.688` | `1.898` | `2228.5` |
| `GET /api/automation/status` | `100` | `0` | `0.314` | `0.353` | `0.519` | `1.417` | `1.675` | `2489.0` |
| `GET /api/snapshot` | `30` | `0` | `10.551` | `13.797` | `18.197` | `20.064` | `20.064` | `71.0` |
| `GET /` (Embedded HTML) | `20` | `0` | `0.428` | `0.558` | `0.720` | `0.788` | `0.788` | `1737.9` |
| `GET /assets/bg-crayon-classroom-dxNCuGc3.webp` | `20` | `0` | `0.749` | `0.898` | `1.236` | `1.323` | `1.323` | `1059.4` |

---

## 4. SQLite Brain (`node:sqlite` WAL) Micro-Benchmark

| Workload | Operations | Errors | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Ops/sec (RPS) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `claimTaskLease` (`BEGIN IMMEDIATE` + `.leases.local.json` mirror) | `200` | `0` | `0.691` | `6.796` | `9.654` | `11.650` | `15.861` | `148.0` |
| `SELECT COUNT(*) AS c FROM nodes` | `200` | `0` | `0.004` | `0.005` | `0.010` | `0.030` | `0.079` | `161,095.4` |
| `PRAGMA integrity_check` | `1` | `0` | — | — | — | — | — | `ok` |
