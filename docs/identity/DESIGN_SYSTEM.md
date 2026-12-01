# DESIGN_SYSTEM — Governance, Token Layering & Usage Rules

## 1. Cascading Order (`ui/src/styles.css`)
1. `@moonwitness/ui/styles/tokens.css` & `components.css` (upstream primitives)
2. `@moonwitness/assets/fonts.css` (bundled WOFF2 typefaces)
3. `./styles/tokens.css` (TaskOS Crayon 4-layer `--crayon-*` foundation)
4. View & layout stylesheets (`shell.css`, `flow-board.css`, `riot-stage.css`, etc.)
5. `./styles/riot-theme.css` (authoritative Dark / Light / High-Contrast override & mobile rules)

## 2. Experience Patterns Enforced
- **Top Identity Anchor:** Utility strip (`CrayonMark` + `ON AIR` + `TASKOS // 24 CRAYON`) + visible `.obs-brand-strip` (`crayon-lockup-dark/light.webp`).
- **Progressive Disclosure:** High-level KPIs and spatial boards first; deep task URNs, owner files, and JSON envelopes live inside contextual drawers (`TaskDrawer`, `WorkGraphNodeDrawer`, `MemoryDetailSheet`).
- **Zero-Placeholder Guard:** Every panel defines an explicit loading (`SkeletonRows`), empty (`EmptyState` / `state-empty-sketchbook.webp`), error (`ErrorState`), and success state.
