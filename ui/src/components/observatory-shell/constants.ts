import type { MessageKey } from "../../i18n/en.js";

export type TabId =
  | "flow"
  | "command"
  | "swarm"
  | "operations"
  | "reconciliation"
  | "memory";

export type LegacyTabId =
  | TabId
  | "riot"
  | "timeline"
  | "radar"
  | "intel"
  | "connect"
  | "workgraph"
  | "proof-chain"
  | "workspace-atlas"
  | "governance"
  | "focus"
  | "settings";

export type ThemeMode = "light" | "dark" | "high-contrast";
export type SkinDensity = "comfortable" | "compact";

export const ALL_VALUE = "__all__";

export interface WorkspaceNavDef {
  readonly id: TabId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  /** i18n message keys (typed at the call site). */
  readonly labelKey: MessageKey;
  readonly descriptionKey: MessageKey;
}

export const WORKSPACE_TABS: readonly WorkspaceNavDef[] = [
  {
    id: "flow",
    label: "Flow Studio",
    shortLabel: "Flow Studio",
    description: "Interactive Live Flow canvas, Riot Stage & WorkGraph Map",
    labelKey: "nav.flow",
    descriptionKey: "nav.flow.desc",
  },
  {
    id: "command",
    label: "Workboard",
    shortLabel: "Workboard",
    description: "Virtualized Workboard, Kanban lanes & TaskDrawer",
    labelKey: "nav.command",
    descriptionKey: "nav.command.desc",
  },
  {
    id: "swarm",
    label: "Fleet & Swarm",
    shortLabel: "Fleet & Swarm",
    description: "AgentTelemetryBoard, Swarm tree, Mesh & Escalations",
    labelKey: "nav.swarm",
    descriptionKey: "nav.swarm.desc",
  },
  {
    id: "operations",
    label: "Leases & Watchdog",
    shortLabel: "Leases & Watchdog",
    description: "Active/stale/dead leases, PolicyWatchdogPanel, Governance & Reap/Handoff",
    labelKey: "nav.operations",
    descriptionKey: "nav.operations.desc",
  },
  {
    id: "reconciliation",
    label: "Proofs & Sync",
    shortLabel: "Proofs & Sync",
    description: "ProofChain, Timeline, ORM Sync & Reconciliation",
    labelKey: "nav.reconciliation",
    descriptionKey: "nav.reconciliation.desc",
  },
  {
    id: "memory",
    label: "Workspaces & Brain",
    shortLabel: "Workspaces & Brain",
    description: "WorkspaceAtlas, MemoryExplorer & Settings",
    labelKey: "nav.memory",
    descriptionKey: "nav.memory.desc",
  },
];

interface TabGroup {
  readonly id: string;
  readonly label: string;
  readonly labelKey: MessageKey;
  readonly tabs: readonly TabId[];
}

export const TAB_GROUPS: readonly TabGroup[] = [
  { id: "build", label: "Observe & Plan", labelKey: "nav.group.observe", tabs: ["flow", "command"] },
  { id: "fleet", label: "Fleet & Leases", labelKey: "nav.group.fleet", tabs: ["swarm", "operations"] },
  { id: "verify", label: "Verify & Brain", labelKey: "nav.group.verify", tabs: ["reconciliation", "memory"] },
];

export const TAB_LABELS: Record<TabId, string> = {
  flow: "Flow Studio",
  command: "Workboard",
  swarm: "Fleet & Swarm",
  operations: "Leases & Watchdog",
  reconciliation: "Proofs & Sync",
  memory: "Workspaces & Brain",
};

export const TAB_ALIASES: Readonly<Record<string, TabId>> = {
  flow: "flow",
  riot: "flow",
  workgraph: "flow",
  focus: "flow",
  command: "command",
  workboard: "command",
  swarm: "swarm",
  radar: "swarm",
  intel: "swarm",
  fleet: "swarm",
  escalations: "swarm",
  operations: "operations",
  governance: "operations",
  leases: "operations",
  watchdog: "operations",
  reconciliation: "reconciliation",
  "proof-chain": "reconciliation",
  proofs: "reconciliation",
  timeline: "reconciliation",
  connect: "reconciliation",
  orm: "reconciliation",
  memory: "memory",
  "workspace-atlas": "memory",
  workspaces: "memory",
  brain: "memory",
  docs: "memory",
  buguru: "memory",
  catatan: "memory",
  tunnel: "memory",
  settings: "memory",
};

export function resolveTabAlias(rawTab: string | null | undefined): TabId {
  if (!rawTab) return "flow";
  const key = rawTab.trim().toLowerCase();
  return TAB_ALIASES[key] ?? "flow";
}

export function resolveTabSubmode(rawTab: string | null | undefined): string | undefined {
  if (!rawTab) return undefined;
  const key = rawTab.trim().toLowerCase();
  if (key === "riot") return "riot";
  if (key === "workgraph") return "workgraph";
  if (key === "radar") return "radar";
  if (key === "intel") return "intel";
  if (key === "governance") return "governance";
  if (key === "proof-chain" || key === "proofs") return "proofs";
  if (key === "timeline") return "timeline";
  if (key === "connect") return "connect";
  if (key === "workspace-atlas" || key === "workspaces") return "atlas";
  if (key === "settings") return "settings";
  return undefined;
}

export interface Toast {
  readonly id: string;
  readonly message: string;
  readonly variant: "default" | "info" | "success" | "warning" | "destructive";
  readonly duration?: number;
}

export interface ObservedErrors {
  readonly snapshot?: Error;
  readonly registry?: Error;
  readonly ai?: Error;
}

export type ErrorKey = "snapshot" | "registry" | "ai";
export type SseState = "connecting" | "live" | "reconnecting" | "offline";

interface ThemeStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

interface ThemeDocument {
  readonly documentElement: {
    readonly dataset: { theme: string; density: string };
    readonly classList: { toggle: (token: string, force?: boolean) => void };
  };
}

function themeStorage(): ThemeStorage | undefined {
  return (globalThis as typeof globalThis & { localStorage?: ThemeStorage }).localStorage;
}

function themeDocument(): ThemeDocument | undefined {
  return (globalThis as typeof globalThis & { document?: ThemeDocument }).document;
}

export function readInitialMode(): ThemeMode {
  const saved = themeStorage()?.getItem("mw-obs-theme") ?? null;
  if (saved === "light" || saved === "dark" || saved === "high-contrast") return saved;
  return "dark";
}

export function readInitialDensity(): SkinDensity {
  const saved = themeStorage()?.getItem("mw-obs-density") ?? null;
  if (saved === "compact") return "compact";
  return "comfortable";
}

export function applyThemeDom(mode: ThemeMode, density: SkinDensity) {
  const doc = themeDocument();
  if (!doc) return;
  doc.documentElement.dataset.theme = mode;
  doc.documentElement.dataset.density = density;
  doc.documentElement.classList.toggle("dark", mode === "dark");
  doc.documentElement.classList.toggle("high-contrast", mode === "high-contrast");
  try {
    themeStorage()?.setItem("mw-obs-theme", mode);
    themeStorage()?.setItem("mw-obs-density", density);
  } catch {
    // Ignore storage restriction errors.
  }
}
