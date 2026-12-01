import { Input } from "@moonwitness/ui/components/input";
import type { ObservatoryPlanSnapshot } from "../../types";
import { RuntimeSelect } from "./RuntimeSelect";
import { TaskCodeSelect } from "./TaskCodeSelect";

interface WorkerValues {
  readonly taskCode: string;
  readonly runtime: string;
  readonly customRuntime: string;
}

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly values: WorkerValues;
  readonly onChange: (key: keyof WorkerValues, value: string) => void;
}

export function WorkerSelectors({ plan, values, onChange }: Props) {
  const { taskCode, runtime, customRuntime } = values;
  return (
    <>
      <TaskCodeSelect
        plan={plan}
        value={taskCode}
        onChange={(value) => onChange("taskCode", value)}
      />
      <RuntimeSelect value={runtime} onChange={(value) => onChange("runtime", value)} />
      {runtime === "__custom__" && (
        <Input
          style={{ width: "145px" }}
          placeholder="CLI / runtime id..."
          value={customRuntime}
          onChange={(e) => onChange("customRuntime", e.target.value)}
        />
      )}
    </>
  );
}
