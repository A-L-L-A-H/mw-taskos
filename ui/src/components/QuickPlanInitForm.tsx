import { useState, type FormEvent } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { CrayonNibIcon } from "./CrayonIcons";
import { useT } from "../i18n";
import { taskOsFetch } from "../app-actions";

interface Props {
  readonly onCreated: () => void;
}

export function QuickPlanInitForm({ onCreated }: Props) {
  const t = useT();
  const [planId, setPlanId] = useState("first-page");
  const [title, setTitle] = useState("First Page");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanId = planId.trim();
    const cleanTitle = title.trim();
    if (!cleanId || !cleanTitle) {
      setError(t("settings.whatsapp.invalid"));
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await taskOsFetch("/api/plans/init", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId: cleanId, title: cleanTitle }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; planId?: string };
      if (!res.ok) {
        setError(t("error.http", { status: data.error ?? res.status }));
        return;
      }
      setSuccess(t("app.saved"));
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("error.unknown"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", alignItems: "center", marginTop: "0.6rem" }}
      aria-label={t("empty.newPage")}
    >
      <Input
        aria-label={t("common.plan")}
        placeholder="plan-id"
        value={planId}
        onChange={(e) => setPlanId(e.target.value)}
        style={{ width: "12rem" }}
      />
      <Input
        aria-label={t("common.plan")}
        placeholder={t("common.plan")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        style={{ width: "14rem" }}
      />
      <Button
        type="submit"
        size="sm"
        variant="magenta"
        disabled={busy}
        style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
      >
        <CrayonNibIcon size={14} />
        {busy ? t("empty.creating") : t("empty.newPage")}
      </Button>
      {error && <span role="alert" className="obs-card-meta" style={{ color: "var(--riot-magenta)" }}>{error}</span>}
      {success && <span role="status" className="obs-card-meta" style={{ color: "var(--riot-lime)" }}>{success}</span>}
    </form>
  );
}
