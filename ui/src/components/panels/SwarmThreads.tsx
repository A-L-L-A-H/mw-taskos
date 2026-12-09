import { useT } from "../../i18n";
import { useMemo } from "react";
import { Accordion } from "@moonwitness/ui/components/accordion";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import type { SwarmSnapshot } from "../../types";
import { buildThreadViews, toLogEntries } from "../swarm-helpers";
import { SwarmThreadRow } from "./SwarmThreadRow";
import "../../styles/swarm.css";

interface Props {
  readonly swarm: SwarmSnapshot;
}

export function SwarmThreads({ swarm }: Props) {
  const t = useT();
  const views = useMemo(() => buildThreadViews(swarm), [swarm]);
  const stalled = new Set(swarm.stalledMembers);

  if (swarm.threads.length === 0) {
    return (
      <EmptyState
        title={t("legacy.noSwarmThreadsRegistered")}
        description={
          "Threads appear when `plan-taskos swarm thread` is used. " +
          "Members and blackboard messages remain visible in Swarm View."
        }
        headingLevel={3}
      />
    );
  }

  return (
    <section className="obs-swarm-threads" aria-label={t("legacy.swarmThreads")}>
      <div className="obs-card-meta" style={{ marginBottom: "0.75rem" }}>
        {views.length} thread{views.length === 1 ? "" : "s"} · {swarm.members.length} member
        {swarm.members.length === 1 ? "" : "s"} · head #{swarm.head}
      </div>
      <Accordion type="multiple" defaultValue={views.slice(0, 1).map((view) => view.thread.thread_id)}>
        {views.map((view) => (
          <SwarmThreadRow
            key={view.thread.thread_id}
            threadId={view.thread.thread_id}
            title={view.thread.title}
            status={view.thread.status}
            goal={view.thread.goal}
            membersJson={view.thread.members_json}
            swarmId={view.thread.swarm_id}
            updatedAt={view.thread.updated_at}
            memberCount={view.names.length}
            members={view.members}
            messages={view.messages}
            stalled={stalled}
            entries={toLogEntries(view)}
          />
        ))}
      </Accordion>
    </section>
  );
}
