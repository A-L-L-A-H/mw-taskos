import { TabsList, TabsTrigger } from "@moonwitness/ui/components/tabs";
import {
  CrayonNibIcon,
  RadarCrayonIcon,
  SketchbookIcon,
  StarStampIcon,
} from "../CrayonIcons";
import { TAB_GROUPS, TAB_LABELS } from "./constants";

function GroupIcon({ groupId }: { groupId: string }) {
  if (groupId === "observe") return <RadarCrayonIcon size={13} />;
  if (groupId === "act") return <CrayonNibIcon size={13} />;
  if (groupId === "verify") return <StarStampIcon size={13} />;
  return <SketchbookIcon size={13} />;
}

const GROUP_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "0.3rem",
  paddingRight: "0.55rem",
  borderRight: "1px dashed var(--mw-border-subtle)",
} as const;

const GROUP_LABEL_STYLE = {
  fontFamily: "var(--mw-font-mono, monospace)",
  fontSize: "0.6rem",
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  color: "var(--mw-ink-soft)",
  marginRight: "0.15rem",
} as const;

function GroupTriggers({
  group,
  last,
  activeSwarmMembers,
}: {
  group: (typeof TAB_GROUPS)[number];
  last: boolean;
  activeSwarmMembers: number;
}) {
  return (
    <div
      className="obs-nav-group"
      style={{
        ...GROUP_STYLE,
        paddingRight: last ? 0 : GROUP_STYLE.paddingRight,
        borderRight: last ? "none" : GROUP_STYLE.borderRight,
      }}
    >
      <span className="obs-nav-group-label" style={{ ...GROUP_LABEL_STYLE, display: "inline-flex", alignItems: "center", gap: "0.22rem" }}>
        <GroupIcon groupId={group.id} />
        {group.label}
      </span>
      {group.tabs.map((value) => (
        <TabsTrigger key={value} value={value}>
          {value === "swarm"
            ? `${TAB_LABELS[value]} (${activeSwarmMembers})`
            : TAB_LABELS[value]}
        </TabsTrigger>
      ))}
    </div>
  );
}

export function TabNav({ activeSwarmMembers }: { activeSwarmMembers: number }) {
  const lastIndex = TAB_GROUPS.length - 1;
  return (
    <TabsList className="obs-tabs" aria-label="Observatory sections">
      {TAB_GROUPS.map((group, index) => (
        <GroupTriggers
          key={group.id}
          group={group}
          last={index === lastIndex}
          activeSwarmMembers={activeSwarmMembers}
        />
      ))}
    </TabsList>
  );
}
