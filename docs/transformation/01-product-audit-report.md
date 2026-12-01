# 01 — Complete Product Audit Report

**Audit Date:** 2026-12-02  
**Repository Audited:** `z:\repo\mw-taskos` (`@moonwitness/plan-taskos v1.0.0`) & sibling asset package `Z:\repo\mw-design\packages\assets` (`@moonwitness/assets`).

## 1. Repository & Architecture Inventory
- **Backend / CLI (`src/`):** 99 TypeScript files across CLI subcommands (`src/cli*.ts`), planning & graph verification (`src/core/`), SQLite Brain & knowledge graph (`src/brain/`), execution & proof runner (`src/runner/`), stdio MCP server (`src/mcp/`), adapters (`src/adapters/`), swarm runtime/telemetry (`src/swarm/`), and HTTP/SSE Observatory server (`src/server/`).
- **Frontend (`ui/src/`):** 121 files including 17 view modules (`ui/src/components/views/*.tsx`), reusable observatory panels (`ui/src/components/panels/`), Persona-5 Riot Stage canvas engine (`ui/src/components/riot/`), 17 modular stylesheets (`ui/src/styles/`), and `TabPanels` orchestration (`ui/src/components/observatory-shell/`).
- **Design Asset Pack (`@moonwitness/assets`):** 14 custom WebP/PNG illustrations under `illustrations/crayon-pack/` (`backgrounds/`, `brand/`, `characters/`, `states/`, `stickers/`).

## 2. Strengths Observed
1. **Uncommon Engineering Rigor:** Pairwise disjoint ownership prover (`src/core/disjoint-prover.ts`), DAG-Merkle proof sealing (`src/brain/merkle-dag.ts`, `src/runner/proof-runner.ts`), claim-time dirty-file baseline capture, and local SQLite storage with zero cloud lock-in.
2. **Rich Spatial Metaphor Foundation:** `RiotStageView` + `riot-renderer.ts` already moved past flat tables into a dynamic comic-book WorkGraph stage with waves, beams, boss HP, and live dialogue callouts.
3. **100% Local-First Delivery:** Single-file compiled binary (`bun build --compile`) with embedded UI (`src/server/generated/embedded-ui.ts`) and loopback `127.0.0.1` binding.

## 3. Critical Gaps & Technical/UX Debt Found Before Final Craft Pass
| Finding | Evidence Before Fix | Root Cause | Resolution Applied |
|---|---|---|---|
| **Legacy HTML Shell Metadata & Missing Favicon** | `ui/index.html` titled `"MW//TASKOS - SOVEREIGN OBSERVATORY"`, `lang="en"`, no `<link rel="icon">` | Initial shell predated the Crayon brand identity | Updated to `TaskOS — Buku Gambar 24 Crayon`, `lang="id"`, inline geometric `CrayonMark` SVG favicon |
| **Voice Fragmentation Across 15 Secondary Views** | Only `FlowBoard.tsx` and `RiotStageView.tsx` used the Crayon voice; 15 remaining views (`CommandView`, `SwarmView`, `RadarView`, `TimelineView`, `WorkGraphView`, `ProofChainView`, `ProofsAndConnectView`, `ReconciliationView`, `GovernanceView`, `IntelligenceView`, `WorkspaceAtlasView`, `FocusModeView`, `OperationsShell`, `MemoryEpisodesPanel`) used generic technical English | Phased UI rollout stopped at primary tabs | Unified panel titles, descriptions, search placeholders, and empty states into one cohesive Crayon classroom voice |
| **Main Bundle Size Warning (>500 kB)** | `vite build` reported `dist/assets/index-bIaBVt9J.js` at `601.57 kB` (`185.26 kB` gzip) | `TabPanels.tsx` eagerly imported all 16 tab views in the entry chunk | Converted all 15 secondary tab views in `TabPanels.tsx` to `React.lazy` + `<Suspense>`, shrinking entry JS to `437.07 kB` (`142.10 kB` gzip) |
| **Missing Custom Vector Brand Mark** | UI relied only on `@moonwitness/assets` WebP illustrations; zero bespoke SVG icon system inside `ui/src` | Iconography had not been formalized alongside `crayon-pack` | Created `ui/src/components/CrayonIcons.tsx` (`CrayonMark` + 6 crisp 2px stroke domain icons) and wired it into `ObservatoryShell.tsx` |
| **Light-Mode Onboarding Headline Contrast** | Browser QA caught yellow `#ffe600` heading text on white `#fffdf7` `CrayonTour` card | Foreground yellow token lacked dark ink backing | Styled headline in `CrayonTour.tsx` with `var(--riot-yellow)` badge fill + `var(--riot-yellow-ink)` dark text |

## 4. Non-Negotiable Constraints Preserved
- `TAB_GROUPS` group labels (`Observe`, `Act`, `Verify`, `Explore`) and `FlowLaneId` keys (`ready`, `claimed`, `verifying`, `sealed`) preserved intact so URL state and automated structural checks remain green.
- CLI `--json` payloads and machine status tokens (`PASS`, `FAIL`, `BLOCKED`, `DRY-RUN`, `DISPATCHED`) kept verbatim for scriptability.
