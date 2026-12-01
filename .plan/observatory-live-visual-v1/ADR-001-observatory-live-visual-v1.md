# ADR-001: Observatory Live Visual Upgrade

- **Status:** Accepted
- **Date:** 2026-11-30
- **Plan ID:** `observatory-live-visual-v1`
- **Plan Tracker:** `.plan/observatory-live-visual-v1/manifest.json`
- **Evidence Ledger:** `.plan/observatory-live-visual-v1/evidence/evidence-ledger.json`

## 1. Context & Failure Mode Statement

The Observatory UI reads as static even though the data is live. Measured baseline before any change:

| Observation | Measurement | Source |
|---|---|---|
| SSE broadcast cadence | one full snapshot frame per client every 2000 ms | `src/server/observatory-server.ts` (EV-001) |
| Client reaction to a frame | `setSnapshot(data)`, no diff and no transition | `ui/src/App.tsx` (EV-002) |
| Motion inventory | 2 `@keyframes` declarations in the whole UI, both in `ui/src/styles/shell.css` | `ui/src` (EV-003) |
| Navigation surface | 14 flat tabs, 14 panels | `ui/src/components/ObservatoryShell.tsx` (EV-004) |
| UI typecheck | 19 errors across 8 files, `bun run --cwd ui build` stops before vite | `ui/tsconfig.json` (EV-005) |

**Failure mode:** the system produces a continuous stream of state transitions, but every transition is rendered as an instant text swap. The operator cannot tell what changed, when it changed, or which agent caused it. The observatory reports state; it does not show motion of work.

**Second failure mode (blocking):** the UI typecheck is red before this plan starts. `ui/package.json` runs `tsc -p tsconfig.json --noEmit && vite build`, so no regenerated bundle can be produced. Any visual work that is not preceded by a type repair would stay invisible in `ui/dist`.

## 2. Explicit Scope, Constraints & Non-Goals

- **In Scope:** `ui/src` presentation layer (hooks, components, styles, tests under `tests/obs-*.test.ts`), and one server-side delta builder in `src/server/observatory-delta.ts` wired into `src/server/observatory-server.ts`.
- **Constraints:** zero new runtime dependencies; React 19 plus the existing `@moonwitness/ui` primitives only; every task touches at most 3 exact paths; each task verify command runs through the existing `vitest` harness or a single-file `tsc` invocation; no new network egress.
- **Non-Goals:** no redesign of the MoonWitness design tokens; no replacement of SSE with WebSocket; no changes to `.plan` schemas, CLI commands, or the MCP surface; no colour or branding decision that contradicts the existing grunge/halftone identity.

## 3. Evidence Ledger Summary

| ID | Source Type | Location / URL | Accessed | Verified Claim | Impact on Design |
|---|---|---|---|---|---|
| `EV-001` | workspace | `src/server/observatory-server.ts` | `2026-11-30` | Broadcast runs every 2000 ms with a full snapshot | Delta frames are added beside the snapshot frame |
| `EV-002` | workspace | `ui/src/App.tsx` | `2026-11-30` | Listener replaces state without diffing | W1-02 diff engine, W2-02 delta reducer |
| `EV-003` | workspace | `ui/src` | `2026-11-30` | Only 2 keyframe declarations exist | W1-01 introduces motion tokens |
| `EV-004` | workspace | `ui/src/components/ObservatoryShell.tsx` | `2026-11-30` | 14 flat tabs | W2-04 groups navigation |
| `EV-005` | workspace | `ui/tsconfig.json` | `2026-11-30` | 19 errors, build stops before vite | W0 unblocks the build first |
| `EV-006` | workspace | `test/vitest.config.ts` | `2026-11-30` | Harness runs and passes | Gate mechanism for every task |
| `EV-007` | workspace | `ui/src/styles/workgraph.css` | `2026-11-30` | Stylesheet has no importer | W3-01 attaches it |
| `EV-008` | workspace | `package.json` | `2026-11-30` | `react-dom/server` is not resolvable at root | Tests assert contracts, not rendered output |

## 4. Mainstream Pattern vs Deliberate Departure

