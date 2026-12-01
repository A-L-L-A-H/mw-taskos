# 13 — Prioritized Implementation Issues

| ID | Priority | Issue & Acceptance Criteria | Owner Files | Verification Evidence | Status |
|---|---|---|---|---|---|
| **TX-01** | P0 | Generate & verify 14 bespoke Crayon Pack assets in `@moonwitness/assets` under QA byte budgets | `Z:/repo/mw-design/packages/assets/*` | `sync-crayon-pack.mjs` + 19 asset tests (`mw-design` commit `cfda451`) | Done |
| **TX-02** | P0 | Serve `.webp` & `.jpg` assets with correct `Content-Type` from compiled standalone binary | `scripts/build/sync-ui.mjs` | HTTP `200` confirmed for all WebPs in browser QA on `plan-taskos.exe` | Done |
| **TX-03** | P0 | Fix `CrayonTour` yellow headline contrast in Light Sketchbook mode | `ui/src/components/CrayonTour.tsx` | Applied `--riot-yellow` fill + `--riot-yellow-ink` text | Done |
| **TX-04** | P1 | Create bespoke vector emblem `CrayonMark` + domain SVG icons + `index.html` favicon & title | `ui/src/components/CrayonIcons.tsx`, `ui/index.html`, `ObservatoryShell.tsx` | Built in `ui:build` + `obs-ui.test.ts` | Done |
| **TX-05** | P1 | Unify voice across remaining 15 secondary views, `HealthAndMetrics`, & shell utility bar | `ui/src/components/views/*.tsx`, `HealthAndMetrics.tsx`, `OperationsShell.tsx`, `MemoryEpisodesPanel.tsx` | Verified via `ui typecheck` & Vitest | Done |
| **TX-06** | P1 | Eliminate `>500 kB` main bundle warning via `React.lazy` splitting in `TabPanels.tsx` | `ui/src/components/observatory-shell/TabPanels.tsx` | Entry chunk dropped `601.57 kB -> 437.07 kB` (`588ms` Vite build) | Done |
| **TX-07** | P1 | Windows `.exe` double-click Quick-Launcher, `setup` auto-open & Crayon CLI text formatting | `src/cli.ts`, `src/cli-setup.ts`, `src/cli-commands-doctor.ts`, `src/cli-preflight.ts`, `src/runner/autopilot.ts` | Verified in `bun run test` (incl. `setup-service`, `observatory-server`, `preflight-autopilot`) | Done |
| **TX-08** | P2 | Publish `v1.0.0` metadata, `SHA256SUMS.txt` generator, cross-platform GH Release job & README visual gallery | `package.json`, `checksums.mjs`, `.github/workflows/release.yml`, `README.md`, `CHANGELOG.md` | `npm pack --dry-run` (`632` files) + git push | Done |
