# INFORMATION_ARCHITECTURE — Sitemap, Grouping & Navigation Model

## 1. Primary Sitemap (`TabId` Union)
Every route syncs bidirectionally with URL query parameters (`?tab=<TabId>`):

```mermaid
flowchart TD
  App["TaskOS Observatory (`/` or `/?tab=...`)"]
  App --> Observe["Group: Observe (5)"]
  App --> Act["Group: Act (3)"]
  App --> Verify["Group: Verify (4)"]
  App --> Explore["Group: Explore (4)"]

  Observe --> flow["/ ?tab=flow — Meja Kerja (Flow) [Default]"]
  Observe --> riot["/ ?tab=riot — Pameran Riot [CLI Quick-Launch Default]"]
  Observe --> timeline["/ ?tab=timeline — Jejak Gambar"]
  Observe --> radar["/ ?tab=radar — Absen 24 Crayon"]
  Observe --> atlas["/ ?tab=workspace-atlas — Peta Sekolah"]

  Act --> cmd["/ ?tab=command — Papan Piket"]
  Act --> swarm["/ ?tab=swarm — Kelas Swarm"]
  Act --> ops["/ ?tab=operations — Pinjam Crayon"]

  Verify --> wg["/ ?tab=workgraph — Peta Garis"]
  Verify --> pc["/ ?tab=proof-chain — Rantai Stempel"]
  Verify --> rec["/ ?tab=reconciliation — Cek Ulang"]
  Verify --> gov["/ ?tab=governance — Tata Tertib"]

  Explore --> intel["/ ?tab=intel — Buku Pintar"]
  Explore --> conn["/ ?tab=connect — Sambung Agen"]
  Explore --> mem["/ ?tab=memory — Laci Ingatan"]
  Explore --> foc["/ ?tab=focus — Mode Fokus"]
```

## 2. Global Navigation Mechanisms
1. **Slanted Persona-5 Group Bar (`TabNav.tsx`):** Preserves stable machine group labels (`Observe`, `Act`, `Verify`, `Explore`) while showing localized Crayon tab titles and live `(activeSwarmMembers)` badge on `Kelas Swarm`.
2. **Command Palette (`⌘K` / `Ctrl+K`):** Bilingual instant search across all 16 tabs, task codes, owned files, workspaces, and 4 global actions (`Absen OS`, `Rapihin Index`, `Sapu Crayon Nganggur`, `Mode Fokus`).
3. **Header Controls (`HeaderControls.tsx`):** Scopes every view dynamically by `KELAS` (workspace path or `ALL WORKSPACES`) and `BUKU GAMBAR` (plan ID or `ALL PLANS`).
