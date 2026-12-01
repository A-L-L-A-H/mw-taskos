# VISUAL_DNA — Forensic Visual Identity Analysis

**Audit Scope:** `ui/src/styles/`, `ui/src/components/`, `ui/index.html`, and `@moonwitness/assets/illustrations/crayon-pack`.

## 1. Existing DNA (Observed Baseline Assets & Styling)
- **Persona-5 Riot Frame:** High-contrast yellow (`#ffe600`), magenta (`#ff2a85`), cyan (`#00f0ff`), lime (`#7cff4d`) spots on chalkboard dark (`#08090f`) and warm cream (`#faf6ea`).
- **Riot Typography Bundle:** Local WOFF2 fonts (`Road Rage`, `MoonWitnessGrunge`, `Anton`, `Space Grotesk`, `JetBrains Mono`) eliminating external CDN calls.
- **14 Bespoke WebP Artworks:** `@moonwitness/assets/illustrations/crayon-pack` (`classroom`, `sketchbook`, `playground`, `exhibition` backdrops; `Bu Guru` + 3 `Kid Crayon` avatars; `Boss Kertas Raksasa`; `Stamp Bintang 100`; empty sketchbook; dark/light lockups).
- **Custom Vector Mark:** `CrayonIcons.tsx` (`CrayonMark` + 6 geometric SVG icons + inline `<link rel="icon">`).

## 2. Strong DNA (Preserve & Amplify)
- **Comic Ink Geometry (`riot-theme.css`):** Hard unblurred `4px` offset shadows and dashed boundary dividers feel bespoke and zine-inspired rather than template-generated.
- **Zero-CDN Self-Contained Visuals:** Fonts, SVGs, and WebPs bundle into `embedded-ui.ts` inside `.bin/plan-taskos.exe`.
- **Spatial Boss Battle Metaphor:** Connecting remaining task percentage to Boss HP (`boss-kertas-raksasa.webp`) and 100%-complete waves to `stamp-bintang-100.webp`.

## 3. Generic DNA (Eliminated or Targeted for Further Craft)
- *Resolved during v1.0 craft pass:* Legacy `"MW//TASKOS - SOVEREIGN OBSERVATORY"` title, missing favicon, and generic English copy across 15 secondary views.
- *Remaining Generic Surfaces to Watch:* Sub-components inside `ui/src/components/panels/` (such as `OperationsStats.tsx`, `ProofChainDetail.tsx`, `ReconciliationTable.tsx`) still mix neutral engineering column headers and rely partly on upstream `@moonwitness/ui` primitives rather than bespoke Crayon badges.

## 4. Broken DNA (Inconsistencies Identified)
- **Lockup Rendering in `PageHeader`:** `ObservatoryShell.tsx` passes `crayon-lockup-light/dark.webp` via `breadcrumbs` prop to `@moonwitness/ui`'s `<PageHeader>`, which browser QA observed does not visibly display that `<img>` in the rendered DOM (only the `<h1>TASKOS BUKU GAMBAR 24 CRAYON</h1>` heading is shown).
- **Theme Switch Label Mismatch:** Design narrative calls the themes *"Papan Tulis Hitam"* and *"Buku Gambar Hangat"*, whereas the header theme popover (provided by `@moonwitness/ui` / shell appearance control) still labels them `"Light"`, `"Dark"`, `"Contrast"`.
- **Mobile Viewport Untested Live:** CSS styles exist, yet formal automated/visual browser verification only ran at `1440x900` desktop viewport (`375px` mobile layout remains an audit gap).

## 5. Missing DNA (Never Formally Defined Until Now)
- **Full-Vector Crayon Icon Replacement Across Tabs:** `TabNav.tsx` renders plain text triggers (`Meja Kerja (Flow)`, `Pameran Riot`, etc.) without integrating the 6 new domain SVG icons (`SketchbookIcon`, `ChalkboardIcon`, `RadarCrayonIcon`, `StarStampIcon`, `BoundaryRuleIcon`, `CrayonNibIcon`) yet.
- **Audio Foley Toggle Discoverability & Sound Pack:** `riot-audio.ts` exists on Riot Stage (`SFX`), but non-Riot views have zero subtle tactile sound/visual stamp cues when sealing tasks.

## 6. New Opportunities (Post-Blueprint Craft Multiplier)
1. **Direct Breadcrumb Lockup Slot:** Render `crayon-lockup-dark/light.webp` in a guaranteed visible header container instead of relying on upstream `<PageHeader breadcrumbs>`.
2. **Custom Vector Icons Inside Tab Groups & Flow Headers:** Wire `CrayonIcons.tsx` into `TabNav` group pills and `ActionFeedback` action buttons.
3. **Risograph Halftone Print Mode & Responsive Mobile Pass:** Add optional print-friendly monochrome Proof Certificate export and verify `375x812` mobile touch drawers.
