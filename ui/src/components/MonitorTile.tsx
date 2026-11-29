import { MetricTile, type MetricTileProps } from "@moonwitness/ui/components/metric-tile";

interface Props {
  readonly label: string;
  readonly value: string | number;
  readonly detail: string;
  readonly accent: NonNullable<MetricTileProps["accent"]>;
  readonly attention?: boolean;
}

export function MonitorTile({ label, value, detail, accent, attention = false }: Props) {
  return (
    <div className="obs-monitor-tile" data-attention={attention}>
      <MetricTile
        label={label}
        value={value}
        detail={detail}
        accent={accent}
        surface="default"
        frame="line"
        size="compact"
      />
    </div>
  );
}
