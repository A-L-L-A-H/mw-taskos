# ICONOGRAPHY_GUIDELINES — Custom Vector System

Implemented in [CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx).

## 1. Visual Geometry Contract
- **Grid:** `24x24` standard (`16x16` for `CrayonCompactMark`).
- **Stroke Weight:** Uniform `2px` (`1.8px` on `16x16` compact mark).
- **Corner & Cap Treatment:** `strokeLinecap="square"`, `strokeLinejoin="miter"` so vector geometry echoes the crisp `4px` hard comic borders of `riot-theme.css`.
- **Optical Balance:** Keeps `2px–3px` breathing margin inside `24x24` bounds to prevent clipping at `13px–14px` trigger sizes.

## 2. Domain Icon Catalog & Mapping
| Icon Component | Visual Metaphor | Assigned UI Slots |
|---|---|---|
| `CrayonMark` / `CrayonCompactMark` | Crayon nib inside boundary frame | Top utility strip (`TASKOS // 24 CRAYON`), SVG favicon |
| `RadarCrayonIcon` | Concentric scan ring + needle | `Observe` nav group trigger (`TabNav.tsx`) |
| `CrayonNibIcon` | Sharp wax crayon nib | `Act` nav group (`TabNav.tsx`), `Bagikan Crayon` CTA (`ActionFeedback.tsx`) |
| `StarStampIcon` | Circular seal enclosing 5-point star | `Verify` nav group (`TabNav.tsx`), `Cek Garis Batas` CTA (`ActionFeedback.tsx`) |
| `SketchbookIcon` | Spiral drawing pad with ruled lines | `Explore` nav group (`TabNav.tsx`) |
| `BoundaryRuleIcon` | Dashed safe frame + checkmark | `Intip Tugas` CTA (`ActionFeedback.tsx`) |
| `ChalkboardIcon` | Framed classroom board | `Bangunin Agen` recover CTA (`ActionFeedback.tsx`) |

## 3. Accessibility Rule
All icons in [CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx) carry `aria-hidden="true"` and always pair with visible descriptive text labels (never icon-only unlabeled triggers).
