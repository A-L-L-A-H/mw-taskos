import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { DeliveryStage, WorkStatus } from "../src/core/types.js";
import {
  buildWorkUrn,
  normalizeOrmTaskCode,
  parseWorkUrn,
} from "../src/core/urn.js";
import {
  getValidators,
  manifestValidator,
  validatePlanBundle,
  validateSchema,
  waveValidator,
} from "../src/core/validator.js";
import { loadPlanBundle } from "../src/core/loader.js";
import {
  buildPlanSyncPayload,
  buildWorkContractPayload,
  normalizeOrmCode,
  type OrmPlanSyncPayload,
  type WorkContractPayload,
} from "../src/adapters/orm-http.adapter.js";

const siblingRoot = resolve(__dirname, "..", "..", "mw-moonwitness");
const fixturesDir = join(siblingRoot, "contracts", "workgraph", "v2", "fixtures");
const siblingTypesSrc = join(siblingRoot, "packages", "types", "src", "workgraph.ts");
// Cross-repo conformance only runs when the sibling checkout is fully present.
// Fixtures alone are not enough: the parity test also reads @moonwitness/types
// source, which may be absent in a partial sibling clone.
const hasSiblingFixtures = existsSync(fixturesDir) && existsSync(siblingTypesSrc);

const EXPECTED_DELIVERY_STAGES: readonly DeliveryStage[] = [
  "local",
  "verified_dev",
  "in_main",
  "released",
  "na",
];

const EXPECTED_WORK_STATUSES: readonly WorkStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
  "skipped",
  "cancelled",
];

async function readFixture<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(join(fixturesDir, name), "utf8")) as T;
}

