# TaskOS Cloudflare Tunnel & Wildcard Port Router

Panduan operasional untuk mengekspos servis lokal (Magpie dan dev server) melalui Cloudflare Named Tunnel permanen (`magpie-rz`) dan reverse proxy wildcard bawaan `mw-taskos` (`plan-taskos tunnel`).

## Arsitektur

```text
Internet
  ├── https://rz.dev.moonwitness.biz.id          ──▶ Cloudflare Tunnel (magpie-rz) ──▶ http://127.0.0.1:3425 (Magpie)
  └── https://*.dev.moonwitness.biz.id           ──▶ Cloudflare Tunnel (magpie-rz) ──▶ http://127.0.0.1:13425 (TaskOS Tunnel Proxy)
                                                                                  ├── 8000-rz.dev.moonwitness.biz.id ──▶ 127.0.0.1:8000 (auto)
                                                                                  ├── <rand>-rz.dev.moonwitness.biz.id ──▶ 127.0.0.1:<port> (random alias)
                                                                                  └── <custom>.dev.moonwitness.biz.id  ──▶ 127.0.0.1:<port> (forced alias)
```

- **Tunnel ID:** `f761726a-ac31-4413-ac9a-02a10e26d386` (`magpie-rz`, remotely managed)
- **Zone Cloudflare:** `dev.moonwitness.biz.id` *(personal dev tunnels must NEVER be bound to flagship `a-l-l-a-h.com`)*
- **DNS Records:**
  - `rz.dev.moonwitness.biz.id` → CNAME `f761726a-ac31-4413-ac9a-02a10e26d386.cfargotunnel.com` (`proxied: true`)
  - `*.dev.moonwitness.biz.id` → CNAME `f761726a-ac31-4413-ac9a-02a10e26d386.cfargotunnel.com` (`proxied: true`)
- **Config lokal:** `~/.plan-taskos/tunnel-routes.json` (hot-reload otomatis saat file berubah, tanpa restart proxy).

## CLI `plan-taskos tunnel`

```powershell
# Jalankan local reverse proxy (default 127.0.0.1:13425)
plan-taskos tunnel serve --port 13425

# Lihat pola auto-wildcard dan daftar route custom/random
plan-taskos tunnel list

# Expose port dengan subdomain random (<6char>-rz.dev.moonwitness.biz.id)
# Port tetap bisa diakses lewat <port>-rz.dev.moonwitness.biz.id sekaligus domain random ini
plan-taskos tunnel expose 8000

# Paksa domain custom (1 port bisa punya 2+ domain sekaligus)
plan-taskos tunnel expose 8000 --domain webku-rz

# Hapus route berdasarkan label atau hapus semua route custom untuk suatu port
plan-taskos tunnel unexpose webku-rz
plan-taskos tunnel unexpose 8000
```

## Auto-Start Windows (Tahan Restart)

Dua Windows Scheduled Task (`AtLogOn`, auto-restart 3× setiap 1 menit) terpasang untuk user saat ini:

1. **`MagpieCloudflaredTunnel`**
   - Launcher: `%USERPROFILE%\.cloudflared\run-magpie-rz.ps1`
   - Token: `%USERPROFILE%\.cloudflared\magpie-rz.token`
   - Log: `%USERPROFILE%\.cloudflared\magpie-rz.log`
2. **`TaskOSTunnelProxy`**
   - Launcher: `%USERPROFILE%\.cloudflared\run-taskos-proxy.ps1`
   - Log: `%USERPROFILE%\.cloudflared\taskos-proxy.log`

> **Upgrade ke Windows Service (opsional, butuh PowerShell Run as Administrator):**
> Jika PC sering menyala tanpa login Windows, jalankan `"C:\Program Files (x86)\cloudflared\cloudflared.exe" service install <TUNNEL_TOKEN>` di PowerShell Administrator.

## Keamanan & Batasan

- **Rentang port auto-wildcard default:** `3000-3999`, `5000-5999`, `8000-8999`.
- **Port terblokir permanen (`blockedPorts`):** `3425` (Magpie, sudah dilayani khusus di `rz.dev.moonwitness.biz.id`), `4550` (TaskOS Observatory — dilarang diekspos tanpa auth sesuai `docs/release/SECURITY_AUDIT.md`), dan `13425` (proxy itu sendiri).
- **Magpie (`rz.dev.moonwitness.biz.id`):** wajib mengaktifkan **Settings → Network and sharing → Share on local network** serta mengirim gateway key via `Authorization: Bearer <key>` atau `x-api-key: <key>`.
- **Cloudflare Access:** jangan memasang Access Application global pada `*.dev.moonwitness.biz.id` jika masih ada endpoint non-Access di subzone dev yang sama; pasang Access Policy per-hostname (mis. `app-dev.dev.moonwitness.biz.id`) melalui Zero Trust (`bjo163.cloudflareaccess.com`) bila membutuhkan login OTP/Service Token.
