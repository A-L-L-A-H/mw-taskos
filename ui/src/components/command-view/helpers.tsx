import { Badge } from "@moonwitness/ui/components/badge";
import type { ObservatoryTaskRow } from "../../types";

export function statusVariant(status: string) {
  if (status === "done" || status === "skipped") return "success";
  if (status === "in_progress" || status === "working") return "cyan";
  if (status === "blocked") return "destructive";
  return "primary";
}

export function toQuestStatus(done: number, total: number): "completed" | "active" | "locked" {
  if (total > 0 && done >= total) return "completed";
  if (done > 0) return "active";
  return "locked";
}

export function taskRank(task: ObservatoryTaskRow): number {
  if (task.ready) return 0;
  if (task.status === "in_progress") return 1;
  if (task.status === "blocked") return 3;
  if (task.status === "done" || task.status === "skipped") return 4;
  return 2;
}

export function sortTasks(left: ObservatoryTaskRow, right: ObservatoryTaskRow): number {
  return taskRank(left) - taskRank(right)
    || left.planId.localeCompare(right.planId)
    || left.waveId.localeCompare(right.waveId)
    || left.code.localeCompare(right.code);
}

export function matchesQuery(task: ObservatoryTaskRow, needle: string): boolean {
  if (!needle) return true;
  return task.code.toLowerCase().includes(needle)
    || task.title.toLowerCase().includes(needle)
    || task.ownerFiles.some((f) => f.toLowerCase().includes(needle));
}

export function filterTasks(
  tasks: readonly ObservatoryTaskRow[],
  wave: string,
  status: string,
  needle: string,
): ObservatoryTaskRow[] {
  const visible = tasks.filter((task) => {
    if (wave !== "all" && task.waveId !== wave) return false;
    if (status === "ready" && !task.ready) return false;
    if (status !== "all" && status !== "ready" && task.status !== status) return false;
    return matchesQuery(task, needle);
  });
  return [...visible].sort(sortTasks);
}

export function FacetBadges({ task }: { task: ObservatoryTaskRow }) {
  return (
    <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
      <strong className="obs-code-tag">{task.code}</strong>
      <Badge variant="default" size="sm">{task.planId}</Badge>
      <Badge variant={statusVariant(task.status)} size="sm">{task.status}</Badge>
      <Badge variant="magenta" size="sm">{task.tier}</Badge>
      {task.ready && <Badge variant="cyan" size="sm">READY</Badge>}
      {task.attempts > 0 && <Badge variant="warning" size="sm">try:{task.attempts}</Badge>}
    </div>
  );
}
