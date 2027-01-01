import { describe, expect, it } from "vitest";
import type { CatalogDirection } from "@/hooks/use-time-catalog";
import type {
  TimeTask,
  TimeTaskDetail,
  TimeTaskState,
  TimeTasksData,
} from "@/hooks/use-time-tasks";
import {
  aliasesByTask,
  availableTaskDirections,
  buildTaskSections,
  editedFields,
  editableFields,
  isClosedTask,
  localDay,
  localizedState,
  matchesTaskView,
  sortTaskRows,
  taskByReference,
  taskChildren,
  taskDepth,
  taskDescendants,
  taskDirectionPath,
  taskEstimates,
  taskFieldPatch,
  taskIdentifier,
  type TaskCriteria,
  type TaskView,
} from "./task-views";

const task = (patch: Partial<TimeTask> = {}): TimeTask => ({
  id: "task-a",
  team_id: "team-a",
  number: 1,
  title: "Task A",
  state_id: "todo",
  project_id: "project-a",
  direction_id: "direction-a",
  parent_task_id: null,
  assignee_member_id: null,
  creator_member_id: "member-a",
  delegate_member_id: null,
  priority: 2,
  estimate: null,
  due_date: null,
  revision: 1,
  sort_order: 0,
  archived_at: null,
  completed_at: null,
  canceled_at: null,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
  ...patch,
});

const state = (id: string, type: string, position = 0, name = type): TimeTaskState => ({
  id,
  team_id: "team-a",
  name,
  type,
  color: "slate",
  position,
  is_type_default: true,
});
const direction = (
  id: string,
  parent_id: string | null,
  name: string,
  extra: Partial<CatalogDirection> = {},
): CatalogDirection => ({
  id,
  project_id: "p",
  parent_id,
  name,
  closed_at: null,
  color_index: 0,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
  ...extra,
});

const todo = state("todo", "unstarted", 0, "Todo");
const done = state("done", "completed", 1, "Done");
const canceled = state("canceled", "canceled", 2, "Canceled");
const triage = state("triage", "triage", 3, "Triage");
const states = new Map([todo, done, canceled, triage].map((item) => [item.id, item]));
const identifiers: TimeTasksData["identifiers"] = [
  { task_id: "task-a", identifier: "OLD-4", is_current: false },
  { task_id: "task-a", identifier: "NEW-2", is_current: true },
  { task_id: "task-b", identifier: "NEW-3", is_current: true },
];
const aliases = aliasesByTask(identifiers);
const display = {
  states,
  aliases,
  identifier: (item: TimeTask) =>
    taskIdentifier(
      item,
      "NEW",
      aliases.get(item.id)?.find((alias) => alias.is_current)?.identifier,
    ),
  stateName: (item: TimeTaskState) => item.name,
  projectName: (id: string | null) => id ?? "No project",
  directionName: (id: string | null) => id ?? "No direction",
  assigneeName: (id: string | null) => id ?? "Unassigned",
  unknownState: "Unknown status",
};
const criteria: TaskCriteria = {
  view: "all",
  group: "none",
  sort: "order",
  search: "",
  memberId: "member-a",
  today: "2027-01-15",
  recent: Date.parse("2027-01-08T00:00:00Z"),
  locale: "en",
};

