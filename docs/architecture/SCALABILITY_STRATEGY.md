# SCALABILITY_STRATEGY — Capacity Assumptions & Bottleneck Hypotheses

**Transparency Statement:** No synthetic stress/load tests (e.g., 10,000-node DAGs or 100 concurrent SSE clients) have been executed in this session. Below are grounded capacity design limits and explicit bottleneck hypotheses requiring benchmark testing before raising limits.

## 1. Realistic Operating Capacity Envelope
- **Single-Repo Plan Scale:** Designed comfortably for `1–300` micro-tasks across `1–20` waves per repository, and `1–24` concurrent local coding agents.
- **UI Bundle & Viewport:** Lazy-splitting keeps initial JS bundle at `439.53 kB` (`142.50 kB` gzip); FlowBoard seals scroll independently inside `max-height: min(70vh, 640px)` containers to prevent unbounded DOM height.

## 2. Identified Bottleneck Hypotheses & Mitigations
| Bottleneck Hypothesis | Root Cause in Codebase | Mitigation / Next Validation Needed |
|---|---|---|
| **Single-Writer SQLite Contention (`busy_timeout = 5000`)** | Concurrent parallel agents executing `BEGIN IMMEDIATE` writes sequentially against `taskos.sqlite` | Bounded cleanly at `1–24` agents via short micro-transactions; benchmark >30 parallel writers before raising swarm cap |
| **Snapshot Serialization Size on Huge Repos** | `GET /api/snapshot` + SSE broadcasts aggregate active plans, DAG nodes, proofs, and `39+` workspaces | Incremental `task.update` SSE deltas avoid full snapshots on task ticks; paginate `proof_ledger` & `episodic_memory` views if row counts exceed `5,000` |
| **Recursive `fs.watch(".plan")` Noise** | Busy directories could burst filesystem events | `debounceMs = 150` + ignoring `.brain/` SQLite WAL files bounds snapshot recomputation |
| **HTML5 Canvas + SVG DAG Overdraw (`>500` Nodes)** | Rendering every node/edge unculled on `RiotStageView` / `WorkGraphMap` | Benchmark frame times at 500–1,000 nodes; add wave-level viewport filtering if needed |
