# VISUAL_LANGUAGE — Form, Composition, Materiality & Signatures

## 1. Geometry & Form
- **Structural Container:** Sharp or tight-cornered (`4px–10px` radius) rectangular panels framed by solid `2px` ink borders (`var(--riot-border)`), anchored by hard offset shadows (`--crayon-shadow-sm: 2px 2px 0`, `--crayon-shadow-md: 4px 4px 0`).
- **Skewed Kinetic Accents:** Slanted toolbar action triggers (`skewX(-7deg)`) and `COMBO` tags in Riot Stage provide controlled visual tension reminiscent of screenprinted zines and Persona-5 battle HUDs.

## 2. Composition & Hierarchy
- **Exposed Grid Foundation:** `32px x 32px` graph paper grid across the viewport (`--riot-grid`) makes alignment visible by design.
- **Layering & Depth:** Foreground drawsheets (`TaskDrawer`, `CommandPalette` at `8px 8px 0 var(--riot-magenta)`) separate decisively from canvas (`z-index` strata: `--crayon-z-base: 1` through `--crayon-z-toast: 80`).
- **Scannable Negative Space:** `FlowBoard` 4-lane gutters (`0.75rem`) and capped lane height (`70vh`) prevent vertical wall-of-text fatigue.

## 3. Texture & Materiality
- **Dark Surface (*Papan Tulis Hitam*):** Matte slate-black chalkboard `#08090f` with subtle chalk-grid rule lines and neon chalk spots.
- **Light Surface (*Buku Gambar Hangat*):** Unbleached drawing pad cream `#faf6ea` with soft ink grid rules (`rgba(15, 23, 42, 0.055)`).
- **Custom Illustration Material:** 14 bespoke WebP artworks from `@moonwitness/assets/illustrations/crayon-pack` inject hand-drawn character without vector-template sterility.
