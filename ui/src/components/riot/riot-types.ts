/**
 * Types for the MoonWitness Riot Observatory (Persona 5 Flow Stage).
 */

export type RiotBackdrop = "classroom" | "sketchbook" | "playground" | "exhibition";
export type RiotLayoutMode = "war" | "stage" | "beams" | "orbit" | "lanes";
export type RiotNodeKind = "agent" | "squad" | "wave" | "boss";
export type PortraitKey = "bu-guru" | "kid-red" | "kid-cyan" | "kid-yellow";
export type FeedAccent = "yellow" | "lime" | "magenta" | "cyan";

export interface RiotNode {
  readonly id: string;
  readonly kind: RiotNodeKind;
  readonly label: string;
  readonly subtitle: string;
  readonly badge: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
  readonly glowColor: string;
  readonly active: boolean;
  readonly portraitKey?: PortraitKey;
  readonly progressPct?: number;
  readonly doneCount?: number;
  readonly totalCount?: number;
  readonly taskCode?: string;
  readonly filterKey?: string;
  readonly metaLines: readonly string[];
}

export interface RiotBeam {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly color: string;
  readonly tag: string;
  readonly seed: number;
  readonly intensity: number;
}

export interface RiotCallout {
  readonly id: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly fill: string;
  readonly bornAt: number;
  readonly durationMs: number;
  readonly tiltRad: number;
  readonly scale: number;
}

export interface RiotSceneGraph {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly RiotNode[];
  readonly beams: readonly RiotBeam[];
  readonly bossHpRemainingPct: number;
  readonly bossDone: number;
  readonly bossTotal: number;
  readonly squadLive: number;
  readonly squadTotal: number;
}

export interface MangaFeedItem {
  readonly id: string;
  readonly agent: string;
  readonly category: "agent" | "swarm" | "timeline" | "clash";
  readonly accent: FeedAccent;
  readonly headline: string;
  readonly detail: string;
  readonly at: string;
  readonly taskCode?: string;
}

export interface RiotClashEntry {
  readonly id: string;
  readonly at: string;
  readonly combo: number;
  readonly headline: string;
  readonly detail: string;
  readonly taskCode?: string;
}
