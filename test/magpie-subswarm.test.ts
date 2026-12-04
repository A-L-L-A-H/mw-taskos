import { describe, expect, it } from "vitest";
import { buildSubswarmWaves, runMagpieSubswarm } from "../src/swarm/magpie-subswarm.js";
import type { RunMagpieAgentResult } from "../src/swarm/magpie-runner.js";

describe("Magpie Wave-Scheduled Subswarm Engine", () => {
  it("schedules waves topologically, injects upstream context, and bounds concurrency", async () => {
    const order: string[] = [];
    const seenTasks = new Map<string, string>();
    const seenAllowPush = new Map<string, boolean>();
    let active = 0;
    let peakActive = 0;

    const result = await runMagpieSubswarm({
      cwd: "/repo",
      max_concurrency: 2,
      allow_push: false,
      agents: [
        { name: "scout", role: "scout", task: "map repo" },
        { name: "b1", role: "builder", task: "build 1", depends_on: ["scout"], allow_push: true },
        { name: "b2", role: "builder", task: "build 2", depends_on: ["scout"] },
        { name: "b3", role: "builder", task: "build 3", depends_on: ["scout"] },
        { name: "rev", role: "reviewer", task: "audit", depends_on: ["b1", "b2", "b3"] },
      ],
      agentExecutor: async (opts): Promise<RunMagpieAgentResult> => {
        active++;
        peakActive = Math.max(peakActive, active);
        order.push(opts.name ?? "");
        seenTasks.set(opts.name ?? "", opts.task);
        seenAllowPush.set(opts.name ?? "", Boolean(opts.allow_push));
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return {
          name: opts.name ?? "",
          role: opts.role ?? "general",
          text: `[DONE] ${opts.name}`,
          turns: 1,
          subagents_spawned: 0,
          modified_files: [],
          scope_violations: [],
          tokens_in: 10,
          tokens_out: 5,
          model: "group/never-stuck",
          effort: "medium",
        };
      },
    });

    expect(result.waves).toBe(3);
    expect(result.agent_count).toBe(5);
    expect(order[0]).toBe("scout");
    expect(order[4]).toBe("rev");
    expect(peakActive).toBeLessThanOrEqual(2);
    expect(seenTasks.get("b1")).toContain("Upstream output from scout");
    expect(seenTasks.get("rev")).toContain("Upstream output from b3");
    expect(seenAllowPush.get("b1")).toBe(false);
  });

  it("fails closed on unknown dependencies or cycles before executing workers", () => {
    expect(() =>
      buildSubswarmWaves([
        { name: "a", task: "t1", depends_on: ["missing"] },
      ]),
    ).toThrow(/unknown agent/);

    expect(() =>
      buildSubswarmWaves([
        { name: "a", task: "t1", depends_on: ["b"] },
        { name: "b", task: "t2", depends_on: ["a"] },
      ]),
    ).toThrow(/cycle/i);
  });
});
