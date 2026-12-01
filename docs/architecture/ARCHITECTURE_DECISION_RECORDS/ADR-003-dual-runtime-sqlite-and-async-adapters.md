# ADR-003 — Dual-Runtime Local SQLite (`bun:sqlite` / `node:sqlite`) & Async Cloud Shims

- **Status:** Accepted
- **Context:** TaskOS targets both Node `>=24 <27` (`npx`) and Bun `1.4+` compiled standalone executables (`.bin/plan-taskos.exe`), while exposing optional async drivers (`D1BrainStore`, `TursoBrainStore`) for edge workers.
- **Options Considered:**
  1. Native C++ addon (`better-sqlite3`) — breaks zero-config single binary compilation across OSes.
  2. Pure JS WASM SQLite — slower I/O and larger binary footprint.
  3. Dynamic runtime dispatch in [sqlite-store.ts](file:///z:/repo/mw-taskos/src/brain/sqlite-store.ts): `bun:sqlite` under Bun, `node:sqlite` (`DatabaseSync`) under Node 24+, plus `BrainStorageDriver` / `AsyncBrainStorageDriver` facade in [storage.ts](file:///z:/repo/mw-taskos/src/brain/storage.ts).
- **Decision:** Keep native built-in `bun:sqlite` & `node:sqlite` for synchronous local speed (`BEGIN IMMEDIATE`), plus `D1BrainStore` / `TursoBrainStore` behind `openAsyncBrainStore`.
- **Trade-Offs & Consequences:** Sync CLI & MCP hot paths stay fast and dependency-free (`ajv` + `ajv-formats` only); synchronous `NodeSqliteBrainStore` APIs are wrapped cleanly via `toAsyncBrainStore` when exercised by async tests.
- **Revisit Conditions:** If Node removes or alters `node:sqlite` flags before LTS stabilization.
