import { useT } from "../../i18n";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@moonwitness/ui/components/table";
import type { SwarmMemberRow } from "../../types";
import { memberStateVariant } from "../swarm-helpers";

interface Props {
  readonly members: readonly SwarmMemberRow[];
  readonly stalled: ReadonlySet<string>;
  readonly scrollLabel: string;
}

function MemberStateCell({
  member,
  stalled,
}: {
  readonly member: SwarmMemberRow;
  readonly stalled: ReadonlySet<string>;
}) {
  const t = useT();
  const isStalled = stalled.has(member.name);
  return (
    <StatusPill
      variant={isStalled ? "dirty" : memberStateVariant(member.state)}
      size="sm"
      pulse={member.state === "working" && !isStalled}
    >
      {isStalled ? "stalled" : member.state}
    </StatusPill>
  );
}

export function ThreadMembersTable({ members, stalled, scrollLabel }: Props) {
  const t = useT();
  return (
    <Table scrollLabel={scrollLabel} density="compact">
      <TableHead>
        <TableRow>
          <TableHeader>Member</TableHeader>
          <TableHeader>Role</TableHeader>
          <TableHeader>Runtime</TableHeader>
          <TableHeader>Task</TableHeader>
          <TableHeader>State</TableHeader>
          <TableHeader>{t("legacy.lastRead")}</TableHeader>
        </TableRow>
      </TableHead>
      <TableBody>
        {members.map((member) => (
          <TableRow key={member.name}>
            <TableCell className="obs-code-tag">@{member.name}</TableCell>
            <TableCell>{member.role}</TableCell>
            <TableCell>{member.runtime}</TableCell>
            <TableCell className="obs-mono">{member.task_code || "—"}</TableCell>
            <TableCell>
              <MemberStateCell member={member} stalled={stalled} />
            </TableCell>
            <TableCell className="obs-mono">#{member.last_read_seq}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
