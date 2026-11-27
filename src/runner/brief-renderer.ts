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

export function renderMicroBrief(ctx: MicroBriefRenderContext, maxChars = 3200): RenderedMicroBrief {
  const lines: string[] = [
    ...renderIdentityBlock(ctx),
    "",
    ...renderScopeBlock(ctx),
    "",
    ...renderSpecBlock(ctx),
    "",
    ...renderCognitiveContextBlock(ctx),
  ];
  const markdown = lines.join("\n");
  const truncated = markdown.length > maxChars;
  if (!truncated) return { markdown, truncated: false };
  const marker = "\n\n…[truncated]";
  const keep = Math.max(0, maxChars - marker.length);
  return {
    markdown: `${markdown.slice(0, keep)}${marker}`,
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

function renderScopeBlock(ctx: MicroBriefRenderContext): string[] {
  const lines: string[] = ["## Scope (Write Allowlist)"];
  for (const ownerFile of ctx.scope.ownerFiles) lines.push(`- \`${ownerFile}\``);
  if (ctx.scope.readOnlyRefs.length === 0) return lines;
  lines.push("", "### Read-Only Refs");
  for (const readOnlyRef of ctx.scope.readOnlyRefs) lines.push(`- \`${readOnlyRef}\``);
  return lines;
}

function renderSpecBlock(ctx: MicroBriefRenderContext): string[] {
  const lines: string[] = [
    "## Exact Spec & DO / DO-NOT",
    "",
    "### Spec",
    ctx.spec.exactSpecExcerpt || "_(none)_",
    "",
  ];
  if (ctx.spec.doNotExcerpt) {
    lines.push("### DO NOT", ctx.spec.doNotExcerpt, "");
  }
  lines.push("### Acceptance Criteria");
  for (const criterion of ctx.spec.acceptanceCriteria) lines.push(`- [ ] ${criterion}`);
  lines.push("", "### Verify Commands");
  for (const verifyCommand of ctx.spec.verifyCommands) {
    lines.push("```sh", verifyCommand, "```");
  }
  lines.push("", "### Commit Template", `\`${ctx.spec.commitTemplate}\``);
  return lines;
}

function renderCognitiveContextBlock(ctx: MicroBriefRenderContext): string[] {
  const lines: string[] = ["## Cognitive Context (2-Hop + Pitfalls)", ""];
  const context = ctx.cognitiveContext;

  if (context.siblingProofs.length > 0) {
    lines.push("### Last 2 Sibling Proofs (Same Files)");
    for (const proof of context.siblingProofs) {
      lines.push(`- \`${proof.code}\` → \`${proof.envelopeSha256.slice(0, 16)}...\``);
    }
    lines.push("");
  }

  if (context.matchedInvariants.length > 0) {
    lines.push("### Matched Invariants");
    for (const invariant of context.matchedInvariants) {
      lines.push(`- **${invariant.id}**: ${invariant.rule}`);
    }
    lines.push("");
  }

  if (context.linkedAdrs.length > 0) {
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

  if (context.evidenceIds.length > 0) {
    lines.push("### Evidence References");
    for (const evidenceId of context.evidenceIds) lines.push(`- ${evidenceId}`);
    lines.push("");
  }

  return lines;
}
