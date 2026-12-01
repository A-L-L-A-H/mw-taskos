import { NODE_SPACING_Y, PADDING } from "./geometry";

export function MapMarkers() {
  return (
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
  );
}

export function DepthGuides({
  depths,
  width,
}: {
  depths: readonly number[];
  width: number;
}) {
  return (
    <>
      {depths.map((depth) => (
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
    </>
  );
}
