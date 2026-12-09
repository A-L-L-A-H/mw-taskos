import { useT } from "../../i18n";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Panel } from "@moonwitness/ui/components/panel";
import { taskOsFetch } from "../../app-actions";

interface MagpieJobSummary {
  readonly job_id: string;
  readonly label: string;
  readonly status: "running" | "done" | "error" | "cancelled";
  readonly started_at: string;
  readonly finished_at: string | null;
  readonly last_progress: string | null;
}

interface MagpieJobDetail extends MagpieJobSummary {
  readonly recent_progress?: readonly string[];
  readonly error?: string | null;
  readonly result?: unknown;
}

export function SwarmJobsPanel() {
  const t = useT();
  const [jobs, setJobs] = useState<MagpieJobSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MagpieJobDetail | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/swarm/jobs");
      if (!res.ok) {
        setError(`Failed to load Magpie jobs (HTTP ${res.status})`);
        return;
      }
      const data = (await res.json()) as { ok: boolean; jobs?: MagpieJobSummary[] };
      setJobs(data.jobs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    }
  }, []);

  const loadDetail = useCallback(async (jobId: string) => {
    try {
      const res = await fetch(`/api/swarm/jobs?jobId=${encodeURIComponent(jobId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as MagpieJobDetail & { ok: boolean };
      setDetail(data);
    } catch {
      // Ignore transient detail fetch failures.
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const hasRunning = jobs.some((j) => j.status === "running");
  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => {
      void loadJobs();
      if (selectedId) void loadDetail(selectedId);
    }, 4000);
    return () => clearInterval(timer);
  }, [hasRunning, loadDetail, loadJobs, selectedId]);

  const handleToggleDetail = (jobId: string) => {
    if (selectedId === jobId) {
      setSelectedId(null);
      setDetail(null);
      return;
    }
    setSelectedId(jobId);
    void loadDetail(jobId);
  };

  const handleCancel = async (jobId: string) => {
    setBusyId(jobId);
    setError(null);
    try {
      const res = await taskOsFetch("/api/swarm/jobs/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId }),
      });
      if (!res.ok) {
        setError(`Cancel failed (HTTP ${res.status})`);
        return;
      }
      await loadJobs();
      if (selectedId === jobId) await loadDetail(jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Panel
      title={`Magpie Background Jobs (${jobs.length})`}
      description={t("legacy.autonomousMagpieWorkerAndSubswarmJobs")}
      surface="default"
      frame="line"
      actions={
        <Button size="xs" variant="outline" onClick={() => void loadJobs()}>{t("legacy.refreshJobs")}</Button>
      }
    >
      {error && (
        <div className="obs-swarm-action-error" role="alert">
          {error}
        </div>
      )}

      {jobs.length === 0 ? (
        <div className="obs-mesh-empty">{t("legacy.noAsyncMagpieJobsStartedIn")}</div>
      ) : (
        <div className="obs-jobs-list">
          {jobs.map((job) => (
            <div key={job.job_id} className="obs-job-row">
              <div className="obs-job-main">
                <span className="obs-job-status" data-status={job.status}>
                  {job.status}
                </span>
                <strong>{job.label}</strong>
                <code className="obs-job-id">{job.job_id}</code>
                <span className="obs-mesh-time">{job.started_at.slice(11, 19)}</span>
                <div className="obs-job-actions">
                  <Button size="xs" variant="outline" onClick={() => handleToggleDetail(job.job_id)}>
                    {selectedId === job.job_id ? "Hide Logs" : "Logs"}
                  </Button>
                  {job.status === "running" && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busyId === job.job_id}
                      onClick={() => void handleCancel(job.job_id)}
                    >
                      {busyId === job.job_id ? "Cancelling..." : "Cancel"}
                    </Button>
                  )}
                </div>
              </div>
              {job.last_progress && <div className="obs-job-progress">{job.last_progress}</div>}
              {selectedId === job.job_id && detail?.job_id === job.job_id && (
                <pre className="obs-job-detail-log">
                  {(detail.recent_progress ?? []).join("\n") || "(no progress lines)"}
                  {detail.error ? `\nERROR: ${detail.error}` : ""}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
