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
        message: err instanceof Error ? err.message : "Gagal memuat konfigurasi WhatsApp.",
        variant: "destructive",
      });
    }
  }, []);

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
        phoneNumber: v && !PHONE_PATTERN.test(v)
          ? "Nomor harus 8-15 digit, format internasional tanpa + atau spasi."
          : undefined,
      }));
    }
    if (key === "targetJid") {
      const v = String(value);
      setErrors((prev) => ({
        ...prev,
        targetJid: v && !JID_PATTERN.test(v)
          ? "Format JID: 628123456789@s.whatsapp.net atau 628123456789@g.us."
          : undefined,
      }));
    }
  };

  const handleSave = async () => {
    const phoneError = form.phoneNumber && !PHONE_PATTERN.test(form.phoneNumber)
      ? "Nomor harus 8-15 digit, format internasional tanpa + atau spasi."
      : undefined;
    const jidError = form.targetJid && !JID_PATTERN.test(form.targetJid)
      ? "Format JID: 628123456789@s.whatsapp.net atau 628123456789@g.us."
      : undefined;
    setErrors({ phoneNumber: phoneError, targetJid: jidError });
    if (phoneError || jidError) {
      setNotice({ message: "Ada field yang belum benar. Cek lagi ya.", variant: "warning" });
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
      setNotice({ message: "Konfigurasi WhatsApp tersimpan.", variant: "success" });
    } catch (err) {
      setNotice({
        message: err instanceof Error ? err.message : "Gagal menyimpan konfigurasi.",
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
        body: JSON.stringify({ message: "TaskOS test — notifikasi WhatsApp aktif." }),
      });
      const data = (await res.json()) as { ok: boolean; targetJid?: string; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setNotice({ message: `Test terkirim ke ${data.targetJid ?? "penerima"}.`, variant: "success" });
      await loadConfig();
    } catch (err) {
      setNotice({
        message: err instanceof Error ? err.message : "Gagal kirim pesan test.",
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
              Pengaturan Notifikasi WhatsApp
            </strong>
            <p style={{ margin: 0, fontSize: "0.78rem", lineHeight: 1.55, opacity: 0.92 }}>
              Hubungkan TaskOS ke WhatsApp lewat Baileys dengan pairing-code login — cocok untuk mesin
              tanpa layar. Simpan nomor kamu dan tujuan notifikasi, lalu kirim pesan test buat memastikan
              salurannya hidup sebelum alert penting dikirim.
            </p>
          </div>
        </div>
      </PaperNote>

      <Panel
        title="Koneksi WhatsApp"
        description="Satu-satunya tempat untuk menyalakan dan mengisi tujuan notifikasi TaskOS."
        surface="default"
        frame="scuffed"
      >
        <div className="obs-settings-grid">
          <Field
            htmlFor="wa-enabled"
            label="Kirim notifikasi WhatsApp"
            description="Aktifkan alert operator untuk tugas terkunci, kegagalan, dan tenggat yang mendekati batas."
          >
            <Switch
              id="wa-enabled"
              checked={form.enabled}
              onCheckedChange={(checked) => update("enabled", checked)}
              aria-label="Kirim notifikasi WhatsApp"
            />
          </Field>

          <Field
            htmlFor="wa-phone"
            label="Nomor telepon (untuk pairing code)"
            description="Format internasional tanpa + atau spasi, misal 628123456789."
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
            label="Tujuan notifikasi (JID)"
            description="Orang: 628123456789@s.whatsapp.net. Grup: 628123456789@g.us."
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
            label="Folder auth state"
            description="Tempat Baileys menyimpan sesi perangkat. Default ~/.plan-taskos/whatsapp_auth."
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
            {busy ? "Menyimpan..." : "Simpan Pengaturan"}
          </Button>
          <Button
            size="sm"
            variant="default"
            onClick={handleTestSend}
            disabled={sendingTest || !configured || !form.enabled}
          >
            {sendingTest ? "Mengirim..." : "Kirim Pesan Test"}
          </Button>
          {!form.enabled && (
            <span className="obs-card-meta">Nyalakan sakelar dulu sebelum menyimpan.</span>
          )}
        </div>
      </Panel>

      <Panel
        title="Status koneksi"
        description="Kondisi sesi WhatsApp perangkat ini sekarang."
        surface="default"
        frame="line"
      >
        <div className="obs-settings-status">
          <div className="obs-settings-status-item">
            <span className="obs-card-meta">Perangkat</span>
            <StatusPill variant={paired ? "live" : "offline"} size="sm" pulse={paired}>
              {paired ? "Terpasang (paired)" : "Belum terpasang"}
            </StatusPill>
          </div>
          <div className="obs-settings-status-item">
            <span className="obs-card-meta">Notifikasi</span>
            <StatusPill variant={form.enabled ? "ready" : "absent"} size="sm" pulse={false}>
              {form.enabled ? "Aktif" : "Mati"}
            </StatusPill>
          </div>
          <div className="obs-settings-status-item">
            <span className="obs-card-meta">Kelengkapan</span>
            <StatusPill variant={configured ? "clean" : "dirty"} size="sm" pulse={false}>
              {configured ? "Nomor + JID terisi" : "Belum lengkap"}
            </StatusPill>
          </div>
        </div>

        <p className="obs-settings-hint">
          <BoundaryRuleIcon size={14} style={{ verticalAlign: "-2px", marginRight: "0.3rem" }} />
          Pairing code berlaku singkat. Buka WhatsApp di ponsel — Perangkat Tertaut → Hubungkan Perangkat →
          masukkan kode yang dicetak server.
        </p>
      </Panel>

      <Card variant="elevated" padding="md">
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <StarStampIcon size={16} />
            <strong style={{ fontSize: "0.85rem" }}>Kirim manual lewat CLI</strong>
          </div>
          <pre className="obs-pre" style={{ margin: 0 }}>
{`# isi nomor + tujuan lewat env (fallback kalau config kosong)
export TASKOS_WHATSAPP_PHONE=628123456789
export TASKOS_WHATSAPP_TO=628123456789@s.whatsapp.net

# kirim notifikasi manual
plan-taskos notify --phone 628123456789 \\
  --to 628123456789@s.whatsapp.net --message "Tugas selesai"`}
          </pre>
          <span className="obs-card-meta">
            Env hanya dipakai kalau nilainya kosong di <code>~/.plan-taskos/config.json</code>.
          </span>
        </div>
      </Card>
    </div>
  );
}
