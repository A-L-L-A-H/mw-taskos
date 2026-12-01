# 02 — Research & Reference Report

**Research Date:** 2026-12-02  
**Scope:** Creative software craft, ACM CHI/UIST spatial interfaces (2025–2026), and open-source multi-agent observability tooling.

## 1. Software & Hardware Craft Benchmarks

| Reference | Core Appeal | Strengths | Weaknesses / Traps to Avoid | What TaskOS Learns (Non-Derivative) |
|---|---|---|---|---|
| **Linear** ([linear.app](https://linear.app)) | Speed & keyboard-first issue tracking | Near-zero latency perception, strict keyboard palette (`Cmd+K`), opinionated workflow | Sober monochrome SaaS aesthetic feels corporate & flat when tracking 24 live coding agents | Keep zero-latency `⌘K` palette & opinionated 4-lane state machine (`FlowBoard`), but replace sterile gray SaaS tone with punchy comic-sketchbook energy |
| **Raycast** ([dev.to](https://dev.to) / Open-Design analysis) | Tactile command launcher with inset lighting | Multi-layered physical lighting (top highlights, crisp borders), instant filtering | Launcher-first model lacks persistent spatial topology for multi-agent swarms | Adopt tactile card depth (`box-shadow: 4px 4px 0 var(--riot-shadow)`), keyboard palette, and fast filtering alongside live spatial canvas |
| **Playdate / Teenage Engineering** ([play.date](https://play.date), [teenage.engineering](https://teenage.engineering)) | Deliberate hardware constraints turned into delight | Distinct signature yellow accent, playful breadcrumbed hardware cues, unforgettable personality | Constraints must not hide dense engineering diagnostics from power users | Pair bright yellow/cyan/magenta comic framing with playful kindergarten metaphor while surfacing raw hashes, URN, and verify commands one click away |

## 2. Peer-Reviewed HCI Research (ACM CHI & UIST, 2025–2026)

1. ***CanvasConvo: Conversations in Space: Structuring Non-Linear LLM Interactions on a Canvas* (ACM CHI Extended Abstracts, 2026 — arXiv / ResearchGate)**
   - **Principle:** Non-linear spatial canvases outperform linear chronological threads when inspecting branching AI agent states.
   - **Application to TaskOS:** Reinforces keeping `Pameran Riot` (`RiotStageView`) and `Peta Garis` (`WorkGraphView`) as primary spatial views rather than burying execution inside chat logs.
2. ***Spatial Balancing: Designing an LLM-Powered Spatial Externalization Interface for Iterative Science Communication Writing* (ACM CHI, 2025)**
   - **Principle:** Treating spatial layout and proximity as navigable feedback rather than prescriptive popups reduces cognitive friction.
   - **Application to TaskOS:** Our 4-lane `FlowBoard` (`Siap Diwarnai` → `Lagi Dipegang` → `Dicek Bu Guru` → `Stempel Bintang 100`) and Boss orb spatial gravity communicate progress visually at a glance.
3. ***Inkitiate: Initiating and Steering Agent Assistance through Ink in a Spatial Workspace* (ACM CHI, 2026 — arXiv)**
   - **Principle:** Combining tactile ink/sketchbook affordances directly with multi-agent orchestration bridges human intuition and autonomous tooling.
   - **Application to TaskOS:** Directly validates our **Buku Gambar 24 Crayon** identity—treating agents as crayons coloring strictly within owned file boundaries.
4. ***Spatula: Exploring On-Demand In-Situ Interfaces and Interaction for Attribute Control* (ACM UIST, 2026)**
   - **Principle:** Surface deep inspection controls in-situ (on click/selection) rather than cluttering the resting viewport.
   - **Application to TaskOS:** Keep `TaskDrawer`, `WorkGraphNodeDrawer`, and `MemoryDetailSheet` progressive-disclosure drawers on demand.

## 3. Open-Source Multi-Agent Observability Landscape (GitHub, 2025–2026)

- **`open-multi-agent/oma`** (GitHub): Self-hosted TypeScript multi-agent runtime & offline Run Viewer with HITL gates. Strength: clean local inspection; Gap: no cryptographic file-ownership proof ledger.
- **`agntcy/observe`** (GitHub): OTLP-based multi-agent topology event processor (`topology.node.*`, `topology.edge.updated`). Strength: graph topology modeling; Gap: geared toward distributed telemetry clusters rather than single-binary local repos.
- **`KryptosAI/agent-observability`** (GitHub): Local-first harness tracer for coding agents (Claude Code, Cursor, MCP) with session grading & cost tracking. Strength: SQLite/local harness ergonomics; Gap: generic trace tables without visual swarm choreography.
- **`openlit/openlit`** (GitHub): OpenTelemetry-native observability layer for agents and GPU telemetry. Strength: auto-instrumentation breadth; Gap: heavy infra footprint compared to TaskOS's zero-dependency single executable.

## 4. Synthesis: How TaskOS Challenges Industry Patterns
Instead of building yet another dark-gray OpenTelemetry table clone, TaskOS unites **local-first SQLite + DAG-Merkle verification** (stronger guarantees than typical trace viewers) with a **tactile Riot Stage + Buku Gambar 24 Crayon world** so developers, teams, and newcomers immediately grasp concurrency, file ownership, and proof completion in seconds.
