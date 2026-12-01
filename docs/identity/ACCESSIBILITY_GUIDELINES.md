# ACCESSIBILITY_GUIDELINES — Contrast, Keyboard, ARIA & Motion

1. **Color Contrast:**
   - Dark mode (`#f8fafc` on `#08090f`/`#131726`) and Light Sketchbook mode (`#0f172a` on `#faf6ea`/`#fffdf7`) maintain high ink-on-paper legibility.
   - Yellow callout headlines use `#07080d` foreground ink over `#ffe600` fill pill (`CrayonTour.tsx`) to preserve high contrast in Light mode.
2. **Keyboard Focus & Navigation:**
   - Explicit `outline: var(--crayon-focus-ring)` (`3px solid` Cyan) on `:focus-visible` across `.mw-ui-button`, `.obs-select`, `.riot-btn`, and `.riot-dock-item`.
   - Global `Ctrl+K` / `Cmd+K` opens `CommandPalette` with full Arrow/Enter/Escape navigation.
3. **Screen Reader Semantics:**
   - Landmarks: `<main id="obs-main-content">`, `role="group"`, `role="listbox"`, `role="alert"` (`aria-live="assertive"` on `ErrorState`), `role="status"` (`aria-live="polite"` on `FetchStatus`).
   - All decorative SVGs in `CrayonIcons.tsx` declare `aria-hidden="true"`.
4. **Reduced Motion:** `prefers-reduced-motion: reduce` disables keyframe pulses and transitions across every stylesheet.
