import type { DagNodeSnapshot, ObservatoryTaskRow } from "../../types";
import type { Edge, Point } from "./geometry";
import {
  NODE_RADIUS,
  getStatusColor,
  nodeAriaLabel,
  shortCode,
} from "./geometry";

function isCriticalEdge(edge: Edge, criticalPathSet: ReadonlySet<string>): boolean {
  return criticalPathSet.has(edge.from) && criticalPathSet.has(edge.to);
}

interface EdgeProps {
  readonly edges: readonly Edge[];
  readonly criticalPathSet: ReadonlySet<string>;
}

export function MapEdges({ edges, criticalPathSet }: EdgeProps) {
  return (
    <g>
      {edges.map((edge, index) => (
        <EdgeLine
          key={`edge-${index}`}
          edge={edge}
          critical={isCriticalEdge(edge, criticalPathSet)}
        />
      ))}
    </g>
  );
}

function EdgeLine({ edge, critical }: { edge: Edge; critical: boolean }) {
  const midX = (edge.fromPos.x + edge.toPos.x) / 2;
  const midY = (edge.fromPos.y + edge.toPos.y) / 2;
  const path = `M${edge.fromPos.x},${edge.fromPos.y} Q${midX},${edge.fromPos.y} ${edge.toPos.x},${edge.toPos.y}`;
  return (
    <g>
      <path
        d={path}
        className={critical ? "obs-critical-path" : undefined}
        stroke={critical ? "var(--mw-warning)" : "var(--mw-border)"}
        strokeWidth={critical ? 3 : 2}
        fill="none"
        markerEnd={`url(#${critical ? "arrowhead-critical" : "arrowhead"})`}
        style={{ opacity: critical ? 1 : 0.6 }}
      />
      {critical && (
        <text
          x={midX}
          y={midY - 8}
          textAnchor="middle"
          fontSize="0.65rem"
          fill="var(--mw-warning-readable, var(--mw-warning))"
          fontFamily="var(--mw-font-mono)"
          fontWeight="bold"
        >
          CP
        </text>
      )}
    </g>
  );
}

interface NodeProps {
  readonly dagNode: DagNodeSnapshot;
  readonly position: Point;
  readonly task: ObservatoryTaskRow | undefined;
  readonly isSelected: boolean;
  readonly isInCycle: boolean;
  readonly isCritical: boolean;
  readonly onClick: (code: string) => void;
  readonly onKeyDown: (event: React.KeyboardEvent, code: string) => void;
}

export function MapNode({
  dagNode,
  position,
  task,
  isSelected,
  isInCycle,
  isCritical,
  onClick,
  onKeyDown,
}: NodeProps) {
  const statusColor = getStatusColor(dagNode.state);
  const label = nodeAriaLabel(dagNode, task, isCritical, isInCycle);
  const radius = NODE_RADIUS + (isSelected ? 3 : isCritical ? 2 : 0);
  const strokeWidth = isSelected ? 3 : isCritical ? 3 : isInCycle ? 3 : 2;
  return (
    <g
      transform={`translate(${position.x}, ${position.y})`}
      onClick={() => onClick(dagNode.code)}
      onKeyDown={(event) => onKeyDown(event, dagNode.code)}
      tabIndex={0}
      role="button"
      aria-pressed={isSelected}
      aria-label={label}
      style={{ cursor: "pointer" }}
    >
      <circle
        r={radius}
        fill={isSelected ? "var(--mw-primary)" : "var(--mw-surface)"}
        stroke={statusColor}
        strokeWidth={strokeWidth}
        style={{
          filter: isSelected ? "drop-shadow(0 0 4px var(--mw-primary))" : "none",
          transition: "all 150ms ease",
        }}
      />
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
      <circle
        cx={0}
        cy={NODE_RADIUS - 4}
        r={4}
        fill={statusColor}
        stroke="var(--mw-surface)"
        strokeWidth={2}
      />
      <text
        x={0}
        y={4}
        textAnchor="middle"
        fontSize="0.65rem"
        fontWeight={isSelected ? "bold" : "normal"}
        fill={isSelected ? "var(--mw-primary-foreground)" : "var(--mw-ink)"}
        fontFamily="var(--mw-font-mono)"
        style={{ pointerEvents: "none", userSelect: "none" }}
      >
        {shortCode(dagNode.code)}
      </text>
    </g>
  );
}
