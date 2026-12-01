import type { PlanTaskIR } from "./types.js";

export type VerifyCommandViolationCode = "EMPTY_VERIFY_COMMAND" | "DUMMY_VERIFY_COMMAND";

export interface VerifyCommandViolation {
  readonly code: VerifyCommandViolationCode;
  readonly cmd: string;
  readonly reason: string;
  readonly matchedRule: string;
}

export interface VerifyCommandPolicyOptions {
  /** Allow non-executable / placeholder verify commands globally (e.g. docs-only plans). */
  readonly allowNonExecutable?: boolean;
  /** Per-task-code overrides allowing non-executable checks. */
  readonly allowNonExecutableTasks?: readonly string[];
}

const NON_EXECUTABLE_OVERRIDE_RE =
  /(?:^|\s)(?:#\s*allow-non-executable\b|\[allow-non-executable\]|\[non-executable\])/i;

const SHELL_NOOP_RE =
  /^(?::|(?:\/(?:usr\/)?bin\/)?true|exit(?:\s+0)?|nop|noop|pass|sleep\s+\d+(?:\.\d+)?[smhd]?)$/i;

const PRINT_ONLY_RE = /^(?:echo|printf|write-output|write-host)(?:\s+.*)?$/i;

const TOOL_VERSION_NAMES =
  "bun|node|npm|pnpm|yarn|npx|python3?|pip3?|git|tsc|tsx|vitest|jest|" +
  "cargo|rustc|go|deno|docker|gh|jq|curl|pwsh|powershell|bash|sh";
const VERSION_OR_HELP_RE = new RegExp(
  `^(?:${TOOL_VERSION_NAMES})\\s+(?:--version|-v|-V|version|--help|-h)$`
);

const ENV_INFO_ONLY_RE = /^(?:pwd|whoami|date|uname)(?:\s+-[a-zA-Z0-9-]+)*$/;

const PLACEHOLDER_LITERAL_RE = /^(?:todo|tbd|fixme|placeholder|n\/a|none)$/i;

const PASSTHROUGH_PIPE_SINK_RE = /^(?:cat|tee(?:\s+\S+)?|true|:)$/i;

/**
 * Returns true when the character at `i` starts a segment delimiter.
 */
function isDelimiterAt(input: string, i: number, operator: "compound" | "pipe"): boolean {
  const ch = input[i];
  if (operator === "compound") {
    if (ch === "&" && input[i + 1] === "&") return true;
    if (ch === "|" && input[i + 1] === "|") return true;
    return ch === ";";
  }
  return ch === "|" && input[i + 1] !== "|" && input[i - 1] !== "|";
}

/**
 * Splits a shell command string by a delimiter pattern outside single/double quotes.
 */
function splitUnquoted(input: string, operator: "compound" | "pipe"): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    if (isDelimiterAt(input, i, operator)) {
      parts.push(current);
      current = "";
      if (operator === "compound" && ch !== ";") i++;
      continue;
    }

    current += ch;
  }

  parts.push(current);
  return parts;
}

function stripLeadingEnvAssignments(segment: string): string {
  let s = segment.trim();
  // Strip wrapping parentheses for simple subshells like `(true)`
  while (s.startsWith("(") && s.endsWith(")")) {
    s = s.slice(1, -1).trim();
  }
  // Strip leading VAR=VALUE prefixes
  const envPrefixRe = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+/;
  while (envPrefixRe.test(s)) {
    s = s.replace(envPrefixRe, "").trim();
  }
  return s;
}

function matchSingleAtomicDummy(rawSegment: string): { matchedRule: string; reason: string } | null {
  const normalized = stripLeadingEnvAssignments(rawSegment);
  if (!normalized) {
    return { matchedRule: "empty-segment", reason: "empty command segment" };
  }
  if (SHELL_NOOP_RE.test(normalized)) {
    return {
      matchedRule: "shell-noop",
      reason: "shell no-op command does not verify behavior",
    };
  }
  if (VERSION_OR_HELP_RE.test(normalized)) {
    return {
      matchedRule: "version-or-help-only",
      reason: "version/help check does not verify task deliverables",
    };
  }
  if (PRINT_ONLY_RE.test(normalized)) {
    return {
      matchedRule: "print-only",
      reason: "echo/print-only command does not verify behavior",
    };
  }
  if (ENV_INFO_ONLY_RE.test(normalized)) {
    return {
      matchedRule: "env-info-only",
      reason: "environment info command does not verify task deliverables",
    };
  }
  if (PLACEHOLDER_LITERAL_RE.test(normalized)) {
    return {
      matchedRule: "placeholder-literal",
      reason: "placeholder literal is not an executable verification command",
    };
  }
  return null;
}

