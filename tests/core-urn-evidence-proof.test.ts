/**
 * Unit tests for core URN grammar, evidence reference validation, and proof envelope checks.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildDocUrn,
  buildFileUrn,
  buildInvariantUrn,
  buildMemoryUrn,
  buildWorkUrn,
  matchesTaskIdentifier,
  normalizeOrmTaskCode,
  parseWorkUrn,
} from "../src/core/urn.js";
import { validateEvidenceReferences, type LedgerCache } from "../src/core/evidence-reference-validation.js";
import { checkProofExists, validateProofEnvelope } from "../src/core/proof-validation.js";

describe("core/urn", () => {
  it("builds and parses canonical work URNs across all depth levels", () => {
    const planOnly = buildWorkUrn({ org: "acme", repo: "web", planId: "p1" });
    expect(planOnly).toBe("urn:mw:work:acme/web:p1");
    expect(parseWorkUrn(planOnly)).toEqual({ org: "acme", repo: "web", planId: "p1" });

    const waveUrn = buildWorkUrn({ org: "acme", repo: "web", planId: "p1", waveId: "W1" });
    expect(waveUrn).toBe("urn:mw:work:acme/web:p1:W1");
    expect(parseWorkUrn(waveUrn)).toEqual({ org: "acme", repo: "web", planId: "p1", waveId: "W1" });

    const fullUrn = buildWorkUrn({
      org: "acme",
      repo: "web",
      planId: "p1",
      waveId: "W1",
      taskId: "T01",
      acId: "AC1",
    });
    expect(fullUrn).toBe("urn:mw:work:acme/web:p1:W1/T01#AC1");
    expect(parseWorkUrn(fullUrn)).toEqual({
      org: "acme",
      repo: "web",
      planId: "p1",
      waveId: "W1",
      taskId: "T01",
      acId: "AC1",
    });
  });

  it("rejects invalid work URN combinations and segments", () => {
    expect(() => buildWorkUrn({ org: "acme", repo: "web", planId: "p1", taskId: "T01" }))
      .toThrow(/taskId requires waveId/);
    expect(() => buildWorkUrn({ org: "acme", repo: "web", planId: "p1", waveId: "W1", acId: "AC1" }))
      .toThrow(/acId requires taskId/);
    expect(() => buildWorkUrn({ org: "INVALID", repo: "web", planId: "p1" }))
      .toThrow(/Invalid org segment/);
    expect(() => buildWorkUrn({ org: "acme", repo: "web", planId: "p1", waveId: "1W" }))
      .toThrow(/Invalid waveId segment/);
    expect(parseWorkUrn("urn:mw:other:acme/web:p1")).toBeNull();
    expect(parseWorkUrn("not-a-urn")).toBeNull();
  });

  it("builds doc, file, invariant, and memory URNs with validation", () => {
    expect(buildDocUrn({ org: "acme", repo: "web", slug: "api-v2!" }))
      .toBe("urn:mw:doc:acme/web:api-v2");
    expect(() => buildDocUrn({ org: "acme", repo: "web", slug: "!!!" }))
      .toThrow(/Invalid doc slug/);

    expect(buildFileUrn("src/core/urn.ts")).toBe("urn:mw:file:src/core/urn.ts");
    expect(() => buildFileUrn("src\\core\\urn.ts")).toThrow(/Invalid posix path/);
    expect(() => buildFileUrn("")).toThrow(/Invalid posix path/);

    expect(buildInvariantUrn("INV-004")).toBe("urn:mw:inv:INV-004");
    expect(() => buildInvariantUrn("BAD-004")).toThrow(/Invalid invariant id/);

    expect(buildMemoryUrn("ep-42")).toBe("urn:mw:memory:ep-42");
    expect(() => buildMemoryUrn("EP_42")).toThrow(/Invalid memory id/);
  });

  it("normalizes ORM task codes and matches tasks by any valid identifier", () => {
    expect(normalizeOrmTaskCode("M14.01")).toBe("M14_01");
    expect(() => normalizeOrmTaskCode("")).toThrow(/empty code/);
    expect(() => normalizeOrmTaskCode("1.bad")).toThrow(/cannot normalize/);

    const task = {
      urn: "urn:mw:work:org/repo:p1:W0/M14_01",
      code: "M14_01",
      display_code: "M14.01",
      projections: { taskos_code: "M14_01", external_ref: "EXT-14" },
    };
    expect(matchesTaskIdentifier(task, "")).toBe(false);
    expect(matchesTaskIdentifier(task, "M14_01")).toBe(true);
    expect(matchesTaskIdentifier(task, "M14.01")).toBe(true);
    expect(matchesTaskIdentifier(task, "EXT-14")).toBe(true);
    expect(matchesTaskIdentifier(task, task.urn)).toBe(true);
    expect(matchesTaskIdentifier(task, "T99")).toBe(false);
    expect(matchesTaskIdentifier(task, "urn:mw:work:org/repo:p1:W0/OTHER")).toBe(false);
  });
});

describe("core/evidence-reference-validation & core/proof-validation", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length > 0) {
      const dir = dirs.pop()!;
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempRepo(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "taskos-core-val-"));
    dirs.push(dir);
    return dir;
  }

  it("blocks path traversal, missing ledgers, invalid IDs, and unverified entries", async () => {
    const repo = await makeTempRepo();
    const cache: LedgerCache = {};

    expect(await validateEvidenceReferences(repo, "T01", "W1", undefined, cache)).toEqual([]);

    const traversal = await validateEvidenceReferences(
      repo,
      "T01",
      "W1",
      { ledger_path: "../outside.json", evidence_ids: ["EV-001"] },
      cache,
    );
    expect(traversal.map((e) => e.code)).toEqual(["EVIDENCE_LEDGER_MISSING"]);

    const missing = await validateEvidenceReferences(
      repo,
      "T01",
      "W1",
      { ledger_path: ".plan/p1/evidence.json", evidence_ids: ["EV-001"] },
      cache,
    );
    expect(missing.map((e) => e.code)).toEqual(["EVIDENCE_LEDGER_MISSING"]);

    const ledgerPath = join(repo, ".plan", "p1", "evidence.json");
    await mkdir(join(repo, ".plan", "p1"), { recursive: true });
    await writeFile(
      ledgerPath,
      JSON.stringify({
        entries: [
          {
            id: "EV-001",
            source_type: "docs",
            title: "Verified Doc",
            url: "https://example.com/spec",
            accessed_at: "2026-12-01",
            claim: "matches schema",
            relevance: "primary spec",
            confidence: "high",
            verified: true,
          },
          {
            id: "EV-002",
            source_type: "blog",
            title: "Unverified Note",
            url: "https://example.com/note",
            accessed_at: "2026-12-01",
            claim: "draft claim",
            relevance: "background",
            confidence: "low",
            verified: false,
          },
        ],
      }),
      "utf8",
    );

    const cache2: LedgerCache = {};
    const pass = await validateEvidenceReferences(
      repo,
      "T01",
      "W1",
      { ledger_path: ".plan/p1/evidence.json", evidence_ids: ["EV-001"] },
      cache2,
    );
    expect(pass).toEqual([]);

    const problems = await validateEvidenceReferences(
      repo,
      "T01",
      "W1",
      { ledger_path: ".plan/p1/evidence.json", evidence_ids: ["bad-id", "EV-999", "EV-002"] },
      cache2,
    );
    expect(problems.map((e) => e.code)).toEqual([
      "EVIDENCE_ID_UNKNOWN",
      "EVIDENCE_ID_UNKNOWN",
      "EVIDENCE_UNVERIFIED",
    ]);
  });

  it("handles corrupt JSON ledger gracefully", async () => {
    const repo = await makeTempRepo();
    await mkdir(join(repo, ".plan", "p1"), { recursive: true });
    await writeFile(join(repo, ".plan", "p1", "bad.json"), "{not json", "utf8");

    const issues = await validateEvidenceReferences(
      repo,
      "T01",
      "W1",
      { ledger_path: ".plan/p1/bad.json", evidence_ids: ["EV-001"] },
      {},
    );
    expect(issues.map((e) => e.code)).toEqual(["EVIDENCE_ID_UNKNOWN"]);
  });

  it("validates proof envelopes, invalid JSON, schema errors, and task_urn mismatch", async () => {
    const repo = await makeTempRepo();
    const evDir = join(repo, ".plan", "p1", "evidence");
    await mkdir(evDir, { recursive: true });
    const urn = "urn:mw:work:org/repo:p1:W1/T01";

    expect(await checkProofExists(repo, "p1", "T01")).toBe(false);
    expect(await validateProofEnvelope(repo, "p1", "T01", urn)).toEqual([]);

    const proofFile = join(evDir, "T01.proof.json");
    await writeFile(proofFile, "{broken", "utf8");
    expect(await checkProofExists(repo, "p1", "T01")).toBe(true);
    const badJson = await validateProofEnvelope(repo, "p1", "T01", urn);
    expect(badJson[0]?.code).toBe("PROOF_SCHEMA_INVALID");

    await writeFile(proofFile, JSON.stringify({ unexpected: true }), "utf8");
    const badSchema = await validateProofEnvelope(repo, "p1", "T01", urn);
    expect(badSchema.length).toBeGreaterThan(0);

    const validEnvelope = {
      schema_version: "1.0.0",
      task_urn: "urn:mw:work:org/repo:p1:W1/OTHER",
      code: "T01",
      parent_proof_hashes: [],
      commands: [
        {
          cmd: "echo ok",
          exit_code: 0,
          duration_ms: 5,
          stdout_sha256: "0".repeat(64),
          stderr_sha256: "0".repeat(64),
          redacted_excerpt: "ok",
        },
      ],
      diff_files: ["src/a.ts"],
      owner_files_verified: true,
      acceptance_criteria_state: [{ criterion: "passes", satisfied: true }],
      commit_sha: null,
      model_tier: "fast",
      agent_runtime: "cli",
      verified_at: "2026-12-09T00:00:00.000Z",
      envelope_sha256: "a".repeat(64),
    };
    await writeFile(proofFile, JSON.stringify(validEnvelope), "utf8");
    const urnMismatch = await validateProofEnvelope(repo, "p1", "T01", urn);
    expect(urnMismatch.some((e) => e.message.includes("task_urn mismatch"))).toBe(true);

    await writeFile(proofFile, JSON.stringify({ ...validEnvelope, task_urn: urn }), "utf8");
    expect(await validateProofEnvelope(repo, "p1", "T01", urn)).toEqual([]);
  });
});
