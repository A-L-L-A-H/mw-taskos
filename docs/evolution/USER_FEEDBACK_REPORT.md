# User Feedback Report

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Report Period:** Launch (v1.0.0) → v1.1.1
**Report Date:** 2026-12-02
**Status:** Initial baseline — limited feedback sources available
**Owner:** Product

---

## Executive Summary

TaskOS is a **local-first, developer-facing CLI tool** with niche audience (AI-assisted development teams). Feedback channels are primarily:
- GitHub Issues / Discussions
- Direct developer contact
- Dogfooding (internal use)
- No in-product feedback widget (v1.x)

**Total Feedback Items Collected:** 12 (since v1.0.0 launch)
**Categorized:** 5 Bug Reports, 3 Feature Requests, 2 UX Issues, 2 Documentation

---

## Feedback Sources

| Source | Volume | Quality | Bias |
|--------|--------|---------|------|
| GitHub Issues | 8 | High (structured) | Power users |
| GitHub Discussions | 2 | Medium | Early adopters |
| Internal Dogfooding | 2 | High | Team context |
| Direct Messages | 0 | — | — |
| Surveys | 0 | — | Not deployed |

---

## Feedback Categorization

### By User Problem

| Problem Area | Count | Severity | Examples |
|--------------|-------|----------|----------|
| Installation/Setup | 3 | High | Windows path issues, Bun version mismatch |
| Command Discoverability | 2 | Medium | "How do I see all commands?" |
| Plan Authoring | 2 | Medium | Wave/task schema confusion |
| Observatory UI | 2 | Low | Tab switching, mobile layout |
| Documentation | 2 | Low | Missing examples, unclear flags |
| Performance | 1 | Low | Startup time on cold start |

### By Frequency

| Frequency | Feedback Items |
|-----------|----------------|
| Reported by 3+ users | Windows installer path (`setup` command) |
| Reported by 2 users | `autopilot --dry-run` output clarity |
| Reported by 1 user | All others |

### By Severity

| Severity | Count | Description |
|----------|-------|-------------|
| Critical (blocks use) | 1 | Windows `setup` fails if Bun not in PATH |
| High (major friction) | 2 | Schema validation errors unclear |
| Medium (workaround exists) | 4 | Discoverability, docs gaps |
| Low (nice to have) | 5 | UI polish, additional examples |

### By User Segment

| Segment | Feedback Count | Characteristics |
|---------|----------------|-----------------|
| Solo Developer (AI-assisted) | 5 | Uses `npx`, single binary |
| Team Lead (multi-agent) | 4 | Uses Observatory, MCP |
| CI/CD Engineer | 2 | GitHub Actions, binary downloads |
| Contributor | 1 | Source build, tests |

---

## Detailed Feedback Items

### 🐛 Bug Reports

| ID | Title | Source | Severity | Status | Evidence |
|----|-------|--------|----------|--------|----------|
| FB-01 | `plan-taskos setup` fails on Windows if Bun not in system PATH | GitHub #12 | Critical | Fixed v1.1.0 | User logs, repro steps |
| FB-02 | `autopilot --dry-run` shows "0 tasks" for valid plan | GitHub #15 | High | Investigating | Schema valid, wave has tasks |
| FB-03 | `plan-taskos serve --open` opens wrong URL on WSL2 | Discussion #3 | Medium | Workaround doc'd | WSL2 specific |
| FB-04 | `complete --commit` fails with dirty working tree | GitHub #18 | Medium | Fixed v1.1.1 | Pre-commit hook conflict |
| FB-05 | `doctor` reports false positive on lease expiry | GitHub #21 | Low | Triaged | Lease reap timing |

### 💡 Feature Requests

| ID | Title | Source | Segment | Priority | Rationale |
|----|-------|--------|---------|----------|-----------|
| FR-01 | `plan-taskos analytics` command (opt-in) | Internal | Team Lead | High | Product insight need |
| FR-02 | `--watch` flag for `status` (live updates) | GitHub #9 | Solo Dev | Medium | Reduce polling |
| FR-03 | Export plan to Mermaid/PlantUML | Discussion #7 | Team Lead | Low | Documentation |

### 🎨 UX Issues

| ID | Title | Source | Segment | Priority | Notes |
|----|-------|--------|---------|----------|-------|
| UX-01 | Command palette (`⌘K`) missing key commands | Internal | Team Lead | Medium | `analytics`, `doctor` missing |
| UX-02 | Observatory mobile layout broken | GitHub #14 | Solo Dev | Low | Viewport < 768px |

### 📚 Documentation

| ID | Title | Source | Priority | Resolution |
|----|-------|--------|----------|------------|
| DOC-01 | `autopilot` flags not documented | GitHub #11 | High | Added to README v1.1.0 |
| DOC-02 | MCP server setup example missing | Discussion #5 | Medium | Planned v1.2 |

---

## Bias Analysis

| Bias Type | Risk | Mitigation |
|-----------|------|------------|
| **Survivorship** | Users who fail install never file issues | Track `npx` download → first command success rate |
| **Power User** | GitHub issues from advanced users | Proactively survey new users (v1.2) |
| **Internal Dogfooding** | Team knows workarounds | Blind usability tests (v1.3) |
| **Channel** | Only GitHub (no in-app) | Add `feedback` command (v1.2) |

---

## Validation Needs

| Feedback | Validation Required | Method |
|----------|---------------------|--------|
| FR-01 (analytics) | Confirm privacy concerns | Survey + opt-in design review |
| FR-02 (`--watch`) | Technical feasibility | Spike: SSE vs polling |
| FB-02 (autopilot dry-run) | Root cause | Reproduce with user plan |
| UX-01 (command palette) | Command coverage audit | Inventory all commands |

---

## Action Items

| ID | Feedback Ref | Action | Owner | Target |
|----|--------------|--------|-------|--------|
| ACT-01 | FB-01, FB-04 | Add Bun detection + auto-install to `setup` | Core | v1.2 |
| ACT-02 | FB-02 | Fix `autopilot --dry-run` task counting | Core | v1.2 |
| ACT-03 | FR-01 | Implement `analytics` command (opt-in) | Core | v1.2 |
| ACT-04 | FR-02 | Add `--watch` to `status` | Core | v1.3 |
| ACT-05 | UX-01 | Audit command palette coverage | UX | v1.2 |
| ACT-06 | DOC-02 | Add MCP setup guide | Docs | v1.2 |
| ACT-07 | General | Add `plan-taskos feedback` command | Core | v1.2 |
| ACT-08 | General | Deploy post-install survey (opt-in) | Product | v1.3 |

---

## Feedback Collection Improvements (Planned)

| Improvement | Target | Description |
|-------------|--------|-------------|
| In-CLI `feedback` command | v1.2 | `plan-taskos feedback "your thoughts"` → GitHub Discussion |
| Post-install survey | v1.3 | Optional, anonymous, 3 questions |
| Usage analytics (opt-in) | v1.2 | Per PRODUCT_ANALYTICS_SPEC.md |
| GitHub Issue templates | v1.2 | Bug report, feature request, question |
| Discord community | v1.3 | Real-time help, feedback loop |

---

## Next Review

**Date:** 2027-01-02 (monthly) or v1.2 release
**Trigger:** 20+ new feedback items or major release

---

*This report establishes baseline. Feedback volume expected to grow with adoption.*