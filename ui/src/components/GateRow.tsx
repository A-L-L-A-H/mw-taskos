import { Badge } from "@moonwitness/ui/components/badge";
import { Panel } from "@moonwitness/ui/components/panel";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { ObservatoryTaskRow } from "../types";

interface Props {
  readonly task: ObservatoryTaskRow;
}

export function GateRow({ task }: Props) {
  return (
    <Panel
      title={`${task.code} · ${task.title}`}
      description={`${task.planId} · ${task.waveId} · ${task.status}`}
      surface="default"
      frame="line"
    >
      <div className="obs-gate-row">
        <div className="obs-gate-facts">
          <Badge variant="cyan" size="sm">{task.kind}</Badge>
          <Badge variant="default" size="sm">{task.deliveryStage}</Badge>
          <Badge variant={task.risk === "R2" || task.risk === "R3" ? "warning" : "default"} size="sm">{task.risk}</Badge>
          <StatusPill variant={task.onCriticalPath ? "dirty" : "ready"} size="sm">{task.onCriticalPath ? "critical path" : "normal path"}</StatusPill>
          <span className="obs-card-meta">invariants: {task.invariants.length}</span>
          <span className="obs-card-meta">verify: {task.verifyCommands.length}</span>
        </div>

        <div className="obs-gate-lists">
          <section>
            <h4>Owner files</h4>
            {task.ownerFiles.length === 0 ? <p className="obs-card-meta">none</p> : (
              <ul>{task.ownerFiles.map((file) => <li key={file} className="obs-mono">{file}</li>)}</ul>
            )}
          </section>
          <section>
            <h4>Owner globs</h4>
            {task.ownerGlobs.length === 0 ? <p className="obs-card-meta">none</p> : (
              <ul>{task.ownerGlobs.map((glob) => <li key={glob} className="obs-mono">{glob}</li>)}</ul>
            )}
          </section>
          <section>
            <h4>Verify commands</h4>
            {task.verifyCommands.length === 0 ? <p className="obs-card-meta">none</p> : (
              <ol>
                {task.verifyCommands.map((command) => (
                  <li key={command.cmd}>
                    <code className="obs-mono">{command.cmd}</code>
                    <span className="obs-card-meta">expected exit {command.expectedExitCode ?? 0}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section>
            <h4>Invariants</h4>
            {task.invariants.length === 0 ? <p className="obs-card-meta">none</p> : (
              <ul>
                {task.invariants.map((invariant) => (
                  <li key={invariant.id}>
                    <span className="obs-mono">{invariant.id}</span> {invariant.rule}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h4>Do not</h4>
            {task.doNot.length === 0 ? <p className="obs-card-meta">none</p> : (
              <ul>{task.doNot.map((rule) => <li key={rule}>{rule}</li>)}</ul>
            )}
          </section>
          <section>
            <h4>Acceptance criteria</h4>
            {task.acceptanceCriteria.length === 0 ? <p className="obs-card-meta">none</p> : (
              <ol>{task.acceptanceCriteria.map((criterion) => <li key={criterion}>{criterion}</li>)}</ol>
            )}
          </section>
        </div>
      </div>
    </Panel>
  );
}
