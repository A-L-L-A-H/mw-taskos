import type { ObservatoryPlanSnapshot } from "../../types";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

export function TaskCodeSelect({ plan, value, onChange }: Props) {
  const openTasks = plan?.tasks.filter((t) => t.status !== "done") ?? [];
  const options = openTasks.map((t) => (
    <option key={t.code} value={t.code}>{t.code} ({t.status})</option>
  ));
  return (
    <select className="obs-select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Role / General</option>
      {options}
    </select>
  );
}
