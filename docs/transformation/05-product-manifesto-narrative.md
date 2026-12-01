# 05 — Product Manifesto & Narrative

## 1. Product Vision & Philosophy
**One-liner:** *Mewarnai di dalam garis. Satu binary lokal, 24 coding agent akur, nol coretan nyasar.*

Running multiple coding agents on one repository usually resembles handing 24 kindergarteners one marker box with zero rules: overlapping edits, sleeping agents holding locks, and hallucinated *"I'm done!"* reports while tests fail. TaskOS turns chaos into a well-run sketchbook studio—keeping every developer in the teacher seat (**Wali Kelas**) while enforcing hard mathematical boundaries underneath.

## 2. Brand Voice & Tone
- **Absurd-Lucu-Funky Gen-Z Beradab:** Playful, warm, vivid, never rude, never obscures real system errors or cryptographic proofs.
- **Accessible Across Skill Levels:** Both a non-technical reviewer and a staff kernel engineer immediately understand *"Bagikan Crayon -> Cek Garis Batas -> Stempel Bintang 100"* without sacrificing technical inspectability (`taskUrn`, `envelope_sha256`, `verifyCommands`).

## 3. Unified Vocabulary Map (Technical <-> Crayon World)
| Engineering Concept | TaskOS Crayon Term | Where Used |
|---|---|---|
| Repository / Workspace | **Kelas** | Header selector (`KELAS`), Workspace Atlas (`Peta Sekolah & Kelas`) |
| Plan Bundle (`.plan/<id>`) | **Buku Gambar** | Header selector (`BUKU GAMBAR`), Progress banner, CLI `init` |
| Task Lifecycle Lanes | **Siap Diwarnai -> Lagi Dipegang -> Dicek Bu Guru -> Stempel Bintang 100** | `FlowBoard.tsx` (`flowLanes.ts`) |
| Strict Write-Ownership | **Mewarnai di Dalam Garis** | `CrayonTour.tsx`, `riot-graph.ts`, `README.md`, CLI `--help` |
| DAG-Merkle Proof Seal | **Stempel Bintang 100** | `ProofChainView.tsx`, `FlowBoard.tsx`, `riot-renderer.ts` |
| Stale Lease Expiry | **Crayon Ketiduran / Ngantuk** | `OperationsShell.tsx`, `CommandPalette.tsx`, `CommandView.tsx` |
| Episodic Pitfalls DB | **Laci Ingatan & Jebakan** | `MemoryEpisodesPanel.tsx`, `ProofsAndConnectView.tsx` |
| Governance Constraints | **Tata Tertib Kelas** | `GovernanceView.tsx` |
| Preflight Impact Gate | **Cek Rautan** | `src/cli-preflight.ts`, `src/cli-help.ts` |
| Autonomous Dispatch | **Bagi Crayon (Autopilot)** | `src/runner/autopilot.ts` |
