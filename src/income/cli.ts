/**
 * Income Engine — CLI surface (W2-01).
 *
 * `plan-taskos income <atom|ledger|decision|report>`.
 *
 * Exit codes: 0 success/clean, 2 gate failure or unresolved attention,
 * 1 usage error.
 */

import type { BrainStorageDriver } from "../brain/storage.js";
import { resolveCiState } from "./ci.js";
import { sealReleaseAtom } from "./atoms.js";
import { appendReleaseAtom, verifyReleaseChain } from "./ledger.js";
import { recordDecision, listDecisions, recheckDecisionPremises } from "./decisions.js";
import { buildWitnessReport } from "./witness.js";
import type { DecisionStatus, LedgerEntry, PremiseKind, WitnessReport } from "./types.js";

const PREMISE_KINDS: readonly PremiseKind[] = ["file-sha256", "file-exists", "task-done"];

/** Read ledger rows in sequence order for the `income ledger` listing. */
function listLedger(store: BrainStorageDriver): LedgerEntry[] {
  const rows = store.all(
    "SELECT seq, atom_sha256, prev_atom_sha256, merkle_root, recorded_at FROM income_release_ledger ORDER BY seq ASC"
  ) as Array<{
    seq: number;
    atom_sha256: string;
    prev_atom_sha256: string;
    merkle_root: string;
    recorded_at: string;
  }>;
  return rows.map((r) => ({
    schema_version: "1.0.0" as const,
    seq: r.seq,
    atom_sha256: r.atom_sha256,
    prev_atom_sha256: r.prev_atom_sha256,
    merkle_root: r.merkle_root,
    recorded_at: r.recorded_at,
  }));
}

