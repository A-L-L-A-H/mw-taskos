import { useT } from "../../i18n";
const LEGEND_STYLE = {
  position: "absolute",
  bottom: 12,
  right: 12,
  display: "flex",
  gap: "1rem",
  flexWrap: "wrap",
  fontSize: "0.65rem",
  fontFamily: "var(--mw-font-mono)",
  color: "var(--mw-ink-soft)",
  background: "var(--mw-surface)",
  padding: "0.5rem 0.75rem",
  border: "2px solid var(--mw-border)",
  borderRadius: "var(--mw-radius-sm)",
  boxShadow: "2px 2px 0 var(--mw-ink)",
} as const;

const SEPARATOR_STYLE = {
  borderLeft: "2px solid var(--mw-border)",
  paddingLeft: "0.5rem",
  marginLeft: "0.25rem",
} as const;

const SWATCH_STYLE = {
  display: "inline-block",
  width: "0.75rem",
  height: "0.75rem",
  borderRadius: "50%",
  marginRight: "0.25rem",
  verticalAlign: "middle",
} as const;

function Swatch({ background, border }: { background: string; border?: string }) {
  return (
    <span
      style={{
        ...SWATCH_STYLE,
        background,
        ...(border ? { border } : {}),
      }}
    />
  );
}

function LegendItem({
  color,
  label,
  separator,
  border,
}: {
  color: string;
  label: string;
  separator?: boolean;
  border?: string;
}) {
  return (
    <span style={separator ? SEPARATOR_STYLE : undefined}>
      <Swatch background={color} border={border} />
      {label}
    </span>
  );
}

export function MapLegend() {
  const t = useT();
  return (
    <div className="obs-workgraph-legend" style={LEGEND_STYLE}>
      <LegendItem color="var(--mw-success)" label="Done" />
      <LegendItem color="var(--mw-cyan)" label="Active" />
      <LegendItem color="var(--mw-primary)" label="Ready" />
      <LegendItem color="var(--mw-destructive)" label="Blocked" />
      <LegendItem color="var(--mw-warning)" label="Skipped" />
      <LegendItem color="transparent" border="2px dashed var(--mw-warning)" label={t("legacy.criticalPath")} separator />
      <LegendItem color="transparent" border="2px solid var(--mw-destructive)" label="Cycle" separator />
    </div>
  );
}
