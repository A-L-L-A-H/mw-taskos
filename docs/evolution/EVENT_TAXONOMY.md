# Event Taxonomy

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Document Version:** 1.0
**Status:** Draft — aligned with PRODUCT_ANALYTICS_SPEC.md
**Owner:** Product & Engineering

---

## Overview

Complete catalog of all analytics events emitted by TaskOS. Each event follows the base schema defined in [PRODUCT_ANALYTICS_SPEC.md](./PRODUCT_ANALYTICS_SPEC.md).

**Base Fields (always present):**
- `event_id` (UUID v4)
- `timestamp` (ISO8601 UTC)
- `event_name` (string, e.g., `cmd.init`)
- `version` (string, e.g., `1.1.1`)
- `session_id` (UUID v4)
- `user_id` (hashed anonymous ID)
- `platform` (`win32` | `linux` | `darwin`)
- `arch` (`x64` | `arm64`)
- `runtime` (`bun` | `node`)
- `properties` (object, event-specific)
- `context` (object, optional runtime context)

---

## 1. Lifecycle Events (`app.*`)

### `app.start`
**Trigger:** Process launch (CLI, MCP server, or Observatory serve)
**Description:** Application process started
**Properties:**
```json
{
  "entry_point": "cli|mcp|serve",
  "args_count": 3,
  "config_present": true,
  "cwd_hash": "sha256(truncated)"
}
```
**Legal Basis:** Legitimate interest (service operation)
**Retention:** 90 days
**Owner:** Core Team

