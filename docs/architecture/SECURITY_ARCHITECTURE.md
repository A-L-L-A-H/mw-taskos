# SECURITY_ARCHITECTURE — Threat Model, Trust Boundaries & Controls

## 1. Threat Model & Trust Boundaries
| Boundary / Threat | Mitigation Verified in Codebase |
|---|---|
| **Untrusted Website Tabs (CSRF / DNS Rebinding to `127.0.0.1:4550`)** | Server defaults to `--host 127.0.0.1`; [observatory-http.ts](file:///z:/repo/mw-taskos/src/server/observatory-http.ts) enforces `isLoopbackHostHeader` (`127.0.0.1` / `localhost` / `[::1]`) and `isSameOriginRequest`. |
| **Malicious or Buggy Coding Agent Modifying Unowned Files** | `disjoint-prover.ts` + `scope-gate.ts` + `collectSiblingScopePatterns` verify every modified file outside claim-time baseline falls strictly inside `owner_files`/`owner_globs`. |
| **IDE MCP Client Accidental Mutation** | `plan-taskos mcp` boots read-only by default; mutating MCP tools require explicit `--allow-write` flag. |
| **Secret Leakage in Proofs, Episodes, or UI Detail Drawers** | `src/core/redaction.ts` scrubs tokens/credentials before persisting `episodic_memory.summary_redacted`, writing `.proof.json`, or serving `/api/proofs`. |
| **Supply-Chain CDN Tampering / Offline Failure** | Zero runtime external CDN scripts or fonts (`@moonwitness/assets` fonts & WebP assets bundled in `embedded-ui.ts`; favicon & SVG icons inline). |
| **Command Injection via `verify_commands`** | Validated through `src/core/verify-policy.ts` against placeholder literals and policy constraints. |

## 2. Secrets Management & Environment Placeholders
Zero credentials are ever committed or stored inside `.plan/` bundles or docs. Optional integrations read standard env vars only when explicitly enabled:
- Local/Compatible AI Advisor: `TASKOS_AI_BASE_URL`, `TASKOS_AI_MODEL`, `TASKOS_AI_API_KEY` (placeholder name only).
- Optional Cloud DB / GitHub Adapters: `TURSO_AUTH_TOKEN`, `GITHUB_TOKEN` (used strictly inside release CI or opt-in sync commands; never required for core local usage).

## 3. Incident & Recovery Controls
- Out-of-scope edits halt proof sealing with zero commit & exit code `1`.
- Corrupted SQLite index recovers cleanly via `plan-taskos reindex` from immutable Git `.plan/` sources.
