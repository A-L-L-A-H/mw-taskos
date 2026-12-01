# SYSTEM_ARCHITECTURE — Current & Target Architecture

**Audit Date:** 2026-12-02 · **Topology Style:** Local-First Modular Monolith + Single-Binary Distribution

## 1. Current-State Forensic Inventory
- **Runtime & External Package Deps (`package.json`):** Zero external server/DB frameworks; ONLY production dependencies are `ajv` (`^8.20.0`) and `ajv-formats` (`^3.0.1`). SQLite uses built-in `bun:sqlite` or Node `24+` `node:sqlite`.
- **Backend Modules (`150` `.ts` files in `src/`):**
  - `src/cli*.ts`: Argument parser, binary quick-launcher, `setup`, `doctor`, `preflight`, `serve`.
  - `src/core/`: Bundle loader, AJV validator, disjoint prover, DAG builder, redaction, verify policy.
  - `src/brain/`: Storage facade (`sqlite`, `memory`, `d1`, `turso`), 13-table schema, FTS5 recall, 2-hop KG blast radius, episodic memory, Merkle-DAG.
  - `src/runner/`: Atomic leases, dirty baseline gate, proof runner, composite workspace verifier, autopilot.
  - `src/swarm/`: 24-agent OS detector, skill/steering/MCP provisioning, process telemetry, swarm blackboard.
  - `src/mcp/`: JSON-RPC 2.0 stdio MCP server (`read` default, `--allow-write` opt-in).
  - `src/adapters/` & `src/reconciliation/`: Markdown, GitHub, Swarm, TaskOS v2, Docs, ORM HTTP projections.
  - `src/server/`: Modular HTTP/SSE Observatory server (`127.0.0.1`), `fs.watch` event bus, workspace registry, embedded static UI assets (`src/server/generated/embedded-ui.ts`).
- **Frontend SPA (`126` files in `ui/src/`):** React `19` + Vite `8` + `@moonwitness/{ui,assets}` bundled offline (zero CDN).
- **Explicit Uninspected External Targets:** Optional local AI endpoint (`http://127.0.0.1:3425/v1` — offline in test/audit environment), external Cloudflare D1 / Turso cloud databases (`d1-store.ts`, `turso-store.ts` verified via code/mocked tests, no live cloud DB provisioned here), and `ghcr.io` container registry publishing (configured in `.github/workflows/release.yml`).

## 2. Target System Architecture Diagram

```mermaid
flowchart TB
  User["Wali Kelas (Browser: Desktop/Mobile) & Terminal"] -->|"HTTP/SSE (127.0.0.1:4550)"| HTTP["Observatory HTTP/SSE Server (src/server/)"]
  Agents["24 Coding Agents (IDE / CLI / Swarm)"] -->|"JSON-RPC stdio"| MCP["MCP Server (src/mcp/)"]
  Agents -->|"plan-taskos CLI"| CLI["CLI & Quick-Launcher (src/cli.ts)"]

  HTTP --> CORE
  MCP --> CORE
  CLI --> CORE

  subgraph Monolith["Single-Process Modular Monolith"]
    CORE["Core Domain: Loader, Validator, Disjoint Prover, DAG"]
    RUNNER["Runner Domain: Leases, Scope Gate, Proof Sealing, Autopilot"]
    BRAIN["Brain Domain: FTS5, KG, Episodic Memory, Merkle"]
    SWARM["Swarm Domain: Blackboard, 24-Agent Ecosystem, Telemetry"]
    POLICY["Target P0: Centralized policy.json Resolver (PROP-08)"]
  end

  RUNNER --> SQLITE[("SQLite WAL: .plan/.brain/taskos.sqlite")]
  CORE <-->|"Split-Authority Canonical Source"| GITPLAN[(".plan/<id>/ JSON & Markdown + Git Repo")]
  BRAIN --> SQLITE
  SWARM --> SQLITE
  GITPLAN -.->|"fs.watch 150ms debounce"| BUS["ObservatoryEventBus -> SSE Delta"]
  BUS --> HTTP
```
