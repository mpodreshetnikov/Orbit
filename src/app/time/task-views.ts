import type { CatalogDirection } from "@/hooks/use-time-catalog";
import type {
  TimeTask,
  TimeTaskDetail,
  TimeTaskState,
  TimeTasksData,
} from "@/hooks/use-time-tasks";

export const taskViews = [
  "active",
  "done",
  "mine",
  "created",
  "all",
  "backlog",
  "overdue",
  "urgent",
  "noProject",
  "blocked",
  "canceled",
  "withAgents",
  "delegated",
  "recentlyClosed",
  "archive",
] as const;
export const taskGroups = ["state", "project", "direction", "assignee", "none"] as const;
export const taskSorts = ["order", "priority", "due", "created", "updated"] as const;
export type TaskView = (typeof taskViews)[number];
export type TaskGroup = (typeof taskGroups)[number];
export type TaskSort = (typeof taskSorts)[number];

export function localDay(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [year, month, day].join("-");
}

export function isClosedTask(task: TimeTaskState | undefined) {
  return task?.type === "completed" || task?.type === "canceled";
}

export function isOpenTask(state: TimeTaskState | undefined) {
  return state?.type === "backlog" || state?.type === "unstarted" || state?.type === "started";
}

export function taskIdentifier(task: TimeTask, teamKey?: string, current?: string) {
  return teamKey ? `${teamKey}-${task.number}` : (current ?? task.id);
}

export function aliasesByTask(identifiers: TimeTasksData["identifiers"]) {
  const aliases = new Map<string, TimeTasksData["identifiers"]>();
  for (const identifier of identifiers) {
    const group = aliases.get(identifier.task_id);
    if (group) group.push(identifier);
    else aliases.set(identifier.task_id, [identifier]);
  }
  return aliases;
}

export function matchesTaskView(
  task: TimeTask,
  state: TimeTaskState | undefined,
  view: TaskView,
  memberId: string,
  today: string,
  recent: number,
  blocked = false,
) {
  if (view === "archive") return Boolean(task.archived_at);
  if (task.archived_at || state?.type === "triage") return false;
  const open = !isClosedTask(state);
  switch (view) {
    case "mine":
      return task.assignee_member_id === memberId;
    case "created":
      return task.creator_member_id === memberId;
    case "all":
      return true;
    case "active":
      return state?.type === "unstarted" || state?.type === "started";
    case "done":
      return state?.type === "completed";
    case "backlog":
      return state?.type === "backlog";
    case "overdue":
      return open && (task.due_date ?? today) < today;
    case "urgent":
      return open && task.priority === 1;
    case "noProject":
      return task.project_id === null;
    case "blocked":
      return open && blocked;
    case "canceled":
      return state?.type === "canceled";
    case "withAgents":
      return open && task.delegate_member_id !== null;
    case "delegated":
      return open && task.delegate_member_id !== null && task.creator_member_id === memberId;
    case "recentlyClosed":
      return !open && Date.parse(task.completed_at ?? task.canceled_at ?? "") >= recent;
  }
}

