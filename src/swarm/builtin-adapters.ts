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
    id: "antigravity",
    name: "Antigravity IDE",
    category: "ide",
    processNeedles: ["antigravity", "antigravity-ide"],
    detectRelPaths: [".gemini/antigravity", ".antigravity", ".antigravity-ide"],
    skillRelPath: ".gemini/config/skills/plan-taskos",
    mcpConfigRelPath: ".gemini/config/mcp_config.json",
    universalStandard: true,
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    category: "cli",
    processNeedles: ["gemini", "gemini-cli"],
    detectRelPaths: [".gemini/settings.json"],
    skillRelPath: ".gemini/config/skills/plan-taskos",
    mcpConfigRelPath: ".gemini/config/mcp_config.json",
  },
  {
    id: "claude",
    name: "Claude Code",
    category: "cli",
    processNeedles: ["claude", "claude-code"],
    detectRelPaths: [".claude", ".claude.json"],
    skillRelPath: ".claude/skills/plan-taskos",
    mcpConfigRelPath: ".claude.json",
  },
  {
    id: "codex",
    name: "Codex CLI",
    category: "cli",
    processNeedles: ["codex"],
    detectRelPaths: [".codex"],
    skillRelPath: ".codex/skills/plan-taskos",
    mcpConfigRelPath: ".codex/config.toml",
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
    processNeedles: ["cursor", "cursor-agent"],
    detectRelPaths: [".cursor", ".cursorrules"],
    steeringRelPath: ".cursor/rules/plan-taskos.mdc",
    mcpConfigRelPath: ".cursor/mcp.json",
  },
  {
    id: "qoder",
    name: "Qoder",
    category: "ide",
    processNeedles: ["qoder"],
    detectRelPaths: [".qoder", ".qodersec", "qoder-mcp"],
    skillRelPath: ".qoder/skills/plan-taskos",
  },
  {
    id: "workbuddy",
    name: "WorkBuddy AI",
    category: "ide",
    processNeedles: ["workbuddy"],
    detectRelPaths: [".workbuddy", ".workbuddy-ai", "WorkBuddy AI"],
    skillRelPath: ".workbuddy/skills/plan-taskos",
  },
  {
    id: "magpie",
    name: "Magpie AI",
    category: "orchestrator",
    processNeedles: ["magpie"],
    detectRelPaths: [".magpie-freepi", ".magpie-gptfree"],
  },
  {
    id: "t3code",
    name: "T3 Code",
    category: "ide",
    processNeedles: ["t3code", "t3-code"],
    detectRelPaths: [".t3"],
  },
  {
    id: "trae",
    name: "Trae",
    category: "ide",
    processNeedles: ["trae"],
    detectRelPaths: [".trae"],
  },
  {
    id: "kimi",
    name: "Kimi Code",
    category: "ide",
    processNeedles: ["kimi-code", "kimi"],
    detectRelPaths: [".kimi"],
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
    name: "CodeBuddy",
    category: "ide",
    processNeedles: ["codebuddy"],
    detectRelPaths: [".codebuddy"],
  },
  {
    id: "vscode",
    name: "VS Code",
    category: "ide",
    processNeedles: ["code.exe"],
    detectRelPaths: [".vscode"],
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
  {
    id: "vllm",
    name: "vLLM Server",
    category: "orchestrator",
    processNeedles: ["vllm"],
    detectRelPaths: [".cache/vllm"],
  },
  {
    id: "subject-agent",
    name: "The Subject Built-in Agent",
    category: "cli",
    processNeedles: ["thesubject", "subject"],
    detectRelPaths: [".thesubject"],
  },
];

export function buildSubjectAgentArgs(options: {
  readonly cwd: string;
  readonly prompt: string;
  readonly modelTier?: "fast" | "standard" | "deep" | "human";
}): string[] {
  const args = ["agent", "run", "--cwd", options.cwd, "--prompt", options.prompt, "--json"];
  if (options.modelTier && options.modelTier !== "human") {
    args.push("--tier", options.modelTier);
  }
  return args;
}

export function extraAppDataHints(id: string): string[] {
  if (id === "kiro") {
    return [
      ...appDataMatches("Kiro"),
      ...appDataMatches("kiro-cli"),
      ...appDataMatches("kirocrew-desktop"),
    ];
  }
  if (id === "xkcode") return appDataMatches("xKCode");
  if (id === "antigravity") return [...appDataMatches("antigravity"), ...appDataMatches("Antigravity IDE")];
  if (id === "claude") return [...appDataMatches("Claude"), ...appDataMatches("claude-cli-nodejs")];
  if (id === "codex") return [...appDataMatches("Codex"), ...appDataMatches("Codex Web GPT")];
  if (id === "opencode") return appDataMatches("ai.opencode.desktop");
  if (id === "qoder") return [...appDataMatches("Qoder"), ...appDataMatches("com.qoder.app.stable")];
  if (id === "workbuddy") return appDataMatches("workbuddy-ai");
  if (id === "codebuddy") return [...appDataMatches("CodeBuddy"), ...appDataMatches("CodeBuddyExtension")];
  if (id === "magpie") return [...appDataMatches("magpie"), ...appDataMatches("magpie.exe"), ...appDataMatches("magpie-chatgptweb2api")];
  if (id === "t3code") return [...appDataMatches("t3code-v2"), ...appDataMatches("t3code-updater")];
  if (id === "trae") return appDataMatches("Trae");
  if (id === "kimi") return appDataMatches("kimi-code-app");
  if (id === "vscode") return appDataMatches("Code");
  if (id === "zed") return appDataMatches("Zed");
  return [];
}