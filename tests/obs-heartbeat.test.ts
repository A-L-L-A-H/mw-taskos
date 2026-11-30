import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshnessOf } from "../ui/src/components/swarm-view/helpers.js";

const root = join(import.meta.dirname, "..");
const now = Date.parse("2026-11-30T12:00:00.000Z");

function ago(seconds: number): string {
  return new Date(now - seconds * 1000).toISOString();
}

describe("swarm heartbeat freshness", () => {
  it("treats a member seen 30 seconds ago as fresh", () => {
    expect(freshnessOf(ago(30), now)).toBe("fresh");
  });

  it("treats a member seen 120 seconds ago as warm", () => {
    expect(freshnessOf(ago(120), now)).toBe("warm");
  });

  it("treats a member seen 900 seconds ago as stale", () => {
    expect(freshnessOf(ago(900), now)).toBe("stale");
  });

  it("treats an unparseable timestamp as stale instead of throwing", () => {
    expect(freshnessOf("not-a-date", now)).toBe("stale");
  });

  it("declares obs-breathe keyframes in swarm.css bound to the fresh dot", () => {
    const css = readFileSync(join(root, "ui/src/styles/swarm.css"), "utf8");
    expect(css).toContain("@keyframes obs-breathe");
    expect(css).toContain('.obs-card[data-freshness="fresh"] .obs-agent-dot');
    expect(css).toContain("animation: obs-breathe 2s");
  });

  it("stamps data-freshness on the worker card", () => {
    const source = readFileSync(join(root, "ui/src/components/swarm-view/helpers.tsx"), "utf8");
    expect(source).toContain("data-freshness={freshnessOf(member.last_active_at)}");
    expect(source).toContain('className="obs-agent-dot"');
  });
});
