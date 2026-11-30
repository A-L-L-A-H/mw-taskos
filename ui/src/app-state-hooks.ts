import { useEffect } from "react";
import type { ObservatorySnapshot } from "./types";
import { applyDelta, type TaskUpdateFrame } from "./lib/deltaReducer";
import type { ThemeMode, SkinDensity } from "./components/observatory-shell/constants";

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

export function useThemePersistence(mode: ThemeMode, density: SkinDensity) {
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.density = density;
    document.documentElement.classList.toggle("dark", mode === "dark");
    document.documentElement.classList.toggle("high-contrast", mode === "high-contrast");
    try {
      localStorage.setItem("mw-obs-theme", mode);
      localStorage.setItem("mw-obs-density", density);
    } catch {
      // Ignore storage restriction errors.
    }
  }, [mode, density]);
}

type SseState = "connecting" | "live" | "reconnecting" | "offline";

export function useSseStream(
  loadSnapshot: () => Promise<void>,
  loadRegistryAndAi: () => Promise<void>,
  setSnapshot: React.Dispatch<React.SetStateAction<ObservatorySnapshot | null>>,
  setLastSnapshotTime: (time: string) => void,
  setSseState: (state: SseState) => void,
) {
  useEffect(() => {
    void loadSnapshot();
    void loadRegistryAndAi();
    const es = new EventSource("/api/stream");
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
    es.onopen = () => setSseState("live");
    es.onerror = () => setSseState(es.readyState === EventSource.CONNECTING ? "reconnecting" : "offline");
    return () => es.close();
  }, [loadSnapshot, loadRegistryAndAi, setSnapshot, setLastSnapshotTime, setSseState]);
}
