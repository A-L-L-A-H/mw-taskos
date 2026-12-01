# TRANSFORMATION_ROADMAP — Prioritized Execution Plan (P0–P5)

Follow-up engineering & craft execution phases anchored to [AUDIT_REPORT.md](./AUDIT_REPORT.md) and [VISUAL_DNA.md](./VISUAL_DNA.md).

---

## P0 — Critical Foundation

### Issue BLUE-P0-01 — Align `ui/package.json` Version & CI Sibling Package Resilience
- **Title:** Synchronize UI package metadata (`1.0.0`) & document/guard sibling `@moonwitness/*` builds
- **Description:** Align `ui/package.json` version with root `package.json` (`1.0.0`) and add a pre-build diagnostic message if `../../mw-design/packages` is missing on non-local checkouts.
- **Current Problem:** `ui/package.json` reports `"version": "0.1.0"` while root is `"1.0.0"`, and depends on `file:../../mw-design/packages/{assets,ui}` which does not exist in isolated clones.
- **Proposed Solution:** Bump `ui/package.json` to `"1.0.0"` and add a lightweight guard check in `scripts/build/sync-ui.mjs` / `ui` scripts explaining local sibling setup vs committed `embedded-ui.ts`.
- **Implementation Scope:** `ui/package.json`, `scripts/build/sync-ui.mjs`.
- **Dependencies:** None.
- **Acceptance Criteria:** `ui/package.json` declares `"version": "1.0.0"`; missing sibling repo prints clear guidance instead of cryptic module resolution crash.
- **Verification Method:** `bun run ui:build` + JSON schema grep check.
- **Priority:** `P0` · **Estimated Complexity:** `S (1–2h)`
- **Definition of Done:** Merged on `dev`, `ui:build` and `npm pack --dry-run` green.

---

## P1 — Brand & Design System

### Issue BLUE-P1-01 — Render Theme-Reactive `crayon-lockup-*.webp` in Visible Header Slot
- **Title:** Fix non-rendering `PageHeader breadcrumbs` lockup slot in `ObservatoryShell.tsx`
- **Description:** Move the `crayon-lockup-dark.webp` / `crayon-lockup-light.webp` `<img>` out of the ignored `@moonwitness/ui` `PageHeader breadcrumbs` prop into a visible brand badge wrapper inside the header.
- **Current Problem:** Browser QA confirmed `crayon-lockup-light.webp` did not appear in rendered DOM on `?tab=radar`.
- **Proposed Solution:** Render the lockup inside a flex brand row above or beside `PageHeader` actions where CSS guarantees display across all themes.
- **Implementation Scope:** `ui/src/components/ObservatoryShell.tsx`, `ui/src/styles/riot-theme.css`.
- **Dependencies:** None.
- **Acceptance Criteria:** Live browser inspection confirms `crayon-lockup-dark.webp` in Dark mode and `crayon-lockup-light.webp` in Light mode both render with `naturalWidth > 0`.
- **Verification Method:** Live Playwright/browser inspection + Vitest `obs-ui.test.ts`.
- **Priority:** `P1` · **Estimated Complexity:** `S (2h)`
- **Definition of Done:** Verified visually in Dark & Light modes with 0 layout overlap.

### Issue BLUE-P1-02 — Wire Domain `CrayonIcons.tsx` Into `TabNav` & `ActionFeedback`
- **Title:** Integrate bespoke geometric SVG icons across navigation groups and primary action buttons
- **Description:** Embed `SketchbookIcon`, `ChalkboardIcon`, `RadarCrayonIcon`, `StarStampIcon`, `BoundaryRuleIcon`, and `CrayonNibIcon` inside `TabNav` group markers and `NextActionBar` buttons.
- **Current Problem:** Only `CrayonMark` is wired into the top utility bar; the 6 domain vector icons in `CrayonIcons.tsx` are not yet rendered inside tabs or buttons.
- **Proposed Solution:** Map group IDs (`Observe`, `Act`, `Verify`, `Explore`) and Next Action kinds (`recover`, `inspect`, `claim`, `verify`) to matching `CrayonIcons` components (`aria-hidden="true"`).
- **Implementation Scope:** `ui/src/components/observatory-shell/TabNav.tsx`, `ui/src/components/ActionFeedback.tsx`.
- **Dependencies:** `BLUE-P1-01`.
- **Acceptance Criteria:** Every nav group & action button renders an aligned `16px` custom SVG icon without shifting line heights or breaking `obs-ui.test.ts`.
- **Verification Method:** `bun run --cwd ui typecheck`, `obs-ui.test.ts`, live browser snapshot.
- **Priority:** `P1` · **Estimated Complexity:** `M (3–4h)`
- **Definition of Done:** Icon contrast & alignment confirmed in all 3 theme modes.

---

## P2 — Core Experience

