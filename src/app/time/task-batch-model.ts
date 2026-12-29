import type { TaskBatchItem } from "@/hooks/use-time-task-batch";

export function changeTaskSelection(
  selection: ReadonlySet<string>,
  visible: readonly string[],
  id: string,
  anchor?: string,
) {
  const end = visible.indexOf(id);
  const start = anchor ? visible.indexOf(anchor) : -1;
  const next = new Set(visible.filter((item) => selection.has(item)));
  if (end < 0) return next;
  const range = start < 0 ? [id] : visible.slice(Math.min(start, end), Math.max(start, end) + 1);
  for (const item of range) {
    if (selection.has(id)) next.delete(item);
    else next.add(item);
  }
  return next;
}

export function taskBatchItems(
  visible: readonly { id: string; revision: number }[],
  selection: ReadonlySet<string>,
): TaskBatchItem[] {
  return visible
    .filter((task) => selection.has(task.id))
    .map((task) => ({ task_id: task.id, revision: task.revision }));
}
