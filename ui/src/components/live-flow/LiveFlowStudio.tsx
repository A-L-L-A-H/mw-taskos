import { useT } from "../../i18n";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import { normalizeTaskBadgeVariant } from "../../lib/statusSemantics.js";
import { LiveFlowCanvas } from "./LiveFlowCanvas.js";
import {
  buildLiveFlowScene,
  fitCameraToBounds,
  shouldRenderLabels,
  WAVE_CLUSTER_THRESHOLD,
} from "./layout.js";
import { getLivenessVisualSpec } from "./palette.js";
import type {
  CameraState,
  LiveFlowAction,
  LiveFlowSkin,
  LiveFlowStudioProps,
} from "./types.js";

function readPrefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function LiveFlowStudio({
  snapshot,
  activePlan,
  selectedTaskCode,
  changedTaskCodes,
  onSelectTask,
  onAction,
  onSwitchToWorkboard,
}: LiveFlowStudioProps) {
  const t = useT();
  const [skin, setSkin] = useState<LiveFlowSkin>("studio");
  const [expandedWaves, setExpandedWaves] = useState<Set<string>>(() => new Set());
  const [localSelectedTask, setLocalSelectedTask] = useState<string | null>(selectedTaskCode ?? null);
  const [selectedAgentName, setSelectedAgentName] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(readPrefersReducedMotion);
  const [camera, setCamera] = useState<CameraState>({ offsetX: 32, offsetY: 24, zoom: 0.85 });
  const [hasFittedPlan, setHasFittedPlan] = useState<string | null>(null);

  useEffect(() => {
    if (selectedTaskCode !== undefined) {
      setLocalSelectedTask(selectedTaskCode);
    }
  }, [selectedTaskCode]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const listener = () => setReducedMotion(mq.matches);
    mq.addEventListener?.("change", listener);
    return () => mq.removeEventListener?.("change", listener);
  }, []);

  const scene = useMemo(
    () =>
      buildLiveFlowScene(snapshot, activePlan, {
        expandedWaves,
        clusterThreshold: WAVE_CLUSTER_THRESHOLD,
      }),
    [snapshot, activePlan, expandedWaves]
  );

  // Auto-fit camera when switching to a new plan.
  useEffect(() => {
    if (hasFittedPlan === scene.planId) return;
    setCamera(fitCameraToBounds(scene.worldBounds, 960, 560));
    setHasFittedPlan(scene.planId);
  }, [scene.planId, scene.worldBounds, hasFittedPlan]);

  const effectiveSelectedTaskCode = selectedTaskCode ?? localSelectedTask;
  const selectedTask = effectiveSelectedTaskCode
    ? scene.taskLookup.get(effectiveSelectedTaskCode) ?? null
    : null;
  const selectedAgent = selectedAgentName
    ? scene.agents.find((a) => a.name === selectedAgentName) ?? null
    : null;

  const handleSelectTask = useCallback(
    (taskCode: string) => {
      setLocalSelectedTask(taskCode);
      onSelectTask?.(taskCode);
    },
    [onSelectTask]
  );

  const handleToggleWave = useCallback((waveId: string) => {
    setExpandedWaves((prev) => {
      const next = new Set(prev);
      if (next.has(waveId)) next.delete(waveId);
      else next.add(waveId);
      return next;
    });
  }, []);

  const handleResetView = useCallback(() => {
    setCamera(fitCameraToBounds(scene.worldBounds, 960, 560));
  }, [scene.worldBounds]);

  const handleZoomBy = useCallback((factor: number) => {
    setCamera((prev) => ({
      ...prev,
      zoom: Math.max(0.2, Math.min(2.2, prev.zoom * factor)),
    }));
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const panStep = 64;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setCamera((prev) => ({ ...prev, offsetX: prev.offsetX + panStep }));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setCamera((prev) => ({ ...prev, offsetX: prev.offsetX - panStep }));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCamera((prev) => ({ ...prev, offsetY: prev.offsetY + panStep }));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setCamera((prev) => ({ ...prev, offsetY: prev.offsetY - panStep }));
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        handleZoomBy(1.15);
      } else if (e.key === "-") {
        e.preventDefault();
        handleZoomBy(0.87);
      } else if (e.key === "0") {
        e.preventDefault();
        handleResetView();
      }
    },
    [handleResetView, handleZoomBy]
  );

  const triggerAction = useCallback(
    (action: LiveFlowAction, target: { taskCode?: string; memberName?: string; taskUrn?: string }) => {
      onAction?.(action, target);
    },
    [onAction]
  );

  const labelsVisible = shouldRenderLabels(camera.zoom);
  const totalTasks = activePlan?.tasks.length ?? 0;

  return (
    <div
      className="obs-live-flow-studio"
      data-skin={skin}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      data-testid="live-flow-studio"
    >
      {/* Assertive Dead/Crashed/Zombie HUD Alert Banner */}
      {scene.deadAgents.length > 0 && (
        <div
          className="obs-live-flow-dead-banner"
          role="alert"
          aria-live="assertive"
          data-testid="live-flow-dead-banner"
        >
          <div className="obs-live-flow-dead-banner-copy">
            <strong>✕ AGENT FAILURE ALERT ({scene.deadAgents.length})</strong>
            <span>
              {scene.deadAgents
                .map((a) => `${a.name} [${a.liveness.toUpperCase()}${a.crashReason ? `: ${a.crashReason}` : ""}]`)
                .join(" · ")}
            </span>
          </div>
          <div className="obs-live-flow-dead-banner-actions">
            {scene.deadAgents.slice(0, 3).map((agent) => (
              <div key={agent.id} className="obs-live-flow-inline-actions">
                <Button
                  size="xs"
                  variant="destructive"
                  onClick={() =>
                    triggerAction("reap", {
                      memberName: agent.name,
                      taskCode: agent.taskCode,
                      taskUrn: agent.taskUrn,
                    })
                  }
                >
                  Reap {agent.name}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    triggerAction("restart", {
                      memberName: agent.name,
                      taskCode: agent.taskCode,
                      taskUrn: agent.taskUrn,
                    })
                  }
                >
                  Restart
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <Panel
        title={`Live Flow Studio — ${activePlan?.planId ?? "Observatory"} (${totalTasks} tasks · ${scene.agents.length} agents)`}
        description={`Offline tiled p5.js canvas · Zoom ${Math.round(camera.zoom * 100)}% (${labelsVisible ? "labels on" : "labels hidden <55%"}) · ${reducedMotion ? "reduced-motion redraw mode" : "live pulses active"}`}
        surface="default"
        frame="scuffed"
        actions={
          <div className="obs-live-flow-toolbar">
            <Button
              size="xs"
              variant={skin === "riot-comic" ? "default" : "outline"}
              onClick={() => setSkin((s) => (s === "studio" ? "riot-comic" : "studio"))}
              data-testid="live-flow-skin-toggle"
            >
              {skin === "riot-comic" ? "Riot Comic Skin: ON" : "Riot Comic Skin"}
            </Button>
            <Button size="xs" variant="outline" onClick={() => handleZoomBy(1.18)}>
              Zoom +
            </Button>
            <Button size="xs" variant="outline" onClick={() => handleZoomBy(0.85)}>
              Zoom −
            </Button>
            <Button size="xs" variant="outline" onClick={handleResetView}>{t("legacy.fitView")}</Button>
            {onSwitchToWorkboard && (
              <Button
                size="xs"
                variant="outline"
                onClick={onSwitchToWorkboard}
                data-testid="live-flow-workboard-twin"
              >{t("legacy.accessibleWorkboardTwin")}</Button>
            )}
          </div>
        }
      >
        {/* Color + Shape Legend Bar */}
        <div className="obs-live-flow-legend" aria-label={t("legacy.agentLivenessAndDagVisualChannels")}>
          {(["alive", "working", "stalled", "dead"] as const).map((state) => {
            const spec = getLivenessVisualSpec(state, skin);
            return (
              <span key={state} className="obs-live-flow-legend-item">
                <span className="obs-live-flow-legend-glyph" style={{ color: spec.color }}>
                  {spec.badgeGlyph}
                </span>
                <span>{spec.label}</span>
              </span>
            );
          })}
          <span className="obs-live-flow-legend-sep">|</span>
          <span className="obs-live-flow-legend-item">Blocker Glow: incomplete upstream dep</span>
          <span className="obs-live-flow-legend-item">Escalation Arc: attempts ≥ 2 / deep / blocked</span>
          <span className="obs-live-flow-legend-item">Keys: Arrows pan · +/− zoom · 0 fit</span>
        </div>

        {/* Wave cluster quick toggles for keyboard users */}
        {scene.waveBands.some((b) => b.total > WAVE_CLUSTER_THRESHOLD) && (
          <div className="obs-live-flow-clusters-bar">
            <span className="obs-mono obs-muted">Large Waves (&gt;{WAVE_CLUSTER_THRESHOLD} tasks):</span>
            {scene.waveBands
              .filter((b) => b.total > WAVE_CLUSTER_THRESHOLD)
              .map((band) => (
                <Button
                  key={band.waveId}
                  size="xs"
                  variant={band.collapsed ? "outline" : "default"}
                  onClick={() => handleToggleWave(band.waveId)}
                >
                  {band.waveId} ({band.done}/{band.total}) {band.collapsed ? "+ Expand" : "− Collapse"}
                </Button>
              ))}
          </div>
        )}

        {/* Interactive p5.js Canvas */}
        <LiveFlowCanvas
          scene={scene}
          skin={skin}
          selectedTaskCode={effectiveSelectedTaskCode}
          selectedAgentName={selectedAgentName}
          changedTaskCodes={changedTaskCodes}
          reducedMotion={reducedMotion}
          camera={camera}
          onCameraChange={setCamera}
          onSelectTask={handleSelectTask}
          onSelectAgent={setSelectedAgentName}
          onToggleWave={handleToggleWave}
        />

        {/* Polite live region & Inspector HUD for keyboard/screen-reader parity */}
        <div className="obs-live-flow-inspector" aria-live="polite" data-testid="live-flow-inspector">
          {selectedTask ? (
            <div className="obs-live-flow-inspector-card">
              <div className="obs-live-flow-inspector-head">
                <span className="obs-code-tag">{selectedTask.code}</span>
                <strong>{selectedTask.title}</strong>
                <Badge variant={normalizeTaskBadgeVariant(selectedTask.status)}>
                  {selectedTask.status}
                </Badge>
                <span className="obs-card-meta">
                  Wave {selectedTask.waveId} · Tier {selectedTask.tier} · Risk {selectedTask.risk} · Attempts{" "}
                  {selectedTask.attempts}
                </span>
              </div>
              {onAction && (
                <div className="obs-live-flow-inline-actions">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      triggerAction("escalate", {
                        taskCode: selectedTask.code,
                        taskUrn: selectedTask.urn,
                        memberName: selectedAgent?.name,
                      })
                    }
                  >
                    Escalate
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      triggerAction("handoff", {
                        taskCode: selectedTask.code,
                        taskUrn: selectedTask.urn,
                        memberName: selectedAgent?.name,
                      })
                    }
                  >
                    Handoff
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      triggerAction("restart", {
                        taskCode: selectedTask.code,
                        taskUrn: selectedTask.urn,
                        memberName: selectedAgent?.name,
                      })
                    }
                  >
                    Restart
                  </Button>
                </div>
              )}
            </div>
          ) : selectedAgent ? (
            <div className="obs-live-flow-inspector-card">
              <div className="obs-live-flow-inspector-head">
                <span className="obs-code-tag">@{selectedAgent.name}</span>
                <strong>
                  {selectedAgent.role} · {selectedAgent.liveness.toUpperCase()}
                </strong>
                <span className="obs-card-meta">
                  {selectedAgent.runtime} · {selectedAgent.model} ({selectedAgent.modelTier})
                  {selectedAgent.taskCode ? ` · Task ${selectedAgent.taskCode}` : ""}
                </span>
              </div>
              {onAction && (
                <div className="obs-live-flow-inline-actions">
                  <Button
                    size="xs"
                    variant="destructive"
                    onClick={() =>
                      triggerAction("kill", {
                        memberName: selectedAgent.name,
                        taskCode: selectedAgent.taskCode,
                        taskUrn: selectedAgent.taskUrn,
                      })
                    }
                  >
                    Kill
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      triggerAction("restart", {
                        memberName: selectedAgent.name,
                        taskCode: selectedAgent.taskCode,
                        taskUrn: selectedAgent.taskUrn,
                      })
                    }
                  >
                    Restart
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      triggerAction("reap", {
                        memberName: selectedAgent.name,
                        taskCode: selectedAgent.taskCode,
                        taskUrn: selectedAgent.taskUrn,
                      })
                    }
                  >
                    Reap
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="obs-card-meta">
              Click any agent, task node, or wave cluster pill on the canvas to inspect or run inline actions.
              Dead agents: {scene.deadAgents.length} · Stalled agents: {scene.stalledAgents.length} · Active tethers:{" "}
              {scene.leaseTethers.length}.
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
