# BUSINESS_LOGIC_SPECIFICATION — Core State Machines, Rules & Constraints

Grounded directly in observed source modules (`src/runner/lease-manager.ts`, `src/runner/proof-runner/state.ts`, `src/runner/proof-runner/index.ts`, `src/core/disjoint-prover.ts`, `src/cli-preflight.ts`, `src/runner/autopilot.ts`).

## 1. Micro-Task Lifecycle State Diagram

```mermaid
stateDiagram-v2
  [*] --> ready : plan init / compile-spec (deps done)
  ready --> claimed : claimTaskLease (BEGIN IMMEDIATE)
  claimed --> claimed : same sessionId renew
  claimed --> ready : manual reap OR expires_at <= now
  claimed --> verifying : completeMicroTask -> run verifyCommands
  verifying --> claimed : verify failed AND attempt < max_attempts (escalate tier)
  verifying --> blocked : attempt >= max_attempts (circuit breaker)
  verifying --> claimed : scope violation detected (reject, zero proof written)
  verifying --> sealed : verify exit 0 AND scope ok -> write proof + Merkle root
  blocked --> ready : human Wali Kelas unblocks / resets attempt
  sealed --> [*]
```

## 2. Core Logic Contracts

### A. Atomic Multi-Agent Lease Acquisition (`src/runner/lease-manager.ts`)
- **Preconditions:** Valid `taskUrn`, non-empty `agentRuntime` & `sessionId`.
- **Inputs:** `{ taskUrn, agentRuntime, sessionId, modelTier?, ttlSec = 900, baselineDirtyFiles? }`. *(Note: `proof-runner/state.ts` currently overrides `ttlSec: 1800` inside `handleLeaseClaim` — standardized via `PROP-08`).*
- **Processing Rules (Inside `store.transactionImmediate`):**
  1. Delete expired leases (`DELETE FROM leases WHERE expires_at <= nowIso`).
  2. Query active unreleased lease (`task_urn = ? AND expires_at > nowIso AND released = 0`).
  3. If none -> insert new lease + record `baseline_dirty_json`.
  4. If `existing.session_id === input.sessionId` -> renew `expires_at`, preserve prior `baseline_dirty_json` unless explicitly overwritten (`resolveBaselineFiles`).
  5. If different session holds lease -> reject with `error: "LEASE_CONFLICT"` + `existingLease`.
- **Audit Requirements:** Mirrors state into `.plan/<plan-id>/.leases.local.json`.

### B. Dependency, Sibling Scope & Circuit-Breaker Rules (`src/runner/proof-runner/`)
- **Parent Dependency Precondition:** `collectParentProofStatus` halts immediately (`DEPENDENCY_NOT_DONE`) unless all transitive `depends_on` tasks are `done` or `skipped` (collecting parent proof hashes for Merkle chaining).
- **Disjoint Prover & Concurrent Sibling Isolation:**
  - Static (`disjoint-prover.ts`): Two non-terminal tasks MAY share patterns *only* if one transitively `depends_on` the other; unserialized pairs sharing overlapping globs fail `lint` & emit `OwnershipConflict`.
  - Runtime (`collectSiblingScopePatterns`): Collects `owner_files` + `owner_globs` from active sibling leases (`released = 0 AND expires_at > nowIso`), concurrent leases since `leaseAcquiredAt`, and sibling proofs sealed since `leaseAcquiredAt` so files untouched in baseline cannot cross sibling fences.
- **Escalation & Circuit Breaker:**
  - On failing verify (`attemptNumber < max_attempts`): Status stays `in_progress` (zero proof file written), `attempts` increments, model tier escalates (e.g., `flash` -> `neon`), and `recordFailureEpisode` stores a redacted `failure` episode (`importance_bps: 8000`).
  - On `attemptNumber >= max_attempts`: `blockTask` sets `status = 'blocked'`, `delivery_stage = 'na'`, updates both SQLite `nodes` and `.plan/<id>/waves/*.json`, and releases the lease so other unblocked frontier tasks can proceed.

### C. Preflight (`cli-preflight.ts`) & Autopilot (`autopilot.ts`) Decision Table

| Check / Mode | Condition | Decision / Output |
|---|---|---|
| `preflight` (Default) | `criticalPathNodes.length > 0` OR `pitfalls.length > 0` | Emits warnings, exits `0` (`ok: true`) |
| `preflight --strict` | `criticalPathNodes.length > 0` OR `pitfalls.length > 0` | Exits `1` (`BLOCKED`, `ok: false`) |
| `autopilot --dry-run` | Disjoint ready frontier selected (`selectDisjointFrontier`) | Returns candidate workers without mutating swarm DB |
| `autopilot` (Live) | `frontier.length > 0` | Initializes swarm title (`initOrTitleSwarm`), adds disjoint workers, optional OS process spawn (`--spawn`) |
