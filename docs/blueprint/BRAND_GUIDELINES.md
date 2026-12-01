# BRAND_GUIDELINES — Visual & Verbal Identity Standards

## 1. Logo, Brand Mark & App Favicon
- **Vector Mark (`CrayonMark`):** Authored in [CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx) (`24x24` viewBox, `2px` square stroke).
  - Cyan square boundary (`#00f0ff`), golden diagonal crayon body (`#ffe600`, `#040509` ink outline, `#ff2a85` collar), 4-point sparkle.
  - **Minimum Clear Space:** Keep at least `4px` clear padding around the frame. Never stretch non-uniformly or apply drop blur.
- **Favicon:** Embedded inline as UTF-8 data URI SVG in [index.html](file:///z:/repo/mw-taskos/ui/index.html) (`zero-CDN`, renders crisply at `16px` and `32px`).
- **Wordmark Lockups:** `crayon-lockup-dark.webp` (dark/high-contrast header) & `crayon-lockup-light.webp` (light sketchbook header).

## 2. Official `crayon-pack` Illustration Rules
All 14 WebPs reside in `@moonwitness/assets/illustrations/crayon-pack/`:
- **Backdrops:** `classroom`, `sketchbook`, `playground`, `exhibition` (`bg-crayon-*.webp`). Never overlay low-contrast text directly over busy chalk/crayon strokes—keep canvas overlays wrapped inside dark scrim pills or high-contrast ink cards.
- **Characters:** `mascot-bu-guru.webp`, `kid-crayon-red.webp`, `kid-crayon-cyan.webp`, `kid-crayon-yellow.webp` rendered in square `rounded` comic borders (`2px solid var(--riot-yellow)`).
- **Stickers & Empty State:** `boss-kertas-raksasa.webp`, `stamp-bintang-100.webp`, `sticker-dalam-garis.webp`, `state-empty-sketchbook.webp`.

## 3. Color & Typography Rules
- **3 Official Theme Modes (`data-theme`):**
  1. `dark` (**Papan Tulis Hitam**): `#08090f` bg, `#131726` cards, neon spot accents (`#ffe600`, `#00f0ff`, `#ff2a85`, `#7cff4d`).
  2. `light` (**Buku Gambar Hangat**): `#faf6ea` warm pad bg, `#fffdf7` cards, deep ink `#0f172a` borders, darkened accessible spot inks (`#db2777`, `#0284c7`, `#16a34a`).
  3. `high-contrast`: Pure `#000000` bg, `#ffffff` strokes, `#ffe600` shadows.
- **Typography Hierarchy:** Display headers (`Road Rage` / `Anton` uppercase), body copy (`Space Grotesk`), code/URNs/badges (`JetBrains Mono`).
