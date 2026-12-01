# UX Continuous Improvement

**Product:** TaskOS (`@moonwitness/plan-taskos`)
**Version:** v1.1.1
**Document Version:** 1.0
**Status:** Baseline assessment
**Owner:** UX / Product

---

## Purpose

Establish a continuous UX quality process for TaskOS CLI and Observatory UI, ensuring visual consistency, accessibility, responsiveness, and workflow efficiency as the product evolves.

---

## Current UX State Assessment

### CLI Experience

| Dimension | Status | Score (1-5) | Notes |
|-----------|--------|-------------|-------|
| Command Discoverability | ⚠️ Needs Work | 2 | No `--help` hierarchy, missing commands in palette |
| Error Messages | ⚠️ Needs Work | 2 | Schema errors cryptic, no suggestions |
| Onboarding Flow | ✅ Good | 4 | `setup` → `serve --open` works well |
| Command Consistency | ✅ Good | 4 | Verb-noun pattern, consistent flags |
| Output Formatting | ✅ Good | 4 | Tables, colors, emoji, progress bars |
| Documentation | ⚠️ Needs Work | 3 | README comprehensive, but gaps in advanced |

### Observatory UI (Web)

| Dimension | Status | Score (1-5) | Notes |
|-----------|--------|-------------|-------|
| Visual Consistency | ✅ Good | 4 | Riot Design System, unified tokens |
| Accessibility | ⚠️ Needs Work | 2 | No audit, color contrast unverified |
| Responsive Behavior | ❌ Poor | 1 | Broken < 768px, no mobile testing |
| Navigation Clarity | ✅ Good | 4 | 4 tabs, clear icons, URL sync |
| Content Clarity | ✅ Good | 4 | Tooltips, empty states, legends |
| Interaction Friction | ✅ Good | 4 | Drag-drop, command palette, inspect |
| Feature Discoverability | ⚠️ Needs Work | 3 | Hidden features (palette, inspector) |
| Performance | ✅ Good | 4 | < 100ms interactions, SSE real-time |

---

## Visual Consistency

### Design Token System (Riot Design System)

| Token Category | Status | Coverage |
|----------------|--------|----------|
| Colors (semantic) | ✅ Complete | 100% |
| Spacing | ✅ Complete | 100% |
| Typography | ✅ Complete | 100% |
| Border Radius | ✅ Complete | 100% |
| Shadows | ✅ Complete | 100% |
| Animation | ✅ Complete | 100% |
| Z-Index | ✅ Complete | 100% |

**Token Drift Check:** Run `plan-taskos lint` includes token reference validation.

### Component Library

| Component | Status | Variants | Tests |
|-----------|--------|----------|-------|
| Button | ✅ | 4 (primary, secondary, ghost, danger) | Visual |
| Card | ✅ | 3 (default, elevated, outlined) | Visual |
| Table | ✅ | 2 (default, dense) | Visual |
| Modal | ✅ | 1 | Visual |
| Tooltip | ✅ | 1 | Visual |
| Badge | ✅ | 4 (status colors) | Visual |
| Avatar | ✅ | 2 (agent, user) | Visual |
| Progress | ✅ | 2 (bar, ring) | Visual |
| Command Palette | ✅ | 1 | Visual |
| Task Inspector | ✅ | 1 | Visual |

**Gap:** No Storybook for visual regression testing.

---

## Accessibility (A11y)

### Current Compliance (WCAG 2.1 AA)

| Criterion | Status | Notes |
|-----------|--------|-------|
| 1.1.1 Non-text Content | ⚠️ Partial | Icons need aria-labels |
| 1.3.1 Info & Relationships | ✅ Pass | Semantic HTML |
| 1.4.3 Contrast (Minimum) | ❌ Unknown | Not measured |
| 1.4.4 Resize Text | ✅ Pass | Rem units, no fixed px |
| 2.1.1 Keyboard | ⚠️ Partial | Palette works, tabs need focus |
| 2.4.3 Focus Order | ⚠️ Partial | Logical but not verified |
| 2.4.7 Focus Visible | ❌ Fail | No focus styles on custom elements |
| 3.2.1 On Focus | ✅ Pass | No unexpected changes |
| 4.1.2 Name, Role, Value | ⚠️ Partial | Custom components need ARIA |

### Required Actions

| Action | Priority | Effort |
|--------|----------|--------|
| Add focus-visible styles to all interactive elements | High | Low |
| Audit color contrast ratios | High | Medium |
| Add ARIA labels to icon-only buttons | Medium | Low |
| Implement keyboard navigation for all tabs | Medium | Low |
| Add skip-to-main-content link | Low | Low |
| Automated a11y testing in CI (axe-core) | High | Medium |

