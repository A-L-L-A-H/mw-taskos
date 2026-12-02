# DevOps & CI/CD Readiness — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

Assessment of repository build reproducibility, CI gates, promotion automation, artifact checksums, and release pipelines.

---

## 1. CI/CD Workflows Inventory

| Workflow File | Trigger | Purpose & Key Gates | Security Controls Observed |
| :--- | :--- | :--- | :--- |
| `.github/workflows/ci.yml` | `push` / `pull_request` on `[dev, main]`, `workflow_dispatch` | 1. `commitlint` (Conventional Commits)<br>2. `verify` matrix (`ubuntu-24.04`, `windows-latest`, Bun `1.4.5`, `--frozen-lockfile`, `typecheck`, `lint`, `format:check`, `build`, `test`, observability grep)<br>3. `security` (`gitleaks v8.30.1` full Git history + `bun audit --audit-level high`) | SHA-pinned action refs (`actions/checkout`, `setup-bun`), least-privilege `permissions`, checksum-verified `gitleaks` tarball |
| `.github/workflows/promote.yml` | `push` on `[dev, main]`, `workflow_dispatch` | Automated promotion PR `dev -> main`, waits on exact SHA required checks (`verify (ubuntu-24.04)`, `verify (windows-latest)`, `commitlint`, `security`), auto-merges cleanly when green, syncs `main -> dev` | SHA-pinned actions, `gitleaks v8.30.1` checksum-verified gate, blocks if `dev` behind `main` |
| `.github/workflows/release.yml` | `push` on `main`, `workflow_dispatch` | `release-please-action@v4`, multi-arch GHCR container build (`linux/amd64,linux/arm64`) + SPDX SBOM (`anchore/sbom-action`), cross-platform `.bin/` binaries (`win-x64`, `linux-x64`, `darwin-arm64`, `darwin-x64`) + `SHA256SUMS.txt` uploaded to GitHub Release | `id-token: write`, `packages: write`, checksums manifest (`scripts/build/checksums.mjs`) |

### Autonomous Release Train (verified 2026-12-02)

A single `git push origin dev` now flows end-to-end with **no manual approval and no manual `workflow_dispatch`**:

```
push dev
  → ci.yml (required checks on exact SHA)
  → promote.yml creates/updates dev→main PR, waits on exact-SHA checks, auto-merges
  → release.yml (dispatched post-merge) runs release-please, auto-merges release PR
  → release.yml re-dispatches itself after release PR is MERGED
  → tag v1.1.x + multi-arch container + SBOM + 4 binaries + SHA256SUMS.txt
```

Key mechanisms:

| Concern | Mechanism | File |
| :--- | :--- | :--- |
| `GITHUB_TOKEN` merges do not trigger downstream workflows | Explicit `gh workflow run release.yml --ref main` after both promotion PR and release-please PR merge; the waiting loop polls `state == MERGED` first | `.github/workflows/promote.yml`, `.github/workflows/release.yml` |
| Bot-authored PRs land CI in `action_required` | `release.yml` finds pending check runs on the release-please PR and calls `gh api -X POST repos/.../actions/runs/<id>/approve` using the workflow token; no credential is stored in chat or docs | `.github/workflows/release.yml` |
| Stale promotion events | Exact-SHA guard + `dev` behind `main` guard; maintainer must merge `main` into `dev` when the sync job cannot fast-forward | `.github/workflows/promote.yml` |
| Regression coverage | `tests/release-automation.test.ts` asserts post-merge polling, self-dispatch, and approval logic remain present | `tests/release-automation.test.ts` |

> [!IMPORTANT]
> Tag ruleset **Protect version tags** must keep `do_not_enforce_on_create: true` (see `INCIDENT_POSTMORTEMS/2026-12-01-release-ruleset.md`). This is already active and was verified during v1.1.2.

---

## 2. Build Determinism & Embedded UI Sync (`sync-ui.mjs`)

- Root `package.json` pins `"packageManager": "bun@1.4.5"` and `"engines": { "node": ">=24.0.0 <27.0.0" }` with locked dependency graphs (`bun.lock`, `ui/bun.lock`).
- `scripts/build/sync-ui.mjs` intentionally preserves committed `src/server/generated/embedded-ui.ts` when CI checks out without `ui/dist` (because `ui/package.json` references sibling local design packages `file:../../mw-design/packages/assets` and `file:../../mw-design/packages/ui`).
  - **Operational Rule:** Whenever `ui/` or `mw-design` changes, maintainers **MUST** run `bun run ui:build` locally before committing so `src/server/generated/embedded-ui.ts` stays in sync for CI and cross-platform binary builds.

---

## 3. Verification Before Tagging

- Root scripts:
  - `bun run ui:build` (builds `ui/dist` & regenerates `src/server/generated/embedded-ui.ts`)
  - `bun run build` (syncs schemas & UI + compiles `dist/`)
  - `bun run build:bin` + `node scripts/build/checksums.mjs` (native single-file executable + `SHA256SUMS.txt`)
  - `bun run test` (`tsc --noEmit` + 40 Vitest files / 555 tests)
  - `bun run verify:smoke` (non-destructive smoke & latency benchmark against `dist/`)

---

## 4. Non-Blocking DevOps Improvement Item

- `.github/workflows/release.yml` currently references major version tags (`@v4`, `@v5`, `@v3`, `@v6`, `@v0`, `@v2`) instead of 40-char commit SHAs used in `ci.yml`/`promote.yml` (tracked as `SEC-REL-01` in `KNOWN_ISSUES.md`).
