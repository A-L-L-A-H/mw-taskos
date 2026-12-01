# 17 — Deployment & Production Checklist

## 1. Build & Packaging Verification
- [x] `bun run ui:build` — compiles `ui/src` with Vite + embeds assets via `scripts/build/sync-ui.mjs` (`image/webp` MIME included).
- [x] `bun run build` — compiles backend/CLI TypeScript (`dist/*.js`, `dist/*.d.ts`).
- [x] `bun run build:bin` — compiles standalone `.bin/plan-taskos.exe` via `bun build --compile --minify`.
- [x] `node scripts/build/checksums.mjs` — writes `.bin/SHA256SUMS.txt`.
- [x] `npm pack --dry-run` — verifies tarball (`@moonwitness/plan-taskos@1.0.0`, excluding local `.bin` & `.plan` workspace noise).

## 2. GitHub Actions Release Pipeline ([release.yml](file:///z:/repo/mw-taskos/.github/workflows/release.yml))
- `release-please` reads `.release-please-manifest.json` (`1.0.0`) and `release-please-config.json`.
- On release creation:
  - Builds & pushes multi-arch container image to `ghcr.io` + attaches SPDX SBOM.
  - Compiles cross-platform binaries (`plan-taskos-win-x64.exe`, `plan-taskos-linux-x64`, `plan-taskos-darwin-arm64`, `plan-taskos-darwin-x64`) + `SHA256SUMS.txt` and uploads to the GitHub Release.

## 3. Runtime & Daemon Operations
- Default port `4550` (`127.0.0.1`); local inspection port verified at `4562`.
- OS autostart supported on Windows (Scheduled Task / Startup folder) and Linux (`systemd` user unit) via `plan-taskos service install` and `plan-taskos setup`.
- Health probe: `GET http://127.0.0.1:<port>/healthz` returns HTTP `200`.
