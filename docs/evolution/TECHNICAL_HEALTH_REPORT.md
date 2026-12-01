# Technical Health Report

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version audited:** v1.1.1
**Report date:** 2026-12-02
**Cadence:** Recurring, monthly
**Data sources:** `package.json`, CI runs, git history, repository docs, local build/test runs

---

## Executive Summary

| Domain | Status | Score | Key Signal |
|--------|--------|-------|------------|
| Dependency health | ✅ Good | A | Only 2 runtime deps, both current majors |
| Security advisories | ✅ Good | A | No known vulnerabilities; gitleaks green |
| Build reproducibility | ✅ Good | A | Deterministic build tests exist |
| Test health | ⚠️ Fair | B | Coverage exists; no coverage gate threshold enforced |
| Code organization | ⚠️ Fair | B- | Root-level report files unorganized (pre-fix) |
| Deprecation load | ✅ Good | A | Node engines `>=24 <27` — current LTS window |
| Technical debt backlog | ⚠️ Fair | B | Debt tracked informally, no debt register |

**Overall: B+ — Healthy core, hygiene improvements needed in organization and enforcement.**

---

## 1. Dependency Health

### Runtime dependencies (2)

| Package | Version constraint | Current major | Status |
|---------|-------------------|---------------|--------|
| `ajv` | ^8.20.0 | 8 | ✅ Current |
| `ajv-formats` | ^3.0.1 | 3 | ✅ Current |

**Interpretation:** Zero heavy runtime dependencies. Local-first, no network dependencies in core. Supply-chain surface is minimal (a deliberate architecture decision — see ADR-001).

### Dev dependencies (4)

| Package | Version | Status |
|---------|---------|--------|
| `typescript` | ~5.7.3 | ✅ Current |
| `vitest` | ^5.0.3 | ✅ Current |
| `@vitest/coverage-v8` | ^5.0.3 | ✅ Current |
| `@types/node` | ^26.6.4 | ✅ Current |

### Update posture

- Dependabot active (PR #15 merged clean).
- No lockfile drift (`bun.lock` committed).
- Runtime deps pinned to current majors with caret ranges — safe minor/patch updates.

## 2. Security Advisories

| Check | Result |
|-------|--------|
| gitleaks scan (CI) | ✅ Green |
| Known GHSA advisories against dependencies | None as of report date |
| Secrets in repo | None (validated by gitleaks + `.gitleaks.toml`) |
| Ruleset protections | Branch + tag rules enforced on `dev` and `main` |

**Standing risk:** `npm audit`-equivalent for bun lockfile is not part of CI today. Recommend adding an advisory scan step (see actions).

## 3. Build & Release Health

| Aspect | State |
|--------|-------|
| Build deterministic | ✅ Deterministic build tests in suite |
| 4 platform binaries | ✅ windows-x64, linux-x64, darwin-arm64, darwin-x64 |
| Container images | ✅ linux/amd64, linux/arm64 |
| SBOM (SPDX) + SHA256SUMS | ✅ Generated per release |
| Type-check gate | ✅ `tsc --noEmit` in `test` script |

## 4. Test Health

| Aspect | State |
|--------|------|
| Unit/integration tests | ✅ Present (`test/`, `tests/`) |
| Coverage report | ✅ Generated (`coverage/`) |
| Coverage gate | ⚠️ No minimum-threshold enforcement |
| Business logic tests | ✅ Documented in `docs/api/BUSINESS_LOGIC_TESTS.md` |
| Flaky tests | None observed in last 10 CI runs |

## 5. Code Organization

**Finding (fixed this report cycle):** Prompt 09 deliverables were being written to repo root. Now consolidated under `docs/evolution/` — root is clean.

- Source: `src/` (single package, modular monolith per ADR-001)
- Docs: `docs/` with 9 topical subdirectories
- Schemas: `schemas/` (JSON Schema, synced at build)
- UI: `ui/` (Observatory), synced into `dist/` at build

## 6. Deprecation Load

| Item | Status |
|------|--------|
| Node engine support | `>=24.0.0 <27.0.0` — inside active LTS window ✅ |
| Deprecated APIs in use | None flagged by typecheck |
| Legacy formats | None — v1.x line only, no legacy compat surface |

## 7. Technical Debt Register

| # | Debt item | Impact | Effort | Priority | Status |
|---|-----------|--------|--------|----------|--------|
| 1 | No coverage threshold gate in vitest config | Slow quality drift | S | Medium | Open |
| 2 | No dependency advisory scan in CI (bun lockfile) | Delayed CVE detection | S | Medium | Open |
| 3 | Dual test dirs (`test/` + `tests/`) | Navigation friction | S | Low | Open |
| 4 | Telemetry absent (local-first by design; opt-in crash report not yet built) | Blinded runtime error detection | M | Low (v1.2 scope) | Open by design |
| 5 | Docs lack an index README at `docs/` root | Discoverability | S | Low | Open |

## 8. Health Actions (this cycle)

| # | Action | Owner | Due | Verification |
|---|--------|-------|-----|--------------|
| 1 | Consolidate Prompt 09 reports into `docs/evolution/` | Product Eng | 2026-12-02 | This commit |
| 2 | Open issues for debt items 1–3 | Product Eng | 2026-12-05 | Issues created |
| 3 | Add advisory scan step to CI | Release Eng | 2026-12-10 | Green CI run |
| 4 | Add vitest coverage threshold (start at current level, ratchet) | Product Eng | 2026-12-10 | Green CI run |

## 9. Next Review

2027-01-02 (see `MAINTENANCE_CALENDAR.md`).

---

**Method note:** Scores are engineering judgments from verifiable signals (lockfile, CI history, repo state) — no telemetry, per local-first policy. Re-verify each signal at the next cycle rather than copying this report forward.
