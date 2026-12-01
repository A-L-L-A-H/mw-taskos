# AUTHORIZATION_MATRIX — Trust Boundaries & Access Controls

TaskOS intentionally operates as a **single-operator local trust boundary** (no multi-tenant web SaaS user table). Instead of fake login tokens, enforcement occurs rigorously across OS transport boundaries:

| Actor / Surface | Transport Boundary | Default Privilege | Explicit Elevation Required | Enforcing Code |
|---|---|---|---|---|
| **Local Browser UI (`127.0.0.1`)** | HTTP `Host` + Same-Origin `POST` check | Read snapshots, inspect proofs/memory, manage local registry, swarm & lease reap | Cannot pass arbitrary shell commands or read paths outside workspace registry | [observatory-http.ts](file:///z:/repo/mw-taskos/src/server/observatory-http.ts), [observatory-server.ts](file:///z:/repo/mw-taskos/src/server/observatory-server.ts) |
| **Untrusted External Tab / DNS Rebinding** | Browser `Origin` / `Host` header | **BLOCKED (`403`)** (`FORBIDDEN_HOST`, `CROSS_ORIGIN_FORBIDDEN`) | Cannot bypass without valid loopback host + matching origin | [observatory-server.ts](file:///z:/repo/mw-taskos/src/server/observatory-server.ts) |
| **IDE / Coding Agent via MCP** | `stdio` JSON-RPC 2.0 | **Read-Only** (`status`, `dag`, `recall`, `impact`, `proofs`) | Requires explicit `--allow-write` flag to expose mutating tools (`claim`, `complete`, `fail`, `swarm`) | [src/mcp/stdio-server.ts](file:///z:/repo/mw-taskos/src/mcp/stdio-server.ts) |
| **Parallel Worker Agents** | Task Lease + Scope Gate | Can edit ONLY `owner_files` / `owner_globs` captured at claim time | Cannot touch sibling-owned or out-of-scope files (`scope_violation` halts proof) | [disjoint-prover.ts](file:///z:/repo/mw-taskos/src/core/disjoint-prover.ts), [scope-gate.ts](file:///z:/repo/mw-taskos/src/runner/scope-gate.ts) |
| **Local Terminal Operator (*Wali Kelas*)** | Local OS Shell (`CLI`) | Full workspace administration (`setup`, `service`, `policy.json`, `complete --commit`) | Explicit `--force` needed for forced lease release | [src/cli.ts](file:///z:/repo/mw-taskos/src/cli.ts) |