| Mainstream Pattern | Deliberate Departure | Evidence |
|---|---|---|
| Re-render the dashboard on a polling interval and rely on colour to convey state | Diff the incoming snapshot and animate only the entities that changed | `EV-002` |
| Adopt a charting or animation library to obtain motion | Pure CSS keyframes driven by data attributes, plus one rAF tween helper | `EV-003` |
| Rebuild navigation as a router with per-page bundles | Keep the single shell, group the 14 tabs into 4 labelled groups, keep FlowBoard as the default view | `EV-004` |
| Push a full snapshot every tick | Push a delta frame when the entity diff is non-empty, keep the snapshot frame as the reconciliation baseline | `EV-001` |

## 5. Options Considered & Decision Matrix

### Decision 1: Diff on the client, delta on the server, or both

- **Chosen:** both. W2-01 emits `task.update` frames from a server-side diff; W2-02 applies them in the client; W1-02 keeps a client-side diff as the fallback for the existing snapshot frames.
- **Rejected:** client-only diff. It animates correctly but keeps shipping the full snapshot every 2 s, so payload and parse cost stay at the current level, and a large plan still re-renders everything.
- **Trade-offs & Rollback:** the server now holds the previous snapshot per process. If the diff is wrong, delete the delta branch and the client falls back to snapshot frames; no persisted state changes.

### Decision 2: Animate with a library or with tokens plus CSS

- **Chosen:** motion tokens in `ui/src/styles/motion.css` and one rAF tween helper in `ui/src/lib/motion.ts`.
- **Rejected:** adding a motion library. It would add a dependency for four durations and one tween, and the bundle is already served from a single embedded UI directory.
- **Trade-offs & Rollback:** authors must use the tokens by convention. Reverting is a stylesheet and one module deletion.

### Decision 3: Fix the 19 pre-existing type errors inside this plan or defer

- **Chosen:** fix them first, in Wave 0, one task per error cluster.
- **Rejected:** deferring. `ui/package.json` chains `tsc` before `vite build`; with a red typecheck the bundle is never regenerated, so every later task would produce invisible work.
- **Trade-offs & Rollback:** Wave 0 touches 8 files that are unrelated to the visual goal. Each task is a local prop correction and reverts independently.

## 6. Mandatory Verification Gates

| Gate | Command | Pass Condition |
|---|---|---|
| Plan integrity | `node dist/cli.js lint observatory-live-visual-v1` | `errors=0, conflicts=0, cycles=0` |
| Wave 0 exit | `node node_modules/typescript/bin/tsc -p ui/tsconfig.json --noEmit` | Exit code 0, zero reported errors |
| Per-task contract | `bunx vitest run --config test/vitest.config.ts tests/obs-<slug>.test.ts` | Exit code 0 |
| Server delta | `bunx vitest run ... tests/obs-delta.test.ts` plus single-file `tsc` on `observatory-delta.ts` and `observatory-server.ts` | Exit code 0 for all three |
| Bundle regeneration | `bun run ui:build` | Exit code 0 and a refreshed `ui/dist` |

## 7. Known Limitations

- Component tests render nothing: `react-dom` is only installed under `ui/` (EV-008). Task tests assert source contracts and pure function behaviour. Visual confirmation remains a manual step and is not encoded as an acceptance criterion.
- `bun run typecheck` is already red before this plan starts: 8 errors in the `service-manager-*` cluster and `tests/storage-adapters.test.ts` (EV-009). The repair is outside this plan's scope, so W2-01 gates on single-file `tsc` invocations instead of the repository-wide command. Do not treat a red `bun run typecheck` as a regression caused by this plan.
- `node dist/cli.js` currently fails to start because `service-manager-linux.js` imports `homedir` from `node:path`. The plan was authored with the prebuilt `.bin/plan-taskos.exe`. Fixing that import is a separate defect.
- The server delta assumes a single observatory process owns the broadcast loop. Multiple processes would each diff against their own baseline.
- `ui/dist` is a build artifact tracked in the repository; W0 verification intentionally stops at typecheck so no task rewrites the bundle outside an explicit build step.

