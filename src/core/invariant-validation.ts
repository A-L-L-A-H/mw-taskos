import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { globMatchesPath } from "./paths.js";
import type { RepoInvariantRule, ValidationIssue } from "./types.js";

interface RuleBuilder {
  id: string;
  rule: string;
  globPatterns: string[];
}

function parseInvariantLine(line: string, current: RuleBuilder): RuleBuilder {
  const trimmed = line.trim();
  if (trimmed.startsWith("### INV-")) {
    return { id: trimmed.replace("### ", "").trim(), rule: "", globPatterns: [] };
  }
  if (trimmed.startsWith("**Pattern:**") || trimmed.startsWith("Pattern:")) {
    const pattern = trimmed.split(":", 2)[1]?.trim();
    if (pattern) current.globPatterns.push(pattern);
    return current;
  }
  if (trimmed && current.id && !trimmed.startsWith("###")) {
    current.rule += (current.rule ? "\n" : "") + trimmed;
  }
  return current;
}

function buildRuleList(lines: string[]): RepoInvariantRule[] {
  const rules: RepoInvariantRule[] = [];
  let current: RuleBuilder = { id: "", rule: "", globPatterns: [] };
  for (const line of lines) {
    current = parseInvariantLine(line, current);
    if (line.trim().startsWith("### INV-") && current.id && current !== rules[rules.length - 1]) {
      if (rules.length > 0 && rules[rules.length - 1].id !== current.id) {
        rules.push({ ...current });
      }
    }
  }
  if (current.id) rules.push({ ...current });
  return rules;
}

export async function loadInvariantRules(repoRoot: string): Promise<RepoInvariantRule[]> {
  try {
    const rulesPath = join(repoRoot, ".agents", "rules", "learned-invariants.md");
    const content = await readFile(rulesPath, "utf8");
    return buildRuleList(content.split(/\r?\n/));
  } catch {
    return [];
  }
}

function matchInvariantsForPaths(
  ownerFiles: readonly string[],
  invariantRules: readonly RepoInvariantRule[]
): string[] {
  const matched = new Set<string>();
  for (const file of ownerFiles) {
    for (const rule of invariantRules) {
      for (const pattern of rule.globPatterns) {
        if (globMatchesPath(pattern, file)) {
          matched.add(rule.id);
          break;
        }
      }
    }
  }
  return Array.from(matched).sort();
}

export function validateInvariants(
  task: { code: string; governance: { owner_files?: readonly string[] } },
  waveId: string,
  invariantRules: readonly RepoInvariantRule[]
): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  const matched = matchInvariantsForPaths(task.governance.owner_files || [], invariantRules);
  if (matched.length > 0) {
    warnings.push({
      code: "INVARIANT_MATCH",
      message: `Task ${task.code} matches invariants: ${matched.join(", ")}`,
      taskCode: task.code,
      waveId,
    });
  }
  return warnings;
}