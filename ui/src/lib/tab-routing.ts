import type { TabId } from "../components/observatory-shell/constants.js";

/**
 * Pure tab-routing rules for action targets.
 *
 * Kept separate from `app-helpers.ts` so server-side/unit test imports never
 * pull the React runtime into the root `tsconfig.check.json` program. The root
 * package does not depend on `react`; only the `ui/` workspace does.
 */
const TARGET_RULES: readonly (readonly [string, TabId])[] = [
  ["workgraph", "flow"],
  ["flow", "flow"],
  ["operations", "operations"],
  ["lease", "operations"],
  ["governance", "operations"],
  ["gate", "operations"],
  ["proof", "reconciliation"],
  ["reconcil", "reconciliation"],
  ["timeline", "reconciliation"],
  ["swarm", "swarm"],
  ["thread", "swarm"],
  ["radar", "swarm"],
  ["agent", "swarm"],
  ["memory", "memory"],
  ["pitfall", "memory"],
  ["workspace", "memory"],
  ["atlas", "memory"],
  ["command", "command"],
  ["workboard", "command"],
];

export function tabForTarget(target: string, kind: string): TabId {
  if (kind === "inspect") return "command";
  if (kind === "claim") return "operations";
  for (const [needle, tab] of TARGET_RULES) {
    if (target.includes(needle)) return tab;
  }
  return "flow";
}

export function tabForVerify(target: string): TabId {
  if (target.includes("proof") || target.includes("reconcil")) return "reconciliation";
  if (target.includes("workgraph") || target.includes("flow")) return "flow";
  return "operations";
}
