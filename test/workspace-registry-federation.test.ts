import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { initializeBrainSchema } from "../src/brain/schema.js";
import { openBrainStore, type BrainStorageDriver } from "../src/brain/storage.js";
import { recordAgentHeartbeat } from "../src/cli-ops.js";
import { collectFederatedSnapshot, type FederatedSnapshot } from "../src/server/discovery-snapshot.js";
import { startObservatoryServer } from "../src/server/observatory-server.js";
import {
  DEFAULT_EXCLUDE_ROOTS,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_DIRS,
  DEFAULT_SCAN_TIMEOUT_MS,
  loadOrScanRegistry,
  parseGithubAccountFromUrl,
  readWorkspaceConfig,
  scanOsWorkspaces,
  writeWorkspaceConfig,
  type WorkspaceRegistry,
} from "../src/server/workspace-registry.js";

async function writePlanBundle(
  workspaceRoot: string,
  options: {
    readonly planId: string;
    readonly title: string;
    readonly org: string;
    readonly repoName: string;
    readonly tasks: readonly {
      readonly urn: string;
      readonly code: string;
      readonly title: string;
      readonly status: "todo" | "in_progress" | "blocked" | "done";
      readonly ownerFiles?: readonly string[];
      readonly dependsOn?: readonly string[];
    }[];
  }
): Promise<void> {
  const planDir = join(workspaceRoot, ".plan", options.planId);
  await mkdir(join(planDir, "waves"), { recursive: true });
  await writeFile(
    join(planDir, "manifest.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: options.planId,
      title: options.title,
      repo: { org: options.org, name: options.repoName, target_branch: "main" },
      adr_file: `.plan/${options.planId}/ADR-001.md`,
      execution_policy: {
        max_attempts_per_task: 2,
        default_model_tier: "fast",
        escalation_chain: ["fast", "standard", "deep", "human"],
        require_clean_scope: true,
        auto_commit: false,
      },
      projections: {
        github_fold_mode: "wave",
        taskos_project: options.planId,
        orm_project_code: options.planId,
      },
      waves: [
        {
          id: "W0",
          title: "Wave 0",
          wave_file: `.plan/${options.planId}/waves/W0.json`,
          depends_on: [],
        },
      ],
      documents: [],
    }),
    "utf8"
  );
  await writeFile(
    join(planDir, "waves", "W0.json"),
    JSON.stringify({
      schema_version: "1.0.0",
      plan_id: options.planId,
      wave_id: "W0",
      title: "Wave 0",
      tasks: options.tasks.map((t) => ({
        urn: t.urn,
        code: t.code,
        kind: "task",
        title: t.title,
        lifecycle: {
          status: t.status,
          delivery_stage: t.status === "done" ? "verified_dev" : "local",
          model_tier: "fast",
          attempts: t.status === "done" ? 1 : 0,
        },
        governance: { owner_files: [...(t.ownerFiles ?? ["src/index.ts"])] },
        graph: { depends_on: [...(t.dependsOn ?? [])] },
        knowledge: { spec_files: [] },
        verification: {
          commands: [{ cmd: "node -e \"process.exit(0)\"" }],
          acceptance_criteria: ["ok"],
        },
        projections: { taskos_code: t.code },
      })),
    }),
    "utf8"
  );
}

async function writeMockGitConfig(workspaceRoot: string, remoteUrl: string): Promise<void> {
  const gitDir = join(workspaceRoot, ".git");
  await mkdir(gitDir, { recursive: true });
  await writeFile(
    join(gitDir, "config"),
    `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${remoteUrl}\n`,
    "utf8"
  );
}