describe.skipIf(!hasSiblingFixtures)(
  "WorkGraph v2 cross-repo conformance (mw-moonwitness golden fixtures)",
  () => {
    it("maintains 100% DeliveryStage (including na) and WorkStatus parity with @moonwitness/types and wave.schema.json", async () => {
      const waveSchema = JSON.parse(
        await readFile(resolve(__dirname, "..", "schemas", "wave.schema.json"), "utf8")
      ) as {
        $defs: {
          plan_task_ir: {
            properties: {
              lifecycle: {
                properties: {
                  status: { enum: string[] };
                  delivery_stage: { enum: string[] };
                };
              };
            };
          };
        };
      };

      const schemaLifecycle = waveSchema.$defs.plan_task_ir.properties.lifecycle.properties;
      expect(schemaLifecycle.delivery_stage.enum).toEqual(EXPECTED_DELIVERY_STAGES);
      expect(schemaLifecycle.status.enum).toEqual(EXPECTED_WORK_STATUSES);

      const typesSrc = await readFile(
        join(siblingRoot, "packages", "types", "src", "workgraph.ts"),
        "utf8"
      );
      for (const stage of EXPECTED_DELIVERY_STAGES) {
        expect(typesSrc).toContain(`'${stage}'`);
      }
      for (const status of EXPECTED_WORK_STATUSES) {
        expect(typesSrc).toContain(`'${status}'`);
      }
    });

    it("validates plan-manifest.golden.json and wave-shard.golden.json against mw-taskos schemas", async () => {
      await getValidators();
      const manifest = await readFixture<Record<string, unknown>>("plan-manifest.golden.json");
      const wave = await readFixture<Record<string, unknown>>("wave-shard.golden.json");

      const manifestIssues = validateSchema(manifestValidator, manifest, "plan-manifest.golden.json");
      expect(manifestIssues).toEqual([]);

      const waveIssues = validateSchema(waveValidator, wave, "wave-shard.golden.json");
      expect(waveIssues).toEqual([]);

      const tasks = (wave as { tasks: Array<{ lifecycle: { delivery_stage: string } }> }).tasks;
      expect(tasks.some((t) => t.lifecycle.delivery_stage === "na")).toBe(true);
    });

    it("loads roadmap-plan.golden.json + roadmap-milestone.golden.json and projects to OrmPlanSyncPayload", async () => {
      const roadmapPlan = await readFixture<Record<string, unknown>>("roadmap-plan.golden.json");
      const roadmapMilestone = await readFixture<Record<string, unknown>>(
        "roadmap-milestone.golden.json"
      );

      const dir = await mkdtemp(join(tmpdir(), "taskos-w2-golden-roadmap-"));
      try {
        await mkdir(join(dir, "docs", "roadmap", "milestones"), { recursive: true });
        await writeFile(
          join(dir, "ROADMAP.md"),
          "- [x] M14.01 Magpie backup format parser\n- [ ] M14.02 Seat registry\n",
          "utf8"
        );
        await writeFile(
          join(dir, "docs", "roadmap", "tasks.json"),
          JSON.stringify(roadmapPlan),
          "utf8"
        );
        await writeFile(
          join(dir, "docs", "roadmap", "milestones", "M14.json"),
          JSON.stringify(roadmapMilestone),
          "utf8"
        );

        const bundle = await loadPlanBundle(dir, "roadmap");
        expect(bundle).not.toBeNull();
        expect(bundle!.format).toBe("roadmap/v2");

        const validation = await validatePlanBundle(bundle!, { repoRoot: dir });
        expect(validation.valid).toBe(true);

        const syncPayload = buildPlanSyncPayload(bundle!);
        expect(syncPayload.tasks.map((t) => t.code)).toEqual(["roadmap.M14_01", "roadmap.M14_02"]);
        expect(syncPayload.tasks[1]!.delivery_stage).toBe("na");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("validates orm-plan-sync.golden.json and work-contract.golden.json against adapter shapes", async () => {
      const ormSync = await readFixture<OrmPlanSyncPayload>("orm-plan-sync.golden.json");
      const workContract = await readFixture<WorkContractPayload>("work-contract.golden.json");

      const projectUrn = parseWorkUrn(ormSync.project.external_ref);
      expect(projectUrn).not.toBeNull();
      expect(projectUrn!.planId).toBe(ormSync.project.code);

      for (const task of ormSync.tasks) {
        const parsed = parseWorkUrn(task.external_ref);
        expect(parsed).not.toBeNull();
        expect(EXPECTED_WORK_STATUSES).toContain(task.work_status);
        expect(EXPECTED_DELIVERY_STAGES).toContain(task.delivery_stage);
      }

      const wcParsed = parseWorkUrn(workContract.task_urn);
      expect(wcParsed).not.toBeNull();
      expect(EXPECTED_WORK_STATUSES).toContain(workContract.work_status);
      expect(EXPECTED_DELIVERY_STAGES).toContain(workContract.delivery_stage);

      // Verify buildWorkContractPayload shape matches golden contract keys
      const wave = await readFixture<{ tasks: Parameters<typeof buildWorkContractPayload>[0][] }>(
        "wave-shard.golden.json"
      );
      const builtWc = buildWorkContractPayload(wave.tasks[0]!, "standard");
      expect(builtWc.task_urn).toBe(workContract.task_urn);
      expect(builtWc.delivery_stage).toBe(workContract.delivery_stage);
    });

    it("validates urn-vectors.json with parseWorkUrn, normalizeOrmTaskCode, and buildWorkUrn", async () => {
      interface UrnVector {
        label: string;
        org: string;
        repo: string;
        plan_id: string;
        wave_id?: string;
        display_code?: string;
        code?: string;
        ac_id?: string;
        orm_task_code?: string;
        urn: string;
      }
      const vectors = await readFixture<{
        valid: UrnVector[];
        invalid_urns: string[];
        invalid_codes: string[];
      }>("urn-vectors.json");

      for (const vec of vectors.valid) {
        const normalizedCode = vec.display_code
          ? normalizeOrmTaskCode(vec.display_code)
          : vec.code;
        if (vec.code) {
          expect(normalizedCode).toBe(vec.code);
        }
        if (vec.orm_task_code && vec.code) {
          expect(normalizeOrmCode(vec.plan_id, vec.code)).toBe(vec.orm_task_code);
        }

        const built = buildWorkUrn({
          org: vec.org,
          repo: vec.repo,
          planId: vec.plan_id,
          ...(vec.wave_id ? { waveId: vec.wave_id } : {}),
          ...(normalizedCode ? { taskId: normalizedCode } : {}),
          ...(vec.ac_id ? { acId: vec.ac_id } : {}),
        });
        expect(built).toBe(vec.urn);

        const parsed = parseWorkUrn(vec.urn);
        expect(parsed).toEqual({
          org: vec.org,
          repo: vec.repo,
          planId: vec.plan_id,
          ...(vec.wave_id ? { waveId: vec.wave_id } : {}),
          ...(vec.code ? { taskId: vec.code } : {}),
          ...(vec.ac_id ? { acId: vec.ac_id } : {}),
        });
      }

      for (const badUrn of vectors.invalid_urns) {
        expect(parseWorkUrn(badUrn)).toBeNull();
      }
      for (const badCode of vectors.invalid_codes) {
        expect(() => normalizeOrmTaskCode(badCode)).toThrow();
      }
    });

    it("validates sync-roundtrip.golden.json Invariants I1-I6 payloads and URNs", async () => {
      interface RoundtripFixture {
        invariants: {
          I1_field_owners: {
            git: string[];
            brain: string[];
            board: string[];
          };
          I2_cas_concurrency: {
            stale_request: { expected_status: number; expected_error: string };
          };
          I3_echo_suppression: { expected_ignored_echo: boolean };
          I4_pull_safety: { forbidden_targets: string[] };
          I5_tombstones: { prune_missing: boolean; removed_code: string };
          I6_fixed_point: { expected_diff: { added: unknown[]; changed: unknown[]; removed: unknown[] } };
        };
        initial_git_push: OrmPlanSyncPayload;
        brain_work_contract: WorkContractPayload;
        tombstone_prune_push: OrmPlanSyncPayload;
        expected_exported_snapshot: OrmPlanSyncPayload & {
          tombstones: Array<{ kind: string; code: string; external_ref: string; deleted_at: string }>;
        };
      }

      const roundtrip = await readFixture<RoundtripFixture>("sync-roundtrip.golden.json");
      const { git, brain, board } = roundtrip.invariants.I1_field_owners;
      const combined = [...git, ...brain, ...board];
      expect(new Set(combined).size).toBe(combined.length);

      expect(roundtrip.invariants.I2_cas_concurrency.stale_request.expected_status).toBe(409);
      expect(roundtrip.invariants.I6_fixed_point.expected_diff).toEqual({
        added: [],
        changed: [],
        removed: [],
      });

      for (const snapshot of [
        roundtrip.initial_git_push,
        roundtrip.tombstone_prune_push,
        roundtrip.expected_exported_snapshot,
      ]) {
        expect(parseWorkUrn(snapshot.project.external_ref)).not.toBeNull();
        for (const task of snapshot.tasks) {
          expect(parseWorkUrn(task.external_ref)).not.toBeNull();
          expect(EXPECTED_WORK_STATUSES).toContain(task.work_status);
          expect(EXPECTED_DELIVERY_STAGES).toContain(task.delivery_stage);
        }
      }

      expect(parseWorkUrn(roundtrip.brain_work_contract.task_urn)).not.toBeNull();
      expect(roundtrip.expected_exported_snapshot.tombstones).toHaveLength(1);
      expect(roundtrip.expected_exported_snapshot.tombstones[0]!.code).toBe(
        roundtrip.invariants.I5_tombstones.removed_code
      );
    });
  }
);
