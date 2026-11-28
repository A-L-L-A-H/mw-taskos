import { useMemo } from "react";
import type { ObservatoryTaskRow, DagNodeSnapshot } from "../types";

interface Props {
  readonly planId: string;
  readonly tasks: readonly ObservatoryTaskRow[];
  readonly dagNodes: readonly DagNodeSnapshot[];
  readonly cycles: readonly (readonly string[])[];
  readonly criticalPathIds: readonly string[];
  readonly selectedNode?: ObservatoryTaskRow | null;
  readonly onSelectNode: (task: ObservatoryTaskRow | null) => void;
  readonly width?: number;
  readonly height?: number;
}

const NODE_RADIUS = 16;
const NODE_SPACING_X = 200;
const NODE_SPACING_Y = 100;
const PADDING = 50;

function getStatusColor(state: DagNodeSnapshot["state"]): string {
  switch (state) {
    case "done": return "var(--mw-success)";
    case "active": return "var(--mw-cyan)";
    case "ready": return "var(--mw-primary)";
    case "blocked": return "var(--mw-destructive)";
    case "skipped": return "var(--mw-warning)";
    default: return "var(--mw-border)";
  }
}

function getStateLabel(state: DagNodeSnapshot["state"]): string {
  return state.toUpperCase();
}

function getContrastColor(hex: string): string {
  // Simple contrast detection - return white for dark colors, black for light
  return "var(--mw-ink)";
}

