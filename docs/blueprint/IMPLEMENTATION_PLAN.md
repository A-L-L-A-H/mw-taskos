# IMPLEMENTATION_PLAN — Phased Execution & Risk Mitigation

## 1. Execution Sequence (Strict Dependency Order)
1. **Sprint 1 (`P0` + `P1` Foundation):** Execute `BLUE-P0-01` (metadata alignment & sibling-repo guard) and `BLUE-P1-01` + `BLUE-P1-02` (visible lockup container + wiring domain `CrayonIcons` into `TabNav` and `NextActionBar`).
2. **Sprint 2 (`P2` Responsive & Theme Craft):** Execute `BLUE-P2-01` (friendly theme labels + `375x812` mobile viewport fixes on `FlowBoard`, `RiotStageView`, and modals).
3. **Sprint 3 (`P3` + `P4` Deep Craft & Delight):** Execute `BLUE-P3-01` (nested child panel Crayon copy + printable Stempel card) and `BLUE-P4-01` (opt-in seal chime).
4. **Sprint 4 (`P5` Automated Release Gate):** Execute `BLUE-P5-01` (`smoke-binary.mjs` HTTP + MIME + bundle-budget CI check) and release tag verification.

## 2. Change Isolation & Safety Guardrails
- Never break frozen contract identifiers: `TAB_GROUPS` (`Observe | Act | Verify | Explore`), `FlowLaneId` (`ready | claimed | verifying | sealed`), and CLI `--json` schemas.
- Every UI change MUST re-run `bun run ui:build` so `src/server/generated/embedded-ui.ts` stays synchronized with `.bin/plan-taskos.exe`.
- Always terminate running Observatory daemons before recompiling `.bin/plan-taskos.exe` on Windows to avoid executable file-lock failures.

## 3. Verification Checklist Before Merging Each Sprint
1. `bun run ui:build` (verify entry JS stays `< 500 kB`)
2. `bun run build && bun run build:bin`
3. `bun run typecheck && bun run --cwd ui typecheck`
4. `bun run test` (expect `38/38` files, `0` failures)
5. Live browser check across Dark + Light modes at `1440x900` and `375x812`.
