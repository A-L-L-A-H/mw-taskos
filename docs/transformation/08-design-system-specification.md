# 08 — Design System Specification

## 1. Token Architecture ([riot-theme.css](file:///z:/repo/mw-taskos/ui/src/styles/riot-theme.css))
- **Theming Attributes:** `document.documentElement.dataset.theme` (`dark` | `light` | `high-contrast`), persisted cleanly in `localStorage("mw-obs-theme")`.
- **Density Modes:** `document.documentElement.dataset.density` (`comfortable` | `compact`), persisted in `localStorage("mw-obs-density")`.
- **Sketchbook Grid Surface:** Global background applies a `32px x 32px` graph-paper grid (`--riot-grid`) over deep chalkboard `#08090f` (dark) or warm drawing pad `#faf6ea` (light), avoiding blurry glass panels and torn-clipping CSS hacks.

## 2. Elevation, Borders & Focus
- **Comic Card Framing:** Solid `2px` border strokes paired with crisp hard-offset shadows (`--riot-shadow`).
- **Badge & Headline Contrast Rule:** Yellow fills (`--riot-yellow`) always pair with dark ink text (`--riot-yellow-ink`), guaranteeing accessible readability in Light Sketchbook mode as verified in `CrayonTour.tsx` (`background: var(--riot-yellow)`, `color: var(--riot-yellow-ink)`).

## 3. Responsive Breakpoints & Motion Accessibility
- **Layouts:** `obs-grid-2` / `obs-grid-3` and `FlowBoard` 4-lane grid stack cleanly below tablet/mobile widths without horizontal overflow (verified at `1440x900` desktop width with `1265px` content width and `0` horizontal scroll).
- **Motion Tokens (`motion.css` / `motion.ts`):** `--obs-motion-micro: 120ms`, `--obs-motion-standard: 240ms`, `--obs-motion-emphasis: 480ms`; every animation media query respects `prefers-reduced-motion: reduce`.
