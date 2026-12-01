# Production Launch Checklist — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

Go / No-Go verification matrix for release readiness on branch `dev`.

| Gate Category | Requirement | Evidence / Command | Status |
| :--- | :--- | :--- | :---: |
| **Type Safety & Build** | Zero TS errors (root + UI) & build guard pass | `bun run typecheck`, `bun run --cwd ui typecheck`, `bun run format:check` | **PASS** |
| **Test Suite** | Zero skipped or failing suites | `bun run test` — **40/40 files, 555/555 tests** (`94.64s`) | **PASS** |
| **Smoke & Latency SLA** | JS bundle `< 500 kB`, HTTP p95 `< 200 ms`, `0` errors | `bun run verify:smoke` — `431.03 kB` bundle, `/api/snapshot` p95 `18.197 ms`, `/healthz` p95 `0.760 ms` | **PASS** |
| **Security Hardening** | Loopback `Host`, same-origin `POST`, chunked `415`, path checks, OWASP headers on HTML/static/JSON, 0 CVEs | `tests/backend-contracts.test.ts`, `bun audit --json` (root & `ui/`), live `:4562` probe | **PASS** |
| **Secrets Hygiene** | No leaked credentials in working tree or CI | `.gitleaks.toml` + `gitleaks v8.30.1` CI gate (`ci.yml` & `promote.yml`) | **PASS** |
| **Disaster Recovery** | `.bak` restore & total `.plan/.brain` rebuild verified | `tests/backup-recovery.test.ts` (`2/2`, `PRAGMA integrity_check === "ok"`) | **PASS** |
| **Visual / Cross-Device QA** | Desktop `1440px`, Tablet `768px`, Mobile `375px` E2E checked | Browser E2E verification (`89fea8e`) + live daemon serving `:4562` | **PASS** |
| **Binary Packaging & SHA256** | Compiled standalone executable + checksum manifest | `.bin/plan-taskos.exe` (`118,865,408` B) + `.bin/SHA256SUMS.txt` | **PASS** |
| **Documentation** | Prompts 01–08 engineering, architecture, API, integration & 14 release docs complete | `docs/` subdirectories (`transformation`, `blueprint`, `identity`, `product`, `architecture`, `api`, `integration`, `release`) | **PASS** |
| **CI Matrix & Promotion PR** | Push `dev`, wait for GitHub Actions (`ubuntu-24.04`, `windows-latest`, `commitlint`, `security`) | Pending maintainer `dev -> main` approval | **AWAITING APPROVAL** |
| **Tag & Production Publish** | Merge `dev -> main`, cut `v1.0.0` via `release.yml`, publish release assets | Held for maintainer sign-off | **AWAITING APPROVAL** |