interface IncomeCliArgs {
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

function fail(message: string): never {
  process.stderr.write(`income: ${message}\n`);
  process.exitCode = 1;
  throw new Error(message);
}

function flagString(flags: IncomeCliArgs["flags"], key: string): string | undefined {
  const value = flags[key];
  return typeof value === "string" ? value : undefined;
}

function flagStrings(flags: IncomeCliArgs["flags"], key: string): string[] {
  const value = flags[key];
  if (value === undefined) return [];
  if (typeof value === "string") return [value];
  // Repeated flags may be collected by the parser as final positional-style
  // arrays; support comma-separated as well.
  return String(value)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function parsePremises(raw: readonly string[]): Array<{ kind: PremiseKind; ref: string; value: string }> {
  return raw.map((entry) => {
    const [kind, ref, ...rest] = entry.split(":");
    if (!kind || !ref || !PREMISE_KINDS.includes(kind as PremiseKind)) {
      fail(`invalid premise "${entry}" (expected kind:ref[:value], kind in ${PREMISE_KINDS.join("|")})`);
    }
    return { kind: kind as PremiseKind, ref, value: rest.join(":") };
  });
}

function renderReport(report: WitnessReport): string {
  const lines = [
    `Witness report ${report.report_id.slice(0, 16)}... (plan ${report.plan_id || "all"})`,
    `window:       ${report.since} .. ${report.until}`,
    `atoms:        ${report.atoms.length}`,
    `artifacts:    ${report.artifacts.length}`,
    `proofs:       ${report.proof_count} (sum duration ${report.duration_ms} ms)`,
    `ledger root:  ${report.merkle_root || "(empty)"}`,
    `chain valid:  ${report.chain_valid}`,
    `revenue:      measured=${report.revenue.measured} - ${report.revenue.reason}`,
    `cost:         measured=${report.cost.measured} - ${report.cost.reason}`,
  ];
  if (report.attention.length > 0) {
    lines.push("attention:");
    for (const item of report.attention) lines.push(`  - [${item.kind}] ${item.ref}: ${item.message}`);
  }
  return lines.join("\n");
}

async function cmdIncomeAtom(
  repoRoot: string,
  store: BrainStorageDriver,
  args: IncomeCliArgs,
  json: boolean
): Promise<void> {
  const sha = args.positional[1];
  if (!sha) fail("income atom requires <commit-sha>");
  const slug = flagString(args.flags, "slug");
  const planId = flagString(args.flags, "plan") ?? "";

  const ci = resolveCiState(repoRoot, sha, slug);
  if (ci.state !== "green") {
    const payload = { ok: false, reason: `ci state is not green: ${ci.state}`, ci };
    process.stdout.write(`${json ? JSON.stringify(payload, null, 2) : `REFUSED: ${payload.reason}`}\n`);
    process.exitCode = 2;
    return;
  }

  const sealed = await sealReleaseAtom(store, {
    commitSha: sha,
    planId,
    ciState: ci.state,
    ciSource: ci.source,
    ciRunId: ci.runId,
    ciRunUrl: ci.runUrl,
  });
  if (!sealed.ok) {
    const payload = { ok: false, reason: sealed.reason };
    process.stdout.write(`${json ? JSON.stringify(payload, null, 2) : `REFUSED: ${sealed.reason}`}\n`);
    process.exitCode = 2;
    return;
  }
  const entry = appendReleaseAtom(store, sealed.atom);
  const payload = { ok: true, atom: sealed.atom, ledger: entry };
  process.stdout.write(
    `${json ? JSON.stringify(payload, null, 2) : `sealed atom ${sealed.atom.atom_sha256.slice(0, 16)}... at ledger seq ${entry.seq}`}\n`
  );
}

function cmdIncomeLedger(store: BrainStorageDriver, args: IncomeCliArgs, json: boolean): void {
  if (args.flags.verify) {
    const chain = verifyReleaseChain(store);
    process.stdout.write(`${json ? JSON.stringify(chain, null, 2) : `chain valid: ${chain.valid}${chain.valid ? "" : ` (broken at seq ${chain.broken_at_seq})`}`}\n`);
    if (!chain.valid) process.exitCode = 2;
    return;
  }
  const rows = listLedger(store);
  if (json) {
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }
  if (rows.length === 0) {
    process.stdout.write("ledger is empty\n");
    return;
  }
  for (const row of rows) {
    process.stdout.write(`seq ${row.seq} atom ${row.atom_sha256.slice(0, 16)}... root ${row.merkle_root.slice(0, 16)}...\n`);
  }
}

function cmdIncomeDecision(
  repoRoot: string,
  store: BrainStorageDriver,
  args: IncomeCliArgs,
  json: boolean
): void {
  const sub = args.positional[1];
  if (!sub) fail("income decision requires <record|list|recheck>");

  if (sub === "record") {
    const id = args.positional[2];
    const title = flagString(args.flags, "title");
    const chosen = flagString(args.flags, "chosen");
    const rationale = flagString(args.flags, "rationale") ?? "";
    if (!id || !title || !chosen) fail("income decision record requires <id> --title --chosen");
    const record = recordDecision(store, {
      decisionId: id,
      title,
      chosen,
      alternatives: flagStrings(args.flags, "alternative"),
      rationale,
      premises: parsePremises(flagStrings(args.flags, "premise")),
      taskUrn: flagString(args.flags, "task"),
      supersedes: flagString(args.flags, "supersedes"),
    });
    process.stdout.write(`${json ? JSON.stringify(record, null, 2) : `recorded decision ${record.decision_id} (${record.status})`}\n`);
    return;
  }

  if (sub === "list") {
    const status = (flagString(args.flags, "status") ?? "all") as DecisionStatus | "all";
    const rows = listDecisions(store, status);
    process.stdout.write(`${json ? JSON.stringify(rows, null, 2) : rows.map((r) => `${r.decision_id} [${r.status}] ${r.title}`).join("\n") || "(none)"}\n`);
    return;
  }

  if (sub === "recheck") {
    const rows = recheckDecisionPremises(store, repoRoot);
    const needing = rows.filter((r) => r.status === "needs_review");
    process.stdout.write(`${json ? JSON.stringify(rows, null, 2) : `rechecked ${rows.length} decision(s); ${needing.length} need review`}\n`);
    if (needing.length > 0) process.exitCode = 2;
    return;
  }

  fail(`unknown income decision subcommand: ${sub}`);
}

function cmdIncomeReport(store: BrainStorageDriver, repoRoot: string, args: IncomeCliArgs, json: boolean): void {
  const report = buildWitnessReport(store, repoRoot, {
    since: flagString(args.flags, "since"),
    until: flagString(args.flags, "until"),
    planId: flagString(args.flags, "plan") ?? "",
  });
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : renderReport(report)}\n`);
  if (report.attention.some((a) => a.kind === "chain_break")) process.exitCode = 2;
}

/**
 * Dispatch `plan-taskos income <subcommand>`.
 *
 * `args.positional[0]` is the subcommand (`atom`, `ledger`, `decision`,
 * `report`); the command name itself is `positional[0]` from the CLI parser.
 */
export async function cmdIncome(
  repoRoot: string,
  args: IncomeCliArgs,
  store: BrainStorageDriver,
  json: boolean
): Promise<void> {
  const sub = args.positional[0];
  switch (sub) {
    case "atom":
      return cmdIncomeAtom(repoRoot, store, args, json);
    case "ledger":
      return cmdIncomeLedger(store, args, json);
    case "decision":
      return cmdIncomeDecision(repoRoot, store, args, json);
    case "report":
      return cmdIncomeReport(store, repoRoot, args, json);
    case undefined:
      fail("income requires a subcommand: atom | ledger | decision | report");
      return;
    default:
      fail(`unknown income subcommand: ${sub}`);
  }
}
