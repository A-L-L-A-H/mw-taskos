# IMPLEMENTATION_CHANGELOG — Prompt 07 Integrated Additions

## Backend & API
- Extracted reusable `scaffoldPlanBundle(repoRoot, planId, title)` in [src/cli-commands-exec.ts](file:///z:/repo/mw-taskos/src/cli-commands-exec.ts).
- Implemented `handlePlanInit` (`POST /api/plans/init`) in [src/server/observatory-routes-detail.ts](file:///z:/repo/mw-taskos/src/server/observatory-routes-detail.ts) with ID validation, `409 PLAN_ALREADY_EXISTS` collision guard, canonical scaffolding, Brain reindexing, SSE broadcast, and `201 Created` response.
- Registered `/api/plans/init` in [observatory-server.ts](file:///z:/repo/mw-taskos/src/server/observatory-server.ts), `CAPABILITY_ENDPOINTS` in [observatory-routes-core.ts](file:///z:/repo/mw-taskos/src/server/observatory-routes-core.ts), [API_REFERENCE.md](file:///z:/repo/mw-taskos/docs/api/API_REFERENCE.md), and [openapi.yaml](file:///z:/repo/mw-taskos/docs/api/openapi.yaml).

## Frontend Real Integrations
- Created [PolicyWatchdogPanel.tsx](file:///z:/repo/mw-taskos/ui/src/components/panels/PolicyWatchdogPanel.tsx) and mounted it in [GovernanceView.tsx](file:///z:/repo/mw-taskos/ui/src/components/views/GovernanceView.tsx), wiring live `GET /api/policy`, `GET /api/automation/status`, and manual trigger `POST /api/automation/run`.
- Created [QuickPlanInitForm.tsx](file:///z:/repo/mw-taskos/ui/src/components/QuickPlanInitForm.tsx) inside [ObservatoryShell.tsx](file:///z:/repo/mw-taskos/ui/src/components/ObservatoryShell.tsx) Empty Plan State, allowing 1-click GUI creation via `POST /api/plans/init`.
- Updated child labels in [OperationsStats.tsx](file:///z:/repo/mw-taskos/ui/src/components/panels/OperationsStats.tsx) (`Aktif`, `Ngantuk`, `Absen`, `Crayon`).

## Automated Tests
- Extended [tests/backend-contracts.test.ts](file:///z:/repo/mw-taskos/tests/backend-contracts.test.ts) (`7/7` tests) with E2E `POST /api/plans/init` (`201`, `/api/snapshot` visibility, `409`, `400`).
- Verified full repo suite: **39/39 files, 552/552 tests passing** (`98.53s`), UI JS bundle `441.37 kB` (`506ms`).
