import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_ADAPTERS, buildSubjectAgentArgs } from "../src/swarm/builtin-adapters.js";

describe("Subject Agent Runtime Adapter", () => {
  it("registers subject-agent in BUILTIN_AGENT_ADAPTERS and builds injection-safe argv", () => {
    const adapter = BUILTIN_AGENT_ADAPTERS.find((item) => item.id === "subject-agent");
    expect(adapter).toBeDefined();
    expect(adapter?.category).toBe("cli");

    const argv = buildSubjectAgentArgs({
      cwd: "Z:/repos/demo dir",
      prompt: "Run checks && echo $(whoami)",
      modelTier: "standard",
    });
    expect(argv).toEqual([
      "agent",
      "run",
      "--cwd",
      "Z:/repos/demo dir",
      "--prompt",
      "Run checks && echo $(whoami)",
      "--json",
      "--tier",
      "standard",
    ]);
  });
});