export function WorkGraphMap({
  planId,
  tasks,
  dagNodes,
  cycles,
  criticalPathIds,
  selectedNode,
  onSelectNode,
  width = 1200,
  height = 800,
}: Props) {
  // Build task lookup by code
  const taskByCode = useMemo(() => {
    const map = new Map<string, ObservatoryTaskRow>();
    for (const t of tasks) {
      map.set(t.code, t);
    }
    return map;
  }, [tasks]);

  // Build dag node lookup by code
  const dagByCode = useMemo(() => {
    const map = new Map<string, DagNodeSnapshot>();
    for (const n of dagNodes) {
      map.set(n.code, n);
    }
    return map;
  }, [dagNodes]);

  // Compute layout: group by depth, assign x positions
  const layout = useMemo(() => {
    const nodesByDepth = new Map<number, DagNodeSnapshot[]>();
    for (const n of dagNodes) {
      if (!nodesByDepth.has(n.depth)) {
        nodesByDepth.set(n.depth, []);
      }
      nodesByDepth.get(n.depth)!.push(n);
    }

    const positions = new Map<string, { x: number; y: number }>();
    const sortedDepths = Array.from(nodesByDepth.keys()).sort((a, b) => a - b);

    for (const depth of sortedDepths) {
      const levelNodes = nodesByDepth.get(depth)!;
      const levelWidth = (levelNodes.length - 1) * NODE_SPACING_X;
      const startX = (width - levelWidth) / 2;
      const y = PADDING + depth * NODE_SPACING_Y;

      levelNodes.forEach((node, index) => {
        const x = startX + index * NODE_SPACING_X;
        positions.set(node.code, { x, y });
      });
    }

    return positions;
  }, [dagNodes, width]);

  // Build edges for SVG
  const edges = useMemo(() => {
    const result: Array<{ from: string; to: string; fromPos: { x: number; y: number }; toPos: { x: number; y: number } }> = [];

    for (const node of dagNodes) {
      const fromPos = layout.get(node.code);
      if (!fromPos) continue;

      for (const depCode of node.dependsOn) {
        const toPos = layout.get(depCode);
        if (!toPos) continue;

        result.push({
          from: node.code,
          to: depCode,
          fromPos,
          toPos,
        });
      }
    }
    return result;
  }, [dagNodes, layout]);

  // Cycle detection for highlighting
  const cycleNodes = useMemo(() => {
    const set = new Set<string>();
    for (const cycle of cycles) {
      for (const code of cycle) {
        set.add(code);
      }
    }
    return set;
  }, [cycles]);

  const criticalPathSet = new Set(criticalPathIds);

  const handleNodeClick = (code: string) => {
    const task = taskByCode.get(code);
    if (task) {
      onSelectNode(task);
    } else {
      onSelectNode(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, code: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleNodeClick(code);
    }
  };

  return (
    <div className="obs-workgraph-map" style={{ position: "relative", width, height }}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ overflow: "visible" }}
        role="img"
        aria-label={`WorkGraph dependency map for ${planId}. ${dagNodes.length} nodes, ${edges.length} edges, ${cycles.length} cycles.`}
      >
        {/* Depth level labels */}
        <defs>
          <marker
            id="arrowhead"
            markerWidth={10}
            markerHeight={7}
            refX={9}
            refY={3.5}
            orient="auto"
            markerUnits="strokeWidth"
          >
            <path d="M0,0 L0,7 L9,3.5 Z" fill="var(--mw-border)" />
          </marker>
          <marker
            id="arrowhead-critical"
            markerWidth={10}
            markerHeight={7}
            refX={9}
            refY={3.5}
            orient="auto"
            markerUnits="strokeWidth"
          >
            <path d="M0,0 L0,7 L9,3.5 Z" fill="var(--mw-warning)" />
          </marker>
        </defs>

        {/* Grid lines for depth levels */}
        {Array.from(new Set(dagNodes.map((n) => n.depth)))
          .sort((a, b) => a - b)
          .map((depth) => (
            <line
              key={`depth-${depth}`}
              x1={PADDING / 2}
              y1={PADDING + depth * NODE_SPACING_Y}
              x2={width - PADDING / 2}
              y2={PADDING + depth * NODE_SPACING_Y}
              stroke="var(--mw-border-subtle)"
              strokeWidth="1"
              strokeDasharray="4,4"
              style={{ opacity: 0.3 }}
            />
          ))}

        {/* Edges */}
        {edges.map((edge, idx) => {
          const isCritical = criticalPathSet.has(edge.from) && criticalPathSet.has(edge.to);
          const midX = (edge.fromPos.x + edge.toPos.x) / 2;
          const midY = (edge.fromPos.y + edge.toPos.y) / 2;

          return (
            <g key={`edge-${idx}`}>
              <path
                d={`M${edge.fromPos.x},${edge.fromPos.y} Q${midX},${edge.fromPos.y} ${edge.toPos.x},${edge.toPos.y}`}
                stroke={isCritical ? "var(--mw-warning)" : "var(--mw-border)"}
                strokeWidth={isCritical ? 3 : 2}
                fill="none"
                markerEnd={`url(#${isCritical ? "arrowhead-critical" : "arrowhead"})`}
                style={{ opacity: isCritical ? 1 : 0.6 }}
              />
              {isCritical && (
                <text
                  x={midX}
                  y={midY - 8}
                  textAnchor="middle"
                  fontSize="0.6rem"
                  fill="var(--mw-warning)"
                  fontFamily="var(--mw-font-mono)"
                  fontWeight="bold"
                >
                  CP
                </text>
              )}
            </g>
          );
        })}

        {/* Nodes */}
        {dagNodes.map((dagNode) => {
          const pos = layout.get(dagNode.code);
          if (!pos) return null;

          const task = taskByCode.get(dagNode.code);
          const isSelected = selectedNode?.code === dagNode.code;
          const isInCycle = cycleNodes.has(dagNode.code);
          const isCritical = criticalPathSet.has(dagNode.code);
          const statusColor = getStatusColor(dagNode.state);

          return (
            <g
              key={dagNode.code}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => handleNodeClick(dagNode.code)}
              onKeyDown={(e) => handleKeyDown(e, dagNode.code)}
              tabIndex={0}
              role="button"
              aria-pressed={isSelected}
              aria-label={`${dagNode.code}: ${dagNode.title}. ${getStateLabel(dagNode.state)}. ${isCritical ? "On critical path. " : ""}${isInCycle ? "Part of cycle. " : ""}${task ? `${task.ownerFiles.length} owner files.` : ""}`}
              style={{ cursor: "pointer" }}
            >
              {/* Node circle */}
              <circle
                r={NODE_RADIUS + (isSelected ? 3 : isCritical ? 2 : 0)}
                fill={isSelected ? "var(--mw-primary)" : "var(--mw-surface)"}
                stroke={statusColor}
                strokeWidth={isSelected ? 3 : isCritical ? 3 : isInCycle ? 3 : 2}
                style={{
                  filter: isSelected ? "drop-shadow(0 0 4px var(--mw-primary))" : "none",
                  transition: "all 150ms ease",
                }}
              />

              {/* Critical path ring */}
              {isCritical && !isSelected && (
                <circle
                  r={NODE_RADIUS + 6}
                  fill="none"
                  stroke="var(--mw-warning)"
                  strokeWidth={2}
                  strokeDasharray="6,4"
                  style={{ opacity: 0.8 }}
                />
              )}

              {/* Cycle indicator */}
              {isInCycle && (
                <circle
                  r={NODE_RADIUS + 10}
                  fill="none"
                  stroke="var(--mw-destructive)"
                  strokeWidth={1}
                  strokeDasharray="3,3"
                  style={{ opacity: 0.6 }}
                />
              )}

              {/* Status indicator - small dot at bottom */}
              <circle
                cx={0}
                cy={NODE_RADIUS - 4}
                r={4}
                fill={statusColor}
                stroke="var(--mw-surface)"
                strokeWidth={2}
              />

              {/* Task code label */}
              <text
                x={0}
                y={4}
                textAnchor="middle"
                fontSize="0.65rem"
                fontWeight={isSelected ? "bold" : "normal"}
                fill={isSelected ? "var(--mw-surface-foreground)" : "var(--mw-ink)"}
                fontFamily="var(--mw-font-mono)"
                style={{ pointerEvents: "none", userSelect: "none" }}
              >
                {dagNode.code.length > 6 ? dagNode.code.slice(0, 5) + "…" : dagNode.code}
              </text>
            </g>
          );
        })}

        {/* Cycle warning overlay */}
        {cycles.length > 0 && (
          <text
            x={width / 2}
            y={30}
            textAnchor="middle"
            fontSize="0.75rem"
            fill="var(--mw-destructive)"
            fontFamily="var(--mw-font-sans)"
            fontWeight="bold"
            style={{ pointerEvents: "none" }}
          >
            ⚠ {cycles.length} cycle{cycles.length > 1 ? "s" : ""} detected
          </text>
        )}
      </svg>

      {/* Legend */}
      <div className="obs-workgraph-legend" style={{
        position: "absolute",
        bottom: 12,
        right: 12,
        display: "flex",
        gap: "1rem",
        flexWrap: "wrap",
        fontSize: "0.65rem",
        fontFamily: "var(--mw-font-mono)",
        color: "var(--mw-ink-soft)",
        background: "var(--mw-surface)",
        padding: "0.5rem 0.75rem",
        border: "2px solid var(--mw-border)",
        borderRadius: "var(--mw-radius-sm)",
        boxShadow: "2px 2px 0 var(--mw-ink)",
      }}>
        <span>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            background: "var(--mw-success)",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Done
        </span>
        <span>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            background: "var(--mw-cyan)",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Active
        </span>
        <span>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            background: "var(--mw-primary)",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Ready
        </span>
        <span>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            background: "var(--mw-destructive)",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Blocked
        </span>
        <span>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            background: "var(--mw-warning)",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Skipped
        </span>
        <span style={{ borderLeft: "2px solid var(--mw-border)", paddingLeft: "0.5rem", marginLeft: "0.25rem" }}>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            border: "2px dashed var(--mw-warning)",
            background: "transparent",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Critical Path
        </span>
        <span style={{ borderLeft: "2px solid var(--mw-border)", paddingLeft: "0.5rem", marginLeft: "0.25rem" }}>
          <span style={{
            display: "inline-block",
            width: "0.75rem",
            height: "0.75rem",
            borderRadius: "50%",
            border: "2px solid var(--mw-destructive)",
            background: "transparent",
            marginRight: "0.25rem",
            verticalAlign: "middle",
          }}></span>
          Cycle
        </span>
      </div>
    </div>
  );
}