import { useT } from "../i18n";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { DagNodeSnapshot, ObservatoryTaskRow } from "../types";
import "../styles/workgraph.css";
import {
  buildEdges,
  buildLayout,
  collectCycleNodes,
} from "./workgraph-map/geometry";
import { DepthGuides, MapMarkers } from "./workgraph-map/MapChrome";
import { MapEdges, MapNode } from "./workgraph-map/MapGraph";
import { MapLegend } from "./workgraph-map/MapLegend";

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

function useWheelZoom(svgRef: React.RefObject<SVGSVGElement | null>) {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const element = svgRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((current) => {
        const factor = event.deltaY < 0 ? 1.1 : 0.9;
        const next = Math.min(2.5, Math.max(0.5, current * factor));
        return Math.round(next * 100) / 100;
      });
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [svgRef]);
  const zoomIn = useCallback(() => setZoom((c) => Math.min(2.5, Math.round(c * 1.15 * 100) / 100)), []);
  const zoomOut = useCallback(() => setZoom((c) => Math.max(0.5, Math.round(c * 0.85 * 100) / 100)), []);
  const resetZoom = useCallback(() => setZoom(1), []);
  return { zoom, zoomIn, zoomOut, resetZoom };
}

function mapLabel(planId: string, nodeCount: number, edgeCount: number, cycleCount: string | number): string {
  return `WorkGraph dependency map for ${planId}. ${nodeCount} nodes, ${edgeCount} edges, ${cycleCount} cycles.`;
}

function byCode<T extends { code: string }>(items: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) map.set(item.code, item);
  return map;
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
  const t = useT();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const { zoom, zoomIn, zoomOut, resetZoom } = useWheelZoom(svgRef);

  const resetViewport = () => {
    setOrigin({ x: 0, y: 0 });
    resetZoom();
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      originX: origin.x,
      originY: origin.y,
    };
  };
  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setOrigin({
      x: drag.originX + (event.clientX - drag.x),
      y: drag.originY + (event.clientY - drag.y),
    });
  };
  const endDrag = () => { dragRef.current = null; };

  const taskByCode = useMemo(() => byCode(tasks), [tasks]);
  const dagByCode = useMemo(() => byCode(dagNodes), [dagNodes]);
  const layout = useMemo(() => buildLayout(dagNodes, width), [dagNodes, width]);
  const edges = useMemo(() => buildEdges(dagNodes, layout), [dagNodes, layout]);
  const cycleNodes = useMemo(() => collectCycleNodes(cycles), [cycles]);
  const criticalPathSet = useMemo(() => new Set(criticalPathIds), [criticalPathIds]);
  const depths = useMemo(
    () => Array.from(new Set(dagNodes.map((node) => node.depth))).sort((a, b) => a - b),
    [dagNodes],
  );

  const handleNodeClick = (code: string) => {
    const task = taskByCode.get(code) ?? null;
    onSelectNode(task);
  };
  const handleKeyDown = (event: React.KeyboardEvent, code: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleNodeClick(code);
    }
  };

  return (
    <div className="obs-workgraph-map" style={{ position: "relative", width, height }}>
      <svg
        ref={svgRef}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{
          overflow: "hidden",
          cursor: dragRef.current ? "grabbing" : "grab",
          touchAction: "none",
        }}
        role="group"
        aria-label={mapLabel(planId, dagNodes.length, edges.length, cycles.length)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <MapMarkers />
        <g transform={`translate(${origin.x} ${origin.y}) scale(${zoom})`}>
          <DepthGuides depths={depths} width={width} />
          <MapEdges edges={edges} criticalPathSet={criticalPathSet} />
          {dagNodes.map((dagNode) => {
            const position = layout.get(dagNode.code);
            if (!position) return null;
            return (
              <MapNode
                key={dagNode.code}
                dagNode={dagNode}
                position={position}
                task={taskByCode.get(dagNode.code)}
                isSelected={selectedNode?.code === dagNode.code}
                isInCycle={cycleNodes.has(dagNode.code)}
                isCritical={criticalPathSet.has(dagNode.code)}
                onClick={handleNodeClick}
                onKeyDown={handleKeyDown}
              />
            );
          })}
        </g>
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
      <span className="obs-graph-zoom" aria-hidden="true">{Math.round(zoom * 100)}%</span>
      <button type="button" className="obs-graph-reset" style={{ right: "178px" }} onClick={zoomOut} aria-label={t("legacy.zoomOut")}>
        -
      </button>
      <button type="button" className="obs-graph-reset" style={{ right: "148px" }} onClick={zoomIn} aria-label={t("legacy.zoomIn")}>
        +
      </button>
      <button type="button" className="obs-graph-reset" onClick={resetViewport}>{t("legacy.resetView")}</button>
      <MapLegend />
    </div>
  );
}
