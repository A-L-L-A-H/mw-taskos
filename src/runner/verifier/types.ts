/**
 * Verifier Types — shared interfaces for composite verification.
 */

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

// Constants used across verifier modules
export const IGNORED_DIRS = new Set([
  "node_modules",
  "vendor",
  ".git",
  "target",
  "dist",
  ".next",
  ".turbo",
]);

export const FORBIDDEN_DOCS_DIRS = new Set(["docs", "doc", "documentation"]);

export const FORBIDDEN_AGENT_CONFIGS = [
  "AGENTS.md",
  "CLAUDE.md",
  ".agents",
  ".claude",
  ".qoder",
  ".swarm",
  ".system_generated",
  ".cursorrules",
  ".windsurfrules",
];

export const FORBIDDEN_BINARY_EXTS = new Set([".exe", ".dll", ".so", ".dylib"]);

export const README_SECTIONS = [
  "What it does",
  "Quick start",
  "Verify",
  "Notes",
];

export const PORT_SOURCES: Record<string, string[]> = {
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
  "mw-studio": ["README.md", "src"],
};

export const MANIFEST_COMMANDS: Record<string, string[]> = {
  "mw-corpus": [
    "bun install",
    "bun run build",
    "bun run start",
    "bun run start:dist",
  ],
  "mw-cp": [
    "CGO_ENABLED=0 go build",
    "./control-plane",
    "CGO_ENABLED=0 go vet",
    "CGO_ENABLED=0 go test",
    "npm run docker:build",
    "npm run dev",
    "npm run fmt",
  ],
  "mw-design": [
    "bun install",
    "bun run build",
    "bun run catalog:build",
    "bun run typecheck",
    "bun run test",
  ],
  "mw-dock": [
    "bun install",
    "bun --filter @moonwitness/types build",
    "bun --filter @moonwitness/api build",
    "bun run start",
    "bun run build",
    "bun --filter @moonwitness/api test",
  ],
  "mw-dx": ["bun install", "bun run typecheck", "bun test"],
  "mw-echo": [
    ".\\start-mw-echo.ps1",
    ".\\start-mw-echo.ps1 -Rebuild",
    "go build ./...",
    "go test ./...",
  ],
  "mw-isp": [
    "cp config.example.toml config.toml",
    "cargo run",
    "cargo check",
    "cargo test",
    "cargo build --release",
  ],
  "mw-lab": [
    "CGO_ENABLED=0 go run ./cmd/mw-lab",
    "CGO_ENABLED=0 go build ./...",
    "CGO_ENABLED=0 go test ./...",
  ],
  "mw-lore": ["bun install", "bun run start", "bun test", "bun run typecheck"],
  "mw-mission": ["cargo run --release", "cargo test", "cargo build"],
  "mw-mylove": ["bun install", "bun run start", "bun test", "bun run typecheck"],
  "mw-nexus": ["cargo run", "cargo test", "cargo build"],
  "mw-pocket": [
    "bun install",
    "bun run android",
    "bun run typecheck",
    "bun test",
    "bun run start",
    "bun run assets:generate",
  ],
  "mw-rid": ["npm install", "npm run build", "npm run start", "npm test"],
  "mw-rocksoul-cli": [
    "CGO_ENABLED=0 go build -o bin/rocksoul ./cmd/rocksoul",
    "./bin/rocksoul",
    "go vet ./...",
    "go test -count=1 ./...",
    "bun test plugins/opencode-rocksoul/tests/plugin.test.ts",
  ],
  "mw-rocksoul-core": [
    "bun install",
    "bun run start",
    "bun run check:zero-orm",
    "bun run typecheck",
    "bun test",
    "bun run build",
  ],
  "mw-rocksoul-gateway": [
    "go run ./cmd/mw-rocksoul-gateway",
    "go vet ./...",
    "go test -count=1 ./...",
    "CGO_ENABLED=0 go build ./...",
  ],
  "mw-rocksoul-mcp": [
    "bun install",
    "bun run start",
    "bun run start:stdio",
    "bun run check:zero-orm",
    "bun run typecheck",
    "bun test",
  ],
  "mw-rocksoul-sandbox": [
    "bun install",
    "bun run start",
    "bun run typecheck",
    "bun test",
  ],
  "mw-stack": [
    "curl -fsSL https://raw.githubusercontent.com/A-L-L-A-H/mw-stack/main/install.sh | bash",
    "docker compose config -q",
    "bash -n install.sh",
    "bash -n mwctl",
  ],
  "mw-studio": [
    "PYTHONPATH=src python -m mw_studio.server",
    "PYTHONPATH=src python -m mw_studio.worker",
    "PYTHONPATH=src python -m unittest discover -s tests -v",
  ],
  "mw-templates": [
    "node scripts/verify-catalog.mjs",
    "node --test scripts/validate-compose-security.test.mjs",
    "node scripts/validate-compose-security.mjs",
  ],
  "mw-ww": [
    "go run ./cmd/mw-ww-cli -audit",
    "go test ./...",
    "go build -tags \"production\" -ldflags \"-H windowsgui\" -o mw-ww.exe ./cmd/mw-ww",
  ],
  "mw-xv": [
    "bun install",
    "bun run build",
    "bun run dev",
    "bun test",
    "bun run typecheck",
    "bun run verify",
  ],
};

const ALLOWED_BRANCH_PREFIXES = [
  "readme-",
  "feat/",
  "fix/",
  "chore/",
  "docs/",
  "refactor/",
  "repo-hygiene-",
] as const;

export function isBranchAllowed(branch: string, expectedBranch: string): boolean {
  if (branch === expectedBranch) return true;
  return ALLOWED_BRANCH_PREFIXES.some((p) => branch.startsWith(p));
}