### `app.shutdown`
**Trigger:** Clean process exit (SIGTERM, SIGINT, normal return)
**Description:** Application process ended gracefully
**Properties:**
```json
{
  "uptime_ms": 45230,
  "commands_run": 7,
  "exit_code": 0
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `app.crash`
**Trigger:** Uncaught exception or unhandled rejection
**Description:** Application crashed
**Properties:**
```json
{
  "error_type": "TypeError|ReferenceError|Error",
  "stack_hash": "sha256(first 500 chars)",
  "phase": "startup|command|idle|shutdown",
  "command": "optional command name if during command"
}
```
**Legal Basis:** Legitimate interest (reliability)
**Retention:** 180 days
**Owner:** Core Team

### `app.update_check`
**Trigger:** Periodic version check (daily at startup)
**Description:** Checked for new version
**Properties:**
```json
{
  "current_version": "1.1.1",
  "latest_version": "1.1.1",
  "channel": "stable",
  "update_available": false
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Release Engineering

---

## 2. Command Events (`cmd.*`)

### `cmd.execute`
**Trigger:** Any CLI command invoked
**Description:** Command execution started
**Properties:**
```json
{
  "command": "init|wave|task|next|claim|verify|complete|status|autopilot|serve|setup|doctor|sync|reconcile|export-swarm|ask|mcp|heartbeat|lease|watch|recall|impact|lint|reindex|dag|compile-spec|analytics",
  "subcommand": "optional subcommand",
  "flags": {"--dry-run": true, "--open": false},
  "plan_id_hash": "sha256(truncated) or null"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `cmd.complete`
**Trigger:** Command exited with code 0
**Description:** Command completed successfully
**Properties:**
```json
{
  "command": "init",
  "duration_ms": 1240,
  "output_size_bytes": 2048,
  "plan_id_hash": "sha256(truncated) or null"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `cmd.fail`
**Trigger:** Command exited with non-zero code
**Description:** Command failed
**Properties:**
```json
{
  "command": "verify",
  "duration_ms": 560,
  "exit_code": 1,
  "error_code": "VERIFICATION_FAILED|TASK_NOT_FOUND|SCHEMA_INVALID",
  "error_message_hash": "sha256(truncated)"
}
```
**Legal Basis:** Legitimate interest (reliability)
**Retention:** 180 days
**Owner:** Core Team

---

## 3. Plan Events (`plan.*`)

### `plan.create`
**Trigger:** `plan-taskos init <plan-id> --title <title>`
**Description:** New plan created
**Properties:**
```json
{
  "plan_id_hash": "sha256(truncated)",
  "wave_count": 0,
  "task_count": 0,
  "title_length": 24
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `plan.open`
**Trigger:** `plan-taskos status [plan-id]` or `plan-taskos next [plan-id]`
**Description:** Plan loaded for operation
**Properties:**
```json
{
  "plan_id_hash": "sha256(truncated)",
  "wave_count": 3,
  "task_count": 47,
  "completed_task_count": 12,
  "active_wave": "W1"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `plan.compile`
**Trigger:** `plan-taskos compile-spec [plan-id] --from <blueprint.json>`
**Description:** Blueprint compiled to plan spec
**Properties:**
```json
{
  "plan_id_hash": "sha256(truncated)",
  "source_type": "blueprint|manual",
  "wave_count": 3,
  "task_count": 47,
  "duration_ms": 890
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `plan.lint`
**Trigger:** `plan-taskos lint [plan-id]`
**Description:** Plan schema validation run
**Properties:**
```json
{
  "plan_id_hash": "sha256(truncated)",
  "errors": 0,
  "warnings": 2,
  "duration_ms": 340
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `plan.reindex`
**Trigger:** `plan-taskos reindex [plan-id]`
**Description:** SQLite index rebuilt
**Properties:**
```json
{
  "plan_id_hash": "sha256(truncated)",
  "duration_ms": 1200,
  "rows_indexed": 1240
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `plan.dag`
**Trigger:** `plan-taskos dag [plan-id]`
**Description:** Critical path / DAG analysis run
**Properties:**
```json
{
  "plan_id_hash": "sha256(truncated)",
  "critical_path_length": 12,
  "total_tasks": 47,
  "parallelizable": 31,
  "duration_ms": 560
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

---

## 4. Agent Events (`agent.*`)

### `agent.register`
**Trigger:** First heartbeat from new agent
**Description:** Agent registered in Observatory
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "capability_tier": "fast|standard|deep|human",
  "runtime": "gemini-cli|cursor|vscode|claude|custom",
  "registered_at": "ISO8601"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `agent.heartbeat`
**Trigger:** Periodic heartbeat (every 30s during task)
**Description:** Agent liveness signal
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated) or null",
  "status": "idle|working|blocked|completed",
  "wave_id": "W1 or null"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `agent.claim`
**Trigger:** `plan-taskos next --claim --agent <id> --session <id>`
**Description:** Agent claimed a task lease
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated)",
  "wave_id": "W1",
  "lease_duration_ms": 1800000
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `agent.verify`
**Trigger:** `plan-taskos verify <task-code>`
**Description:** Agent submitted verification
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated)",
  "result": "pass|fail",
  "verification_type": "tests|build|lint|custom",
  "duration_ms": 45000
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `agent.complete`
**Trigger:** `plan-taskos complete <task-code> --session <id> --commit`
**Description:** Task completed with proof
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated)",
  "proof_hash": "sha256(truncated)",
  "commit_hash": "sha256(truncated) or null",
  "duration_ms": 7200000
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `agent.fail`
**Trigger:** `plan-taskos fail <task-code> --session <id>`
**Description:** Task marked as failed
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated)",
  "reason": "blocked|tests_failed|build_failed|dependencies|other",
  "details_hash": "sha256(truncated)"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 180 days
**Owner:** Core Team

### `agent.block`
**Trigger:** `plan-taskos block <task-code> --session <id> --reason <reason>`
**Description:** Task blocked by dependency
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated)",
  "blocked_by_task_hash": "sha256(truncated) or null",
  "reason": "dependency|external|review|resource"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `agent.lease_expire`
