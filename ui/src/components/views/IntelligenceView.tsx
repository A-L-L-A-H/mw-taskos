import { useT } from "../../i18n";
import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import { taskOsFetch } from "../../app-actions";
import type { AiAnalysisResult, AiProviderStatus } from "../../types";

interface Props {
  readonly aiStatus: AiProviderStatus | null;
  readonly activePlanId: string | undefined;
  readonly onProbeAi: () => void;
}

type AnalysisMode = "diagnose" | "dispatch" | "health" | "ask";
type AnalysisRunner = (mode: AnalysisMode, prompt?: string) => Promise<void>;

function StatusActions({ aiStatus, onProbeAi }: Pick<Props, "aiStatus" | "onProbeAi">) {
  const t = useT();
  const isMagpie = aiStatus?.baseUrl?.includes("3425");
  const online = aiStatus?.online;
  const onlineLabel = online ? `ONLINE (${aiStatus.latencyMs}ms)` : "OFFLINE";
  return (
    <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
      {isMagpie && (
        <StatusPill variant="magpie" size="sm" pulse>{t("legacy.magpieAi")}</StatusPill>
      )}
      <StatusPill variant={online ? "online" : "offline-svc"} size="sm" pulse>
        {onlineLabel}
      </StatusPill>
      <Button size="xs" variant="outline" onClick={onProbeAi}>
        Probe :3425
      </Button>
    </div>
  );
}

function AdvisorActions({ loading, run }: { loading: boolean; run: AnalysisRunner }) {
  const t = useT();
  return (
    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.85rem" }}>
      <Button size="sm" variant="default" disabled={loading} onClick={() => void run("diagnose")}>
        Diagnose Blockers & Stalls
      </Button>
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void run("dispatch")}>{t("legacy.recommendNextDispatch")}</Button>
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void run("health")}>{t("legacy.fleetHealthBrief")}</Button>
    </div>
  );
}

function AnalysisForm({ question, setQuestion, loading, run }: {
  question: string;
  setQuestion: (value: string) => void;
  loading: boolean;
  run: AnalysisRunner;
}) {
  const t = useT();
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (question.trim()) void run("ask", question.trim());
  };
  return (
    <form style={{ display: "flex", gap: "0.5rem", alignItems: "center" }} onSubmit={submit}>
      <Input
        placeholder={t("legacy.askWorkgraphIntelligenceAboutTasksAgents")}
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
      />
      <Button size="sm" variant="default" type="submit" disabled={loading || !question.trim()}>
        {loading ? "Thinking..." : "Ask Advisor"}
      </Button>
    </form>
  );
}

function AnalysisResultView({ result }: { result: AiAnalysisResult }) {
  const answer = result.ok ? result.answer : result.error ?? "Analysis failed";
  return (
    <div style={{ marginTop: "1rem" }}>
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", marginBottom: "0.4rem" }}>
        <StatusPill variant={result.ok ? "live" : "offline-svc"} size="sm" pulse>
          {result.mode}
        </StatusPill>
        <span className="obs-mono">{result.model} · {result.latencyMs}ms</span>
      </div>
      <pre className="obs-pre" style={{ whiteSpace: "pre-wrap", lineHeight: 1.5 }}>
        {answer}
      </pre>
    </div>
  );
}

export function IntelligenceView({ aiStatus, activePlanId, onProbeAi }: Props) {
  const t = useT();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AiAnalysisResult | null>(null);

  const runAnalysis = async (mode: AnalysisMode, prompt?: string) => {
    setLoading(true);
    try {
      const response = await taskOsFetch("/api/ai/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, prompt, planId: activePlanId }),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => response.statusText);
        setResult({
          ok: false,
          provider: aiStatus?.provider ?? "unknown",
          mode,
          model: aiStatus?.model ?? "unknown",
          latencyMs: 0,
          answer: "",
          error: `HTTP ${response.status}: ${text || response.statusText}`,
        });
        return;
      }
      setResult((await response.json()) as AiAnalysisResult);
    } catch (err) {
      setResult({
        ok: false,
        provider: aiStatus?.provider ?? "unknown",
        mode,
        model: aiStatus?.model ?? "unknown",
        latencyMs: 0,
        answer: "",
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  };

  const description = aiStatus
    ? `${aiStatus.baseUrl} · model ${aiStatus.model}`
    : "Probing http://127.0.0.1:3425/v1 ...";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        title={t("legacy.asistenBukuPintarLokalWorkgraphAdvisor")}
        description={description}
        surface="default"
        frame="scuffed"
        actions={<StatusActions aiStatus={aiStatus} onProbeAi={onProbeAi} />}
      >
        <AdvisorActions loading={loading} run={runAnalysis} />
        <AnalysisForm question={question} setQuestion={setQuestion} loading={loading} run={runAnalysis} />
        {result && <AnalysisResultView result={result} />}
      </Panel>
    </div>
  );
}
