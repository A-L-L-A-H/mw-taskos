import { describe, expect, it } from "vitest";
import { uiSource } from "./obs-source.js";

const ui = uiSource();

describe("signal layer wiring", () => {
  it("mounts the ticker inside the shell", () => {
    expect(ui).toContain('from "./LiveTicker"');
    expect(ui).toContain("<LiveTicker events=");
  });

  it("computes a diff against the previous snapshot", () => {
    expect(ui).toContain("diffSnapshot");
    expect(ui).toContain("previousSnapshotRef");
  });

  it("shows a skeleton before the first snapshot arrives", () => {
    expect(ui).toContain("SkeletonRows");
    expect(ui).toContain("snapshot === null");
  });

  it("passes the changed task codes into the command view", () => {
    // Either JSX prop or a spread object literal is acceptable wiring.
    expect(ui).toMatch(/changedTaskCodes[=:]\s*\{?diff\?\.changedTaskCodes/);
    expect(ui).toContain("ChangePulse");
  });

  it("gives the changed rows a data-changed attribute through ChangePulse", () => {
    expect(ui).toContain("data-changed");
  });
});
