/**
 * Composite Verifier — runs cross-repo verification suite.
 *
 * Combines:
 * - workspace drift (workspace.json, branches, remotes, ports, README, hygiene)
 * - plan schema validation + disjoint ownership + cycle detection
 * - lease freshness (stale/expired leases)
 * - protected-surface checks (D12 isolation, CI templates, gitleaks)
 * - binary/hygiene/lockfile/agent-config rules from AGENTS.md
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join, resolve, relative, sep as pathSep } from "node:path";
import { spawnSync } from "node:child_process";
import type { LoadedPlanBundle, PlanTaskIR, PlanValidationResult } from "../core/types.js";
import { discoverPlans, loadPlanBundle } from "../core/loader.js";
import { validatePlanBundle } from "../core/validator.js";
import { proveDisjointOwnership } from "../core/disjoint-prover.js";
import { buildWorkGraphDag } from "../core/dag.js";
import { openBrainStore, type BrainStorageDriver } from "../brain/storage.js";
import { initializeBrainSchema } from "../brain/schema.js";

export interface VerifierResult {
  readonly ok: boolean;
  readonly checks: VerifierCheck[];
  readonly summary: {
    readonly passed: number;
    readonly failed: number;
    readonly warnings: number;
  };
}

export interface VerifierCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
  readonly severity: "error" | "warning" | "info";
  readonly repo?: string;
}

export interface VerifierOptions {
  readonly repoRoot: string;
  readonly planId?: string;
  readonly strict?: boolean;
  readonly json?: boolean;
}

// ---- Drift checker (ported from scripts/drift.py logic) ----

const IGNORED_DIRS = new Set(["node_modules", "vendor", ".git", "target", "dist", ".next", ".turbo"]);
const FORBIDDEN_DOCS_DIRS = new Set(["docs", "doc", "documentation"]);
const FORBIDDEN_AGENT_CONFIGS = [
  "AGENTS.md", "CLAUDE.md", ".agents", ".claude", ".qoder", ".swarm",
  ".system_generated", ".cursorrules", ".windsurfrules"
];
const FORBIDDEN_BINARY_EXTS = new Set([".exe", ".dll", ".so", ".dylib"]);
const README_SECTIONS = ["What it does", "Quick start", "Verify", "Notes"];

const PORT_SOURCES: Record<string, string[]> = {
  "mw-echo": ["README.md"],
  "mw-rid": ["README.md", "apps/id/src"],
  "mw-dock": ["README.md"],
  "mw-xv": ["README.md"],
  "mw-design": ["README.md"],
  "mw-mylove": ["README.md", "src"],
  "mw-lab": ["README.md", "internal"],
  "mw-mission": ["README.md", "src"],
  "mw-isp": ["README.md", "src"],
  "mw-cp": ["README.md", "config.go"],
  "mw-corpus": ["README.md", "src"],
  "mw-nexus": ["README.md", "src"],
  "mw-lore": ["README.md", "src"],
  "mw-studio": ["README.md", "src"],
};

const MANIFEST_COMMANDS: Record<string, string[]> = {
  "mw-corpus": ["bun install", "bun run build", "bun run start", "bun run start:dist"],
  "mw-cp": ["CGO_ENABLED=0 go build", "./control-plane", "CGO_ENABLED=0 go vet", "CGO_ENABLED=0 go test", "npm run docker:build", "npm run dev", "npm run fmt"],
  "mw-design": ["bun install", "bun run build", "bun run catalog:build", "bun run typecheck", "bun run test"],
  "mw-dock": ["bun install", "bun --filter @moonwitness/types build", "bun --filter @moonwitness/api build", "bun run start", "bun run build", "bun --filter @moonwitness/api test"],
  "mw-dx": ["bun install", "bun run typecheck", "bun test"],
  "mw-echo": [".\\start-mw-echo.ps1", ".\\start-mw-echo.ps1 -Rebuild", "go build ./...", "go test ./..."],
  "mw-isp": ["cp config.example.toml config.toml", "cargo run", "cargo check", "cargo test", "cargo build --release"],
  "mw-lab": ["CGO_ENABLED=0 go run ./cmd/mw-lab", "CGO_ENABLED=0 go build ./...", "CGO_ENABLED=0 go test ./..."],
  "mw-lore": ["bun install", "bun run start", "bun test", "bun run typecheck"],
  "mw-mission": ["cargo run --release", "cargo test", "cargo build"],
  "mw-mylove": ["bun install", "bun run start", "bun test", "bun run typecheck"],
  "mw-nexus": ["cargo run", "cargo test", "cargo build"],
  "mw-pocket": ["bun install", "bun run android", "bun run typecheck", "bun test", "bun run start", "bun run assets:generate"],
  "mw-rid": ["npm install", "npm run build", "npm run start", "npm test"],
  "mw-rocksoul-cli": ["CGO_ENABLED=0 go build -o bin/rocksoul ./cmd/rocksoul", "./bin/rocksoul", "go vet ./...", "go test -count=1 ./...", "bun test plugins/opencode-rocksoul/tests/plugin.test.ts"],
  "mw-rocksoul-core": ["bun install", "bun run start", "bun run check:zero-orm", "bun run typecheck", "bun test", "bun run build"],
  "mw-rocksoul-gateway": ["go run ./cmd/mw-rocksoul-gateway", "go vet ./...", "go test -count=1 ./...", "CGO_ENABLED=0 go build ./..."],
  "mw-rocksoul-mcp": ["bun install", "bun run start", "bun run start:stdio", "bun run check:zero-orm", "bun run typecheck", "bun test"],
  "mw-rocksoul-sandbox": ["bun install", "bun run start", "bun run typecheck", "bun test"],
  "mw-stack": ["curl -fsSL https://raw.githubusercontent.com/A-L-L-A-H/mw-stack/main/install.sh | bash", "docker compose config -q", "bash -n install.sh", "bash -n mwctl"],
  "mw-studio": ["PYTHONPATH=src python -m mw_studio.server", "PYTHONPATH=src python -m mw_studio.worker", "PYTHONPATH=src python -m unittest discover -s tests -v"],
  "mw-templates": ["node scripts/verify-catalog.mjs", "node --test scripts/validate-compose-security.test.mjs", "node scripts/validate-compose-security.mjs"],
  "mw-ww": ["go run ./cmd/mw-ww-cli -audit", "go test ./...", "go build -tags \"production\" -ldflags \"-H windowsgui\" -o mw-ww.exe ./cmd/mw-ww"],
  "mw-xv": ["bun install", "bun run build", "bun run dev", "bun test", "bun run typecheck", "bun run verify"],
};

function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0) {
    throw new Error(result.stderr?.toString() || "git command failed");
  }
  return result.stdout.trim();
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

async function checkDrift(wsRoot: string, manifest: any, strict: boolean): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];

  // Duplicate ports in manifest
  const portMap: Record<number, string[]> = {};
  for (const entry of manifest.repositories) {
    const port = entry.port;
    if (port !== null && port !== undefined) {
      (portMap[port] ??= []).push(entry.name);
    }
  }
  for (const [port, names] of Object.entries(portMap)) {
    if (names.length > 1) {
      checks.push({
        name: "workspace:duplicate-port",
        ok: false,
        detail: `port ${port} used by ${names.join(", ")}`,
        severity: "error",
      });
    }
  }

  for (const entry of manifest.repositories) {
    const name = entry.name;
    const repoPath = join(wsRoot, name);

    if (!(await stat(repoPath).then(() => true).catch(() => false))) {
      if (strict) {
        checks.push({ name: `${name}:missing`, ok: false, detail: "not cloned", severity: "error", repo: name });
      }
      continue;
    }

    const expectedBranch = entry.defaultBranch;
    const expectedRemote = `https://github.com/${entry.github}.git`;

    const ALLOWED_BRANCH_PREFIXES = ["readme-", "feat/", "fix/", "chore/", "docs/", "refactor/", "repo-hygiene-"] as const;

    try {
      const branch = git(repoPath, "rev-parse", "--abbrev-ref", "HEAD");
      const isAllowed = ALLOWED_BRANCH_PREFIXES.some((p) => branch.startsWith(p));
      if (branch !== expectedBranch && !isAllowed) {
        checks.push({ name: `${name}:branch`, ok: false, detail: `${branch} != manifest ${expectedBranch}`, severity: "error", repo: name });
      } else {
        checks.push({ name: `${name}:branch`, ok: true, detail: `on ${branch}`, severity: "info", repo: name });
      }
    } catch {
      checks.push({ name: `${name}:branch`, ok: false, detail: "rev-parse failed", severity: "error", repo: name });
    }

    try {
      const remote = git(repoPath, "remote", "get-url", "origin");
      if (remote.replace(/\/+$/, "") !== expectedRemote.replace(/\/+$/, "")) {
        checks.push({ name: `${name}:remote`, ok: false, detail: `${remote} != ${expectedRemote}`, severity: "error", repo: name });
      } else {
        checks.push({ name: `${name}:remote`, ok: true, detail: "origin matches", severity: "info", repo: name });
      }
    } catch {
      checks.push({ name: `${name}:remote`, ok: false, detail: "no origin", severity: "error", repo: name });
    }

    // README sections
    const readmePath = join(repoPath, "README.md");
    try {
      const readmeText = await readFile(readmePath, "utf8");
      for (const section of README_SECTIONS) {
        if (!readmeText.includes(`## ${section}`)) {
          checks.push({ name: `${name}:readme-section:${section}`, ok: false, detail: `missing '## ${section}'`, severity: "warning", repo: name });
        } else {
          checks.push({ name: `${name}:readme-section:${section}`, ok: true, detail: "present", severity: "info", repo: name });
        }
      }

      // README commands
      if (name in MANIFEST_COMMANDS) {
        for (const cmd of MANIFEST_COMMANDS[name]) {
          const key = cmd.split(" ")[0];
          if (key && !readmeText.includes(key)) {
            checks.push({ name: `${name}:readme-command`, ok: false, detail: `README missing manifest command: ${cmd}`, severity: "warning", repo: name });
          }
        }
      }
    } catch {
      checks.push({ name: `${name}:readme`, ok: false, detail: "README.md absent", severity: "error", repo: name });
    }

    // Port check
    const port = entry.port;
    if (port !== null && port !== undefined && name in PORT_SOURCES) {
      let found = false;
      for (const target of PORT_SOURCES[name]) {
        const targetPath = join(repoPath, target);
        try {
          const statResult = await stat(targetPath);
          let haystacks: string[] = [];
          if (statResult.isFile()) {
            haystacks = [await readFile(targetPath, "utf8")];
          } else if (statResult.isDirectory()) {
            // Use simple glob
            const files = await readdir(targetPath, { recursive: true });
            for (const f of files) {
              const fp = join(targetPath, f);
              const st = await stat(fp);
              if (st.isFile() && [".go", ".rs", ".ts", ".py", ".md", ".toml", ".json"].includes(require("node:path").extname(fp))
                && !f.includes("node_modules") && !f.includes("target") && !f.includes("dist")) {
                try { haystacks.push(await readFile(fp, "utf8")); } catch {}
              }
            }
          }
          if (haystacks.some(h => new RegExp(`\\b${port}\\b`).test(h))) {
            found = true;
            break;
          }
        } catch {}
      }
      if (!found) {
        checks.push({ name: `${name}:port`, ok: false, detail: `manifest port ${port} not found in ${PORT_SOURCES[name].join(", ")}`, severity: "error", repo: name });
      } else {
        checks.push({ name: `${name}:port`, ok: true, detail: `port ${port} found`, severity: "info", repo: name });
      }
    }

    // Folder contract (Rule 6: no docs/ dirs except mw-docs)
    if (name !== "mw-docs") {
      try {
        const walkDir = async (dir: string) => {
          const entries = await readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (IGNORED_DIRS.has(entry.name)) continue;
            const fullPath = join(dir, entry.name);
            if (entry.isDirectory()) {
              if (FORBIDDEN_DOCS_DIRS.has(entry.name)) {
                const rel = relative(repoPath, fullPath);
                checks.push({
                  name: `${name}:folder-docs`,
                  ok: false,
                  detail: `repo-level ${rel}/ not allowed (Rule 6); move to mw-docs`,
                  severity: "error",
                  repo: name,
                });
              }
              await walkDir(fullPath);
            }
          }
        };
        await walkDir(repoPath);
      } catch {}
    }

    // Hygiene (Rule 9)
    for (const f of ["LICENSE", "CONTRIBUTING.md", "SECURITY.md", ".env.example", ".gitignore"]) {
      try {
        await stat(join(repoPath, f));
        checks.push({ name: `${name}:hygiene:${f}`, ok: true, detail: "present", severity: "info", repo: name });
      } catch {
        checks.push({ name: `${name}:hygiene:${f}`, ok: false, detail: `missing ${f}`, severity: "warning", repo: name });
      }
    }

    // Rule 2: no .plan/ inside repo
    try {
      await stat(join(repoPath, ".plan"));
      checks.push({ name: `${name}:forbidden-plan`, ok: false, detail: ".plan/ is forbidden inside repo (Rule 2); use /repo/.plan/", severity: "error", repo: name });
    } catch {
      checks.push({ name: `${name}:forbidden-plan`, ok: true, detail: "no nested .plan", severity: "info", repo: name });
    }

    // Rule 5: no agent configs
    for (const forbidden of FORBIDDEN_AGENT_CONFIGS) {
      try {
        await stat(join(repoPath, forbidden));
        checks.push({ name: `${name}:forbidden-agent-config:${forbidden}`, ok: false, detail: `${forbidden} is forbidden inside repo (Rule 5)`, severity: "error", repo: name });
      } catch {
        checks.push({ name: `${name}:forbidden-agent-config:${forbidden}`, ok: true, detail: "absent", severity: "info", repo: name });
      }
    }

    // Rule 7: no tracked binaries
    try {
      const tracked = git(repoPath, "ls-files").split("\n");
      for (const f of tracked) {
        if (FORBIDDEN_BINARY_EXTS.has(require("node:path").extname(f).toLowerCase())) {
          checks.push({ name: `${name}:tracked-binary:${f}`, ok: false, detail: `${f} is a tracked binary (Rule 7)`, severity: "error", repo: name });
        }
      }
    } catch {}

    // Rule 8: worktree count
    try {
      const wtLines = git(repoPath, "worktree", "list", "--porcelain").split("\n").filter((l: string) => l.startsWith("worktree "));
      if (wtLines.length > 1) {
        checks.push({ name: `${name}:stale-worktree`, ok: false, detail: `${wtLines.length} attached worktrees (Rule 8 requires <= 1)`, severity: "error", repo: name });
      } else {
        checks.push({ name: `${name}:worktree`, ok: true, detail: `${wtLines.length} worktree(s)`, severity: "info", repo: name });
      }
    } catch {}

    // Rule 12: CI workflows
    const wfDir = join(repoPath, ".github", "workflows");
    try {
      await stat(wfDir);
      const wfFiles = (await readdir(wfDir)).filter(f => f.endsWith(".yml") || f.endsWith(".yaml"));
      if (wfFiles.length > 3) {
        checks.push({ name: `${name}:ci-workflow-count`, ok: false, detail: `${wfFiles.length} workflows in .github/workflows (Rule 12 max 3)`, severity: "error", repo: name });
      } else {
        checks.push({ name: `${name}:ci-workflow-count`, ok: true, detail: `${wfFiles.length} workflow(s)`, severity: "info", repo: name });
      }

      const primaryWf = name === "mw-docs" ? "deploy.yml" : "ci.yml";
      const primaryPath = join(wfDir, primaryWf);
      try {
        const primaryText = await readFile(primaryPath, "utf8");
        if (!primaryText.includes("gitleaks")) {
          checks.push({ name: `${name}:ci-security`, ok: false, detail: `.github/workflows/${primaryWf} missing gitleaks (Rule 12)`, severity: "error", repo: name });
        } else {
          checks.push({ name: `${name}:ci-security`, ok: true, detail: "gitleaks present", severity: "info", repo: name });
        }
        if (primaryText.includes(".github/workflow-templates/commitlint.config.js")) {
          checks.push({ name: `${name}:ci-commitlint`, ok: false, detail: `references missing .github/workflow-templates/commitlint.config.js`, severity: "error", repo: name });
        }
      } catch {
        checks.push({ name: `${name}:ci-primary`, ok: false, detail: `missing .github/workflows/${primaryWf}`, severity: "error", repo: name });
      }
    } catch {
      checks.push({ name: `${name}:ci-workflows`, ok: false, detail: "missing .github/workflows", severity: "error", repo: name });
    }

    // Lockfile policy
    const hasCargo = await stat(join(repoPath, "Cargo.toml")).then(() => true).catch(() => false);
    const hasGoMod = await stat(join(repoPath, "go.mod")).then(() => true).catch(() => false);
    const hasPackage = await stat(join(repoPath, "package.json")).then(() => true).catch(() => false);
    const isGoOrRust = hasGoMod || hasCargo;

    if (hasCargo) {
      try { await stat(join(repoPath, "Cargo.lock")); checks.push({ name: `${name}:lockfile:cargo`, ok: true, detail: "Cargo.lock present", severity: "info", repo: name }); }
      catch { checks.push({ name: `${name}:lockfile:cargo`, ok: false, detail: "missing Cargo.lock", severity: "error", repo: name }); }
    }

    if (hasPackage && !isGoOrRust) {
      const hasBun = await stat(join(repoPath, "bun.lock")).then(() => true).catch(() => false);
      const hasNpm = await stat(join(repoPath, "package-lock.json")).then(() => true).catch(() => false);
      if (!hasBun && !hasNpm) {
        checks.push({ name: `${name}:lockfile:npm`, ok: false, detail: "missing bun.lock or package-lock.json", severity: "error", repo: name });
      } else {
        checks.push({ name: `${name}:lockfile:npm`, ok: true, detail: hasBun ? "bun.lock" : "package-lock.json", severity: "info", repo: name });
      }
    }

    // Forbidden tracked env files
    try {
      const tracked = git(repoPath, "ls-files", ".env", ".env.production", ".env.local").split("\n").filter(Boolean);
      for (const f of tracked) {
        checks.push({ name: `${name}:tracked-env:${f}`, ok: false, detail: `${f} is committed; must not be committed`, severity: "error", repo: name });
      }
    } catch {}
  }

  return checks;
}

// ---- Plan validation ----

async function checkPlans(repoRoot: string, planId?: string): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const bundles = planId ? [await loadPlanBundle(repoRoot, planId)].filter(Boolean) : await discoverPlans(repoRoot);

  for (const bundle of bundles) {
    if (!bundle) continue;

    // Schema validation
    const validation: PlanValidationResult = await validatePlanBundle(bundle);
    for (const err of validation.errors) {
      checks.push({
        name: `plan:${bundle.manifest.plan_id}:schema`,
        ok: false,
        detail: `${err.code}: ${err.message}${err.taskCode ? ` (task ${err.taskCode})` : ""}${err.path ? ` @ ${err.path}` : ""}`,
        severity: "error",
      });
    }
    for (const warn of validation.warnings) {
      checks.push({
        name: `plan:${bundle.manifest.plan_id}:schema:warn`,
        ok: true,
        detail: `${warn.code}: ${warn.message}${warn.taskCode ? ` (task ${warn.taskCode})` : ""}`,
        severity: "warning",
      });
    }
    checks.push({
      name: `plan:${bundle.manifest.plan_id}:schema`,
      ok: validation.errors.length === 0,
      detail: validation.errors.length === 0 ? "valid" : `${validation.errors.length} error(s)`,
      severity: validation.errors.length === 0 ? "info" : "error",
    });

    // Disjoint ownership
    const proof = proveDisjointOwnership(bundle.waves.flatMap(w => w.tasks));
    checks.push({
      name: `plan:${bundle.manifest.plan_id}:ownership`,
      ok: proof.conflicts.length === 0,
      detail: proof.conflicts.length === 0 ? "disjoint" : `${proof.conflicts.length} conflict(s)`,
      severity: proof.conflicts.length === 0 ? "info" : "error",
    });
    for (const c of proof.conflicts) {
      checks.push({
        name: `plan:${bundle.manifest.plan_id}:ownership:conflict`,
        ok: false,
        detail: `tasks ${c.taskA} & ${c.taskB} share ${c.patternA} / ${c.patternB}`,
        severity: "error",
      });
    }

    // Cycle detection
    const tasks = bundle.waves.flatMap(w => w.tasks);
    const dag = buildWorkGraphDag(tasks);
    checks.push({
      name: `plan:${bundle.manifest.plan_id}:cycles`,
      ok: dag.cycles.length === 0,
      detail: dag.cycles.length === 0 ? "acyclic" : `${dag.cycles.length} cycle(s): ${dag.cycles.map(c => c.join(" -> ")).join("; ")}`,
      severity: dag.cycles.length === 0 ? "info" : "error",
    });
  }

  return checks;
}

// ---- Lease freshness ----

async function checkLeases(repoRoot: string): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");

  try {
    const store = await openBrainStore({ dbPath });
    initializeBrainSchema(store);

    try {
      const staleLeases = store.all(
        "SELECT COUNT(*) AS c FROM leases WHERE released = 0 AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');"
      ) as Array<{ c: number }>;
      const count = staleLeases[0]?.c ?? 0;
      checks.push({
        name: "brain:stale-leases",
        ok: count === 0,
        detail: `${count} stale/expired lease(s)`,
        severity: count === 0 ? "info" : "error",
      });

      const activeLeases = store.all(
        "SELECT task_urn, agent_runtime, session_id, expires_at FROM leases WHERE released = 0;"
      ) as Array<{ task_urn: string; agent_runtime: string; session_id: string; expires_at: string }>;
      for (const lease of activeLeases) {
        const expires = new Date(lease.expires_at).getTime();
        const now = Date.now();
        const remaining = expires - now;
        checks.push({
          name: `lease:${lease.task_urn}`,
          ok: remaining > 0,
          detail: `agent=${lease.agent_runtime} session=${lease.session_id} ${remaining > 0 ? `expires in ${Math.round(remaining / 60000)}m` : "EXPIRED"}`,
          severity: remaining > 0 ? "info" : "error",
        });
      }
      if (activeLeases.length === 0) {
        checks.push({ name: "brain:leases", ok: true, detail: "no active leases", severity: "info" });
      }
    } finally {
      store.close();
    }
  } catch (e) {
    checks.push({ name: "brain:open", ok: false, detail: `${(e as Error).message} (${dbPath})`, severity: "error" });
  }

  return checks;
}

// ---- Protected surfaces ----

async function checkProtectedSurfaces(wsRoot: string): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];

  // D12 isolation in mw-xv
  const d12Paths = [
    "packages/orm/src/services.ts",
    "apps/api/src/commands",
    "apps/api/src/lifecycle",
  ];
  for (const p of d12Paths) {
    const fullPath = join(wsRoot, "mw-xv", p);
    try {
      await stat(fullPath);
      checks.push({
        name: `protected:d12:${p}`,
        ok: true,
        detail: "exists (protected — do not modify without owner approval)",
        severity: "info",
      });
    } catch {
      checks.push({
        name: `protected:d12:${p}`,
        ok: false,
        detail: "missing (expected for D12 isolation)",
        severity: "warning",
      });
    }
  }

  // CI templates security gates
  const templatesDir = join(wsRoot, ".github", "workflow-templates");
  const templateChecks: Record<string, string[]> = {
    "ci-go.yml": ["gitleaks", "govulncheck"],
    "ci-rust.yml": ["gitleaks", "cargo audit"],
    "ci-bun.yml": ["gitleaks", "bun audit"],
    "ci-python.yml": ["gitleaks", "pip-audit", "bandit"],
    "ci-expo.yml": ["gitleaks", "npm audit"],
    "ci-data.yml": ["gitleaks"],
  };
  for (const [filename, required] of Object.entries(templateChecks)) {
    const path = join(templatesDir, filename);
    try {
      const text = await readFile(path, "utf8");
      for (const needle of required) {
        if (!text.includes(needle)) {
          checks.push({
            name: `ci-template:${filename}:${needle}`,
            ok: false,
            detail: `${filename} missing security gate: ${needle}`,
            severity: "error",
          });
        } else {
          checks.push({
            name: `ci-template:${filename}:${needle}`,
            ok: true,
            detail: `${needle} present`,
            severity: "info",
          });
        }
      }
    } catch {
      checks.push({
        name: `ci-template:${filename}`,
        ok: false,
        detail: `missing CI template ${filename}`,
        severity: "error",
      });
    }
  }

  return checks;
}

// ---- Brain integrity ----

async function checkBrainIntegrity(repoRoot: string): Promise<VerifierCheck[]> {
  const checks: VerifierCheck[] = [];
  const dbPath = join(repoRoot, ".plan", ".brain", "taskos.sqlite");

  try {
    const store = await openBrainStore({ dbPath });
    initializeBrainSchema(store);
    try {
      const integrity = store.get("PRAGMA integrity_check;") as { integrity_check?: string } | undefined;
      checks.push({
        name: "brain:integrity",
        ok: integrity?.integrity_check === "ok",
        detail: integrity?.integrity_check ?? "unknown",
        severity: integrity?.integrity_check === "ok" ? "info" : "error",
      });

      const proofs = store.all("SELECT envelope_sha256, merkle_root FROM proof_ledger;") as Array<{ envelope_sha256: string; merkle_root: string }>;
      const badProofs = proofs.filter(p => typeof p.envelope_sha256 !== "string" || p.envelope_sha256.length !== 64);
      checks.push({
        name: "brain:proofs",
        ok: badProofs.length === 0,
        detail: `${proofs.length} proof(s), ${badProofs.length} invalid`,
        severity: badProofs.length === 0 ? "info" : "error",
      });
    } finally {
      store.close();
    }
  } catch (e) {
    checks.push({ name: "brain:open", ok: false, detail: `${(e as Error).message} (${dbPath})`, severity: "error" });
  }

  return checks;
}

// ---- Main export ----

export async function runCompositeVerifier(options: VerifierOptions): Promise<VerifierResult> {
  const { repoRoot, planId, strict = false, json = false } = options;

  // Load workspace manifest
  const manifestPath = join(repoRoot, "workspace.json");
  const manifest = readJson<any>(manifestPath);
  if (!manifest) {
    return {
      ok: false,
      checks: [{ name: "workspace:manifest", ok: false, detail: "workspace.json not found or invalid", severity: "error" }],
      summary: { passed: 0, failed: 1, warnings: 0 },
    };
  }

  const allChecks: VerifierCheck[] = [];

  // 1. Drift / workspace consistency
  allChecks.push(...await checkDrift(repoRoot, manifest, strict));

  // 2. Plan validation
  allChecks.push(...await checkPlans(repoRoot, planId));

  // 3. Lease freshness
  allChecks.push(...await checkLeases(repoRoot));

  // 4. Protected surfaces
  allChecks.push(...await checkProtectedSurfaces(repoRoot));

  // 5. Brain integrity
  allChecks.push(...await checkBrainIntegrity(repoRoot));

  // Summary
  const passed = allChecks.filter(c => c.ok).length;
  const failed = allChecks.filter(c => !c.ok && c.severity === "error").length;
  const warnings = allChecks.filter(c => !c.ok && c.severity === "warning").length;

  return {
    ok: failed === 0,
    checks: allChecks,
    summary: { passed, failed, warnings },
  };
}

export function formatVerifierOutput(result: VerifierResult, json: boolean): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }
  const lines: string[] = [];
  for (const check of result.checks) {
    const icon = check.ok ? "PASS" : (check.severity === "error" ? "FAIL" : "WARN");
    const repoPrefix = check.repo ? `[${check.repo}] ` : "";
    lines.push(`${icon} ${repoPrefix}${check.name} — ${check.detail}`);
  }
  lines.push("");
  lines.push(`Summary: ${result.summary.passed} passed, ${result.summary.failed} failed, ${result.summary.warnings} warnings`);
  return lines.join("\n");
}