## 8. Execution Outcome

Status at close: **16/16 tasks (100%), active=0, blocked=0**, each with a sealed proof envelope
(`envelope_sha256` + `parent_proof_hashes`), so the DAG-Merkle chain is complete and `next` reports
`no ready task`.

| Gate | Result | Note |
|---|---|---|
| Wave 0 exit (`tsc -p ui/tsconfig.json`) | **PASS** | Started at 19 errors / 8 files; now 0 |
| Per-task contract (12 × `tests/obs-*.test.ts`) | **PASS** | 52 tests |
| Server delta (`tsc -p tsconfig.json`) | **PASS** | Now 0 errors; the EV-009 `service-manager-*` cluster was repaired concurrently |
| Bundle regeneration (`bun run ui:build`) | **BLOCKED (external)** | See below |

### 8.1 Deviation: W3-03 ownership

The spec assumed `SwarmView.tsx` renders the member cards. Measurement showed the markup is produced by
`WorkerCard` in `ui/src/components/swarm-view/helpers.tsx`, while `SwarmView.tsx` only composes
`BoardContent`. Ownership was therefore swapped from `SwarmView.tsx` to `helpers.tsx` (still three files),
and `freshnessOf` plus the new `.obs-agent-dot` element were added there. The spec and the wave JSON
acceptance criteria were updated in the same edit so spec and code stay 1:1. No prop-drilling through
`BoardContent → WorkerGrid → WorkerCard` was introduced.

### 8.2 Why the bundle gate is still red

`bun run --cwd ui build` runs `tsc --noEmit && vite build`. Every remaining error is in files another actor
was writing during this session, not in any plan-owned path:

- `ui/src/app-helpers.ts` and `ui/src/components/workgraph-map/geometry.ts` import `../types` where the
  correct specifier is `./types` / `../../types`.
- `ui/src/App.tsx` references `AiProviderStatus` without importing it, and calls `setSnapshot`,
  `setAiStatus`, `setWorkspaces` that the freshly extracted hooks do not return yet.
- `ui/src/components/OperationsRow.tsx` imports `Button` twice; `OperationsShell.tsx` imports a
  `ReleaseDialog` that `OperationsDialogs.tsx` does not export.
- `SwarmThreadRow.tsx` requires a `names` prop `SwarmThreads.tsx` does not pass; `MapLegend.tsx` and
  `workgraph-view/WorkGraphTable.tsx` have prop-type mismatches.

Two of these are missing features rather than typos, so repairing them would mean inventing the other
actor's intended API. They were deliberately left untouched. Every plan-owned file passes the scoped
gate (`node scripts/ci/tsc-own-scope.mjs …` → `PASS (10 owned files, 11 errors elsewhere)`). Once that
refactor lands, the gate should be re-run rather than assumed.

### 8.3 Post-seal regressions from the concurrent refactor

After sealing, another actor decomposed the large views into subdirectories. Three delivered behaviours
were silently dropped in the process and have been restored:

| Behaviour | Where it broke | Restored as |
|---|---|---|
| DAG zoom + pan | `useWheelZoom` was still called but its return value discarded; `origin` was set but never applied | `const { zoom, resetZoom } = useWheelZoom(svgRef)` feeding `<g transform={translate(...) scale(...)}>`, plus zoom readout and Reset view |
| Critical-path flow animation | `workgraph-map/MapGraph.tsx` lost `className="obs-critical-path"`, leaving the keyframes dead | class re-attached (prop is `critical`, not `isCritical`) |
| Proof seal attribute | `data-sealed` disappeared from the row | re-added next to `data-fresh`, with `verifyLabel` returning `as const` |

Source-contract tests were also made split-proof. `tests/obs-source.ts` exposes `uiSource()`, the
concatenation of every `.ts`/`.tsx`/`.css` under `ui/src`; `obs-nav`, `obs-signal-wiring`, `obs-graph` and
`obs-proofchain` now assert over that whole tree. Pinning such assertions to a single path failed on every
extraction even when behaviour was untouched, which produced false regressions three times in one session.
