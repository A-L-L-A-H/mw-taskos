import { ObservatoryShell } from "./components/ObservatoryShell";
import { useAppState } from "./useAppState";

export function App() {
  const state = useAppState();
  return <ObservatoryShell {...state} />;
}
