import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import telemetryInk from "@moonwitness/assets/illustrations/telemetry-pack/ai-thinking-ink.png";
import telemetryRough from "@moonwitness/assets/illustrations/telemetry-pack/ai-thinking-rough-pencil.png";
import type { AiAnalysisResult, AiProviderStatus } from "../../types";

interface Props {
  readonly aiStatus: AiProviderStatus | null;
  readonly activePlanId: string | undefined;
  readonly onRefreshStatus: () => void;
}

type AnalysisMode = "diagnose" | "dispatch" | "health" | "ask";
type AnalysisRunner = (mode: AnalysisMode, prompt?: string) => Promise<void>;

function TelemetryPanel() {
  return (
    <Panel
      title="Telemetry state"
      description="Bundled local PNGs keep Intelligence view inside the strict self-only CSP"
      surface="default"
      frame="line"
    >
      <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
        <img src={telemetryInk} width={256} height={256} alt="Ink illustration of an AI thinking telemetry state" />
        <img
          src={telemetryRough}
          width={256}
          height={256}
          alt="Rough pencil illustration of an AI thinking telemetry state"
        />
        <div>
          <strong>AI thinking / local assets</strong>
          <div className="obs-card-meta">Ink and rough-pencil variants, 256px</div>
        </div>
      </div>
    </Panel>
  );
}

function StatusActions({ aiStatus, onRefreshStatus }: Pick<Props, "aiStatus" | "onRefreshStatus">) {
  const isMagpie = aiStatus?.baseUrl?.includes("3425");
  const online = aiStatus?.online;
  const onlineLabel = online ? `ONLINE (${aiStatus.latencyMs}ms)` : "OFFLINE";
  return (
    <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }}>
      {isMagpie && (
        <StatusPill variant="magpie" size="sm" pulse>
          MAGPIE AI
        </StatusPill>
      )}
      <StatusPill variant={online ? "online" : "offline-svc"} size="sm" pulse>
        {onlineLabel}
      </StatusPill>
      <Button size="xs" variant="outline" onClick={onRefreshStatus}>
        Probe :3425
      </Button>
    </div>
  );
}

function AdvisorActions({ loading, run }: { loading: boolean; run: AnalysisRunner }) {
  return (
    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.85rem" }}>
      <Button size="sm" variant="default" disabled={loading} onClick={() => void run("diagnose")}>
        Diagnose Blockers & Stalls
      </Button>
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void run("dispatch")}>
        Recommend Next Dispatch
      </Button>
      <Button size="sm" variant="outline" disabled={loading} onClick={() => void run("health")}>
        Fleet Health Brief
      </Button>
    </div>
  );
}

function AnalysisForm({ question, setQuestion, loading, run }: {
  question: string;
  setQuestion: (value: string) => void;
  loading: boolean;
  run: AnalysisRunner;
}) {
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (question.trim()) void run("ask", question.trim());
  };
  return (
    <form style={{ display: "flex", gap: "0.5rem", alignItems: "center" }} onSubmit={submit}>
      <Input
        placeholder="Ask WorkGraph Intelligence about tasks, agents, dirty repos, or risks..."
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

export function IntelligenceView({ aiStatus, activePlanId, onRefreshStatus }: Props) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AiAnalysisResult | null>(null);

  const runAnalysis = async (mode: AnalysisMode, prompt?: string) => {
    setLoading(true);
    try {
      const response = await fetch("/api/ai/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, prompt, planId: activePlanId }),
      });
      setResult((await response.json()) as AiAnalysisResult);
    } finally {
      setLoading(false);
    }
  };

  const description = aiStatus
    ? `${aiStatus.baseUrl} · model ${aiStatus.model}`
    : "Probing http://127.0.0.1:3425/v1 ...";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <TelemetryPanel />
      <Panel
        title="Local WorkGraph Intelligence Advisor"
        description={description}
        surface="default"
        frame="scuffed"
        actions={<StatusActions aiStatus={aiStatus} onRefreshStatus={onRefreshStatus} />}
      >
        <AdvisorActions loading={loading} run={runAnalysis} />
        <AnalysisForm question={question} setQuestion={setQuestion} loading={loading} run={runAnalysis} />
        {result && <AnalysisResultView result={result} />}
      </Panel>
    </div>
  );
}
