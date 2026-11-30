import { resolve } from "node:path";
import { readdir } from "node:fs/promises";
import type { WaveFileRef } from "../types.js";
import { redactSensitiveText } from "../redaction.js";
import { readText } from "./fs-utils.js";

const TASK_HEADING_RE = /^##\s+(?:(?:-\s+)?\[[ xX]\]\s+)?([A-Z]\d{2,3})\b/;
const TASK_CHECKLIST_RE =
  /^[#\s]*-\s+\[([ xX])\]\s+(?:\*\*)?([A-Z]\d{2,3})(?:\*\*)?\s*—\s+(.+)$/;
const WAVE_PLAYBOOK_RE = /^wave-(\d+)-([a-z-]+)\.md$/i;
const SECTION_RE = /^##\s+(.+)$/;

export interface ParsedLegacyTask {
  code: string;
  status: string;
  title: string;
  ownerFiles: string[];
  dependsOn: string[];
  spec: string;
  acceptanceCriteria: string[];
  verifyCommands: { cmd: string }[];
}

export interface LegacyPlanData {
  planId: string;
  title: string;
  repo: { org: string; name: string; target_branch: string };
  tasks: Map<string, ParsedLegacyTask>;
  waveFiles: WaveFileRef[];
}

function extractCodeFromHeading(line: string): string | null {
  const match = TASK_HEADING_RE.exec(line);
  return match ? match[1] : null;
}

function parseOwnerFiles(trimmed: string): string[] {
  const afterBold = trimmed.split("**").pop() || trimmed;
  const colonIndex = afterBold.indexOf(":");
  const filesStr = colonIndex >= 0 ? afterBold.slice(colonIndex + 1).trim() : afterBold.trim();
  return filesStr
    .split(",")
    .map((f) => f.trim())
    .filter((f) => f && f !== "—" && f !== "-");
}

function parseDependsOn(trimmed: string): string[] {
  const depStr = trimmed.split(":", 2)[1]?.trim() || "";
  if (depStr === "None") return [];
  return depStr
    .split(",")
    .map((d) => d.trim())
    .filter((d) => d);
}

interface BlockStop {
  label: string;
  re: RegExp;
}

const SPEC_STOP: BlockStop = {
  label: "spec",
  re: /^\s*\*\*(?:DO NOT|Acceptance|Verify|Commit):|^##/,
};
const AC_STOP: BlockStop = {
  label: "acceptance",
  re: /^\s*\*\*(?:DO NOT|Expected|Verify|Commit):|^##/,
};
const VERIFY_STOP: BlockStop = {
  label: "verify",
  re: /^\s*\*\*(?:Expected|Commit):|^##/,
};

function readBlock(lines: string[], from: number, stop: BlockStop): { text: string; next: number } {
  let text = "";
  let j = from;
  while (j < lines.length && !stop.re.test(lines[j].trimStart())) {
    text += lines[j] + "\n";
    j++;
  }
  return { text, next: j };
}

function applyField(task: ParsedLegacyTask, field: string, block: { label: string; text: string }): void {
  if (block.label === "spec") {
    task.spec = redactSensitiveText(block.text.trim()).text;
    return;
  }
  if (block.label === "acceptance") {
    task.acceptanceCriteria = block.text
      .split("\n")
      .map((l) => l.replace(/^[-*]\s+/, "").trim())
      .filter((l) => l);
    return;
  }
  const commands = block.text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("```"));
  task.verifyCommands = commands.map((cmd) => ({ cmd }));
}

function tryParseField(
  lines: string[],
  i: number,
  task: ParsedLegacyTask
): { consumed: number } | null {
  const trimmed = lines[i].trimStart();
  const fieldParsers: Array<{ prefixes: string[]; stop: BlockStop; label: string }> = [
    { prefixes: ["**Spec:**", "Spec:", "Exact Spec:"], stop: SPEC_STOP, label: "spec" },
    { prefixes: ["**Acceptance Criteria:**", "Acceptance Criteria:"], stop: AC_STOP, label: "acceptance" },
    { prefixes: ["**Verify:**", "Verify:", "**Verify Command:**"], stop: VERIFY_STOP, label: "verify" },
  ];
  for (const { prefixes, stop, label } of fieldParsers) {
    if (!prefixes.some((p) => trimmed.startsWith(p))) continue;
    const { text, next } = readBlock(lines, i + 1, stop);
    applyField(task, label, { label, text });
    return { consumed: next - i };
  }
  return null;
}

