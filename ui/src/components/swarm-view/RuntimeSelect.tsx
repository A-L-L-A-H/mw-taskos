import { BUILTIN_RUNTIMES } from "./helpers";

interface Props {
  readonly value: string;
  readonly onChange: (value: string) => void;
}

export function RuntimeSelect({ value, onChange }: Props) {
  return (
    <select className="obs-select" value={value} onChange={(e) => onChange(e.target.value)}>
      {BUILTIN_RUNTIMES.map((rt) => (
        <option key={rt} value={rt}>{rt}</option>
      ))}
      <option value="__custom__">custom runtime...</option>
    </select>
  );
}
