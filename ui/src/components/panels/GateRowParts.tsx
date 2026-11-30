import { Badge } from "@moonwitness/ui/components/badge";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { ObservatoryTaskRow } from "../types";

function PathList({ title, values }: { title: string; values: readonly string[] }) {
  return (
    <section>
      <h4>{title}</h4>
      {values.length === 0 ? (
        <p className="obs-card-meta">none</p>
      ) : (
        <ul>
          {values.map((value) => (
            <li key={value} className="obs-mono">{value}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function GateRowFacts({ task }: { task: ObservatoryTaskRow }) {
  const riskVariant = task.risk === "R2" || task.risk === "R3" ? "warning" : "default";
  return (
    <div className="obs-gate-facts">
      <Badge variant="cyan" size="sm">{task.kind}</Badge>
      <Badge variant="default" size="sm">{task.deliveryStage}</Badge>
      <Badge variant={riskVariant} size="sm">{task.risk}</Badge>
      <StatusPill variant={task.onCriticalPath ? "dirty" : "ready"} size="sm">
        {task.onCriticalPath ? "critical path" : "normal path"}
      </StatusPill>
      <span className="obs-card-meta">invariants: {task.invariants.length}</span>
      <span className="obs-card-meta">verify: {task.verifyCommands.length}</span>
    </div>
  );
}

export function GateRowLists({ task }: { task: ObservatoryTaskRow }) {
  return (
    <div className="obs-gate-lists">
      <PathList title="Owner files" values={task.ownerFiles} />
      <PathList title="Owner globs" values={task.ownerGlobs} />
      <section>
        <h4>Verify commands</h4>
        {task.verifyCommands.length === 0 ? (
          <p className="obs-card-meta">none</p>
        ) : (
          <ol>
            {task.verifyCommands.map((command) => (
              <li key={command.cmd}>
                <code className="obs-mono">{command.cmd}</code>
                <span className="obs-card-meta">
                  expected exit {command.expectedExitCode ?? 0}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section>
        <h4>Invariants</h4>
        {task.invariants.length === 0 ? (
          <p className="obs-card-meta">none</p>
        ) : (
          <ul>
            {task.invariants.map((invariant) => (
              <li key={invariant.id}>
                <span className="obs-mono">{invariant.id}</span> {invariant.rule}
              </li>
            ))}
          </ul>
        )}
      </section>
      <PathList title="Do not" values={task.doNot} />
      <PathList title="Acceptance criteria" values={task.acceptanceCriteria} />
    </div>
  );
}
