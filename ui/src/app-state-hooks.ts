import { useEffect } from "react";
import { applyGenreDnaAttribute } from "@moonwitness/ui/themes";
import type { ObservatorySnapshot } from "./types";
import {
  applyAgentDelta,
  applyDelta,
  applyEscalationDelta,
  applyLeaseDelta,
  applySwarmDelta,
  type AgentDeltaFrame,
  type EscalationDeltaFrame,
  type LeaseDeltaFrame,
  type SwarmDeltaFrame,
  type TaskUpdateFrame,
} from "./lib/deltaReducer";
import { buildStreamUrl } from "./app-helpers";
import {
  ALL_VALUE,
  resolveTabAlias,
  resolveTabSubmode,
  type TabId,
  type ThemeMode,
  type SkinDensity,
} from "./components/observatory-shell/constants";

export interface UrlUiState {
  tab: TabId;
  submode?: string;
  workspace: string;
  plan: string;
  task: string | null;
}

/** Reads Observatory navigation filters from the current browser query string. */
export function readInitialUrlState(): UrlUiState {
  if (typeof window === "undefined") {
    return { tab: "flow", workspace: ALL_VALUE, plan: ALL_VALUE, task: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get("tab");
  const rawWorkspace = params.get("workspace")?.trim();
  const rawPlan = params.get("plan")?.trim();
  const rawTask = params.get("task")?.trim();
  return {
    tab: resolveTabAlias(rawTab),
    submode: resolveTabSubmode(rawTab) ?? params.get("view")?.trim() ?? undefined,
    workspace: rawWorkspace && rawWorkspace.length > 0 ? rawWorkspace : ALL_VALUE,
    plan: rawPlan && rawPlan.length > 0 ? rawPlan : ALL_VALUE,
    task: rawTask && rawTask.length > 0 ? rawTask : null,
  };
}

/** Keeps `?workspace=&plan=&tab=&task=` synchronized via replaceState and popstate. */
export function useUrlStateSync(
  state: UrlUiState,
  setters: {
    setTab: (tab: TabId) => void;
    setSelectedWorkspace: (workspace: string) => void;
    setSelectedPlan: (plan: string) => void;
    setInspectedTaskCode: (task: string | null) => void;
  },
) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (state.tab !== "flow") params.set("tab", state.tab);
    if (state.workspace && state.workspace !== ALL_VALUE) params.set("workspace", state.workspace);
    if (state.plan && state.plan !== ALL_VALUE) params.set("plan", state.plan);
    if (state.task) params.set("task", state.task);
    const qs = params.toString();
    const nextUrl = qs
      ? `${window.location.pathname}?${qs}${window.location.hash}`
      : `${window.location.pathname}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [state.tab, state.workspace, state.plan, state.task]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const next = readInitialUrlState();
      setters.setTab(next.tab);
      setters.setSelectedWorkspace(next.workspace);
      setters.setSelectedPlan(next.plan);
      setters.setInspectedTaskCode(next.task);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [setters.setTab, setters.setSelectedWorkspace, setters.setSelectedPlan, setters.setInspectedTaskCode]);
}

export function readInitialMode(): ThemeMode {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-theme") : null;
  if (saved === "light" || saved === "dark" || saved === "high-contrast") return saved;
  return "dark";
}

export function readInitialDensity(): SkinDensity {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mw-obs-density") : null;
  if (saved === "compact") return "compact";
  return "comfortable";
}

export function readInitialDoodlebook(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem("mw-obs-doodlebook") === "true";
}

export function useThemePersistence(mode: ThemeMode, density: SkinDensity, doodlebook: boolean) {
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.density = density;
    document.documentElement.classList.toggle("dark", mode === "dark");
    document.documentElement.classList.toggle("high-contrast", mode === "high-contrast");

    if (doodlebook) {
      document.documentElement.dataset.skin = "doodlebook";
      applyGenreDnaAttribute("doodlebook-funky-grunge");
    } else {
      delete document.documentElement.dataset.skin;
      applyGenreDnaAttribute(null);
    }

    try {
      localStorage.setItem("mw-obs-theme", mode);
      localStorage.setItem("mw-obs-density", density);
      localStorage.setItem("mw-obs-doodlebook", String(doodlebook));
    } catch {
      // Ignore storage restriction errors.
    }
  }, [mode, density, doodlebook]);
}

type SseState = "connecting" | "live" | "reconnecting" | "offline";

export function useSseStream(
  loadSnapshot: () => Promise<void>,
  loadRegistryAndAi: () => Promise<void>,
  setSnapshot: React.Dispatch<React.SetStateAction<ObservatorySnapshot | null>>,
  setLastSnapshotTime: (time: string) => void,
  setSseState: (state: SseState) => void,
  selectedWorkspace: string = ALL_VALUE,
  selectedGithubAccount: string = ALL_VALUE,
) {
  useEffect(() => {
    void loadSnapshot();
    void loadRegistryAndAi();
    const streamUrl = buildStreamUrl(selectedWorkspace, selectedGithubAccount);
    const es = new EventSource(streamUrl);
    es.addEventListener("snapshot", (ev) => {
      const data = JSON.parse((ev as MessageEvent<string>).data) as ObservatorySnapshot;
      setSnapshot(data);
      setLastSnapshotTime(data.generatedAt);
    });
    es.addEventListener("task.update", (ev) => {
      const frame = JSON.parse((ev as MessageEvent<string>).data) as TaskUpdateFrame;
      setSnapshot((current) => (current ? applyDelta(current, frame) : current));
      setLastSnapshotTime(frame.generatedAt);
    });
    es.addEventListener("agent.delta", (ev) => {
      const frame = JSON.parse((ev as MessageEvent<string>).data) as AgentDeltaFrame;
      setSnapshot((current) => (current ? applyAgentDelta(current, frame) : current));
      setLastSnapshotTime(frame.generatedAt);
    });
    es.addEventListener("swarm.delta", (ev) => {
      const frame = JSON.parse((ev as MessageEvent<string>).data) as SwarmDeltaFrame;
      setSnapshot((current) => (current ? applySwarmDelta(current, frame) : current));
      setLastSnapshotTime(frame.generatedAt);
    });
    es.addEventListener("lease.delta", (ev) => {
      const frame = JSON.parse((ev as MessageEvent<string>).data) as LeaseDeltaFrame;
      setSnapshot((current) => (current ? applyLeaseDelta(current, frame) : current));
      setLastSnapshotTime(frame.generatedAt);
    });
    es.addEventListener("escalation.delta", (ev) => {
      const frame = JSON.parse((ev as MessageEvent<string>).data) as EscalationDeltaFrame;
      setSnapshot((current) => (current ? applyEscalationDelta(current, frame) : current));
      setLastSnapshotTime(frame.generatedAt);
    });
    es.onopen = () => setSseState("live");
    es.onerror = () => setSseState(es.readyState === EventSource.CONNECTING ? "reconnecting" : "offline");
    return () => es.close();
  }, [
    loadSnapshot,
    loadRegistryAndAi,
    setSnapshot,
    setLastSnapshotTime,
    setSseState,
    selectedWorkspace,
    selectedGithubAccount,
  ]);
}
