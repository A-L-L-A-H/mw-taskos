# TYPOGRAPHY_SYSTEM — Typefaces, Roles & Scale

All typography loads locally from `@moonwitness/assets/fonts.css` (`woff2`, zero Google Fonts CDN latency).

| Role | Font Family | Characteristics & Reasoning | Usage Scope |
|---|---|---|---|
| **Display Punch** | `Road Rage`, `MoonWitnessGrunge`, `Anton` | Bold condensed comic brush/poster proportions convey immediate arcade & classroom energy | `PageHeader` `TASKOS BUKU GAMBAR 24 CRAYON`, `RiotHud` counters, `COMBO` tags |
| **UI Body & Headers** | `Space Grotesk` | Geometric humanist sans with crisp open apertures keeps long Bahasa/English tour instructions legible | `CrayonTour`, descriptions, card titles, buttons, modals |
| **Technical & Data** | `JetBrains Mono` | Tabular monospace numerals (`tabular-nums`), distinct `0`/`O` and `1`/`l` glyphs | `W0-01` task codes, `envelope_sha256` hashes, `127.0.0.1:4550`, CLI commands, filter counts |

## Scale & Rhythm
- **Utility Micro Labels (`0.60rem–0.68rem`, uppercase, `0.10–0.12em` tracking):** Tab group headers (`Observe`, `Act`, `Verify`, `Explore`), health tiles, `ON AIR`.
- **Control & Card Body (`0.80rem–0.85rem`, `1.45` line-height):** Tour copy, card descriptions, drawers.
- **Section & Panel Headers (`0.95rem–1.15rem`, weight `700–800`):** Panel titles (`Peta Tugas & Garis`, `Kelas Swarm 24 Crayon`).
- **Numeric KPIs:** Bold condensed display scale inside `.obs-telemetry-kpi-value` & `.obs-metrics` so completion ratios (`16/16`) scan effortlessly across the room.
