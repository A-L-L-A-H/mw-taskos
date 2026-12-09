import { useT } from "../../i18n";
import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import { WorkerSelectors } from "./WorkerSelectors";
import type { ObservatoryPlanSnapshot } from "../../types";
import { BUILTIN_RUNTIMES, type PostAction } from "./helpers";

interface Props {
  readonly plan: ObservatoryPlanSnapshot | undefined;
  readonly busy: boolean;
  readonly onAction: PostAction;
}

export function SwarmWorkerForm({ plan, busy, onAction }: Props) {
  const t = useT();
  const [workerName, setWorkerName] = useState("");
  const [taskCode, setTaskCode] = useState("");
  const [runtime, setRuntime] = useState<string>("auto");
  const [customRuntime, setCustomRuntime] = useState<string>("");

  const addWorker = () => {
    const name = workerName.trim();
    if (!name) return;
    const chosenRuntime = runtime === "__custom__"
      ? customRuntime.trim() || "auto"
      : runtime;
    setWorkerName("");
    onAction("Add worker", "/api/swarm/add", {
      name,
      planId: plan?.planId,
      taskCode: taskCode || undefined,
      runtime: chosenRuntime,
      spawn: false,
    });
  };

  return (
    <div
      style={{
        display: "flex",
        gap: "0.5rem",
        flexWrap: "wrap",
        alignItems: "center",
        marginBottom: "0.85rem",
      }}
    >
      <Input
        style={{ width: "170px" }}
        placeholder={t("legacy.workerName")}
        value={workerName}
        onChange={(e) => setWorkerName(e.target.value)}
      />
      <WorkerSelectors
        plan={plan}
        values={{ taskCode, runtime, customRuntime }}
        onChange={(key, value) => {
          if (key === "taskCode") setTaskCode(value);
          if (key === "runtime") setRuntime(value);
          if (key === "customRuntime") setCustomRuntime(value);
        }}
      />
      <Button
        size="sm"
        variant="default"
        disabled={busy || !workerName.trim()}
        onClick={addWorker}
      >
        Add Worker & Brief
      </Button>
    </div>
  );
}
