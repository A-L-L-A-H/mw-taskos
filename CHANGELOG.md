# Changelog

All notable changes to **TaskOS: Buku Gambar 24 Crayon (`@moonwitness/plan-taskos`)** are documented in this file.

## [1.0.0] — 2026-12-02

### Added
- **Brand & Narrative Transformation ("Buku Gambar 24 Crayon")**: Complete bilingual Gen-Z kindergarten sketchbook storytelling across the Observatory UI, interactive 3-step `CrayonTour` onboarding, CLI `--help` / `setup` / `doctor` / `preflight` / `autopilot` text output, and README docs.
- **Official `@moonwitness/assets/illustrations/crayon-pack` Integration**:
  - 4 Riot Stage backdrops: `KELAS TK` (`classroom`), `BUKU GAMBAR` (`sketchbook`), `TAMAN BERMAIN` (`playground`), and `PAMERAN RIOT` (`exhibition`).
  - 4 chibi anime portraits rendered inside Riot HUD / stage dialogue cards (`bu-guru`, `kid-red`, `kid-cyan`, `kid-yellow`).
  - Boss sprite (`boss-kertas-raksasa.webp`), sealed wave stamps (`stamp-bintang-100.webp`), empty sketchbook illustration (`state-empty-sketchbook.webp`), and theme-reactive brand lockups (`crayon-lockup-dark.webp` / `crayon-lockup-light.webp`).
- **Windows Double-Click Quick-Launcher & Setup Auto-Open**: Running the compiled binary interactively with zero flags launches the daemonized Observatory and opens `http://127.0.0.1:4550/?tab=riot`; `plan-taskos setup` opens Pameran Riot automatically unless `--no-open` or `--no-start` is set.
- **Cross-Platform Binary Release Pipeline**: Added `build:bin:win`, `build:bin:linux`, `build:bin:mac-arm64`, `build:bin:mac-x64`, `build:bin:all`, `scripts/build/checksums.mjs` (`SHA256SUMS.txt`), and GitHub Release binary artifact uploads in `.github/workflows/release.yml`.

### Fixed
- Added `.webp`, `.jpg`, and `.jpeg` MIME mappings in `scripts/build/sync-ui.mjs` so compiled standalone binaries serve embedded WebP illustrations with `image/webp`.