function matchPipelineDummy(rawSegment: string): { matchedRule: string; reason: string } | null {
  const stages = splitUnquoted(rawSegment, "pipe")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (stages.length === 0) {
    return { matchedRule: "empty-segment", reason: "empty command segment" };
  }
  if (stages.length === 1) {
    return matchSingleAtomicDummy(stages[0]);
  }
  // If any downstream stage is a real verifier (not a dummy or passthrough sink like cat/tee), allow it.
  const firstMatch = matchSingleAtomicDummy(stages[0]);
  if (!firstMatch) return null;
  for (let i = 1; i < stages.length; i++) {
    const stageNorm = stripLeadingEnvAssignments(stages[i]);
    if (!PASSTHROUGH_PIPE_SINK_RE.test(stageNorm) && !matchSingleAtomicDummy(stageNorm)) {
      return null;
    }
  }
  return firstMatch;
}

export function hasNonExecutableOverride(cmd: string, acceptanceCriteria?: readonly string[]): boolean {
  if (NON_EXECUTABLE_OVERRIDE_RE.test(cmd)) return true;
  if (acceptanceCriteria) {
    for (const criterion of acceptanceCriteria) {
      if (NON_EXECUTABLE_OVERRIDE_RE.test(criterion)) return true;
    }
  }
  return false;
}

/**
 * V30: Check a single verify command against the realistic verify command policy.
 * Returns null if the command is acceptable, or a VerifyCommandViolation if rejected.
 */
export function checkVerifyCommand(
  cmd: string,
  options?: { readonly allowNonExecutable?: boolean; readonly acceptanceCriteria?: readonly string[] }
): VerifyCommandViolation | null {
  if (options?.allowNonExecutable || hasNonExecutableOverride(cmd, options?.acceptanceCriteria)) {
    return null;
  }

  const trimmed = cmd.trim();
  if (!trimmed) {
    return {
      code: "EMPTY_VERIFY_COMMAND",
      cmd,
      reason: "verify command must not be empty",
      matchedRule: "empty-command",
    };
  }

  const segments = splitUnquoted(trimmed, "compound")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (segments.length === 0) {
    return {
      code: "EMPTY_VERIFY_COMMAND",
      cmd,
      reason: "verify command must not be empty",
      matchedRule: "empty-command",
    };
  }

  let firstViolation: { matchedRule: string; reason: string } | null = null;
  for (const segment of segments) {
    const match = matchPipelineDummy(segment);
    if (!match) {
      // At least one realistic command exists in the compound chain.
      return null;
    }
    if (!firstViolation) {
      firstViolation = match;
    }
  }

  return {
    code: "DUMMY_VERIFY_COMMAND",
    cmd,
    reason: firstViolation!.reason,
    matchedRule: firstViolation!.matchedRule,
  };
}

/**
 * V30: Validate all verify commands for a PlanTaskIR.
 */
export function validateTaskVerifyCommands(
  task: PlanTaskIR,
  options?: VerifyCommandPolicyOptions
): VerifyCommandViolation[] {
  const allowTask =
    Boolean(options?.allowNonExecutable) ||
    Boolean(options?.allowNonExecutableTasks?.includes(task.code));

  if (allowTask) return [];

  const violations: VerifyCommandViolation[] = [];
  const commands = task.verification?.commands ?? [];
  for (const entry of commands) {
    const violation = checkVerifyCommand(entry.cmd, {
      allowNonExecutable: false,
      acceptanceCriteria: task.verification?.acceptance_criteria,
    });
    if (violation) {
      violations.push(violation);
    }
  }
  return violations;
}
