import { useCallback, useEffect, useState } from "react";
import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { SkeletonRows } from "../ChangePulse";
import { BoundaryRuleIcon } from "../CrayonIcons";
import { taskOsFetch } from "../../app-actions";
import { useT } from "../../i18n";

interface WorkspacePolicyDto {
  readonly leaseTtlSec: number;
  readonly maxParallel: number;
  readonly autoReapEnabled: boolean;
  readonly autoReapIntervalSec: number;
  readonly autoSleepEnabled: boolean;
  readonly autoSleepMinEpisodes: number;
  readonly strictPreflight: boolean;
}

interface WatchdogStatusDto {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly totalTicks: number;
  readonly totalLeasesReaped: number;
  readonly totalSleepRuns: number;
  readonly lastRunAt: string | null;
  readonly lastError: string | null;
  readonly policy: WorkspacePolicyDto;
}

interface WatchdogTickDto {
  readonly ok: boolean;
  readonly ranAt: string;
  readonly reapedLeases: number;
  readonly activeEpisodesBeforeSleep: number;
  readonly sleepRan: boolean;
  readonly decayedEpisodes: number;
  readonly error: string | null;
}

export function PolicyWatchdogPanel() {
  const t = useT();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<WorkspacePolicyDto | null>(null);
  const [sources, setSources] = useState<readonly string[]>([]);
  const [warnings, setWarnings] = useState<readonly string[]>([]);
  const [watchdog, setWatchdog] = useState<WatchdogStatusDto | null>(null);
  const [running, setRunning] = useState(false);
  const [tickMessage, setTickMessage] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [policyRes, autoRes] = await Promise.all([
        fetch("/api/policy"),
        fetch("/api/automation/status"),
      ]);
      if (!policyRes.ok || !autoRes.ok) {
        throw new Error(`HTTP ${policyRes.status}/${autoRes.status}`);
      }
      const policyJson = (await policyRes.json()) as {
        policy: WorkspacePolicyDto;
        sources: string[];
        warnings: string[];
      };
      const autoJson = (await autoRes.json()) as { watchdog: WatchdogStatusDto };
      setPolicy(policyJson.policy);
      setSources(policyJson.sources ?? []);
      setWarnings(policyJson.warnings ?? []);
      setWatchdog(autoJson.watchdog);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("policy.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleRunWatchdog = async () => {
    setRunning(true);
    setTickMessage(null);
    setError(null);
    try {
      const res = await taskOsFetch("/api/automation/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        tick: WatchdogTickDto;
        watchdog: WatchdogStatusDto | null;
      };
      if (data.watchdog) setWatchdog(data.watchdog);
      setTickMessage(
        `Penjaga selesai: ${data.tick.reapedLeases} crayon ngantuk dibangunkan · ` +
          `tidur siang Brain=${data.tick.sleepRan ? "jalan" : "lewat"} (${data.tick.activeEpisodesBeforeSleep} catatan aktif)`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menjalankan penjaga kelas");
    } finally {
      setRunning(false);
    }
  };

  return (
    <Panel
      title={t("policy.title")}
      description={t("policy.description")}
      surface="default"
      frame="scuffed"
      actions={
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
          <Button size="xs" variant="outline" disabled={loading || running} onClick={() => void loadState()}>
            {t("leases.reload")}
          </Button>
          <Button
            size="xs"
            variant="default"
            disabled={loading || running}
            onClick={() => void handleRunWatchdog()}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
          >
            <BoundaryRuleIcon size={13} />
            {running ? t("policy.running") : t("policy.runNow")}
          </Button>
        </div>
      }
    >
      {error && (
        <div role="alert" className="obs-card-meta" style={{ color: "var(--riot-magenta)", marginBottom: "0.6rem" }}>
          Waduh, gagal sinkron aturan kelas: {error}
        </div>
      )}
      {tickMessage && (
        <div role="status" className="obs-card-meta" style={{ color: "var(--riot-lime)", marginBottom: "0.6rem" }}>
          {tickMessage}
        </div>
      )}

      {loading && !policy ? (
        <SkeletonRows rows={2} label={t("legacy.membacaPolicyJsonPenjagaKelas")} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {policy && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", alignItems: "center" }}>
              <Badge variant="default" size="sm">TTL Izin: {policy.leaseTtlSec}s</Badge>
              <Badge variant="default" size="sm">Maks Paralel: {policy.maxParallel}</Badge>
              <Badge variant={policy.autoReapEnabled ? "success" : "default"} size="sm">
                Auto-Reap: {policy.autoReapEnabled ? `${policy.autoReapIntervalSec}s` : "OFF"}
              </Badge>
              <Badge variant={policy.autoSleepEnabled ? "success" : "default"} size="sm">
                Auto-Sleep: {policy.autoSleepEnabled ? `>=${policy.autoSleepMinEpisodes} ep` : "OFF"}
              </Badge>
              <Badge variant={policy.strictPreflight ? "warning" : "default"} size="sm">
                Strict Preflight: {policy.strictPreflight ? "ON" : "OFF"}
              </Badge>
            </div>
          )}

          {watchdog && (
            <div className="obs-row">
              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                <StatusPill variant={watchdog.running ? "live" : "ready"} size="sm" pulse={watchdog.running}>
                  {watchdog.running ? t("policy.active") : t("policy.standby")}
                </StatusPill>
                <span className="obs-mono">{t("policy.ticks", { count: watchdog.totalTicks })}</span>
                <span className="obs-mono">{t("policy.reaped", { count: watchdog.totalLeasesReaped })}</span>
                <span className="obs-mono">{t("policy.sleepRuns", { count: watchdog.totalSleepRuns })}</span>
              </div>
              <span className="obs-card-meta">
                {watchdog.lastRunAt
                  ? t("policy.lastRun", { time: watchdog.lastRunAt.slice(11, 19) })
                  : t("policy.neverRun")}
              </span>
            </div>
          )}

          <div className="obs-card-meta">
            Sumber policy: {sources.length > 0 ? sources.join(", ") : "Default bawaan TaskOS (tanpa override .plan/policy.json)"}
            {warnings.length > 0 ? ` · Peringatan: ${warnings.join(" | ")}` : ""}
          </div>
        </div>
      )}
    </Panel>
  );
}
