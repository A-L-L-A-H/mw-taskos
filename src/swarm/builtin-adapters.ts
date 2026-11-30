/**
 * Built-in Agent Adapters - Pre-defined agent adapter specifications
 */

import type { AgentAdapterSpec } from "./ecosystem-types.js";
import { join } from "node:path";

function appDataMatches(sub: string): string[] {
  const out: string[] = [];
  if (process.env.APPDATA) out.push(join(process.env.APPDATA, sub));
  if (process.env.LOCALAPPDATA) out.push(join(process.env.LOCALAPPDATA, sub));
  return out;
}

export const BUILTIN_AGENT_ADAPTERS: readonly AgentAdapterSpec[] = [
  {
    id: "agents-std",
    name: "Open Agent Skills (~/.agents)",
    category: "orchestrator",
    processNeedles: [],
    detectRelPaths: [".agents"],
    skillRelPath: ".agents/skills/plan-taskos",
    universalStandard: true,
  },
  {
    id: "gemini",
    name: "Gemini / Antigravity",
    category: "ide",
    processNeedles: ["antigravity", "gemini"],
    detectRelPaths: [".gemini"],
    skillRelPath: ".gemini/config/skills/plan-taskos",
    universalStandard: true,
  },
  {
    id: "claude",
    name: "Claude Code",
    category: "cli",
    processNeedles: ["claude"],
    detectRelPaths: [".claude", ".claude.json"],
    skillRelPath: ".claude/skills/plan-taskos",
  },
  {
    id: "codex",
    name: "Codex CLI",
    category: "cli",
    processNeedles: ["codex"],
    detectRelPaths: [".codex"],
    skillRelPath: ".codex/skills/plan-taskos",
  },
  {
    id: "kiro",
    name: "Kiro / xKiro / KiroCrew",
    category: "ide",
    processNeedles: ["xkiro", "kiro", "kiro-cli", "kirocrew"],
    detectRelPaths: [".kiro", ".xkiro", ".kirocrew.breadcrumb"],
    skillRelPath: ".kiro/skills/plan-taskos",
    steeringRelPath: ".kiro/steering/plan-taskos.md",
    mcpConfigRelPath: ".kiro/settings/mcp.json",
  },
  {
    id: "xkcode",
    name: "xKCode",
    category: "ide",
    processNeedles: ["xkcode", "zcode"],
    detectRelPaths: [".xkcode"],
    skillRelPath: ".xkcode/cli/skills/plan-taskos",
    steeringRelPath: ".xkcode/cli/plan-taskos.md",
  },
  {
    id: "opencode",
    name: "OpenCode",
    category: "cli",
    processNeedles: ["opencode"],
    detectRelPaths: [".config/opencode"],
    skillRelPath: ".agents/skills/plan-taskos",
  },
  {
    id: "cursor",
    name: "Cursor",
    category: "ide",
    processNeedles: ["cursor"],
    detectRelPaths: [".cursor", ".cursorrules"],
    steeringRelPath: ".cursor/rules/plan-taskos.mdc",
  },
  {
    id: "qoder",
    name: "Qoder",
    category: "ide",
    processNeedles: ["qoder"],
    detectRelPaths: [".qoder"],
    skillRelPath: ".qoder/skills/plan-taskos",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    category: "ide",
    processNeedles: ["windsurf"],
    detectRelPaths: [".codeium/windsurf"],
    steeringRelPath: ".codeium/windsurf/memories/plan-taskos.md",
  },
  {
    id: "cline",
    name: "Cline / Roo",
    category: "ide",
    processNeedles: ["cline", "roo"],
    detectRelPaths: [".cline", ".roo"],
  },
  {
    id: "codebuddy",
    name: "CodeBuddy / WorkBuddy",
    category: "ide",
    processNeedles: ["codebuddy", "workbuddy"],
    detectRelPaths: [".codebuddy", ".workbuddy"],
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    category: "cli",
    processNeedles: ["copilot"],
    detectRelPaths: [".copilot"],
  },
  {
    id: "aider",
    name: "Aider",
    category: "cli",
    processNeedles: ["aider"],
    detectRelPaths: [".aider.conf.yml"],
  },
  {
    id: "rocksoul",
    name: "RockSoul Agent",
    category: "orchestrator",
    processNeedles: ["rocksoul"],
    detectRelPaths: [".rocksoul"],
  },
  {
    id: "hermes",
    name: "Hermes Agent",
    category: "cli",
    processNeedles: ["hermes"],
    detectRelPaths: [".hermes"],
  },
  {
    id: "zed",
    name: "Zed",
    category: "ide",
    processNeedles: ["zed"],
    detectRelPaths: [],
  },
  {
    id: "ollama",
    name: "Ollama Runtime",
    category: "orchestrator",
    processNeedles: ["ollama"],
    detectRelPaths: [".ollama"],
  },
];

export function extraAppDataHints(id: string): string[] {
  if (id === "kiro") {
    return [
      ...appDataMatches("Kiro"),
      ...appDataMatches("kiro-cli"),
      ...appDataMatches("kirocrew-desktop"),
    ];
  }
  if (id === "xkcode") return appDataMatches("xKCode");
  if (id === "gemini") return appDataMatches("antigravity");
  if (id === "opencode") return appDataMatches("ai.opencode.desktop");
  if (id === "qoder") return appDataMatches("Qoder");
  if (id === "zed") return appDataMatches("Zed");
  return [];
}