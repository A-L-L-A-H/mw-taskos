<div align="center">

# 🖍️ TaskOS — Buku Gambar 24 Crayon

**`@moonwitness/plan-taskos`** · Cognitive WorkGraph OS untuk 24 AI coding agent di satu mesin

[![Release](https://img.shields.io/badge/release-v1.3.0-ff2a6d?style=flat-square)](../../releases)
[![License: ISC](https://img.shields.io/badge/license-ISC-05d9e8?style=flat-square)](./LICENSE)
[![Runtime](https://img.shields.io/badge/node-%E2%89%A524%20%7C%20bun%201.4.5-ffd319?style=flat-square)](./package.json)
[![Tests](https://img.shields.io/badge/tests-Vitest-00ff9f?style=flat-square)](./tests)
[![Local First](https://img.shields.io/badge/100%25%20local--first-zero--CDN-00ff9f?style=flat-square)](#-kenapa-buku-gambar-24-crayon)
[![Platform](https://img.shields.io/badge/CI-ubuntu%20%2B%20windows-c084fc?style=flat-square)](./.github/workflows/ci.yml)

**Mewarnai di dalam garis. Satu binary. Nol coretan nyasar ke kertas teman.**

</div>

---

## 🎨 Kenapa "Buku Gambar 24 Crayon"?

Bayangkan kamu jadi wali kelas TK yang menjaga **24 anak** (alias 24 AI coding agent di PC kamu) — masing-masing pegang crayon sendiri.

Tanpa aturan, lima menit kemudian:

- 🔴 Si Merah nyoret kertas punya Si Biru → **merge conflict**
- 🟡 Si Kuning ketiduran sambil meluk spidol → **stale lease**
- 🟢 Si Hijau teriak *"Bu Guru, udah selesai!"* padahal gambarnya masih keluar garis → **test merah, klaim hijau**

**TaskOS** adalah **buku gambar raksasa** yang membuat semua agen itu tertib, ceria, dan **terbukti** selesai — lewat satu proses lokal tanpa Docker, tanpa cloud, tanpa drama.

> 📖 Mau versi dongeng lengkapnya? Baca **[Buku Panduan Wali Kelas (`docs/CRAYON-STORY.md`)](./docs/CRAYON-STORY.md)**.

---

## 📸 Galeri Observatory

| Dark · Meja Kerja (`flow`) | Light · Buku Gambar |
|---|---|
| ![Observatory dark theme with live metrics, ticker and 4-lane flow board](./docs/media/crayon-flow-board.png) | ![Observatory light theme](./docs/media/crayon-buku-gambar.png) |

| Activity View (`?tab=riot`) | Mobile 390×844 |
|---|---|
| ![Activity View stage with HUD, ticker and stamp panel](./docs/media/crayon-riot-stage.png) | ![Mobile layout](./docs/media/crayon-mobile.png) |

Semua screenshot diambil dari build aktual di `http://127.0.0.1:4550` (1600×1000 dan 390×844) — bukan mockup. Data uji: 1 buku, 43 kelas, 16 tugas.

---

## ⚡ Quickstart

### Jalur 1 — Dari source (paling akurat untuk versi ini)

```bash
git clone https://github.com/A-L-L-A-H/mw-taskos.git
cd mw-taskos

bun install
bun run ui:build     # build React UI → embed ke binary
bun run build        # sync schema + UI, compile TypeScript

node dist/cli.js serve --open
# → http://127.0.0.1:4550
```

### Jalur 2 — Single binary (tanpa Node runtime)

```bash
bun run build:bin              # .bin/plan-taskos.exe (host saat ini)
bun run build:bin:all          # win-x64, linux-x64, darwin-arm64, darwin-x64 + checksums

.bin/plan-taskos.exe setup     # scan repo, AI lokal, skill, MCP config, autostart
.bin/plan-taskos.exe serve --open
```

### Jalur 3 — Alur kerja satu halaman

```bash
plan-taskos init <plan-id> --title "<title>"
plan-taskos wave add <plan-id> --id W1 --title "<title>"
plan-taskos task add <plan-id> --wave W1 --code <CODE> ...

plan-taskos preflight                    # cek blast radius sebelum agen dilepas
plan-taskos autopilot --dry-run          # simulasi pembagian crayon
plan-taskos next --claim --agent <runtime> --session <id>
plan-taskos verify W1-01
plan-taskos complete W1-01 --session <id> --commit
```

### Jalur 4 — Docker Compose (Deployment Siap Pakai)

```bash
cp .env.example .env
docker compose up -d
# → Buka http://127.0.0.1:4550
```
Panduan deployment dan arsitektur lengkap:
- 🐳 **[Dokumentasi Docker & Compose](./docs/deployment/DOCKER.md)**
- 🚀 **[Pipeline CI/CD & Automated Release](./docs/deployment/CICD.md)**

> [!NOTE]
> `npx @moonwitness/plan-taskos` **belum tersedia** — paket belum dipublikasikan ke npm registry (404). Gunakan dua jalur di atas sampai publish pertama selesai. Lihat [Known gaps](#-status--known-gaps).

> [!IMPORTANT]
> Coding agent wajib membaca [AGENTS.md](./AGENTS.md) sebelum mengedit repo ini: struktur kode, perintah wajib, dan aturan kepemilikan file.

---

## 🧠 Empat Pilar

```mermaid
flowchart LR
    A["📄 Plan &amp; Waves<br/>SQLite Brain"] --> B["🖍️ Strict Write-Ownership<br/>1 file = 1 agent"]
    B --> C["✅ Verification Gates<br/>runnable checks"]
    C --> D["⭐ DAG-Merkle Proofs<br/>sealed completion"]
    D --> A
```

| Pilar | Bahasa anak TK | Bahasa engineer |
|---|---|---|
| **Buku Gambar Lokal** | Semua halaman disimpan di laci meja | `.plan/<id>/` bundle + SQLite Brain (`.plan/.brain/taskos.sqlite`), 100% local-first |
| **Mewarnai di Dalam Garis** | 1 kertas = 1 anak, dilarang rebutan | Strict write-ownership isolation + claim-time baseline dirty-file capture + `scope-gate` |
| **Stempel Bintang 100** | Bintang cuma keluar kalau lulus cek | Runnable verification gates + DAG-Merkle proof-carrying completion |
| **Radar 24 Crayon** | Absensi real-time 24 agen | Agent telemetry v2, `POST /api/agents/sync`, SSE push via `/api/stream` |

**Storage bersifat pluggable:** SQLite (default, zero-config), Cloudflare D1, dan Turso/libSQL — semuanya lewat satu interface `StorageAdapter` yang sama.

---

## 🖥️ Observatory — 6 Workspace

UI React 19 + Vite, di-*embed* langsung ke dalam binary (tidak ada folder `dist/` yang harus dikirim).

| Workspace | Isi |
|---|---|
| `flow` | Flow Studio + p5.js Live Flow Studio |
| `command` | Workboard |
| `swarm` | Fleet & Swarm |
| `operations` | Leases & Watchdog |
| `reconciliation` | Proofs & Sync |
| `memory` | Workspaces & Brain |

### Yang benar-benar jalan di UI

- **FlowBoard 4 lajur** — `Siap Diwarnai` → `Lagi Dipegang` → `Dicek Bu Guru` → `Stempel Bintang 100`, responsif 4 → 2 → 1 kolom (`1120px` / `720px`).
- **Tema**: `Light` (kertas Buku Gambar), `Dark` (Riot neon), `High contrast` — plus density `Comfort` / `Compact`, tersimpan di `localStorage`.
- **`⌘K` Command Palette**, Universal Task Inspector, URL state sync, dan SSE live ticker.
- **Aksesibilitas**: skip-link, `aria-live` untuk ticker, focus ring eksplisit, `prefers-reduced-motion` dihormati.

---

## 📋 CLI Cheat Sheet

Semua perintah di bawah diverifikasi dari `plan-taskos --help` pada build saat ini.

### 1 · Mulai dari sini

| Command | Fungsi |
|---|---|
| `setup [--port 4550] [--dry-run] [--uninstall] [--no-service]` | Scan repo, cek AI lokal, sync skill, tulis config MCP, pasang autostart |
| `serve [--port 4550] [--daemon] [--if-not-running] [--open]` | Nyalakan Observatory + SSE + telemetry |
| `init <plan-id> --title <t>` | Buat bundle `.plan/<id>/` baru |
| `status [plan-id]` | Progres, lease, dan tugas siap garap |
| `doctor` | Kesehatan brain, proof chain, DAG, lease basi |

### 2 · Menyusun & mengeksekusi

| Command | Fungsi |
|---|---|
| `wave add <plan-id> --id <W> --title <t>` | Tambah wave JSON + spec Markdown |
| `task add <plan-id> --wave <W> --code <C> ...` | Tambah mikro-tugas tervalidasi skema |
| `compile-spec [plan-id] --from <blueprint.json>` | Rakit blueprint jadi bundle utuh |
| `lint` / `reindex` / `dag [plan-id]` | Validasi skema, rebuild SQLite, hitung critical path |
| `preflight [files...] [--strict]` | Blast radius + jebakan historis sebelum ngedit |
| `next [plan-id] [--claim]` | Ambil satu tugas siap garap (O(1) micro-brief) |
| `claim` / `verify` / `complete [--commit]` / `fail` / `block` | Siklus penuh: pegang → cek → segel |
| `impact <file-or-urn>` | Efek domino 2-hop |
| `recall <query>` | Hybrid BM25 + graph recall dari Laci Ingatan |

### 3 · Swarm & AI

| Command | Fungsi |
|---|---|
| `autopilot [plan-id] [--dry-run]` | Bagi crayon otomatis tanpa tabrakan |
| `swarm <title\|add\|post\|read\|wait\|status\|model\|thread\|monitor\|kill\|runtimes>` | Panggung multi-agent universal |
| `export-swarm [plan-id] [--wave W1] [--max-parallel 4]` | Ekspor brief paralel per capability tier |
| `watch [plan-id] [--once]` | Pantau DAG + agen live di terminal |
| `ask <question> [--mode <m>]` | Tanya asisten AI lokal (Magpie `127.0.0.1:3425/v1`) |
| `heartbeat` / `lease [list\|reap]` | Detak jantung agen & reaper lease basi |
| `mcp [--allow-write]` | Stdio JSON-RPC MCP server untuk IDE |

### 4 · Rapihin meja

| Command | Fungsi |
|---|---|
| `service [install\|uninstall\|status\|start\|stop\|print-systemd]` | Autostart Windows (`HKCU Run`) / Linux `systemd --user` |
| `registry [list\|scan]` | Kelola `~/.plan-taskos/registry.json` |
| `sleep` | Konsolidasi memori episodik |
| `sync [--target md\|taskos\|docs\|github\|orm] [--check]` | Sinkronisasi proyeksi split-authority |
| `reconcile [plan-id] [--target local,taskos] [--json]` | Audit read-only authority vs proyeksi |
| `intake --github-issue <path>` | Ubah GitHub issue JSON jadi draf tugas |
| `verify-workspace [plan-id] [--strict] [--json]` | Verifikasi lintas repo: drift, plan, lease, brain |

Global flags: `--json`, `--plan <id>`, `--repo <path>`, `--check`, `--apply`.

---

## 🔌 MCP Server (42 tools)

`plan-taskos mcp` menjalankan stdio JSON-RPC server. Default read-only; tambahkan `--allow-write` untuk operasi mutasi.

| Grup | Tools |
|---|---|
| **Plan** (18) | `plan_list` · `plan_query` · `plan_dag` · `plan_next` · `plan_recall` · `plan_impact` · `plan_graph` · `plan_reconcile` · `plan_resolve` · `plan_lint_fix` · `agent_fleet` · `plan_claim` · `plan_verify` · `plan_complete` · `plan_fail` · `plan_escalate` · `plan_sleep` · `plan_sync` |
| **Swarm** (10) | `swarm_status` · `swarm_read` · `swarm_title` · `swarm_add` · `swarm_post` · `swarm_wait` · `swarm_model` · `swarm_thread` · `swarm_monitor` · `swarm_kill` |
| **Mesh** (7) | `mesh_announce` · `mesh_who` · `mesh_post` · `mesh_read` · `mesh_wait` · `mesh_push_register` · `mesh_push_list` |
| **Magpie** (7) | `swarm_agent_run` · `swarm_subswarm` · `swarm_audit_diff` · `swarm_job_status` · `swarm_job_wait` · `swarm_job_cancel` · `swarm_models` |

Selain 41 core tool di atas, `stdio-server.ts` dan HTTP `/mcp` juga mendaftarkan 31 tool **Rocksoul** terintegrasi (`ecosystem.*`, `mw_*.*`, riset web/dokumen, Google Workspace, serta verifier epistemik `nexus`/`corpus`/`lore`) — total **72 tool** sesuai [`skill/mcp-manifest.json`](./skill/mcp-manifest.json).

---

## 🌐 HTTP API (Observatory)

Server default di `127.0.0.1:4550` dan hanya mengikat loopback. Mutasi HTTP memerlukan header `X-TaskOS-Token` (token lokal dari meta tag HTML / file token), bukan kredensial cloud — lihat ADR-005.

| Endpoint | Method | Kegunaan |
|---|---|---|
| `/api/snapshot` | GET | Snapshot agregat semua workspace (dipakai UI saat load) |
| `/api/stream` | GET (SSE) | Push event real-time: delta snapshot, agent, swarm |
| `/api/agents/sync` | POST | Telemetry agent (v2) — dipakai adapter eksternal |
| `/api/heartbeat` | POST | Detak jantung agen |
| `/api/leases/reap` | POST | Bersihkan lease basi |
| `/api/registry` · `/api/registry/scan` · `/api/registry/select` | GET/POST | Kelola workspace terdaftar |
| `/api/plans/init` · `/api/plans/:id/reindex` | POST | Authoring dari UI |
| `/api/graph` · `/api/impact` · `/api/proofs` · `/api/memory/pitfalls` | GET | Detail graph, blast radius, proof chain, memori |
| `/api/reconciliation` · `/api/policy` | GET | Drift & kebijakan eksekusi |
| `/api/automation/status` · `/api/automation/run` | GET/POST | Autopilot dari UI |
| `/api/ai/status` · `/api/ai/analyze` | GET/POST | Asisten AI lokal |
| `/api/artifacts` | GET | Artefak & media |
| `/api/swarm/*` | GET/POST | Session, member, message, model switch |

> [!TIP]
> `/api/snapshot` mengagregasi **semua** workspace terdaftar. Di mesin dengan 40+ workspace, cold fetch bisa memakan beberapa detik; UI memakai SSE untuk pembaruan berikutnya sehingga hanya load pertama yang berat.

---

## 🏗️ Arsitektur

```mermaid
flowchart TB
    subgraph CLI["CLI · dist/cli.js"]
        C1["authoring<br/>init · wave · task · compile-spec"]
        C2["execution<br/>next · claim · verify · complete"]
        C3["ops<br/>serve · setup · doctor · service"]
    end

    subgraph CORE["Core"]
        L["loader<br/>legacy + v2"]
        V["validator · lint · spec-parity"]
        DAG["dag · disjoint-prover"]
        P["proof-runner · DAG-Merkle"]
    end

    subgraph BRAIN["Brain (pluggable)"]
        S1["SQLite"]
        S2["D1"]
        S3["Turso / libSQL"]
        KG["knowledge graph · episodic memory · hybrid recall"]
    end

    subgraph EDGE["Interfaces"]
        MCP["stdio MCP server<br/>41 core + 31 Rocksoul tools"]
        HTTP["Observatory HTTP + SSE"]
        UI["React UI (embedded)"]
        GH["GitHub adapter<br/>issue poller · intake"]
    end

    CLI --> CORE --> BRAIN
    CORE --> EDGE
    UI --> HTTP
    HTTP --> BRAIN
    MCP --> CORE
    GH --> CORE
```

<details>
<summary><b>Layout repo</b></summary>

```text
src/
  cli*.ts              # entrypoint + perintah (authoring, exec, ops, swarm, setup)
  core/                # loader, validator, policy, dag, proof validation, urn
  runner/              # lease-manager, scope-gate, verifier, proof-runner, autopilot
  brain/               # storage adapters (sqlite/d1/turso), KG, episodic memory, merkle-dag
  server/              # Observatory HTTP, SSE, discovery, service-manager
  swarm/               # session/member/message manager, runtime spawner, telemetry
  adapters/            # docs, github, orm-http, plan-md, swarm, taskos-v2, telemetry
  mcp/                 # stdio JSON-RPC server + tool registry
ui/                    # React 19 + Vite (di-embed ke src/server/generated/embedded-ui.ts)
schemas/               # JSON Schema: manifest, wave, document, proof
tests/ test/           # Vitest suites (test/vitest.config.ts)
docs/                  # arsitektur, API, desain, release, transformasi
```

</details>

---

## ⚙️ Konfigurasi

| File / Env | Kegunaan |
|---|---|
| `.plan/<id>/manifest.json` | Kebijakan eksekusi, capability tier (`fast\|standard\|deep\|human`), routing model, indeks wave |
| `.plan/<id>/waves/W{n}.json` + `specs/W{n}.md` | IR 6-plane, berpasangan 1:1 dengan spec Markdown |
| `~/.plan-taskos/registry.json` | Daftar workspace hasil auto-discovery |
| `TASKOS_AI_BASE_URL` | Endpoint AI lokal (default `http://127.0.0.1:3425/v1`) |
| `TASKOS_AI_MODEL` | Model default (`group/never-stuck`) |
| `TASKOS_AI_API_KEY` | Kunci opsional (default `magpie`) |

Semua opsional — fitur inti tetap jalan tanpa AI lokal.

---

## 🛠️ Development

```bash
bun install
bun run ui:build      # build UI + sync ke embedded-ui.ts
bun run build         # sync schema & UI, lalu tsc
bun run typecheck     # tsc --noEmit -p tsconfig.check.json
bun run test          # typecheck + vitest (test/vitest.config.ts)
bun run verify:smoke  # smoke test + benchmark
```

**CI** (`.github/workflows/ci.yml`) berjalan di `ubuntu-24.04` **dan** `windows-latest`:

1. `commitlint` — Conventional Commits, hanya untuk PR / `dev`
2. `verify` — `bun run verify:all` (typecheck, lint, format check, build, test, verify:smoke, check-pinned-actions, check-release-state, check-doc-contracts)
3. `security` — gitleaks (pinned 8.30.1 + checksum) di seluruh history, lalu `bun audit --audit-level high`

Alur rilis: PR ke `dev` → `promote.yml` ke `main` → `release.yml` (release-please + artefak binary multi-platform).

---

## 📊 Status & Known Gaps

Jujur, tanpa bungkus kado:

| Item | Status |
|---|---|
| Test suite | ✅ Vitest suite dikonfigurasi di `test/vitest.config.ts` (jalankan `bun run test`) |
| Observatory UI | ✅ 6 workspace, FlowBoard + p5.js Live Flow Studio, 3 tema, responsif 1920 → 375 |
| MCP server | ✅ 42 tool (18 plan + 10 swarm + 7 mesh + 7 Magpie) + 31 Rocksoul (total 73 stdio/HTTP) |
| Storage adapter | ✅ SQLite (default), D1, Turso |
| npm publish | ⚠️ Siap untuk publish (`publishConfig.access=public`, `prepublishOnly` tersedia) namun **belum dirilis** ke npm registry (`E404` pada `npx @moonwitness/plan-taskos`). Instal dari source atau gunakan single binary sampai publish pertama selesai. Lihat [Known gaps](#-status--known-gaps). |
| `package.json` version | ✅ `1.3.0` (selaras dengan release manifest, `src/core/version.ts`, dan tag `v1.3.0`) |
| `/api/snapshot` cold load | ⚠️ ~4–8 s pada workspace besar; sudah dimitigasi SSE setelah load pertama |
| Ekosistem | ✅ 3 domain: TaskOS (control plane), A-L-L-A-H (portal/konten), MoonWitness (corpus/identitas/riset). WorkGraph v2 + sinkronisasi I1–I6. |
| Modul lokal | ✅ `src/mesh/`, `src/reconciliation/`, dan `src/sync/` sebagai authority boundary lintas workspace. |

Roadmap dan audit lengkap ada di [`docs/release/`](./docs/release) dan [`docs/product/`](./docs/product).

---

## 📚 Dokumentasi

| Mulai dari | Isi |
|---|---|
| [`docs/INDEX.md`](./docs/INDEX.md) | **Indeks kanonis** — satu dokumen resmi per topik |
| [`docs/CRAYON-STORY.md`](./docs/CRAYON-STORY.md) | Dongeng & filosofi produk |
| [`docs/architecture/SYSTEM_ARCHITECTURE.md`](./docs/architecture/SYSTEM_ARCHITECTURE.md) | Arsitektur sistem, data flow, ERD |
| [`docs/api/API_REFERENCE.md`](./docs/api/API_REFERENCE.md) | Referensi HTTP API + `openapi.yaml` |
| [`docs/identity/DESIGN_SYSTEM.md`](./docs/identity/DESIGN_SYSTEM.md) | Token, warna, tipografi, motion |
| [`docs/release/OPERATIONS_RUNBOOK.md`](./docs/release/OPERATIONS_RUNBOOK.md) | Runbook operasional & recovery |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) · [`SECURITY.md`](./SECURITY.md) | Kontribusi & pelaporan keamanan |

---

## ❓ FAQ

**Q: Kenapa tampilannya se-meriah Persona-5 ketemu buku gambar TK?**  
A: Karena dashboard abu-abu bikin ngantuk pas ngejar deadline bareng 24 agen. Engineering-nya tetap saklek (SQLite, DAG-Merkle, write-ownership) — cuma tampilannya yang tidak bikin darah tinggi.

**Q: Wajib cloud, Docker, atau API berbayar?**  
A: Tidak. Semua jalan lokal, zero-CDN, vendor-neutral. AI lokal (Magpie/Ollama) opsional.

**Q: Agen saya suka iseng ngedit file tetangga. Aman?**  
A: Ada strict write-ownership + claim-time baseline dirty-file capture + `scope-gate`. Coretan di luar jatah ditolak sebelum commit.

**Q: Harus install Node & Bun?**  
A: Untuk memakai: cukup single binary. Untuk membangun: Node ≥ 24 dan Bun 1.4.5.

**Q: Skill agent disinkron ke mana saat `setup`?**  
A: Ke setiap agent yang terdeteksi, lewat tabel adapter: `~/.agents/skills/plan-taskos` (standar universal), `~/.gemini/config/skills/plan-taskos`, `~/.claude/skills/plan-taskos`, `~/.codex/skills/plan-taskos`, `~/.kiro/skills/plan-taskos`, `~/.qoder/skills/plan-taskos`, dan lainnya. Steering ditulis terpisah untuk Kiro, xkcode, Cursor, dan Windsurf.

---

<div align="center">

**ISC** · dibuat untuk tetap waras saat mengawal banyak agen sekaligus

</div>
