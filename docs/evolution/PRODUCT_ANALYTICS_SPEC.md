# Product Analytics Specification

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Document Version:** 1.0
**Status:** Draft — for review before implementation
**Owner:** Product & Engineering

---

## Purpose

Define a privacy-first, local-first analytics framework for TaskOS that provides actionable product insights without compromising user privacy or the local-first architecture.

---

## Principles

1. **Local-First**: All data stays on user's machine by default
2. **Opt-In Only**: No telemetry without explicit user consent
3. **Data Minimization**: Collect only what's needed for product improvement
4. **Transparency**: Clear documentation of what, why, and how long
5. **User Control**: Easy opt-out, data deletion, and export
6. **No PII**: No personally identifiable information in events

---

## Event Taxonomy Overview

See [EVENT_TAXONOMY.md](./EVENT_TAXONOMY.md) for complete event catalog.

### Event Categories

| Category | Prefix | Description | Retention |
|----------|--------|-------------|-----------|
| Lifecycle | `app.` | App start, shutdown, version | 90 days |
| Command | `cmd.` | CLI command execution | 90 days |
| Plan | `plan.` | Plan/wave/task operations | 180 days |
| Agent | `agent.` | Agent registration, heartbeat, lease | 90 days |
| Observatory | `obs.` | UI interactions, tab switches | 90 days |
| Error | `err.` | Errors, crashes, validation failures | 180 days |
| Performance | `perf.` | Timing, latency, resource usage | 90 days |

---

## Data Model

### Base Event Schema

```json
{
  "event_id": "uuid-v4",
  "timestamp": "ISO8601 UTC",
  "event_name": "cmd.init",
  "version": "1.1.1",
  "session_id": "uuid-v4",
  "user_id": "hashed-anonymous-id",
  "platform": "win32|linux|darwin",
  "arch": "x64|arm64",
  "runtime": "bun|node",
  "properties": { },
  "context": { }
}
```

### User Identity

- **Anonymous ID**: SHA256(hash(machine-id + salt)) — rotated every 90 days
- **No**: email, username, IP, hostname, git config, file paths
- **Salt**: Stored locally, rotated with ID

### Session

- **Session ID**: UUID v4, generated at process start
- **Duration**: Process lifetime (CLI) or browser tab (Observatory)
- **Max events/session**: 500 (then new session)

---

## Event Properties by Category

### Lifecycle Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `app.start` | Process launch | `entry_point: cli|mcp|serve`, `args_count`, `config_present` |
| `app.shutdown` | Clean exit | `uptime_ms`, `commands_run`, `exit_code` |
| `app.crash` | Uncaught exception | `error_type`, `stack_hash`, `phase` |
| `app.update_check` | Version check | `current_version`, `latest_version`, `channel` |

### Command Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `cmd.execute` | Any CLI command | `command`, `subcommand`, `flags`, `duration_ms`, `exit_code` |
| `cmd.complete` | Successful completion | `command`, `duration_ms`, `output_size_bytes` |
| `cmd.fail` | Non-zero exit | `command`, `error_code`, `error_message_hash` |

### Plan Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `plan.create` | `plan-taskos init` | `plan_id_hash`, `wave_count`, `task_count` |
| `plan.open` | `plan-taskos status` | `plan_id_hash`, `wave_count`, `task_count` |
| `plan.compile` | `plan-taskos compile-spec` | `plan_id_hash`, `source_type`, `duration_ms` |
| `plan.lint` | `plan-taskos lint` | `plan_id_hash`, `errors`, `warnings` |

### Agent Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `agent.register` | `heartbeat` first time | `agent_id_hash`, `capability_tier`, `runtime` |
| `agent.heartbeat` | Periodic heartbeat | `agent_id_hash`, `task_code_hash`, `status` |
| `agent.claim` | `next --claim` | `agent_id_hash`, `task_code_hash`, `wave_id` |
| `agent.verify` | `verify` | `agent_id_hash`, `task_code_hash`, `result` |
| `agent.complete` | `complete` | `agent_id_hash`, `task_code_hash`, `proof_hash` |
| `agent.lease_expire` | Lease reaped | `agent_id_hash`, `task_code_hash`, `lease_age_ms` |

### Observatory Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `obs.page_view` | Tab load | `tab: riot|flow|inspect|palette`, `plan_id_hash` |
| `obs.command_palette` | `⌘K` open | `query_length`, `result_count`, `selected_action` |
| `obs.task_inspect` | Task detail open | `task_code_hash`, `view_duration_ms` |
| `obs.boss_attack` | CLASH triggered | `wave_id`, `tasks_completed`, `duration_ms` |

### Error Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `err.validation` | Schema validation fail | `schema`, `field`, `error_code` |
| `err.database` | SQLite error | `operation`, `error_code`, `recoverable` |
| `err.filesystem` | FS error | `operation`, `path_hash`, `error_code` |
| `err.network` | MCP/HTTP error | `endpoint_hash`, `status_code`, `retry_count` |

### Performance Events

| Event | Trigger | Properties |
|-------|---------|------------|
| `perf.command_duration` | Command complete | `command`, `p50_ms`, `p95_ms`, `p99_ms` |
| `perf.db_query` | Slow query (>100ms) | `query_hash`, `duration_ms`, `rows` |
| `perf.startup` | App ready | `phase`, `duration_ms`, `cold_start` |

---

