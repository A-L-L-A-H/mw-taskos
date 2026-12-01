# 09 — Component & Interaction Specification

## 1. Custom SVG Iconography ([CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx))
- Exports 7 zero-dependency vector components: `CrayonMark`, `CrayonNibIcon`, `StarStampIcon`, `BoundaryRuleIcon`, `SketchbookIcon`, `ChalkboardIcon`, `RadarCrayonIcon`.
- All icons include `aria-hidden="true"` when decorative alongside visible text labels.

## 2. Riot Stage Canvas Engine ([RiotStageView.tsx](file:///z:/repo/mw-taskos/ui/src/components/views/RiotStageView.tsx), [riot-renderer.ts](file:///z:/repo/mw-taskos/ui/src/components/riot/riot-renderer.ts))
- Renders live `RiotSceneGraph` nodes onto an interactive HTML5 canvas with optional `bossImg` (`boss-kertas-raksasa.webp`) clipped inside the Boss orb and `stampImg` (`stamp-bintang-100.webp`) stamped on `pct === 100` waves.
- `CLASH!!` action increments combo state, fires callout tags (`DALAM GARIS!`, `BINTANG 100!!`, `CRAYON BOOST!`), and prepends an `ALL-OUT` entry to `LiveMangaFeed.tsx` (`CORETAN LIVE KELAS`).

## 3. Command Palette (`⌘K` / `Ctrl+K`) ([CommandPalette.tsx](file:///z:/repo/mw-taskos/ui/src/components/CommandPalette.tsx))
- Global keyboard shortcut toggles modal listbox with ArrowUp/ArrowDown/Enter/Escape handling.
- Bilingual `searchText` indexing ensures typing either English technical keywords (`scan`, `reindex`, `reap`, `focus`) or Indonesian Crayon terms (`absen`, `rapihin`, `sapu`) immediately matches quick actions, tabs, tasks, and workspaces.

## 4. Progressive Disclosure Drawers & Feedback States
- **Drawers:** `TaskDrawer`, `WorkGraphNodeDrawer`, and `MemoryDetailSheet` open details cleanly without losing scroll or filter context.
- **Status & Empty States:** `FetchStatus` reports live SSE connection recovery (`Tersambung`, `Lagi nyambung...`, `Datanya agak lawas`); every list panel provides an explicit Crayon `EmptyState` or empty-plan card with copyable init action; `Suspense` fallback renders accessible `SkeletonRows` (`aria-busy="true"`).
