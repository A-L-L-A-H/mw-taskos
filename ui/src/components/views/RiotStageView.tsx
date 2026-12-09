import { useT } from "../../i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import bgClassroomUrl from "@moonwitness/assets/illustrations/crayon-pack/backgrounds/bg-crayon-classroom.webp";
import bgSketchbookUrl from "@moonwitness/assets/illustrations/crayon-pack/backgrounds/bg-crayon-sketchbook.webp";
import bgPlaygroundUrl from "@moonwitness/assets/illustrations/crayon-pack/backgrounds/bg-crayon-playground.webp";
import bgExhibitionUrl from "@moonwitness/assets/illustrations/crayon-pack/backgrounds/bg-crayon-exhibition.webp";
import mascotBuGuruUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/mascot-bu-guru.webp";
import kidRedUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/kid-crayon-red.webp";
import kidCyanUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/kid-crayon-cyan.webp";
import kidYellowUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/kid-crayon-yellow.webp";
import bossKertasUrl from "@moonwitness/assets/illustrations/crayon-pack/stickers/boss-kertas-raksasa.webp";
import stampBintangUrl from "@moonwitness/assets/illustrations/crayon-pack/stickers/stamp-bintang-100.webp";
import type { AiProviderStatus, ObservatoryPlanSnapshot, ObservatorySnapshot } from "../../types";
import type { SseState, TabId } from "../observatory-shell/constants";
import { RiotAudioEngine } from "../riot/riot-audio";
import { computeRiotSceneGraph, hitTestRiotNode } from "../riot/riot-graph";
import { renderRiotFrame } from "../riot/riot-renderer";
import type {
  PortraitKey,
  RiotBackdrop,
  RiotCallout,
  RiotClashEntry,
  RiotLayoutMode,
  RiotNode,
} from "../riot/riot-types";
import { LiveMangaFeed } from "../riot/LiveMangaFeed";
import { RiotBottomDock, RiotToolbar, RiotTopHud } from "../riot/RiotHud";

export interface RiotStageViewProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly aiStatus: AiProviderStatus | null;
  readonly sseState: SseState;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly lastSnapshotTime: string | null;
  readonly error?: string | null;
  readonly onNavigateTab: (tab: TabId) => void;
  readonly onInspectTaskCode?: (taskCode: string) => void;
}

const BACKDROP_URLS: Record<RiotBackdrop, string> = {
  classroom: bgClassroomUrl,
  sketchbook: bgSketchbookUrl,
  playground: bgPlaygroundUrl,
  exhibition: bgExhibitionUrl,
};

const PORTRAIT_URLS: Record<PortraitKey, string> = {
  "bu-guru": mascotBuGuruUrl,
  "kid-red": kidRedUrl,
  "kid-cyan": kidCyanUrl,
  "kid-yellow": kidYellowUrl,
};

