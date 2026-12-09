import { useT } from "../../i18n";
import type {
  AiProviderStatus,
  ObservatoryPlanSnapshot,
  ObservatorySnapshot,
} from "../../types";
import type { SseState, TabId } from "../observatory-shell/constants";
import type { RiotBackdrop, RiotLayoutMode, RiotSceneGraph } from "./riot-types";

export interface RiotHudProps {
  readonly snapshot: ObservatorySnapshot | null;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly graph: RiotSceneGraph;
  readonly aiStatus: AiProviderStatus | null;
  readonly sseState: SseState;
  readonly combo: number;
  readonly backdrop: RiotBackdrop;
  readonly layout: RiotLayoutMode;
  readonly riotFx: boolean;
  readonly camOn: boolean;
  readonly sfxOn: boolean;
  readonly beatOn: boolean;
  readonly vhsOn: boolean;
  readonly expanded: boolean;
  readonly onBackdropChange: (b: RiotBackdrop) => void;
  readonly onLayoutChange: (l: RiotLayoutMode) => void;
  readonly onToggleRiotFx: () => void;
  readonly onToggleCam: () => void;
  readonly onToggleSfx: () => void;
  readonly onToggleBeat: () => void;
  readonly onToggleVhs: () => void;
  readonly onToggleExpand: () => void;
  readonly onClash: () => void;
  readonly onFit: () => void;
  readonly onNavigateTab: (tab: TabId) => void;
}

const BACKDROPS: readonly { id: RiotBackdrop; label: string }[] = [
  { id: "classroom", label: "KELAS TK" },
  { id: "sketchbook", label: "BUKU GAMBAR" },
  { id: "playground", label: "TAMAN BERMAIN" },
  { id: "exhibition", label: "PAMERAN RIOT" },
];

const LAYOUTS: readonly { id: RiotLayoutMode; label: string }[] = [
  { id: "war", label: "WAR" },
  { id: "stage", label: "STAGE" },
  { id: "beams", label: "BEAMS" },
  { id: "orbit", label: "ORBIT" },
  { id: "lanes", label: "LANES" },
];

export function RiotTopHud(props: {
  readonly snapshot: ObservatorySnapshot | null;
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly graph: RiotSceneGraph;
  readonly aiStatus: AiProviderStatus | null;
  readonly sseState: SseState;
  readonly combo: number;
}) {
  const t = useT();
  const { snapshot, activePlan, graph, aiStatus, sseState, combo } = props;
  const done = graph.bossDone;
  const total = graph.bossTotal;
  const bossRemain = graph.bossHpRemainingPct;
  const readyCount = activePlan?.frontier.length ?? snapshot?.health.readyTasks ?? 0;
  const nextCode = snapshot?.nextAction?.taskCode;
  const services = snapshot?.services ?? [];
  const onlineServices = services.filter((s) => s.online).length;
  const avgLatency =
    onlineServices > 0
      ? Math.round(
          services.filter((s) => s.online).reduce((acc, s) => acc + s.latencyMs, 0) / onlineServices,
        )
      : 0;
  const dirtyTotal = (snapshot?.repos ?? []).reduce((acc, r) => acc + r.dirtyCount, 0);
  const topAgents = (snapshot?.agentSessions ?? []).slice(0, 3).map((s) => s.agentName);

  return (
    <div className="riot-hud-top">
      <div className="riot-hud-brand">
        <div className="riot-hud-brand-row">
          <span className="riot-on-air">{t("legacy.onAir")}</span>
          <span className="riot-brand-title">TASKOS // 24 CRAYON</span>
          <span className="riot-brand-sub">{t("legacy.pameranKelasRiot")}</span>
        </div>
        <div className="riot-chip-row">
          <span className="riot-chip riot-chip-lime">
            SSE {sseState.toUpperCase()}
          </span>
          <span className="riot-chip">
            {done}/{total} · {dirtyTotal} dirty
          </span>
          <span className="riot-chip riot-chip-yellow">FS-LIVE</span>
          {aiStatus?.baseUrl ? (
            <span className="riot-chip riot-chip-cyan">
              MAGPIE {aiStatus.online ? `${aiStatus.latencyMs}ms` : "IDLE"}
            </span>
          ) : null}
          {snapshot?.repoRoot ? (
            <span className="riot-chip">{snapshot.repoRoot}</span>
          ) : null}
        </div>
      </div>

      <div className="riot-hud-stat">
        <div className="riot-hud-stat-head">
          <span className="riot-stat-label">SISA GAMBAR (BOSS HP)</span>
          <span className="riot-stat-value" style={{ color: "#ff2a85" }}>
            {bossRemain}%
          </span>
        </div>
        <div className="riot-bar-track">
          <div
            className="riot-bar-fill"
            style={{ width: `${bossRemain}%`, background: "linear-gradient(90deg, #ff2a85, #ffe600)" }}
          />
        </div>
        <div className="riot-stat-meta">
          {readyCount} siap · {nextCode ? `LANJUT: ${nextCode}` : `${done}/${total} stempel`}
        </div>
      </div>

      <div className="riot-hud-stat">
        <div className="riot-hud-stat-head">
          <span className="riot-stat-label">{t("legacy.crayonAktif")}</span>
          <span className="riot-stat-value" style={{ color: "#00f0ff" }}>
            {graph.squadLive}/{Math.max(1, graph.squadTotal)}
          </span>
        </div>
        <div className="riot-bar-track">
          <div
            className="riot-bar-fill"
            style={{
              width: `${Math.min(100, Math.round((graph.squadLive / Math.max(1, graph.squadTotal)) * 100))}%`,
              background: "#00f0ff",
            }}
          />
        </div>
        <div className="riot-stat-meta">
          {topAgents.length > 0 ? topAgents.join(" · ") : "Absen kotak crayon..."}
        </div>
      </div>

      <div className="riot-hud-stat">
        <div className="riot-hud-stat-head">
          <span className="riot-stat-label">{t("legacy.mesinKelas")}</span>
          <span className="riot-stat-value" style={{ color: "#7cff4d" }}>
            {onlineServices}/{Math.max(1, services.length)} SVC
          </span>
        </div>
        <div className="riot-bar-track">
          <div
            className="riot-bar-fill"
            style={{
              width: `${services.length > 0 ? Math.round((onlineServices / services.length) * 100) : 0}%`,
              background: "#7cff4d",
            }}
          />
        </div>
        <div className="riot-stat-meta">
          {avgLatency > 0 ? `${avgLatency}ms avg · ` : ""}proofs {snapshot?.health.proofCount ?? 0}
        </div>
      </div>

      <div className="riot-combo-badge" title={t("legacy.clickClashOrBeamsToRaise")}>
        <span className="riot-combo-num">x{combo}</span>
        <span className="riot-combo-sub">COMBO</span>
      </div>
    </div>
  );
}

