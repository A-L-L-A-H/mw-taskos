import { describe, it, expect } from "vitest";
import type { ProofEnvelopeDraft } from "../src/brain/merkle-dag.js";
import { hashProofLeaf, sealProofEnvelope, computeMerkleRoot, emptyMerkleRoot, verifyProofChain, skippedDependencyProofHash } from "../src/brain/merkle-dag.js";
import { createHash } from "node:crypto";
import { canonicalJson } from "../src/core/redaction.js";
import { proveDisjointOwnership } from "../src/core/disjoint-prover.js";
import type { PlanTaskIR } from "../src/core/types.js";
import { collectParentProofStatus } from "../src/runner/proof-runner/collect-parent-proofs.js";
import type { BrainStorageDriver } from "../src/brain/storage.js";
import type { LoadedPlanBundle } from "../src/core/types.js";

// --- merkle-dag.test.ts ---
describe("merkle-dag: RFC 6962 leaf/node hashing, parallel sealing, tamper verification", () => {
  const baseDraft = {
    schema_version: "1.0.0",
    task_urn: "urn:mw:work:moonwitness/test:W1/T01",
    code: "T01",
    parent_proof_hashes: [] as string[],
    commands: [{ cmd: "echo ok" }],
    diff_files: ["packages/plan-taskos/src/brain/merkle-dag.ts"],
    owner_files_verified: true,
    acceptance_criteria_state: [{ criterion: "typecheck", satisfied: true }],
    commit_sha: null,
    model_tier: "flash",
    agent_runtime: "claude-code",
    verified_at: "2026-01-01T00:00:00.000Z",
  };

  function hashMerkleNode(leftHex: string, rightHex: string): string {
    const SHA256_HEX = /^[0-9a-f]{64}$/;
    if (!SHA256_HEX.test(leftHex) || !SHA256_HEX.test(rightHex)) {
      throw new Error("hashMerkleNode requires 64-character hexadecimal SHA-256 digests");
    }
    const input = Buffer.concat([
      Buffer.from([0x01]),
      Buffer.from(leftHex, "hex"),
      Buffer.from(rightHex, "hex"),
    ]);
    return createHash("sha256").update(input).digest("hex");
  }

  it("hashProofLeaf produces deterministic SHA-256 with 0x00 prefix", () => {
    const h1 = hashProofLeaf(baseDraft);
    const h2 = hashProofLeaf(baseDraft);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    // Verify 0x00 prefix is used by comparing with manual computation
    const canonical = canonicalJson(baseDraft);
    const input = Buffer.concat([Buffer.from([0x00]), Buffer.from(canonical, "utf8")]);
    const expected = createHash("sha256").update(input).digest("hex");
    expect(h1).toBe(expected);
  });

  it("hashProofLeaf is stable: envelope_sha256 excluded from leaf payload", () => {
    const draftWithHash = { ...baseDraft, envelope_sha256: "fake" } as typeof baseDraft & { envelope_sha256: string };
    // Should hash identically because envelope_sha256 is excluded
    const h1 = hashProofLeaf(baseDraft);
    const h2 = hashProofLeaf(draftWithHash);
    expect(h1).toBe(h2);
  });

  it("sealProofEnvelope sorts and dedups parent_proof_hashes", () => {
    const parents = ["c".repeat(64), "a".repeat(64), "b".repeat(64), "a".repeat(64)];
    const sealed = sealProofEnvelope(baseDraft, parents);
    expect(sealed.parent_proof_hashes).toEqual(["a".repeat(64), "b".repeat(64), "c".repeat(64)]);
    expect(sealed.envelope_sha256).toMatch(/^[0-9a-f]{64}$/);
    // Verify the sealed envelope's hash matches recomputation
    expect(hashProofLeaf(sealed)).toBe(sealed.envelope_sha256);
  });

  it("sealProofEnvelope filters invalid hashes", () => {
    const parents = ["valid".repeat(12) + "0000", "invalid", "a".repeat(64)];
    const sealed = sealProofEnvelope(baseDraft, parents);
    expect(sealed.parent_proof_hashes).toEqual(["a".repeat(64)]);
  });

  it("parallel disjoint workers produce zero hash collisions", () => {
    // Two workers with completely different task graphs
    const draftA = {
      ...baseDraft,
      task_urn: "urn:mw:work:moonwitness/test:W1/T01",
      code: "T01",
    };
    const draftB = {
      ...baseDraft,
      task_urn: "urn:mw:work:moonwitness/test:W2/T02",
      code: "T02",
      parent_proof_hashes: [],
    };
    // Neither depends on the other
    const sealedA = sealProofEnvelope(draftA, []);
    const sealedB = sealProofEnvelope(draftB, []);
    // Hashes must be different because task_urn/code differ
    expect(sealedA.envelope_sha256).not.toBe(sealedB.envelope_sha256);
    // Parents are empty (no depends_on edge between them)
    expect(sealedA.parent_proof_hashes).toEqual([]);
    expect(sealedB.parent_proof_hashes).toEqual([]);
  });

  it("computeMerkleRoot returns empty tree hash for empty array", () => {
    const root = computeMerkleRoot([]);
    expect(root).toBe(emptyMerkleRoot());
    // Empty root should be SHA-256 of empty bytes
    expect(root).toBe(createHash("sha256").update(Buffer.alloc(0)).digest("hex"));
  });

  it("computeMerkleRoot single leaf returns the leaf hash", () => {
    const leaf = "a".repeat(64);
    const root = computeMerkleRoot([leaf]);
    expect(root).toBe(leaf);
  });

  it("computeMerkleRoot two leaves uses 0x01 node prefix", () => {
    const leaf1 = "a".repeat(64);
    const leaf2 = "b".repeat(64);
    const root = computeMerkleRoot([leaf1, leaf2]);
    // Verify with manual RFC 6962 node hash
    const nodeInput = Buffer.concat([Buffer.from([0x01]), Buffer.from(leaf1, "hex"), Buffer.from(leaf2, "hex")]);
    const expected = createHash("sha256").update(nodeInput).digest("hex");
    expect(root).toBe(expected);
  });

  it("computeMerkleRoot odd leaf count duplicates last leaf", () => {
    const leaf1 = "a".repeat(64);
    const leaf2 = "b".repeat(64);
    const leaf3 = "c".repeat(64);
    const root = computeMerkleRoot([leaf1, leaf2, leaf3]);
    // Level 1: hash(leaf1, leaf2), hash(leaf3, leaf3) -> Level 2: hash of those two
    const node12 = Buffer.concat([Buffer.from([0x01]), Buffer.from(leaf1, "hex"), Buffer.from(leaf2, "hex")]);
    const h12 = createHash("sha256").update(node12).digest("hex");
    const node33 = Buffer.concat([Buffer.from([0x01]), Buffer.from(leaf3, "hex"), Buffer.from(leaf3, "hex")]);
    const h33 = createHash("sha256").update(node33).digest("hex");
    const rootNode = Buffer.concat([Buffer.from([0x01]), Buffer.from(h12, "hex"), Buffer.from(h33, "hex")]);
    const expected = createHash("sha256").update(rootNode).digest("hex");
    expect(root).toBe(expected);
  });

  it("computeMerkleRoot is order-independent (sorted leaves)", () => {
    const leaves = ["c".repeat(64), "a".repeat(64), "b".repeat(64)];
    const root1 = computeMerkleRoot(leaves);
    const root2 = computeMerkleRoot([...leaves].sort());
    expect(root1).toBe(root2);
  });

  it("verifyProofChain detects envelope hash tampering", () => {
    const sealed = sealProofEnvelope(baseDraft, []);
    const proofs = [{ ...sealed, envelope_sha256: "f".repeat(64) }]; // tampered hash
    const tasks = [{ task_urn: sealed.task_urn, code: sealed.code, graph: { depends_on: [] } }];
    const result = verifyProofChain(proofs, tasks);
    expect(result.valid).toBe(false);
    expect(result.failedProofs.length).toBe(1);
    expect(result.failedProofs[0].reason).toBe("ENVELOPE_HASH_MISMATCH");
  });

  it("verifyProofChain detects missing parent proof for depends_on", () => {
    const parentDraft = { ...baseDraft, task_urn: "urn:mw:work:moonwitness/test:W1/T00", code: "T00" };
    const parentSealed = sealProofEnvelope(parentDraft, []);
    const childDraft = { ...baseDraft, graph: { depends_on: ["T00"] } };
    const childSealed = sealProofEnvelope(childDraft, []); // deliberately missing parent hash
    const proofs = [parentSealed, childSealed];
    const tasks = [
      { task_urn: parentSealed.task_urn, code: parentSealed.code, graph: { depends_on: [] } },
      { task_urn: childSealed.task_urn, code: childSealed.code, graph: { depends_on: ["T00"] } },
    ];
    const result = verifyProofChain(proofs, tasks);
    expect(result.valid).toBe(false);
    expect(result.failedProofs.length).toBe(1);
    expect(result.failedProofs[0].reason).toMatch(/MISSING_PARENT_PROOF_FOR_DEPENDENCY:T00/);
  });

  it("verifyProofChain passes for valid chain with correct parent hashes", () => {
    const parentDraft = { ...baseDraft, task_urn: "urn:mw:work:moonwitness/test:W1/T00", code: "T00" };
    const parentSealed = sealProofEnvelope(parentDraft, []);
    const childDraft = { ...baseDraft, graph: { depends_on: ["T00"] } };
    const childSealed = sealProofEnvelope(childDraft, [parentSealed.envelope_sha256]);
    const proofs = [parentSealed, childSealed];
    const tasks = [
      { task_urn: parentSealed.task_urn, code: parentSealed.code, graph: { depends_on: [] } },
      { task_urn: childSealed.task_urn, code: childSealed.code, graph: { depends_on: ["T00"] } },
    ];
    const result = verifyProofChain(proofs, tasks);
    expect(result.valid).toBe(true);
    expect(result.failedProofs).toEqual([]);
  });

  it("verifyProofChain works with taskUrnByProofHash option for external mapping", () => {
    const parentDraft = { ...baseDraft, task_urn: "urn:mw:work:moonwitness/test:W1/T00", code: "T00" };
    const parentSealed = sealProofEnvelope(parentDraft, []);
    const childDraft = { ...baseDraft, graph: { depends_on: ["T00"] } };
    const childSealed = sealProofEnvelope(childDraft, [parentSealed.envelope_sha256]);
    const proofs = [parentSealed, childSealed];
    const tasks = [
      { task_urn: parentSealed.task_urn, code: parentSealed.code, graph: { depends_on: [] } },
      { task_urn: childSealed.task_urn, code: childSealed.code, graph: { depends_on: ["T00"] } },
    ];
    const taskUrnByProofHash = new Map([[parentSealed.envelope_sha256, parentSealed.task_urn]]);
    const result = verifyProofChain(proofs, tasks, { taskUrnByProofHash });
    expect(result.valid).toBe(true);
  });

  it("leaf hashing is canonical JSON + 0x00 domain prefix (RFC 6962 §2.1)", () => {
    // Verify our hashProofLeaf uses canonical JSON + 0x00 prefix.
    // Parity with ai-runtime merkle-ledger is verified via identical canonicalization.
    const testData = { key: "value", num: 42 };
    const ourLeaf = hashProofLeaf(testData as unknown as ProofEnvelopeDraft);
    const canonical = canonicalJson(testData);
    const expected = createHash("sha256")
      .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(canonical, "utf8")]))
      .digest("hex");
    expect(ourLeaf).toBe(expected);
  });

  it("skippedDependencyProofHash is deterministic, 64-hex, and varies by code/status", () => {
    const skipped = skippedDependencyProofHash("T00", "skipped");
    expect(skipped).toBe(skippedDependencyProofHash("T00", "skipped"));
    expect(skipped).toMatch(/^[0-9a-f]{64}$/);
    expect(skipped).not.toBe(skippedDependencyProofHash("T00", "cancelled"));
    expect(skipped).not.toBe(skippedDependencyProofHash("T01", "skipped"));
    // Tagged domain separation prevents a real RFC 6962 leaf from matching.
    expect(skipped).not.toBe(hashProofLeaf(baseDraft));
  });

  it("verifyProofChain accepts skipped/cancelled dependency sentinels", () => {
    const childDraft = { ...baseDraft, graph: { depends_on: ["T00", "T99"] } };
    const childSealed = sealProofEnvelope(childDraft, [
      skippedDependencyProofHash("T00", "skipped"),
      skippedDependencyProofHash("T99", "cancelled"),
    ]);
    const tasks = [
      {
        task_urn: childSealed.task_urn,
        code: childSealed.code,
        graph: { depends_on: ["T00", "T99"] },
      },
    ];
    const result = verifyProofChain([childSealed], tasks, {
      skippedDependencies: { T00: "skipped", T99: "cancelled" },
    });
    expect(result.valid).toBe(true);
    expect(result.failedProofs).toEqual([]);
  });

  it("verifyProofChain accepts task-metadata skipped dependency sentinels", () => {
    const childDraft = { ...baseDraft, graph: { depends_on: ["T00"] } };
    const childSealed = sealProofEnvelope(childDraft, [
      skippedDependencyProofHash("T00", "skipped"),
    ]);
    const result = verifyProofChain([childSealed], [
      {
        task_urn: childSealed.task_urn,
        code: childSealed.code,
        graph: { depends_on: ["T00"] },
      },
      {
        task_urn: "urn:mw:work:moonwitness/test:W1/T00",
        code: "T00",
        status: "skipped",
      },
    ]);
    expect(result.valid).toBe(true);
  });

  it("verifyProofChain rejects tampered skipped-dependency sentinels", () => {
    const childDraft = { ...baseDraft, graph: { depends_on: ["T00"] } };
    const tamperedCases = [
      { hashes: [skippedDependencyProofHash("T00", "cancelled")], status: "skipped" as const },
      { hashes: [skippedDependencyProofHash("T01", "skipped")], status: "skipped" as const },
      { hashes: ["a".repeat(64)], status: "skipped" as const },
      { hashes: [skippedDependencyProofHash("T00", "skipped")], status: "cancelled" as const },
    ];
    for (const [index, { hashes, status }] of tamperedCases.entries()) {
      const childSealed = sealProofEnvelope(
        { ...childDraft, code: `T1${index}`, task_urn: `${baseDraft.task_urn}-t${index}` },
        hashes
      );
      const result = verifyProofChain([childSealed], [
        {
          task_urn: childSealed.task_urn,
          code: childSealed.code,
          graph: { depends_on: ["T00"] },
        },
      ], { skippedDependencies: { T00: status } });
      expect(result.valid).toBe(false);
      expect(result.failedProofs[0].reason).toBe("MISSING_PARENT_PROOF_FOR_DEPENDENCY:T00");
    }
  });

  it("collectParentProofStatus emits sentinels for skipped/cancelled dependencies", async () => {
    const skippedTask = task("T00", ["a.ts"], [], "skipped");
    const cancelledTask = task("T01", ["b.ts"], [], "cancelled");
    const targetTask = task("T02", ["c.ts"], ["T00", "T01"]);
    const bundle = {
      waves: [{ tasks: [skippedTask, cancelledTask, targetTask] }],
    } as unknown as LoadedPlanBundle;
    const store = {
      get: () => {
        throw new Error("proof_ledger must not be queried for skipped/cancelled dependencies");
      },
    } as unknown as BrainStorageDriver;
    const result = await collectParentProofStatus(store, targetTask, bundle, "test-plan");
    expect(result.satisfied).toBe(true);
    expect(result.missingDeps).toEqual([]);
    expect(result.skippedDependencies).toEqual({ T00: "skipped", T01: "cancelled" });
    expect(result.hashes).toEqual([
      skippedDependencyProofHash("T00", "skipped"),
      skippedDependencyProofHash("T01", "cancelled"),
    ].sort());
  });
});

