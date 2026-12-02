export type TabId =
  | "flow"
  | "riot"
  | "command"
  | "timeline"
  | "swarm"
  | "radar"
  | "intel"
  | "connect"
  | "reconciliation"
  | "workgraph"
  | "operations"
  | "proof-chain"
  | "workspace-atlas"
  | "memory"
  | "governance"
  | "focus";

export type ThemeMode = "light" | "dark" | "high-contrast";
export type SkinDensity = "comfortable" | "compact";

export const ALL_VALUE = "__all__";

interface TabGroup {
  readonly id: string;
  readonly label: string;
  readonly tabs: readonly TabId[];
}

export const TAB_GROUPS: readonly TabGroup[] = [
  { id: "observe", label: "Observe", tabs: ["flow", "riot", "timeline", "radar", "workspace-atlas"] },
  { id: "act", label: "Act", tabs: ["command", "swarm", "operations"] },
  { id: "verify", label: "Verify", tabs: ["workgraph", "proof-chain", "reconciliation", "governance"] },
  { id: "explore", label: "Explore", tabs: ["intel", "connect", "memory", "focus"] },
];

export const TAB_LABELS: Record<TabId, string> = {
  flow: "Meja Kerja (Flow)",
  riot: "Activity View",
  command: "Papan Piket",
  timeline: "Jejak Gambar",
  swarm: "Kelas Swarm",
  radar: "Absen 24 Crayon",
  intel: "Buku Pintar",
  connect: "Sambung Agen",
  reconciliation: "Cek Ulang",
  workgraph: "Peta Garis",
  operations: "Pinjam Crayon",
  "proof-chain": "Rantai Stempel",
  "workspace-atlas": "Peta Sekolah",
  memory: "Laci Ingatan",
  governance: "Tata Tertib",
  focus: "Mode Fokus",
};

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

export function readInitialMode(): ThemeMode {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-theme") : null;
  if (saved === "light" || saved === "dark" || saved === "high-contrast") return saved;
  return "dark";
}

export function readInitialDensity(): SkinDensity {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-density") : null;
  if (saved === "compact") return "compact";
  return "comfortable";
}

export function applyThemeDom(mode: ThemeMode, density: SkinDensity) {
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.density = density;
  document.documentElement.classList.toggle("dark", mode === "dark");
  document.documentElement.classList.toggle("high-contrast", mode === "high-contrast");
  try {
    localStorage.setItem("mw-obs-theme", mode);
    localStorage.setItem("mw-obs-density", density);
  } catch {
    // Ignore storage restriction errors.
  }
}