**Trigger:** Lease reaper collected stale lease
**Description:** Task lease expired
**Properties:**
```json
{
  "agent_id_hash": "sha256(truncated)",
  "task_code_hash": "sha256(truncated)",
  "lease_age_ms": 3600000,
  "reaped_by": "system|manual"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

---

## 5. Observatory Events (`obs.*`)

### `obs.page_view`
**Trigger:** Observatory tab loaded in browser
**Description:** User viewed a dashboard tab
**Properties:**
```json
{
  "tab": "riot|flow|inspect|palette|settings",
  "plan_id_hash": "sha256(truncated) or null",
  "referrer_tab": "riot|flow|inspect|palette|settings or null"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** UX Team

### `obs.command_palette`
**Trigger:** `⌘K` command palette opened
**Description:** Command palette interaction
**Properties:**
```json
{
  "query_length": 12,
  "result_count": 8,
  "selected_action": "plan-taskos.next|plan-taskos.verify|plan-taskos.status|none",
  "time_to_select_ms": 2400
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** UX Team

### `obs.task_inspect`
**Trigger:** Task detail panel opened
**Description:** User inspected a task
**Properties:**
```json
{
  "task_code_hash": "sha256(truncated)",
  "view_duration_ms": 8500,
  "tabs_viewed": ["spec", "evidence", "proof", "dependencies"]
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** UX Team

### `obs.boss_attack`
**Trigger:** CLASH!! animation triggered (wave complete)
**Description:** Wave completion celebration
**Properties:**
```json
{
  "wave_id": "W1",
  "tasks_completed": 12,
  "duration_ms": 3200,
  "triggered_by": "auto|manual"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** UX Team

### `obs.flow_board_action`
**Trigger:** Drag/drop on flow board
**Description:** Kanban board interaction
**Properties:**
```json
{
  "action": "drag|drop|reorder|filter",
  "from_column": "todo|in_progress|review|done",
  "to_column": "todo|in_progress|review|done",
  "task_count": 1
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** UX Team

---

## 6. Error Events (`err.*`)

### `err.validation`
**Trigger:** Schema validation failure (AJV)
**Description:** Input failed schema validation
**Properties:**
```json
{
  "schema": "task|wave|plan|manifest|blueprint",
  "field": "tasks[0].code",
  "error_code": "required|pattern|type|enum|const",
  "error_message_hash": "sha256(truncated)"
}
```
**Legal Basis:** Legitimate interest (reliability)
**Retention:** 180 days
**Owner:** Core Team

### `err.database`
**Trigger:** SQLite operation error
**Description:** Database operation failed
**Properties:**
```json
{
  "operation": "select|insert|update|delete|transaction|migrate",
  "error_code": "SQLITE_CONSTRAINT|SQLITE_BUSY|SQLITE_CORRUPT|SQLITE_IOERR",
  "recoverable": true,
  "plan_id_hash": "sha256(truncated) or null"
}
```
**Legal Basis:** Legitimate interest (reliability)
**Retention:** 180 days
**Owner:** Core Team

### `err.filesystem`
**Trigger:** File system operation error
**Description:** FS read/write/delete failed
**Properties:**
```json
{
  "operation": "read|write|delete|mkdir|stat|copy",
  "path_hash": "sha256(truncated)",
  "error_code": "ENOENT|EACCES|ENOSPC|EISDIR|ENOTEMPTY",
  "recoverable": false
}
```
**Legal Basis:** Legitimate interest (reliability)
**Retention:** 180 days
**Owner:** Core Team

### `err.network`
**Trigger:** MCP stdio or HTTP request error
**Description:** Network/IPC communication failed
**Properties:**
```json
{
  "endpoint_hash": "sha256(truncated)",
  "transport": "stdio|http|sse",
  "status_code": 0,
  "error_code": "ECONNREFUSED|ETIMEDOUT|EPIPE|PARSE_ERROR",
  "retry_count": 2
}
```
**Legal Basis:** Legitimate interest (reliability)
**Retention:** 180 days
**Owner:** Core Team

### `err.proof`
**Trigger:** DAG-Merkle proof verification failed
**Description:** Cryptographic proof invalid
**Properties:**
```json
{
  "proof_type": "completion|ownership|dag",
  "task_code_hash": "sha256(truncated)",
  "error_code": "HASH_MISMATCH|SIGNATURE_INVALID|MISSING_LEAF|DAG_BROKEN",
  "details_hash": "sha256(truncated)"
}
```
**Legal Basis:** Legitimate interest (security)
**Retention:** 365 days
**Owner:** Security Team

---

## 7. Performance Events (`perf.*`)

### `perf.command_duration`
**Trigger:** Command completed (sampled 10%)
**Description:** Command execution timing
**Properties:**
```json
{
  "command": "verify",
  "duration_ms": 45200,
  "cold_start": true,
  "plan_size_tasks": 47
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `perf.db_query`
**Trigger:** Slow query detected (>100ms)
**Description:** Database query latency
**Properties:**
```json
{
  "query_hash": "sha256(truncated)",
  "operation": "select|insert|update",
  "duration_ms": 156,
  "rows_returned": 47,
  "plan_id_hash": "sha256(truncated)"
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `perf.startup`
**Trigger:** App ready for input
**Description:** Startup phase timing
**Properties:**
```json
{
  "phase": "cli_parse|config_load|db_open|schema_check|ready",
  "duration_ms": 89,
  "cold_start": true
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** Core Team

### `perf.observatory_render`
**Trigger:** Observatory UI frame (sampled 1%)
**Description:** UI render performance
**Properties:**
```json
{
  "tab": "riot",
  "frame_ms": 16.7,
  "agent_count": 12,
  "task_count": 47,
  "memory_mb": 142
}
```
**Legal Basis:** Legitimate interest
**Retention:** 90 days
**Owner:** UX Team

---

## Event Name Index (Alphabetical)

| Event | Category | Retention |
|-------|----------|-----------|
| `agent.block` | Agent | 90d |
| `agent.claim` | Agent | 90d |
| `agent.complete` | Agent | 180d |
| `agent.fail` | Agent | 180d |
| `agent.heartbeat` | Agent | 90d |
| `agent.lease_expire` | Agent | 90d |
| `agent.register` | Agent | 90d |
| `agent.verify` | Agent | 180d |
| `app.crash` | Lifecycle | 180d |
| `app.shutdown` | Lifecycle | 90d |
| `app.start` | Lifecycle | 90d |
| `app.update_check` | Lifecycle | 90d |
| `cmd.complete` | Command | 90d |
| `cmd.execute` | Command | 90d |
| `cmd.fail` | Command | 180d |
| `err.database` | Error | 180d |
| `err.filesystem` | Error | 180d |
| `err.network` | Error | 180d |
| `err.proof` | Error | 365d |
| `err.validation` | Error | 180d |
| `obs.boss_attack` | Observatory | 90d |
| `obs.command_palette` | Observatory | 90d |
| `obs.flow_board_action` | Observatory | 90d |
| `obs.page_view` | Observatory | 90d |
| `obs.task_inspect` | Observatory | 90d |
| `perf.command_duration` | Performance | 90d |
| `perf.db_query` | Performance | 90d |
| `perf.observatory_render` | Performance | 90d |
| `perf.startup` | Performance | 90d |
| `plan.compile` | Plan | 180d |
| `plan.create` | Plan | 180d |
| `plan.dag` | Plan | 180d |
| `plan.lint` | Plan | 180d |
| `plan.open` | Plan | 180d |
| `plan.reindex` | Plan | 180d |

---

## Schema Versioning

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2026-12-02 | Initial release |

**Policy:** Additive changes only (new optional properties). Breaking changes = new event name (e.g., `cmd.execute.v2`).

---

## Implementation Mapping

| Event | Source File | Function |
|-------|-------------|----------|
| `app.start` | `src/cli.ts` | `main()` entry |
| `app.shutdown` | `src/cli.ts` | process exit handlers |
| `app.crash` | `src/cli.ts` | global error handlers |
| `cmd.*` | `src/commands/*.ts` | command wrappers |
| `plan.*` | `src/commands/plan/*.ts` | plan commands |
| `agent.*` | `src/observatory/*.ts` | agent registry |
| `obs.*` | `ui/src/*.tsx` | React components |
| `err.*` | `src/utils/errors.ts` | error boundaries |
| `perf.*` | `src/utils/perf.ts` | performance marks |

---

*Document version 1.0 — Keep in sync with PRODUCT_ANALYTICS_SPEC.md*