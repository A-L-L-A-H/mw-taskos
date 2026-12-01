# ADR-001 — Local-First Modular Monolith Over Microservices

- **Status:** Accepted (`v1.0.0`)
- **Context:** TaskOS coordinates 1–24 local coding agents inside arbitrary Git repositories. Developers expect instant startup (`npx` or double-clicking `.bin/plan-taskos.exe`) with zero Docker daemon or Kubernetes cluster setup.
- **Options Considered:**
  1. Separate microservices (API server + worker queue + Redis + React web container).
  2. In-process Modular Monolith with strict module directories (`core`, `brain`, `runner`, `swarm`, `mcp`, `adapters`, `server`) compiled into a single binary.
- **Decision:** Keep a **Modular Monolith** with clean internal facade boundaries.
- **Rationale:** Matches single-workstation scale, sub-millisecond SQLite transactions, zero deployment friction, and 100% offline portability.
- **Trade-Offs & Consequences:** Vertical scaling is bounded by one host OS process per server port; strict ESLint/TypeScript boundary discipline is required so modules do not bypass facades.
- **Revisit Conditions:** Revisit only if TaskOS evolves into a multi-tenant hosted cloud SaaS serving >100 concurrent teams simultaneously.
