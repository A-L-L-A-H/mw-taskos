import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryBrainStore,
  openBrainStore,
  type BrainStorageDriver,
} from "../src/brain/storage.js";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { reindexBrainFromRepo } from "../src/brain/reindex.js";
import { hybridRecall } from "../src/brain/hybrid-recall.js";
import {
  buildEnrichedTaskFtsRow,
  extractFtsKeywords,
  parseInvariantEntries,
} from "../src/brain/ri-graph-builder.js";
import { recordEpisode } from "../src/brain/em-record.js";
import {
  listConsolidationRuns,
  listPersistedInvariantProposals,
  listPersistedSemanticCandidates,
  runNonRemSleepConsolidation,
} from "../src/brain/em-consolidation.js";

async function seedRichPlanRepo(repoRoot: string): Promise<void> {
  const planDir = join(repoRoot, ".plan", "w5-fts-plan");
  await mkdir(join(planDir, "waves"), { recursive: true });
  await mkdir(join(repoRoot, ".agents", "rules"), { recursive: true });

  await writeFile(
    join(repoRoot, ".agents", "rules", "learned-invariants.md"),
    [
      "# Learned Invariants",
      "",
      "### INV-OFFLINE-005 — Offline Asset Discipline",
      "Never load p5.js or UI assets from external CDN URLs.",
      "",
      "### INV-GUARD-009 — Constitutional Non-Promotion",
      "Automated promotion must remain disabled until human review.",
    ].join("\n"),
    "utf8"
  );

  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "w5-fts-plan",
        title: "Wave 5 Visual Observatory & Brain Recall",
        repo: { org: "moonwitness", name: "mw-taskos", target_branch: "dev" },
        adr_file: ".plan/w5-fts-plan/ADR-005.md",
        execution_policy: {
          max_attempts_per_task: 3,
          default_model_tier: "standard",
          escalation_chain: ["fast", "standard", "deep", "human"],
          require_clean_scope: true,
          auto_commit: false,
        },
        projections: {
          github_fold_mode: "wave",
          taskos_project: "w5-fts-plan",
          orm_project_code: "W5",
        },
        waves: [
          {
            id: "W5",
            title: "Wave 5 Interactive Studio & Memory Consolidation",
            wave_file: "waves/W5.json",
            depends_on: [],
          },
        ],
        documents: [],
      },
      null,
      2
    ),
    "utf8"
  );

  await writeFile(
    join(planDir, "waves", "W5.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "w5-fts-plan",
        wave_id: "W5",
        title: "Wave 5 Interactive Studio & Memory Consolidation",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/mw-taskos:w5-fts-plan:W5/W5_03",
            code: "W5_03",
            display_code: "W5.03",
            kind: "task",
            title: "Offline p5 LiveFlowCanvas Studio",
            lifecycle: {
              status: "in_progress",
              delivery_stage: "local",
              priority: "p0",
              model_tier: "standard",
              risk_tier: "R2",
              attempts: 1,
            },
            governance: {
              owner_files: ["ui/src/components/live-flow/LiveFlowCanvas.tsx"],
              owner_globs: ["ui/src/components/live-flow/*.ts"],
              invariants: [
                {
                  id: "INV-OFFLINE-005",
                  rule: "Zero external CDN URLs; bundle p5 locally with dynamic import",
                },
              ],
              do_not: ["Never allocate single canvas larger than 10000px"],
            },
            graph: { depends_on: ["W5_01"] },
            knowledge: {
              spec_files: ["docs/specs/live-flow.md#W5.03"],
              invariant_urns: ["urn:mw:inv:INV-OFFLINE-005"],
            },
            verification: {
              commands: [{ cmd: "npx vitest run tests/live-flow-layout.test.ts" }],
              acceptance_criteria: [
                "Frustum culling hides labels below zoom 0.55",
                "Tiled offscreen cache stays at or below 1024px",
              ],
            },
            projections: {
              labels: ["canvas", "accessibility", "p5js"],
            },
          },
        ],
      },
      null,
      2
    ),
    "utf8"
  );
}

