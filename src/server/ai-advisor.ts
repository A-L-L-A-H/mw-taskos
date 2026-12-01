/**
 * Local-First AI Intelligence Advisor for TaskOS Observatory.
 * Defaults to local Magpie router (`http://127.0.0.1:3425/v1`, model `group/never-stuck`,
 * apiKey `magpie`), with graceful fallback to local Ollama (:11434) or LM Studio (:1234).
 */

import type { ObservatorySnapshot } from "./discovery.js";

export type AnalysisMode = "diagnose" | "dispatch" | "health" | "ask";

export interface AiAdvisorConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
}

export interface AiProviderStatus {
  readonly online: boolean;
  readonly provider: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly availableModels: readonly string[];
  readonly latencyMs: number;
}

export interface AiAnalysisResult {
  readonly ok: boolean;
  readonly provider: string;
  readonly model: string;
  readonly mode: AnalysisMode;
  readonly answer: string;
  readonly latencyMs: number;
  readonly error?: string;
}

function envString(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

export function resolveAiConfig(override?: Partial<AiAdvisorConfig>): AiAdvisorConfig {
  return {
    baseUrl: trimTrailingSlash(override?.baseUrl ?? envString("TASKOS_AI_BASE_URL", "http://127.0.0.1:3425/v1")),
    model: override?.model ?? envString("TASKOS_AI_MODEL", "group/never-stuck"),
    apiKey: override?.apiKey ?? envString("TASKOS_AI_API_KEY", "magpie"),
  };
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function providerLabel(baseUrl: string): string {
  if (baseUrl.includes(":3425")) return "local-ai-gateway";
  if (baseUrl.includes(":11434")) return "ollama";
  if (baseUrl.includes(":1234")) return "lm-studio";
  return "openai-compatible";
}

async function probeEndpoint(cfg: AiAdvisorConfig, timeoutMs = 1500): Promise<AiProviderStatus | null> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cfg.baseUrl}/models`, {
      headers: cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {},
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
    return {
      online: true,
      provider: providerLabel(cfg.baseUrl),
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      availableModels: models.slice(0, 25),
      latencyMs: Date.now() - start,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeAiProvider(override?: Partial<AiAdvisorConfig>): Promise<AiProviderStatus> {
  const primary = resolveAiConfig(override);
  const direct = await probeEndpoint(primary);
  if (direct) return direct;

  if (!override?.baseUrl && !process.env.TASKOS_AI_BASE_URL) {
    const fallbacks: AiAdvisorConfig[] = [
      { baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:7b", apiKey: "ollama" },
      { baseUrl: "http://127.0.0.1:1234/v1", model: "local-model", apiKey: "lm-studio" },
    ];
    for (const fb of fallbacks) {
      const hit = await probeEndpoint(fb, 600);
      if (hit) {
        return { ...hit, model: hit.availableModels[0] ?? fb.model };
      }
    }
  }

  return {
    online: false,
    provider: providerLabel(primary.baseUrl),
    baseUrl: primary.baseUrl,
    model: primary.model,
    availableModels: [],
    latencyMs: 0,
  };
}

function extractLeases(leases: ObservatorySnapshot["leases"]) {
  return leases.slice(0, 8);
}
function extractHeartbeats(heartbeats: ObservatorySnapshot["heartbeats"]) {
  return heartbeats.slice(0, 8);
}
function extractEpisodes(episodes: ObservatorySnapshot["episodes"]) {
  return episodes.slice(0, 6);
}
function extractServices(services: ObservatorySnapshot["services"]) {
  return services.filter((s) => s.online).map((s) => `${s.id}:${s.port}`);
}
function extractDirtyRepos(repos: ObservatorySnapshot["repos"]) {
  return repos.filter((r) => r.dirtyCount > 0).map((r) => `${r.name}(${r.dirtyCount})`).slice(0, 12);
}

function buildCompactContext(snapshot: ObservatorySnapshot, planId?: string): string {
  const plan = (planId
    ? snapshot.plans.find((p) => p.planId === planId)
    : undefined) ?? snapshot.plans[0];
  const compact = {
    repoRoot: snapshot.repoRoot,
    plan: plan
      ? {
          planId: plan.planId,
          progress: `${plan.done}/${plan.total} (${plan.pct}%)`,
          blocked: plan.blocked,
          inProgress: plan.inProgress,
          frontier: plan.frontier,
          blockedTasks: plan.tasks.filter((t) => t.status === "blocked").slice(0, 8),
        }
      : null,
    activeLeases: extractLeases(snapshot.leases),
    recentHeartbeats: extractHeartbeats(snapshot.heartbeats),
    recentEpisodes: extractEpisodes(snapshot.episodes),
    servicesOnline: extractServices(snapshot.services),
    dirtyRepos: extractDirtyRepos(snapshot.repos),
    detectedAgents: snapshot.detectedAgents,
  };
  return JSON.stringify(compact, null, 2);
}

function promptForMode(mode: AnalysisMode, userPrompt?: string): string {
  switch (mode) {
    case "diagnose":
      return [
        "Diagnose stalled tasks, blocked dependencies, active lease conflicts,",
        "dirty repos, and recent failure episodes.",
        "Give concrete CLI next steps.",
      ].join(" ");
    case "dispatch":
      return [
        "Recommend exact parallel worker dispatch for the current ready frontier",
        "without file-ownership conflicts, specifying fast/standard/deep",
        "capability tiers.",
      ].join(" ");
    case "health":
      return [
        "Summarize overall workspace velocity, online services vs offline",
        "dependencies, and top operational risks in concise bullet points.",
      ].join(" ");
    default:
      return userPrompt?.trim() || "Summarize current plan progress and next priority actions.";
  }
}

export async function analyzeWorkspaceWithAi(
  snapshot: ObservatorySnapshot,
  request: { readonly mode?: AnalysisMode; readonly prompt?: string; readonly planId?: string },
  override?: Partial<AiAdvisorConfig>
): Promise<AiAnalysisResult> {
  const mode: AnalysisMode = request.mode ?? "ask";
  const status = await probeAiProvider(override);
  const cfg = status.online
    ? { baseUrl: status.baseUrl, model: status.model, apiKey: resolveAiConfig(override).apiKey }
    : resolveAiConfig(override);

  if (!status.online) {
    return {
      ok: false,
      provider: status.provider,
      model: cfg.model,
      mode,
      answer: "",
      latencyMs: 0,
      error: `Local AI provider unreachable at ${cfg.baseUrl}`,
    };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        max_tokens: 900,
        messages: [
          {
            role: "system",
            content: [
              "You are the MoonWitness Plan-TaskOS Advisor.",
              "Answer concisely using ONLY facts from the live",
              "WorkGraph snapshot JSON.",
            ].join(" "),
          },
          {
            role: "user",
            content: [
              promptForMode(mode, request.prompt),
              "\n\nSNAPSHOT:\n" + buildCompactContext(snapshot, request.planId),
            ].join(""),
          },
        ],
      }),
      signal: controller.signal,
    });

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };
    const content = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!res.ok || !content) {
      return {
        ok: false,
        provider: status.provider,
        model: cfg.model,
        mode,
        answer: "",
        latencyMs: Date.now() - start,
        error: data.error?.message ?? `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      provider: status.provider,
      model: cfg.model,
      mode,
      answer: content,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      provider: status.provider,
      model: cfg.model,
      mode,
      answer: "",
      latencyMs: Date.now() - start,
      error: (err as Error).message,
    };
  } finally {
    clearTimeout(timer);
  }
}
