import { describe, expect, it } from "vitest";
import type { TimeTask, TimeTasksData } from "@/hooks/use-time-tasks";
import { projectCounts, projectTree, type Direction } from "./project-tree";

const direction = (id: string, name: string, patch: Partial<Direction> = {}): Direction => ({
  id,
  name,
  kind: "direction",
  revision: 1,
  deletedAt: null,
  projectId: "studio",
  parentId: null,
  closed: false,
  color: 0,
  ...patch,
});
const task = (id: string, patch: Partial<TimeTask> = {}): TimeTask => ({
  id,
  team_id: "team",
  number: 1,
  title: id,
  state_id: "unstarted",
  project_id: "studio",
  direction_id: null,
  parent_task_id: null,
  assignee_member_id: null,
  creator_member_id: "creator",
  delegate_member_id: null,
  priority: 2,
  estimate: null,
  due_date: null,
  revision: 1,
  sort_order: 0,
  archived_at: null,
  completed_at: null,
  canceled_at: null,
  created_at: "2027-01-01",
  updated_at: "2027-01-01",
  ...patch,
});
const directions = [
  direction("prep", "Preparation"),
  direction("props", "Props", { parentId: "prep" }),
  direction("empty", "Exhibition"),
  direction("press", "Press", { parentId: "prep", closed: true }),
  direction("photos", "Photography", { parentId: "press" }),
  direction("release", "Release", { parentId: "photos", closed: true }),
  direction("trash", "Discarded", { deletedAt: "2027-01-01" }),
  direction("elsewhere", "Elsewhere", { projectId: "other" }),
];
const getProps = task("Gather props", {
  direction_id: "props",
  state_id: "started",
  sort_order: 2,
});
const getTape = task("Buy tape", {
  direction_id: "props",
  parent_task_id: getProps.id,
  sort_order: 1,
});
const data: TimeTasksData = {
  tasks: [
    getProps,
    getTape,
    getProps,
    task("Sketch", { direction_id: "prep", state_id: "completed" }),
    task("Contact gallery", { direction_id: "prep", state_id: "canceled" }),
    task("Archive file", { direction_id: "prep", archived_at: "2027-01-01" }),
    task("Triage request", { direction_id: "prep", state_id: "triage" }),
    task("Publish", { direction_id: "release" }),
    task("Prepare estimate", { state_id: "backlog" }),
    task("Plan", { project_id: null, state_id: "backlog" }),
    task("Private photos", { project_id: "other", direction_id: "elsewhere" }),
  ],
  identifiers: [
    { task_id: getProps.id, identifier: "STUDIO-10", is_current: true },
    { task_id: getProps.id, identifier: "OLD-42", is_current: false },
    { task_id: "Private photos", identifier: "OLD-43", is_current: false },
  ],
  states: ["backlog", "unstarted", "started", "completed", "canceled", "triage"].map(
    (type, position) => ({
      id: type,
      name: type,
      type,
      team_id: "team",
      color: "slate",
      position,
      is_type_default: true,
      is_duplicate_state: false,
    }),
  ),
  teams: [],
};
const tree = (search = "", showClosed = false) =>
  projectTree(directions, data, "studio", search, showClosed, "No direction");

describe("Projects catalog counts", () => {
  it("counts unique open tasks across all placements and directions outside closed branches", () => {
    expect(projectCounts(directions, data)).toEqual(
      new Map([
        ["studio", { directions: 3, tasks: 4 }],
        ["other", { directions: 1, tasks: 1 }],
        ["", { directions: 0, tasks: 1 }],
      ]),
    );
  });
});

describe("Project directions", () => {
  it("keeps empty branches, manual task order, and closed descendants in one section", () => {
    const { open, closed, unassigned, showUnassigned } = tree();
    expect(open.map(({ direction }) => direction.id)).toEqual(["prep", "empty"]);
    expect(open[0].tasks).toEqual([]);
    expect(open[0].children.map(({ direction, tasks }) => [direction.id, tasks])).toEqual([
      ["props", [getTape, getProps]],
    ]);
    expect(closed.map(({ direction }) => direction.id)).toEqual(["press"]);
    expect(closed[0].children[0].children[0].tasks.map(({ id }) => id)).toEqual(["Publish"]);
    expect(unassigned.map(({ id }) => id)).toEqual(["Prepare estimate"]);
    expect(showUnassigned).toBe(true);
  });

  it("matches complete direction paths and adds completed and canceled tasks when requested", () => {
    expect(tree("  PREPARATION / PROPS  ").open[0].children[0].tasks).toEqual([getTape, getProps]);
    expect(tree("preparation").open[0].tasks).toEqual([]);
    expect(tree("preparation", true).open[0].tasks.map(({ id }) => id)).toEqual([
      "Sketch",
      "Contact gallery",
    ]);
    const closedSearch = tree("preparation / press / photography");
    expect(closedSearch.open).toEqual([]);
    expect(closedSearch.closed[0].children[0].children[0].tasks.map(({ id }) => id)).toEqual([
      "Publish",
    ]);
  });

  it.each(["Gather props", "  StUdIo-10 ", " OLD-42 "])(
    "keeps only the matched task and its direction path for %s",
    (search) => {
      const { open, closed, unassigned, showUnassigned } = tree(search);
      expect(open).toEqual([
        {
          direction: directions[0],
          tasks: [],
          children: [{ direction: directions[1], tasks: [getProps], children: [] }],
        },
      ]);
      expect(closed).toEqual([]);
      expect(unassigned).toEqual([]);
      expect(showUnassigned).toBe(false);
    },
  );

  it("keeps the query within the project", () => {
    expect(tree("OLD-43", true)).toEqual({
      open: [],
      closed: [],
      unassigned: [],
      showUnassigned: false,
    });
  });

  it.each(["no direction", "estimate"])("shows unassigned tasks matching %s", (query) => {
    const { unassigned, showUnassigned } = tree(query);
    expect(unassigned.map(({ id }) => id)).toEqual(["Prepare estimate"]);
    expect(showUnassigned).toBe(true);
  });

  it("shows an empty group when the No direction label matches", () => {
    expect(
      projectTree([], { ...data, tasks: [] }, "studio", "no direction", false, "No direction"),
    ).toMatchObject({ unassigned: [], showUnassigned: true });
  });
});
