# Final Engineering Sign-Off — `@moonwitness/plan-taskos@1.0.0`

> **Release Gate Decision:** **`Ready for production approval`**
>
> *Scope honesty statement: All code, security hardening, performance optimizations, test suites, disaster-recovery drills, and native binary builds are verified locally on branch `dev`. Production deployment (`dev -> main` merge, `v1.0.0` GitHub Release, container/binary publication, and/or npm publish) has **NOT** been executed and awaits explicit maintainer approval.*

---

## 1. Sign-Off Evidence Summary

- **Typecheck & Guard:** `bun run typecheck`, `bun run --cwd ui typecheck`, `bun run format:check` — **PASS**
- **Full Automated Test Suite (`bun run test`):** **40/40 files passed, 555/555 tests passed** (`94.64s`), including:
  - `tests/backend-contracts.test.ts` (OWASP headers, loopback/same-origin/chunked `415`/traversal guards, `/api/policy`, `/api/automation/*`, `/api/plans/init`, concurrency)
  - `tests/backup-recovery.test.ts` (`.bak` corruption restore + total `.plan/.brain` rebuild from Git shards & `episodes.jsonl` with `PRAGMA integrity_check === "ok"`)
- **Smoke & Performance Benchmark (`bun run verify:smoke`):** **PASS** (`0` HTTP errors, `0` SQLite errors):
  - Entry JS Bundle (`index-Dy2Pdpi_.js`): **441,377 B (`431.03 kB`)** `< 500 kB` budget (`93` embedded assets, `13` `.webp` assets)
  - `GET /healthz`: `0.451 ms` p50, `0.760 ms` p95 (`2016.1 rps`)
  - `GET /api/snapshot`: Improved from `1161.188 ms` p50 (`1529.873 ms` p95) to **`13.797 ms` p50 (`18.197 ms` p95, `71.0 rps`)** via `5000 ms` singleflight process-probe cache
  - `GET /` & WebP asset: `0.558 ms`–`0.898 ms` p50, verified `image/webp` MIME + full OWASP headers
  - SQLite `claimTaskLease` (`BEGIN IMMEDIATE`): `6.796 ms` p50, `9.654 ms` p95 (`148.0 rps`); `PRAGMA integrity_check === "ok"`
- **Security Audit:** Root & UI `bun audit --json` exited `0` (`{}` — 0 CVEs); 0 `dangerouslySetInnerHTML`/`innerHTML`/`eval`/`new Function` sinks; live daemon at `http://127.0.0.1:4562` verified returning HTTP `200` with `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, and CSP `frame-ancestors 'none'; base-uri 'self'`.
- **Compiled Deliverable:** `.bin/plan-taskos.exe` (`118,865,408` bytes), SHA-256 `dbfb4a32a1c5508e768134bd1538c83c996168e984c9eb82aceb557c435f59cd` recorded in `.bin/SHA256SUMS.txt`.

---

## 2. Maintainer Approval Checklist to Cut `v1.0.0`

- [ ] Confirm `dev` CI workflow passes (`verify (ubuntu-24.04)`, `verify (windows-latest)`, `commitlint`, `security` gitleaks & `bun audit`)
- [ ] Approve promotion PR (`dev -> main`) opened by `.github/workflows/promote.yml`
- [ ] Verify `.github/workflows/release.yml` publishes `v1.0.0` cross-platform binaries & `SHA256SUMS.txt`
- [ ] Complete npm package publication if releasing `@moonwitness/plan-taskos@1.0.0` to registry
