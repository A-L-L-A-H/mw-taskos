import { FilterFacetBar, type FilterFacet } from "@moonwitness/ui/components/filter-facet-bar";
import { ALL_VALUE } from "./constants";

interface Props {
  readonly facets: readonly FilterFacet[];
  readonly onWorkspaceChange: (value: string) => void;
  readonly onPlanChange: (value: string) => void;
}

export function HeaderFacets({ facets, onWorkspaceChange, onPlanChange }: Props) {
  if (facets.length === 0) return null;
  const remove = (id: string) => {
    if (id === "workspace") onWorkspaceChange(ALL_VALUE);
    if (id === "plan") onPlanChange(ALL_VALUE);
  };
  return (
    <div style={{ marginBottom: "0.9rem" }}>
      <FilterFacetBar facets={facets} onFacetRemove={remove} />
    </div>
  );
}

