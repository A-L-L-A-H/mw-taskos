# DESIGN_TOKENS — 4-Layer Token Architecture

Implemented in [ui/src/styles/tokens.css](file:///z:/repo/mw-taskos/ui/src/styles/tokens.css) + [ui/src/styles/riot-theme.css](file:///z:/repo/mw-taskos/ui/src/styles/riot-theme.css).

## Layer 1 & 2 — Primitive Tokens (`tokens.css`)
- **Color Primitives:** `--crayon-ink-950` (`#040509`) through `--crayon-ink-600`, `--crayon-paper-50..200`, `--crayon-yellow-500/400`, `--crayon-cyan-500/700`, `--crayon-magenta-500/700`, `--crayon-lime-500/700`.
- **Spacing Scale:** `--crayon-space-1` (`0.25rem`) to `--crayon-space-8` (`2rem`).
- **Geometry & Depth:** `--crayon-radius-sm/md/lg` (`4px`/`8px`/`10px`), `--crayon-border-w: 2px`, `--crayon-shadow-sm/md/lg`.
- **Z-Index Strata:** `--crayon-z-base: 1`, `--crayon-z-sticky: 20`, `--crayon-z-popover: 40`, `--crayon-z-modal: 60`, `--crayon-z-toast: 80`.
- **Motion Curves & Durations:** `--crayon-dur-micro/std/emphasis`, `--crayon-ease-snap`, `--crayon-ease-out`.

## Layer 3 — Theme-Reactive Semantics (`riot-theme.css`)
Maps surface roles (`--riot-bg`, `--riot-surface`, `--riot-card`, `--riot-card-alt`, `--riot-fg`, `--riot-fg-soft`, `--riot-border`, `--riot-shadow`) automatically when `html[data-theme="dark" | "light" | "high-contrast"]` changes.

## Layer 4 — Component Contracts (`tokens.css`)
- `--crayon-focus-ring`: `3px solid var(--crayon-cyan-500)` (`--crayon-cyan-700` in Light mode).
- `--crayon-touch-min: 40px`: Minimum interactive tap target height on small screens.
- `--crayon-lockup-max-h: 34px`: Consistent banner height for `crayon-lockup-*.webp` in `.obs-brand-strip`.
