# 04 — Final Brand Identity Guidelines

## 1. Brand Marks & Vector Iconography
- **Primary Brand Emblem (`CrayonMark`):** Defined in [CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx) and embedded directly as an inline SVG data-URI favicon in [index.html](file:///z:/repo/mw-taskos/ui/index.html) (`zero-CDN`, instant paint). Combines:
  - Cyan square boundary frame (`#00f0ff`, symbolizing strict write-ownership / *"Dalam Garis"*),
  - Diagonal golden yellow crayon nib (`#ffe600`, inked `#040509` with magenta collar `#ff2a85`),
  - Four-point verification sparkle (symbolizing *"Stempel Bintang 100"*).
- **Theme-Reactive Wordmark Lockups (`@moonwitness/assets`):**
  - Dark / High-Contrast mode: `crayon-lockup-dark.webp` (`50.44 kB` built asset)
  - Light Sketchbook mode: `crayon-lockup-light.webp` (`21.20 kB` built asset)
- **Domain Vector Icons (`CrayonIcons.tsx`):** `CrayonNibIcon`, `StarStampIcon`, `BoundaryRuleIcon`, `SketchbookIcon`, `ChalkboardIcon`, `RadarCrayonIcon` (uniform `24x24` viewBox, `2px` square stroke geometry).

## 2. Official `@moonwitness/assets/illustrations/crayon-pack` Catalog (14 Assets)
All 14 masters reside in `Z:\repo\mw-design\packages\assets\source\crayon-pack\` (PNG) and `illustrations/crayon-pack/` (optimized WebP synced by `sync-crayon-pack.mjs`):
- **Backdrops (4):** `bg-crayon-classroom.webp` (`KELAS TK`), `bg-crayon-sketchbook.webp` (`BUKU GAMBAR`), `bg-crayon-playground.webp` (`TAMAN BERMAIN`), `bg-crayon-exhibition.webp` (`PAMERAN RIOT`).
- **Characters (4):** `mascot-bu-guru.webp` (teacher mascot), `kid-crayon-red.webp`, `kid-crayon-cyan.webp`, `kid-crayon-yellow.webp`.
- **Stickers & Boss (3):** `boss-kertas-raksasa.webp` (clipped inside Boss HP orb), `stamp-bintang-100.webp` (drawn on 100%-sealed waves & Sealed column header), `sticker-dalam-garis.webp`.
- **Empty State (1):** `state-empty-sketchbook.webp` (rendered when zero plans exist).
- **Brand Lockups (2):** `crayon-lockup-dark.webp`, `crayon-lockup-light.webp`.

## 3. Color Palette
| Token | Dark ("Papan Tulis Hitam") | Light ("Buku Gambar Hangat") | High Contrast | Semantic Role |
|---|---|---|---|---|
| `--riot-bg` | `#08090f` | `#faf6ea` | `#000000` | Primary canvas & grid backdrop |
| `--riot-card` | `#131726` | `#fffdf7` | `#0a0a0a` | Card & tour surfaces |
| `--riot-yellow` | `#ffe600` | `#facc15` | `#ffe600` | Primary highlight, CTA & Stempel accent |
| `--riot-cyan` | `#00f0ff` | `#0284c7` | `#38bdf8` | Active crayons, boundary frame, links |
| `--riot-magenta` | `#ff2a85` | `#db2777` | `#ff4da6` | Pameran Riot / Boss / All-Out Clash |
| `--riot-lime` | `#7cff4d` | `#16a34a` | `#4ade80` | Sealed proofs & healthy checks |

## 4. Typography System
Bundled locally via `@fontsource` / `@moonwitness/assets` WOFF2 fonts (zero Google Fonts network requests):
- **Display / Punch Headlines:** `Road Rage`, `MoonWitnessGrunge`, `Anton`
- **Body & UI Copy:** `Space Grotesk`
- **Code, Task Codes, Hashes & CLI:** `JetBrains Mono`
