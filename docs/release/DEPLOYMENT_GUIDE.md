# Deployment Guide — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

Step-by-step promotion, release packaging, checksum verification, and local production installation instructions.

> **Current Status:** Code and release artifacts are verified on branch `dev`. Production release (`main` merge, GitHub Release `v1.0.0`, and npm publish) **awaits explicit maintainer approval**.

---

## 1. Prerequisites

- Node.js `>=24.0.0 <27.0.0` (verified on `v24.22.3`; `node:sqlite` required)
- Bun `1.4.5` (for running workspace test/build scripts and compiling `.bin/` native executables)
- Clean git working tree on `dev` passing all `ci.yml` gates (`verify (ubuntu-24.04)`, `verify (windows-latest)`, `commitlint`, `security`)

---

## 2. Pre-Promotion Local Verification Sequence

Run from repository root (`mw-taskos`):

```powershell
# 1. Rebuild UI & embedded assets (required whenever ui/ or sibling mw-design changed)
bun run ui:build

# 2. Build TypeScript distribution and standalone binary
bun run build
bun run build:bin
node scripts/build/checksums.mjs

# 3. Verify types, build guard, full 40-file suite, and smoke benchmark
bun run typecheck
bun run --cwd ui typecheck
bun run format:check
bun run test
bun run verify:smoke
```

Expected binary output on Windows x64:
- `.bin/plan-taskos.exe` (`118,865,408` bytes)
- `.bin/SHA256SUMS.txt` containing `dbfb4a32a1c5508e768134bd1538c83c996168e984c9eb82aceb557c435f59cd  plan-taskos.exe`

*(Note: On Windows, stop any running `plan-taskos.exe serve` daemon before overwriting `.bin/plan-taskos.exe`.)*

---

## 3. Branch Promotion (`dev -> main`) & Automated Release (`release.yml`)

1. Push verified `dev` branch: `git push origin dev`.
2. `.github/workflows/promote.yml` opens/updates the promotion PR (`dev -> main`) and awaits required CI checks (`verify (ubuntu-24.04)`, `verify (windows-latest)`, `commitlint`, `security`) on the exact commit SHA.
3. Upon maintainer approval / auto-merge to `main`, `.github/workflows/release.yml` runs:
   - `release-please` to create the release tag (`v1.1.2`) and GitHub Release notes.
   - `container` (if `Dockerfile` present) to publish multi-arch image (`linux/amd64,linux/arm64`) + SPDX SBOM (`sbom.spdx.json`).
   - `binaries` to compile and upload `.bin/plan-taskos-win-x64.exe`, `.bin/plan-taskos-linux-x64`, `.bin/plan-taskos-darwin-arm64`, `.bin/plan-taskos-darwin-x64`, and `.bin/SHA256SUMS.txt`.
4. **No manual gate is required** for the automated train: `promote.yml` auto-merges the clean `dev→main` PR and dispatches `release.yml`; `release.yml` auto-merges the release-please PR (approving `action_required` runs if present) and re-dispatches itself after the merge to produce the tag + artifacts. If `dev` is behind `main`, merge `main` into `dev` first — the promote job intentionally blocks until they are aligned.
5. If publishing the npm package (`@moonwitness/plan-taskos@1.0.0`), ensure `NPM_TOKEN` / OIDC trust is configured in CI or authenticate locally via environment credentials before running `npm publish --access public` (`prepublishOnly` automatically runs `ui:build && build && test`).

---

## 4. Target Machine Deployment / Installation

### Option A — Standalone Native Binary (Recommended)
Download platform binary + `SHA256SUMS.txt` from the GitHub Release, verify checksum (`sha256sum -c SHA256SUMS.txt` or PowerShell `Get-FileHash`), and install to PATH (`scripts/ops/install-cli.ps1` on Windows or `/usr/local/bin/plan-taskos` on Linux/macOS):

```powershell
# Reindex repo Brain & start Observatory daemon on loopback only
plan-taskos reindex
plan-taskos serve --port 4562
```

### Option B — Service Supervision (`systemd`)
Generate unit template using the built-in CLI (`plan-taskos service print-systemd`) and run bound strictly to `127.0.0.1` (reverse-proxy with TLS + authentication if remote access is ever required; never expose `0.0.0.0` unauthenticated).

---

## 5. Post-Deploy Smoke Check

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:4562/healthz
# Expect HTTP 200 JSON { "ok": true, "version": "1.0.0" } with x-frame-options: DENY & nosniff
```
