import { describe, expect, it } from "vitest";
import { uiSource } from "./obs-source.js";

const ui = uiSource();

const ORIGINAL_TABS = [
  "command",
  "timeline",
  "swarm",
  "radar",
  "intel",
  "connect",
  "reconciliation",
  "workgraph",
  "operations",
  "proof-chain",
  "workspace-atlas",
  "memory",
  "governance",
  "focus",
];

describe("navigation grouping", () => {
  it("defines four labelled groups", () => {
    expect(ui).toContain("TAB_GROUPS");
    for (const label of ['label: "Observe"', 'label: "Act"', 'label: "Verify"', 'label: "Explore"']) {
      expect(ui).toContain(label);
    }
  });

  it("keeps every original tab reachable", () => {
    for (const tab of ORIGINAL_TABS) {
      expect(ui).toContain(`"${tab}"`);
    }
  });

  it("renders the flow board inside its own panel", () => {
    expect(ui).toContain('import { FlowBoard } from "./FlowBoard"');
    expect(ui).toContain('<TabsContent value="flow">');
    expect(ui).toContain("<FlowBoard");
  });

  it("opens the observatory on the flow board", () => {
    // The state hook moved from App.tsx into useAppState.ts and its generic has
    // changed more than once, so match the initial value rather than the type.
    expect(ui).toMatch(/useState<[^>]*>\(\s*"flow"\s*\)/);
    expect(ui).not.toMatch(/useState<[^>]*>\(\s*"command"\s*\)/);
  });

  it("keeps both tab unions aligned", () => {
    // One union lives beside the shell, the other in the app entry/helpers pair.
    const declarations = ui.match(/type TabId =[\s\S]*?;/g) ?? [];
    expect(declarations.length).toBeGreaterThanOrEqual(2);
    for (const declaration of declarations) {
      expect(declaration).toContain('"flow"');
    }
  });
});
