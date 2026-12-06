import type {
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
  ObservatoryTaskRow,
} from "../../types.js";

export type LiveFlowSkin = "studio" | "riot-comic";

export type LiveFlowAction = "kill" | "restart" | "escalate" | "handoff" | "reap";

export interface LiveFlowActionTarget {
  readonly taskCode?: string;
  readonly memberName?: string;
  readonly taskUrn?: string;
}

export type AgentLiveness = "alive" | "idle" | "working" | "stalled" | "dead" | "crashed" | "zombie";

export type LivenessShapeKind =
  | "solid-circle"
  | "rotating-arc"
  | "warning-triangle"
  | "dead-x-ecg";

export type LivenessRingKind =
  | "breathing"
  | "clockwise-arc"
  | "dashed-orange"
  | "double-red";

export interface LivenessVisualSpec {
  readonly liveness: AgentLiveness;
  readonly group: "healthy" | "working" | "stalled" | "dead";
  readonly color: string;
  readonly accentColor: string;
  readonly shape: LivenessShapeKind;
  readonly ring: LivenessRingKind;
  readonly label: string;
  readonly badgeGlyph: string;
  readonly hasPulses: boolean;
  readonly hasEcgFlatline: boolean;
  readonly assertiveAlert: boolean;
}

export interface WorldRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

export interface CameraState {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly zoom: number;
}

export interface FlowAgentNode {
  readonly id: string;
  readonly name: string;
  readonly role: "coordinator" | "worker" | "verifier" | "monitor" | "magpie-wave";
  readonly parentId: string | null;
  readonly depth: number;
  readonly runtime: string;
  readonly model: string;
  readonly modelTier: string;
  readonly liveness: AgentLiveness;
  readonly taskCode?: string;
  readonly taskUrn?: string;
  readonly pid?: number | null;
  readonly crashReason?: string;
  readonly lastActiveAt?: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface FlowWaveClusterNode {
  readonly kind: "wave-cluster";
  readonly id: string;
  readonly waveId: string;
  readonly title: string;
  readonly total: number;
  readonly done: number;
  readonly active: number;
  readonly blocked: number;
  readonly ready: number;
  readonly progress: number;
  readonly collapsed: boolean;
  readonly taskCodes: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FlowTaskNode {
  readonly kind: "task";
  readonly id: string;
  readonly code: string;
  readonly urn: string;
  readonly waveId: string;
  readonly title: string;
  readonly status: string;
  readonly tier: string;
  readonly risk: string;
  readonly attempts: number;
  readonly ready: boolean;
  readonly onCriticalPath: boolean;
  readonly hasIncompleteBlocker: boolean;
  readonly isEscalated: boolean;
  readonly dependsOn: readonly string[];
  readonly ownerFiles: readonly string[];
  readonly leasedByAgentId?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FlowDependencyEdge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly fromCode: string;
  readonly toCode: string;
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly isBlockerGlow: boolean;
  readonly onCriticalPath: boolean;
}

export interface FlowLeaseTether {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly targetId: string;
  readonly taskCode: string;
  readonly taskUrn: string;
  readonly liveness: AgentLiveness;
  readonly fromX: number;
  readonly fromY: number;
  readonly ctrl1X: number;
  readonly ctrl1Y: number;
  readonly ctrl2X: number;
  readonly ctrl2Y: number;
  readonly toX: number;
  readonly toY: number;
}

export interface FlowHierarchyEdge {
  readonly id: string;
  readonly parentId: string;
  readonly childId: string;
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
}

export interface FlowEscalationArc {
  readonly id: string;
  readonly taskCode: string;
  readonly tier: string;
  readonly attempts: number;
  readonly fromX: number;
  readonly fromY: number;
  readonly ctrlX: number;
  readonly ctrlY: number;
  readonly toX: number;
  readonly toY: number;
}

export interface FlowWaveBand {
  readonly waveId: string;
  readonly title: string;
  readonly total: number;
  readonly done: number;
  readonly collapsed: boolean;
  readonly rect: WorldRect;
}

export interface LiveFlowScene {
  readonly structureKey: string;
  readonly planId: string;
  readonly worldBounds: WorldRect;
  readonly waveBands: readonly FlowWaveBand[];
  readonly agents: readonly FlowAgentNode[];
  readonly hierarchyEdges: readonly FlowHierarchyEdge[];
  readonly clusters: readonly FlowWaveClusterNode[];
  readonly taskNodes: readonly FlowTaskNode[];
  readonly dependencyEdges: readonly FlowDependencyEdge[];
  readonly leaseTethers: readonly FlowLeaseTether[];
  readonly escalationArcs: readonly FlowEscalationArc[];
  readonly deadAgents: readonly FlowAgentNode[];
  readonly stalledAgents: readonly FlowAgentNode[];
  readonly taskLookup: ReadonlyMap<string, ObservatoryTaskRow>;
  readonly nodeByCode: ReadonlyMap<string, FlowTaskNode>;
  readonly clusterByWave: ReadonlyMap<string, FlowWaveClusterNode>;
}

export interface LiveFlowLayoutOptions {
  readonly expandedWaves?: ReadonlySet<string>;
  readonly clusterThreshold?: number;
  readonly nowMs?: number;
}

export interface LiveFlowCanvasProps {
  readonly scene: LiveFlowScene;
  readonly skin: LiveFlowSkin;
  readonly selectedTaskCode?: string | null;
  readonly selectedAgentName?: string | null;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly reducedMotion: boolean;
  readonly camera: CameraState;
  readonly onCameraChange: (next: CameraState) => void;
  readonly onSelectTask: (taskCode: string) => void;
  readonly onSelectAgent: (agentName: string | null) => void;
  readonly onToggleWave: (waveId: string) => void;
}

export interface LiveFlowStudioProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly selectedTaskCode?: string | null;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (taskCode: string) => void;
  readonly onAction?: (action: LiveFlowAction, target: LiveFlowActionTarget) => void;
  readonly onSwitchToWorkboard?: () => void;
}
