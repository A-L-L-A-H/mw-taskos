# NON_FUNCTIONAL_REQUIREMENTS — Quality Attributes & Trade-Offs

| Attribute | Verifiable Target / Constraint | Measured / Architectural Basis | Explicit Trade-Off |
|---|---|---|---|
| **Reliability** | Zero lost proof seals or split-brain lease double-claims | `BEGIN IMMEDIATE` + atomic file writes + circuit-breaker rollback (`proof-runner`) | Single-host SQLite lock serializes parallel writes |
| **Availability** | `100%` offline operation; daemon health probe `/healthz` | Embedded UI (`embedded-ui.ts`) + loopback HTTP + OS autostart | No multi-node failover on hardware crash |
| **Security** | Loopback-only bind (`127.0.0.1`), zero secret leaks, read-only MCP default | `isLoopbackHostHeader`, `isSameOriginRequest`, `redaction.ts`, `verify-policy.ts` | Requires explicit opt-in security design before LAN sync (`PROP-09`) |
| **Performance** | Entry JS `<500 kB`, UI build `<1s`, SSE debounce `150ms` | Verified: `439.53 kB` entry JS, `440ms` Vite build (`React.lazy` tab splitting) | Lazy tabs incur minor ~5–15ms local chunk fetch on first click |
| **Scalability** | Up to `24` coding agents & `~300` active tasks per repo comfortably | WAL + indexed SQLite + delta SSE frames | Larger enterprise mono-orgs (>1,000 concurrent nodes) untested |
| **Maintainability** | Strict TS checking (`src` + `ui`), modular routes & single-purpose helpers | `tsc --noEmit` (`0` errors) + `38/38` Vitest suites (`545/545` passed) | Sibling `mw-design` link requires coordinated builds (`BLUE-P0-01`) |
| **Observability** | Live SSE connection pill, `CORETAN LIVE KELAS`, timeline artifacts | `observatory-events.ts`, `agent-telemetry.ts` | Full token/FinOps cost tracing deferred to `PROP-05` |
| **Portability** | Windows x64, Linux x64, macOS arm64/x64 (`Bun` + `Node >=24`) | Cross-compile `build:bin:*` targets + native `bun:sqlite`/`node:sqlite` | Requires Node `<27` or Bun `>=1.4` runtime guarantees |
| **Accessibility** | High Dark/Light/HC contrast, keyboard `⌘K`, reduced-motion safe | Verified visually (`1440x900` & `375x812`, `0` console errors) | Screen-reader AT audit beyond ARIA semantics pending |
| **Cost Efficiency** | `$0` cloud compute/SaaS tax; optional local Ollama/Magpie | Single local executable | Local machine RAM/CPU bears test verify execution |
