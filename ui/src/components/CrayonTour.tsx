import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import mascotBuGuruUrl from "@moonwitness/assets/illustrations/crayon-pack/characters/mascot-bu-guru.webp";
import { useT } from "../i18n";
import type { LegacyTabId } from "./observatory-shell/constants";

interface CrayonTourProps {
  readonly activeSwarmMembers: number;
  readonly workspaceCount: number;
  readonly onOpenTab: (tab: LegacyTabId) => void;
  readonly onDismiss: () => void;
}

const TOUR_STEP_KEYS = [
  { badge: "tour.step1.badge", title: "tour.step1.title", body: "tour.step1.body" },
  { badge: "tour.step2.badge", title: "tour.step2.title", body: "tour.step2.body" },
  { badge: "tour.step3.badge", title: "tour.step3.title", body: "tour.step3.body" },
] as const;

export function CrayonTour({
  activeSwarmMembers,
  workspaceCount,
  onOpenTab,
  onDismiss,
}: CrayonTourProps) {
  const t = useT();
  const [step, setStep] = useState(0);
  const current = TOUR_STEP_KEYS[step] ?? TOUR_STEP_KEYS[0];
  const isLast = step === TOUR_STEP_KEYS.length - 1;

  return (
    <section
      aria-label={t("tour.step", { current: step + 1, total: TOUR_STEP_KEYS.length })}
      style={{
        margin: "0.75rem 0 1rem",
        padding: "1rem 1.25rem",
        borderRadius: "10px",
        border: "2px solid var(--riot-cyan, #22d3ee)",
        boxShadow: "4px 4px 0 var(--riot-shadow, #040509)",
        background: "var(--riot-card, rgba(15, 23, 42, 0.92))",
        color: "var(--riot-fg, #f8fafc)",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "1rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "1rem", flex: "1 1 28rem" }}>
        <img
          src={mascotBuGuruUrl}
          alt={t("app.name")}
          style={{
            width: "68px",
            height: "68px",
            borderRadius: "10px",
            objectFit: "cover",
            border: "2px solid var(--riot-yellow, #ffe600)",
            flexShrink: 0,
          }}
        />
        <div>
          <div
            style={{
              fontFamily: "var(--mw-font-mono, monospace)",
              fontSize: "var(--riot-font-size-cap, 0.75rem)",
              letterSpacing: "var(--riot-letter-spacing-cap, 0.08em)",
              color: "var(--riot-cyan, #22d3ee)",
              marginBottom: "0.2rem",
              fontWeight: 700,
            }}
          >
            {t(current.badge)} · {t("metrics.agents")} {activeSwarmMembers}
          </div>
          <div
            style={{
              display: "inline-block",
              fontWeight: 800,
              fontSize: "var(--riot-font-size-lg, 1rem)",
              background: "var(--riot-yellow, #ffe600)",
              color: "var(--riot-yellow-ink, #07080d)",
              padding: "0.12rem 0.45rem",
              borderRadius: "4px",
              marginBottom: "0.3rem",
            }}
          >
            {t(current.title)}
          </div>
          <div style={{ fontSize: "var(--riot-font-size-base, 0.875rem)", lineHeight: 1.5 }}>{t(current.body)}</div>
        </div>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
        {step > 0 && (
          <Button size="sm" variant="outline" onClick={() => setStep((s) => Math.max(0, s - 1))}>
            {t("tour.prev")}
          </Button>
        )}
        <Button
          size="sm"
          variant="magenta"
          onClick={() => {
            onOpenTab("riot");
            onDismiss();
          }}
        >
          {t("nav.flow")}
        </Button>
        {!isLast ? (
          <Button size="sm" variant="default" onClick={() => setStep((s) => Math.min(TOUR_STEP_KEYS.length - 1, s + 1))}>
            {t("tour.next")} -&gt;
          </Button>
        ) : (
          <Button size="sm" variant="default" onClick={onDismiss}>
            {t("tour.start")}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onDismiss}>
          {t("tour.skip")}
        </Button>
      </div>
    </section>
  );
}
