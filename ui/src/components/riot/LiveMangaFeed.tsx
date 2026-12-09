import { useMemo, useState } from "react";
import type { ObservatorySnapshot } from "../../types";
import { buildMangaFeedItems } from "./riot-graph";
import type { RiotClashEntry } from "./riot-types";
import { useT } from "../../i18n";

export interface LiveMangaFeedProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly clashLogs: readonly RiotClashEntry[];
  readonly avatarUrl: string;
  readonly nodeFilter: string | null;
  readonly onClearNodeFilter: () => void;
  readonly onInspectTaskCode?: (taskCode: string) => void;
}

const FILTER_CYCLE: readonly ("all" | "agent" | "swarm" | "timeline")[] = [
  "all",
  "agent",
  "swarm",
  "timeline",
];

function relativeAge(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (Number.isNaN(diffSec)) return "now";
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return `${Math.floor(diffSec / 3600)}h ago`;
}

export function LiveMangaFeed({
  snapshot,
  clashLogs,
  avatarUrl,
  nodeFilter,
  onClearNodeFilter,
  onInspectTaskCode,
}: LiveMangaFeedProps) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [kindIdx, setKindIdx] = useState(0);
  const filterKind = FILTER_CYCLE[kindIdx % FILTER_CYCLE.length] ?? "all";
  const effectiveQuery = nodeFilter ? `${nodeFilter} ${search}`.trim() : search;

  const items = useMemo(
    () => buildMangaFeedItems(snapshot, clashLogs, effectiveQuery, filterKind),
    [snapshot, clashLogs, effectiveQuery, filterKind],
  );

  const activeStageCount =
    (snapshot?.agentSessions?.length ?? 0) +
    (snapshot?.swarm.members ?? []).filter((m) => m.state !== "killed").length;

  return (
    <aside className="riot-feed-panel" aria-label={t("legacy.liveMangaFeed")}>
      <div className="riot-feed-header">
        <img src={avatarUrl} alt={t("riot.feedAvatarAlt")} className="riot-feed-avatar" />
        <div>
          <div className="riot-feed-title">{t("riot.feedTitle")}</div>
          <div className="riot-feed-sub">{t("riot.crayonsActive", { count: activeStageCount })}</div>
        </div>
      </div>

      <div className="riot-feed-controls">
        <input
          type="text"
          className="riot-feed-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("legacy.cariCelotehanAktivitas")}
          aria-label={t("legacy.cariCelotehanAtauAktivitasKelas")}
        />
        <button
          type="button"
          className="riot-btn"
          data-active={filterKind !== "all"}
          onClick={() => setKindIdx((i) => (i + 1) % FILTER_CYCLE.length)}
          title={t("legacy.cycleFeedCategory")}
        >
          {filterKind.toUpperCase()}
        </button>
      </div>

      {nodeFilter ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0.28rem 0.5rem",
            background: "rgba(0, 240, 255, 0.12)",
            borderBottom: "1px solid #1e293b",
            fontFamily: "var(--mw-font-mono, monospace)",
            fontSize: "0.66rem",
          }}
        >
          <span>FOCUS: {nodeFilter}</span>
          <button
            type="button"
            className="riot-feed-task-btn"
            style={{ marginTop: 0 }}
            onClick={onClearNodeFilter}
          >
            CLEAR
          </button>
        </div>
      ) : null}

      <div className="riot-feed-list">
        {items.length === 0 ? (
          <div
            style={{
              padding: "1.2rem 0.6rem",
              textAlign: "center",
              fontFamily: "var(--mw-font-mono, monospace)",
              fontSize: "0.72rem",
              color: "#94a3b8",
            }}
          >
            {t("riot.classQuiet")}
          </div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="riot-feed-card" data-accent={item.accent}>
              <div className="riot-feed-card-top">
                <span className="riot-feed-agent">{item.agent}</span>
                <span className="riot-feed-time">{relativeAge(item.at)}</span>
              </div>
              <div className="riot-feed-headline">{item.headline}</div>
              <div className="riot-feed-detail">{item.detail}</div>
              {item.taskCode && onInspectTaskCode ? (
                <button
                  type="button"
                  className="riot-feed-task-btn"
                  onClick={() => onInspectTaskCode(item.taskCode!)}
                >
                  INTIP {item.taskCode}
                </button>
              ) : null}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
