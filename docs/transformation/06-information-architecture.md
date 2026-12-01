# 06 — Information Architecture

Navigation keeps the verified 4-pillar group structure (`Observe`, `Act`, `Verify`, `Explore`) inside [constants.ts](file:///z:/repo/mw-taskos/ui/src/components/observatory-shell/constants.ts) while translating every tab label and landing trigger into cohesive Crayon language. URL sync operates via `?tab=<TabId>`, plus instant keyboard jumping via `⌘K` / `Ctrl+K` (`CommandPalette.tsx`).

```mermaid
flowchart LR
  Root["TaskOS Observatory (?tab=...)"] --> Obs["Observe (default: flow / riot)"]
  Root --> Act["Act"]
  Root --> Ver["Verify"]
  Root --> Exp["Explore"]

  Obs --> flow["Meja Kerja (flow)"]
  Obs --> riot["Pameran Riot (riot)"]
  Obs --> timeline["Jejak Gambar (timeline)"]
  Obs --> radar["Absen 24 Crayon (radar)"]
  Obs --> atlas["Peta Sekolah (workspace-atlas)"]

  Act --> cmd["Papan Piket (command)"]
  Act --> swarm["Kelas Swarm (swarm)"]
  Act --> ops["Pinjam Crayon (operations)"]

  Ver --> wg["Peta Garis (workgraph)"]
  Ver --> pc["Rantai Stempel (proof-chain)"]
  Ver --> rec["Cek Ulang (reconciliation)"]
  Ver --> gov["Tata Tertib (governance)"]

  Exp --> intel["Buku Pintar (intel)"]
  Exp --> conn["Sambung Agen (connect)"]
  Exp --> mem["Laci Ingatan (memory)"]
  Exp --> foc["Mode Fokus (focus)"]
```

## Surface Purpose Matrix
- **Entry & Spatial Overview (`flow`, `riot`):** Immediate visual status on arrival; `flow` defaults on standard open, while Windows `.exe` Quick-Launcher and `plan-taskos setup` open directly at `?tab=riot`.
- **Execution & Coordination (`command`, `swarm`, `operations`):** Claim/inspect tasks, manage blackboard & swarm workers, reap stale leases.
- **Correctness & Audit (`workgraph`, `proof-chain`, `reconciliation`, `governance`):** Inspect DAG dependencies, verify redacted cryptographic proof envelopes, check split-authority projection drift, review read-only invariants.
- **Discovery & Local Intelligence (`radar`, `workspace-atlas`, `intel`, `connect`, `memory`, `focus`):** 24-agent matrix + service loopback radar, workspace switching, Magpie/Ollama local AI advisor, copyable MCP configs, episodic pitfalls, compact monitor wall.
