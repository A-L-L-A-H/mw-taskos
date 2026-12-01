# AUDIT_REPORT — Repository Forensic Audit

**Audit Date:** 2026-12-02  
**Repositories Inspected:** `z:\repo\mw-taskos` (`dev` branch) & sibling `Z:\repo\mw-design\packages\assets`

## 1. Quantitative Repository Inventory
- **Backend / CLI / Server (`src/`):** **150 TypeScript files** across:
  - `src/cli*.ts` (`cli.ts`, `cli-authoring.ts`, `cli-commands-doctor.ts`, `cli-commands-exec.ts`, `cli-commands-serve.ts`, `cli-help.ts`, `cli-ops.ts`, `cli-preflight.ts`, `cli-setup.ts`, `cli-swarm.ts`, `index.ts`)
  - `src/core/` (bundle loader v1/v2, validator, AJV embedded schemas, pairwise disjoint prover, DAG builder, redaction, verify policy)
  - `src/brain/` (SQLite WAL store, schema, reindex, hybrid BM25+Ollama recall, 2-hop blast-radius KG, episodic sleep consolidation, Merkle-DAG, optional D1/Turso adapters)
  - `src/runner/` (lease manager, baseline dirty-file scope gate, proof runner, composite workspace verifier, autonomous frontier dispatcher)
  - `src/swarm/` (24-agent ecosystem detector, skill/steering/MCP sync, runtime spawner, session telemetry)
  - `src/mcp/` (stdio JSON-RPC server + swarm tools)
  - `src/adapters/` (GitHub intake/delivery, Plan Markdown, Docs, Swarm, TaskOS v2, ORM HTTP, Telemetry)
  - `src/server/` (loopback HTTP/SSE server, 5 modular route files, workspace registry, AI advisor, OS autostart service managers, embedded UI payload)
- **Frontend Observatory (`ui/src/`):** **126 files** (`18` stylesheets under `ui/src/styles/`, `17` view modules under `ui/src/components/views/`, Riot Canvas engine, telemetry/operations/memory/proof panels, `WorkGraphMap` SVG engine).
- **Tests (`tests/`):** **38 Vitest suites** (`545` verified tests).
- **Design Assets (`@moonwitness/assets`):** **14 bespoke WebP/PNG artworks** (`crayon-pack`) + font families (`Road Rage`, `MoonWitnessGrunge`, `Anton`, `Space Grotesk`, `JetBrains Mono`).

## 2. Classification of Existing Functionality
| Category | Observed Evidence | Status |
|---|---|---|
| **Completed & Battle-Tested** | Disjoint prover, DAG-Merkle proof sealing, SQLite Brain, stdio MCP, Riot Stage canvas, 4-lane FlowBoard, `React.lazy` tab splitting (`437.07 kB` entry JS), `.bin/plan-taskos.exe` quick-launcher, `18` `docs/transformation/` docs | Production Grade |
| **Unfinished / Partial Craft** | Sub-components in `ui/src/components/panels/` (`OperationsStats.tsx`, `ProofChainDetail.tsx`, `ReconciliationTable.tsx`) still retain neutral technical headings/labels; `TabNav.tsx` displays text-only labels without `CrayonIcons` | Needs P2 Polish |
| **Mockups / Zero-Placeholder Scan** | Regex scan across `src/**/*.ts` and `ui/src/**/*.{ts,tsx}` found **zero** `FIXME`, `HACK`, or mock UI stubs; `TODO` only appears inside `verify-policy.ts` literal placeholder guard regex and `"todo"` status enum | Clean |
| **Broken / Inconsistent Details** | 1) `ui/package.json` version (`0.1.0`) diverges from root `package.json` (`1.0.0`); 2) `ObservatoryShell.tsx` passes `crayon-lockup-*.webp` via `PageHeader breadcrumbs`, which browser QA noted did not appear visibly in DOM; 3) `ui/package.json` uses local sibling `file:../../mw-design/...` paths requiring committed `embedded-ui.ts` fallback in CI | Fix in P0/P1 Roadmap |
| **Missing Verification Coverage** | Mobile/tablet viewport visual QA (`<768px`) not yet tested in live browser; automated Playwright end-to-end tests do not yet wrap the built Observatory | Planned P4/P5 |
