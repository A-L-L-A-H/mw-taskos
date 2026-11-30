/**
 * T27 — Split-Authority GitHub Issues & Delivery Adapter.
 *
 * Generalizes `docs/roadmap/ISSUE-SYNC-CONTRACT.md` into a pure, testable
 * adapter: adaptive folding (plan | wave | task), managed-block fence with
 * human-note preservation, normalized content-hash no-op detection, bounded
 * apply batch (<=5), delivery close gate, and inbound issue intake.
 */

// Types
export * from "./github/types.js";

// Managed block handling
export { splitManagedBlock, extractManagedHash } from "./github/managed-block.js";

// Content hash
export { computeManagedContentHash } from "./github/content-hash.js";

// Rendering
export {
  renderPlanTrackingBody,
  renderWaveBody,
  renderTaskBody,
  renderTaskChecklist,
} from "./github/render.js";

// Operations planning
export { planGitHubOperations } from "./github/operations.js";

// Bounded apply
export { applyGitHubOperations } from "./github/apply.js";

// Delivery close gate
export { canCloseIssue } from "./github/delivery-close.js";

// Inbound intake
export { parseGitHubIssueToIntakeDraft } from "./github/intake.js";