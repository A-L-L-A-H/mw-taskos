import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadPlanBundle } from "../src/core/loader.js";
import { validatePlanBundle } from "../src/core/validator.js";
import type { PlanTaskIR } from "../src/core/types.js";
import { validateEvidenceLedgerEntry, validateTaskQuality } from "../src/core/task-quality.js";

// --- evidence-bundle.test.ts ---
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          await rm(dir, { recursive: true, force: true });
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
        }
      }
    }
  }
});

async function makeDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeBundle(
  dir: string,
  overrides: {
    knowledge?: Record<string, unknown>;
    projections?: Record<string, unknown>;
    status?: string;
  } = {}
): Promise<void> {
  const planDir = join(dir, ".plan", "proofplan");
  const wavesDir = join(planDir, "waves");
  await mkdir(wavesDir, { recursive: true });
  await writeFile(join(planDir, "manifest.json"), JSON.stringify({
    schema_version: "1.0.0",
    plan_id: "proofplan",
    title: "Proof Plan",
    repo: { org: "moonwitness", name: "test", target_branch: "main" },
    adr_file: "ADR-000.md",
    execution_policy: {
      max_attempts_per_task: 3,
      default_model_tier: "flash",
      escalation_chain: ["flash", "neon"],
      require_clean_scope: true,
      auto_commit: false,
    },
    projections: { github_fold_mode: "task", taskos_project: "test", orm_project_code: "TEST" },
    waves: [{ id: "W1", title: "Wave 1", wave_file: ".plan/proofplan/wave-w1.json" }],
    documents: [],
  }), "utf8");
  await writeFile(join(wavesDir, "wave-w1.json"), JSON.stringify({
    schema_version: "1.0.0",
    plan_id: "proofplan",
    wave_id: "W1",
    title: "Wave 1",
    tasks: [{
      urn: "urn:mw:work:moonwitness/test/proofplan:W1/T01",
      code: "T01",
      kind: "task",
      title: "proof validator task",
      lifecycle: { status: overrides.status ?? "todo", delivery_stage: "local", attempts: 0 },
      governance: { owner_files: ["src/parser.ts"] },
      graph: { depends_on: [] },
      knowledge: overrides.knowledge ?? {},
      verification: { commands: [{ cmd: "npm test" }], acceptance_criteria: ["c1"] },
      projections: overrides.projections ?? {},
    }],
  }), "utf8");
}

async function validate(dir: string) {
  const bundle = await loadPlanBundle(dir, "proofplan");
  if (!bundle) throw new Error("bundle not loaded");
  return validatePlanBundle(bundle, { repoRoot: dir });
}

