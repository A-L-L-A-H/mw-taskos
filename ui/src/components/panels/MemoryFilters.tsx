import { useT } from "../../i18n";
import { Input } from "@moonwitness/ui/components/input";
import { SelectField } from "@moonwitness/ui/components/select-field";

interface Props {
  readonly kinds: readonly string[];
  readonly paths: readonly string[];
  readonly kindFilter: string;
  readonly pathQuery: string;
  readonly onKindChange: (value: string) => void;
  readonly onQueryChange: (value: string) => void;
}

export function MemoryFilters({
  kinds,
  paths,
  kindFilter,
  pathQuery,
  onKindChange,
  onQueryChange,
}: Props) {
  const t = useT();
  return (
    <div className="obs-memory-filters">
      <label className="obs-mono" htmlFor="memory-kind">Kind</label>
      <SelectField
        id="memory-kind"
        value={kindFilter}
        onChange={(event) => onKindChange(event.target.value)}
      >
        <option value="__all__">{t("legacy.allKinds")}</option>
        {kinds.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
      </SelectField>
      <label className="obs-mono" htmlFor="memory-path">Path / task / pattern</label>
      <Input
        id="memory-path"
        value={pathQuery}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="filter by path, task, or failure pattern"
      />
      <select
        className="obs-select"
        value={paths.find((path) => path === pathQuery) ?? ""}
        onChange={(event) => onQueryChange(event.target.value)}
      >
        <option value="">{t("legacy.allPaths")}</option>
        {paths.map((path) => <option key={path} value={path}>{path}</option>)}
      </select>
    </div>
  );
}
