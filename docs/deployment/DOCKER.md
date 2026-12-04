# Docker & Docker Compose Deployment Guide — TaskOS

TaskOS Observatory provides official container support for running the local-first Cognitive WorkGraph OS in containerized environments, home labs, CI runners, and cloud VMs.

---

## 1. Quick Start

### Production Deployment

Ensure Docker Engine 24+ and Docker Compose v2+ are installed.

```bash
# 1. Copy and configure environment variables
cp .env.example .env

# 2. Build and start the service in background
docker compose up -d

# 3. Check service health and logs
docker compose ps
docker compose logs -f

# 4. Verify Observatory endpoint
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
| `HOST` | `0.0.0.0` | Host interface binding inside container |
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
# Expected output: {"ok":true,"service":"plan-taskos-observatory","version":"1.2.0",...}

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