function waveFileFromEntry(entry: { isFile(): boolean; name: string }): WaveFileRef | null {
  if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name.startsWith("ADR-")) return null;
  const waveMatch = WAVE_PLAYBOOK_RE.exec(entry.name);
  if (!waveMatch) return null;
  return {
    id: `W${parseInt(waveMatch[1], 10)}`,
    title: waveMatch[2].replace(/-/g, " "),
    wave_file: `.plan/${entry.name}`,
    depends_on: [],
  };
}

async function discoverWaveFiles(repoRoot: string): Promise<WaveFileRef[]> {
  const waveFiles: WaveFileRef[] = [];
  const waveDir = resolve(repoRoot, ".plan");
  try {
    const waveEntries = await readdir(waveDir, { withFileTypes: true });
    for (const entry of waveEntries) {
      const waveFile = waveFileFromEntry(entry);
      if (waveFile) waveFiles.push(waveFile);
    }
  } catch {
    // wave dir doesn't exist
  }
  return waveFiles;
}

function newTask(checkbox: string, code: string, title: string): ParsedLegacyTask {
  return {
    code,
    status: checkbox === "x" || checkbox === "X" ? "done" : "backlog",
    title,
    ownerFiles: [],
    dependsOn: [],
    spec: "",
    acceptanceCriteria: [],
    verifyCommands: [],
  };
}

interface PlanParseState {
  tasks: Map<string, ParsedLegacyTask>;
  currentTask: ParsedLegacyTask | null;
  inTaskSpec: boolean;
  planTitle: string;
  planId: string;
}

function processTaskField(state: PlanParseState, lines: string[], i: number, trimmed: string): number {
  const task = state.currentTask;
  if (!task) return 0;
  if (trimmed.startsWith("**Owner File(s):**") || trimmed.startsWith("Owner File(s):")) {
    task.ownerFiles = parseOwnerFiles(trimmed);
    return 0;
  }
  if (trimmed.startsWith("**Depends On:**") || trimmed.startsWith("Depends On:")) {
    task.dependsOn = parseDependsOn(trimmed);
    return 0;
  }
  const field = tryParseField(lines, i, task);
  return field ? field.consumed : 0;
}

function processPlanHeader(state: PlanParseState, trimmed: string): boolean {
  if (!state.planTitle && /^#\s+/.test(trimmed)) {
    state.planTitle = trimmed.replace(/^#\s+/, "").trim();
    return true;
  }
  const planIdMatch = /^-\s+\*\*Plan ID:\*\*\s*`([^`]+)`/.exec(trimmed);
  if (planIdMatch && !state.planId) {
    state.planId = planIdMatch[1].trim();
    return true;
  }
  const sectionMatch = SECTION_RE.exec(trimmed);
  if (!sectionMatch) return false;
  const section = sectionMatch[1].trim();
  state.inTaskSpec = section.startsWith("- [ ]") || /^\d+\./.test(section);
  return true;
}

function processPlanLine(state: PlanParseState, lines: string[], i: number): number {
  const trimmed = lines[i].trimStart();
  if (processPlanHeader(state, trimmed)) return 0;
  const checklistMatch = TASK_CHECKLIST_RE.exec(trimmed);
  if (checklistMatch) {
    if (state.currentTask) state.tasks.set(state.currentTask.code, state.currentTask);
    state.currentTask = newTask(
      checklistMatch[1],
      checklistMatch[2],
      checklistMatch[3].trim()
    );
    state.inTaskSpec = true;
    return 0;
  }

  if (state.inTaskSpec && state.currentTask) {
    const consumed = processTaskField(state, lines, i, trimmed);
    if (consumed > 0) return consumed;
  }

  if (/^###/.test(trimmed)) {
    state.inTaskSpec = false;
  }
  return 0;
}
export async function parseLegacyPlan(content: string, planFilePath: string): Promise<LegacyPlanData> {
  const lines = content.split(/\r?\n/);
  const state: PlanParseState = {
    tasks: new Map<string, ParsedLegacyTask>(),
    currentTask: null,
    inTaskSpec: false,
    planTitle: "",
    planId: "",
  };

  for (let i = 0; i < lines.length; i++) {
    i += processPlanLine(state, lines, i);
  }

  if (state.currentTask) state.tasks.set(state.currentTask.code, state.currentTask);

  const waveFiles = await discoverWaveFiles(resolve(planFilePath, "..", ".."));

  return {
    planId: state.planId || state.planTitle || "legacy-plan",
    title: state.planTitle,
    repo: { org: "", name: "", target_branch: "main" },
    tasks: state.tasks,
    waveFiles,
  };
}

export { extractCodeFromHeading };
