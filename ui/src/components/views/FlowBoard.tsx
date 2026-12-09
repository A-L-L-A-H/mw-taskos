import { useT } from "../../i18n";
import { useMemo, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import kidYellowUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/kid-crayon-yellow.webp";
import kidCyanUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/kid-crayon-cyan.webp";
import mascotBuGuruUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/mascot-bu-guru.webp";
import stampBintangUrl from "@moonwitness/assets/illustrations/crayon-pack/stickers/stamp-bintang-100.webp";
import stickerDalamGarisUrl from "@moonwitness/assets/illustrations/crayon-pack/stickers/sticker-dalam-garis.webp";
import type { ObservatoryPlanSnapshot, ObservatoryTaskRow, SchedulerStatus } from "../../types";
import "../../styles/flow-board.css";
import { buildLanes, laneOf, type FlowLane, type FlowLaneId } from "../../lib/flowLanes";
import { ALL_VALUE } from "../observatory-shell/constants";
import { VirtualizedWindow } from "../VirtualizedWindow";

export { buildLanes, laneOf };
export type { FlowLane, FlowLaneId };

export interface FlowBoardProps {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly plans?: readonly ObservatoryPlanSnapshot[];
  readonly selectedPlan?: string;
  readonly onSelectPlan?: (planId: string) => void;
  readonly availableGithubAccounts?: readonly string[];
  readonly selectedGithubAccount?: string;
  readonly onSelectGithubAccount?: (account: string) => void;
  readonly conflictCount?: number;
  readonly workspaceCount?: number;
  readonly schedulerStatus?: SchedulerStatus | null;
  readonly schedulerBusy?: boolean;
  readonly onTriggerSchedulerSync?: () => void;
  readonly mode?: "federated" | "single";
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}

type SourceFilter = "all" | "taskos" | "github" | "conflicts";

function laneMascot(laneId: FlowLaneId): string {
  if (laneId === "ready") return kidYellowUrl;
  if (laneId === "claimed") return kidCyanUrl;
  if (laneId === "verifying") return mascotBuGuruUrl;
  return stampBintangUrl;
}

function previewText(task: ObservatoryTaskRow): string | null {
  if (task.githubLabels && task.githubLabels.length > 0) {
    return `Labels: ${task.githubLabels.join(", ")}`;
  }
  if (task.acceptanceCriteria.length > 0) {
    return task.acceptanceCriteria[0] ?? null;
  }
  if (task.ownerFiles.length > 0) {
    return task.ownerFiles.slice(0, 2).join(", ");
  }
  return null;
}

function FlowCard({ laneId, task, changed, blocked, onSelect }: {
  readonly laneId: FlowLaneId;
  readonly task: ObservatoryTaskRow;
  readonly changed: boolean;
  readonly blocked: boolean;
  readonly onSelect?: (task: ObservatoryTaskRow) => void;
}) {
  const t = useT();
  const isGithub = task.source === "github";
  const preview = previewText(task);
  return (
    <button
      type="button"
      key={task.urn}
      className="obs-flow-card"
      data-lane={laneId}
      data-changed={changed ? "true" : "false"}
      data-blocked={blocked ? "true" : "false"}
      onClick={() => onSelect?.(task)}
    >
      <span className="obs-flow-card-head">
        <span className="obs-flow-card-id-group">
          <span className="obs-flow-card-code">{task.code}</span>
          <span className="obs-source-pill" data-source={isGithub ? "github" : "taskos"}>
            {isGithub ? "GH" : "PLAN"}
          </span>
        </span>
        <span className="obs-flow-card-wave" title={task.workspaceName ?? task.waveId}>
          {task.githubRepo ?? task.workspaceName ?? task.waveId}
        </span>
      </span>

      <span className="obs-flow-card-title">{task.title}</span>

      {preview && <span className="obs-flow-card-preview">{preview}</span>}

      <span className="obs-flow-card-chips">
        <span className="obs-chip-tag">{task.status}</span>
        <span className="obs-chip-tag">{task.risk}</span>
        <span className="obs-chip-tag">{task.tier}</span>
        {task.ownerFiles.length > 0 && !isGithub && (
          <span className="obs-chip-tag">{task.ownerFiles.length} file</span>
        )}
        {task.dependsOn.length > 0 && (
          <span className="obs-chip-tag">{task.dependsOn.length} dep</span>
        )}
        {task.attempts > 0 && <span className="obs-chip-tag">coba-{task.attempts}</span>}
        {task.githubAccount && (
          <span className="obs-chip-tag" data-tone="account">
            @{task.githubAccount}
          </span>
        )}
        {task.hasConflict && (
          <span className="obs-chip-tag" data-tone="warn">
            konflik
          </span>
        )}
        {task.githubUrl && (
          <a
            href={task.githubUrl}
            target="_blank"
            rel="noreferrer"
            className="obs-gh-link"
            onClick={(e) => e.stopPropagation()}
            title={t("legacy.bukaIssueDiGithub")}
          >
            Issue ↗
          </a>
        )}
      </span>
    </button>
  );
}

function LaneBody({ lane, changedTaskCodes, onSelectTask }: {
  readonly lane: FlowLane;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}) {
  const t = useT();
  if (lane.tasks.length === 0) {
    return (
      <div className="obs-flow-empty-box">
        <img src={stickerDalamGarisUrl} alt={t("legacy.rapiDalamGaris")} />
        <p className="obs-flow-empty">Kosong kinclong — mewarnai rapi</p>
      </div>
    );
  }
  return (
    <VirtualizedWindow
      items={lane.tasks}
      itemHeight={128}
      maxHeight={560}
      threshold={32}
      overscan={4}
      ariaLabel={`${lane.title} tasks`}
      getKey={(task) => task.urn}
      renderItem={(task) => {
        const blocked = task.status === "blocked";
        const changed = changedTaskCodes?.has(task.code) ?? false;
        return (
          <FlowCard
            laneId={lane.id}
            task={task}
            changed={changed}
            blocked={blocked}
            onSelect={onSelectTask}
          />
        );
      }}
    />
  );
}

function Lane({ lane, changedTaskCodes, onSelectTask }: {
  readonly lane: FlowLane;
  readonly changedTaskCodes?: ReadonlySet<string>;
  readonly onSelectTask?: (task: ObservatoryTaskRow) => void;
}) {
  const t = useT();
  const id = lane.id;
  const title = lane.title;
  const count = lane.tasks.length;
  return (
    <section className="obs-flow-lane" key={id} data-lane={id} role="listitem">
      <header className="obs-flow-lane-head">
        <span className="obs-flow-lane-title" style={{ display: "inline-flex", alignItems: "center", gap: "0.42rem" }}>
          <img src={laneMascot(id)} alt={title} className="obs-flow-lane-mascot" />
          {title}
        </span>
        <span className="obs-flow-lane-count">{count}</span>
      </header>
      <div className="obs-flow-lane-body">
        <LaneBody
          lane={lane}
          changedTaskCodes={changedTaskCodes}
          onSelectTask={onSelectTask}
        />
      </div>
    </section>
  );
}

export function FlowBoard({
  plan,
  plans = [],
  selectedPlan = ALL_VALUE,
  onSelectPlan,
  availableGithubAccounts = [],
  selectedGithubAccount = ALL_VALUE,
  onSelectGithubAccount,
  conflictCount = 0,
  workspaceCount = 0,
  schedulerStatus,
  schedulerBusy = false,
  onTriggerSchedulerSync,
  mode,
  changedTaskCodes,
  onSelectTask,
}: FlowBoardProps) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");

  const rawTasks = plan?.tasks ?? [];
  const githubIssueCount = useMemo(
    () => rawTasks.filter((t) => t.source === "github").length,
    [rawTasks],
  );
  const localTaskCount = rawTasks.length - githubIssueCount;

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawTasks.filter((task) => {
      const isGh = task.source === "github";
      if (sourceFilter === "github" && !isGh) return false;
      if (sourceFilter === "taskos" && isGh) return false;
      if (sourceFilter === "conflicts" && !task.hasConflict) return false;
      if (!q) return true;
      const hay = [
        task.code,
        task.title,
        task.planId,
        task.waveId,
        task.workspaceName ?? "",
        task.githubRepo ?? "",
        task.githubAccount ?? "",
        ...(task.githubLabels ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rawTasks, search, sourceFilter]);

  const lanes = useMemo(() => buildLanes(filteredTasks), [filteredTasks]);
  const nextRunText = schedulerStatus?.nextRunAt ? `${schedulerStatus.nextRunAt.slice(11, 16)}Z` : "—";

  return (
    <div className="obs-flow-wrap">
      <section className="obs-chalkboard-banner" aria-label={t("legacy.papanTulisCloudSync")}>
        <div className="obs-chalkboard-hero">
          <img src={mascotBuGuruUrl} alt={t("legacy.buGuruTaskos")} className="obs-chalkboard-avatar" />
          <div>
            <h2 className="obs-chalkboard-title">
              Papan Tulis &amp; Buku Gambar ({mode === "federated" ? "Mode Gabungan Host + GitHub" : "Workspace Aktif"})
            </h2>
            <p className="obs-chalkboard-sub">
              {plans.length} Buku Gambar · {workspaceCount || 1} Kelas/Repo · {localTaskCount} Task Lokal ·{" "}
              {githubIssueCount} GitHub Issues · {conflictCount} Konflik URN
            </p>
          </div>
        </div>

        <div className="obs-cloud-sync-box">
          <div className="obs-cloud-sync-meta">
            <strong>
              Cloud Scheduler {schedulerStatus?.enabled ? "AKTIF (15m)" : "NONAKTIF"} · bukugambarlangit-worker
            </strong>
            <span>
              Run #{schedulerStatus?.runs ?? 0} · Sync: {schedulerStatus?.lastSyncedTasks ?? rawTasks.length} task ·
              Next: {nextRunText}
            </span>
          </div>
          {onTriggerSchedulerSync && (
            <Button
              size="sm"
              variant="default"
              disabled={schedulerBusy || schedulerStatus?.running}
              onClick={onTriggerSchedulerSync}
            >
              {schedulerBusy || schedulerStatus?.running ? "Lagi Sync..." : "Sync Cloud"}
            </Button>
          )}
        </div>
      </section>

      <div className="obs-filter-bar" aria-label={t("legacy.filterPapanTulis")}>
        <div className="obs-filter-group">
          <input
            type="search"
            className="obs-search-input"
            aria-label={t("legacy.cariTaskAtauIssue")}
            placeholder={t("legacy.cariKodeJudulRepoIssue")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            type="button"
            className="obs-chip"
            data-active={sourceFilter === "all" ? "true" : "false"}
            onClick={() => setSourceFilter("all")}
          >
            Semua ({rawTasks.length})
          </button>
          <button
            type="button"
            className="obs-chip"
            data-active={sourceFilter === "taskos" ? "true" : "false"}
            onClick={() => setSourceFilter("taskos")}
          >
            Buku .plan ({localTaskCount})
          </button>
          <button
            type="button"
            className="obs-chip"
            data-active={sourceFilter === "github" ? "true" : "false"}
            onClick={() => setSourceFilter("github")}
          >
            GitHub Issues ({githubIssueCount})
          </button>
          {conflictCount > 0 && (
            <button
              type="button"
              className="obs-chip"
              data-active={sourceFilter === "conflicts" ? "true" : "false"}
              onClick={() => setSourceFilter("conflicts")}
            >
              Konflik ({conflictCount})
            </button>
          )}
        </div>

        {availableGithubAccounts.length > 0 && onSelectGithubAccount && (
          <div className="obs-filter-group" aria-label={t("legacy.filterAkunGithub")}>
            <button
              type="button"
              className="obs-chip"
              data-active={selectedGithubAccount === ALL_VALUE ? "true" : "false"}
              onClick={() => onSelectGithubAccount(ALL_VALUE)}
            >{t("legacy.semuaAkun")}</button>
            {availableGithubAccounts.map((acc) => (
              <button
                key={acc}
                type="button"
                className="obs-chip"
                data-active={selectedGithubAccount === acc ? "true" : "false"}
                onClick={() => onSelectGithubAccount(selectedGithubAccount === acc ? ALL_VALUE : acc)}
              >
                @{acc}
              </button>
            ))}
          </div>
        )}
      </div>

      {plans.length > 1 && onSelectPlan && (
        <div className="obs-book-shelf" aria-label={t("legacy.rakBukuGambar")}>
          <button
            type="button"
            className="obs-book-pill"
            data-active={selectedPlan === ALL_VALUE ? "true" : "false"}
            onClick={() => onSelectPlan(ALL_VALUE)}
          >
            <span className="obs-book-pill-head">
              <span>{t("legacy.semuaBuku")}</span>
              <span>{plans.length} buku</span>
            </span>
            <span className="obs-book-pill-title">Gabungan Semua Kelas &amp; GitHub</span>
            <span className="obs-book-pill-bar">
              <span style={{ width: `${plan?.pct ?? 0}%` }} />
            </span>
          </button>
          {plans.map((p) => (
            <button
              key={p.planId}
              type="button"
              className="obs-book-pill"
              data-source={p.source ?? "taskos"}
              data-pct={p.pct}
              data-active={selectedPlan === p.planId ? "true" : "false"}
              onClick={() => onSelectPlan(selectedPlan === p.planId ? ALL_VALUE : p.planId)}
              title={`${p.title} (${p.done}/${p.total})`}
            >
              <span className="obs-book-pill-head">
                <span>{p.source === "github" ? "GITHUB" : p.workspaceName ?? "PLAN"}</span>
                <span>
                  {p.done}/{p.total} ({p.pct}%)
                </span>
              </span>
              <span className="obs-book-pill-title">{p.title}</span>
              <span className="obs-book-pill-bar">
                <span style={{ width: `${p.pct}%` }} />
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="obs-flow-board" role="list" aria-label={t("legacy.taskFlowBoard")}>
        {lanes.map((lane) => (
          <Lane
            key={lane.id}
            lane={lane}
            changedTaskCodes={changedTaskCodes}
            onSelectTask={onSelectTask}
          />
        ))}
      </div>
    </div>
  );
}
