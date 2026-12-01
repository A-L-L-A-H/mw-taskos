# Operations Runbook — TaskOS (`@moonwitness/plan-taskos@1.0.0`)

Day-2 operational procedures, failure triage, and safe recovery commands for operators running TaskOS CLI, MCP, and the Observatory daemon.

---

## 1. Standard Lifecycle Commands

| Action | Command | Expected Output |
| :--- | :--- | :--- |
| Check daemon health | `GET http://127.0.0.1:4562/healthz` | `200 OK` `{ "ok": true, "service": "plan-taskos-observatory", "version": "1.0.0" }` |
| Start Observatory daemon | `.\.bin\plan-taskos.exe serve --port 4562` | Binds `127.0.0.1:4562`, starts 60s watchdog loop, idempotently detects if already running |
| Inspect watchdog & policy | `GET http://127.0.0.1:4562/api/automation/status` & `GET /api/policy` | Current tick counters, reaped leases, resolved `.plan/policy.json` + warnings |
| Trigger manual watchdog tick | `POST http://127.0.0.1:4562/api/automation/run` (`Content-Type: application/json`, body `{}`) | `200 OK` `{ ok: true, tick: { reapedLeases, sleepConsolidated, ... } }` |
| Print / check OS service | `plan-taskos service status --json` / `plan-taskos service print-systemd` | Service registration status or unit definition |

---

## 2. Incident & Troubleshooting Playbooks

### Playbook A — Windows Binary File Lock (`EACCES` / `EBUSY` on `.bin/plan-taskos.exe`)
- **Symptom:** `bun run build:bin` fails on Windows because `.bin/plan-taskos.exe` is open in memory.
- **Resolution:**
  1. Stop the active `plan-taskos.exe serve` background process cleanly (Task Manager / `Stop-Process -Name plan-taskos` or agent daemon kill).
  2. Re-run `bun run build:bin` and `node scripts/build/checksums.mjs`.
  3. Restart `.\.bin\plan-taskos.exe serve --port 4562`.

### Playbook B — Stale Task Lease Blocking Wave Progress (`LEASE_CONFLICT`)
- **Symptom:** A crashed worker left a task locked in `leases` until TTL expiry (`leaseTtlSec`, default `900s`).
- **Resolution:**
  1. Inspect active leases (`plan-taskos lease list` or Observatory UI active-leases drawer).
  2. Wait for automatic watchdog reap on expiry (`<= watchdogIntervalMs`), **or** force immediate reap via HTTP (`POST /api/leases/reap` with `{"force": true, "taskUrn": "<urn>"}`) or CLI.

### Playbook C — Malformed `.plan/policy.json`
- **Symptom:** Observatory UI or `GET /api/policy` shows `warnings[]` and defaults instead of workspace overrides.
- **Resolution:**
  1. Inspect `warnings` returned by `GET /api/policy`.
  2. Fix JSON syntax or out-of-range numeric bounds in `.plan/policy.json` (`leaseTtlSec` `60–86400`, `maxParallel` `1–24`, `watchdogIntervalMs` `>= 5000`).
  3. Refresh `/api/policy` (loaded dynamically; no daemon restart required).

### Playbook D — Port Already Bound / Stale PID
- **Symptom:** `serve` reports existing instance or `EADDRINUSE` on `4562`.
- **Resolution:** Check `http://127.0.0.1:4562/healthz`. If healthy and serving the intended `repoRoot`, reuse it; if stale or pointing at an old directory, terminate the occupying process on port `4562` and restart cleanly in the target repo.

### Playbook E — Emergency Rollback
1. Stop running daemon (`plan-taskos` process).
2. Re-install previous verified release binary (verify SHA-256 against that release's `SHA256SUMS.txt`).
3. Run `plan-taskos reindex` so `.plan/.brain/taskos.sqlite` matches the checked-out `.plan/` Git revision cleanly.
4. Restart `plan-taskos serve --port 4562` and confirm `/healthz`.
