# Incident Postmortem Process & Template

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Applies to:** All incidents affecting releases, CI/CD, or user-facing CLI/SDK behavior
**Last updated:** 2026-12-02

---

## 1. Purpose

Establish a blameless, evidence-based incident learning process so TaskOS improves from real failures rather than opinions. Every incident that meets severity threshold gets a postmortem; every postmortem produces verifiable corrective actions.

## 2. What Counts as an Incident

| Category | Examples |
|----------|----------|
| Release pipeline | Release workflow fails after tag; artifacts missing; wrong version promoted |
| CI/CD | Verify/commitlint/security jobs red on `dev` or `main`; auto-merge blocked |
| Security | Secret leak, gitleaks finding, ruleset bypass, supply-chain advisory (e.g. GHSA) |
| Product defect | Published CLI crashes on init/next/verify; data corruption in SQLite Brain; MCP server protocol violation |
| Availability | GHCR images unavailable; release downloads broken; tag ruleset locking merges |

**Severity levels:**

| Severity | Definition | Response | Postmortem |
|----------|-----------|----------|------------|
| SEV1 | Release broken, security leak, data corruption | Immediate, all hands | Required, within 48h |
| SEV2 | CI red on protected branch, degraded feature | Same day | Required, within 72h |
| SEV3 | Isolated CI flake, minor tooling issue | Next business day | Optional |
| SEV4 | Cosmetic/doc-only | As convenient | No |

## 3. Process

1. **Detect** — CI failure, user report, or self-audit (no telemetry: local-first, so detection relies on CI + reports).
2. **Declare** — open issue with `incident` label + severity.
3. **Mitigate** — stop the bleeding: revert, hotfix, or feature-flag off. Mitigation ≠ resolution.
4. **Learn** — write the postmortem using the template below (copy `template.md` into this directory, named `YYYY-MM-DD-<slug>.md`).
5. **Act** — convert every contributing factor into a corrective/preventive action with owner and due date.
6. **Verify** — each action needs evidence of completion (green CI run, merged PR, closed issue) before the postmortem is marked resolved.

## 4. Blameless Rules

- Focus on systems and contributing factors, never people.
- Never edit logs, CI history, or evidence to make outcomes look better.
- If an action item would have "prevented" the incident only by someone behaving perfectly, it is not a valid action item — fix the system instead.
- Postmortems are public in this repository unless they contain sensitive details (then summarize publicly, detail privately).

## 5. Template

See [template.md](template.md). Fill every section; write "Unknown" where honestly unknown rather than inventing a cause.

## 6. Incident Log Index

| Date | Incident | Severity | Status | Postmortem |
|------|----------|----------|--------|------------|
| 2026-12-01 | Release v1.1.0 blocked by tag ruleset `do_not_enforce_on_create: false` | SEV3 | Resolved | [2026-12-01-release-ruleset.md](2026-12-01-release-ruleset.md) |
| 2026-12-01 | Release-please PR #21 CI stuck in `action_required` | SEV3 | Resolved | [2026-12-01-action-required.md](2026-12-01-action-required.md) |

> Append new rows; never rewrite history.
