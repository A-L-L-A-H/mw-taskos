import { AppearanceMenu } from "@moonwitness/ui/components/appearance-menu";
import { Button } from "@moonwitness/ui/components/button";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { AiProviderStatus, WorkspaceRegistryEntry, ObservatoryPlanSnapshot } from "../../types";
import { useI18n } from "../../i18n";
import { ALL_VALUE, type SseState, type SkinDensity, type ThemeMode } from "./constants";
import { LanguageSwitcher } from "./LanguageSwitcher";

interface Controls {
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly allPlansAggregate: ObservatoryPlanSnapshot | undefined;
  readonly selectedWorkspace: string;
  readonly selectedPlan: string;
  readonly busy: boolean;
  readonly sseState: SseState;
  readonly aiStatus: AiProviderStatus | null;
  readonly mode: ThemeMode;
  readonly density: SkinDensity;
  readonly doodlebook?: boolean;
}

interface Actions {
  readonly onWorkspaceChange: (value: string) => void;
  readonly onPlanChange: (value: string) => void;
  readonly onScanOs: () => void;
  readonly onReindex: () => void;
  readonly onModeChange: (mode: ThemeMode) => void;
  readonly onDensityChange: (density: SkinDensity) => void;
  readonly onDoodlebookChange?: (enabled: boolean) => void;
}

interface Props {
  readonly controls: Controls;
  readonly actions: Actions;
}

const STATUS_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  marginRight: "1rem",
  paddingRight: "1rem",
  borderRight: "2px dashed var(--mw-border-subtle)",
} as const;

const GROUP_LABEL_STYLE = {
  fontFamily: "var(--mw-font-mono, monospace)",
  fontSize: "var(--riot-font-size-cap, 0.75rem)",
  letterSpacing: "var(--riot-letter-spacing-cap, 0.08em)",
  textTransform: "uppercase",
  color: "var(--riot-fg-soft)",
  marginRight: "0.15rem",
} as const;

function connectionVariant(sseState: SseState) {
  if (sseState === "live") return "live";
  if (sseState === "reconnecting") return "reconnecting";
  return "offline";
}

function allLabelText(allPlansAggregate: ObservatoryPlanSnapshot | undefined) {
  if (allPlansAggregate) {
    return `${allPlansAggregate.done}/${allPlansAggregate.total}`;
  }
  return "0/0";
}

function ConnectionRow({ sseState, aiStatus }: { sseState: SseState; aiStatus: AiProviderStatus | null }) {
  const { t } = useI18n();
  const pulse = sseState === "live" || sseState === "reconnecting";
  const label =
    sseState === "live"
      ? t("header.connection.live")
      : sseState === "reconnecting"
        ? t("header.connection.reconnecting")
        : t("header.connection.offline");
  return (
    <div style={STATUS_STYLE}>
      <StatusPill variant={connectionVariant(sseState)} size="sm" pulse={pulse}>
        {label}
      </StatusPill>
      {aiStatus?.baseUrl?.includes("3425") && (
        <StatusPill variant="magpie" size="sm" pulse aria-live="polite">
          {t("header.localAssistant")}
        </StatusPill>
      )}
    </div>
  );
}

function WorkspaceSelect({
  workspaces,
  selectedWorkspace,
  onChange,
}: {
  readonly workspaces: readonly WorkspaceRegistryEntry[];
  readonly selectedWorkspace: string;
  readonly onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label htmlFor="workspace-select" className="obs-mono" style={{ marginRight: "0.35rem" }}>
        {t("header.workspace")}
      </label>
      <select
        id="workspace-select"
        aria-label={t("header.workspace")}
        className="obs-select"
        value={selectedWorkspace}
        onChange={(e) => void onChange(e.target.value)}
      >
        <option value={ALL_VALUE}>{t("header.allWorkspaces", { count: workspaces.length })}</option>
        {workspaces.map((w) => (
          <option key={w.path} value={w.path}>
            {w.name} ({w.kind}{w.planIds.length ? ` · ${w.planIds.length}` : ""})
          </option>
        ))}
      </select>
    </>
  );
}

function PlanSelect({
  plans,
  selectedPlan,
  allPlansAggregate,
  onChange,
}: {
  readonly plans: readonly ObservatoryPlanSnapshot[];
  readonly selectedPlan: string;
  readonly allPlansAggregate: ObservatoryPlanSnapshot | undefined;
  readonly onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label
        htmlFor="plan-select"
        className="obs-mono"
        style={{ marginLeft: "0.75rem", marginRight: "0.35rem" }}
      >
        {t("header.plan")}
      </label>
      <select
        id="plan-select"
        aria-label={t("header.plan")}
        className="obs-select"
        value={selectedPlan}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value={ALL_VALUE}>{t("header.allPlans")} ({allLabelText(allPlansAggregate)})</option>
        {plans.map((p) => (
          <option key={p.planId} value={p.planId}>
            {p.planId} ({p.done}/{p.total})
          </option>
        ))}
      </select>
    </>
  );
}

export function HeaderControls({ controls, actions }: Props) {
  const {
    workspaces,
    plans,
    allPlansAggregate,
    selectedWorkspace,
    selectedPlan,
    busy,
    sseState,
    aiStatus,
    mode,
    density,
    doodlebook = false,
  } = controls;
  const {
    onWorkspaceChange,
    onPlanChange,
    onScanOs,
    onReindex,
    onModeChange,
    onDensityChange,
    onDoodlebookChange,
  } = actions;

  const { t } = useI18n();
  const toggles = onDoodlebookChange
    ? [
        {
          id: "mw-obs-doodlebook-toggle",
          label: t("header.doodlebook"),
          checked: doodlebook,
          onChange: onDoodlebookChange,
        },
      ]
    : [];

  return (
    <div className="obs-controls" role="group" aria-label={t("header.appearance")}>
      <ConnectionRow sseState={sseState} aiStatus={aiStatus} />
      <WorkspaceSelect
        workspaces={workspaces}
        selectedWorkspace={selectedWorkspace}
        onChange={onWorkspaceChange}
      />
      <PlanSelect
        plans={plans}
        selectedPlan={selectedPlan}
        allPlansAggregate={allPlansAggregate}
        onChange={onPlanChange}
      />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void onScanOs()}>
        {t("header.scanOs")}
      </Button>
      <Button size="sm" variant="default" disabled={busy} onClick={() => void onReindex()}>
        {t("header.reindex")}
      </Button>
      <AppearanceMenu
        mode={mode}
        onModeChange={onModeChange}
        density={density}
        onDensityChange={onDensityChange}
        toggles={toggles}
      />
      <LanguageSwitcher />
    </div>
  );
}