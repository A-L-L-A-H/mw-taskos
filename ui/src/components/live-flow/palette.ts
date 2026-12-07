import type {
  AgentLiveness,
  LiveFlowSkin,
  LivenessVisualSpec,
} from "./types.js";

export interface LiveFlowPalette {
  readonly skin: LiveFlowSkin;
  readonly background: string;
  readonly gridLine: string;
  readonly bandFill: string;
  readonly bandBorder: string;
  readonly bandHeaderText: string;
  readonly ink: string;
  readonly shadow: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textInverse: string;
  readonly nodeFill: string;
  readonly nodeBorder: string;
  readonly nodeSelected: string;
  readonly nodeChanged: string;
  readonly statusDone: string;
  readonly statusActive: string;
  readonly statusReady: string;
  readonly statusBlocked: string;
  readonly statusSkipped: string;
  readonly statusBacklog: string;
  readonly edgeDefault: string;
  readonly edgeCritical: string;
  readonly edgeBlockerGlow: string;
  readonly edgeHierarchy: string;
  readonly escalationArc: string;
  readonly tetherWorking: string;
  readonly tetherIdle: string;
  readonly tetherStalled: string;
  readonly tetherDead: string;
  readonly clusterFill: string;
  readonly clusterRingTrack: string;
  readonly clusterRingFill: string;
  readonly minimapBg: string;
  readonly minimapViewport: string;
  readonly hardShadowOffset: number;
  readonly strokeWeightBase: number;
}

export const STUDIO_PALETTE: LiveFlowPalette = {
  skin: "studio",
  background: "#0d1713",
  gridLine: "rgba(189, 208, 195, 0.08)",
  bandFill: "rgba(20, 36, 30, 0.72)",
  bandBorder: "#2d4c40",
  bandHeaderText: "#bdd0c3",
  ink: "#07100c",
  shadow: "rgba(5, 12, 9, 0.6)",
  textPrimary: "#f6f3e7",
  textSecondary: "#bdd0c3",
  textInverse: "#0c1410",
  nodeFill: "#182b23",
  nodeBorder: "#3b6152",
  nodeSelected: "#67e8f9",
  nodeChanged: "#ffe066",
  statusDone: "#4ade80",
  statusActive: "#38bdf8",
  statusReady: "#facc15",
  statusBlocked: "#f43f5e",
  statusSkipped: "#94a3b8",
  statusBacklog: "#64748b",
  edgeDefault: "rgba(148, 163, 184, 0.42)",
  edgeCritical: "#ffe066",
  edgeBlockerGlow: "#fb7185",
  edgeHierarchy: "rgba(103, 232, 249, 0.55)",
  escalationArc: "#ff5d9e",
  tetherWorking: "#38bdf8",
  tetherIdle: "#4ade80",
  tetherStalled: "#fb923c",
  tetherDead: "#ef4444",
  clusterFill: "#1f372d",
  clusterRingTrack: "#2c4b3f",
  clusterRingFill: "#4ade80",
  minimapBg: "rgba(10, 20, 16, 0.88)",
  minimapViewport: "#67e8f9",
  hardShadowOffset: 2,
  strokeWeightBase: 1.5,
};

export const RIOT_COMIC_PALETTE: LiveFlowPalette = {
  skin: "riot-comic",
  background: "#12101a",
  gridLine: "rgba(255, 224, 102, 0.09)",
  bandFill: "rgba(26, 20, 42, 0.88)",
  bandBorder: "#ffe066",
  bandHeaderText: "#ffe066",
  ink: "#050408",
  shadow: "#ff2a85",
  textPrimary: "#ffffff",
  textSecondary: "#e2d9f3",
  textInverse: "#07080d",
  nodeFill: "#1e1930",
  nodeBorder: "#ffffff",
  nodeSelected: "#ffe066",
  nodeChanged: "#00f0ff",
  statusDone: "#7cff4d",
  statusActive: "#00e5ff",
  statusReady: "#ffe600",
  statusBlocked: "#ff2a85",
  statusSkipped: "#a1a1aa",
  statusBacklog: "#94a3b8",
  edgeDefault: "rgba(255, 255, 255, 0.52)",
  edgeCritical: "#ffe600",
  edgeBlockerGlow: "#ff2a85",
  edgeHierarchy: "#00e5ff",
  escalationArc: "#ff2a85",
  tetherWorking: "#00e5ff",
  tetherIdle: "#7cff4d",
  tetherStalled: "#ff9900",
  tetherDead: "#ff1744",
  clusterFill: "#261d40",
  clusterRingTrack: "#3f3263",
  clusterRingFill: "#7cff4d",
  minimapBg: "rgba(12, 9, 20, 0.94)",
  minimapViewport: "#ffe600",
  hardShadowOffset: 4,
  strokeWeightBase: 2.5,
};

