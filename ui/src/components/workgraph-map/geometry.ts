import type { DagNodeSnapshot, ObservatoryTaskRow } from "../../types";

export const NODE_RADIUS = 16;
export const NODE_SPACING_X = 200;
export const NODE_SPACING_Y = 100;
export const PADDING = 50;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Edge {
  readonly from: string;
  readonly to: string;
  readonly fromPos: Point;
  readonly toPos: Point;
}

export function getStatusColor(state: DagNodeSnapshot["state"]): string {
  switch (state) {
    case "done": return "var(--mw-success)";
    case "active": return "var(--mw-cyan)";
    case "ready": return "var(--mw-primary)";
    case "blocked": return "var(--mw-destructive)";
    case "skipped": return "var(--mw-warning)";
    default: return "var(--mw-border)";
  }
}

export function getStateLabel(state: DagNodeSnapshot["state"]): string {
  return state.toUpperCase();
}

export function buildLayout(
  dagNodes: readonly DagNodeSnapshot[],
  width: number,
): Map<string, Point> {
  const nodesByDepth = new Map<number, DagNodeSnapshot[]>();
  for (const node of dagNodes) {
    const level = nodesByDepth.get(node.depth);
    if (level) level.push(node);
    else nodesByDepth.set(node.depth, [node]);
  }
  const positions = new Map<string, Point>();
  const depths = Array.from(nodesByDepth.keys()).sort((a, b) => a - b);
  for (const depth of depths) {
    const levelNodes = nodesByDepth.get(depth)!;
    const levelWidth = (levelNodes.length - 1) * NODE_SPACING_X;
    const startX = (width - levelWidth) / 2;
    const y = PADDING + depth * NODE_SPACING_Y;
    levelNodes.forEach((node, index) => {
      positions.set(node.code, { x: startX + index * NODE_SPACING_X, y });
    });
  }
  return positions;
}

export function buildEdges(
  dagNodes: readonly DagNodeSnapshot[],
  layout: Map<string, Point>,
): Edge[] {
  const edges: Edge[] = [];
  for (const node of dagNodes) {
    const fromPos = layout.get(node.code);
    if (!fromPos) continue;
    for (const depCode of node.dependsOn) {
      const toPos = layout.get(depCode);
      if (!toPos) continue;
      edges.push({ from: node.code, to: depCode, fromPos, toPos });
    }
  }
  return edges;
}

export function collectCycleNodes(cycles: readonly (readonly string[])[]): Set<string> {
  const nodes = new Set<string>();
  for (const cycle of cycles) {
    for (const code of cycle) nodes.add(code);
  }
  return nodes;
}

export function nodeAriaLabel(
  node: DagNodeSnapshot,
  task: ObservatoryTaskRow | undefined,
  isCritical: boolean,
  isInCycle: boolean,
): string {
  const criticalText = isCritical ? "On critical path. " : "";
  const cycleText = isInCycle ? "Part of cycle. " : "";
  const ownerText = task ? `${task.ownerFiles.length} owner files.` : "";
  return `${node.code}: ${node.title}. ${getStateLabel(node.state)}. ${criticalText}${cycleText}${ownerText}`;
}

export function shortCode(code: string): string {
  return code.length > 6 ? code.slice(0, 5) + "…" : code;
}
