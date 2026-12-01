# 15 — Testing & QA Report

**Verification Date:** 2026-12-02  
**Target Binary:** `.bin/plan-taskos.exe` (`118,844,416` bytes, SHA256 recorded in `.bin/SHA256SUMS.txt`)

## 1. Automated Verification Results
| Check Command | Scope | Result | Timing |
|---|---|---|---|
| `bun run ui:build` | UI TypeScript check + Vite bundle + `sync-ui.mjs` embedding | Passed (`0` warnings, entry JS `437.07 kB`) | `428ms` Vite build |
| `bun run build` | Backend/CLI TypeScript compilation + schema/UI sync | Passed (exit `0`) | — |
| `bun run build:bin` | Single-file executable compilation (`237` modules) | Passed (`118,844,416` bytes) | — |
| `bun run typecheck` | Full-repo `tsconfig.check.json` check | Passed (exit `0`) | — |
| `bun run --cwd ui typecheck` | Strict UI `tsc --noEmit` check | Passed (exit `0`) | — |
| `bun run test` | Full Vitest suite (`test/vitest.config.ts`) | **38 test files passed (38), 545 tests passed (545)** | `88.42s` |
| `npm pack --dry-run` | Package tarball verification | `moonwitness-plan-taskos-1.0.0.tgz` (`632` files, `2.7 MB`) | — |

## 2. Live Browser & Interactive Visual QA (`http://127.0.0.1:4562`)
Verified against live compiled `.bin/plan-taskos.exe serve --port 4562` across two full browser passes:
- **HTML & Identity:** Document title verified as `"TaskOS — Buku Gambar 24 Crayon"`; `CrayonMark` SVG rendered inline before `ON AIR` and `TASKOS // 24 CRAYON`; `0` console errors across all inspected routes.
- **Pameran Riot (`?tab=riot`):** `KELAS TK` & `BUKU GAMBAR` backdrop toggling verified; `CLASH!!` interaction triggered callout overlays, `x1 COMBO`, and `CORETAN LIVE KELAS` event cards; Boss sprite and `Stempel Bintang 100` emblem loaded HTTP `200`.
- **Meja Kerja (`/?tab=flow`):** `CrayonTour` banner stepped cleanly with high contrast in both Dark and Light (`data-theme="light"`) modes; all 4 Flow Lanes (`Siap Diwarnai`, `Lagi Dipegang`, `Dicek Bu Guru`, `Stempel Bintang 100`) rendered cleanly.
- **Lazy-Loaded Views Verified Live:**
  - `Papan Piket` (`?tab=command`): `Peta Tugas & Garis (16)` rendered cleanly.
  - `Peta Garis` (`?tab=workgraph`): `Peta Garis & Dependensi` + interactive SVG DAG map + chunk CSS (`WorkGraphView-*.css`) returned HTTP `200`.
  - `Absen 24 Crayon` (`?tab=radar`): 5-KPI `HeroStrip` + 24-agent matrix (`21/24` detected) rendered cleanly within `1440x900` (`1265px` width, zero horizontal overflow).
