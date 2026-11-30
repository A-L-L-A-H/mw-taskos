import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/styles.css";
import { ChangePulse, SkeletonRows } from "../src/components/ChangePulse";
import { FlowBoard } from "../src/components/FlowBoard";
import { LiveTicker } from "../src/components/LiveTicker";
import { WorkGraphMap } from "../src/components/WorkGraphMap";
import { WorkerCard } from "../src/components/swarm-view/helpers";
import type { ObservatoryTaskRow, ObservatoryTimelineEvent } from "../src/types";
import { buildDag, buildPlan, buildSwarmMembers, buildTasks, buildTimeline } from "./fixtures";

const STEPS = ["ready", "in_progress", "review", "done"] as const;
const TICK_MS = 2000;

/** `?only=swarm` renders a single section, for close-up review screenshots. */
const ONLY = new URLSearchParams(window.location.search).get("only");
const show = (id: string) => ONLY === null || ONLY === id;

/**
 * `?state=` selects a data shape for QA: `empty` (no data), `long` (overlong
 * titles), `many` (high volume). Default renders the ordinary fixture.
 */
const STATE = new URLSearchParams(window.location.search).get("state");

function nextStatus(status: string): string {
  const index = STEPS.indexOf(status as (typeof STEPS)[number]);
  return STEPS[(index + 1) % STEPS.length] ?? "ready";
}

const LONG_TAIL =
  " — with a deliberately overlong description that keeps running well past any reasonable card width, to see how the lane handles wrapping and truncation";

function shapedTasks(): ObservatoryTaskRow[] {
  const base = buildTasks();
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

function Section({
  title,
  note,
  children,
}: {
  readonly title: string;
  readonly note: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.6rem", minWidth: 0 }}>
      <header style={{ display: "flex", alignItems: "baseline", gap: "0.75rem", flexWrap: "wrap" }}>
        <h2
          style={{
            margin: 0,
            fontSize: "0.8rem",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            fontWeight: 700,
          }}
        >
          {title}
        </h2>
        <p style={{ margin: 0, fontSize: "0.75rem", opacity: 0.6 }}>{note}</p>
      </header>
      {children}
    </section>
  );
}

function Preview() {
  const [tasks, setTasks] = useState<ObservatoryTaskRow[]>(() => shapedTasks());
  const [events, setEvents] = useState<ObservatoryTimelineEvent[]>(() =>
    STATE === "empty" ? [] : buildTimeline(),
  );
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [tick, setTick] = useState(0);
  const [running, setRunning] = useState(true);
  const [selected, setSelected] = useState<ObservatoryTaskRow | null>(null);

  const advance = useCallback(() => {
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
  }, [tasks]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(advance, TICK_MS);
    return () => clearInterval(timer);
  }, [advance, running]);

  const plan = useMemo(() => {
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
  }, [tasks]);

  const dagNodes = useMemo(() => buildDag(tasks), [tasks]);
  const criticalPathIds = useMemo(
    () => tasks.filter((task) => task.onCriticalPath).map((task) => task.code),
    [tasks],
  );
  const members = useMemo(() => (STATE === "empty" ? [] : buildSwarmMembers()), []);
  const stalled = useMemo(() => new Set(["scout"]), []);

  return (
    <div
      style={{
        minHeight: "100vh",
        padding: "1.5rem clamp(1rem, 4vw, 3rem) 4rem",
        display: "flex",
        flexDirection: "column",
        gap: "2rem",
        maxWidth: "1400px",
        margin: "0 auto",
      }}
    >
      <header style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
          <h1 style={{ margin: 0, fontSize: "1.35rem", letterSpacing: "-0.02em" }}>
            Observatory — live visual preview
          </h1>
          <span
            style={{
              fontSize: "0.65rem",
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              padding: "0.2rem 0.5rem",
              border: "1px solid var(--mw-border)",
              borderRadius: "999px",
              opacity: 0.75,
            }}
          >
            mock data · no server
          </span>
        </div>
        <p style={{ margin: 0, fontSize: "0.82rem", opacity: 0.65, maxWidth: "70ch" }}>
          Every two seconds one task advances, so the ticker, the change pulse and the lane counts all move.
          This is the layer that used to be invisible: the snapshot arrived, but nothing on screen reacted.
        </p>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="mw-ui-button mw-ui-button--sm"
            onClick={() => setRunning((value) => !value)}
          >
            {running ? "Pause simulation" : "Resume simulation"}
          </button>
          <button type="button" className="mw-ui-button mw-ui-button--sm" onClick={advance}>
            Advance one tick
          </button>
          <span style={{ fontSize: "0.75rem", opacity: 0.55, fontFamily: "var(--mw-font-mono)" }}>
            tick {tick} · {plan.pct}% done · {plan.frontier.length} ready
          </span>
        </div>
      </header>

      {show("ticker") && <Section title="Live ticker" note="newest event first, capped at five">
        <LiveTicker events={events} />
      </Section>}

      {show("flow") && <Section title="Flow board" note="ready → claimed → verifying → sealed, one column per stage">
        <FlowBoard plan={plan} changedTaskCodes={changed} onSelectTask={setSelected} />
        <p style={{ margin: 0, fontSize: "0.75rem", opacity: 0.55 }}>
          selected: {selected ? `${selected.code} — ${selected.title}` : "none"}
        </p>
      </Section>}

      {show("swarm") && <Section title="Swarm heartbeat" note="fresh breathes · warm is steady · stale fades">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(15rem, 1fr))",
            gap: "0.75rem",
          }}
        >
          {members.map((member) => (
            <WorkerCard
              key={member.name}
              member={member}
              stalled={stalled.has(member.name)}
              busy={false}
              onKill={() => undefined}
            />
          ))}
        </div>
      </Section>}

      {show("pulse") && <Section title="Change pulse and skeleton" note="600 ms outline on change · shimmer while loading">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))", gap: "0.75rem" }}>
          <ChangePulse changed={changed.size > 0}>
            <div className="obs-card" style={{ minHeight: "4rem", display: "grid", placeItems: "center" }}>
              <span style={{ fontSize: "0.8rem" }}>
                {changed.size > 0 ? `pulsed: ${[...changed].join(", ")}` : "waiting for a change"}
              </span>
            </div>
          </ChangePulse>
          <div className="obs-card" style={{ padding: 0 }}>
            <SkeletonRows rows={3} label="Loading observatory snapshot" />
          </div>
        </div>
      </Section>}

      {show("map") && <Section title="WorkGraph map" note="wheel to zoom · drag to pan · dashed edges are the critical path">
        <div
          style={{
            border: "1px solid var(--mw-border)",
            borderRadius: "4px",
            overflow: "hidden",
            maxWidth: "100%",
          }}
        >
          <WorkGraphMap
            planId="observatory-live-visual-v1"
            tasks={tasks}
            dagNodes={dagNodes}
            cycles={[]}
            criticalPathIds={criticalPathIds}
            selectedNode={selected}
            onSelectNode={setSelected}
            width={1100}
            height={620}
          />
        </div>
      </Section>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
