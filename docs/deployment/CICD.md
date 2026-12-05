# CI/CD & Automated Release Pipeline Guide — TaskOS

TaskOS employs a modern, multi-tier automated CI/CD pipeline built on GitHub Actions, enforcing strict quality gates from local commits to production releases.

---

## 1. Pipeline Overview

```
[Local / PR]
    │
    ▼
[CI Quality Gates (.github/workflows/ci.yml)]
    ├── commitlint (Conventional Commits enforcement)
    ├── verify (ubuntu-24.04: typecheck, lint, format, build, test, pinned actions)
    ├── verify (windows-latest: cross-platform validation)
    ├── security (gitleaks full-history scan + bun audit high)
    └── docker-validate (compose config check, build test, container healthz probe)
         │
         ▼ (All Gates Pass)
[Promotion (.github/workflows/promote.yml)]
    └── Auto-promotes dev -> main via automated Pull Request & auto-merge
         │
         ▼ (Merge to main)
[Release Engineering (.github/workflows/release.yml)]
    ├── ensure-ci (verifies all 4 required gates on HEAD)
    ├── release-please (automated SemVer, CHANGELOG generation, GitHub release)
    ├── binaries (builds & publishes cross-platform executables + SHA256SUMS)
    └── docker-publish (builds & pushes multi-arch OCI images to ghcr.io)
```

---

## 2. Git Branching Strategy

The repository follows a clean, two-branch workflow:

- **`dev`**: Integration branch for active development. All feature work, bugfixes, and PRs merge here.
- **`main`**: Production-ready release branch. Updated exclusively through automated promotion from `dev` after all CI gates pass.

Direct pushes to `main` are restricted. Bypassing protection or force-pushing is strictly prohibited.

---

## 3. Automated Quality Gates

Every push and PR targeting `dev` or `main` triggers `.github/workflows/ci.yml`:

### A. Code Quality
- **Type Checking:** `bun run typecheck` (`tsc --noEmit -p tsconfig.check.json`).
- **Linting:** `bun run lint` (`eslint . --config eslint.config.mjs`).
- **Formatting:** `bun run format:check` (`scripts/build/build-guard.mjs`).
- **Pinned Actions:** `scripts/ci/check-pinned-actions.mjs` verifies that every GitHub Action reference is pinned to an immutable 40-character commit SHA.

### B. Testing & Building
- **Build Verification:** `bun run build` verifies schema and embedded asset generation.
- **Unit & Integration Tests:** `bun run test` runs the Vitest suites configured in `test/vitest.config.ts` on both Ubuntu 24.04 and Windows.

### C. Security Hardening
- **Secret Scanning:** Pin-verified `gitleaks` scans full git history against `.gitleaks.toml`.
- **Dependency Audit:** `bun audit --audit-level high` verifies lockfile vulnerabilities.

### D. Docker Validation
- **Compose Linting:** Validates both `docker-compose.yml` and `docker-compose.dev.yml` configs.
- **Container Smoke Test:** Builds the production container image, boots it on port 4550, and polls `/healthz` until healthy.

---

## ⚠️ Security Notice — Unauthenticated Observatory

The Observatory HTTP server has **no built-in authentication**.

- Default bind is `127.0.0.1` (loopback only).
- Never set `HOST=0.0.0.0` or pass `--insecure-host` / `--allow-external` on an untrusted network.
- If external access is required, place an authenticating reverse proxy (e.g. Cloudflare Access) in front of the container or use network isolation.
- See `docs/architecture/SECURITY_ARCHITECTURE.md` for the full threat model and trust boundaries.

---

## 4. Release Engineering & Artifacts

When changes land on `main`, `.github/workflows/release.yml` triggers automatically:

1. **Gate Verification (`ensure-ci`):** Re-checks that `verify (ubuntu-24.04)`, `verify (windows-latest)`, `security`, and `docker-validate` all completed with exit code 0.
2. **Release Please:** Evaluates Conventional Commits, calculates the next SemVer (`vX.Y.Z`), generates release notes, tags the commit, and publishes the GitHub Release.
3. **Multi-Platform Binaries:** Compiles standalone Bun single-binaries for Windows (`x64`), Linux (`x64`), and macOS (`arm64`/`x64`), accompanied by `SHA256SUMS.txt`.
4. **Container Registry (`ghcr.io`):** Builds and pushes production container images tagged with:
   - `ghcr.io/a-l-l-a-h/mw-taskos:<tag>` (e.g. `v1.2.1`)
   - `ghcr.io/a-l-l-a-h/mw-taskos:latest`

---

## 5. Rollback & Recovery Procedures

If a regression is identified in production:

1. **Container Image Rollback:**
   ```bash
   # Pin docker-compose.yml to the previous stable release tag
   image: ghcr.io/a-l-l-a-h/mw-taskos:v1.2.1
   docker compose up -d
   ```
2. **Git Rollback:** Revert the breaking commit on `dev` via `git revert <commit-sha>`. The automated pipeline will test and promote the fix to `main`.
