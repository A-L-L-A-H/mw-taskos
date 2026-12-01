# Release Notes — `@moonwitness/plan-taskos@1.0.0` ("TaskOS: Buku Gambar 24 Crayon")

- **Package:** `@moonwitness/plan-taskos`
- **Version:** `1.0.0`
- **Release Gate:** **Ready for production approval**

---

## Highlights

### 1. Authentic Visual & Brand Transformation ("Buku Gambar 24 Crayon")
- Complete 4-layer design token system (`ui/src/styles/tokens.css`), bespoke sketchbook SVG emblem suite (`CrayonIcons.tsx`), tactile paper textures, responsive header lockup (`1440px` desktop, `768px` tablet, `375px` mobile), and lazy-loaded views delivering a **`431.03 kB`** entry JS bundle across `93` embedded zero-CDN assets (`13` WebP assets).

### 2. Local-First Cognitive WorkGraph OS Core
- **WorkGraph DAG & Disjoint Ownership Prover:** Deterministic schema validation (`ajv 2020`), cycle detection, parallel frontier scheduling, and worktree file-ownership boundary enforcement.
- **SQLite WAL Brain + Episodic Memory:** Node `24.x` `node:sqlite` WAL + FTS5 hybrid recall, secret-redacted episodic memory logging (`.plan/memory/episodes.jsonl`), non-REM sleep consolidation, and atomic `BEGIN IMMEDIATE` lease locks.
- **DAG-Merkle Proof Runner:** Escalation-chain retry policy (`fast -> standard -> deep -> human`), automatic circuit breaker, and SHA-256 hash-chained proof envelopes (`.plan/<plan-id>/evidence/*.proof.json`).

### 3. Hardened Realtime Observatory & Automation
- **Workspace Policy & Guarded Watchdog:** Centralized `.plan/policy.json` + `~/.plan-taskos/policy.json` override resolver with deterministic bounds clamping and `GET /api/policy`, `GET /api/automation/status`, `POST /api/automation/run`.
- **Interactive UI Onboarding:** Direct `POST /api/plans/init` endpoint and Observatory `QuickPlanInitForm` + `PolicyWatchdogPanel` components.
- **Performance & Security Hardening (Final Launch Gate):**
  - Enforced OWASP response headers (`x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, CSP `frame-ancestors 'none'; base-uri 'self'`) across both JSON API and static UI routes.
  - Cached OS process discovery (`5000 ms` singleflight TTL), cutting `GET /api/snapshot` median latency from `1161.188 ms` to **`13.797 ms`** (`p95 = 18.197 ms`, **84x faster**).
  - Automated `.bak` corruption recovery and full Git `.plan/` rebuild verification (`tests/backup-recovery.test.ts`).