---

## Responsive Behavior

### Breakpoint Coverage

| Breakpoint | Status | Issues |
|------------|--------|--------|
| Desktop (≥1024px) | ✅ Full | Primary target |
| Tablet (768-1023px) | ⚠️ Partial | Flow board horizontal scroll |
| Mobile (<768px) | ❌ Broken | Tabs overflow, cards stack poorly |

### Mobile-Specific Issues

1. **Tab Bar**: 4 tabs overflow, no scroll or hamburger
2. **Riot Stage**: Boss HP bar too wide, agent cards don't stack
3. **Flow Board**: Kanban columns need horizontal scroll indicator
4. **Command Palette**: Works but needs touch-friendly sizing
5. **Task Inspector**: Side panel needs bottom sheet pattern

### Responsive Testing Plan

- [ ] Add Chrome DevTools device toolbar to CI
- [ ] Visual regression at 375px, 768px, 1024px, 1440px
- [ ] Touch target minimum 44x44px
- [ ] Viewport meta tag verified

---

## Navigation & Information Architecture

### Current IA (Observatory)

```
Observatory (Root)
├── Riot Stage (/riot)          # Real-time agent visualization
├── Flow Board (/flow)          # Kanban-style task board
├── Task Inspector (/inspect)   # Universal task detail
├── Command Palette (⌘K)        # Global command search
└── Settings (/settings)        # Config, agents, plans
```

### Navigation Issues

| Issue | Severity | Fix |
|-------|----------|-----|
| No breadcrumb in Task Inspector | Low | Add plan > wave > task path |
| Settings tab hidden in palette only | Medium | Add to tab bar or profile menu |
| No deep linking to specific task | Medium | URL already supports `?task=CODE` |
| Tab order not customizable | Low | User preference |

---

## Content Clarity

### Terminology Audit

| Term | Used In | Clear? | Alternative |
|------|---------|--------|-------------|
| "Plan" | CLI, UI | ✅ | — |
| "Wave" | CLI, UI | ✅ | — |
| "Task" | CLI, UI | ✅ | — |
| "Crayon" | README, UI | ⚠️ Metaphor | Keep as brand |
| "Lease" | CLI, UI | ⚠️ Technical | "Task Lock" |
| "Claim" | CLI, UI | ✅ | — |
| "Verify" | CLI, UI | ✅ | — |
| "Complete" | CLI, UI | ✅ | — |
| "Autopilot" | CLI | ✅ | — |
| "DAG-Merkle" | CLI, docs | ❌ Jargon | "Proof" in UI |

### Empty States

| Screen | Empty State | Action CTA |
|--------|-------------|------------|
| Riot Stage (no agents) | "No agents connected" | "Run `plan-taskos setup`" |
| Flow Board (no plan) | "No plan loaded" | "Create plan: `plan-taskos init`" |
| Task Inspector (no selection) | "Select a task" | Click task on board |
| Command Palette (no results) | "No matches" | — |

---

## Interaction Friction

### Measured Friction Points

| Interaction | Steps | Time | Friction Score |
|-------------|-------|------|----------------|
| Create plan → first task | 3 commands | ~2 min | Low |
| Claim → verify → complete | 3 commands | ~5 min | Medium |
| Open Observatory → see agents | 1 command | ~3 sec | Low |
| Find command in palette | 1 keystroke | ~1 sec | Low |
| Debug failed verification | 2-4 commands | ~10 min | High |

### High-Friction Workflows

1. **Failed Verification Debugging**
   - Current: `verify` → read output → `recall` → `impact` → edit → `verify`
   - Target: Inline error suggestions, one-click fix

2. **Schema Validation Errors**
   - Current: Cryptic AJV output
   - Target: Human-readable messages with examples

3. **Multi-Plan Context Switching**
   - Current: `status <plan-id>` each time
   - Target: Recent plans in palette, default plan config

---

## Feature Discoverability

### Hidden Features (Not in Help/Palette)

| Feature | Location | Discovery Rate |
|---------|----------|----------------|
| `plan-taskos recall` | CLI only | Low |
| `plan-taskos impact` | CLI only | Low |
| `plan-taskos export-swarm` | CLI only | None |
| `plan-taskos sync` | CLI only | None |
| `plan-taskos reconcile` | CLI only | None |
| `plan-taskos ask` | CLI only | Low |
| Task Inspector (detail) | UI only | Medium |
| CLASH!! animation | UI only | High (delight) |