const CALLOUT_WORDS = ["DALAM GARIS!", "BINTANG 100!!", "CRAYON BOOST!", "PAMERAN!!", "STEMPEL SAH!"];

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function RiotStageView({
  snapshot,
  activePlan,
  aiStatus,
  sseState,
  changedTaskCodes,
  lastSnapshotTime,
  error,
  onNavigateTab,
  onInspectTaskCode,
}: RiotStageViewProps) {
  const t = useT();
  const [backdrop, setBackdrop] = useState<RiotBackdrop>("classroom");
  const [layout, setLayout] = useState<RiotLayoutMode>("war");
  const [riotFx, setRiotFx] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [sfxOn, setSfxOn] = useState(true);
  const [beatOn, setBeatOn] = useState(false);
  const [vhsOn, setVhsOn] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [combo, setCombo] = useState(() => activePlan?.done ?? 0);
const freshNodeIds = useMemo(
  () => new Set<string>(changedTaskCodes ? Array.from(changedTaskCodes) : []),
  [changedTaskCodes]
);
const snapshotAgeMs = lastSnapshotTime ? Date.now() - Date.parse(lastSnapshotTime) : null;
  const [clashLogs, setClashLogs] = useState<RiotClashEntry[]>([]);
  const [nodeFilter, setNodeFilter] = useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<RiotNode | null>(null);
  const [stageSize, setStageSize] = useState({ width: 920, height: 500 });
  const [camera, setCamera] = useState({ panX: 0, panY: 0, zoom: 1 });

  const reducedMotion = useReducedMotion();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<RiotAudioEngine | null>(null);
  const imagesRef = useRef<Record<string, HTMLImageElement>>({});
  const calloutsRef = useRef<RiotCallout[]>([]);
  const clashDecayRef = useRef(0);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; panX: number; panY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
  });

  if (!audioRef.current) {
    audioRef.current = new RiotAudioEngine();
  }

  useEffect(() => {
    const audio = audioRef.current;
    return () => audio?.dispose();
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (beatOn) audio.startBeat();
    else audio.stopBeat();
  }, [beatOn]);

  // Preload backdrops & character portraits
  useEffect(() => {
    const entries: Array<[string, string]> = [
      ...Object.entries(BACKDROP_URLS),
      ...Object.entries(PORTRAIT_URLS),
      ["boss-kertas-raksasa", bossKertasUrl],
      ["stamp-bintang-100", stampBintangUrl],
    ];
    for (const [key, src] of entries) {
      if (imagesRef.current[key]) continue;
      const img = new Image();
      img.src = src;
      imagesRef.current[key] = img;
    }
  }, []);

  // Track canvas container dimensions
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(360, Math.round(rect.width));
      const h = Math.max(320, Math.round(rect.height));
      setStageSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [expanded]);

  const graph = useMemo(
    () => computeRiotSceneGraph(snapshot, activePlan, layout, stageSize.width, stageSize.height),
    [snapshot, activePlan, layout, stageSize.width, stageSize.height],
  );

  // Periodic ambient comic callouts when RIOT FX is active
  useEffect(() => {
    if (!riotFx || reducedMotion) return;
    const timer = window.setInterval(() => {
      if (graph.beams.length === 0) return;
      const beam = graph.beams[Math.floor(Math.random() * graph.beams.length)]!;
      const from = graph.nodes.find((n) => n.id === beam.fromId);
      const to = graph.nodes.find((n) => n.id === beam.toId);
      if (!from || !to) return;
      const t = 0.25 + Math.random() * 0.5;
      const now = performance.now();
      calloutsRef.current = [
        ...calloutsRef.current.filter((c) => now - c.bornAt < c.durationMs).slice(-8),
        {
          id: `callout-${now}-${Math.random()}`,
          text: beam.tag,
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          color: "#ffffff",
          fill: Math.random() > 0.4 ? "#ffe600" : "#ff2a85",
          bornAt: now,
          durationMs: 1450,
          tiltRad: (Math.random() - 0.5) * 0.26,
          scale: 0.9 + Math.random() * 0.25,
        },
      ];
    }, 900);
    return () => window.clearInterval(timer);
  }, [riotFx, reducedMotion, graph]);

  const triggerClash = useCallback(() => {
    const nextCombo = combo + 1;
    setCombo(nextCombo);
    clashDecayRef.current = 1;
    if (sfxOn) audioRef.current?.playClashSfx();

    const now = performance.now();
    const bursts: RiotCallout[] = [];
    for (let i = 0; i < Math.min(6, Math.max(2, graph.beams.length)); i++) {
      const beam = graph.beams[i % Math.max(1, graph.beams.length)];
      const from = beam ? graph.nodes.find((n) => n.id === beam.fromId) : undefined;
      const to = beam ? graph.nodes.find((n) => n.id === beam.toId) : undefined;
      const x = from && to ? (from.x + to.x) * 0.5 + (Math.random() - 0.5) * 60 : stageSize.width * (0.25 + i * 0.12);
      const y = from && to ? (from.y + to.y) * 0.5 + (Math.random() - 0.5) * 50 : stageSize.height * 0.45;
      bursts.push({
        id: `clash-${now}-${i}`,
        text: CALLOUT_WORDS[i % CALLOUT_WORDS.length]!,
        x,
        y,
        color: "#ffffff",
        fill: i % 2 === 0 ? "#ffe600" : "#ff2a85",
        bornAt: now,
        durationMs: 1850,
        tiltRad: (Math.random() - 0.5) * 0.34,
        scale: 1.08 + Math.random() * 0.22,
      });
    }
    calloutsRef.current = [...calloutsRef.current.slice(-4), ...bursts];

    const targetTask = snapshot?.nextAction?.taskCode;
    const squadSummary = `${graph.squadLive} crayon aktif · Sisa Gambar ${graph.bossHpRemainingPct}%`;
    setClashLogs((prev) => [
      {
        id: `clash-log-${Date.now()}-${nextCombo}`,
        at: new Date().toISOString(),
        combo: nextCombo,
        headline: `PAMERAN ALL-OUT di ${activePlan?.title ?? "Buku Gambar"}`,
        detail: squadSummary,
        taskCode: targetTask,
      },
      ...prev.slice(0, 14),
    ]);
  }, [combo, sfxOn, graph, stageSize.width, stageSize.height, snapshot?.nextAction?.taskCode, activePlan?.title]);

  // 60fps Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const drawFrame = (nowMs: number) => {
      const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
      const targetW = Math.round(stageSize.width * dpr);
      const targetH = Math.round(stageSize.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      clashDecayRef.current = Math.max(0, clashDecayRef.current - 0.022);
      calloutsRef.current = calloutsRef.current.filter((c) => nowMs - c.bornAt < c.durationMs);

      renderRiotFrame(ctx, {
        graph,
        nowMs,
        backdropImg: imagesRef.current[backdrop] ?? null,
        portraits: {
          "bu-guru": imagesRef.current["bu-guru"],
          "kid-red": imagesRef.current["kid-red"],
          "kid-cyan": imagesRef.current["kid-cyan"],
          "kid-yellow": imagesRef.current["kid-yellow"],
        },
        bossImg: imagesRef.current["boss-kertas-raksasa"] ?? null,
        stampImg: imagesRef.current["stamp-bintang-100"] ?? null,
        callouts: calloutsRef.current,
        riotFx,
        camOn,
        reducedMotion,
        clashIntensity: clashDecayRef.current,
        hoveredNodeId: hoveredNode?.id ?? null,
        panX: camera.panX,
        panY: camera.panY,
        zoom: camera.zoom,
      });

      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [graph, stageSize.width, stageSize.height, backdrop, riotFx, camOn, reducedMotion, hoveredNode?.id, camera]);

  const toWorldCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - stageSize.width / 2 - camera.panX) / camera.zoom + stageSize.width / 2,
      y: (sy - stageSize.height / 2 - camera.panY) / camera.zoom + stageSize.height / 2,
    };
  };

  return (
    <section
      className={expanded ? "riot-stage-root riot-stage-expanded" : "riot-stage-root"}
      aria-label={t("legacy.moonwitnessRiotObservatory")}
    >
      <RiotTopHud
        snapshot={snapshot}
        activePlan={activePlan}
        graph={graph}
        aiStatus={aiStatus}
        sseState={sseState}
        combo={combo}
      />

      <RiotToolbar
        snapshot={snapshot}
        activePlan={activePlan}
        graph={graph}
        aiStatus={aiStatus}
        sseState={sseState}
        combo={combo}
        backdrop={backdrop}
        layout={layout}
        riotFx={riotFx}
        camOn={camOn}
        sfxOn={sfxOn}
        beatOn={beatOn}
        vhsOn={vhsOn}
        expanded={expanded}
        onBackdropChange={(b) => {
          setBackdrop(b);
          if (sfxOn) audioRef.current?.playZapSfx();
        }}
        onLayoutChange={(l) => {
          setLayout(l);
          setCamera({ panX: 0, panY: 0, zoom: 1 });
          if (sfxOn) audioRef.current?.playZapSfx();
        }}
        onToggleRiotFx={() => setRiotFx((v) => !v)}
        onToggleCam={() => setCamOn((v) => !v)}
        onToggleSfx={() => setSfxOn((v) => !v)}
        onToggleBeat={() => setBeatOn((v) => !v)}
        onToggleVhs={() => setVhsOn((v) => !v)}
        onToggleExpand={() => setExpanded((v) => !v)}
        onClash={triggerClash}
        onFit={() => setCamera({ panX: 0, panY: 0, zoom: 1 })}
        onNavigateTab={onNavigateTab}
      />

      <div className="riot-stage-body">
        <div ref={wrapRef} className="riot-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="riot-canvas"
            onMouseDown={(e) => {
              dragRef.current = {
                active: true,
                startX: e.clientX,
                startY: e.clientY,
                panX: camera.panX,
                panY: camera.panY,
              };
            }}
            onMouseMove={(e) => {
              if (dragRef.current.active) {
                const dx = e.clientX - dragRef.current.startX;
                const dy = e.clientY - dragRef.current.startY;
                if (Math.hypot(dx, dy) > 4) {
                  setCamera((prev) => ({
                    ...prev,
                    panX: dragRef.current.panX + dx,
                    panY: dragRef.current.panY + dy,
                  }));
                }
                return;
              }
              const pt = toWorldCoords(e.clientX, e.clientY);
              const hit = hitTestRiotNode(graph, pt.x, pt.y);
              setHoveredNode((prev) => (prev?.id === hit?.id ? prev : hit));
            }}
            onMouseUp={(e) => {
              const moved = Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY);
              dragRef.current.active = false;
              if (moved > 5) return;
              const pt = toWorldCoords(e.clientX, e.clientY);
              const hit = hitTestRiotNode(graph, pt.x, pt.y);
              if (!hit) return;
              if (sfxOn) audioRef.current?.playZapSfx();
              setCombo((c) => c + 1);
              if (hit.taskCode && onInspectTaskCode) {
                onInspectTaskCode(hit.taskCode);
              } else if (hit.filterKey) {
                setNodeFilter((prev) => (prev === hit.filterKey ? null : hit.filterKey ?? null));
              }
            }}
            onMouseLeave={() => {
              dragRef.current.active = false;
              setHoveredNode(null);
            }}
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 1.1 : 0.91;
              setCamera((prev) => ({
                ...prev,
                zoom: Math.max(0.65, Math.min(2.1, Number((prev.zoom * delta).toFixed(2)))),
              }));
            }}
          />

          {vhsOn ? <div className="riot-vhs-overlay" aria-hidden="true" /> : null}

          {hoveredNode ? (
            <div className="riot-hover-card">
              <div className="riot-hover-title">
                {hoveredNode.label} · {hoveredNode.badge}
              </div>
              {hoveredNode.metaLines.map((line) => (
                <div key={line} className="riot-hover-line">{line}</div>
              ))}
            </div>
          ) : null}

          <div className="riot-canvas-hint">
            Geser kanvas · Scroll zoom ({Math.round(camera.zoom * 100)}%) · Klik crayon/tugas buat intip
          </div>
        </div>

        <LiveMangaFeed
          snapshot={snapshot}
          clashLogs={clashLogs}
          avatarUrl={mascotBuGuruUrl}
          nodeFilter={nodeFilter}
          onClearNodeFilter={() => setNodeFilter(null)}
          onInspectTaskCode={onInspectTaskCode}
        />
      </div>

      <RiotBottomDock
        activePlan={activePlan}
        graph={graph}
        vhsOn={vhsOn}
        onToggleVhs={() => setVhsOn((v) => !v)}
        onNavigateTab={onNavigateTab}
      />
    </section>
  );
}