describe("Time task view helpers", () => {
  it("converts instants to the local calendar day and recognizes terminal states", () => {
    expect(localDay(new Date("2027-01-01T01:00:00Z"), "America/Los_Angeles")).toBe("2026-12-31");
    expect(localDay(new Date("2027-01-01T23:00:00Z"), "Pacific/Auckland")).toBe("2027-01-02");
    expect(isClosedTask(done)).toBe(true);
    expect(isClosedTask(canceled)).toBe(true);
    expect(isClosedTask(todo)).toBe(false);
    expect(isClosedTask(undefined)).toBe(false);
  });

  it("matches each lifecycle view and excludes triage from normal task lists", () => {
    const active = task({ due_date: "2027-01-14", priority: 1, delegate_member_id: "agent-a" });
    const closed = task({
      id: "task-closed",
      state_id: "done",
      completed_at: "2027-01-14T00:00:00Z",
    });
    const canceledTask = task({
      id: "task-canceled",
      state_id: "canceled",
      canceled_at: "2027-01-14T00:00:00Z",
    });
    const archived = task({ id: "task-archive", archived_at: "2027-01-14T00:00:00Z" });
    const queued = task({ id: "task-queued", state_id: "triage" });
    const cases: [TimeTask, TimeTaskState | undefined, TaskView, boolean][] = [
      [active, todo, "active", true],
      [active, state("started", "started"), "active", true],
      [active, undefined, "active", false],
      [active, undefined, "done", false],
      [active, undefined, "backlog", false],
      [active, undefined, "canceled", false],
      [active, todo, "mine", false],
      [{ ...active, assignee_member_id: "member-a" }, todo, "mine", true],
      [active, todo, "created", true],
      [active, todo, "overdue", true],
      [active, todo, "urgent", true],
      [active, todo, "withAgents", true],
      [active, todo, "delegated", true],
      [task({ state_id: "backlog" }), state("backlog", "backlog"), "backlog", true],
      [task({ project_id: null }), todo, "noProject", true],
      [closed, done, "recentlyClosed", true],
      [{ ...closed, completed_at: "2027-01-01T00:00:00Z" }, done, "recentlyClosed", false],
      [canceledTask, canceled, "canceled", true],
      [archived, todo, "archive", true],
      [archived, todo, "all", false],
      [queued, triage, "all", false],
    ];
    for (const [item, itemState, view, expected] of cases) {
      expect(
        matchesTaskView(item, itemState, view, "member-a", criteria.today, criteria.recent),
      ).toBe(expected);
    }
  });

  it("groups by project and applies exact filters, including foreign assignees and finished states", () => {
    const own = task({ assignee_member_id: "member-a" });
    const foreign = task({
      id: "task-b",
      title: "Foreign",
      assignee_member_id: "member-b",
      priority: 1,
    });
    const closed = task({ id: "task-c", title: "Closed", state_id: "done", project_id: null });
    const options: TaskCriteria = {
      ...criteria,
      group: "project",
      assigneeId: "member-b",
      priority: "1",
    };
    const sections = buildTaskSections([own, foreign, closed], options, display);
    expect(sections).toEqual([{ id: "project-a", heading: "project-a", tasks: [foreign] }]);
    const all = buildTaskSections(
      [closed, foreign],
      { ...criteria, group: "project", stateId: "done" },
      display,
    );
    expect(all.map(({ id, heading }) => ({ id, heading }))).toEqual([
      { id: "", heading: "No project" },
    ]);
    expect(all[0].tasks).toEqual([closed]);
  });

  it("searches current and retired identifiers without adding exact references to filtered results", () => {
    const first = task();
    const second = task({ id: "task-b", number: 3, title: "Another task" });
    const search = (value: string, referenceId: string | null = null) =>
      buildTaskSections(
        [first, second],
        { ...criteria, view: "all", search: value, referenceId },
        display,
      ).flatMap((section) => section.tasks.map((item) => item.id));
    expect(search("old-4")).toEqual(["task-a"]);
    expect(search("  NEW-1  ")).toEqual(["task-a"]);
    expect(search("new-3")).toEqual(["task-b"]);
    expect(search("not in my view", "task-b")).toEqual(["task-b"]);
    expect(search("", "task-b")).toEqual(["task-a", "task-b"]);
    expect(taskByReference([first, second], "  OLD-4 ", "en", display)).toBe(first);
    expect(taskByReference([first, second], "not in my view", "en", display, second.id)).toBe(
      second,
    );
    expect(taskIdentifier(first, "TEAM")).toBe("TEAM-1");
    expect(taskIdentifier(first)).toBe("task-a");
  });

  it("keeps exact search within a project handoff without changing the main list's project filter", () => {
    const outside = task();
    const wrongTeam = task({ id: "wrong-team", project_id: "project-b", team_id: "team-b" });
    const inScope = task({ id: "in-scope", project_id: "project-b" });
    const tasks = [outside, wrongTeam, inScope];
    const options = { ...criteria, projectId: "project-b", teamId: "team-a" };
    const scoped = { ...criteria, teamId: "team-a", scopeProjectId: "project-b" };
    const visible = (criteria: TaskCriteria) =>
      buildTaskSections(tasks, criteria, display).flatMap(({ tasks }) => tasks);

    expect(visible({ ...options, search: "OLD-4" })).toEqual([]);
    expect(visible({ ...scoped, search: "OLD-4" })).toEqual([]);
    expect(visible({ ...scoped, search: "WRK-7", referenceId: wrongTeam.id })).toEqual([]);
    expect(visible({ ...scoped, search: "WRK-8", referenceId: inScope.id })).toEqual([inScope]);
  });

  it("combines the Done view with project, direction path, and inclusive due date search", () => {
    const first = task({ id: "first", state_id: "done", due_date: "2027-01-03" });
    const second = task({ id: "second", state_id: "done", due_date: "2027-01-05" });
    const tooLate = task({ id: "late", state_id: "done", due_date: "2027-01-06" });
    const open = task({ id: "open", due_date: "2027-01-04" });
    const noDate = task({ id: "undated", state_id: "done", due_date: null });
    const results = (search: string, due: TaskCriteria["due"]) =>
      buildTaskSections(
        [first, second, tooLate, open, noDate],
        { ...criteria, view: "done", search, due },
        {
          ...display,
          projectName: () => "Workshop",
          directionPath: () => "Production / Publishing",
        },
      ).flatMap(({ tasks }) => tasks);
    expect(
      results("  publishing  ", { mode: "range", from: "2027-01-03", to: "2027-01-05" }),
    ).toEqual([first, second]);
    expect(results("workshop", { mode: "none" })).toEqual([noDate]);
  });

  it("keeps due-date presets and one-sided ranges independent of missing dates", () => {
    const yesterday = task({ id: "yesterday", number: 1, due_date: "2027-01-14" });
    const today = task({ id: "today", number: 2, due_date: criteria.today });
    const tomorrow = task({ id: "tomorrow", number: 3, due_date: "2027-01-16" });
    const undated = task({ id: "undated", number: 4 });
    const tasks = [yesterday, today, tomorrow, undated];
    const results = (due: TaskCriteria["due"]) =>
      buildTaskSections(tasks, { ...criteria, due }, display).flatMap(({ tasks }) => tasks);

    expect(results({ mode: "today" })).toEqual([today]);
    expect(results({ mode: "overdue" })).toEqual([yesterday]);
    expect(results({ mode: "range" })).toEqual(tasks);
    expect(results({ mode: "range", from: criteria.today })).toEqual([today, tomorrow]);
    expect(results({ mode: "range", to: criteria.today })).toEqual([yesterday, today]);
  });

  it("groups by full direction paths and adds a project prefix only for a project direction", () => {
    const directions = new Map([
      ["root", direction("root", null, "Production")],
      ["nested", direction("nested", "root", "Publishing")],
      ["legacy", direction("legacy", "unknown", "Old jobs")],
    ]);
    const directionPath = (id: string | null) => taskDirectionPath(id, directions);
    const grouped = buildTaskSections(
      [
        task({ id: "placed", direction_id: "nested" }),
        task({ id: "project-only", direction_id: null }),
        task({ id: "legacy-task", project_id: null, direction_id: "legacy" }),
      ],
      { ...criteria, group: "direction" },
      { ...display, projectName: () => "Workshop", directionPath },
    );

    expect(grouped.map(({ id, heading }) => [id, heading])).toEqual([
      ["legacy", "Old jobs"],
      ["nested", "Workshop / Production / Publishing"],
      ["", "No direction"],
    ]);
    expect(directionPath("missing")).toBe("");
  });

  it("finds a case-insensitive partial current identifier without an alias", () => {
    const found = task({ id: "unaliased", number: 123 });
    const other = task({ id: "other-unaliased", number: 321 });
    const visible = buildTaskSections(
      [found, other],
      { ...criteria, search: "  NeW-12 " },
      display,
    );
    expect(visible.flatMap(({ tasks }) => tasks)).toEqual([found]);
  });

  it("requires open tasks without a project even when an exact reference is found", () => {
    const backlog = state("backlog", "backlog");
    const started = state("started", "started");
    const open = ["backlog", "todo", "started"].map((state_id, index) =>
      task({ id: state_id, state_id, number: index + 1, project_id: null }),
    );
    const ineligible = ["done", "canceled", "triage", "unknown"].map((state_id) =>
      task({ id: state_id, state_id, project_id: null }),
    );
    ineligible.push(task({ id: "archived", project_id: null, archived_at: "2027-01-03" }), task());
    const options: TaskCriteria = { ...criteria, scopeProjectId: null };
    const availableStates = new Map(states).set(backlog.id, backlog).set(started.id, started);
    const visible = (criteria: TaskCriteria) =>
      buildTaskSections([...open, ...ineligible], criteria, {
        ...display,
        states: availableStates,
      }).flatMap(({ tasks }) => tasks);

    expect(visible(options)).toEqual(open);
    for (const reference of ineligible) {
      expect(visible({ ...options, search: "OLD-9", referenceId: reference.id })).toEqual([]);
    }
  });

  it("keeps every current and former identifier with its own task", () => {
    const former = { task_id: "task-a", identifier: "HOME-17", is_current: false };
    const other = { task_id: "task-b", identifier: "HOME-18", is_current: true };
    const later = { task_id: "task-a", identifier: "WORK-7", is_current: false };
    const current = { task_id: "task-a", identifier: "STUDIO-4", is_current: true };

    expect(aliasesByTask([former, other, later, current])).toEqual(
      new Map([
        ["task-a", [former, later, current]],
        ["task-b", [other]],
      ]),
    );
    expect(aliasesByTask([])).toEqual(new Map());
  });

  it("filters the blocked view to open blocked tasks and excludes closed or archived blockers", () => {
    const openBlocked = task({ id: "task-blocked", title: "Open blocker" });
    const closedBlocked = task({
      id: "task-closed-blocked",
      state_id: "done",
      completed_at: "2027-01-14T00:00:00Z",
    });
    const archivedBlocked = task({
      id: "task-archived-blocked",
      archived_at: "2027-01-14T00:00:00Z",
    });
    const blockedDisplay = {
      ...display,
      blocked: new Set([openBlocked.id, closedBlocked.id, archivedBlocked.id]),
    };
    const result = buildTaskSections(
      [closedBlocked, archivedBlocked, openBlocked],
      { ...criteria, view: "blocked", group: "none" },
      blockedDisplay,
    );
    expect(result.flatMap((section) => section.tasks.map((item) => item.id))).toEqual([
      openBlocked.id,
    ]);
    expect(buildTaskSections([openBlocked], { ...criteria, view: "blocked" }, display)).toEqual([]);
  });

  it("keeps visible task families together and sorts parents and siblings by order", () => {
    const parentB = task({ id: "task-10", number: 10, title: "Parent ten", sort_order: 2 });
    const childB = task({
      id: "task-12",
      number: 12,
      title: "Child twelve",
      parent_task_id: parentB.id,
      sort_order: 4,
    });
    const childA = task({
      id: "task-11",
      number: 11,
      title: "Child eleven",
      parent_task_id: parentB.id,
      sort_order: 3,
    });
    const parentA = task({ id: "task-2", number: 2, title: "Parent two", sort_order: 1 });
    const result = buildTaskSections(
      [childB, parentB, childA, parentA],
      { ...criteria, keepFamilies: true, sort: "order" },
      display,
    );
    expect(result.flatMap((section) => section.tasks.map((item) => item.id))).toEqual([
      parentA.id,
      parentB.id,
      childA.id,
      childB.id,
    ]);
    const filteredChild = buildTaskSections(
      [parentB, childA],
      { ...criteria, keepFamilies: true, search: "Child eleven" },
      display,
    );
    expect(filteredChild.flatMap((section) => section.tasks.map((item) => item.id))).toEqual([
      childA.id,
    ]);
  });

  it("groups family tasks by the root task and uses natural identifier order for sort ties", () => {
    const root = task({ id: "task-2", number: 2, title: "Root", sort_order: 1 });
    const child = task({
      id: "task-3",
      number: 3,
      title: "Child",
      parent_task_id: root.id,
      sort_order: 0,
    });
    const second = task({ id: "task-10", number: 10, title: "Second", sort_order: 1 });
    const grandchild = task({
      id: "task-4",
      number: 4,
      title: "Grandchild",
      parent_task_id: child.id,
      sort_order: 2,
    });
    const tasks = [second, root, child, grandchild];
    const tied = buildTaskSections(tasks, { ...criteria, keepFamilies: true }, display);
    expect(tied.map((section) => section.tasks.map((item) => item.id))).toEqual([
      [root.id, child.id, grandchild.id, second.id],
    ]);
    expect(
      buildTaskSections(tasks, criteria, display).map((section) =>
        section.tasks.map(({ id }) => id),
      ),
    ).toEqual([[child.id, root.id, second.id, grandchild.id]]);
  });

  it("walks task trees safely across multiple levels, missing parents, and cycles", () => {
    const root = task({ id: "root", number: 1 });
    const child = task({ id: "child", number: 2, parent_task_id: root.id });
    const grandchild = task({ id: "grandchild", number: 3, parent_task_id: child.id });
    const orphan = task({ id: "orphan", number: 4, parent_task_id: "missing" });
    const cycleA = task({ id: "cycle-a", number: 5, parent_task_id: "cycle-b" });
    const cycleB = task({ id: "cycle-b", number: 6, parent_task_id: "cycle-a" });
    const all = [root, child, grandchild, orphan, cycleA, cycleB];
    const byId = new Map(all.map((item) => [item.id, item]));
    const children = taskChildren(all);

    expect(taskDepth(root, byId)).toBe(0);
    expect(taskDepth(child, byId)).toBe(1);
    expect(taskDepth(grandchild, byId)).toBe(2);
    expect(taskDepth(orphan, byId)).toBe(1);
    expect(taskDepth(cycleA, byId)).toBe(8);
    expect([...children.keys()].sort()).toEqual(
      [root.id, child.id, "missing", cycleA.id, cycleB.id].sort(),
    );
    expect(children.get(root.id)?.map((item) => item.id)).toEqual([child.id]);
    expect(children.get(child.id)?.map((item) => item.id)).toEqual([grandchild.id]);
    expect(children.get("missing")?.map((item) => item.id)).toEqual([orphan.id]);
    expect(taskDescendants(root.id, children).map((item) => item.id)).toEqual([
      child.id,
      grandchild.id,
    ]);
    expect(taskDescendants(cycleA.id, children).map((item) => item.id)).toEqual([cycleB.id]);
  });

  it("orders within groups by each supported sort and keeps state group order", () => {
    const later = task({
      id: "task-b",
      title: "Later",
      sort_order: 2,
      priority: 1,
      due_date: "2027-01-20",
      created_at: "2027-01-02T00:00:00Z",
      updated_at: "2027-01-03T00:00:00Z",
    });
    const earlier = task({
      id: "task-a",
      title: "Earlier",
      sort_order: 1,
      priority: 3,
      due_date: "2027-01-10",
      created_at: "2027-01-03T00:00:00Z",
      updated_at: "2027-01-01T00:00:00Z",
    });
    const sortedIds = (sort: TaskCriteria["sort"]) =>
      [later, earlier].sort((a, b) => sortTaskRows(a, b, sort)).map(({ id }) => id);
    expect(sortedIds("order")).toEqual(["task-a", "task-b"]);
    expect(sortedIds("priority")).toEqual(["task-b", "task-a"]);
    expect(sortedIds("due")).toEqual(["task-a", "task-b"]);
    expect(sortedIds("created")).toEqual(["task-a", "task-b"]);
    expect(sortedIds("updated")).toEqual(["task-b", "task-a"]);
    const sections = buildTaskSections([later, earlier], { ...criteria, group: "state" }, display);
    expect(sections[0]).toMatchObject({ heading: "Todo", tasks: [earlier, later] });
  });

  it("maps only changed fields, clears optional values, and converts numeric inputs", () => {
    const base: TimeTaskDetail = {
      id: "task-a",
      title: "Original",
      description: "Details",
      revision: 4,
      state_id: "todo",
      priority: 2,
      estimate: 5,
      due_date: "2027-02-01",
      assignee_member_id: "member-a",
    };
    const original = editableFields(base);
    expect(editedFields(original, { ...original })).toEqual({});
    expect(
      taskFieldPatch(base, {
        ...original,
        title: "  Renamed  ",
        description: "",
        due_date: "",
        priority: "4",
        estimate: "8",
        assignee_member_id: "member-b",
      }),
    ).toEqual({
      title: "Renamed",
      description: null,
      due_date: null,
      priority: 4,
      estimate: 8,
      assignee_member_id: "member-b",
    });
    expect(taskFieldPatch(base, { ...original, estimate: "", assignee_member_id: "" })).toEqual({
      estimate: null,
      assignee_member_id: null,
    });
    expect(taskFieldPatch(base, { ...original, description: "  Keep indentation" })).toEqual({
      description: "  Keep indentation",
    });
  });

  it("keeps estimate scales and filters out directions with a closed, deleted, or missing ancestor", () => {
    expect(taskEstimates.points_linear.map(([value]) => value)).toEqual([1, 2, 3, 4, 5]);
    expect(taskEstimates.points_fibonacci.map(([value]) => value)).toEqual([1, 2, 3, 5, 8, 13, 21]);
    expect(taskEstimates.points_tshirt.map(([, label]) => label)).toEqual([
      "XS",
      "S",
      "M",
      "L",
      "XL",
      "XXL",
      "XXXL",
    ]);
    const directions = [
      direction("root", null, "Root"),
      direction("child", "root", "Child"),
      direction("closed-child", "closed", "Hidden"),
      direction("orphan", "missing", "Orphan"),
      direction("deleted", null, "Deleted", { deleted_at: "2027-01-01T00:00:00Z" }),
    ];
    const byId = new Map(directions.map((direction) => [direction.id, direction]));
    byId.set("closed", direction("closed", null, "Closed", { closed_at: "2027-01-01T00:00:00Z" }));
    expect(availableTaskDirections(directions, byId).map(({ id }) => id)).toEqual([
      "root",
      "child",
    ]);
  });

  it("localizes seeded workflow labels while preserving custom names", () => {
    expect(localizedState(todo, (key) => `translated:${key}`)).toBe("translated:todo");
    expect(localizedState(state("custom", "started", 2, "Review"), (key) => key)).toBe("Review");
  });

  it("applies each structured filter independently and in combination", () => {
    const assigned = task({
      id: "assigned",
      team_id: "team-a",
      project_id: "project-a",
      direction_id: "direction-a",
      state_id: "todo",
      priority: 2,
      assignee_member_id: "member-a",
    });
    const unassigned = task({
      id: "unassigned",
      team_id: "team-b",
      project_id: "project-b",
      direction_id: "direction-b",
      state_id: "done",
      priority: 0,
      assignee_member_id: null,
    });
    const tasks = [assigned, unassigned];
    const selected = (patch: Partial<TaskCriteria>) =>
      buildTaskSections(tasks, { ...criteria, ...patch }, display).flatMap((section) =>
        section.tasks.map((item) => item.id),
      );

    expect(selected({ teamId: "team-a" })).toEqual(["assigned"]);
    expect(selected({ projectId: "project-b" })).toEqual(["unassigned"]);
    expect(selected({ directionId: "direction-a" })).toEqual(["assigned"]);
    expect(selected({ stateId: "done" })).toEqual(["unassigned"]);
    expect(selected({ priority: "0" })).toEqual(["unassigned"]);
    expect(selected({ assigneeId: "member-a" })).toEqual(["assigned"]);
    expect(selected({ assigneeId: "none" })).toEqual(["unassigned"]);
    expect(
      selected({
        teamId: "team-b",
        projectId: "project-b",
        stateId: "done",
        priority: "0",
        assigneeId: "none",
      }),
    ).toEqual(["unassigned"]);
    expect(selected({ teamId: "team-a", projectId: "project-b" })).toEqual([]);
  });

  it("filters by labels and excludes tasks without label data", () => {
    const labeled = task({ id: "labeled" });
    const differentLabel = task({ id: "different-label" });
    const unlabeled = task({ id: "unlabeled" });
    const labelCriteria = { ...criteria, labelId: "chosen-label" };
    const tasks = [labeled, differentLabel, unlabeled];

    expect(buildTaskSections(tasks, labelCriteria, display)).toEqual([]);
    const labelsByTask = new Map([
      [labeled.id, new Set(["chosen-label"])],
      [differentLabel.id, new Set(["another-label"])],
    ]);
    expect(buildTaskSections(tasks, labelCriteria, { ...display, labelsByTask })).toEqual([
      { id: "", heading: "", tasks: [labeled] },
    ]);
  });

  it("forms every grouping with null and unknown labels and keeps state position order", () => {
    const second = task({
      id: "second",
      number: 2,
      project_id: null,
      direction_id: null,
      assignee_member_id: null,
      state_id: "missing",
    });
    const first = task({
      id: "first",
      number: 1,
      project_id: "project-a",
      direction_id: "direction-a",
      assignee_member_id: "member-a",
      state_id: "done",
    });
    const grouped = (group: TaskCriteria["group"]) =>
      buildTaskSections(
        [second, first],
        { ...criteria, group },
        { ...display, unknownState: "Unknown status" },
      );

    expect(grouped("none")).toEqual([{ id: "", heading: "", tasks: [first, second] }]);
    expect(grouped("project").map(({ id, heading }) => [id, heading])).toEqual([
      ["project-a", "project-a"],
      ["", "No project"],
    ]);
    expect(grouped("direction").map(({ id, heading }) => [id, heading])).toEqual([
      ["direction-a", "direction-a"],
      ["", "No direction"],
    ]);
    expect(grouped("assignee").map(({ id, heading }) => [id, heading])).toEqual([
      ["member-a", "member-a"],
      ["", "Unassigned"],
    ]);
    expect(grouped("state").map(({ id, heading }) => [id, heading])).toEqual([
      ["done", "Done"],
      ["missing", "Unknown status"],
    ]);
  });

  it("breaks sort ties with natural identifiers and puts missing priority and dates last", () => {
    const numbered = [
      task({ id: "ten", number: 10, sort_order: 0, priority: 0, due_date: null }),
      task({ id: "two", number: 2, sort_order: 0, priority: 0, due_date: null }),
      task({ id: "urgent", number: 20, sort_order: 0, priority: 1, due_date: "2027-01-20" }),
    ];
    const ids = (sort: TaskCriteria["sort"]) =>
      buildTaskSections(numbered, { ...criteria, sort }, display).flatMap((section) =>
        section.tasks.map(({ id }) => id),
      );
    expect(ids("order")).toEqual(["two", "ten", "urgent"]);
    expect(ids("priority")).toEqual(["urgent", "two", "ten"]);
    expect(ids("due")).toEqual(["urgent", "two", "ten"]);
    expect(sortTaskRows(task({ priority: 0 }), task({ priority: 4 }), "priority")).toBeGreaterThan(
      0,
    );
    expect(
      sortTaskRows(task({ due_date: null }), task({ due_date: "2027-01-20" }), "due"),
    ).toBeGreaterThan(0);
  });

  it("orders state groups by position before alphabetizing their headings", () => {
    const first = task({ id: "first", state_id: todo.id, sort_order: 2 });
    const second = task({ id: "second", state_id: done.id, sort_order: 1 });
    const third = task({ id: "third", state_id: "missing", sort_order: 0 });
    const sections = buildTaskSections(
      [third, second, first],
      { ...criteria, group: "state" },
      { ...display, unknownState: "A missing state" },
    );

    expect(sections.map(({ heading }) => heading)).toEqual(["Todo", "Done", "A missing state"]);
  });

  it("handles due dates, recent-close cutoff, and final-state negatives at boundaries", () => {
    const dueToday = task({ due_date: criteria.today });
    const pastDue = task({ due_date: "2027-01-14" });
    const closedPastDue = task({
      due_date: "2027-01-01",
      state_id: "done",
      completed_at: "2027-01-14T00:00:00Z",
    });
    const atCutoff = task({
      state_id: "done",
      completed_at: new Date(criteria.recent).toISOString(),
    });
    const missingClose = task({ id: "missing-close", state_id: "done" });
    const check = (item: TimeTask, itemState: TimeTaskState | undefined, view: TaskView) =>
      matchesTaskView(item, itemState, view, "member-a", criteria.today, criteria.recent);
    expect(check(dueToday, todo, "overdue")).toBe(false);
    expect(check(pastDue, todo, "overdue")).toBe(true);
    expect(check(closedPastDue, done, "overdue")).toBe(false);
    expect(check(task(), todo, "overdue")).toBe(false);
    expect(check(atCutoff, done, "recentlyClosed")).toBe(true);
    expect(check(missingClose, done, "recentlyClosed")).toBe(false);
    expect(
      check(task({ delegate_member_id: "agent-a", state_id: "done" }), done, "withAgents"),
    ).toBe(false);
    expect(check(task(), todo, "withAgents")).toBe(false);
    expect(
      check(
        task({ delegate_member_id: "agent-a", creator_member_id: "member-b" }),
        todo,
        "withAgents",
      ),
    ).toBe(true);
    expect(check(task(), todo, "delegated")).toBe(false);
    expect(
      check(task({ delegate_member_id: "agent-a", state_id: "done" }), done, "delegated"),
    ).toBe(false);
    expect(
      check(
        task({ delegate_member_id: "agent-a", creator_member_id: "member-b" }),
        todo,
        "delegated",
      ),
    ).toBe(false);
    expect(check(task({ creator_member_id: "member-b" }), todo, "created")).toBe(false);
    expect(check(task({ assignee_member_id: "member-b" }), todo, "mine")).toBe(false);
    expect(check(task({ state_id: "todo" }), todo, "backlog")).toBe(false);
    expect(check(task({ priority: 2 }), todo, "urgent")).toBe(false);
    expect(check(task({ project_id: "project-a" }), todo, "noProject")).toBe(false);
    expect(check(task({ state_id: "done" }), done, "canceled")).toBe(false);
    expect(check(task({ state_id: "done" }), done, "active")).toBe(false);
    expect(check(task({ state_id: "canceled" }), canceled, "active")).toBe(false);
  });

  it("matches partial titles, partial aliases, and UUID references and defaults nullable fields", () => {
    const uuid = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
    const item = task({ id: uuid, title: "Prepare the greenhouse" });
    const find = (search: string, referenceId: string | null = null) =>
      buildTaskSections([item], { ...criteria, search, referenceId }, display).flatMap((section) =>
        section.tasks.map(({ id }) => id),
      );
    const uuidItem = task({ id: uuid, title: "UUID task" });
    const byUuid = buildTaskSections([uuidItem], { ...criteria, search: uuid }, display).flatMap(
      (section) => section.tasks.map(({ id }) => id),
    );
    expect(find("greenhouse")).toEqual([uuid]);
    const retiredAlias = buildTaskSections(
      [task()],
      { ...criteria, search: "old-" },
      display,
    ).flatMap((section) => section.tasks.map(({ id }) => id));
    expect(retiredAlias).toEqual(["task-a"]);
    expect(byUuid).toEqual([uuid]);
    expect(find("different text", uuid)).toEqual([uuid]);
    expect(find("absent text")).toEqual([]);

    const nullable: TimeTaskDetail = {
      id: "task-null",
      title: "Nullable",
      description: null,
      revision: 1,
      state_id: "todo",
      priority: 0,
      estimate: null,
      due_date: null,
      assignee_member_id: null,
    };
    expect(editableFields(nullable)).toEqual({
      title: "Nullable",
      description: "",
      due_date: "",
      assignee_member_id: "",
      priority: "0",
      estimate: "",
    });
  });
});