describe("workspace-registry multi-root config, exclusions & federated discovery", () => {
  let root: string;
  const storesToClose: BrainStorageDriver[] = [];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "taskos-fed-"));
  });

  afterEach(async () => {
    while (storesToClose.length > 0) {
      storesToClose.pop()?.close();
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(root, { recursive: true, force: true });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EBUSY" || attempt === 4) throw error;
        await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
      }
    }
  });

  it("exposes expected discovery defaults and reads/writes config.json while preserving existing keys", async () => {
    expect(DEFAULT_MAX_DEPTH).toBe(6);
    expect(DEFAULT_MAX_DIRS).toBe(5000);
    expect(DEFAULT_SCAN_TIMEOUT_MS).toBe(15000);
    expect(DEFAULT_EXCLUDE_ROOTS).toEqual(["node_modules", ".git", "dist", "vendor"]);

    const configPath = join(root, ".plan-taskos", "config.json");
    const initial = readWorkspaceConfig(configPath);
    expect(initial).toEqual({
      scanRoots: [],
      maxDepth: 6,
      maxDirs: 5000,
      scanTimeoutMs: 15000,
      excludeRoots: ["node_modules", ".git", "dist", "vendor"],
    });

    await mkdir(join(root, ".plan-taskos"), { recursive: true });
    await writeFile(
      configPath,
      JSON.stringify({
        host: "127.0.0.1",
        port: 4550,
        activeWorkspace: "Z:\\repo\\mw-taskos",
        ai: { provider: "magpie", model: "group/never-stuck" },
      }),
      "utf8"
    );

    const rootA = join(root, "drive-a");
    const rootB = join(root, "drive-b");
    const updated = writeWorkspaceConfig(
      {
        scanRoots: [rootA, `${rootA}/`, rootB],
        maxDepth: 4,
        maxDirs: 1200,
        scanTimeoutMs: 8000,
        excludeRoots: ["node_modules", ".git", "dist", "vendor", "scratch"],
      },
      configPath
    );

    expect(updated.scanRoots).toEqual([resolve(rootA), resolve(rootB)]);
    expect(updated.maxDepth).toBe(4);
    expect(updated.maxDirs).toBe(1200);
    expect(updated.scanTimeoutMs).toBe(8000);
    expect(updated.excludeRoots).toContain("scratch");

    const rawDisk = JSON.parse(await readFile(configPath, "utf8")) as Record<string, unknown>;
    expect(rawDisk.host).toBe("127.0.0.1");
    expect(rawDisk.port).toBe(4550);
    expect(rawDisk.activeWorkspace).toBe("Z:\\repo\\mw-taskos");

    const reread = readWorkspaceConfig(configPath);
    expect(reread).toEqual(updated);

    // Corrupted JSON falls back cleanly to defaults.
    await writeFile(configPath, "{not-valid-json", "utf8");
    expect(readWorkspaceConfig(configPath).maxDepth).toBe(6);
  });

  it("scans multi-root Windows & POSIX paths with depth=6, maxDirs, timeout, and excludeRoots", async () => {
    const driveA = join(root, "win-drive-c");
    const driveB = join(root, "posix-srv");
    const deepWorkspace = join(driveA, "org", "team", "sub", "nested-app");
    const bWorkspace = join(driveB, "service-b");

    await writePlanBundle(deepWorkspace, {
      planId: "deep-plan",
      title: "Deep Plan",
      org: "alice",
      repoName: "nested-app",
      tasks: [{ urn: "urn:mw:work:alice/nested-app:deep-plan:W0/T01", code: "T01", title: "Deep task", status: "todo" }],
    });
    await writeMockGitConfig(bWorkspace, "git@github.com:bob/service-b.git");

    // Excluded directories that must never be surfaced as workspaces.
    await writeMockGitConfig(join(driveA, "node_modules", "pkg-git"), "https://github.com/evil/nm.git");
    await writeMockGitConfig(join(driveA, "dist", "bundle-git"), "https://github.com/evil/dist.git");
    await writeMockGitConfig(join(driveA, "vendor", "mod-git"), "https://github.com/evil/vendor.git");
    await writeMockGitConfig(join(driveB, "archived", "old-git"), "https://github.com/evil/archived.git");
    await writeMockGitConfig(join(driveB, "legacy", "skip-me", "repo"), "https://github.com/evil/legacy.git");

    const configPath = join(root, ".plan-taskos", "config.json");
    writeWorkspaceConfig(
      {
        scanRoots: [
          driveA,
          driveB,
          "Q:\\nonexistent-windows-drive\\repos",
          "/nonexistent-posix-root/workspaces",
        ],
        excludeRoots: [
          ...DEFAULT_EXCLUDE_ROOTS,
          "archived",
          join(driveB, "legacy", "skip-me"),
        ],
      },
      configPath
    );

    const regPath = join(root, ".plan-taskos", "registry.json");
    const scanned = loadOrScanRegistry({ registryPath: regPath, configPath, forceScan: true });
    const paths = scanned.entries.map((e) => e.path);

    expect(paths).toContain(resolve(deepWorkspace));
    expect(paths).toContain(resolve(bWorkspace));
    expect(paths.some((p) => p.includes("node_modules"))).toBe(false);
    expect(paths.some((p) => p.includes("dist"))).toBe(false);
    expect(paths.some((p) => p.includes("vendor"))).toBe(false);
    expect(paths.some((p) => p.includes("archived"))).toBe(false);
    expect(paths.some((p) => p.includes("skip-me"))).toBe(false);

    const deepEntry = scanned.entries.find((e) => e.path === resolve(deepWorkspace));
    expect(deepEntry?.githubAccount).toBe("alice");
    const bEntry = scanned.entries.find((e) => e.path === resolve(bWorkspace));
    expect(bEntry?.githubAccount).toBe("bob");

    // Bounded maxDepth = 2 stops before depth-4 `nested-app`, while still finding depth-1 `service-b`.
    const shallow = scanOsWorkspaces({
      configPath: null,
      scanRoots: [driveA, driveB],
      maxDepth: 2,
    });
    expect(shallow.entries.some((e) => e.path === resolve(deepWorkspace))).toBe(false);
    expect(shallow.entries.some((e) => e.path === resolve(bWorkspace))).toBe(true);

    // Bounded maxDirs = 2 visits only the two roots at depth 0, stopping before child dirs.
    const capped = scanOsWorkspaces({
      configPath: null,
      scanRoots: [driveA, driveB],
      maxDirs: 2,
    });
    expect(capped.entries.some((e) => e.path === resolve(bWorkspace))).toBe(false);
    expect(capped.entries.some((e) => e.path === resolve(deepWorkspace))).toBe(false);

    // Bounded maxDirs = 1 visits only driveA, never reaching driveB.
    const cappedOne = scanOsWorkspaces({
      configPath: null,
      scanRoots: [driveA, driveB],
      maxDirs: 1,
    });
    expect(cappedOne.entries).toEqual([]);

    // Tight scanTimeoutMs bounds scanning cleanly without throwing.
    const timedOut = scanOsWorkspaces({
      configPath: null,
      scanRoots: [driveA, driveB],
      scanTimeoutMs: 1,
    });
    expect(timedOut.schemaVersion).toBe("1.0.0");
  });

  it("parses GitHub account names from HTTPS, SSH, and custom-port SSH remote URLs", () => {
    expect(parseGithubAccountFromUrl("https://github.com/A-L-L-A-H/mw-taskos.git")).toBe("A-L-L-A-H");
    expect(parseGithubAccountFromUrl("git@github.com:alice-org/service.git")).toBe("alice-org");
    expect(parseGithubAccountFromUrl("ssh://git@github.com:22/bob/demo")).toBe("bob");
    expect(parseGithubAccountFromUrl("https://gitlab.com/someone/repo.git")).toBeNull();
  });

  it("merges federated workspaces with Global, Workspace, and GitHub Account filters and URN deduplication", async () => {
    const wsAlpha = join(root, "ws-alpha");
    const wsBeta = join(root, "ws-beta");
    const wsGamma = join(root, "ws-gamma");
    const wsMissing = join(root, "ws-does-not-exist");

    await writeMockGitConfig(wsAlpha, "https://github.com/alice/alpha-repo.git");
    await writePlanBundle(wsAlpha, {
      planId: "alpha",
      title: "Alpha Plan",
      org: "alice",
      repoName: "alpha-repo",
      tasks: [
        {
          urn: "urn:mw:work:alice/alpha-repo:alpha:W0/T01",
          code: "T01",
          title: "Unique Alice Task",
          status: "todo",
          ownerFiles: ["src/a.ts"],
        },
      ],
    });
    await writePlanBundle(wsAlpha, {
      planId: "shared",
      title: "Shared Plan",
      org: "alice",
      repoName: "shared",
      tasks: [
        {
          urn: "urn:mw:work:shared/core:shared:W0/T99",
          code: "T99",
          title: "Shared Identical Task",
          status: "in_progress",
          ownerFiles: ["src/shared.ts"],
        },
        {
          urn: "urn:mw:work:shared/core:shared:W0/T77",
          code: "T77",
          title: "Conflicting Task Alpha",
          status: "todo",
          ownerFiles: ["src/alpha-owner.ts"],
        },
      ],
    });

    // Give wsAlpha a real SQLite brain with a heartbeat so we verify store merging too.
    const alphaStore = await openBrainStore({
      dbPath: join(wsAlpha, ".plan", ".brain", "taskos.sqlite"),
      mode: "sqlite",
    });
    let hbId = "";
    try {
      initializeBrainSchema(alphaStore);
      const hb = recordAgentHeartbeat(alphaStore, {
        agentRuntime: "claude-code",
        sessionId: "sess-1",
        taskUrn: "urn:mw:work:alice/alpha-repo:alpha:W0/T01",
        status: "working",
        note: "alpha heartbeat",
        modelTier: "fast",
        nowIso: "2026-12-01T10:00:00.000Z",
      });
      hbId = hb.heartbeat_id;
    } finally {
      alphaStore.close();
    }

    // wsBeta intentionally has NO .plan/.brain/taskos.sqlite on disk (read-only snapshot must not create one).
    await writeMockGitConfig(wsBeta, "git@github.com:bob/beta-repo.git");
    await writePlanBundle(wsBeta, {
      planId: "beta",
      title: "Beta Plan",
      org: "bob",
      repoName: "beta-repo",
      tasks: [
        {
          urn: "urn:mw:work:bob/beta-repo:beta:W0/T02",
          code: "T02",
          title: "Unique Bob Task",
          status: "blocked",
          ownerFiles: ["src/b.ts"],
        },
      ],
    });
    await writePlanBundle(wsBeta, {
      planId: "shared",
      title: "Shared Plan",
      org: "bob",
      repoName: "shared",
      tasks: [
        {
          urn: "urn:mw:work:shared/core:shared:W0/T99",
          code: "T99",
          title: "Shared Identical Task",
          status: "in_progress",
          ownerFiles: ["src/shared.ts"],
        },
        {
          urn: "urn:mw:work:shared/core:shared:W0/T77",
          code: "T77",
          title: "Conflicting Task Beta",
          status: "done",
          ownerFiles: ["src/beta-owner.ts"],
        },
      ],
    });

    // wsGamma has a plan under alice even with a separate workspace.
    await writeMockGitConfig(wsGamma, "https://github.com/alice/gamma-repo.git");
    await writePlanBundle(wsGamma, {
      planId: "gamma",
      title: "Gamma Plan",
      org: "alice",
      repoName: "gamma-repo",
      tasks: [
        {
          urn: "urn:mw:work:alice/gamma-repo:gamma:W0/T03",
          code: "T03",
          title: "Gamma Alice Task",
          status: "done",
          ownerFiles: ["src/g.ts"],
        },
      ],
    });

    const registry: WorkspaceRegistry = {
      schemaVersion: "1.0.0",
      updatedAt: new Date().toISOString(),
      entries: [
        {
          path: wsAlpha,
          name: "ws-alpha",
          kind: "plan-hub",
          planIds: ["alpha", "shared"],
          gitRepoCount: 1,
          score: 2010,
          lastSeenAt: new Date().toISOString(),
        },
        {
          path: wsBeta,
          name: "ws-beta",
          kind: "plan-hub",
          planIds: ["beta", "shared"],
          gitRepoCount: 1,
          score: 2010,
          lastSeenAt: new Date().toISOString(),
        },
        {
          path: wsGamma,
          name: "ws-gamma",
          kind: "plan-hub",
          planIds: ["gamma"],
          gitRepoCount: 1,
          score: 1010,
          lastSeenAt: new Date().toISOString(),
        },
        {
          path: wsMissing,
          name: "ws-missing",
          kind: "plan-hub",
          planIds: ["ghost"],
          gitRepoCount: 0,
          score: 1000,
          lastSeenAt: new Date().toISOString(),
        },
      ],
    };

    // 1. Global merge + URN deduplication + conflict surfacing.
    const globalSnap = await collectFederatedSnapshot({
      registry,
      activeRepoRoot: wsBeta,
      filter: { scope: "global" },
    });

    expect(globalSnap.mode).toBe("federated");
    expect(globalSnap.filter.scope).toBe("global");
    expect(globalSnap.stats.totalWorkspaces).toBe(4);
    expect(globalSnap.stats.matchedWorkspaces).toBe(4);
    expect(globalSnap.stats.failedWorkspaces).toBe(1);
    expect(globalSnap.workspaces.find((w) => w.name === "ws-missing")?.status).toBe("missing");

    // 7 raw tasks across alpha(3)+beta(3)+gamma(1) -> 5 unique URNs!
    expect(globalSnap.stats.totalRawTasks).toBe(7);
    expect(globalSnap.stats.deduplicatedTasks).toBe(5);
    expect(globalSnap.stats.duplicateUrnCount).toBe(2);
    expect(globalSnap.stats.conflictCount).toBe(1);

    // Non-conflicting identical URN was deduped cleanly while keeping provenance.
    const t99 = globalSnap.tasks.find((t) => t.urn === "urn:mw:work:shared/core:shared:W0/T99");
    expect(t99).toBeDefined();
    expect(t99?.hasConflict).toBe(false);
    expect(t99?.duplicateCount).toBe(2);
    expect(t99?.sources.map((s) => s.workspaceName)).toEqual(["ws-alpha", "ws-beta"]);

    // Conflicting URN surfaced in conflicts with all mismatch kinds and activeRepoRoot preferred.
    const t77 = globalSnap.tasks.find((t) => t.urn === "urn:mw:work:shared/core:shared:W0/T77");
    expect(t77?.hasConflict).toBe(true);
    expect(t77?.workspacePath).toBe(resolve(wsBeta));
    expect(t77?.status).toBe("done");
    expect(globalSnap.conflicts).toHaveLength(1);
    const conflict = globalSnap.conflicts[0]!;
    expect(conflict.urn).toBe("urn:mw:work:shared/core:shared:W0/T77");
    expect(conflict.chosenWorkspacePath).toBe(resolve(wsBeta));
    expect(conflict.kinds).toContain("status_mismatch");
    expect(conflict.kinds).toContain("title_mismatch");
    expect(conflict.kinds).toContain("ownership_mismatch");
    expect(conflict.occurrences).toHaveLength(2);

    // Health reflects deduplicated tasks (T01 ready, T02 blocked, T99 in_progress, T77 done).
    expect(globalSnap.health.readyTasks).toBe(1);
    expect(globalSnap.health.blockedTasks).toBe(1);
    expect(globalSnap.health.inProgressTasks).toBe(1);
    expect(globalSnap.heartbeats.some((h) => h.heartbeat_id === hbId)).toBe(true);
    expect(existsSync(join(wsBeta, ".plan", ".brain", "taskos.sqlite"))).toBe(false);

    // 2. Workspace filter keeps availableWorkspaces/Accounts intact while narrowing tasks & conflicts.
    const wsFiltered = await collectFederatedSnapshot({
      registry,
      filter: { scope: "workspace", workspace: "ws-alpha" },
    });
    expect(wsFiltered.stats.matchedWorkspaces).toBe(1);
    expect(wsFiltered.tasks).toHaveLength(3);
    expect(wsFiltered.conflicts).toHaveLength(0);
    expect(wsFiltered.availableWorkspaces).toHaveLength(4);
    expect(wsFiltered.availableGithubAccounts).toEqual(["alice", "bob"]);

    // 3. GitHub Account filter matches both ws-alpha and ws-gamma for "alice" (case-insensitive).
    const ghFiltered = await collectFederatedSnapshot({
      registry,
      filter: { scope: "github-account", githubAccount: "ALICE" },
    });
    expect(ghFiltered.stats.matchedWorkspaces).toBe(2);
    expect(ghFiltered.plans.map((p) => p.planId).sort()).toEqual(["alpha", "gamma", "shared"]);
    expect(ghFiltered.tasks.some((t) => t.code === "T02")).toBe(false);

    // 4. Plan-level GitHub Account filtering inside a mixed-org workspace.
    const mixedWs = join(root, "ws-mixed");
    await writePlanBundle(mixedWs, {
      planId: "mixed-alice",
      title: "Mixed Alice",
      org: "alice",
      repoName: "mixed",
      tasks: [
        {
          urn: "urn:mw:work:alice/mixed:mixed-alice:W0/T01",
          code: "T01",
          title: "Mixed Alice Task",
          status: "todo",
        },
      ],
    });
    await writePlanBundle(mixedWs, {
      planId: "mixed-carol",
      title: "Mixed Carol",
      org: "carol",
      repoName: "mixed",
      tasks: [
        {
          urn: "urn:mw:work:carol/mixed:mixed-carol:W0/T01",
          code: "T01",
          title: "Mixed Carol Task",
          status: "todo",
        },
      ],
    });
    const mixedRegistry: WorkspaceRegistry = {
      schemaVersion: "1.0.0",
      updatedAt: new Date().toISOString(),
      entries: [
        {
          path: mixedWs,
          name: "ws-mixed",
          kind: "plan-hub",
          planIds: ["mixed-alice", "mixed-carol"],
          gitRepoCount: 0,
          score: 2000,
          lastSeenAt: new Date().toISOString(),
        },
      ],
    };
    const carolSnap = await collectFederatedSnapshot({
      registry: mixedRegistry,
      filter: { scope: "github-account", githubAccount: "carol" },
    });
    expect(carolSnap.plans.map((p) => p.planId)).toEqual(["mixed-carol"]);
    expect(carolSnap.tasks.map((t) => t.title)).toEqual(["Mixed Carol Task"]);
  });

  it("exposes federated snapshot and registry config routes via observatory-server.ts", async () => {
    const wsA = join(root, "srv-ws-a");
    const wsB = join(root, "srv-ws-b");
    await writeMockGitConfig(wsA, "https://github.com/alice/repo-a.git");
    await writePlanBundle(wsA, {
      planId: "plan-a",
      title: "Plan A",
      org: "alice",
      repoName: "repo-a",
      tasks: [
        {
          urn: "urn:mw:work:alice/repo-a:plan-a:W0/T01",
          code: "T01",
          title: "Alice Task",
          status: "todo",
        },
      ],
    });
    await writeMockGitConfig(wsB, "https://github.com/bob/repo-b.git");
    await writePlanBundle(wsB, {
      planId: "plan-b",
      title: "Plan B",
      org: "bob",
      repoName: "repo-b",
      tasks: [
        {
          urn: "urn:mw:work:bob/repo-b:plan-b:W0/T01",
          code: "T01",
          title: "Bob Task",
          status: "blocked",
        },
      ],
    });

    const store = await openBrainStore({
      dbPath: join(wsA, ".plan", ".brain", "taskos.sqlite"),
      mode: "sqlite",
    });
    initializeBrainSchema(store);
    storesToClose.push(store);

    const configPath = join(root, ".plan-taskos", "config.json");
    const registryPath = join(root, ".plan-taskos", "registry.json");
    const srv = await startObservatoryServer({
      repoRoot: wsA,
      store,
      port: 0,
      registryPath,
      configPath,
    });

    try {
      const cfgPost = await fetch(`${srv.url}/api/registry/config`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: JSON.stringify({
          scanRoots: [wsA, wsB],
          maxDepth: 5,
          maxDirs: 250,
          scanTimeoutMs: 5000,
          excludeRoots: ["node_modules", ".git", "dist", "vendor"],
          rescan: true,
        }),
      });
      expect(cfgPost.status).toBe(200);
      const cfgPostJson = (await cfgPost.json()) as {
        ok: boolean;
        config: { maxDepth: number; scanRoots: string[] };
        registry: { entries: unknown[] };
      };
      expect(cfgPostJson.ok).toBe(true);
      expect(cfgPostJson.config.maxDepth).toBe(5);
      expect(cfgPostJson.registry.entries.length).toBe(2);

      const cfgGet = await fetch(`${srv.url}/api/registry/config`);
      expect(cfgGet.status).toBe(200);

      const badCfg = await fetch(`${srv.url}/api/registry/config`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-taskos-token": srv.observatoryToken },
        body: JSON.stringify({ maxDepth: -1 }),
      });
      expect(badCfg.status).toBe(400);

      const fedGlobal = await fetch(`${srv.url}/api/snapshot/federated`);
      expect(fedGlobal.status).toBe(200);
      const fedGlobalJson = (await fedGlobal.json()) as FederatedSnapshot;
      expect(fedGlobalJson.mode).toBe("federated");
      expect(fedGlobalJson.tasks).toHaveLength(2);

      const fedBob = await fetch(`${srv.url}/api/snapshot?federated=1&scope=github-account&githubAccount=bob`);
      expect(fedBob.status).toBe(200);
      const fedBobJson = (await fedBob.json()) as FederatedSnapshot;
      expect(fedBobJson.tasks).toHaveLength(1);
      expect(fedBobJson.tasks[0]?.title).toBe("Bob Task");

      const badScope = await fetch(`${srv.url}/api/snapshot/federated?scope=invalid-scope`);
      expect(badScope.status).toBe(400);

      // Plain /api/snapshot remains single-workspace backward compatible.
      const singleSnap = await fetch(`${srv.url}/api/snapshot`);
      expect(singleSnap.status).toBe(200);
      const singleJson = (await singleSnap.json()) as { plans: { planId: string }[]; mode?: string };
      expect(singleJson.mode).toBeUndefined();
      expect(singleJson.plans.map((p) => p.planId)).toEqual(["plan-a"]);
    } finally {
      await srv.close();
    }
  });
});