export function sortTaskRows(a: TimeTask, b: TimeTask, sort: TaskSort) {
  switch (sort) {
    case "priority":
      return (a.priority || 5) - (b.priority || 5);
    case "due":
      return (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31");
    case "created":
      return b.created_at.localeCompare(a.created_at);
    case "updated":
      return b.updated_at.localeCompare(a.updated_at);
    case "order":
      return a.sort_order - b.sort_order;
  }
}

const seedNames = {
  Backlog: "backlog",
  Todo: "todo",
  "In Progress": "inProgress",
  Done: "done",
  Canceled: "canceled",
  Duplicate: "duplicate",
  Triage: "triage",
} as const;
export type TaskStateName = (typeof seedNames)[keyof typeof seedNames];

export function localizedState(state: TimeTaskState, translate: (key: TaskStateName) => string) {
  return Object.hasOwn(seedNames, state.name)
    ? translate(seedNames[state.name as keyof typeof seedNames])
    : state.name;
}

export type TaskCriteria = {
  view: TaskView;
  group: TaskGroup;
  sort: TaskSort;
  search: string;
  teamId?: string;
  projectId?: string;
  scopeProjectId?: string | null;
  directionId?: string;
  stateId?: string;
  assigneeId?: string;
  priority?: string;
  labelId?: string;
  due?: TaskDueFilter;
  keepFamilies?: boolean;
  referenceId?: string | null;
  memberId: string;
  today: string;
  recent: number;
  locale: string;
};

type TaskDisplay = {
  states: ReadonlyMap<string, TimeTaskState>;
  aliases: ReturnType<typeof aliasesByTask>;
  identifier: (task: TimeTask) => string;
  stateName: (state: TimeTaskState) => string;
  projectName: (id: string | null) => string;
  directionName: (id: string | null) => string;
  directionPath?: (id: string | null) => string;
  assigneeName: (id: string | null) => string;
  unknownState: string;
  labelsByTask?: ReadonlyMap<string, ReadonlySet<string>>;
  blocked?: ReadonlySet<string>;
};

export type TaskDueFilter = {
  mode: "none" | "overdue" | "today" | "range";
  from?: string;
  to?: string;
};

function matchesDueDate(date: string | null, today: string, filter?: TaskDueFilter) {
  if (!filter) return true;
  if (filter.mode === "none") return date === null;
  if (filter.mode === "range" && !filter.from && !filter.to) return true;
  if (!date) return false;
  if (filter.mode === "today") return date === today;
  if (filter.mode === "overdue") return date < today;
  return (!filter.from || date >= filter.from) && (!filter.to || date <= filter.to);
}

export function taskDirectionPath(
  id: string | null,
  directions: ReadonlyMap<string, CatalogDirection>,
) {
  const path: string[] = [];
  let direction = id ? directions.get(id) : undefined;
  while (direction) {
    path.unshift(direction.name);
    direction = direction.parent_id ? directions.get(direction.parent_id) : undefined;
  }
  return path.join(" / ");
}

function matchesReference(
  task: TimeTask,
  needle: string,
  locale: string,
  display: Pick<TaskDisplay, "identifier" | "aliases">,
  referenceId?: string | null,
) {
  return (
    Boolean(needle) &&
    (referenceId === task.id ||
      task.id === needle ||
      display.identifier(task).toLocaleLowerCase(locale) === needle ||
      Boolean(
        display.aliases
          .get(task.id)
          ?.some((alias) => alias.identifier.toLocaleLowerCase(locale) === needle),
      ))
  );
}

export function taskByReference(
  tasks: readonly TimeTask[],
  search: string,
  locale: string,
  display: Pick<TaskDisplay, "identifier" | "aliases">,
  referenceId?: string | null,
) {
  const needle = search.trim().toLocaleLowerCase(locale);
  return needle
    ? tasks.find((task) => matchesReference(task, needle, locale, display, referenceId))
    : undefined;
}

export function buildTaskSections(
  tasks: readonly TimeTask[],
  criteria: TaskCriteria,
  display: TaskDisplay,
) {
  const { locale, view, group, sort } = criteria;
  const needle = criteria.search.trim().toLocaleLowerCase(locale);
  const filtered = tasks
    .filter((task) => {
      const state = display.states.get(task.state_id);
      if (criteria.scopeProjectId !== undefined && task.project_id !== criteria.scopeProjectId)
        return false;
      if (criteria.scopeProjectId === null && !isOpenTask(state)) return false;
      const identifier = display.identifier(task).toLocaleLowerCase(locale);
      const aliases = display.aliases.get(task.id);
      if (
        !matchesTaskView(
          task,
          state,
          view,
          criteria.memberId,
          criteria.today,
          criteria.recent,
          display.blocked?.has(task.id),
        )
      )
        return false;
      if (
        (criteria.teamId && task.team_id !== criteria.teamId) ||
        (criteria.projectId && task.project_id !== criteria.projectId) ||
        (criteria.directionId && task.direction_id !== criteria.directionId) ||
        (criteria.stateId && task.state_id !== criteria.stateId) ||
        (criteria.assigneeId && (task.assignee_member_id ?? "none") !== criteria.assigneeId) ||
        (criteria.priority && String(task.priority) !== criteria.priority) ||
        (criteria.labelId && !display.labelsByTask?.get(task.id)?.has(criteria.labelId)) ||
        !matchesDueDate(task.due_date, criteria.today, criteria.due)
      )
        return false;
      return (
        !needle ||
        matchesReference(task, needle, locale, display, criteria.referenceId) ||
        task.title.toLocaleLowerCase(locale).includes(needle) ||
        identifier.includes(needle) ||
        display.projectName(task.project_id).toLocaleLowerCase(locale).includes(needle) ||
        (display.directionPath?.(task.direction_id) ?? display.directionName(task.direction_id))
          .toLocaleLowerCase(locale)
          .includes(needle) ||
        aliases?.some((alias) => alias.identifier.toLocaleLowerCase(locale).includes(needle))
      );
    })
    .sort(
      (a, b) =>
        sortTaskRows(a, b, sort) ||
        display.identifier(a).localeCompare(display.identifier(b), locale, { numeric: true }),
    );

  const groups = new Map<
    string,
    { id: string; heading: string; tasks: TimeTask[]; position: number }
  >();
  const families = criteria.keepFamilies
    ? visibleTaskFamilies(filtered)
    : filtered.map((task) => [task]);
  for (const family of families) {
    const task = family[0];
    let id = "";
    let heading = "";
    let position = 0;
    switch (group) {
      case "state": {
        const state = display.states.get(task.state_id);
        heading = state ? display.stateName(state) : display.unknownState;
        id = task.state_id;
        position = state?.position ?? Infinity;
        break;
      }
      case "project":
        id = task.project_id ?? "";
        heading = display.projectName(task.project_id);
        position = task.project_id ? 0 : 1;
        break;
      case "direction":
        id = task.direction_id ?? "";
        heading =
          display.directionPath?.(task.direction_id) || display.directionName(task.direction_id);
        if (task.direction_id && task.project_id && display.directionPath) {
          heading = `${display.projectName(task.project_id)} / ${heading}`;
        }
        position = task.direction_id ? 0 : 1;
        break;
      case "assignee":
        id = task.assignee_member_id ?? "";
        heading = display.assigneeName(task.assignee_member_id);
        break;
    }
    const current = groups.get(id);
    if (current) current.tasks.push(...family);
    else groups.set(id, { id, heading, tasks: family, position });
  }
  return [...groups.values()]
    .sort((a, b) => a.position - b.position || a.heading.localeCompare(b.heading, locale))
    .map(({ id, heading, tasks }) => ({ id, heading, tasks }));
}

export function taskChildren(tasks: readonly TimeTask[]) {
  const children = new Map<string, TimeTask[]>();
  for (const task of tasks) {
    if (!task.parent_task_id) continue;
    const siblings = children.get(task.parent_task_id);
    if (siblings) siblings.push(task);
    else children.set(task.parent_task_id, [task]);
  }
  return children;
}

function visibleTaskFamilies(tasks: TimeTask[]) {
  const visible = new Set(tasks.map((task) => task.id));
  const children = taskChildren(tasks);
  const collect = (task: TimeTask): TimeTask[] => [
    task,
    ...(children.get(task.id) ?? []).flatMap(collect),
  ];
  return tasks
    .filter((task) => !task.parent_task_id || !visible.has(task.parent_task_id))
    .map(collect);
}

export function taskDepth(task: TimeTask, tasks: ReadonlyMap<string, TimeTask>) {
  let depth = 0;
  let parent = task.parent_task_id;
  // The tree is checked in SQL. The maximum team setting is eight levels.
  while (parent && depth < 8) {
    depth++;
    parent = tasks.get(parent)?.parent_task_id ?? null;
  }
  return depth;
}

export function taskDescendants(taskId: string, children: ReadonlyMap<string, TimeTask[]>) {
  const found: TimeTask[] = [];
  const ids = new Set<string>([taskId]);
  for (const id of ids) {
    for (const child of children.get(id) ?? []) {
      if (ids.has(child.id)) continue;
      ids.add(child.id);
      found.push(child);
    }
  }
  return found;
}

export function editableFields(task: TimeTaskDetail) {
  return {
    title: task.title,
    description: task.description ?? "",
    due_date: task.due_date ?? "",
    assignee_member_id: task.assignee_member_id ?? "",
    priority: String(task.priority),
    estimate: String(task.estimate ?? ""),
  };
}

export type EditableFields = ReturnType<typeof editableFields>;

export function editedFields(base: EditableFields, draft: EditableFields) {
  return Object.fromEntries(
    Object.entries(draft).filter(([key, value]) => base[key as keyof EditableFields] !== value),
  );
}

export const taskEstimates = {
  points_linear: [
    [1, "1"],
    [2, "2"],
    [3, "3"],
    [4, "4"],
    [5, "5"],
  ],
  points_fibonacci: [
    [1, "1"],
    [2, "2"],
    [3, "3"],
    [5, "5"],
    [8, "8"],
    [13, "13"],
    [21, "21"],
  ],
  points_tshirt: [
    [1, "XS"],
    [2, "S"],
    [3, "M"],
    [5, "L"],
    [8, "XL"],
    [13, "XXL"],
    [21, "XXXL"],
  ],
} as const;

export function taskFieldPatch(base: TimeTaskDetail, draft: EditableFields) {
  const changes = editedFields(editableFields(base), draft);
  return Object.fromEntries(
    Object.entries(changes).map(([field, value]) => [
      field,
      !value
        ? null
        : field === "priority" || field === "estimate"
          ? Number(value)
          : field === "title"
            ? value.trim()
            : value,
    ]),
  );
}

export function availableTaskDirections(
  directions: readonly CatalogDirection[],
  byId: ReadonlyMap<string, CatalogDirection>,
) {
  return directions
    .filter((direction) => {
      let candidate = direction;
      while (true) {
        if (candidate.closed_at || candidate.deleted_at) return false;
        if (candidate.parent_id === null) return true;
        const parent = byId.get(candidate.parent_id);
        if (!parent) return false;
        candidate = parent;
      }
    })
    .map((direction) => ({
      id: direction.id,
      name: direction.name,
      projectId: direction.project_id,
    }));
}
