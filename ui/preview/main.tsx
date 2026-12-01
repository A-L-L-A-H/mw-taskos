import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../src/styles.css";
import { ChangePulse, SkeletonRows } from "../src/components/ChangePulse";
import { FlowBoard } from "../src/components/views/FlowBoard";
import { LiveTicker } from "../src/components/views/LiveTicker";
import { WorkGraphMap } from "../src/components/WorkGraphMap";
import { WorkerCard } from "../src/components/swarm-view/helpers";
import type { ObservatoryTaskRow, ObservatoryTimelineEvent } from "../src/types";
import { usePreview } from "./usePreview";

const ONLY = new URLSearchParams(window.location.search).get("only");
const show = (id: string) => ONLY === null || ONLY === id;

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

function TickerSection({ events }: { events: readonly ObservatoryTimelineEvent[] }) {
  if (!show("ticker")) return null;
  return (
    <Section title="Live ticker" note="newest event first, capped at five">
      <LiveTicker events={events} />
    </Section>
  );
}

function FlowSection({
  plan,
  changed,
  onSelectTask,
}: {
  plan: unknown;
  changed: ReadonlySet<string>;
  onSelectTask: (task: ObservatoryTaskRow) => void;
}) {
  if (!show("flow")) return null;
  const selected: ObservatoryTaskRow | null = null;
  return (
    <Section title="Flow board" note="ready → claimed → verifying → sealed, one column per stage">
      <FlowBoard plan={plan as any} changedTaskCodes={changed} onSelectTask={onSelectTask} />
      <p style={{ margin: 0, fontSize: "0.75rem", opacity: 0.55 }}>
        selected: {selected ? `${selected.code} — ${selected.title}` : "none"}
      </p>
    </Section>
  );
}

function SwarmSection({ members, stalled }: { members: readonly unknown[]; stalled: ReadonlySet<string> }) {
  if (!show("swarm")) return null;
  return (
    <Section title="Swarm heartbeat" note="fresh breathes · warm is steady · stale fades">
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(15rem, 1fr))",
          gap: "0.75rem",
        }}
      >
        {members.map((member) => (
          <WorkerCard
            key={(member as { name: string }).name}
            member={member as never}
            stalled={stalled.has((member as { name: string }).name)}
            busy={false}
            onKill={() => undefined}
          />
        ))}
      </div>
    </Section>
  );
}

function PulseSection({ changed }: { changed: ReadonlySet<string> }) {
  if (!show("pulse")) return null;
  return (
    <Section title="Change pulse and skeleton" note="600 ms outline on change · shimmer while loading">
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
    </Section>
  );
}

function MapSection({
  tasks,
  dagNodes,
  criticalPathIds,
  selected,
  onSelectNode,
}: {
  tasks: readonly ObservatoryTaskRow[];
  dagNodes: readonly unknown[];
  criticalPathIds: readonly string[];
  selected: ObservatoryTaskRow | null;
  onSelectNode: (node: ObservatoryTaskRow) => void;
}) {
  if (!show("map")) return null;
  return (
    <Section title="WorkGraph map" note="wheel to zoom · drag to pan · dashed edges are the critical path">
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
          onSelectNode={onSelectNode}
          width={1100}
          height={620}
        />
      </div>
    </Section>
  );
}

function PreviewHeader({
  running,
  tick,
  plan,
  toggleRunning,
  advance,
}: {
  readonly running: boolean;
  readonly tick: number;
  readonly plan: unknown;
  readonly toggleRunning: () => void;
  readonly advance: () => void;
}) {
  return (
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
        <button type="button" className="mw-ui-button mw-ui-button--sm" onClick={toggleRunning}>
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
  );
}

function PreviewShell({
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
}: ReturnType<typeof usePreview>) {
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
      <PreviewHeader running={running} tick={tick} plan={plan} toggleRunning={toggleRunning} advance={advance} />

      <TickerSection events={events} />
      <FlowSection plan={plan as any} changed={changed} onSelectTask={setSelected} />
      <SwarmSection members={members} stalled={stalled} />
      <PulseSection changed={changed} />
      <MapSection
        tasks={tasks}
        dagNodes={dagNodes}
        criticalPathIds={criticalPathIds}
        selected={selected}
        onSelectNode={setSelected}
      />
    </div>
  );
}

export function Preview() {
  return <PreviewShell {...usePreview()} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
