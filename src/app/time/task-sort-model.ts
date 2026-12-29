import type { TaskBatchAction, TaskBatchItem, TaskOrderScope } from "@/hooks/use-time-task-batch";

type SortRow = TaskOrderScope & { id: string; revision: number; sort_order: number };
export type TaskDropZone = "before" | "after" | "inside" | "move" | "topLevel";

export function sameTaskSortScope(left: TaskOrderScope, right: TaskOrderScope) {
  return (
    left.team_id === right.team_id &&
    left.project_id === right.project_id &&
    left.direction_id === right.direction_id &&
    left.parent_task_id === right.parent_task_id
  );
}

export function taskDropZone(
  y: number,
  top: number,
  height: number,
  canNest: boolean,
): TaskDropZone {
  const fraction = (y - top) / height;
  if (canNest && fraction >= 0.3 && fraction <= 0.7) return "inside";
  return fraction < 0.5 ? "before" : "after";
}

export function orderTaskDrop(
  rows: readonly SortRow[],
  source: SortRow,
  target: SortRow,
  zone: "before" | "after",
): { items: TaskBatchItem[]; action: TaskBatchAction } | undefined {
  const siblings = rows
    .filter((row) => sameTaskSortScope(row, source))
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
  const from = siblings.findIndex((task) => task.id === source.id);
  if (from < 0) return;
  const [moved] = siblings.splice(from, 1);
  const toward = siblings.findIndex((task) => task.id === target.id);
  if (toward < 0) return;
  const destination = toward + (zone === "after" ? 1 : 0);
  if (destination === from) return;

  siblings.splice(destination, 0, moved);
  const changed = siblings.slice(Math.min(from, destination), Math.max(from, destination) + 1);
  const changedSlots = new Set(changed.map((task) => task.sort_order));
  const tied =
    siblings.filter((task) => changedSlots.has(task.sort_order)).length !== changedSlots.size;
  const items = (tied ? siblings : changed).map((task) => ({
    task_id: task.id,
    revision: task.revision,
  }));
  return {
    items,
    action: {
      type: "reorder",
      team_id: source.team_id,
      project_id: source.project_id,
      direction_id: source.direction_id,
      parent_task_id: source.parent_task_id,
    },
  };
}
