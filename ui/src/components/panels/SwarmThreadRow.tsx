import { Badge } from "@moonwitness/ui/components/badge";
import { Button } from "@moonwitness/ui/components/button";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import {
  LogConsole,
  type LogConsoleEntry,
} from "@moonwitness/ui/components/log-console";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@moonwitness/ui/components/sheet";
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@moonwitness/ui/components/accordion";
import type { SwarmMemberRow, SwarmMessageRow } from "../../types";
import { ThreadMembersTable } from "./SwarmThreadMembers";

interface Props {
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly goal: string;
  readonly membersJson: string;
  readonly swarmId: string;
  readonly updatedAt: string;
  readonly memberCount: number;
  readonly members: readonly SwarmMemberRow[];
  readonly messages: readonly SwarmMessageRow[];
  readonly stalled: ReadonlySet<string>;
  readonly entries: readonly LogConsoleEntry[];
}

function ThreadDetailSheet(props: Props) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline">
          Open thread detail
        </Button>
      </SheetTrigger>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>{props.title || props.threadId}</SheetTitle>
          <SheetDescription>Thread identity and raw membership contract.</SheetDescription>
        </SheetHeader>
        <dl className="obs-swarm-thread-detail">
          <dt>Thread ID</dt><dd className="obs-mono">{props.threadId}</dd>
          <dt>Swarm ID</dt><dd className="obs-mono">{props.swarmId}</dd>
          <dt>Status</dt><dd>{props.status}</dd>
          <dt>Updated</dt><dd className="obs-mono">{props.updatedAt}</dd>
          <dt>Goal</dt><dd>{props.goal || "—"}</dd>
          <dt>members_json</dt><dd className="obs-mono">{props.membersJson}</dd>
          <dt>Linked messages</dt><dd>{props.messages.length}</dd>
        </dl>
      </SheetContent>
    </Sheet>
  );
}

function ThreadBody(props: Props) {
  return (
    <>
      <p className="obs-card-meta">{props.goal || "No goal recorded."}</p>
      {props.members.length === 0 ? (
        <EmptyState
          title="Thread has no registered members"
          description={`members_json for ${props.threadId} contains no member that matches the live swarm registry.`}
          headingLevel={4}
        />
      ) : (
        <ThreadMembersTable
          members={props.members}
          stalled={props.stalled}
          scrollLabel={`Members of ${props.title || props.threadId}`}
        />
      )}
      <LogConsole
        entries={props.entries}
        title={`Thread messages (${props.entries.length})`}
        description="Blackboard messages linked by member, task code, thread id, or goal text."
        emptyMessage="No blackboard messages linked to this thread."
      />
      <ThreadDetailSheet {...props} />
    </>
  );
}

export function SwarmThreadRow(props: Props) {
  return (
    <AccordionItem key={props.threadId} value={props.threadId}>
      <AccordionTrigger>
        <span className="obs-swarm-thread-title">
          <strong>{props.title || props.threadId}</strong>
          <Badge variant={props.status === "active" ? "cyan" : "default"} size="sm">
            {props.status}
          </Badge>
          <Badge variant="magenta" size="sm">{props.memberCount} member(s)</Badge>
          <Badge variant="default" size="sm">{props.messages.length} message(s)</Badge>
        </span>
      </AccordionTrigger>
      <AccordionContent>
        <ThreadBody {...props} />
      </AccordionContent>
    </AccordionItem>
  );
}
