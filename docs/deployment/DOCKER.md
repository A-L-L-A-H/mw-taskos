# Docker & Docker Compose Deployment Guide — TaskOS

TaskOS Observatory provides official container support for running the local-first Cognitive WorkGraph OS in containerized environments, home labs, CI runners, and cloud VMs.

---

## 1. Quick Start

### Production Deployment

Ensure Docker Engine 24+ and Docker Compose v2+ are installed.

```bash
# 1. Copy and configure environment variables
cp .env.example .env

# ⚠️ SECURITY WARNING
# The Observatory has NO built-in authentication.
# HOST=0.0.0.0 binds to all interfaces and exposes plan/task controls to the network unauthenticated.
# Default is 127.0.0.1 (loopback only). Never expose 0.0.0.0 / --insecure-host to untrusted networks
# without an authenticating reverse proxy (e.g. Cloudflare Access) or network isolation.

# 2. Build and start the service in background
docker compose up -d

# 3. Check service health and logs
docker compose ps
docker compose logs -f

# 4. Verify Observatory endpoint (loopback only)
curl http://127.0.0.1:4550/healthz
```

The Observatory UI will be accessible at `http://127.0.0.1:4550`.

---

## 2. Architecture & Container Design

The container follows a multi-stage, security-hardened design based on `node:24-alpine`:

- **Stage 1 (Builder):** Installs build tooling (`git`), resolves npm dependencies, compiles TypeScript source code, and builds embedded schemas and UI assets into `dist/`.
- **Stage 2 (Production):**
  - Minimal Alpine Linux base with Node.js 24 (native `node:sqlite` engine).
  - Production-only dependencies (`ajv`, `ajv-formats`).
  - Signal-forwarding and zombie process reaping via `dumb-init`.
  - Non-root runtime user (`taskos`, UID `10001`, GID `10001`).
  - Read-only root filesystem compatible with `security_opt: [no-new-privileges:true]`.
  - Native container healthcheck polling `/healthz` every 15s.

---

## 3. Configuration & Environment Variables

Copy `.env.example` to `.env` to customize settings:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4550` | Port exposed by Observatory HTTP server |
| `HOST` | `127.0.0.1` (loopback only; **do not set `0.0.0.0` without authenticating reverse proxy**) | Host interface binding inside container |
| `NODE_ENV` | `production` | Node environment (`production` or `development`) |
| `TURSO_DB_URL` | *empty* | Optional Turso/libSQL database URL |
| `TURSO_AUTH_TOKEN` | *empty* | Optional Turso authentication token |
| `TASKOS_HOME` | `/workspace/.plan-taskos` | Configuration and registry directory |

---

## 4. Volume Mounts & Data Persistence

The Compose setup preserves your workspaces, plan graphs, and cognitive brain index:

- `taskos-workspace` (named volume): Persists all workspace files and `.plan-taskos/` registry data at `/workspace`.
- `./.plan` (bind mount): Binds the host repository's `.plan/` directory directly to `/workspace/.plan` so agents and Observatory work on the live plan files.

---

## 5. Development Mode (Hot Reload)

For development inside Docker:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

This mounts the host source code directly into `/app`, bypassing the pre-built image artifacts.

---

## 6. Healthchecks & Diagnostics

The container exposes a zero-dependency HTTP health check:

```bash
# Check container health status
docker inspect --format='{{json .State.Health}}' taskos-observatory | jq

# HTTP health endpoint
curl -s http://localhost:4550/healthz
# Expected output: {"ok":true,"service":"plan-taskos-observatory","version":"1.3.0",...}

# Heartbeat probe
curl -s -X POST http://localhost:4550/api/heartbeat -H "Content-Type: application/json" -d '{}'
```

---

## 7. Teardown & Maintenance

```bash
# Stop services (preserves volumes)
docker compose down

# Stop and purge volumes (warning: resets local workspace volume)
docker compose down -v
```

---

## ⚠️ Security Notice — Unauthenticated Observatory

The Observatory HTTP server has **no built-in authentication**.

- Default bind is `127.0.0.1` (loopback only).
- Never set `HOST=0.0.0.0` or pass `--insecure-host` / `--allow-external` on an untrusted network.
- If external access is required, place an authenticating reverse proxy (e.g. Cloudflare Access) in front of the container or use network isolation.
- See `docs/architecture/SECURITY_ARCHITECTURE.md` for the full threat model and trust boundaries.