### Discoverability Improvements

| Improvement | Target |
|-------------|--------|
| Add all commands to `⌘K` palette | v1.2 |
| Tooltips with keyboard shortcuts | v1.2 |
| "Did you know?" tips on empty states | v1.3 |
| Interactive tutorial (first run) | v1.3 |

---

## Design Token Drift Prevention

### Current Process

1. Tokens defined in `ui/src/styles/tokens.css`
2. Referenced via CSS custom properties
3. No automated drift detection

### Required Process

- [ ] Add `stylelint` with token reference rules
- [ ] CI check: all color values must reference tokens
- [ ] Visual regression testing (Chromatic/Percy)
- [ ] Design token documentation (auto-generated)

---

## Component Duplication Audit

| Component | Instances | Consolidated? |
|-----------|-----------|---------------|
| Button | 12 | ✅ Single component |
| Card | 8 | ✅ Single component |
| Table | 3 | ✅ Single component |
| Modal | 2 | ✅ Single component |
| Loading Spinner | 5 | ⚠️ 2 variants |
| Icon | 47 | ✅ Icon system |
| Tooltip | 15 | ✅ Single component |

---

## User Workflow Efficiency

### Core Workflow: Plan → Execute → Complete

| Step | Current Time | Target | Gap |
|------|--------------|--------|-----|
| `init` → plan created | 5s | 3s | -2s |
| `wave add` × 3 | 15s | 10s | -5s |
| `task add` × 10 | 60s | 30s | -30s |
| `autopilot --dry-run` | 3s | 2s | -1s |
| `next --claim` | 2s | 1s | -1s |
| `verify` (tests pass) | 45s | 30s | -15s |
| `complete --commit` | 5s | 3s | -2s |
| **Total (10 tasks)** | **~11 min** | **~6 min** | **-5 min** |

### Optimization Opportunities

1. **Batch task add**: `task add --from-file tasks.json`
2. **Parallel verify**: Run independent task verifications concurrently
3. **Smart defaults**: Infer wave from task dependencies
4. **Commit automation**: `--auto-commit` flag on complete

---

## Continuous Improvement Process

### Monthly UX Review (30 min)

| Activity | Owner | Output |
|----------|-------|--------|
| Review analytics (when available) | UX | Friction hotspots |
| Review feedback (USER_FEEDBACK_REPORT.md) | UX | Prioritized issues |
| Accessibility spot-check | UX | Regression report |
| Visual regression review | UX | Token drift report |
| Usability test (1 user) | UX | Observations |

### Quarterly UX Audit (2 hours)

| Activity | Owner | Output |
|----------|-------|--------|
| Full heuristic evaluation | UX | Scorecard |
| Competitive analysis | UX | Gap report |
| Design system audit | UX | Token/component health |
| Mobile usability test | UX | Mobile scorecard |
| Accessibility audit (axe) | UX | WCAG compliance |

---

## Action Items

| ID | Area | Action | Priority | Target |
|----|------|--------|----------|--------|
| UX-01 | A11y | Add focus-visible styles | High | v1.2 |
| UX-02 | A11y | Audit color contrast | High | v1.2 |
| UX-03 | A11y | Add axe-core to CI | High | v1.2 |
| UX-04 | Responsive | Fix mobile layout (<768px) | High | v1.2 |
| UX-05 | Responsive | Add tablet breakpoints | Medium | v1.3 |
| UX-06 | Content | Human-readable schema errors | High | v1.2 |
| UX-07 | Content | Rename "Lease" → "Task Lock" in UI | Medium | v1.2 |
| UX-08 | Discoverability | Add all commands to `⌘K` palette | High | v1.2 |
| UX-09 | Discoverability | Add tooltips with shortcuts | Medium | v1.2 |
| UX-10 | Workflow | Batch task add from file | Medium | v1.3 |
| UX-11 | Workflow | Inline verification error suggestions | High | v1.3 |
| UX-12 | Process | Add visual regression testing | Medium | v1.2 |
| UX-13 | Process | Monthly UX review cadence | High | Ongoing |

---

## Measurement (Post-Analytics v1.2)

| Metric | Target | Measurement |
|--------|--------|-------------|
| Command palette usage | > 50% sessions | `obs.command_palette` |
| Task Inspector open rate | > 30% sessions | `obs.task_inspect` |
| Error message click-through | > 20% | `err.validation` → `cmd.execute` |
| Mobile session share | < 10% (baseline) | `obs.page_view` platform |
| A11y violation count | 0 critical | axe-core CI |

---

*Next review: 2027-01-02 or v1.2 release*