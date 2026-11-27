import { describe, expect, it } from "vitest";
import type { PlanTaskIR } from "../src/core/types.js";
import { validateEvidenceLedgerEntry, validateTaskQuality } from "../src/core/task-quality.js";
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
