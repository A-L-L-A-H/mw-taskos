import { useCallback, useEffect, useMemo, useState } from "react";
import type { ObservatoryTaskRow, ObservatoryTimelineEvent } from "../src/types";
import { buildDag, buildPlan, buildSwarmMembers, buildTasks, buildTimeline } from "./fixtures";

const STEPS = ["ready", "in_progress", "review", "done"] as const;

function nextStatus(status: string): string {
  const index = STEPS.indexOf(status as (typeof STEPS)[number]);
  return STEPS[(index + 1) % STEPS.length] ?? "ready";
}

function shapedTasks(): ObservatoryTaskRow[] {
  const base = buildTasks();
  const STATE = new URLSearchParams(window.location.search).get("state");
  const LONG_TAIL =
    " — with a deliberately overlong description that keeps running well past any reasonable card width," +
    " to see how the lane handles wrapping and truncation";
  if (STATE === "empty") return [];
  if (STATE === "long") {
    return base.map((task) => ({ ...task, title: `${task.title}${LONG_TAIL}` }));
  }
  if (STATE === "many") {
    return Array.from({ length: 4 }, (_, group) =>
      base.map((task) => ({ ...task, code: `${task.code}-${group}`, urn: `${task.urn}-${group}` })),
    ).flat();
  }
  return base;
}

function useTasks(): {
  tasks: ObservatoryTaskRow[];
  setTasks: (fn: (previous: readonly ObservatoryTaskRow[]) => readonly ObservatoryTaskRow[]) => void;
} {
  const [tasks, setTasks] = useState<ObservatoryTaskRow[]>(() => shapedTasks());
  return { tasks, setTasks };
}

function useEvents(): {
  events: ObservatoryTimelineEvent[];
  setEvents: (
    fn: (previous: readonly ObservatoryTimelineEvent[]) => readonly ObservatoryTimelineEvent[],
  ) => void;
} {
  const STATE = new URLSearchParams(window.location.search).get("state");
  const [events, setEvents] = useState<ObservatoryTimelineEvent[]>(() =>
    STATE === "empty" ? [] : buildTimeline(),
  );
  return { events, setEvents };
}

function useChanged(): {
  changed: ReadonlySet<string>;
  setChanged: (changed: ReadonlySet<string>) => void;
} {
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set<string>());
  return { changed, setChanged };
}

function useTickAndRunning(): {
  tick: number;
  setTick: (fn: (current: number) => number) => void;
  running: boolean;
  setRunning: (fn: (value: boolean) => boolean) => void;
} {
  const [tick, setTick] = useState(0);
  const [running, setRunning] = useState(true);
  return { tick, setTick, running, setRunning };
}

function useSelected(): {
  selected: ObservatoryTaskRow | null;
  setSelected: (node: ObservatoryTaskRow) => void;
} {
  const [selected, setSelected] = useState<ObservatoryTaskRow | null>(null);
  return { selected, setSelected };
}

function advanceTick(
  tasks: readonly ObservatoryTaskRow[],
  setTasks: (fn: (previous: readonly ObservatoryTaskRow[]) => readonly ObservatoryTaskRow[]) => void,
  setChanged: (changed: ReadonlySet<string>) => void,
  setEvents: (
    fn: (previous: readonly ObservatoryTimelineEvent[]) => readonly ObservatoryTimelineEvent[],
  ) => void,
  setTick: (fn: (current: number) => number) => void,
): void {
  if (tasks.length === 0) return;
  setTick((current) => {
    const index = current % tasks.length;
    const target = tasks[index];
    const status = nextStatus(target.status);

    setTasks((previous) =>
      previous.map((item) =>
        item.code === target.code
          ? {
              ...item,
              status,
              ready: status === "ready",
              deliveryStage: status === "done" ? "verified_dev" : item.deliveryStage,
            }
          : item,
      ),
    );
    setChanged(new Set([target.code]));
    setEvents((previous) => [
      {
        id: `sim-${current}-${target.code}`,
        kind: status === "done" ? "proof" : "heartbeat",
        at: new Date().toISOString(),
        label: `${target.code} → ${status}`,
        detail: status === "done" ? "envelope sealed" : "status transition",
        taskCode: target.code,
      },
      ...previous,
    ]);
    return current + 1;
  });
}

function usePlan(tasks: ObservatoryTaskRow[]): ObservableFlowPlan {
  const base = buildPlan();
  const done = tasks.filter((task) => task.status === "done").length;
  return {
    ...base,
    tasks,
    done,
    inProgress: tasks.filter((task) => task.status === "in_progress" || task.status === "review").length,
    blocked: tasks.filter((task) => task.status === "blocked").length,
    pct: tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100),
    frontier: tasks.filter((task) => task.ready).map((task) => task.code),
  };
}

function useDagNodes(tasks: ObservatoryTaskRow[]): readonly unknown[] {
  return useMemo(() => buildDag(tasks), [tasks]);
}

function useCriticalPathIds(tasks: ObservatoryTaskRow[]): readonly string[] {
  return useMemo(
    () => tasks.filter((task) => task.onCriticalPath).map((task) => task.code),
    [tasks],
  );
}

function useMembers(): readonly unknown[] {
  return useMemo(() => buildSwarmMembers(), []);
}

function useStalled(): ReadonlySet<string> {
  return useMemo(() => new Set(["scout"]), []);
}

function useToggleRunning(setRunning: (fn: (value: boolean) => boolean) => void): () => void {
  return () => setRunning((value) => !value);
}

export interface ObservableFlowPlan {
  done?: number;
  inProgress?: number;
  blocked?: number;
  pct?: number;
  frontier?: string[];
}

export interface PreviewApi {
  tasks: ObservatoryTaskRow[];
  events: readonly ObservatoryTimelineEvent[];
  changed: ReadonlySet<string>;
  tick: number;
  running: boolean;
  selected: ObservatoryTaskRow | null;
  setSelected: (node: ObservatoryTaskRow) => void;
  advance: () => void;
  plan: ObservableFlowPlan;
  dagNodes: readonly unknown[];
  criticalPathIds: readonly string[];
  members: readonly unknown[];
  stalled: ReadonlySet<string>;
  toggleRunning: () => void;
}

export function usePreview(): PreviewApi {
  const { tasks, setTasks } = useTasks();
  const { events, setEvents } = useEvents();
  const { changed, setChanged } = useChanged();
  const { tick, setTick, running, setRunning } = useTickAndRunning();
  const { selected, setSelected } = useSelected();
  const plan = usePlan(tasks);
  const dagNodes = useDagNodes(tasks);
  const criticalPathIds = useCriticalPathIds(tasks);
  const members = useMembers();
  const stalled = useStalled();
  const toggleRunning = useToggleRunning(setRunning);

  const advance = useCallback(() => {
    advanceTick(tasks, setTasks, setChanged, setEvents, setTick);
  }, [tasks]);

  return {
    tasks,
    events,
    changed,
    tick,
    running,
    selected,
    setSelected,
    advance,
    plan,
    dagNodes,
    criticalPathIds,
    members,
    stalled,
    toggleRunning,
  };
}
