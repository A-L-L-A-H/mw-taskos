# TECHNICAL_BLUEPRINT — System & Frontend Engineering Plan

## 1. Existing Stack Assessment (Reuse vs Refactor vs Rewrite)
| Subsystem | Verdict | Technical Rationale |
|---|---|---|
| `src/core/`, `src/brain/`, `src/runner/` | **Reuse** | Battle-tested (`545` unit/integration tests pass), strict disjoint ownership prover, zero external DB dependencies |
| `src/server/` (`observatory-server`, `observatory-routes-*`) | **Reuse** | Clean modular loopback HTTP + SSE delta architecture; no Express/Fastify bloat |
| `src/mcp/stdio-server.ts` | **Reuse** | Standard JSON-RPC stdio transport across IDE clients |
| `ui/src/components/observatory-shell/TabPanels.tsx` | **Refactored (`React.lazy`)** | Splitting 15 secondary tabs dropped entry JS `601.57 kB -> 437.07 kB` while keeping `FlowBoard` eager for `obs-ui.test.ts` |
| `scripts/build/sync-ui.mjs` | **Refactored (MIME map)** | Added `.webp` & `.jpg`/`.jpeg` MIME entries so compiled standalone binaries serve WebP artworks cleanly |
| `ui/src/components/panels/*` + `Header` breadcrumb lockup | **Targeted Refactor (Roadmap P1–P2)** | Wrap `<PageHeader>` lockup directly so `crayon-lockup-*.webp` renders visibly; harmonize leftover neutral sub-panel table headers |

## 2. Asset & Build Pipeline
- **Design Assets (`mw-design`):** `sync-crayon-pack.mjs` enforces byte budgets per asset class (`brand <= 98 kB`, `background <= 225 kB`, `character <= 256 kB`) before exporting to `illustrations/crayon-pack/*.webp`.
- **Embedded Offline Bundle:** `bun run ui:build` compiles React + Vite assets into `ui/dist`, then `sync-ui.mjs` serializes all static files into `src/server/generated/embedded-ui.ts`. Notice CI fallback: if `ui/dist` is absent, `sync-ui.mjs` preserves the committed `embedded-ui.ts` snapshot cleanly!
- **Cross-Platform Binary Compilation:** `bun build --compile --minify` produces standalone executables (`win-x64.exe`, `linux-x64`, `darwin-arm64`, `darwin-x64`) verified by `scripts/build/checksums.mjs` (`SHA256SUMS.txt`).

## 3. State, Routing, Performance & Testing Strategy
- **Routing & State:** Query string `?tab=<TabId>` + workspace/plan filter state synced via React hooks (`useAppState.ts`), `deltaReducer.ts`, and `snapshotDiff.ts`.
- **Testing Gates:** Mandatory pre-release sequence: `bun run ui:build` -> `bun run build` -> `bun run typecheck` -> `bun run --cwd ui typecheck` -> `bun run test` -> `npm pack --dry-run`. Next phase adds Playwright responsive (`375px` & `1440px`) smoke checks.
