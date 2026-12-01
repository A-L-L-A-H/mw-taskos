# ADR-005 — Loopback Host Isolation, Origin Checks & Zero-CDN Embedded UI

- **Status:** Accepted
- **Context:** TaskOS exposes local filesystem discovery, SQLite state, and swarm/lease triggers via HTTP. Any open browser tab could attempt CSRF or DNS-rebinding attacks against `127.0.0.1:4550`.
- **Options Considered:**
  1. Require manual API key logins for local desktop launch (hurts `.exe` double-click UX).
  2. Bind strictly to loopback (`127.0.0.1`), enforce `isLoopbackHostHeader` + `isSameOriginRequest`, redact server-side secrets, and embed all UI/fonts/WebP offline.
- **Decision:** Enforce loopback + same-origin HTTP guards in [observatory-http.ts](file:///z:/repo/mw-taskos/src/server/observatory-http.ts), read-only `mcp` default (`--allow-write` explicit opt-in), and embedded `embedded-ui.ts` offline asset serving.
- **Trade-Offs & Consequences:** Safe out-of-the-box for single-user desktop workstations without login walls; NOT safe if a user deliberately passes `--host 0.0.0.0` on an untrusted public network (must warn/document clearly).
- **Revisit Conditions:** Mandatory security gate (mutual auth / tokens) required before implementing `PROP-09` LAN peer sync.
