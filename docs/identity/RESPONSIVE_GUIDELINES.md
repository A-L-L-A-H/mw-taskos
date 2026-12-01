# RESPONSIVE_GUIDELINES — Desktop to Mobile Adaptation

## 1. Breakpoints
- **Desktop (`>=1081px`):** Full 4-column `FlowBoard`, side-by-side `RiotStage` canvas + `LiveMangaFeed` sidebar, 4-tile `obs-metrics`, full inline `obs-top-utility`.
- **Tablet (`641px–1080px`):** `riot-hud-top` adapts to 2 columns (`<=1080px`); `riot-stage-body` stacks feed cleanly below canvas (`<=920px`); `TabNav` enables smooth horizontal touch scrolling (`<=1024px`).
- **Mobile (`<=640px`, validated at `375x812`):**
  - `.obs-shell` tightens outer padding (`0.65rem`) to maximize content width.
  - `.obs-top-utility` stacks brand status above a balanced 3-column utility action grid (`Focus`, `⌘K`, `Riot`).
  - `.obs-flow-board`, `.obs-metrics`, `.obs-grid-2`, and `.obs-grid-3` collapse explicitly into single-column tracks (`minmax(0, 1fr)`).
  - `.obs-controls` stacks Workspace & Plan selectors full-width (`min-width: 0`).
  - Action buttons enforce `--crayon-touch-min` (`40px`) minimum tap height.
