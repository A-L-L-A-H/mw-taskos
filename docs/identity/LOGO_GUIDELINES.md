# LOGO_GUIDELINES — Brand Mark, Lockups & Usage Rules

**Symbol Implementation:** [CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx) · [index.html](file:///z:/repo/mw-taskos/ui/index.html)

## 1. Mark Anatomy
`CrayonMark` unites three semantic product glyphs on a `24x24` grid (`2px` square stroke):
1. **Cyan Boundary Square (`#00f0ff`):** *Strict Write-Ownership ("Dalam Garis")*.
2. **Yellow Diagonal Crayon (`#ffe600` fill, `#040509` ink, `#ff2a85` collar):** *Active AI Coding Agent*.
3. **4-Point Golden Sparkle:** *DAG-Merkle Proof Verification ("Stempel Bintang 100")*.

## 2. System Variants
| Variant | Export / File | Intended Context | Min Size |
|---|---|---|---|
| **Primary Mark** | `<CrayonMark />` (`CrayonIcons.tsx`) | Top utility strip, headers, cards (`18px–48px`) | `16px` |
| **Monochrome Mark** | `<CrayonMarkMono />` | Print sheets, high-contrast outlines, single-ink watermarks | `16px` |
| **Compact Mark** | `<CrayonCompactMark />` | Ultra-dense `16x16` slots, pills, narrow mobile badges (`12px–16px`) | `12px` |
| **Favicon** | Embedded data-URI SVG in `ui/index.html` | Browser tabs, bookmarks (`zero-CDN`) | `16px` |
| **Primary Dark Lockup** | `crayon-lockup-dark.webp` | `.obs-brand-strip` in Dark / High-Contrast mode (`max-height: 34px`) | `28px` height |
| **Primary Light Lockup** | `crayon-lockup-light.webp` | `.obs-brand-strip` in Light Sketchbook mode (`max-height: 34px`) | `28px` height |

## 3. Clear Space & Misuse Rules
- **Clear Space:** Maintain at least `25%` of mark width (`4px–6px`) around the cyan boundary box.
- **Don'ts:** Never blur shadows beneath the mark, never stretch aspect ratio `width !== height`, never place the yellow nib directly on raw white `#ffffff` without its `#040509` ink outline.
