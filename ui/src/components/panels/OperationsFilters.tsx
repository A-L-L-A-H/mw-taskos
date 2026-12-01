import { Input } from "@moonwitness/ui/components/input";
import type { LeaseFilters } from "../operations-helpers";

export function LeaseFiltersBar({
  filters,
  runtimes,
  tiers,
  updateFilter,
}: {
  readonly filters: LeaseFilters;
  readonly runtimes: readonly string[];
  readonly tiers: readonly string[];
  readonly updateFilter: <K extends keyof LeaseFilters>(key: K, value: LeaseFilters[K]) => void;
}) {
  return (
    <div
      className="obs-ops-filters"
      style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", margin: "1rem 0" }}
    >
      <label className="obs-mono" htmlFor="ops-runtime">Runtime</label>
      <select
        id="ops-runtime"
        className="obs-select"
        value={filters.runtime}
        onChange={(event) => updateFilter("runtime", event.target.value)}
      >
        <option value="all">All</option>
        {runtimes.map((runtime) => (
          <option key={runtime} value={runtime}>{runtime}</option>
        ))}
      </select>
      <label className="obs-mono" htmlFor="ops-tier">Tier</label>
      <select
        id="ops-tier"
        className="obs-select"
        value={filters.tier}
        onChange={(event) => updateFilter("tier", event.target.value)}
      >
        <option value="all">All</option>
        {tiers.map((tier) => <option key={tier} value={tier}>{tier}</option>)}
      </select>
      <label className="obs-mono" htmlFor="ops-task">Task</label>
      <Input
        id="ops-task"
        value={filters.task}
        onChange={(event) => updateFilter("task", event.target.value)}
        placeholder="task code or URN"
      />
      <label className="obs-mono" htmlFor="ops-status">Status</label>
      <select
        id="ops-status"
        className="obs-select"
        value={filters.status}
        onChange={(event) => updateFilter("status", event.target.value as LeaseFilters["status"])}
      >
        <option value="all">All</option>
        <option value="active">Active</option>
        <option value="stale">Stale</option>
      </select>
    </div>
  );
}

