# PRODUCT_PRIORITIZATION — Scoring Framework & Prioritized Buckets

**Evaluation Criteria (1–5 scale):** User Impact (`UI`), Business Value (`BV`), Strategic Differentiation (`SD`), Feasibility / Inverse Cost (`FE` = 5 means low cost), Low Risk (`LR` = 5 means low risk), Low Maintenance (`LM` = 5 means self-maintaining).  
$$\text{Composite Score} = (2 \cdot \text{UI}) + (2 \cdot \text{BV}) + \text{SD} + \text{FE} + \text{LR} + \text{LM} \quad (\text{Max } = 40)$$

| Item | Tier | UI | BV | SD | FE | LR | LM | Score / 40 | Justification |
|---|---|---|---|---|---|---|---|---|---|
| **PROP-08: Centralized `policy.json`** | **P0** | 4 | 4 | 2 | 5 | 5 | 5 | **33** | Unblocks `PROP-03`, kills hardcoded TTL drift across `lease-manager` & `state.ts` immediately |
| **CONSOL-01: Sharpen `connect` vs `proof-chain` & Child Panel Copy** | **P0** | 4 | 4 | 3 | 5 | 5 | 4 | **33** | Removes UI surface duplication & finishes narrative polish at very low cost |
| **PROP-06: Pre-Edit Pitfall & Blast-Radius Briefs** | **P1** | 5 | 5 | 4 | 5 | 5 | 4 | **38** | Highest ROI intelligence win: prevents failing attempts before edits happen |
| **PROP-03: Guarded Self-Healing Watchdog (`Auto-Reap` + `Auto-Sleep`)** | **P1** | 5 | 5 | 4 | 4 | 4 | 5 | **37** | Eliminates manual stale-lease chasing with strict PID safety guards |
| **PROP-02: Visual Plan & Boundary Studio (`UI Init`)** | **P1** | 5 | 5 | 4 | 3 | 4 | 4 | **35** | Solves cold-start empty-state friction for `.exe` desktop users |
| **PROP-07: Portable Risograph Proof Certificate Export** | **P2** | 4 | 4 | 5 | 4 | 5 | 4 | **34** | Unmatched visual artifact for code review & stakeholder trust |
| **PROP-04: Async MCP Tasks Protocol** | **P2** | 4 | 5 | 3 | 3 | 4 | 4 | **32** | Stops IDE MCP client timeouts during slow multi-minute test runs |
| **PROP-01: Per-Worker Git Worktree Isolation** | **P2** | 5 | 5 | 5 | 2 | 2 | 3 | **32** | Huge concurrency multiplier (`4–8+` agents), higher OS/Windows lock complexity |
| **PROP-05: Local OTel `gen_ai.*` & FinOps Ledger** | **P3** | 4 | 4 | 4 | 3 | 4 | 3 | **30** | Experimental observability & token/cost attribution aligned with OTel standard |
| **PROP-09: Opt-In Encrypted LAN Peer Sync** | **P4** | 3 | 3 | 4 | 2 | 2 | 2 | **22** | Future small-studio LAN expansion; kept out of core loopback scope until P0–P2 ship |

## Tier Definitions
- **P0 — Essential:** Clean foundations & de-duplication required before adding major features.
- **P1 — High Value:** Immediate practical impact on developer flow & self-healing automation at high confidence.
- **P2 — Strategic Enhancement:** Deepens TaskOS moat (worktrees, async MCP, shareable Risograph certificates).
- **P3 — Experimental:** Standards-aligned observability (`gen_ai.*`) ready for telemetry prototyping.
- **P4 — Future Opportunities:** Multi-machine LAN teamwork once single-host experience is rock solid.
