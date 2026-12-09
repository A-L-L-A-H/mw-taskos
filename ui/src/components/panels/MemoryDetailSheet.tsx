import { useT } from "../../i18n";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@moonwitness/ui/components/sheet";
import type { EpisodeMetadata } from "../../types";
import type { PitfallResponse } from "../memory-explorer-helpers";
import { MemoryMatches } from "./MemoryExplorerTable";

interface Props {
  readonly selected: EpisodeMetadata | null;
  readonly detail: PitfallResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onOpenChange: (open: boolean) => void;
}

export function MemoryDetailSheet({
  selected,
  detail,
  loading,
  error,
  onOpenChange,
}: Props) {
  const t = useT();
  return (
    <Sheet open={selected !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{t("legacy.pitfallDetail")}</SheetTitle>
          <SheetDescription>
            Redacted summary, failure pattern, and provenance from /api/memory/pitfalls.
          </SheetDescription>
        </SheetHeader>
        {selected && (
          <div className="obs-memory-detail">
            <dl>
              <dt>{t("legacy.episodeId")}</dt><dd className="obs-mono">{selected.id}</dd>
              <dt>Kind</dt><dd>{selected.kind}</dd>
              <dt>Status</dt><dd>{selected.status}</dd>
              <dt>Task</dt>
              <dd className="obs-mono">{selected.taskCode ?? selected.taskUrn ?? "—"}</dd>
              <dt>Path</dt><dd className="obs-mono">{selected.path ?? "—"}</dd>
              <dt>Importance</dt><dd>{selected.importance}</dd>
              <dt>{t("legacy.accessCount")}</dt><dd>{selected.accessCount}</dd>
              <dt>{t("legacy.provenanceHash")}</dt>
              <dd className="obs-mono">{selected.provenanceHash}</dd>
              <dt>Summary (redacted)</dt><dd>{selected.summaryRedacted}</dd>
              <dt>{t("legacy.failurePattern")}</dt><dd>{selected.failurePattern || "none"}</dd>
            </dl>
            <MemoryMatches detail={detail} loading={loading} error={error} />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
