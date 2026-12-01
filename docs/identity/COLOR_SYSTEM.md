# COLOR_SYSTEM — Functional & Semantic Palette

## 1. Surface & Ink Hierarchy
| Token | Dark (`Papan Tulis Hitam`) | Light (`Buku Gambar Hangat`) | High Contrast | Functional Purpose |
|---|---|---|---|---|
| `--riot-bg` | `#08090f` | `#faf6ea` | `#000000` | Root canvas & viewport grid field |
| `--riot-surface` | `#0e111b` | `#ffffff` | `#000000` | Modals, WorkGraph canvas, drawers |
| `--riot-card` | `#131726` | `#fffdf7` | `#0a0a0a` | Primary cards, `FlowBoard` items, `CrayonTour` |
| `--riot-card-alt` | `#181e31` | `#f3eee1` | `#141414` | Active palette rows & alternating rows |
| `--riot-fg` | `#f8fafc` | `#0f172a` | `#ffffff` | Primary readable text |
| `--riot-fg-soft` | `#b8c4d9` | `#334155` | `#e2e8f0` | Metadata, timestamps, subtitles |
| `--riot-border` | `#2c3654` | `#0f172a` | `#ffffff` | Card frames & structural rules |

## 2. Spot Crayon Accents (Every Accent Has One Job)
- **Electric Yellow (`--crayon-yellow-500: #ffe600` / `--riot-yellow-ink: #07080d`):** Highlight badges, primary focus CTAs (`Lanjut ->`, `Rapihin Index`), and Stempel seals. *Contrast Law:* Yellow foreground text is disallowed on light backgrounds; wrap in dark ink badge fill instead.
- **Boundary Cyan (`--crayon-cyan-500: #00f0ff` / Light `#0284c7`):** Write-ownership frames, active leases, code links, and keyboard `:focus-visible` outlines.
- **Riot Magenta (`--crayon-magenta-500: #ff2a85` / Light `#db2777`):** `Pameran Riot`, Paper Boss damage (`CLASH!!`), and elevation shadow alerts.
- **Verified Lime (`--crayon-lime-500: #7cff4d` / Light `#16a34a`):** Sealed DAG-Merkle proofs (`Stempel Bintang 100`) and live SSE connection pills.
