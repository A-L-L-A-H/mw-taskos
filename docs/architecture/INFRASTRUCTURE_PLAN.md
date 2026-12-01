# INFRASTRUCTURE_PLAN — Compute, Storage, Network & CI/CD

## 1. Runtime & Deployment Model
- **Primary Compute Target:** Single developer workstation (Windows x64, Linux x64, macOS arm64/x64) executing either:
  - Compiled standalone binary (`bun build --compile --minify`) with embedded UI assets (`.bin/plan-taskos.exe`), OR
  - Node `>=24 <27` (`npx @moonwitness/plan-taskos`) using native `node:sqlite`.
- **Optional Container Packaging ([release.yml](file:///z:/repo/mw-taskos/.github/workflows/release.yml)):** Conditionally builds multi-arch images (`linux/amd64`, `linux/arm64`) to `ghcr.io` when a `Dockerfile` is present, attaching SPDX SBOM + cross-platform binary assets & `SHA256SUMS.txt`.

## 2. Storage, Network & OS Service Topology
- **Local Persistent State:**
  - Repo-scoped: `<repo>/.plan/<id>/` (canonical Git files) + `<repo>/.plan/.brain/taskos.sqlite` (SQLite WAL).
  - User-scoped (`~/.plan-taskos/`): `registry.json`, `config.json`, `mcp.json`, daemon PID tracking.
- **Networking & Zero-CDN:** Loopback `http://127.0.0.1:4550` (inspectable UI, API, SSE). Zero external internet calls required during normal operation.
- **OS Autostart (`src/server/service-manager-*.ts`):** Manages Windows Scheduled Task / Startup entry and Linux `systemd` user unit via `plan-taskos service` & `plan-taskos setup`.
- **Cloud / SaaS Hosting Cost:** `$0/month` for core product usage (100% local hardware).
