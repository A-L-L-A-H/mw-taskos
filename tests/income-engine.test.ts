/**
 * ADR-006 regression: Income Engine.
 *
 * Covers Atom Deploy refusal (non-green CI, no matching proof), green sealing,
 * ledger chaining and tamper detection, Decision Arbitrage premise recheck and
 * supersede history, and the Witness Report not-measured revenue markers with
 * a deterministic report id.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openBrainStore } from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import { sealReleaseAtom } from "../src/income/atoms.js";
import { appendReleaseAtom, verifyReleaseChain } from "../src/income/ledger.js";
import { recordDecision, listDecisions, recheckDecisionPremises } from "../src/income/decisions.js";
import { buildWitnessReport } from "../src/income/witness.js";
import { sha256Hex } from "../src/core/redaction.js";

const SHA_A = "a".repeat(40);

let dir: string;
let store: BrainStorageDriver;

beforeEach(async () => {
  dir = await mkdtemp(join(process.env.TEMP ?? tmpdir(), "income-engine-"));
  store = await openBrainStore({ dbPath: join(dir, "brain.sqlite"), mode: "sqlite" });
  initializeBrainSchema(store);
});

afterEach(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

function insertProof(commitSha: string, verifyExitCode: number, verified: boolean): string {
  const envelope = sha256Hex(`proof:${commitSha}:${verifyExitCode}:${verified}`);
  store.run(
    `INSERT INTO proof_ledger (envelope_sha256, task_urn, task_code, plan_id, wave_id, verify_exit_code, parent_proof_hashes, merkle_root, evidence_json)
     VALUES (?, ?, ?, ?, ?, ?, '[]', '', ?)`,
    envelope,
    `urn:mw:work:local/repo:p:W1/T1`,
    "T1",
    "p",
    "W1",
    verifyExitCode,
    JSON.stringify({ commit_sha: commitSha, owner_files_verified: verified, diff_files: ["src/a.ts"] })
  );
  return envelope;
}

describe("Atom Deploy", () => {
  it("refuses when CI is not green", async () => {
    const result = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "red" });
    expect(result.ok).toBe(false);
    const rows = store.all("SELECT COUNT(*) AS c FROM income_atoms") as Array<{ c: number }>;
    expect(rows[0]!.c).toBe(0);
  });

  it("refuses when no matching proof envelope exists", async () => {
    const result = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("no matching proof");
  });

  it("refuses when the only proof has a non-zero verify exit code", async () => {
    insertProof(SHA_A, 1, true);
    const result = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(result.ok).toBe(false);
  });

  it("refuses when the matching proof did not verify owner files", async () => {
    insertProof(SHA_A, 0, false);
    const result = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(result.ok).toBe(false);
  });

  it("seals one immutable atom on green CI with a matching proof", async () => {
    const envelope = insertProof(SHA_A, 0, true);
    const result = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.atom.commit_sha).toBe(SHA_A);
    expect(result.atom.proof_hashes).toEqual([envelope]);
    expect(result.atom.artifacts).toEqual(["src/a.ts"]);

    const again = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toContain("already sealed");
  });
});

describe("Merkle Craft Ledger", () => {
  it("chains atoms with a running root and verifies", async () => {
    insertProof(SHA_A, 0, true);
    const first = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const entry1 = appendReleaseAtom(store, first.atom);
    expect(entry1.seq).toBe(1);
    expect(entry1.prev_atom_sha256).toBe("");

    const SHA_B = "b".repeat(40);
    insertProof(SHA_B, 0, true);
    const second = await sealReleaseAtom(store, { commitSha: SHA_B, planId: "p", ciState: "green" });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const entry2 = appendReleaseAtom(store, second.atom);
    expect(entry2.prev_atom_sha256).toBe(first.atom.atom_sha256);
    expect(entry2.merkle_root).not.toBe(entry1.merkle_root);

    expect(verifyReleaseChain(store).valid).toBe(true);
  });

  it("detects a tampered ledger payload", async () => {
    insertProof(SHA_A, 0, true);
    const sealed = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    appendReleaseAtom(store, sealed.atom);

    store.run("UPDATE income_release_ledger SET payload_json = ? WHERE seq = 1", JSON.stringify({ tampered: true }));
    const chain = verifyReleaseChain(store);
    expect(chain.valid).toBe(false);
    expect(chain.broken_at_seq).toBe(1);
  });
});

describe("Decision Arbitrage", () => {
  it("flags a decision when a premise file hash changes", async () => {
    const subject = join(dir, "subject.txt");
    await writeFile(subject, "v1", "utf8");
    recordDecision(store, {
      decisionId: "D1",
      title: "pick v1",
      chosen: "v1",
      alternatives: ["v0"],
      rationale: "v1 was the baseline",
      premises: [{ kind: "file-sha256", ref: "subject.txt", value: sha256Hex("v1") }],
    });
    expect(recheckDecisionPremises(store, dir)[0]!.status).toBe("active");

    await writeFile(subject, "v2", "utf8");
    const rechecked = recheckDecisionPremises(store, dir);
    expect(rechecked[0]!.status).toBe("needs_review");
    expect(rechecked[0]!.premises[0]!.premise_status).toBe("changed");
  });

  it("supersede inserts a new row and keeps history", () => {
    recordDecision(store, {
      decisionId: "D1",
      title: "old",
      chosen: "a",
      alternatives: [],
      rationale: "r",
      premises: [],
    });
    recordDecision(store, {
      decisionId: "D2",
      title: "new",
      chosen: "b",
      alternatives: ["a"],
      rationale: "r",
      premises: [],
      supersedes: "D1",
    });
    const all = listDecisions(store, "all");
    expect(all).toHaveLength(2);
    expect(all.find((d) => d.decision_id === "D1")!.status).toBe("superseded");
    expect(all.find((d) => d.decision_id === "D2")!.status).toBe("active");
  });
});

describe("Witness Report", () => {
  it("marks revenue and cost as not measured with a deterministic id", async () => {
    insertProof(SHA_A, 0, true);
    const sealed = await sealReleaseAtom(store, { commitSha: SHA_A, planId: "p", ciState: "green" });
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    appendReleaseAtom(store, sealed.atom);

    const report = buildWitnessReport(store, dir, { planId: "p" });
    expect(report.revenue.measured).toBe(false);
    expect(report.cost.measured).toBe(false);
    expect(report.revenue.reason.length).toBeGreaterThan(0);
    expect(report.atoms).toHaveLength(1);
    expect(report.artifacts).toEqual(["src/a.ts"]);
    expect(report.report_id).toMatch(/^[0-9a-f]{64}$/);

    const again = buildWitnessReport(store, dir, { planId: "p" });
    expect(again.report_id).toBe(report.report_id);
  });
});
