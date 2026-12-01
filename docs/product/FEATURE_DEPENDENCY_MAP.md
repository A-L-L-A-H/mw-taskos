# FEATURE_DEPENDENCY_MAP — Subsystem & Proposal Dependencies

```mermaid
flowchart LR
  subgraph Existing["Existing Verified Engine Layer (v1.0.0)"]
    CORE["src/core/* (Loader, Disjoint Prover, DAG, Redaction)"]
    BRAIN["src/brain/* (SQLite 7-Table Brain, KG, Episodic, Merkle)"]
    LEASE["src/runner/lease-manager.ts (BEGIN IMMEDIATE Leases)"]
    PROOF["src/runner/proof-runner/* (Scope Gate, Escalation, Seal)"]
    MCP["src/mcp/stdio-server.ts (JSON-RPC MCP)"]
    SWARM["src/swarm/* (24-Agent Ecosystem, Blackboard)"]
    SRV["src/server/* (HTTP/SSE Observatory + Embedded UI)"]
  end

  PROP08["PROP-08: Centralized policy.json"] --> LEASE
  PROP08 --> PROOF
  PROP08 --> PROP03["PROP-03: Guarded Self-Healing Watchdog"]

  LEASE --> PROP01["PROP-01: Per-Worker Git Worktree Isolation"]
  PROOF --> PROP01
  CORE --> PROP02["PROP-02: Visual Plan & Boundary Studio"]
  PROP02 --> SRV

  MCP --> PROP04["PROP-04: Async MCP Tasks Protocol"]
  PROOF --> PROP04

  BRAIN --> PROP05["PROP-05: Local OTel gen_ai.* & FinOps Ledger"]
  SWARM --> PROP05
  PROP05 --> SRV

  BRAIN --> PROP06["PROP-06: Predictive Pre-Edit Pitfall Advisor"]
  MCP --> PROP06

  PROOF --> PROP07["PROP-07: Risograph Proof Certificate Export"]
  BRAIN --> PROP07

  SWARM --> PROP09["PROP-09: Encrypted LAN Peer Sync"]
  BRAIN --> PROP09
```

## Build Ordering Invariants
1. **`PROP-08` (Centralized Policy)** precedes **`PROP-03` (Self-Healing Watchdog)** so auto-reap TTLs, max escalation retries, and idle sleep windows share one validated schema instead of hardcoded constants.
2. **`PROP-01` (Git Worktrees)** extends `claimTaskLease` and `completeMicroTask` cleanly *after* `baseline_dirty_json` handling is centralized.
3. **`CONSOLIDATION-UI` (Tab Responsibility Cleanup)** should accompany **`PROP-02` (Visual Plan Studio)** so the UI stays crisp without bloating tab counts.
4. **`PROP-09` (LAN Peer Sync)** stays strictly isolated as a future opt-in adapter so `127.0.0.1` loopback security posture remains uncompromised by default.