### Issue BLUE-P2-01 — Theme Switch Crayon Labels & Responsive Mobile Viewport Audit
- **Title:** Localize theme labels ("Papan Tulis Hitam" / "Buku Gambar Hangat") & audit `375px` mobile layout
- **Description:** Wrap or customize the appearance switcher label mapping and verify every core surface (`?tab=flow`, `?tab=riot`, `CommandPalette`, `TaskDrawer`) at `375x812` mobile viewport.
- **Current Problem:** Theme popover shows plain `"Light"` / `"Dark"`, and responsive CSS has only been visually QA'd at `1440x900` desktop.
- **Proposed Solution:** Map friendly tooltips/subtitles for Light/Dark modes and inspect mobile stacking, canvas resize behavior on `RiotStageView`, and drawer overflow at `375px`.
- **Implementation Scope:** `ui/src/components/observatory-shell/HeaderControls.tsx`, `ui/src/styles/riot-stage.css`, `ui/src/styles/flow-board.css`, `ui/src/styles/shell.css`.
- **Dependencies:** `BLUE-P1-01`.
- **Acceptance Criteria:** Zero horizontal scrollbar (`document.documentElement.scrollWidth <= 375`) at `375x812` across `flow`, `riot`, `command`, and `radar`.
- **Verification Method:** Browser subagent mobile emulation pass + screenshot proof.
- **Priority:** `P2` · **Estimated Complexity:** `M (4–6h)`
- **Definition of Done:** Mobile & desktop screenshots pass visual QA with 0 console errors.

---

## P3 — Feature Transformation

### Issue BLUE-P3-01 — Unify Deep Sub-Panel Table Headers & Risograph Proof Certificate View
- **Title:** Polish nested `ui/src/components/panels/*` headers and add printable Proof Certificate card
- **Description:** Update remaining neutral English sub-headers inside nested table helpers (`OperationsStats.tsx`, `ProofChainDetail.tsx`, `ReconciliationTable.tsx`, `SwarmThreads.tsx`) and add an optional printable `Stempel Bintang 100` summary strip on sealed proof envelopes.
- **Current Problem:** Top view panels speak fluent Crayon while nested table sub-components still use legacy neutral headers.
- **Proposed Solution:** Normalize column headings cleanly while preserving raw monospace cryptographic keys and copyable JSON fields.
- **Implementation Scope:** `ui/src/components/panels/*.tsx`.
- **Dependencies:** `BLUE-P1-02`.
- **Acceptance Criteria:** Unified terminology across parent panels and child tables; all existing panel Vitest specs pass untouched.
- **Verification Method:** `bun run test` + live inspection of `proof-chain`, `operations`, and `reconciliation`.
- **Priority:** `P3` · **Estimated Complexity:** `M (4h)`
- **Definition of Done:** Zero linguistic whiplash between parent cards and child tables.

---

## P4 — Refinement & Polish

### Issue BLUE-P4-01 — Tactile Sound & Visual Micro-Cue Polish Beyond Riot Stage
- **Title:** Add opt-in SFX chime when a task transitions to `sealed` (*Stempel Bintang 100*)
- **Description:** Reuse `riot-audio.ts` audio synthesizer (opt-in via existing SFX preference) when SSE delta transitions any task to `done` on `FlowBoard`.
- **Current Problem:** Audio cues only fire inside `RiotStageView`; users watching `Meja Kerja` miss auditory confirmation.
- **Proposed Solution:** Trigger a subtle 120ms Web Audio chime when `changedProofIds.size > 0` and SFX is unmuted, strictly respecting mute/reduced-motion preferences.
- **Implementation Scope:** `ui/src/components/riot/riot-audio.ts`, `ui/src/components/ObservatoryShell.tsx`.
- **Dependencies:** `BLUE-P2-01`.
- **Acceptance Criteria:** Plays only after user gesture & when SFX toggle is ON; zero Web Audio errors in headless environments.
- **Verification Method:** `ui:build`, `bun run test`, manual Chrome audio gesture verification.
- **Priority:** `P4` · **Estimated Complexity:** `S (2–3h)`
- **Definition of Done:** Works cleanly on user click without autoplay warnings.

---

## P5 — Production Readiness

### Issue BLUE-P5-01 — Automated Cross-Viewport Browser Smoke Suite in CI
- **Title:** Add headless smoke script verifying HTTP `200`, zero console errors, & bundle budget `<=500 kB`
- **Description:** Codify a deterministic verification script checking Vite entry chunk `< 500 kB`, serving `.bin/plan-taskos.exe`, probing `/healthz` + `/api/snapshot` + `/assets/*.webp` (`image/webp` MIME), so regressions are caught automatically before tagging releases.
- **Current Problem:** Visual/asset MIME checks and `<=500 kB` bundle limits currently depend on manual audit discipline.
- **Proposed Solution:** Add `scripts/verify/smoke-binary.mjs` and wire it as an optional release check in `.github/workflows/release.yml`.
- **Implementation Scope:** `scripts/verify/smoke-binary.mjs`, `package.json`, `.github/workflows/release.yml`.
- **Dependencies:** `BLUE-P0-01`, `BLUE-P2-01`, `BLUE-P3-01`.
- **Acceptance Criteria:** Script boots built server on random ephemeral port, verifies `/healthz` (`200`), checks WebP `Content-Type: image/webp`, shuts down cleanly with exit code `0`.
- **Verification Method:** Run `node scripts/verify/smoke-binary.mjs` + full `bun run test`.
- **Priority:** `P5` · **Estimated Complexity:** `M (3–4h)`
- **Definition of Done:** Full release pipeline passes end-to-end with zero manual overrides.