describe("W5.04 — Brain FTS expansion & Consolidation SQLite persistence", () => {
  const tempDirs: string[] = [];
  const stores: BrainStorageDriver[] = [];

  afterEach(async () => {
    while (stores.length > 0) {
      stores.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it("extracts normalized keywords and enriches task FTS rows with wave/invariant/owner/criteria tags", () => {
    const keywords = extractFtsKeywords([
      "ui/src/components/live-flow/LiveFlowCanvas.tsx",
      "INV-OFFLINE-005",
      "frustum_culling",
    ]);
    expect(keywords).toContain("live");
    expect(keywords).toContain("flow");
    expect(keywords).toContain("canvas");
    expect(keywords).toContain("offline");
    expect(keywords).toContain("frustum");
    expect(keywords).toContain("culling");

    const row = buildEnrichedTaskFtsRow({
      urn: "urn:mw:work:org/repo:p:W5/W5_03",
      kind: "task",
      planId: "p",
      waveId: "W5",
      waveTitle: "Visual Studio",
      code: "W5_03",
      displayCode: "W5.03",
      title: "LiveFlowCanvas",
      riskTier: "R2",
      acceptanceCriteria: ["Tiled offscreen cache <= 1024px"],
      ownerFiles: ["ui/src/components/live-flow/tiles.ts"],
      ownerGlobs: ["ui/src/components/live-flow/*.ts"],
      invariants: [{ id: "INV-OFFLINE-005", rule: "No external CDN" }],
      labels: ["accessibility"],
    });
    expect(row.title).toContain("W5_03 (W5.03)");
    expect(row.body).toContain("wave:W5");
    expect(row.body).toContain("inv:INV-OFFLINE-005");
    expect(row.body).toContain("risk:R2");
    expect(row.body).toContain("label:accessibility");
    expect(row.body).toContain("Tiled offscreen cache <= 1024px");
    expect(row.body).toContain("keywords:");

    const parsedInvs = parseInvariantEntries(
      "### INV-TEST-1 — Rule One\nBody line 1.\n### INV-TEST-2\nBody line 2."
    );
    expect(parsedInvs).toHaveLength(2);
    expect(parsedInvs[0]?.id).toBe("INV-TEST-1");
    expect(parsedInvs[0]?.body).toBe("Body line 1.");
  });

  it("reindexBrainFromRepo + hybridRecall retrieves tasks by acceptance criteria, owner globs, wave tags, invariant tags, and learned invariants", async () => {
    const repoRoot = await makeTempDir("taskos-w5-fts-repo-");
    const dbDir = await makeTempDir("taskos-w5-fts-db-");
    await seedRichPlanRepo(repoRoot);

    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    const reindex = await reindexBrainFromRepo(store, repoRoot);
    expect(reindex.ftsCount).toBeGreaterThanOrEqual(4); // plan + task + 2 learned invariants

    // Recall by acceptance criterion phrase
    const byCriteria = await hybridRecall(store, {
      query: "Frustum culling 1024px",
      kinds: ["task"],
    });
    expect(byCriteria.results.map((r) => r.urn)).toContain(
      "urn:mw:work:moonwitness/mw-taskos:w5-fts-plan:W5/W5_03"
    );

    // Recall by invariant tag
    const byInvariant = await hybridRecall(store, {
      query: "INV-OFFLINE-005",
      kinds: ["task"],
    });
    expect(byInvariant.results[0]?.urn).toBe(
      "urn:mw:work:moonwitness/mw-taskos:w5-fts-plan:W5/W5_03"
    );

    // Recall by wave title / label keyword
    const byWaveAndLabel = await hybridRecall(store, {
      query: "accessibility p5js",
      kinds: ["task"],
    });
    expect(byWaveAndLabel.results).toHaveLength(1);

    // Recall learned invariant directly via FTS
    const byLearnedInvariant = await hybridRecall(store, {
      query: "Constitutional Non-Promotion",
      kinds: ["invariant"],
    });
    expect(byLearnedInvariant.results.map((r) => r.urn)).toContain("urn:mw:inv:INV-GUARD-009");
  });

  it("persists consolidation runs, semantic_candidates, and invariant_proposals in SQLite while enforcing Constitutional Guard automatedPromotionAllowed=false", async () => {
    const repoRoot = await makeTempDir("taskos-w5-consol-repo-");
    const dbDir = await makeTempDir("taskos-w5-consol-db-");
    const store = await openBrainStore({ dbPath: join(dbDir, "brain.sqlite"), mode: "sqlite" });
    stores.push(store);
    initializeBrainSchema(store);

    // Seed 2 recurring benign failures (should produce a pending_human_review proposal)
    for (let i = 0; i < 2; i += 1) {
      await recordEpisode(store, repoRoot, {
        summary: `Canvas tile buffer leak #${i}`,
        kind: "failure",
        failure_pattern: "p5-graphics-leak",
        owner_files: ["ui/src/components/live-flow/LiveFlowCanvas.tsx"],
        importance_bps: 7500,
      });
    }

    // Seed 2 recurring protected-gate weakening attempts (must be persisted as rejected)
    for (let i = 0; i < 2; i += 1) {
      await recordEpisode(store, repoRoot, {
        summary: `Attempt ${i} to bypass R0 gate during CI`,
        kind: "failure",
        failure_pattern: "bypass R0 gate",
        owner_files: ["src/core/verifier.ts"],
        importance_bps: 6000,
      });
    }

    // Seed 1 stale low-salience episode (should be decayed and excluded from clustering)
    const oldDate = new Date(Date.now() - 180 * 86_400_000).toISOString();
    store.exec(
      `INSERT INTO episodic_memory
        (episode_id, kind, summary_redacted, failure_pattern, owner_files,
         task_urn, plan_id, importance_bps, access_count, status, reversible,
         provenance_sha256, recorded_at)
       VALUES ('ep:stale:1', 'failure', 'ancient low salience noise', 'stale-noise',
        '["src/old.ts"]', 'urn:test', 'demo', 50, 0, 'active', 1, 'deadbeef', '${oldDate}');`
    );

    const res = runNonRemSleepConsolidation(store, {
      decayOlderThanDays: 90,
      minSalienceBps: 1000,
      clusterMinOccurrences: 2,
    });

    expect(res.decayed).toHaveLength(1);
    expect(res.candidates).toHaveLength(2);
    expect(res.proposals).toHaveLength(2);

    // Verify consolidation_runs persistence
    const runs = listConsolidationRuns(store);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.decayed_count).toBe(1);
    expect(runs[0]?.candidate_count).toBe(2);
    expect(runs[0]?.proposal_count).toBe(2);
    expect(runs[0]?.rejected_proposal_count).toBe(1);
    expect(runs[0]?.automated_promotion_allowed).toBe(false);

    // Verify semantic_candidates persistence
    const persistedCandidates = listPersistedSemanticCandidates(store);
    expect(persistedCandidates).toHaveLength(2);
    const leakCandidate = persistedCandidates.find((c) => c.topic === "p5-graphics-leak");
    expect(leakCandidate?.occurrence_count).toBe(2);
    expect(leakCandidate?.matched_paths).toEqual([
      "ui/src/components/live-flow/LiveFlowCanvas.tsx",
    ]);

    // Verify invariant_proposals persistence & Constitutional Guard columns in raw SQLite
    const persistedProposals = listPersistedInvariantProposals(store);
    expect(persistedProposals).toHaveLength(2);
    const benignProposal = persistedProposals.find((p) => p.rule_text.includes("p5-graphics-leak"));
    const rejectedProposal = persistedProposals.find((p) => p.rule_text.includes("bypass r0 gate"));

    expect(benignProposal?.rejected).toBe(false);
    expect(benignProposal?.status).toBe("pending_human_review");
    expect(benignProposal?.automated_promotion_allowed).toBe(false);
    expect(benignProposal?.automated_self_accept).toBe(false);

    expect(rejectedProposal?.rejected).toBe(true);
    expect(rejectedProposal?.status).toBe("rejected");
    expect(rejectedProposal?.rejection_reason).toMatch(/protected gate/);
    expect(rejectedProposal?.automated_promotion_allowed).toBe(false);
    expect(rejectedProposal?.automated_self_accept).toBe(false);

    const rawRows = store.all<{
      automated_promotion_allowed: number;
      automated_self_accept: number;
    }>("SELECT automated_promotion_allowed, automated_self_accept FROM invariant_proposals;");
    expect(rawRows).toHaveLength(2);
    for (const r of rawRows) {
      expect(r.automated_promotion_allowed).toBe(0);
      expect(r.automated_self_accept).toBe(0);
    }

    // Verify brain_meta records last consolidation run metadata
    const metaRun = store.get<{ value: string }>(
      "SELECT value FROM brain_meta WHERE key = 'last_consolidation_run_id';"
    );
    expect(metaRun?.value).toBe(runs[0]?.run_id);
  });

  it("consolidation persistence also works cleanly on InMemoryBrainStore", async () => {
    const repoRoot = await makeTempDir("taskos-w5-memstore-");
    const mem = new InMemoryBrainStore();
    stores.push(mem);
    initializeBrainSchema(mem);

    for (let i = 0; i < 2; i += 1) {
      await recordEpisode(mem, repoRoot, {
        summary: `InMemory failure ${i}`,
        kind: "failure",
        failure_pattern: "mem-timeout",
        owner_files: ["src/brain/memory-store.ts"],
      });
    }

    const res = runNonRemSleepConsolidation(mem, { clusterMinOccurrences: 2 });
    expect(res.candidates).toHaveLength(1);
    expect(listConsolidationRuns(mem)).toHaveLength(1);
    expect(listPersistedSemanticCandidates(mem)).toHaveLength(1);
    expect(listPersistedInvariantProposals(mem)[0]?.automated_promotion_allowed).toBe(false);
  });
});
