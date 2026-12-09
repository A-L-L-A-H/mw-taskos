import { useT } from "../../i18n";
import { Badge } from "@moonwitness/ui/components/badge";
import { StatusPill } from "@moonwitness/ui/components/status-pill";
import type { ObservatoryTaskRow } from "../../types";

type VerifyCommand = {
  readonly cmd: string;
  readonly expectedExitCode?: number;
  readonly expectedOutput?: string;
};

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

function VerifyCommandsSection({ commands }: { commands: readonly VerifyCommand[] }) {
  const t = useT();
  if (commands.length === 0) {
    return (
      <section>
        <h4>{t("legacy.verifyCommands")}</h4>
        <p className="obs-card-meta">none</p>
      </section>
    );
  }
  return (
    <section>
      <h4>{t("legacy.verifyCommands")}</h4>
      <ol>
        {commands.map((command) => (
          <li key={command.cmd}>
            <code className="obs-mono">{command.cmd}</code>
            <span className="obs-card-meta">
              expected exit {dashIfUndefined(command.expectedExitCode)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function InvariantsSection({ invariants }: { invariants: readonly { readonly id: string; readonly rule: string }[] }) {
  if (invariants.length === 0) {
    return (
      <section>
        <h4>Invariants</h4>
        <p className="obs-card-meta">none</p>
      </section>
    );
  }
  return (
    <section>
      <h4>Invariants</h4>
      <ul>
        {invariants.map((invariant) => (
          <li key={invariant.id}>
            <span className="obs-mono">{invariant.id}</span> {invariant.rule}
          </li>
        ))}
      </ul>
    </section>
  );
}

function dashIfUndefined(value: number | undefined): string {
  return value === undefined ? "—" : String(value);
}

export function GateRowLists({ task }: { task: ObservatoryTaskRow }) {
  const t = useT();
  return (
    <div className="obs-gate-lists">
      <PathList title={t("legacy.ownerFiles")} values={task.ownerFiles} />
      <PathList title={t("legacy.ownerGlobs")} values={task.ownerGlobs} />
      <VerifyCommandsSection commands={task.verifyCommands} />
      <InvariantsSection invariants={task.invariants} />
      <PathList title={t("legacy.doNot")} values={task.doNot} />
      <PathList title={t("legacy.acceptanceCriteria")} values={task.acceptanceCriteria} />
    </div>
  );
}
