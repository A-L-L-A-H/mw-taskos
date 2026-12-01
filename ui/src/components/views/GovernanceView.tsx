import { useMemo, useState } from "react";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Input } from "@moonwitness/ui/components/input";
import { Panel } from "@moonwitness/ui/components/panel";
import { SelectField } from "@moonwitness/ui/components/select-field";
import type { ObservatoryPlanSnapshot, ObservatoryTaskRow } from "../../types";
import { GateRow } from "../panels/GateRow";
import { PolicyWatchdogPanel } from "../panels/PolicyWatchdogPanel";
import "../../styles/governance.css";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
}

type GateGroup = "scope" | "verify" | "proof" | "remote" | "protected";

const GATE_GROUPS: readonly GateGroup[] = ["scope", "verify", "proof", "remote", "protected"];

function taskGroups(task: ObservatoryTaskRow): readonly GateGroup[] {
  const groups: GateGroup[] = ["scope"];
  if (task.verifyCommands.length > 0) groups.push("verify");
  if (task.invariants.length > 0) groups.push("proof");
  const remoteText = `${task.doNot.join(" ")} ${task.invariants.map((i) => i.rule).join(" ")}`.toLowerCase();
  if (/remote|push|promote|mirror|github/.test(remoteText)) groups.push("remote");
  const protectedText = [
    task.ownerFiles.join(" "),
    task.ownerGlobs.join(" "),
    task.doNot.join(" "),
  ].join(" ").toLowerCase();
  if (/protected|\.githooks|codeowners|workflow|governance/.test(protectedText)) groups.push("protected");
  return groups;
}

function matchesQuery(task: ObservatoryTaskRow, needle: string): boolean {
  const haystack = `${task.code} ${task.title} ${task.status}`.toLowerCase();
  return haystack.includes(needle);
}

function isVisible(task: ObservatoryTaskRow, group: "all" | GateGroup, needle: string): boolean {
  if (group !== "all" && !taskGroups(task).includes(group)) return false;
  return needle === "" || matchesQuery(task, needle);
}

function selectTasks(
  tasks: readonly ObservatoryTaskRow[],
  query: string,
  group: "all" | GateGroup,
) {
  const needle = query.trim().toLowerCase();
  return tasks.filter((task) => isVisible(task, group, needle));
}

function TaskResults({ visible }: { visible: readonly ObservatoryTaskRow[] }) {
  if (visible.length === 0) {
    return (
      <EmptyState
        title="No tasks match the governance filters"
        description="Select a plan with tasks or adjust the gate filter."
        headingLevel={3}
      />
    );
  }
  return (
    <div className="obs-governance-list">
      {visible.map((task) => <GateRow key={task.urn} task={task} />)}
    </div>
  );
}

function GovernanceFilters({ query, group, onQueryChange, onGroupChange }: {
  readonly query: string;
  readonly group: "all" | GateGroup;
  readonly onQueryChange: (value: string) => void;
  readonly onGroupChange: (value: "all" | GateGroup) => void;
}) {
  return (
    <div className="obs-governance-filters">
      <Input
        placeholder="Filter by task code, title, or status..."
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        style={{ width: "min(100%, 22rem)" }}
      />
      <label className="obs-mono" htmlFor="governance-gate">Gate</label>
      <SelectField
        id="governance-gate"
        value={group}
        onChange={(e) => onGroupChange(e.target.value as "all" | GateGroup)}
      >
        <option value="all">All gates</option>
        {GATE_GROUPS.map((item) => <option key={item} value={item}>{item}</option>)}
      </SelectField>
    </div>
  );
}

export function GovernanceView({ plan }: Props) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<"all" | GateGroup>("all");

  const tasks = plan?.tasks ?? [];
  const visible = useMemo(() => selectTasks(tasks, query, group), [tasks, query, group]);

  return (
    <div className="obs-governance" style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}>
      <PolicyWatchdogPanel />
      <Panel
        title={`Papan Tata Tertib Kelas (${visible.length}/${tasks.length} tugas)`}
        description={
          "Aturan main baca-saja: garis batas file, perintah cek kerapian, pantangan, tahap kirim, " +
          "dan daftar pemilik sah. Gak ada tombol curang."
        }
        surface="default"
        frame="scuffed"
      >
        <GovernanceFilters
          query={query}
          group={group}
          onQueryChange={setQuery}
          onGroupChange={setGroup}
        />
        {visible.length === 0 ? (
          <EmptyState
            title="Gak ada tugas yang cocok sama filter tata tertib"
            description="Pilih buku gambar yang ada tugasnya atau ubah filter gerbang."
            headingLevel={3}
          />
        ) : (
          <TaskResults visible={visible} />
        )}
      </Panel>
    </div>
  );
}
