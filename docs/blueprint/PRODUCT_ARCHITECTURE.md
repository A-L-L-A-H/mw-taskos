# PRODUCT_ARCHITECTURE — Functional Experience Topology

## 1. Dual-Surface Entry Philosophy
TaskOS refuses the "sidebar dashboard prison." Users enter directly into one of two spatial surfaces depending on context:
1. **`?tab=flow` (Meja Kerja — Web Default):** Four comic columns (`Siap Diwarnai` -> `Lagi Dipegang` -> `Dicek Bu Guru` -> `Stempel Bintang 100`) for immediate work status scanning.
2. **`?tab=riot` (Pameran Riot — Quick-Launcher & Setup Default):** Animated canvas stage with Boss Kertas Raksasa HP, live wave nodes, orbital agent beams, SFX toggle, and `CLASH!!` burst.

## 2. Surface Hierarchy & Feature Relationships
- **Top Utility Strip (`obs-top-utility`):** `CrayonMark` + `ON AIR` live beacon + workspace/plan/swarm counters + Focus Mode + `⌘K` Palette + Riot quick toggle.
- **First-Run `CrayonTour`:** Contextual 3-step onboarding card with Bu Guru mascot (dismissible via `localStorage("mw-obs-onboarded")`).
- **Workspace PageHeader + Facets + `NextActionBar`:** Contextual filters (`KELAS`, `BUKU GAMBAR`), immediate actionable command (`Bangunin Agen`, `Intip Tugas`, `Bagikan Crayon`, `Cek Garis Batas`), health strip, 4 metric tiles, and live ticker.
- **16 Tabbed Workspaces (`TabNav` + lazy `TabPanels`):** Grouped cleanly into `Observe`, `Act`, `Verify`, and `Explore`.

## 3. UI Feedback & Responsive State Contracts
- **Empty States:** Zero-plan state renders `state-empty-sketchbook.webp` + copyable `plan-taskos init` command; every table/feed renders an explicit Crayon `EmptyState`.
- **Loading States:** `SkeletonRows` (`aria-busy="true"`) inside `<Suspense>` boundaries and before initial snapshot hydration.
- **Error States:** Dismissible `Alert` banner (`ErrorState`) with per-channel Retry buttons (`snapshot`, `registry`, `ai`) and `FetchStatus` reconnection indicator.
- **Responsive Strategy:** Desktop (`>=1280px`) displays multi-column grids (`4`-col `FlowBoard`, `obs-grid-2`, canvas+sidebar Riot stage); tablet/mobile breakpoints collapse cleanly into single-column scrollable decks (`P2/P4` roadmap validates `375px` touch ergonomics).
