# 🖍️ TaskOS — Buku Gambar 24 Crayon (`@moonwitness/plan-taskos`)

[![Version](https://img.shields.io/badge/version-1.0.0-ff2a6d?style=flat-square)](./package.json)
[![License: ISC](https://img.shields.io/badge/license-ISC-05d9e8?style=flat-square)](./LICENSE)
[![Runtime](https://img.shields.io/badge/node-%3E%3D24%20%7C%20bun%201.4%2B-ffd319?style=flat-square)](./package.json)
[![Local First](https://img.shields.io/badge/100%25-local--first%20%7C%20zero--CDN-00ff9f?style=flat-square)](#kenapa-buku-gambar-24-crayon)

**Mewarnai di dalam garis. Satu file `.exe`. Nol coretan nyasar ke kertas teman.**

> 📖 Baru mampir dan pengin tahu dongeng lengkapnya? Baca **[Buku Panduan Wali Kelas & Dongeng Kotak Crayon 24 Warna (`docs/CRAYON-STORY.md`)](./docs/CRAYON-STORY.md)**!

---

## 🎨 Kenapa "Buku Gambar 24 Crayon"?

Bayangin kamu jadi guru TK yang lagi jagain **24 anak kecil** (alias 24 AI coding agent di PC kamu) dikasih sekotak crayon 24 warna.

Kalau gak ada aturan, 5 menit kemudian:
- Si Merah nyoret-nyoret kertas punya Si Biru (**merge conflict**),
- Si Kuning ketiduran sambil meluk spidol (**stale lease**),
- Si Hijau teriak *"Bu Guru udah selesai!"* padahal gambarnya masih keluar garis (**test masih merah**).

**TaskOS (`@moonwitness/plan-taskos`)** adalah **Buku Gambar Raksasa** (Cognitive WorkGraph OS) yang bikin semua agen itu tertib, ceria, dan terverifikasi—dalam satu binary lokal tanpa Docker, tanpa cloud, dan tanpa drama:

- **📄 Halaman Buku Gambar (`Plan & Waves`):** Tugas besar dipecah jadi halaman kecil 1–3 file di **SQLite Brain** lokal.
- **🖍️ Mewarnai di Dalam Garis (`Strict Write-Ownership`):** Satu file cuma boleh diwarnai satu agen. Agen lain dilarang ikut coret-coret.
- **⭐ Stempel Bintang 100 (`DAG-Merkle Proofs`):** Selesai itu dibuktikan lewat verifikasi biner + segel kriptografis, bukan modal *"percaya aja, Bu."*
- **🎪 Panggung Pameran Ala Persona-5 (`Riot Observatory Stage`):** Pantau **Radar 24 Coding Agent** secara real-time, turunkan **Boss HP**, buka **`⌘K` Command Palette**, cek **Universal Task Inspector**, dan rayakan momen **All-Out Attack `CLASH!!`** pas satu wave tuntas!

---

## ⚡ 30-Second Quickstart (Langsung Buka Buku Gambar)

### Jalur 1 — Paling Santai (Tanpa Install)
```bash
npx @moonwitness/plan-taskos serve --open
```

### Jalur 2 — Pakai Single Binary (`.exe` / Native CLI)
```bash
# 1. Absen semua repo, IDE, & asisten lokal (Magpie AI) di PC kamu
plan-taskos setup

# 2. Buka panggung Riot Observatory di browser
plan-taskos serve --open
```

### Jalur 3 — Mulai Halaman Pertama & Lepas Agen
```bash
# Buka halaman buku gambar baru
plan-taskos init gambar-pertama --title "Beresin Fitur X"

# Cek rautan & garis batas sebelum mulai
plan-taskos preflight

# Simulasi bagi-bagi crayon otomatis (aman, gak ngerubah file)
plan-taskos autopilot --dry-run

# Atau jalankan loop agen secara manual
plan-taskos next --claim --agent <runtime> --session <id>
plan-taskos verify <task-code>
plan-taskos complete <task-code> --session <id> --commit
```

---

## 🧰 Isi Kotak Crayon v1.0 (Feature Matrix)

| Fitur | Versi Bahasa Anak TK | Versi Bahasa Engineer |
|---|---|---|
| **Buku Gambar Lokal** | Semua halaman disimpan rapi di laci meja | Local SQLite Brain (`.plan/.brain/taskos.sqlite`), 100% local-first |
| **Mewarnai di Dalam Garis** | 1 kertas = 1 anak, dilarang rebutan spidol | Strict write-ownership isolation + claim-time baseline dirty-file capture |
| **Stempel Bintang 100** | Baru dikasih bintang kalau gambarnya beneran lulus cek | Runnable verification gates + DAG-Merkle proof-carrying completion |
| **Radar 24 Crayon** | Absensi real-time 24 agen dari berbagai IDE/CLI | 24-agent telemetry v2 + `POST /api/agents/sync` + event-driven SSE push |
| **Panggung `CLASH!!`** | Bel pameran bunyi tiap tugas kelar | Persona-5 Riot Observatory Stage, Unified Riot Design System, Boss HP |
| **Kaca Pembesar & `⌘K`** | Cari halaman atau agen dalam 1 detik | `⌘K` Command Palette, URL State Sync, & Universal Task Inspector |
| **Cek Rautan & Bagi Crayon** | Cek kesiapan kelas & bagi tugas otomatis | `plan-taskos preflight` & `plan-taskos autopilot` |
| **Telepon ke IDE** | Agen di IDE bisa langsung lapor ke papan tulis | Stdio JSON-RPC MCP Server (`plan-taskos mcp`) |
| **Asisten Wali Kelas** | Tanya kabar kelas ke AI lokal (opsional) | Auto-connect Magpie AI (`http://127.0.0.1:3425/v1`) via `plan-taskos ask` |

---

## 📋 CLI Cheat Sheet

### 1. Mulai Dari Sini (Onboarding & Panggung)
| Command | Fungsi |
|---|---|
| `setup [--port 4550] [--dry-run] [--uninstall] [--no-service]` | Absen repo OS, cek Magpie AI, sync skill, tulis config MCP, pasang autostart, nyalakan Observatory |
| `serve [--port 4550] [--daemon] [--if-not-running] [--open]` | Nyalakan Realtime Riot Observatory UI + SSE + 24-Agent Telemetry |
| `service [install\|uninstall\|status\|start\|stop\|print-systemd]` | Atur autostart Windows (`ONLOGON` / `HKCU Run`) atau Linux `systemd --user` |
| `registry [list\|scan]` | Daftar atau scan ulang folder `repo*`, `.git/`, `.plan/` ke `~/.plan-taskos/registry.json` |
| `doctor` | Cek kesehatan bundle, integritas SQLite, rantai proof, dan lease yang ketiduran |

### 2. Buka Halaman & Susun Gambar (Authoring)
| Command | Fungsi |
|---|---|
| `init <plan-id> --title <t>` | Buat buku gambar (`.plan/<id>/`) baru |
| `wave add <plan-id> --id <W> --title <t>` | Tambah bab/wave JSON + spec Markdown |
| `task add <plan-id> --wave <W> --code <C> ...` | Tambah mikro-tugas tervalidasi skema + spec 1:1 |
| `compile-spec [plan-id] --from <blueprint.json>` | Compile blueprint JSON ringkas jadi bundle siap jalan |
| `lint [plan-id]` / `reindex` / `dag [plan-id]` | Validasi skema & garis batas, bangun ulang SQLite, hitung Critical Path |

### 3. Mewarnai & Stempel Bintang (Execution & Automation)
| Command | Fungsi |
|---|---|
| `preflight` | Cek rautan & kesiapan workspace/repo sebelum agen dilepas |
| `autopilot [--dry-run]` | Bagi-bagi crayon & jalankan gelombang tugas secara otomatis |
| `status [plan-id]` / `next [plan-id] [--claim]` | Lihat progres wave & ambil mikro-brief O(1) dengan lease eksklusif |
| `claim` / `verify` / `complete [--commit]` / `fail` / `block` | Siklus lengkap: pegang kertas → cek hasil → segel Stempel Bintang 100 |
| `recall <query>` / `impact <file-or-urn>` | Cari memori BM25 & cek radius dampak 2-hop sebelum ngedit |

### 4. Radar Kelas, Swarm & MCP
| Command | Fungsi |
|---|---|
| `heartbeat <task> --agent <id>` / `lease [list\|reap]` / `watch` | Detak jantung agen, bangunin agen ketiduran, & pantau live di terminal |
| `export-swarm [plan-id] --wave <W>` | Keluarkan brief paralel yang gak saling tabrakan per capability tier |
| `ask <question> [--mode diagnose\|dispatch\|health\|ask]` | Tanya asisten AI lokal soal progres & blocker |
| `mcp [--allow-write]` | Jalankan stdio JSON-RPC MCP server untuk IDE/agent |
| `sync [--target md\|taskos\|docs\|github\|orm]` / `reconcile <plan-id>` | Sinkronisasi proyeksi & cek drift secara read-only |

---

## 📸 Galeri Pameran Visual (`v1.0.0`)

| Panggung Pameran Riot (`?tab=riot`) | Meja Kerja 4 Lajur (`?tab=flow`) |
|---|---|
| ![Pameran Riot TaskOS Buku Gambar 24 Crayon](./docs/media/crayon-riot-stage.png) | ![Meja Kerja 4 Lajur TaskOS Buku Gambar 24 Crayon](./docs/media/crayon-flow-board.png) |

---

## ⚙️ Konfigurasi & Build (Untuk Developer)

| File / Env | Kegunaan |
|---|---|
| `.plan/<id>/manifest.json` | Kebijakan eksekusi, capability tiers (`fast\|standard\|deep\|human`), routing model, indeks wave |
| `.plan/<id>/waves/W{n}.json` & `specs/W{n}.md` | IR tugas 6-plane berpasangan 1:1 dengan spec Markdown |
| `~/.plan-taskos/registry.json` | Daftar workspace hasil auto-discovery OS |
| `TASKOS_AI_BASE_URL` / `TASKOS_AI_MODEL` / `TASKOS_AI_API_KEY` | Override endpoint AI lokal (default: `http://127.0.0.1:3425/v1`, `group/never-stuck`, `magpie`) |

```bash
# Build UI, compile TypeScript, & jalankan semua test
bun run ui:build
bun run build
bun run test

# Compile single-file native binary Windows (.bin/plan-taskos.exe)
bun run build:bin
```

---

## ❓ FAQ (Tanya Jawab Kocak-Beradab)

**Q: Kenapa tampilannya meriah banget kayak Persona-5 + Buku Gambar TK?**
A: Karena dashboard abu-abu polos bikin ngantuk pas lagi ngejar deadline bareng 24 agen. Engineering-nya tetap saklek (SQLite, DAG-Merkle, write-ownership), tapi ngeliatinnya gak bikin darah tinggi.

**Q: Wajib pakai cloud, Docker, atau API berbayar?**
A: Nggak sama sekali. Semua jalan 100% lokal di PC kamu, zero-CDN, vendor-neutral. Asisten AI lokal (Magpie/Ollama) juga opsional—kalau lagi istirahat, semua fitur inti tetap gaspol.

**Q: Agen saya agak bandel, suka iseng ngedit file tetangga. Aman gak?**
A: Aman! Ada **strict write-ownership** ("mewarnai di dalam garis") plus *claim-time baseline dirty-file capture*. Kalau ada yang nyoba nyoret file di luar jatahnya, langsung ditegur sopan sebelum commit.

**Q: Harus jago ngoding atau install Node & Bun dulu?**
A: Nggak harus! Kalau cuma mau pakai, tinggal comot single-binary `.exe`, **double-click** langsung kebuka Pameran Riot di browser (atau jalanin `plan-taskos setup` sekali). Node 24+ / Bun cuma dibutuhin kalau kamu mau ikut ngembangin atau build dari source.

**Q: Skill agent otomatis kesinkron ke mana?**
A: Saat instalasi via `scripts/install-cli.ps1` atau `plan-taskos setup`, skill otomatis tersinkron ke `~/.gemini/config/skills/plan-taskos` dan `~/.agents/skills/plan-taskos`.