describe("validator evidence and proof cross-checks", () => {
  it("resolves spec anchors from repoRoot instead of the process cwd", async () => {
    const dir = await makeDir("plan-taskos-specroot-");
    await mkdir(join(dir, "specs"));
    await writeFile(join(dir, "specs", "W1.md"), "# Spec\n\n## T01\n\nBody.\n", "utf8");
    await writeBundle(dir, { knowledge: { spec_files: ["specs/W1.md#T01"] } });
    const result = await validate(dir);
    expect(result.errors.filter((e) => e.code === "MISSING_SPEC_SECTION")).toEqual([]);
  });

  it("reports unknown evidence IDs and unverified ledger entries", async () => {
    const dir = await makeDir("plan-taskos-ledger-");
    await mkdir(join(dir, ".plan", "proofplan", "evidence"), { recursive: true });
    const ledger = [
      {
        id: "EV-001",
        source_type: "paper",
        title: "Verified source",
        url: "https://arxiv.org/abs/2511.04064",
        accessed_at: "2026-11-27",
        claim: "Task decomposition affects agent success.",
        relevance: "This plan decomposes work.",
        confidence: "high",
        verified: true,
      },
      {
        id: "EV-002",
        source_type: "docs",
        title: "Unverified note",
        url: "https://example.org/note",
        accessed_at: "2026-11-27",
        claim: "A local note.",
        relevance: "This plan records it.",
        confidence: "low",
        verified: false,
      },
    ];
    await writeFile(
      join(dir, ".plan", "proofplan", "evidence", "evidence-ledger.json"),
      JSON.stringify(ledger),
      "utf8"
    );
    await writeBundle(dir, {
      projections: {
        evidence: {
          ledger_path: ".plan/proofplan/evidence/evidence-ledger.json",
          evidence_ids: ["EV-001", "EV-002", "EV-999"],
        },
      },
    });
    const result = await validate(dir);
    const codes = result.errors.map((e) => e.code);
    expect(codes).toContain("EVIDENCE_ID_UNKNOWN");
    expect(codes).toContain("EVIDENCE_UNVERIFIED");
  });

  it("reports a missing ledger for an evidence-linked task", async () => {
    const dir = await makeDir("plan-taskos-noledger-");
    await writeBundle(dir, {
      projections: {
        evidence: {
          ledger_path: ".plan/proofplan/evidence/evidence-ledger.json",
          evidence_ids: ["EV-001"],
        },
      },
    });
    const result = await validate(dir);
    expect(result.errors.map((e) => e.code)).toContain("EVIDENCE_LEDGER_MISSING");
  });

  it("validates an existing proof envelope against the compiled schema", async () => {
    const dir = await makeDir("plan-taskos-proof-");
    await mkdir(join(dir, ".plan", "proofplan", "evidence"), { recursive: true });
    await writeFile(join(dir, ".plan", "proofplan", "evidence", "T01.proof.json"), "{bad json", "utf8");
    await writeBundle(dir, { status: "done" });
    const result = await validate(dir);
    expect(result.errors.map((e) => e.code)).toContain("PROOF_SCHEMA_INVALID");
    expect(result.warnings.map((e) => e.code)).not.toContain("MISSING_PROOF_WARNING");
  });
});

// --- evidence-ledger.test.ts ---
function makeTask(overrides: Partial<PlanTaskIR> = {}): PlanTaskIR {
  return {
    urn: "urn:mw:work:org/repo:plan:W0/T01",
    code: "T01",
    kind: "task",
    title: "Add pure parser function",
    lifecycle: { status: "backlog", delivery_stage: "local", attempts: 0 },
    governance: { owner_files: ["src/parser.ts"] },
    graph: { depends_on: [] },
    knowledge: {},
    verification: {
      commands: [{ cmd: "bun run test", expected_exit_code: 0 }],
      acceptance_criteria: ["parse('x') returns the token x"],
    },
    projections: {},
    ...overrides,
  };
}

const validEvidence = {
  id: "EV-001",
  source_type: "paper",
  title: "Benchmarking and Studying the LLM-based Agent System in End-to-End Software Development",
  url: "https://arxiv.org/abs/2511.04064",
  accessed_at: "2026-11-27",
  claim: "Task decomposition strategy affects agent success in end-to-end software development.",
  relevance: "The plan uses small atomic tasks with explicit verification.",
  confidence: "high",
  verified: true,
};

describe("evidence ledger validation", () => {
  it("accepts a verified evidence entry with a valid date", () => {
    expect(validateEvidenceLedgerEntry(validEvidence)).toBeNull();
  });

  it("rejects an invalid evidence id", () => {
    expect(validateEvidenceLedgerEntry({ ...validEvidence, id: "E1" })?.code)
      .toBe("EVIDENCE_ID_UNKNOWN");
  });

  it("rejects an invalid source type", () => {
    expect(validateEvidenceLedgerEntry({ ...validEvidence, source_type: "rumor" })?.code)
      .toBe("EVIDENCE_INVALID");
  });

  it("rejects a missing url", () => {
    expect(validateEvidenceLedgerEntry({ ...validEvidence, url: "" })?.code)
      .toBe("EVIDENCE_INVALID");
  });

  it("rejects a verified entry without a valid accessed date", () => {
    expect(validateEvidenceLedgerEntry({ ...validEvidence, accessed_at: "yesterday" })?.code)
      .toBe("EVIDENCE_INVALID");
  });

  it("rejects an impossible calendar date", () => {
    expect(validateEvidenceLedgerEntry({ ...validEvidence, accessed_at: "2026-13-45" })?.code)
      .toBe("EVIDENCE_INVALID");
  });

  it("requires title, relevance, confidence, and verified fields", () => {
    for (const field of ["title", "relevance", "confidence", "verified"] as const) {
      const entry = { ...validEvidence, [field]: undefined };
      expect(validateEvidenceLedgerEntry(entry)?.code, field).toBe("EVIDENCE_INVALID");
    }
  });

  it("rejects non-http URL schemes", () => {
    expect(validateEvidenceLedgerEntry({ ...validEvidence, url: "javascript:alert(1)" })?.code)
      .toBe("EVIDENCE_INVALID");
  });
});

