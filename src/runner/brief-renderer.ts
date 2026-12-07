import type { ModelTier, RiskTier } from "../core/types.js";

export interface MicroBriefRenderContext {
  readonly identity: {
    readonly urn: string;
    readonly code: string;
    readonly wave: string;
    readonly modelTier: ModelTier;
    readonly riskTier: RiskTier;
    readonly attempts: number;
    readonly maxAttempts: number;
  };
  readonly scope: {
    readonly ownerFiles: readonly string[];
    readonly readOnlyRefs: readonly string[];
  };
  readonly spec: {
    readonly title: string;
    readonly exactSpecExcerpt: string;
    readonly doNotExcerpt: string;
    readonly acceptanceCriteria: readonly string[];
    readonly verifyCommands: readonly string[];
    readonly commitTemplate: string;
  };
  readonly cognitiveContext: {
    readonly siblingProofs: readonly { code: string; envelopeSha256: string }[];
    readonly matchedInvariants: readonly { id: string; rule: string }[];
    readonly linkedAdrs: readonly { urn: string; title: string }[];
    readonly pitfalls: readonly { summary: string; failurePattern: string; file: string }[];
    readonly evidenceIds: readonly string[];
  };
}

export interface RenderedMicroBrief {
  readonly markdown: string;
  readonly truncated: boolean;
}

interface RenderBudgetFlags {
  includeSpec: boolean;
  specText: string;
  includeReadOnlyRefs: boolean;
  includeDoNot: boolean;
  includeCommitTemplate: boolean;
  includeSiblingProofs: boolean;
  includeMatchedInvariants: boolean;
  includeLinkedAdrs: boolean;
  includeEvidenceIds: boolean;
}

function assembleBriefMarkdown(ctx: MicroBriefRenderContext, flags: RenderBudgetFlags): string {
  const lines: string[] = [
    ...renderIdentityBlock(ctx),
    "",
    ...renderScopeBlock(ctx, flags.includeReadOnlyRefs),
    "",
    ...renderSpecBlock(ctx, flags),
    "",
    ...renderCognitiveContextBlock(ctx, flags),
  ];
  return lines.join("\n");
}

export function renderMicroBrief(ctx: MicroBriefRenderContext, maxChars = 3200): RenderedMicroBrief {
  const fullFlags: RenderBudgetFlags = {
    includeSpec: true,
    specText: ctx.spec.exactSpecExcerpt || "_(none)_",
    includeReadOnlyRefs: true,
    includeDoNot: true,
    includeCommitTemplate: true,
    includeSiblingProofs: true,
    includeMatchedInvariants: true,
    includeLinkedAdrs: true,
    includeEvidenceIds: true,
  };
  const fullMarkdown = assembleBriefMarkdown(ctx, fullFlags);
  if (fullMarkdown.length <= maxChars) {
    return { markdown: fullMarkdown, truncated: false };
  }

  // Priority section-budgeted truncation: keep Verify Commands, Acceptance Criteria,
  // and Top Pitfalls intact by shrinking spec excerpt first, then dropping lower-priority
  // optional sub-blocks in reverse priority order.
  const trimOrder: Array<keyof Omit<RenderBudgetFlags, "includeSpec" | "specText">> = [
    "includeEvidenceIds",
    "includeLinkedAdrs",
    "includeReadOnlyRefs",
    "includeSiblingProofs",
    "includeMatchedInvariants",
    "includeCommitTemplate",
    "includeDoNot",
  ];

  const flags: RenderBudgetFlags = { ...fullFlags, specText: "" };
  const specMarker = "\n…[truncated]";

  for (let step = 0; step <= trimOrder.length; step += 1) {
    const baseWithoutSpec = assembleBriefMarkdown(ctx, flags);
    if (baseWithoutSpec.length <= maxChars) {
      const remaining = maxChars - baseWithoutSpec.length;
      const rawSpec = ctx.spec.exactSpecExcerpt;
      if (rawSpec && remaining > specMarker.length + 12) {
        const keep = remaining - specMarker.length;
        flags.specText = `${rawSpec.slice(0, keep).trimEnd()}${specMarker}`;
      } else if (rawSpec && remaining >= "…[truncated]".length) {
        flags.specText = "…[truncated]";
      } else {
        flags.specText = rawSpec ? "" : "_(none)_";
        if (!rawSpec && baseWithoutSpec.length <= maxChars) {
          return { markdown: baseWithoutSpec, truncated: true };
        }
      }
      const candidate = assembleBriefMarkdown(ctx, flags);
      if (candidate.length <= maxChars) {
        return { markdown: candidate, truncated: true };
      }
      // If empty spec marker was slightly over, retry with empty specText.
      flags.specText = "";
      const withoutSpec = assembleBriefMarkdown(ctx, flags);
      if (withoutSpec.length <= maxChars) {
        return { markdown: withoutSpec, truncated: true };
      }
    }
    if (step < trimOrder.length) {
      const key = trimOrder[step]!;
      flags[key] = false;
    }
  }

  // Absolute fallback only when maxChars is smaller than the mandatory protected core.
  const fallback = assembleBriefMarkdown(ctx, flags);
  const marker = "\n\n…[truncated]";
  const keep = Math.max(0, maxChars - marker.length);
  return {
    markdown: `${fallback.slice(0, keep)}${marker}`.slice(0, maxChars),
    truncated: true,
  };
}