export function getLiveFlowPalette(skin: LiveFlowSkin): LiveFlowPalette {
  return skin === "riot-comic" ? RIOT_COMIC_PALETTE : STUDIO_PALETTE;
}

/**
 * Color-blind friendly visual channel mapping (Color + Shape + Ring + Glyph).
 * Every agent state uses both distinct color and distinct geometric shape so
 * status is unmistakable without relying on hue alone.
 */
export function getLivenessVisualSpec(
  liveness: AgentLiveness,
  skin: LiveFlowSkin = "studio"
): LivenessVisualSpec {
  const palette = getLiveFlowPalette(skin);

  switch (liveness) {
    case "working":
      return {
        liveness,
        group: "working",
        color: palette.tetherWorking,
        accentColor: palette.nodeSelected,
        shape: "rotating-arc",
        ring: "clockwise-arc",
        label: "Working",
        badgeGlyph: "↻",
        hasPulses: true,
        hasEcgFlatline: false,
        assertiveAlert: false,
      };
    case "stalled":
      return {
        liveness,
        group: "stalled",
        color: palette.tetherStalled,
        accentColor: "#fdba74",
        shape: "warning-triangle",
        ring: "dashed-orange",
        label: "Stalled",
        badgeGlyph: "▲",
        hasPulses: false,
        hasEcgFlatline: false,
        assertiveAlert: false,
      };
    case "dead":
    case "crashed":
    case "zombie":
      return {
        liveness,
        group: "dead",
        color: palette.tetherDead,
        accentColor: "#fecaca",
        shape: "dead-x-ecg",
        ring: "double-red",
        label: liveness === "zombie" ? "Zombie" : liveness === "crashed" ? "Crashed" : "Dead",
        badgeGlyph: "✕",
        hasPulses: false,
        hasEcgFlatline: true,
        assertiveAlert: true,
      };
    case "alive":
    case "idle":
    default:
      return {
        liveness,
        group: "healthy",
        color: palette.tetherIdle,
        accentColor: "#bbf7d0",
        shape: "solid-circle",
        ring: "breathing",
        label: liveness === "idle" ? "Idle" : "Alive",
        badgeGlyph: "●",
        hasPulses: false,
        hasEcgFlatline: false,
        assertiveAlert: false,
      };
  }
}

export function getTaskStatusColor(status: string, ready: boolean, palette: LiveFlowPalette): string {
  const s = status.trim().toLowerCase();
  if (s === "done" || s === "sealed" || s === "completed") return palette.statusDone;
  if (s === "in_progress" || s === "active" || s === "claimed" || s === "review" || s === "verifying") {
    return palette.statusActive;
  }
  if (s === "blocked" || s === "failed" || s === "errored") return palette.statusBlocked;
  if (s === "skipped" || s === "cancelled") return palette.statusSkipped;
  if (ready) return palette.statusReady;
  return palette.statusBacklog;
}

export function getTaskStatusShape(status: string, ready: boolean): "check" | "gear" | "bolt" | "octagon" | "dash" | "dot" {
  const s = status.trim().toLowerCase();
  if (s === "done" || s === "sealed" || s === "completed") return "check";
  if (s === "in_progress" || s === "active" || s === "claimed" || s === "review" || s === "verifying") return "gear";
  if (s === "blocked" || s === "failed" || s === "errored") return "octagon";
  if (s === "skipped" || s === "cancelled") return "dash";
  if (ready) return "bolt";
  return "dot";
}
