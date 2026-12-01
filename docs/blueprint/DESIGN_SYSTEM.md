# DESIGN_SYSTEM — Token, Icon, Motion & Component Contracts

## 1. Design Foundation & Shape Language
- **Core Rule:** High-contrast rectangular comic cards (`2px` border + hard offset shadow `--riot-shadow`), dashed section rules, and rotated punch tags—rejecting rounded glassmorphism and CSS filter blurs.
- **Background Grid (`riot-theme.css`):** `32px x 32px` linear-gradient graph lines (`--riot-grid`) rendered across `#root` (`#08090f` dark / `#faf6ea` light / `#000000` high-contrast).

## 2. Color & Theme Tokens (`ui/src/styles/riot-theme.css`)
- **Theme Switch (`data-theme`):** `dark` (default), `light` (warm sketchbook cream `--riot-bg: #faf6ea; --riot-card: #fffdf7; --riot-fg: #0f172a`), `high-contrast` (`--riot-bg: #000000; --riot-shadow: #ffe600`).
- **Yellow Accent Accessibility Rule:** Any heading or label over/using `--riot-yellow` MUST pair with `--riot-yellow-ink` (`#07080d` / `#0f172a`) rather than rendering yellow text on light backgrounds.
- **Density Switch (`data-density`):** `comfortable` | `compact` stored in `localStorage("mw-obs-density")`.

## 3. Typography & Spacing Scale
- **Display:** `"Road Rage"`, `"MoonWitnessGrunge"`, `"Anton"` (local WOFF2).
- **UI Body:** `"Space Grotesk"`.
- **Mono:** `"JetBrains Mono"` (`task_code`, `envelope_sha256`, CLI snippets).
- **Grid Rhythm:** `1rem` (`16px`) gap standard across `obs-grid-2`, `obs-grid-3`, and `FlowBoard` 4-lane columns; `0.5rem`–`0.75rem` inside toolbars & filter facets.

## 4. Iconography Rules (`CrayonIcons.tsx`)
- Stroke width fixed at `2` (`strokeLinecap="square"`, `strokeLinejoin="miter"`), `viewBox="0 0 24 24"`, decorative icons carry `aria-hidden="true"`.
- Component exports: `CrayonMark`, `CrayonNibIcon`, `StarStampIcon`, `BoundaryRuleIcon`, `SketchbookIcon`, `ChalkboardIcon`, `RadarCrayonIcon`.

## 5. Motion, States & Accessibility (`motion.ts`, `motion.css`)
- **Duration Tokens:** `micro = 120ms`, `standard = 240ms`, `emphasis = 480ms`.
- **State Pulses:** `ChangePulse` sets `data-changed` & `data-pulse` on newly changed cards; `SkeletonRows` sets `aria-busy="true"`; `Alert` & `ErrorState` use `role="alert"` / `aria-live="assertive"`.
- **Reduced Motion:** All keyframes (`obs-pulse-once`, `obs-ticker-in`, `obs-link-seal`) disable transitions under `@media (prefers-reduced-motion: reduce)`.