function renderIdentityBlock(ctx: MicroBriefRenderContext): string[] {
  return [
    `# Micro-Brief: ${ctx.identity.code} (${ctx.identity.wave})`,
    "",
    `**URN:** \`${ctx.identity.urn}\``,
    `**Model:** ${ctx.identity.modelTier} | **Risk:** ${ctx.identity.riskTier} | ` +
      `**Attempt:** ${ctx.identity.attempts}/${ctx.identity.maxAttempts}`,
    "",
  ];
}

function renderScopeBlock(ctx: MicroBriefRenderContext, includeReadOnlyRefs = true): string[] {
  const lines: string[] = ["## Scope (Write Allowlist)"];
  for (const ownerFile of ctx.scope.ownerFiles) lines.push(`- \`${ownerFile}\``);
  if (!includeReadOnlyRefs || ctx.scope.readOnlyRefs.length === 0) return lines;
  lines.push("", "### Read-Only Refs");
  for (const readOnlyRef of ctx.scope.readOnlyRefs) lines.push(`- \`${readOnlyRef}\``);
  return lines;
}

function renderSpecBlock(ctx: MicroBriefRenderContext, flags: RenderBudgetFlags): string[] {
  const lines: string[] = ["## Exact Spec & DO / DO-NOT", ""];
  if (flags.includeSpec && flags.specText) {
    lines.push("### Spec", flags.specText, "");
  }
  if (flags.includeDoNot && ctx.spec.doNotExcerpt) {
    lines.push("### DO NOT", ctx.spec.doNotExcerpt, "");
  }
  lines.push("### Acceptance Criteria");
  for (const criterion of ctx.spec.acceptanceCriteria) lines.push(`- [ ] ${criterion}`);
  lines.push("", "### Verify Commands");
  for (const verifyCommand of ctx.spec.verifyCommands) {
    lines.push("```sh", verifyCommand, "```");
  }
  if (flags.includeCommitTemplate) {
    lines.push("", "### Commit Template", `\`${ctx.spec.commitTemplate}\``);
  }
  return lines;
}

function renderCognitiveContextBlock(ctx: MicroBriefRenderContext, flags: RenderBudgetFlags): string[] {
  const lines: string[] = ["## Cognitive Context (2-Hop + Pitfalls)", ""];
  const context = ctx.cognitiveContext;

  if (flags.includeSiblingProofs && context.siblingProofs.length > 0) {
    lines.push("### Last 2 Sibling Proofs (Same Files)");
    for (const proof of context.siblingProofs) {
      lines.push(`- \`${proof.code}\` → \`${proof.envelopeSha256.slice(0, 16)}...\``);
    }
    lines.push("");
  }

  if (flags.includeMatchedInvariants && context.matchedInvariants.length > 0) {
    lines.push("### Matched Invariants");
    for (const invariant of context.matchedInvariants) {
      lines.push(`- **${invariant.id}**: ${invariant.rule}`);
    }
    lines.push("");
  }

  if (flags.includeLinkedAdrs && context.linkedAdrs.length > 0) {
    lines.push("### Linked ADRs");
    for (const adr of context.linkedAdrs) {
      lines.push(`- \`${adr.urn}\` — ${adr.title}`);
    }
    lines.push("");
  }

  if (context.pitfalls.length > 0) {
    lines.push("### Top 3 Redacted Pitfalls");
    for (const pitfall of context.pitfalls) {
      lines.push(`- **${pitfall.file}**: ${pitfall.summary} (pattern: \`${pitfall.failurePattern}\`)`);
    }
    lines.push("");
  }

  if (flags.includeEvidenceIds && context.evidenceIds.length > 0) {
    lines.push("### Evidence References");
    for (const evidenceId of context.evidenceIds) lines.push(`- ${evidenceId}`);
    lines.push("");
  }

  return lines;
}
