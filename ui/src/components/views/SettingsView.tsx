import { useCallback, useEffect, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Card } from "@moonwitness/ui/components/card";
import { Field } from "@moonwitness/ui/components/field";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { PaperNote } from "@moonwitness/ui/components/paper-note";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { Switch } from "@moonwitness/ui/components/switch";
import { BoundaryRuleIcon, SketchbookIcon, StarStampIcon } from "../CrayonIcons";
import { taskOsFetch } from "../../app-actions";
import { useT } from "../../i18n";
import { LanguageSwitcher } from "../observatory-shell/LanguageSwitcher";
import type { ResolvedWhatsAppConfig } from "../../types";

const PHONE_PATTERN = /^\d{8,15}$/;
const JID_PATTERN = /^\d{8,15}@(s\.whatsapp\.net|g\.us)$/;

interface FormState {
  enabled: boolean;
  phoneNumber: string;
  targetJid: string;
  authDir: string;
}

interface FormErrors {
  phoneNumber?: string;
  targetJid?: string;
}

interface Notice {
  readonly message: string;
  readonly variant: "success" | "destructive" | "warning";
}

const EMPTY_FORM: FormState = {
  enabled: false,
  phoneNumber: "",
  targetJid: "",
  authDir: "",
};

export function SettingsView() {
  const t = useT();
  const [config, setConfig] = useState<ResolvedWhatsAppConfig | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/whatsapp/config");
      const data = (await res.json()) as { ok: boolean; config?: ResolvedWhatsAppConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error ?? `HTTP ${res.status}`);
      setConfig(data.config);
      setForm({
        enabled: data.config.enabled,
        phoneNumber: data.config.phoneNumber,
        targetJid: data.config.targetJid,
        authDir: data.config.authDir,
      });
    } catch (err) {
      setNotice({
        message: err instanceof Error ? err.message : t("settings.whatsapp.loadError"),
        variant: "destructive",
      });
    }
  }, [t]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const update = (key: keyof FormState, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === "phoneNumber") {
      const v = String(value);
      setErrors((prev) => ({
        ...prev,
        phoneNumber: v && !PHONE_PATTERN.test(v) ? t("settings.whatsapp.phoneInvalid") : undefined,
      }));
    }
    if (key === "targetJid") {
      const v = String(value);
      setErrors((prev) => ({
        ...prev,
        targetJid: v && !JID_PATTERN.test(v) ? t("settings.whatsapp.jidInvalid") : undefined,
      }));
    }
  };

  const handleSave = async () => {
    const phoneError = form.phoneNumber && !PHONE_PATTERN.test(form.phoneNumber)
      ? t("settings.whatsapp.phoneInvalid")
      : undefined;
    const jidError = form.targetJid && !JID_PATTERN.test(form.targetJid)
      ? t("settings.whatsapp.jidInvalid")
      : undefined;
    setErrors({ phoneNumber: phoneError, targetJid: jidError });
    if (phoneError || jidError) {
      setNotice({ message: t("settings.whatsapp.invalid"), variant: "warning" });
      return;
    }

    setBusy(true);
    try {
      const res = await taskOsFetch("/api/whatsapp/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json()) as { ok: boolean; config?: ResolvedWhatsAppConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error ?? `HTTP ${res.status}`);
      setConfig(data.config);
      setNotice({ message: t("settings.whatsapp.saved"), variant: "success" });
    } catch (err) {
      setNotice({
        message: err instanceof Error ? err.message : t("settings.whatsapp.saveError"),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestSend = async () => {
    setSendingTest(true);
    try {
      const res = await taskOsFetch("/api/whatsapp/test-send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: t("settings.whatsapp.testMessage") }),
      });
      const data = (await res.json()) as { ok: boolean; targetJid?: string; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setNotice({
        message: t("settings.whatsapp.testSent", {
          target: data.targetJid ?? t("settings.whatsapp.recipientFallback"),
        }),
        variant: "success",
      });
      await loadConfig();
    } catch (err) {
      setNotice({
        message: err instanceof Error ? err.message : t("settings.whatsapp.testError"),
        variant: "destructive",
      });
    } finally {
      setSendingTest(false);
    }
  };

  const paired = config?.paired ?? false;
  const configured = config?.configured ?? false;

  return (
    <div className="obs-settings" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      {notice && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          id="wa-toast"
          style={{
            border: "2px solid var(--riot-border)",
            borderLeft: `5px solid var(--riot-${notice.variant === "success" ? "lime" : notice.variant === "warning" ? "magenta" : "cyan"})`,
            background: "var(--riot-card)",
            color: "var(--riot-fg)",
            boxShadow: "3px 3px 0 var(--riot-shadow)",
            padding: "0.6rem 0.85rem",
            fontSize: "0.8rem",
          }}
        >
          {notice.message}
        </div>
      )}

      <PaperNote accent="cyan" fx={false} style={{ padding: "1rem 1.25rem" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem" }}>
          <SketchbookIcon size={20} style={{ flexShrink: 0, marginTop: "0.1rem" }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong style={{ fontSize: "0.92rem", display: "block", marginBottom: "0.25rem" }}>
              {t("settings.whatsapp.introTitle")}
            </strong>
            <p style={{ margin: 0, fontSize: "0.78rem", lineHeight: 1.55, opacity: 0.92 }}>
              {t("settings.whatsapp.introBody")}
            </p>
          </div>
        </div>
      </PaperNote>

      <Panel
        title={t("settings.language.title")}
        description={t("settings.language.description")}
        surface="default"
        frame="line"
      >
        <LanguageSwitcher className="obs-select" showLabel={false} />
      </Panel>

      <Panel
        title={t("settings.whatsapp.sectionTitle")}
        description={t("settings.whatsapp.sectionDescription")}
        surface="default"
        frame="scuffed"
      >
        <div className="obs-settings-grid">
          <Field
            htmlFor="wa-enabled"
            label={t("settings.whatsapp.enableLabel")}
            description={t("settings.whatsapp.enableDescription")}
          >
            <Switch
              id="wa-enabled"
              checked={form.enabled}
              onCheckedChange={(checked) => update("enabled", checked)}
              aria-label={t("settings.whatsapp.enableLabel")}
            />
          </Field>

          <Field
            htmlFor="wa-phone"
            label={t("settings.whatsapp.phoneLabel")}
            description={t("settings.whatsapp.phoneFieldHint")}
            error={errors.phoneNumber}
            required
          >
            <Input
              id="wa-phone"
              type="text"
              inputMode="numeric"
              placeholder="628123456789"
              value={form.phoneNumber}
              onChange={(e) => update("phoneNumber", e.target.value)}
              disabled={!form.enabled}
            />
          </Field>

          <Field
            htmlFor="wa-jid"
            label={t("settings.whatsapp.jidLabel")}
            description={t("settings.whatsapp.jidFieldHint")}
            error={errors.targetJid}
            required
          >
            <Input
              id="wa-jid"
              type="text"
              placeholder="628123456789@s.whatsapp.net"
              value={form.targetJid}
              onChange={(e) => update("targetJid", e.target.value)}
              disabled={!form.enabled}
            />
          </Field>

          <Field
            htmlFor="wa-auth-dir"
            label={t("settings.whatsapp.authDirLabel")}
            description={t("settings.whatsapp.authDirHint")}
          >
            <Input
              id="wa-auth-dir"
              type="text"
              placeholder="~/.plan-taskos/whatsapp_auth"
              value={form.authDir}
              onChange={(e) => update("authDir", e.target.value)}
              disabled={!form.enabled}
            />
          </Field>
        </div>

        <div className="obs-settings-actions">
          <Button
            size="sm"
            variant="magenta"
            onClick={handleSave}
            disabled={busy || !form.enabled}
          >
            {busy ? t("settings.whatsapp.saving") : t("settings.whatsapp.save")}
          </Button>
          <Button
            size="sm"
            variant="default"
            onClick={handleTestSend}
            disabled={sendingTest || !configured || !form.enabled}
          >
            {sendingTest ? t("settings.whatsapp.sending") : t("settings.whatsapp.test")}
          </Button>
          {!form.enabled && (
            <span className="obs-card-meta">{t("settings.whatsapp.enableFirst")}</span>
          )}
        </div>
      </Panel>

      <Panel
        title={t("settings.whatsapp.statusTitle")}
        description={t("settings.whatsapp.statusDescription")}
        surface="default"
        frame="line"
      >
        <div className="obs-settings-status">
          <div className="obs-settings-status-item">
            <span className="obs-card-meta">{t("settings.whatsapp.device")}</span>
            <StatusPill variant={paired ? "live" : "offline"} size="sm" pulse={paired}>
              {paired ? t("settings.whatsapp.paired") : t("settings.whatsapp.unpaired")}
            </StatusPill>
          </div>
          <div className="obs-settings-status-item">
            <span className="obs-card-meta">{t("settings.whatsapp.notifications")}</span>
            <StatusPill variant={form.enabled ? "ready" : "absent"} size="sm" pulse={false}>
              {form.enabled ? t("settings.whatsapp.on") : t("settings.whatsapp.off")}
            </StatusPill>
          </div>
          <div className="obs-settings-status-item">
            <span className="obs-card-meta">{t("settings.whatsapp.completeness")}</span>
            <StatusPill variant={configured ? "clean" : "dirty"} size="sm" pulse={false}>
              {configured ? t("settings.whatsapp.complete") : t("settings.whatsapp.incomplete")}
            </StatusPill>
          </div>
        </div>

        <p className="obs-settings-hint">
          <BoundaryRuleIcon size={14} style={{ verticalAlign: "-2px", marginRight: "0.3rem" }} />
          {t("settings.whatsapp.pairingHint")}
        </p>
      </Panel>

      <Card variant="elevated" padding="md">
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <StarStampIcon size={16} />
            <strong style={{ fontSize: "0.85rem" }}>{t("settings.whatsapp.cliTitle")}</strong>
          </div>
          <pre className="obs-pre" style={{ margin: 0 }}>
{`# fill number + target via env (fallback when config is empty)
export TASKOS_WHATSAPP_PHONE=628123456789
export TASKOS_WHATSAPP_TO=628123456789@s.whatsapp.net

# send a manual notification
plan-taskos notify --phone 628123456789 \\
  --to 628123456789@s.whatsapp.net --message "Task finished"`}
          </pre>
          <span className="obs-card-meta">
            {t("settings.whatsapp.cliFooter", { configPath: "~/.plan-taskos/config.json" })}
          </span>
        </div>
      </Card>
    </div>
  );
}