## Data Flow Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   CLI Process   │────▶│  Local Buffer    │────▶│  Local SQLite   │
│  (event emit)   │     │  (memory, 100    │     │  (analytics.db) │
└─────────────────┘     │   events max)    │     └────────┬────────┘
                        └────────┬─────────┘              │
                                 │                        │
                                 ▼                        ▼
                        ┌──────────────────┐     ┌─────────────────┐
                        │  Opt-In Check    │     │  Retention Job  │
                        │  (config flag)   │     │  (daily, TTL)   │
                        └────────┬─────────┘     └─────────────────┘
                                 │
                    ┌────────────┴────────────┐
                    ▼                         ▼
           ┌─────────────────┐       ┌─────────────────┐
           │  Local Export   │       │  Opt-In Upload  │
           │  (JSONL/CSV)    │       │  (future, opt)  │
           └─────────────────┘       └─────────────────┘
```

---

## Storage

### Local Database

- **File**: `~/.plan-taskos/analytics.db` (SQLite)
- **Schema**: Events table with indexes on `timestamp`, `event_name`, `session_id`
- **WAL Mode**: Enabled
- **Max Size**: 50 MB (auto-prune oldest)
- **Backup**: None (recreatable)

### Buffer

- **In-Memory**: Ring buffer, 100 events
- **Flush**: Every 30s or on shutdown
- **Overflow**: Drop oldest (non-critical events first)

---

## Consent & Configuration

### Config File

```toml
# ~/.plan-taskos/config.toml
[analytics]
enabled = false           # Default: false (opt-in)
retention_days = 90       # Max retention
buffer_size = 100         # In-memory buffer
flush_interval_sec = 30   # Flush interval
export_format = "jsonl"   # jsonl|csv
anonymize_paths = true    # Hash file paths
```

### Consent Flow

1. First run: `plan-taskos` shows analytics notice
2. User runs: `plan-taskos analytics enable` or `plan-taskos analytics disable`
3. Setting saved to config.toml
4. User can: `plan-taskos analytics export`, `plan-taskos analytics delete`

---

## Privacy & Compliance

| Requirement | Implementation |
|-------------|----------------|
| GDPR Art. 7 (Consent) | Explicit opt-in, granular control |
| GDPR Art. 17 (Erasure) | `analytics delete` removes all data |
| GDPR Art. 20 (Portability) | `analytics export` outputs JSONL/CSV |
| Data Minimization | No PII, hashed IDs, minimal properties |
| Purpose Limitation | Only product improvement |
| Storage Limitation | TTL enforced, auto-prune |
| Security | Local-only, no network by default |

---

## Validation & Quality

### Event Validation

- Schema validation via AJV at emit time
- Invalid events logged locally, not stored
- Max 1% invalid rate alert (internal)

### Duplicate Detection

- `event_id` UUID v4 — collision probability negligible
- `session_id` + `sequence` for ordering
- Deduplication at query time

### Missing Event Detection

- Heartbeat events every 30s during long operations
- Gap analysis in session reconstruction

### Schema Evolution

- Versioned event schemas (`v1`, `v2`...)
- Backward compatible additions only
- Breaking changes = new event name

---

## Query & Analysis

### Local Analysis Commands

```bash
# Usage summary
plan-taskos analytics summary --days 30

# Command frequency
plan-taskos analytics commands --top 20

# Error trends
plan-taskos analytics errors --since 2026-11-01

# Performance
plan-taskos analytics perf --percentiles p50,p95,p99

# Export for external analysis
plan-taskos analytics export --format jsonl --output ./analytics.jsonl
```

### Key Metrics (Computed Locally)

| Metric | Query | Purpose |
|--------|-------|---------|
| DAU/MAU | Distinct `user_id` / day / month | Adoption |
| Command Distribution | `cmd.execute` group by command | Feature usage |
| Error Rate | `err.*` / `cmd.execute` | Reliability |
| Task Completion Rate | `agent.complete` / `agent.claim` | Workflow health |
| Time-to-Value | `plan.create` → first `agent.complete` | Onboarding |
| Retention | Returning `user_id` week-over-week | Stickiness |

---

## Future: Optional Cloud Aggregation (v1.3+)

**Only if explicitly opted in:**

- Endpoint: `https://analytics.moonwitness.dev/v1/events`
- Transport: HTTPS, mutual TLS
- Batch: 500 events, compressed (gzip)
- Frequency: Daily
- Retention server-side: 365 days
- No raw events stored — pre-aggregated only
- User can request full deletion anytime

---

## Implementation Checklist

- [ ] Add `analytics` module to CLI
- [ ] Implement local SQLite schema & migrations
- [ ] Add event emitters to all commands
- [ ] Implement consent flow (`enable`/`disable`)
- [ ] Add `analytics` subcommand (summary, export, delete)
- [ ] Add config schema validation
- [ ] Unit tests for event schema validation
- [ ] Integration test for consent flow
- [ ] Documentation in README
- [ ] Privacy policy update

---

## References

- [EVENT_TAXONOMY.md](./EVENT_TAXONOMY.md) — Complete event catalog
- [POST_LAUNCH_HEALTH_REPORT.md](./POST_LAUNCH_HEALTH_REPORT.md) — Baseline metrics
- [USER_FEEDBACK_REPORT.md](./USER_FEEDBACK_REPORT.md) — Qualitative input

---

*Document version 1.0 — Review before v1.2 implementation*