// --- disjoint-prover.test.ts ---
function task(
  code: string,
  ownerFiles: string[],
  dependsOn: string[] = [],
  status: "todo" | "done" | "skipped" | "cancelled" = "todo"
): PlanTaskIR {
  return {
    urn: `urn:mw:work:moonwitness/test/plan:W1/${code}`,
    code,
    kind: "task",
    title: `task ${code}`,
    lifecycle: { status, delivery_stage: "local", attempts: 0 },
    governance: { owner_files: ownerFiles },
    graph: { depends_on: dependsOn },
    knowledge: {},
    verification: { commands: [{ cmd: "echo" }], acceptance_criteria: ["c1"] },
    projections: {},
  } as unknown as PlanTaskIR;
}

describe("disjoint-prover (Wave 1)", () => {
  it("flags overlapping globs between concurrent tasks", () => {
    const tasks = [
      task("T01", ["packages/orm-cloud/src/**"]),
      task("T02", ["packages/orm-cloud/src/http.ts"]),
    ];
    const proof = proveDisjointOwnership(tasks);
    expect(proof.disjoint).toBe(false);
    expect(proof.conflicts.length).toBeGreaterThan(0);
    expect(proof.conflicts[0].patternA).toBe("packages/orm-cloud/src/**");
    expect(proof.conflicts[0].patternB).toBe("packages/orm-cloud/src/http.ts");
  });

  it("resolves conflict via depends_on serialization", () => {
    const tasks = [
      task("T01", ["packages/orm-cloud/src/**"]),
      task("T02", ["packages/orm-cloud/src/http.ts"], ["T01"]),
    ];
    const proof = proveDisjointOwnership(tasks);
    expect(proof.disjoint).toBe(true);
    expect(proof.conflicts).toEqual([]);
  });

  it("serializes tasks sharing mutex_resources token", () => {
    const tasks = [
      task("T01", ["packages/orm-cloud/src/**"], [], "todo"),
      task("T02", ["packages/orm-cloud/src/**"], [], "todo"),
    ];
    (tasks[0] as unknown as { projections?: { mutex_resources?: string[] } }).projections = {
      mutex_resources: ["orm-cloud-lock"],
    };
    (tasks[1] as unknown as { projections?: { mutex_resources?: string[] } }).projections = {
      mutex_resources: ["orm-cloud-lock"],
    };
    const proof = proveDisjointOwnership(tasks);
    expect(proof.disjoint).toBe(true);
  });

  it("skips terminal tasks", () => {
    const tasks = [
      task("T01", ["packages/orm-cloud/src/**"], [], "done"),
      task("T02", ["packages/orm-cloud/src/http.ts"], [], "done"),
    ];
    const proof = proveDisjointOwnership(tasks);
    expect(proof.disjoint).toBe(true);
    expect(proof.checkedPairs).toBe(0);
  });

  it("multi-wave parallel safety: disjoint tasks pass", () => {
    const tasks = [
      task("W1.T01", ["apps/api/src/routes.ts"]),
      task("W2.T01", ["apps/board/src/components.ts"]),
      task("W3.T01", ["packages/types/src/constants.ts"]),
    ];
    const proof = proveDisjointOwnership(tasks);
    expect(proof.disjoint).toBe(true);
    expect(proof.checkedPairs).toBe(3);
  });

  it("proof is deterministic across runs", () => {
    const tasks = [
      task("T01", ["packages/a/src/**"]),
      task("T02", ["packages/a/src/index.ts"]),
    ];
    const p1 = proveDisjointOwnership(tasks);
    const p2 = proveDisjointOwnership(tasks);
    expect(p1.proofSha256).toBe(p2.proofSha256);
  });
});
