import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusBar, type StatusBarStep } from "@moonwitness/ui/components/status-bar";
import type { ObservatoryPlanSnapshot } from "../../types";
import { toQuestStatus } from "./helpers";

interface Props {
  readonly plan: ObservatoryPlanSnapshot;
  readonly steps: readonly StatusBarStep[];
  readonly selectedWave: string;
  readonly onSelect: (wave: string) => void;
}

export function WaveCards({ plan, steps, selectedWave, onSelect }: Props) {
  const t = useT();
  const description = `Ready frontier: ${plan.frontier.join(", ") || "none"}${
    selectedWave !== "all" ? ` · Filtered: ${selectedWave}` : ""
  }`;
  return (
    <Panel
      title={`Waves (${plan.waves.length})`}
      description={description}
      surface="default"
      frame="scuffed"
      actions={
        selectedWave !== "all" ? (
          <Button size="xs" variant="outline" onClick={() => onSelect("all")}>{t("legacy.allWaves")}</Button>
        ) : null
      }
    >
      {steps.length > 0 && (
        <div style={{ marginBottom: "0.85rem" }}>
          <StatusBar steps={steps} />
        </div>
      )}
      <div className="obs-wave-grid">
        {plan.waves.map((w) => {
          const active = selectedWave === w.id;
          const qStatus = toQuestStatus(w.done, w.total);
          return (
            <button
              key={w.id}
              type="button"
              onClick={() => onSelect(active ? "all" : w.id)}
              className={`obs-wave-card ${active ? "active" : ""} ${
                qStatus === "completed" ? "completed" : ""
              }`}
              aria-pressed={active}
            >
              <div style={{ marginBottom: "0.5rem" }}>
                <strong className="obs-code-tag" style={{ fontSize: "0.85rem" }}>{w.id}</strong>
                <span className="obs-card-meta" style={{ marginLeft: "0.5rem" }}>{w.title}</span>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  marginBottom: "0.35rem",
                }}
              >
                <span className="obs-card-meta">{w.done}/{Math.max(1, w.total)} tasks</span>
                <Badge
                  variant={qStatus === "completed" ? "success" : qStatus === "active" ? "cyan" : "default"}
                  size="sm"
                >
                  {qStatus}
                </Badge>
              </div>
              {active && <Badge variant="cyan" size="sm">{t("legacy.activeFilter")}</Badge>}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
