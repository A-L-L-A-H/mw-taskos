# Security Audit — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

- **Audit Date:** `2026-12-02`
- **Target Branch / Package:** `dev` (`@moonwitness/plan-taskos@1.0.0`)
- **Overall Security Posture:** **Verified for Local-First / Loopback Production Use** (no P0/Critical/High open vulnerabilities)

---

## 1. Threat Surface Overview

TaskOS runs as:
1. A local CLI / stdio MCP server operating on repository `.plan/` workspaces (`src/cli.ts`, `src/mcp/`).
2. A single-host loopback HTTP + SSE Observatory daemon bound to `127.0.0.1` (`src/server/observatory-server.ts`) serving embedded static assets (`ui/dist` / `EMBEDDED_UI_ASSETS`) and workspace APIs.

Primary threats evaluated:
- DNS rebinding / arbitrary `Host` header attacks against localhost servers.
- Cross-Site Request Forgery (CSRF) via cross-origin browser `POST` requests.
- Path traversal in static UI file serving (`serveFromDisk`) and plan ID routing (`/api/plans/:id/reindex`, `/api/plans/init`).
- XSS, clickjacking (`<iframe>` embedding), MIME sniffing, and `base` tag injection on Observatory HTML/static responses.
- Secret/credential leakage into SQLite `episodic_memory`, `.plan/memory/episodes.jsonl`, Git history, or error responses.
- Dependency CVEs and GitHub Actions supply-chain pinning.

---

## 2. Static & Dependency Scan Results

| Check | Tool / Scope | Finding | Status |
| :--- | :--- | :--- | :--- |
| Root Dependency Audit | `bun audit --json` (root `bun.lock`: `ajv ^8.20.0`, `ajv-formats ^3.0.1` prod) | `{}` — **0 vulnerabilities**, exit `0` | **PASS** |
| UI Dependency Audit | `cd ui && bun audit --json` (`react`, `react-dom`, `radix-ui`, local workspace packages) | `{}` — **0 vulnerabilities**, exit `0` | **PASS** |
| Secrets Scanning (CI) | `gitleaks v8.30.1` with `.gitleaks.toml` across `--log-opts="--all"` | Configured as required `security` gate in `.github/workflows/ci.yml` & `promote.yml` | **PASS (CI Gate)** |
| Dangerous DOM/Eval Sinks | Codebase scan across `src/**/*.ts` and `ui/src/**/*.tsx` | **0** occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `eval(`, `new Function(` | **PASS** |
| Subprocess Surface | `child_process` import scan | Restricted strictly to expected runner/discovery/telemetry/service-manager modules (`scope-gate.ts`, `discovery-services.ts`, `service-manager-*.ts`, `agent-telemetry.ts`, `detector.ts`, `runtime-spawner.ts`), using `execFile` (no arbitrary shell injection on API inputs) | **PASS** |

---

## 3. Runtime & HTTP Control Verification

| Control | Implementation | Test Evidence |
| :--- | :--- | :--- |
| **Loopback Host Binding & Validation** | `isLoopbackHostHeader` (`src/server/observatory-http.ts`) restricts `Host` to `127.0.0.1`, `localhost`, `[::1]` | `tests/backend-contracts.test.ts` (`403 FORBIDDEN_HOST`) |
| **Same-Origin POST Guard** | `isSameOriginRequest` (`src/server/observatory-http.ts`) validates `Origin` host & port against loopback `Host` | `tests/backend-contracts.test.ts` (`403 CROSS_ORIGIN_FORBIDDEN`) |
| **Content-Type & Payload Size Caps** | `readJsonBody` enforces `256 KiB` body limit (`413 REQUEST_TOO_LARGE`) and valid JSON object (`400`); server enforces `application/json` on both `Content-Length > 0` and `Transfer-Encoding: chunked` mutations (`415 UNSUPPORTED_MEDIA_TYPE`) | `tests/backend-contracts.test.ts` |
| **OWASP HTTP Response Headers** | `CSP_HEADER` (`default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'`), `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, plus `cache-control: no-store` on JSON API responses | `src/server/observatory-http.ts`, `tests/backend-contracts.test.ts`, live daemon check on `:4562`, `verify:smoke` |
| **Path Traversal Defense** | Static UI uses `resolve` + `relative` containment check (`!rel || rel.startsWith("..") || isAbsolute(rel)`); plan routes validate `^[a-z0-9][a-z0-9-_]{1,63}$` | `src/server/observatory-http.ts`, `src/server/observatory-routes-detail.ts`, `tests/backend-contracts.test.ts` |
| **Secret Redaction Before Persistence** | `redactSensitiveText` masks sensitive tokens before inserting into `episodic_memory` or `.plan/memory/episodes.jsonl` | `src/core/redaction.ts`, `src/brain/em-record.ts`, `tests/redaction-evidence.test.ts` (`39/39`) |
| **Repository Worktree Scope Gate** | `validateInScope` enforces declared `owner_files`/`owner_globs` before proof sealing | `tests/proof-runner.test.ts`, `tests/scope-gate-multirepo.test.ts` |

---

## 4. Residual Findings (Non-Blocking)

| ID | Severity | Observation | Mitigation / Tracking |
| :--- | :--- | :--- | :--- |
| `SEC-REL-01` | **Low** | `.github/workflows/release.yml` uses version tags (`@v4`, `@v5`, `@v3`, `@v6`, `@v0`, `@v2`) whereas `ci.yml` and `promote.yml` pin full 40-char commit SHAs. | Tracked in `docs/release/KNOWN_ISSUES.md`; schedule SHA-pinning follow-up on `release.yml` (does not affect local runtime or CI verify gates). |
| `SEC-CSP-01` | **Informational** | `CSP_HEADER` retains `style-src 'self' 'unsafe-inline'` and `img-src 'self' data:` intentionally for React inline style props and embedded SVG/data URI tokens. All scripts are locked to `'self'` with `frame-ancestors 'none'` and `base-uri 'self'`. | Verified safe against script injection (`0` `dangerouslySetInnerHTML` sinks). |
| `SEC-AUTH-01` | **Design Scope** | Observatory HTTP API has no bearer user-auth layer because it is architected strictly as a single-user loopback (`127.0.0.1`) developer daemon guarded by `isLoopbackHostHeader` + `isSameOriginRequest`. | **MUST NOT** be exposed directly to `0.0.0.0` or public ingress without an authenticating reverse proxy (documented in `DEPLOYMENT_GUIDE.md`). |
