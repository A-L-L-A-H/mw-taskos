# 07 — Complete User Journey

## Journey Stage 1 — Zero-Friction Launch
- **Compiled Binary (`.exe` Double-Click):** `main()` detects `argv.length === 0 && isCompiledBinary() && process.stdin.isTTY`, prints the `TASKOS: BUKU GAMBAR 24 CRAYON (v1.0.0)` banner, starts the background Observatory daemon (`serve --daemon`), and opens `http://127.0.0.1:4550/?tab=riot` automatically in the user's browser.
- **Developer CLI Setup (`plan-taskos setup`):** Discovers local Git repos (`registry.json`), probes optional local AI (`127.0.0.1:3425/v1`), syncs skills/MCP across up to 24 agent ecosystems, ensures daemon startup, prints the Crayon Checklist, and opens `?tab=riot` unless `--no-open` / `--no-start` is passed.

## Journey Stage 2 — First-Run Interactive Tour (`CrayonTour`)
On first visit (`!localStorage.getItem("mw-obs-onboarded")`), Bu Guru mascot greets the user with a high-contrast 3-step card:
1. **Kenalan Dulu:** Explains how 24 crayons share one repo safely via *mewarnai di dalam garis*.
2. **Panggung Pameran:** Prompts trying `Pameran Riot` and the interactive `CLASH!!` celebration button.
3. **Aturan Bintang 100:** Explains the loop (`Claim -> Warnai -> Cek Bu Guru -> Stempel Sah`) and offers direct `Buka Pameran Riot`, `Lanjut ->`, `Mundur`, or `Lewati`.

## Journey Stage 3 — Empty Sketchbook -> Active Plan
- If zero `.plan/` bundles exist, `ObservatoryShell.tsx` displays `state-empty-sketchbook.webp`, friendly guidance, and a 1-click Copy button for `plan-taskos init misi-pertama --title "Gambar Pertama"`.
- Once active, the Next Action bar guides the highest-leverage next step (`Bangunin Agen`, `Intip Tugas`, `Bagikan Crayon`, `Cek Garis Batas`).

## Journey Stage 4 — Execution, Verification & Exhibition
Agents claim tasks (`next --claim` or `autopilot`), edit only `owner_files`, run `verify` commands, seal `complete` (generating `Stempel Bintang 100` Merkle proof), while humans watch progress live over SSE on `Meja Kerja`, trigger `CLASH!!` on `Pameran Riot`, and switch freely between `Dark`, `Light` (warm sketchbook cream `#faf6ea`), and `High Contrast` themes.
