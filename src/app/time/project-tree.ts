import type { TimeTask, TimeTasksData } from "@/hooks/use-time-tasks";
import type { CatalogItem } from "./catalog-dialog";
import { aliasesByTask, isClosedTask, isOpenTask, sortTaskRows } from "./task-views";

export type Direction = Extract<CatalogItem, { kind: "direction" }>;
export type Branch = { direction: Direction; children: Branch[]; tasks: TimeTask[] };

function directionsByParent(directions: readonly Direction[]) {
  const children = new Map<string | null, Direction[]>();
  for (const direction of directions) {
    if (direction.deletedAt) continue;
    const siblings = children.get(direction.parentId);
    if (siblings) siblings.push(direction);
    else children.set(direction.parentId, [direction]);
  }
  return children;
}

function projectTasks(data: TimeTasksData, showClosed: boolean, projectId?: string) {
  const states = new Map(data.states.map((state) => [state.id, state]));
  const seen = new Set<string>();
  return data.tasks.filter((task) => {
    if (task.archived_at || (projectId !== undefined && task.project_id !== projectId))
      return false;
    const state = states.get(task.state_id);
    if ((!isOpenTask(state) && !(showClosed && isClosedTask(state))) || seen.has(task.id))
      return false;
    seen.add(task.id);
    return true;
  });
}

export function projectCounts(directions: readonly Direction[], data: TimeTasksData) {
  const counts = new Map<string, { directions: number; tasks: number }>();
  const children = directionsByParent(directions);
  function countFor(id: string) {
    const count = counts.get(id) ?? { directions: 0, tasks: 0 };
    counts.set(id, count);
    return count;
  }
  function countBranch(direction: Direction) {
    if (direction.closed) return;
    countFor(direction.projectId).directions++;
    for (const child of children.get(direction.id) ?? []) countBranch(child);
  }

  for (const direction of children.get(null) ?? []) countBranch(direction);
  for (const task of projectTasks(data, false)) countFor(task.project_id ?? "").tasks++;
  return counts;
}

export function projectTree(
  directions: readonly Direction[],
  data: TimeTasksData,
  projectId: string,
  search: string,
  showClosed: boolean,
  noDirectionLabel: string,
) {
  const query = search.trim().toLowerCase();
  const children = directionsByParent(
    directions.filter((direction) => direction.projectId === projectId),
  );
  const aliases = query ? aliasesByTask(data.identifiers) : undefined;
  const assigned = new Map<string | null, TimeTask[]>();
  const closed: Branch[] = [];

  for (const task of projectTasks(data, showClosed, projectId)) {
    const group = assigned.get(task.direction_id);
    if (group) group.push(task);
    else assigned.set(task.direction_id, [task]);
  }
  for (const tasks of assigned.values()) tasks.sort((a, b) => sortTaskRows(a, b, "order"));

  function tasksFor(directionId: string | null, branchMatches: boolean) {
    const tasks = assigned.get(directionId) ?? [];
    if (!query || branchMatches) return tasks;
    return tasks.filter(
      (task) =>
        task.title.toLowerCase().includes(query) ||
        aliases?.get(task.id)?.some(({ identifier }) => identifier.toLowerCase().includes(query)),
    );
  }

  function build(
    direction: Direction,
    parentPath: string,
    parentMatches: boolean,
    parentClosed: boolean,
  ): Branch[] {
    const path = parentPath ? `${parentPath} / ${direction.name}` : direction.name;
    const matches = parentMatches || path.toLowerCase().includes(query);
    const branchClosed = parentClosed || direction.closed;
    const nested = (children.get(direction.id) ?? []).flatMap((child) =>
      build(child, path, matches, branchClosed),
    );
    const tasks = tasksFor(direction.id, matches);
    if (!matches && !nested.length && !tasks.length) return [];
    const branch = { direction, children: nested, tasks };
    if (direction.closed && !parentClosed) {
      closed.push(branch);
      return [];
    }
    return [branch];
  }

  const open = (children.get(null) ?? []).flatMap((direction) =>
    build(direction, "", false, false),
  );
  const unassignedMatches = noDirectionLabel.toLowerCase().includes(query);
  const unassigned = tasksFor(null, unassignedMatches);
  return { open, closed, unassigned, showUnassigned: unassignedMatches || unassigned.length > 0 };
}
