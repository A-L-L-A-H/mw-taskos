# 10 — Technical Architecture Review

## 1. System Topology
`@moonwitness/plan-taskos` is a local-first standalone CLI, stdio MCP server, SQLite Brain engine, and embedded web Observatory packaged with zero external runtime dependencies beyond `ajv` / `ajv-formats`.

```
  CLI (`src/cli.ts`) / MCP (`src/mcp/stdio-server.ts`) / Compiled `.exe`
         │
         ├── Planning & Prover (`src/core/`): AJV schema validation, pairwise disjoint prover, DAG builder
         ├── Brain & Memory (`src/brain/`): SQLite WAL (`taskos.sqlite`), knowledge graph, episodic sleep
         ├── Runner & Proofs (`src/runner/`): lease manager, baseline dirty-file gate, DAG-Merkle proof sealer
         ├── Swarm Engine (`src/swarm/`): blackboard threads, 24-agent ecosystem detector & skill/MCP sync
         └── Observatory Server (`src/server/`): loopback HTTP (`127.0.0.1`), SSE deltas, embedded React/Vite UI
```

## 2. Frontend Architecture Improvements
- **Lazy Tab Code-Splitting (`TabPanels.tsx`):** Converted 15 secondary view panels to `React.lazy` + `<Suspense>` while keeping default landing `FlowBoard` eager, reducing initial entry JS from `601.57 kB` to `437.07 kB` (`-27.3%`).
- **Asset Embedding (`scripts/build/sync-ui.mjs`):** Updated `MIME_MAP` to serve `.webp` as `image/webp` and `.jpg`/`.jpeg` as `image/jpeg` when bundling `ui/dist` into `src/server/generated/embedded-ui.ts` for offline single-binary serving.
- **Zero-Conflict State:** SSE full snapshot + `task.update` delta reducer (`deltaReducer.ts`) + structural diff pulse (`snapshotDiff.ts`) drive live updates without polling storms.
