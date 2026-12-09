import { useT } from "../../i18n";
import { useMemo, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import { taskOsFetch } from "../../app-actions";
import type { ObservatoryPlanSnapshot, SwarmSnapshot } from "../../types";
import { SwarmThreads } from "../panels/SwarmThreads";
import { SwarmBlackboardForm } from "../swarm-view/SwarmBlackboardForm";
import { SwarmJobsPanel } from "../swarm-view/SwarmJobsPanel";
import { SwarmMeshPanel } from "../swarm-view/SwarmMeshPanel";
import { SwarmWorkerForm } from "../swarm-view/SwarmWorkerForm";
import {
  BoardContent,
  buildLogEntries,
  buildMemberColumns,
  LogConsolePanel,
  readErrorMessage,
  type PostAction,
} from "../swarm-view/helpers";
import "../../styles/swarm.css";

interface Props {
  readonly swarm: SwarmSnapshot;
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly onRefresh: () => void;
}

export function SwarmView({ swarm, plan, onRefresh }: Props) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [actionResult, setActionResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const stalled = useMemo(() => new Set(swarm.stalledMembers), [swarm.stalledMembers]);
  const columns = useMemo(() => buildMemberColumns(swarm, stalled), [swarm, stalled]);
  const logEntries = useMemo(() => buildLogEntries(swarm), [swarm]);

  const postAction: PostAction = async (label: string, url: string, payload?: Record<string, unknown>) => {
    setBusy(true);
    setActionResult(null);
    setActionError(null);
    try {
      const response = await taskOsFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload ? JSON.stringify(payload) : "{}",
      });
      const text = await response.text();
      if (!response.ok) {
        setActionError(t("swarm.actionFailed", { label, error: readErrorMessage(text, response.status) }));
        return;
      }
      setActionResult(t("swarm.actionSucceeded", { label }));
      onRefresh();
    } catch (error) {
      setActionError(
        t("swarm.actionFailed", {
          label,
          error: error instanceof Error ? error.message : t("swarm.networkError"),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const killWorker = (name: string) => {
    void postAction("Kill worker", "/api/swarm/kill", { name });
  };

  const description = t("swarm.headerDescription", {
    swarmId: swarm.session?.swarm_id ?? "default",
    head: swarm.head,
    threads: swarm.threads.length,
    stalled: swarm.stalledMembers.length,
  });

  return (
    <div className="obs-swarm-view" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <Panel
        title={swarm.session?.title ?? t("swarm.defaultTitle")}
        description={description}
        surface="default"
        frame="scuffed"
        actions={
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void postAction("Cek crayon bengong", "/api/swarm/monitor")}
            >{t("legacy.cekAnakBengong")}</Button>
            {!swarm.session && plan && (
              <Button
                size="xs"
                variant="default"
                disabled={busy}
                onClick={() => void postAction("Init swarm", "/api/swarm/title", {
                  title: plan.title,
                  planId: plan.planId,
                })}
              >{t("legacy.initPlanSwarm")}</Button>
            )}
          </div>
        }
      >
        {actionError && <div className="obs-swarm-action-error" role="alert">{actionError}</div>}
        {actionResult && <div className="obs-swarm-action-result" role="status">{actionResult}</div>}

        <SwarmWorkerForm plan={plan} busy={busy} onAction={postAction} />

        <BoardContent
          swarm={swarm}
          stalled={stalled}
          busy={busy}
          columns={columns}
          onKill={killWorker}
        />
      </Panel>

      <SwarmThreads swarm={swarm} />

      <Panel
        title={t("swarm.blackboardTitle", { count: swarm.messages.length, head: swarm.head })}
        description={t("legacy.sharedVendorNeutralBlackboardAcrossAll")}
        surface="default"
        frame="line"
      >
        <SwarmBlackboardForm busy={busy} onAction={postAction} />
        <LogConsolePanel swarm={swarm} entries={logEntries} />
      </Panel>

      <SwarmJobsPanel />

      <SwarmMeshPanel />
    </div>
  );
}
