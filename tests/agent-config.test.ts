import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("AGENTS.md documentation/config consistency", () => {
  const agents = readFileSync(resolve(process.cwd(), "AGENTS.md"), "utf8");
  const readme = readFileSync(resolve(process.cwd(), "README.md"), "utf8");

  it("documents repository structure, mandatory commands, and ownership rules", () => {
    expect(agents).toContain("## Repository structure");
    for (const dir of [
      "src/",
      "ui/",
      "schemas/",
      "scripts/",
      "tests/",
      "test/",
      "docs/",
      ".plan/",
    ]) {
      expect(agents).toContain(dir);
    }

    expect(agents).toContain("## Mandatory commands");
    for (const command of [
      "bun install",
      "bun run typecheck",
      "bun run test",
      "bun run build",
      "bun run lint",
      "bun run format:check",
      "bun run verify:smoke",
    ]) {
      expect(agents).toContain(command);
    }

    expect(agents).toContain("## File ownership rules");
    expect(agents).toContain("governance.owner_files");
    expect(agents).toContain(".plan/.brain/");
    expect(agents).toContain("git commit --only");
    expect(agents).toContain("$LASTEXITCODE");
  });

  it("is linked from README.md", () => {
    expect(readme).toMatch(/\[AGENTS\.md\]\(\.\/AGENTS\.md\)/);
  });
});
