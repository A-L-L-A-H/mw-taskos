import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { redactSensitiveText, canonicalJson, sha256Hex } from "../src/core/redaction.js";
import { validateEvidenceReferences } from "../src/core/evidence-reference-validation.js";
import type { ValidationIssue } from "../src/core/types.js";
import type { EvidenceLedgerEntry } from "../src/core/types.js";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";

describe("core/redaction: redactSensitiveText, canonicalJson, sha256Hex", () => {
  // ---- redactSensitiveText ----
  describe("redactSensitiveText", () => {
    it("redacts Bearer tokens", () => {
      const input = "Authorization: Bearer abc123xyz";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("Authorization: Bearer [REDACTED]");
    });

    it("redacts sk- prefixed secrets", () => {
      const input = "API_KEY=sk-abcdefghijklmnopqrstuvwxyz";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("API_KEY=[REDACTED]");
    });

    it("redacts ghp_ GitHub personal access tokens", () => {
      const input = "token: ghp_abcdefghijklmnopqrstuvwxyz12345678";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("token: [REDACTED]");
    });

    it("redacts gho_ GitHub OAuth tokens", () => {
      const input = "token: gho_abcdefghijklmnopqrstuvwxyz12345678";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("token: [REDACTED]");
    });

    it("redacts github_pat_ fine-grained PATs", () => {
      const input = "PAT: github_pat_abcdefghijklmnopqrstuvwxyz1234567890";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("PAT: [REDACTED]");
    });

    it("redacts postgres connection strings with credentials", () => {
      const input = "postgres://user:secretpass@localhost:5432/db";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("[REDACTED]");
    });

    it("redacts key=value secrets (MW_SETUP_TOKEN, JWT_SECRET, PASSWORD, SECRET)", () => {
      const inputs = [
        "MW_SETUP_TOKEN=abc123",
        "JWT_SECRET=mysecret",
        "PASSWORD=pass123",
        "SECRET=topsecret",
      ];
      for (const input of inputs) {
        const result = redactSensitiveText(input);
        expect(result.redacted).toBe(true);
        expect(result.text).toContain("[REDACTED]");
      }
    });

    it("redacts private key blocks", () => {
      const input = `-----BEGIN RSA PRIVATE KEY-----
MIIEpAIBAAKCAQEA...
-----END RSA PRIVATE KEY-----`;
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toContain("[REDACTED]");
      expect(result.text).toContain("-----BEGIN PRIVATE KEY-----");
      expect(result.text).toContain("-----END PRIVATE KEY-----");
    });

    it("redacts knownSecrets supplied by caller", () => {
      const input = "MyCustomSecret123 and other text";
      const result = redactSensitiveText(input, ["MyCustomSecret123"]);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("[REDACTED] and other text");
    });

    it("does not redact when no secrets present", () => {
      const input = "Hello world, this is clean text";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(false);
      expect(result.text).toBe(input);
    });

    it("handles multiple secret types in one input", () => {
      const input = "Bearer token123 and sk-secret456 and ghp_abcdefghijklmnopqrst";
      const result = redactSensitiveText(input);
      expect(result.redacted).toBe(true);
      expect(result.text).toBe("Bearer [REDACTED] and [REDACTED] and [REDACTED]");
    });

    it("redacts case-insensitively for Bearer and env var patterns", () => {
      const inputs = [
        "bearer abc123",
        "BEARER abc123",
        "mw_setup_token=xyz",
        "jwt_secret=xyz",
      ];
      for (const input of inputs) {
        const result = redactSensitiveText(input);
        expect(result.redacted).toBe(true);
      }
    });

    it("handles empty input", () => {
      const result = redactSensitiveText("");
      expect(result.redacted).toBe(false);
      expect(result.text).toBe("");
    });

    it("handles input with only whitespace", () => {
      const result = redactSensitiveText("   \n\t  ");
      expect(result.redacted).toBe(false);
      expect(result.text).toBe("   \n\t  ");
    });
  });

  // ---- canonicalJson ----
  describe("canonicalJson", () => {
    it("serializes primitives", () => {
      expect(canonicalJson("hello")).toBe('"hello"');
      expect(canonicalJson(42)).toBe("42");
      expect(canonicalJson(true)).toBe("true");
      expect(canonicalJson(false)).toBe("false");
      expect(canonicalJson(null)).toBe("null");
    });

    it("sorts object keys lexicographically", () => {
      const input = { z: 1, a: 2, m: 3 };
      const result = canonicalJson(input);
      expect(result).toBe('{"a":2,"m":3,"z":1}');
    });

    it("sorts keys at every depth", () => {
      const input = { b: { z: 1, a: 2 }, a: { y: 3, x: 4 } };
      const result = canonicalJson(input);
      expect(result).toBe('{"a":{"x":4,"y":3},"b":{"a":2,"z":1}}');
    });

    it("preserves array order", () => {
      const input = [3, 1, 2];
      const result = canonicalJson(input);
      expect(result).toBe("[3,1,2]");
    });

    it("filters undefined values in objects", () => {
      const input = { a: 1, b: undefined, c: 3 };
      const result = canonicalJson(input);
      expect(result).toBe('{"a":1,"c":3}');
    });

    it("handles nested arrays and objects", () => {
      const input = { items: [{ z: 1, a: 2 }, { b: 3 }], meta: { count: 2 } };
      const result = canonicalJson(input);
      expect(result).toBe('{"items":[{"a":2,"z":1},{"b":3}],"meta":{"count":2}}');
    });

    it("handles empty object", () => {
      expect(canonicalJson({})).toBe("{}");
    });

    it("handles empty array", () => {
      expect(canonicalJson([])).toBe("[]");
    });
  });

  // ---- sha256Hex ----
  describe("sha256Hex", () => {
    it("produces consistent 64-char hex output", () => {
      const hash = sha256Hex("test");
      expect(hash).toHaveLength(64);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("is deterministic", () => {
      expect(sha256Hex("hello")).toBe(sha256Hex("hello"));
    });

    it("produces different hashes for different inputs", () => {
      expect(sha256Hex("a")).not.toBe(sha256Hex("b"));
    });

    it("handles empty string", () => {
      const hash = sha256Hex("");
      expect(hash).toHaveLength(64);
      // Known SHA-256 of empty string
      expect(hash).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    });

    it("handles unicode", () => {
      const hash = sha256Hex("héllo 🌍");
      expect(hash).toHaveLength(64);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});

describe("core/evidence-reference-validation: validateEvidenceReferences", () => {
  let tempDir: string;
  let ledgerDir: string;
  let ledgerPath: string;
  let ledgerCache: Record<string, Map<string, EvidenceLedgerEntry> | null>;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "evidence-test-"));
    ledgerDir = join(tempDir, ".plan", "test-plan", "evidence");
    await mkdir(ledgerDir, { recursive: true });
    ledgerPath = join(ledgerDir, "evidence-ledger.json");
    ledgerCache = {};
  });

  afterEach(async () => {
    try { await rm(tempDir, { recursive: true, force: true }); } catch (e) { void e; }
  });

  function writeLedger(entries: EvidenceLedgerEntry[]) {
    return writeFile(ledgerPath, JSON.stringify({ entries }, null, 2), "utf8");
  }

  it("passes when evidence IDs exist and are verified", async () => {
    await writeLedger([
      { id: "EV-001", title: "Test evidence", verified: true, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "high" },
      { id: "EV-002", title: "Another evidence", verified: true, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "high" },
    ]);

    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001", "EV-002"],
    }, ledgerCache);

    expect(issues.length).toBe(0);
  });

  it("fails when ledger path is invalid (outside repo root)", async () => {
    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: "../../../etc/passwd",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_LEDGER_MISSING");
    expect(issues[0].message).toContain("invalid evidence ledger path");
  });

  it("fails when ledger file does not exist", async () => {
    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/missing.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_LEDGER_MISSING");
    expect(issues[0].message).toContain("references missing evidence ledger");
  });

  it("fails when evidence ID format is invalid", async () => {
    await writeLedger([
      { id: "EV-001", title: "Test", verified: true, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "high" },
    ]);

    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["INVALID-ID"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_ID_UNKNOWN");
  });

  it("fails when evidence ID not found in ledger", async () => {
    await writeLedger([
      { id: "EV-001", title: "Test", verified: true, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "high" },
    ]);

    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-999"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_ID_UNKNOWN");
  });

  it("fails when evidence ID exists but is not verified", async () => {
    await writeLedger([
      { id: "EV-001", title: "Test", verified: false, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "low" },
    ]);

    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_UNVERIFIED");
  });

  it("fails when evidence provided with empty ledger path", async () => {
    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", undefined, ledgerCache);
    expect(issues.length).toBe(0);

    const issues2 = await validateEvidenceReferences(
      tempDir,
      "T01",
      "W1",
      { ledger_path: "", evidence_ids: [] },
      ledgerCache
    );
    expect(issues2.length).toBe(1);
    expect(issues2[0].code).toBe("EVIDENCE_LEDGER_MISSING");
    expect(issues2[0].message).toContain("invalid evidence ledger path");
  });

  it("caches ledger entries across calls", async () => {
    await writeLedger([
      { id: "EV-001", title: "Test", verified: true, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "high" },
    ]);

    // First call
    await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    // Verify cache populated
    expect(ledgerCache[ledgerPath]).toBeDefined();
    expect(ledgerCache[ledgerPath]?.size).toBe(1);

    // Second call should use cache
    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues.length).toBe(0);
  });

  it("handles multiple tasks referencing same ledger", async () => {
    await writeLedger([
      { id: "EV-001", title: "Test", verified: true, source_type: "workspace", url: "http://test", accessed_at: "2026-11-30", claim: "test", relevance: "test", confidence: "high" },
    ]);

    const issues1 = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    const issues2 = await validateEvidenceReferences(tempDir, "T02", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues1.length).toBe(0);
    expect(issues2.length).toBe(0);
  });

  it("handles empty ledger file", async () => {
    await writeFile(ledgerPath, "[]", "utf8");

    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_ID_UNKNOWN");
  });

  it("handles malformed ledger JSON gracefully", async () => {
    await writeFile(ledgerPath, "{ invalid json }", "utf8");

    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/evidence-ledger.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues.length).toBe(1);
    expect(issues[0].code).toBe("EVIDENCE_ID_UNKNOWN");
  });

  it("includes taskCode and waveId in all error objects", async () => {
    const issues = await validateEvidenceReferences(tempDir, "T01", "W1", {
      ledger_path: ".plan/test-plan/evidence/missing.json",
      evidence_ids: ["EV-001"],
    }, ledgerCache);

    expect(issues[0].taskCode).toBe("T01");
    expect(issues[0].waveId).toBe("W1");
  });
});