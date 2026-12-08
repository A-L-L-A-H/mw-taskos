# Dokumentasi TaskOS — Indeks Kanonis (@moonwitness/plan-taskos v1.3.0)

Halaman ini adalah **satu indeks kanonis** untuk seluruh dokumentasi repository `mw-taskos`.
Setiap topik memiliki **satu dokumen kanonis** yang ditetapkan di bawah.
Jika ada duplikasi, dokumen yang tercantum di sini yang menang; yang lain adalah historis/referensi.

---

## 📖 Dokumentasi Kanonis (Satu per Topik)

| Topik | Dokumen Kanonis | Deskripsi |
|---|---|---|
| **Produk & Filosofi** | [`docs/CRAYON-STORY.md`](./CRAYON-STORY.md) | Dongeng & filosofi produk "Buku Gambar 24 Crayon" |
| **Panduan Kontribusi** | [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Cara berkontribusi, konvensi commit, verifikasi |
| **Panduan Agen (AI)** | [`AGENTS.md`](../AGENTS.md) | Aturan kepemilikan file, perintah wajib, struktur repo |
| **Arsitektur Sistem** | [`docs/architecture/SYSTEM_ARCHITECTURE.md`](./architecture/SYSTEM_ARCHITECTURE.md) | Arsitektur, data flow, ERD |
| **Keamanan & Trust Boundary** | [`docs/architecture/SECURITY_ARCHITECTURE.md`](./architecture/SECURITY_ARCHITECTURE.md) | Threat model, mitigasi, manajemen rahasia |
| **Referensi HTTP API** | [`docs/api/API_REFERENCE.md`](./api/API_REFERENCE.md) | Endpoint Observatory + OpenAPI |
| **OpenAPI Contract** | [`docs/api/openapi.yaml`](./api/openapi.yaml) | Kontrak API mesin-baca |
| **Desain Sistem** | [`docs/identity/DESIGN_SYSTEM.md`](./identity/DESIGN_SYSTEM.md) | Token, warna, tipografi, motion |
| **Deployment Docker** | [`docs/deployment/DOCKER.md`](./deployment/DOCKER.md) | Docker & Compose, env vars, healthcheck |
| **Cloudflare Tunnel & Wildcard** | [`docs/TUNNEL_GUIDE.md`](./TUNNEL_GUIDE.md) | Named Tunnel, wildcard `<port>-rz`, CLI `tunnel`, auto-start Windows |
| **Pipeline CI/CD** | [`docs/deployment/CICD.md`](./deployment/CICD.md) | GitHub Actions, quality gates, rilis |
| **Runbook Operasional** | [`docs/release/OPERATIONS_RUNBOOK.md`](./release/OPERATIONS_RUNBOOK.md) | Operasi & pemulihan produksi |
| **Known Issues** | [`docs/release/KNOWN_ISSUES.md`](./release/KNOWN_ISSUES.md) | Risiko residual yang diterima, workarounds |
| **Siap Produksi** | [`docs/blueprint/PRODUCTION_READINESS.md`](./blueprint/PRODUCTION_READINESS.md) | Kes siap produksi |

---

## 🗂️ Suite Dokumen Referensial / Historis (Tidak Kanonis)

Suite berikut **tidak kanonis** — gunakan sebagai referensi historis saja. Dokumen kanonis per topik berada di tabel di atas.

| Suite | Lokasi | Status | Catatan |
|---|---|---|---|
| Blueprint | `docs/blueprint/*` | Referensi historis | `PRODUCTION_READINESS.md` di sini adalah kanonis untuk topik siap produksi; file lain di suite ini adalah arsitekturnya masa lalu |
| Transformasi | `docs/transformation/01..18` | Referensi historis | Roadmap transformasi versi awal; tidak lagi berubah |
| Identitas (duplikasi) | `docs/identity/*` | Referensi | `DESIGN_SYSTEM.md` di sini adalah kanonis untuk token desain |
| Produk | `docs/product/*` | Referensi historis | Spesifikasi produk versi awal |

> `docs/identity/DESIGN_SYSTEM.md` adalah dokumen kanonis untuk desain sistem. Jika ada berkas desain duplikat di `docs/blueprint/` atau `docs/product/`, gunakan yang di `docs/identity/`.

---

## 🖍️ Masalah Terkait Aset: `crayon-lockup-*.webp`

**Status:** Tertunda / tidak diperbaiki di repo ini.

`crayon-lockup-*.webp` adalah aset terkunci (lockup) yang tersembunyi di `@moonwitness/ui` (`PageHeader breadcrumbs`) dan berasal dari paket sibling `@moonwitness/assets` (`mw-design`, eksternal ke repository ini). Karena `mw-design` tidak dimodifikasi dalam repo `mw-taskos` ini, aset ini **dipatuhi sebagai-is** dan tidak dapat diperbaiki dari sini.

- **Dilacak di:** `docs/release/KNOWN_ISSUES.md` (item `KI-03` terkait dependensi sibling `mw-design`)
- **Workaround:** Jalankan `bun run ui:build` secara lokal sebelum commit yang mempengaruhi `ui/` atau `mw-design`; CI hermetik memakai `src/server/generated/embedded-ui.ts` yang sudah di-commit saat `ui/dist` kosong.
- **Resolusi rencanakan:** Publikasikan paket `@moonwitness/*` ke registry untuk mengkoppelkan dependensi di versi mendatang.

---

## 🔗 Pintasan Cepat

- [Mulai berkontribusi](../CONTRIBUTING.md)
- [Baca panduan agen (AI)](../AGENTS.md)
- [Lihat arsitektur](./architecture/SYSTEM_ARCHITECTURE.md)
- [Lihat referensi API](./api/API_REFERENCE.md)
- [Lihat pipeline CI/CD](./deployment/CICD.md)
- [Lihat known issues](./release/KNOWN_ISSUES.md)

---

*Indeks ini dijaga konsisten dengan `AGENTS.md`, `CONTRIBUTING.md`, `README.md`, dan `tests/agent-config.test.ts`. Perubahan pada struktur dokumen harus diupdate di sini terlebih dahulu.*