export function RiotToolbar(props: RiotHudProps) {
  const t = useT();
  const {
    backdrop,
    layout,
    riotFx,
    camOn,
    sfxOn,
    beatOn,
    expanded,
    onBackdropChange,
    onLayoutChange,
    onToggleRiotFx,
    onToggleCam,
    onToggleSfx,
    onToggleBeat,
    onToggleExpand,
    onClash,
    onFit,
  } = props;

  return (
    <div className="riot-toolbar" role="toolbar" aria-label={t("legacy.activityViewControls")}>
      <div className="riot-btn-group">
        {BACKDROPS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="riot-btn"
            data-active={backdrop === item.id}
            onClick={() => onBackdropChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="riot-btn-group">
        {LAYOUTS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="riot-btn"
            data-active={layout === item.id}
            onClick={() => onLayoutChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="riot-btn-group">
        <button
          type="button"
          className="riot-btn"
          data-tone="riot"
          data-active={riotFx}
          onClick={onToggleRiotFx}
        >
          RIOT
        </button>
        <button
          type="button"
          className="riot-btn"
          data-active={camOn}
          onClick={onToggleCam}
        >
          CAM
        </button>
        <button
          type="button"
          className="riot-btn"
          data-tone="yellow"
          data-active={sfxOn}
          onClick={onToggleSfx}
        >
          SFX
        </button>
        <button
          type="button"
          className="riot-btn"
          data-active={beatOn}
          onClick={onToggleBeat}
        >
          {beatOn ? "BEAT ON" : "BEAT OFF"}
        </button>
        <button
          type="button"
          className="riot-btn riot-btn-clash"
          onClick={onClash}
          title={t("legacy.bunyikanBelPameranAllOutAttack")}
        >
          CLASH!!
        </button>
        <button type="button" className="riot-btn" onClick={onFit}>
          FIT
        </button>
        <button
          type="button"
          className="riot-btn"
          data-tone="yellow"
          data-active={expanded}
          onClick={onToggleExpand}
        >
          {expanded ? "EXIT" : "EXPAND"}
        </button>
      </div>
    </div>
  );
}

export function RiotBottomDock(props: {
  readonly activePlan: ObservatoryPlanSnapshot | undefined;
  readonly graph: RiotSceneGraph;
  readonly vhsOn: boolean;
  readonly onToggleVhs: () => void;
  readonly onNavigateTab: (tab: TabId) => void;
}) {
  const { activePlan, graph, vhsOn, onToggleVhs, onNavigateTab } = props;
  const dockLinks: readonly { num: string; label: string; badge?: string; tab?: TabId }[] = [
    { num: "1", label: "PAMERAN", badge: `${graph.nodes.length}` },
    { num: "2", label: "WORKBOARD", badge: `${graph.bossDone}/${graph.bossTotal}`, tab: "command" },
    { num: "3", label: "FLOW STUDIO", tab: "flow" },
    { num: "4", label: "FLEET", badge: `${graph.squadTotal}`, tab: "swarm" },
    { num: "5", label: "LEASES", badge: `${graph.squadLive}`, tab: "operations" },
    { num: "6", label: "PROOFS", tab: "reconciliation" },
  ];

  return (
    <div className="riot-dock">
      <div className="riot-dock-tabs">
        {dockLinks.map((item) => (
          <button
            key={item.num}
            type="button"
            className="riot-dock-item"
            data-active={!item.tab}
            onClick={() => {
              if (item.tab) onNavigateTab(item.tab);
            }}
          >
            <span className="riot-dock-num">{item.num}</span>
            <span>{item.label}</span>
            {item.badge ? <span style={{ color: "#00f0ff" }}>{item.badge}</span> : null}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
        <span className="riot-chip">{activePlan?.planId ?? "all-plans"}</span>
        <button
          type="button"
          className="riot-btn"
          data-tone="yellow"
          data-active={vhsOn}
          onClick={onToggleVhs}
        >
          VHS
        </button>
      </div>
    </div>
  );
}
