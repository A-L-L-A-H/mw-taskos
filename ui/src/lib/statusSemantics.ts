import type { BadgeVariant } from "@moonwitness/ui/components/badge";

/**
 * Canonical Observatory semantic badge mapping across WorkGraph, CommandView,
 * FlowBoard, GovernanceView, and TaskDrawers.
 */
export function normalizeTaskBadgeVariant(rawState: string): BadgeVariant {
  const s = rawState.trim().toLowerCase();
  if (s === "done" || s === "sealed" || s === "completed") return "success";
  if (s === "active" || s === "in_progress" || s === "claimed" || s === "verifying" || s === "review") return "cyan";
  if (s === "ready" || s === "todo" || s === "pending") return "primary";
  if (s === "blocked" || s === "failed" || s === "errored") return "destructive";
  if (s === "skipped" || s === "cancelled") return "default";
  return "warning";
}

export function normalizeRiskBadgeVariant(rawRisk: string): BadgeVariant {
  const r = rawRisk.trim().toUpperCase();
  if (r === "R3" || r === "R4") return "destructive";
  if (r === "R2") return "warning";
  return "default";
}