describe("task quality validation", () => {
  it("accepts an atomic binary task with evidence", () => {
    const task = makeTask({
      projections: {
        evidence: {
          ledger_path: ".plan/example/evidence/evidence-ledger.json",
          evidence_ids: ["EV-001"],
          mainstream_pattern: "One broad task covering the entire refactor",
          deliberate_departure: "One pure function with a direct return value and a single verify command",
        },
      },
    });
    expect(validateTaskQuality(task, "W0")).toEqual([]);
  });

  it("rejects more than three owner files", () => {
    const task = makeTask({ governance: { owner_files: ["a.ts", "b.ts", "c.ts", "d.ts"] } });
    expect(validateTaskQuality(task, "W0").map((v) => v.code)).toContain("TASK_TOO_LARGE");
  });

  it("rejects more than five acceptance criteria", () => {
    const task = makeTask({
      verification: {
        commands: [{ cmd: "bun run test" }],
        acceptance_criteria: ["a", "b", "c", "d", "e", "f"],
      },
    });
    expect(validateTaskQuality(task, "W0").map((v) => v.code)).toContain("TASK_TOO_LARGE");
  });

  it("rejects non-binary acceptance language", () => {
    const task = makeTask({
      verification: {
        commands: [{ cmd: "bun run test" }],
        acceptance_criteria: ["Make the module more robust"],
      },
    });
    expect(validateTaskQuality(task, "W0").map((v) => v.code)).toContain("ACCEPTANCE_NOT_BINARY");
  });

  it("does not flag literal clean-up work as non-binary", () => {
    const task = makeTask({
      verification: {
        commands: [{ cmd: "bun run test" }],
        acceptance_criteria: ["Remove the temporary files created by the test harness"],
      },
    });
    expect(validateTaskQuality(task, "W0").map((v) => v.code)).not.toContain("ACCEPTANCE_NOT_BINARY");
  });

  it("reports an em dash in an acceptance criterion once", () => {
    const task = makeTask({
      verification: {
        commands: [{ cmd: "bun run test" }],
        acceptance_criteria: ["Remove the temporary file — keep the source file"],
      },
    });
    expect(validateTaskQuality(task, "W0").filter((v) => v.code === "ANTISLOP_CLAIM")).toHaveLength(1);
  });

  it("rejects a task with an empty ledger path", () => {
    const task = makeTask({
      projections: {
        evidence: {
          ledger_path: "   ",
          evidence_ids: ["EV-001"],
        },
      },
    });
    expect(validateTaskQuality(task, "W0").map((v) => v.code)).toContain("EVIDENCE_LEDGER_MISSING");
  });

  it("rejects short evidence prose and unknown evidence ids", () => {
    const task = makeTask({
      projections: {
        evidence: {
          ledger_path: ".plan/example/evidence/evidence-ledger.json",
          evidence_ids: ["bad"],
          mainstream_pattern: "short",
          deliberate_departure: "short",
        },
      },
    });
    const codes = validateTaskQuality(task, "W0").map((v) => v.code);
    expect(codes).toContain("EVIDENCE_ID_UNKNOWN");
    expect(codes).toContain("EVIDENCE_WEAK");
  });
});
