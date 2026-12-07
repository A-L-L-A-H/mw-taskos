/**
 * W2.11 — Read-only ORM reconcile contract.
 *
 * Covers:
 *  (a) `sync --target orm --check` with a local `--snapshot-file` performs a
 *      read-only diff: no Git working-tree writes, no Brain writes, no ORM HTTP.
 *  (b) `reconcileOrmDiff` accepts both a raw payload and a `{ data }` envelope,
 *      and rejects a malformed / missing-field payload at runtime.
 *  (c) The envelope-unwrapping validator (`unwrapOrmPlanSyncPayload`) rejects
 *      garbage instead of silently diffing against an empty payload.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPlanSyncPayload,
  isOrmPlanSyncPayload,
  readOrmPlanSyncSnapshotFile,
  unwrapOrmPlanSyncPayload,
  type OrmPlanSyncPayload,
} from "../src/adapters/orm-http.adapter.js";
import { reconcileOrmDiff } from "../src/reconciliation/index.js";
import { loadPlanBundle } from "../src/core/loader.js";
import type { LoadedPlanBundle } from "../src/core/types.js";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "dist", "cli.js");

function run(repo: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
    env: { ...process.env, MW_API_URL: "", MW_API_TOKEN: "" },
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function makeSampleBundle(): LoadedPlanBundle {
  return {
    format: "plan/v1",
    source_path: ".plan/demo/manifest.json",
    manifest: {
      schema_version: "1.0.0",
      plan_id: "demo",
      title: "Demo Plan",
      adr_file: "docs/adr.md",
      repo: { org: "moonwitness", name: "demo", target_branch: "dev" },
      waves: [
        { id: "W1", title: "Wave 1", spec_file: "docs/w1.md", depends_on: [] },
      ],
      projections: { github_fold_mode: "wave" },
    },
    waves: [
      {
        wave_id: "W1",
        tasks: [
          {
            urn: "urn:mw:work:moonwitness/demo:demo:W1/T1",
            code: "T1",
            display_code: "T1",
            title: "First Task",
            lifecycle: {
              status: "todo",
              delivery_stage: "local",
              priority: "p1",
              model_tier: "fast",
              attempts: 0,
            },
            governance: { owner_files: ["src/a.ts"], owner_globs: [] },
            verification: {
              commands: [{ cmd: "bun test" }],
              acceptance_criteria: ["Passes unit tests"],
            },
            knowledge: { spec_files: ["docs/w1.md"] },
            projections: {
              evidence_ref: null,
              commit_sha: null,
              labels: ["backend"],
            },
            graph: { depends_on: [] },
          },
        ],
      },
    ],
  } as unknown as LoadedPlanBundle;
}

async function createTempPlanRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "mw-taskos-orm-ro-"));
  await mkdir(join(dir, ".plan", "demo", "waves"), { recursive: true });
  await mkdir(join(dir, "docs", "roadmap"), { recursive: true });
  await writeFile(
    join(dir, ".plan", "demo", "manifest.json"),
    JSON.stringify(
      {
        schema_version: "1.0.0",
        plan_id: "demo",
        title: "Demo Plan",
        adr_file: "docs/adr.md",
        repo: { org: "moonwitness", name: "demo", target_branch: "dev" },
        waves: [
          {
            id: "W1",
            title: "Wave 1",
            spec_file: "docs/w1.md",
            depends_on: [],
          },
        ],
        projections: { github_fold_mode: "wave" },
      },
      null,
      2,
    ),
    "utf8",
  );
  const waveJson = JSON.stringify(
    {
      wave_id: "W1",
      tasks: [
        {
          code: "T1",
          title: "First Task",
          status: "todo",
          priority: "p1",
          model_tier: "fast",
          owner_files: ["src/a.ts"],
          verify: ["bun test"],
          acceptance_criteria: ["Passes unit tests"],
          depends_on: [],
        },
      ],
    },
    null,
    2,
  );
  await writeFile(join(dir, ".plan", "demo", "W1.json"), waveJson, "utf8");
  await writeFile(
    join(dir, ".plan", "demo", "waves", "W1.json"),
    waveJson,
    "utf8",
  );
  await writeFile(
    join(dir, "docs", "roadmap", "plan.json"),
    JSON.stringify({ immutable: true }, null, 2),
    "utf8",
  );
  return dir;
}

describe("read-only ORM reconcile", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // ---- (b) reconcileOrmDiff handling of raw payload / envelope / malformed ----
  describe("reconcileOrmDiff payload shapes", () => {
    it("diffs a raw payload without writing", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      const expected = buildPlanSyncPayload(makeSampleBundle());
      const findings = await reconcileOrmDiff(dir, "demo", expected);
      expect(Array.isArray(findings)).toBe(true);
      // Identical snapshot -> in_sync ORM finding.
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every((f) => f.plane === "orm")).toBe(true);
    });

    it("diffs a { data } envelope identically to the raw payload", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      const expected = buildPlanSyncPayload(makeSampleBundle());
      const rawFindings = await reconcileOrmDiff(dir, "demo", expected);
      const envelopeFindings = await reconcileOrmDiff(dir, "demo", {
        success: true,
        data: expected,
      });

      expect(envelopeFindings).toEqual(rawFindings);
    });

    it("surfaces drift when the envelope payload differs from canonical", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      const expected = buildPlanSyncPayload(makeSampleBundle());
      const drifted: OrmPlanSyncPayload = {
        ...expected,
        tasks: expected.tasks.map((t) => ({ ...t, title: "Renamed On ORM" })),
      };
      const findings = await reconcileOrmDiff(dir, "demo", { data: drifted });
      expect(
        findings.some(
          (f) =>
            f.status === "changed" && f.task_code === expected.tasks[0]!.code,
        ),
      ).toBe(true);
    });

    it("rejects a malformed / missing-field payload", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      // Missing project/milestones/tasks entirely.
      await expect(
        reconcileOrmDiff(dir, "demo", {
          schema_version: "2.0.0",
        } as unknown as OrmPlanSyncPayload),
      ).rejects.toThrow(/missing required fields/i);

      // Envelope whose `data` is malformed must also be rejected.
      await expect(
        reconcileOrmDiff(dir, "demo", {
          success: true,
          data: { project: {} },
        } as unknown as {
          success: boolean;
          data: OrmPlanSyncPayload;
        }),
      ).rejects.toThrow(/not a valid plan-sync payload/i);
    });
  });

  // ---- (c) runtime validator behavior ----
  describe("unwrapOrmPlanSyncPayload validator", () => {
    it("accepts a raw payload and an envelope", () => {
      const expected = buildPlanSyncPayload(makeSampleBundle());
      expect(isOrmPlanSyncPayload(expected)).toBe(true);
      expect(unwrapOrmPlanSyncPayload(expected)).toBe(expected);
      expect(unwrapOrmPlanSyncPayload({ success: true, data: expected })).toBe(
        expected,
      );
    });

    it("rejects null, primitives, and partial objects", () => {
      expect(isOrmPlanSyncPayload(null)).toBe(false);
      expect(isOrmPlanSyncPayload("nope")).toBe(false);
      expect(isOrmPlanSyncPayload({ project: {}, tasks: [] })).toBe(false); // missing milestones
      expect(() => unwrapOrmPlanSyncPayload({})).toThrow(
        /missing required fields/i,
      );
    });
  });

  // ---- (a) CLI `sync --target orm --check --snapshot-file` is read-only ----
  describe("sync --target orm --check --snapshot-file is read-only", () => {
    it("diffs against a local snapshot without touching Git, Brain, or ORM", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      // Canonical payload an ORM would hold; write it to a snapshot file.
      const bundle = await loadPlanBundle(dir, "demo");
      expect(bundle).not.toBeNull();
      const expected = buildPlanSyncPayload(bundle!);
      const drifted: OrmPlanSyncPayload = {
        ...expected,
        tasks: expected.tasks.map((t) => ({ ...t, title: "Drifted On ORM" })),
      };
      const snapshotPath = join(dir, "orm-snapshot.json");
      await writeFile(
        snapshotPath,
        JSON.stringify({ success: true, data: drifted }, null, 2),
        "utf8",
      );

      // Capture pre-state of the Git spec + Brain artefacts.
      const roadmapBefore = await readFile(
        join(dir, "docs", "roadmap", "plan.json"),
        "utf8",
      );
      const planDirEntriesBefore = existsSync(join(dir, ".plan", ".brain"))
        ? "present"
        : "absent";
      const snapshotBefore = await readFile(snapshotPath, "utf8");

      const res = run(
        dir,
        "sync",
        "--target",
        "orm",
        "--check",
        "--snapshot-file",
        snapshotPath,
        "--json",
      );
      expect(res.status).toBe(0);

      const parsed = JSON.parse(res.stdout) as {
        target: string;
        check: boolean;
        source: string;
        diff: { changed: string[]; clean: boolean };
      };
      expect(parsed.target).toBe("orm");
      expect(parsed.check).toBe(true);
      expect(parsed.source).toBe("snapshot-file");
      // Drift from canonical is visible in the diff (read-only report).
      expect(parsed.diff.clean).toBe(false);
      expect(parsed.diff.changed.length).toBeGreaterThan(0);

      // No Git spec write.
      const roadmapAfter = await readFile(
        join(dir, "docs", "roadmap", "plan.json"),
        "utf8",
      );
      expect(roadmapAfter).toBe(roadmapBefore);

      // No Brain database created.
      expect(existsSync(join(dir, ".plan", ".brain"))).toBe(
        planDirEntriesBefore === "present",
      );

      // Snapshot file itself is untouched.
      const snapshotAfter = await readFile(snapshotPath, "utf8");
      expect(snapshotAfter).toBe(snapshotBefore);

      // No `<planDir>/orm-pull-meta.json` written by a check.
      expect(existsSync(join(dir, ".plan", "orm-pull-meta.json"))).toBe(false);
    });

    it("reports a clean in-sync diff when the snapshot matches canonical", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      const bundle = await loadPlanBundle(dir, "demo");
      const expected = buildPlanSyncPayload(bundle!);
      const snapshotPath = join(dir, "orm-snapshot.json");
      await writeFile(snapshotPath, JSON.stringify(expected, null, 2), "utf8");

      const res = run(
        dir,
        "sync",
        "--target",
        "orm",
        "--check",
        "--snapshot-file",
        snapshotPath,
        "--json",
      );
      expect(res.status).toBe(0);
      const parsed = JSON.parse(res.stdout) as { diff: { clean: boolean } };
      expect(parsed.diff.clean).toBe(true);
    });
  });

  // ---- readOrmPlanSyncSnapshotFile is read-only + validates ----
  describe("readOrmPlanSyncSnapshotFile", () => {
    it("reads raw and enveloped snapshots and rejects malformed files", async () => {
      const dir = await createTempPlanRepo();
      tempDirs.push(dir);

      const expected = buildPlanSyncPayload(makeSampleBundle());
      const rawPath = join(dir, "raw.json");
      const envPath = join(dir, "env.json");
      const badPath = join(dir, "bad.json");
      await writeFile(rawPath, JSON.stringify(expected), "utf8");
      await writeFile(
        envPath,
        JSON.stringify({ success: true, data: expected }),
        "utf8",
      );
      await writeFile(
        badPath,
        JSON.stringify({ project: { code: "x" } }),
        "utf8",
      );

      await expect(readOrmPlanSyncSnapshotFile(rawPath)).resolves.toEqual(
        expected,
      );
      await expect(readOrmPlanSyncSnapshotFile(envPath)).resolves.toEqual(
        expected,
      );
      await expect(readOrmPlanSyncSnapshotFile(badPath)).rejects.toThrow(
        /missing required fields/i,
      );
    });
  });
});
