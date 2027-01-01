import postcss from "postcss";
import tailwindcss from "tailwindcss";
import React from "react";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import {
  TimeCatalogError,
  type CatalogDirection,
  type CatalogGoal,
  type CatalogProject,
} from "@/hooks/use-time-catalog";
import type { TimeTask, TimeTasksData } from "@/hooks/use-time-tasks";
import { mondayFor } from "./catalog-dialog";
import { TimeCatalog } from "./catalog";

const hooks = vi.hoisted(() => ({
  useTimeCatalog: vi.fn(),
  useTimeTasks: vi.fn(),
  useTimeCatalogMutation: vi.fn(),
  useCatalogTrashPreview: vi.fn(),
}));
vi.mock("@/hooks/use-time-trash", () => ({
  useCatalogTrashPreview: hooks.useCatalogTrashPreview,
}));
vi.mock("@/hooks/use-time-catalog", async (load) => {
  const actual = await load<typeof import("@/hooks/use-time-catalog")>();
  return {
    ...actual,
    useTimeCatalog: hooks.useTimeCatalog,
    useTimeCatalogMutation: hooks.useTimeCatalogMutation,
  };
});

vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: hooks.useTimeTasks }));
vi.mock("./project-task-row", () => ({
  ProjectTaskRowsProvider: ({ children }: { children: React.ReactNode }) => children,
  ProjectTaskRow: ({
    task,
    onOpen,
  }: React.ComponentProps<typeof import("./project-task-row").ProjectTaskRow>) => (
    <button data-project-task-title={task.id} onClick={onOpen}>
      {task.title}
    </button>
  ),
}));
vi.mock("./project-task-dialog", () => ({
  ProjectTaskDialog: ({
    projectId,
    directionId,
    taskId,
    onClose,
    onCreated,
  }: React.ComponentProps<typeof import("./project-task-dialog").ProjectTaskDialog>) => (
    <div role="dialog" aria-label={taskId ? "Task details" : "Create task"}>
      <p>
        {projectId} / {directionId ?? "None"}
      </p>
      {taskId && <p>{taskId}</p>}
      <button onClick={onClose}>Cancel</button>
      {onCreated && !taskId && (
        <button
          onClick={() => {
            onCreated(taskFixture.id, child.id);
            onClose();
          }}
        >
          Create in Repairs
        </button>
      )}
    </div>
  ),
}));

const today = new Date().toISOString().slice(0, 10);
const weekStart = mondayFor(today);
const project: CatalogProject = {
  id: "p1",
  name: "Atlas",
  number: 1,
  status: "started",
  color_index: 0,
  icon: null,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const root: CatalogDirection = {
  id: "d1",
  project_id: "p1",
  parent_id: null,
  name: "Home",
  closed_at: null,
  color_index: 1,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const child = {
  id: "d2",
  project_id: "p1",
  parent_id: "d1",
  name: "Repairs",
  closed_at: null,
  color_index: 2,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const goal: CatalogGoal = {
  id: "g1",
  project_id: "p1",
  title: "Finish list",
  week_start: weekStart,
  completed_at: null,
  period_closed_at: null,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const taskFixture: TimeTask = {
  id: "task-1",
  team_id: "t1",
  number: 1,
  title: "Gather props",
  state_id: "backlog",
  project_id: "p1",
  direction_id: "d2",
  parent_task_id: null,
  assignee_member_id: null,
  creator_member_id: "m1",
  delegate_member_id: null,
  priority: 2,
  estimate: null,
  due_date: null,
  revision: 1,
  sort_order: 0,
  archived_at: null,
  completed_at: null,
  canceled_at: null,
  created_at: weekStart,
  updated_at: weekStart,
};
const taskData: TimeTasksData = {
  tasks: [
    taskFixture,
    { ...taskFixture, id: "task-2", title: "Send sketch", state_id: "completed" },
    {
      ...taskFixture,
      id: "task-3",
      title: "Prepare estimate",
      project_id: null,
      direction_id: null,
    },
  ],
  identifiers: [{ task_id: taskFixture.id, identifier: "OLD-42", is_current: false }],
  states: ["backlog", "completed"].map((type, position) => ({
    id: type,
    name: type,
    type,
    team_id: "t1",
    color: "slate",
    position,
    is_type_default: true,
    is_duplicate_state: false,
  })),
  teams: [],
};
const member = {
  id: "m1",
  kind: "human",
  role: "owner",
  status: "active",
  display_name: "Ana",
  handle: "ana",
};
const defaultData = {
  workspace: { id: "w1", name: "Family", time_zone: "UTC", mode: "family" },
  me: member,
  teams: [
    { id: "t1", key: "HOME", name: "Home", color_index: 0, archived_at: null as string | null },
  ],
  links: [{ member_id: "m1", team_id: "t1", team_role: "team_admin" }],
  settings: {
    time_zone: null,
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: "t1",
  },
};

function show(
  options: {
    data?: Partial<typeof defaultData>;
    initialWeek?: string;
    projectPath?: React.ComponentProps<typeof TimeCatalog>["projectPath"];
    inlineTaskGuard?: React.ComponentProps<typeof TimeCatalog>["inlineTaskGuard"];
    onOpenGoal?: React.ComponentProps<typeof TimeCatalog>["onOpenGoal"];
    onShowTasks?: React.ComponentProps<typeof TimeCatalog>["onShowTasks"];
    catalog?: Partial<{
      projects: (typeof project)[];
      directions: (typeof root)[];
      goals: (typeof goal)[];
      teams: { project_id: string; team_id: string }[];
    }>;
    queryState?: Record<string, unknown>;
    taskQuery?: Record<string, unknown>;
    expandDirections?: boolean;
    mutationState?: Record<string, unknown>;
  } = {},
) {
  const mutateAsync = vi.fn(async (_action: unknown): Promise<string | undefined> => undefined);
  const reset = vi.fn();
  const onOpenTrash = vi.fn();
  const data = { ...defaultData, ...options.data };
  const branchKey = `time:projects:${data.workspace.id}:${data.me.id}:p1:branches`;
  if (options.expandDirections !== false && localStorage.getItem(branchKey) === null) {
    localStorage.setItem(
      branchKey,
      JSON.stringify((options.catalog?.directions ?? [root, child]).map(({ id }) => id)),
    );
  }
  hooks.useTimeTasks.mockReturnValue({
    data: { tasks: [], identifiers: [], states: [], teams: [] } satisfies TimeTasksData,
    isError: false,
    refetch: vi.fn(),
    ...options.taskQuery,
  });
  hooks.useTimeCatalog.mockReturnValue({
    data: {
      projects: [project],
      directions: [root, child],
      goals: [goal],
      teams: [{ project_id: "p1", team_id: "t1" }],
      ...options.catalog,
    },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
    ...options.queryState,
  });
  hooks.useTimeCatalogMutation.mockReturnValue({
    mutateAsync,
    reset,
    isPending: false,
    isError: false,
    error: null,
    ...options.mutationState,
  });
  const user = userEvent.setup();
  const view = (active: boolean) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeCatalog
        projectPath={options.projectPath}
        inlineTaskGuard={options.inlineTaskGuard}
        data={data as never}
        active={active}
        initialWeek={options.initialWeek}
        onOpenGoal={options.onOpenGoal}
        onShowTasks={options.onShowTasks}
        onOpenTrash={onOpenTrash}
      />
    </NextIntlClientProvider>
  );
  const rendered = render(view(true));
  return {
    user,
    mutateAsync,
    reset,
    onOpenTrash,
    setActive: (active: boolean) => rendered.rerender(view(active)),
    ...rendered,
  };
}

beforeEach(() => {
  localStorage.clear();
  hooks.useTimeTasks.mockReset();
  hooks.useTimeCatalog.mockReset();
  hooks.useTimeCatalogMutation.mockReset();
  hooks.useCatalogTrashPreview.mockReturnValue({
    data: { directions: 0, goals: 0, tasks: 0, openTasks: 0 },
  });
});

function dragTo(source: string, destination: string, offset: number) {
  const handle = screen.getByText(source).closest("li")!.querySelector('[draggable="true"]')!;
  const target = screen.getByText(destination).closest("li")!.querySelector(":scope > div")!;
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 100, 100));
  const dataTransfer = { setData: vi.fn(), effectAllowed: "none", dropEffect: "none" };
  fireEvent.dragStart(handle, { dataTransfer });
  const dispatch = (event: Event) => {
    Object.defineProperty(event, "clientY", { value: 100 + offset });
    return fireEvent(target, event);
  };
  expect(dispatch(createEvent.dragOver(target, { dataTransfer }))).toBe(false);
  expect(dataTransfer.dropEffect).toBe("move");
  return () => dispatch(createEvent.drop(target, { dataTransfer }));
}

function openActions(name: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${name}` }), {
    key: "Enter",
  });
}

describe("catalog direction and task controls", () => {
  it("keeps compact project padding and applies direction colors only to directions", () => {
    show({ catalog: { goals: [{ ...goal, id: root.id }] } });
    const projectCard = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    expect(projectCard.parentElement).toHaveClass("py-1.5");
    fireEvent.click(projectCard);

    const directionRow = screen.getByRole("button", { name: "Toggle Home" }).parentElement;
    const goalRow = screen.getByText(goal.title).closest("li")!.firstElementChild;
    expect(directionRow).toHaveClass("bg-blue-700/[0.065]");
    expect(
      directionRow?.querySelector(':scope > span[aria-hidden="true"]:not([draggable])'),
    ).toHaveClass("text-blue-700");
    expect(directionRow).not.toHaveClass("py-1.5");
    expect(goalRow).not.toHaveClass("bg-blue-700/[0.065]");
    expect(goalRow).not.toHaveClass("py-1.5");
  });

  it("toggles direction branches without changing saved expansion during search", () => {
    show({ expandDirections: false, taskQuery: { data: taskData } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const branch = screen.getByRole("button", { name: "Toggle Home" });
    expect(branch).toHaveAttribute("aria-expanded", "false");
    expect(branch).toHaveAttribute("aria-disabled", "false");
    expect(branch.querySelector("svg")).toHaveClass("-rotate-90");
    expect(within(branch).queryByText("Home")).not.toBeInTheDocument();
    fireEvent.click(branch);
    expect(branch).toHaveAttribute("aria-expanded", "true");
    expect(branch.querySelector("svg")).not.toHaveClass("-rotate-90");
    expect(screen.getByRole("button", { name: "Toggle Repairs" })).toBeVisible();
    fireEvent.click(branch);

    fireEvent.change(screen.getByRole("textbox", { name: "Find a task or direction" }), {
      target: { value: "Gather props" },
    });
    expect(branch).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: taskFixture.title })).toBeVisible();
    fireEvent.click(branch);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(branch).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Toggle Repairs" })).not.toBeInTheDocument();
  });

  it("opens direction rename, task creation and task details from their controls", async () => {
    show({ taskQuery: { data: taskData } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));

    fireEvent.click(screen.getByRole("button", { name: "Repairs" }));
    const rename = within(screen.getByRole("dialog"));
    expect(rename.getByRole("textbox", { name: "Direction name" })).toHaveValue("Repairs");
    fireEvent.click(rename.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Add task to Repairs" }));
    const create = within(screen.getByRole("dialog", { name: "Create task" }));
    expect(create.getByText("p1 / d2")).toBeVisible();
    fireEvent.click(create.getByRole("button", { name: "Cancel" }));
    const branch = screen.getByRole("button", { name: "Toggle Repairs" });
    await waitFor(() => expect(branch).toHaveFocus());

    fireEvent.click(screen.getByRole("button", { name: taskFixture.title }));
    const details = within(screen.getByRole("dialog", { name: "Task details" }));
    expect(details.getByText(taskFixture.id)).toBeVisible();
    expect(details.getByText("p1 / None")).toBeVisible();
    fireEvent.click(details.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: taskFixture.title })).toHaveFocus(),
    );
  });

  it.each(["read-only", "closed project", "closed direction"] as const)(
    "shows directions and their tasks without creation in a %s",
    (mode) => {
      const sealed = {
        ...child,
        id: "sealed",
        name: "Sealed",
        parent_id: child.id,
        closed_at: today,
      };
      const descendant = { ...child, id: "restricted", name: "Restricted", parent_id: sealed.id };
      const task = {
        ...taskFixture,
        direction_id: mode === "closed direction" ? descendant.id : root.id,
      };
      show({
        catalog: {
          projects: mode === "closed project" ? [{ ...project, status: "completed" }] : [project],
          directions: [root, child, sealed, descendant],
          ...(mode === "read-only" && { teams: [] }),
        },
        taskQuery: { data: { ...taskData, tasks: [task] } },
      });
      if (mode === "closed project")
        fireEvent.click(screen.getByRole("button", { name: "Closed projects" }));
      fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
      if (mode === "closed direction") {
        fireEvent.click(screen.getByRole("button", { name: /^Closed directions/ }));
        expect(
          screen.getByRole("button", { name: "Toggle Home / Repairs / Sealed" }),
        ).toBeVisible();
        expect(
          screen.queryByRole("button", { name: "Add task to Home / Repairs / Sealed" }),
        ).not.toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "Add task to Restricted" }),
        ).not.toBeInTheDocument();
      } else {
        const branch = screen.getByRole("button", { name: "Toggle Home" });
        expect(screen.queryByRole("button", { name: "Add task to Home" })).not.toBeInTheDocument();
        if (mode === "read-only") {
          expect(within(branch).getByText("Home")).toBeVisible();
          expect(screen.queryByRole("button", { name: "Home" })).not.toBeInTheDocument();
        }
      }
      expect(screen.getByRole("button", { name: taskFixture.title })).toBeVisible();
    },
  );

  it.each([
    [child.id, "Toggle Repairs"],
    [null, "No direction 0"],
  ] as const)(
    "returns focus to %s's section when its only task disappears",
    async (directionId, target) => {
      const task = { ...taskFixture, direction_id: directionId };
      show({ taskQuery: { data: { ...taskData, tasks: [task] } } });
      fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
      const title = screen.getByRole("button", { name: task.title });
      expect(title.closest("li")).toHaveAttribute("tabindex", "-1");
      fireEvent.click(title);
      const dialog = within(screen.getByRole("dialog", { name: "Task details" }));
      expect(dialog.getByText(task.id)).toBeVisible();

      hooks.useTimeTasks.mockReturnValue({ data: { ...taskData, tasks: [] }, isError: false });
      fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

      expect(screen.queryByRole("button", { name: task.title })).not.toBeInTheDocument();
      const fallback = screen.getByRole(directionId ? "button" : "heading", { name: target });
      await waitFor(() => expect(fallback).toHaveFocus());
    },
  );
});

describe("Time catalog screen", () => {
  it("finds closed projects by code and restores the search, expansion and row focus on return", async () => {
    const closed = { ...project, id: "p2", number: 2, name: "Studio", status: "completed" };
    const onShowTasks = vi.fn();
    const { user } = show({
      catalog: { projects: [project, closed] },
      taskQuery: { data: taskData },
      onShowTasks,
    });
    expect(screen.getByRole("heading", { name: "Projects 2" })).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("button", { name: /Atlas.*PRJ-1/ })).toHaveTextContent(
      "2 open directions · 1 open task",
    );
    const input = screen.getByRole("textbox", { name: "Find a project" });
    fireEvent.change(input, { target: { value: "  PRJ-2 " } });
    expect(screen.getByRole("heading", { name: "Projects 2" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Atlas.*PRJ-1/ })).not.toBeInTheDocument();
    const closedToggle = screen.getByRole("button", { name: "Closed projects" });
    expect(closedToggle.querySelector("svg")).not.toHaveClass("-rotate-90");
    await user.click(screen.getByRole("button", { name: /Studio.*PRJ-2/ }));
    const heading = screen.getByRole("heading", { name: "Studio" });
    expect(heading).toHaveAttribute("tabindex", "-1");
    await waitFor(() => expect(heading).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Back to projects" }));
    expect(screen.getByRole("textbox", { name: "Find a project" })).toHaveValue("  PRJ-2 ");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Studio.*PRJ-2/ })).toHaveFocus(),
    );
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.queryByRole("button", { name: /Studio.*PRJ-2/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /No project.*1 open task/ }));
    expect(onShowTasks).toHaveBeenCalledExactlyOnceWith("", false);
  });

  it("reveals the requested project path without persisting the temporary expansion", () => {
    const { setActive } = show({
      expandDirections: false,
      catalog: { projects: [] },
      projectPath: { projectId: project.id, directionId: child.id },
      taskQuery: { data: taskData },
    });
    expect(screen.queryByRole("heading", { name: project.name })).not.toBeInTheDocument();
    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({
      ...query,
      data: { ...query.data, projects: [project] },
    });
    setActive(true);
    expect(screen.getByRole("button", { name: "Toggle Home" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Toggle Repairs" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: taskFixture.title })).toBeVisible();
    expect(localStorage.getItem("time:projects:w1:m1:p1:branches")).toBeNull();
  });

  it("temporarily expands matching branches and keeps closed tasks behind Show closed", async () => {
    const { user } = show({ expandDirections: false, taskQuery: { data: taskData } });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const branch = screen.getByRole("button", { name: "Toggle Home" });
    expect(branch).toHaveAttribute("aria-expanded", "false");
    const input = screen.getByRole("textbox", { name: "Find a task or direction" });
    fireEvent.change(input, { target: { value: " old-42 " } });
    expect(screen.getByRole("button", { name: "Expand all" })).toBeDisabled();
    expect(branch).toHaveAttribute("aria-expanded", "true");
    const task = screen.getByRole("button", { name: "Gather props" });
    await user.click(task);
    await user.click(
      within(screen.getByRole("dialog", { name: "Task details" })).getByRole("button", {
        name: "Cancel",
      }),
    );
    await waitFor(() => expect(task).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Send sketch" })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "Home / Repairs" } });
    await user.click(screen.getByRole("switch", { name: "Show closed" }));
    expect(screen.getByRole("button", { name: "Send sketch" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(branch).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Send sketch" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.getByRole("button", { name: "Send sketch" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(branch).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps loading and query failure distinct, with a retry action", async () => {
    const refetch = vi.fn();
    hooks.useTimeCatalog.mockReturnValueOnce({ isPending: true });
    const loading = show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    loading.unmount();
    hooks.useTimeCatalog.mockReturnValueOnce({ isError: true, refetch });
    const { user } = show();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the catalog");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("creates a project with the selected team and closes only after success", async () => {
    const { user, mutateAsync, setActive } = show({
      data: {
        teams: [
          ...defaultData.teams,
          { id: "t2", key: "WORK", name: "Work", color_index: 1, archived_at: null },
        ],
        links: [...defaultData.links, { member_id: "m1", team_id: "t2", team_role: "member" }],
      },
    });
    const request = Promise.withResolvers<string>();
    mutateAsync.mockReturnValueOnce(request.promise);
    await user.click(screen.getByRole("button", { name: "New project" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Project name"), "North star");
    await user.selectOptions(dialog.getByLabelText("Team"), "t2");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "createProject",
      name: "North star",
      teamId: "t2",
    });
    expect(screen.getByRole("dialog")).toBeVisible();
    await act(async () => request.resolve("p2"));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Projects 1" })).not.toHaveFocus();

    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({
      ...query,
      data: {
        ...query.data,
        projects: [...query.data.projects, { ...project, id: "p2", number: 2, name: "North star" }],
      },
    });
    setActive(true);
    const heading = screen.getByRole("heading", { name: "North star" });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("creates a nested direction and a weekly goal for the selected week", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "New direction" }));
    let dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Direction name"), "Garden");
    await user.selectOptions(dialog.getByLabelText("Parent direction"), "d1");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "createDirection",
      projectId: "p1",
      name: "Garden",
      parentId: "d1",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Home")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "New weekly goal" }));
    dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Goal title"), "Ship the garden");
    fireEvent.change(dialog.getByLabelText("Week starts on"), { target: { value: weekStart } });
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "createGoal",
      projectId: "p1",
      title: "Ship the garden",
      weekStart,
    });
  });

  it("switches to the chosen week only after the new goal is saved", async () => {
    const { user, mutateAsync } = show({
      initialWeek: "2023-12-25",
      catalog: { goals: [{ ...goal, week_start: "2024-01-01" }] },
    });
    const request = Promise.withResolvers<undefined>();
    mutateAsync.mockReturnValueOnce(request.promise);
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const week = screen.getByLabelText("Week starts on");
    await user.click(screen.getByRole("button", { name: "New weekly goal" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Goal title"), "New year");
    fireEvent.change(dialog.getByLabelText("Week starts on"), { target: { value: "2024-01-01" } });
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(week).toHaveValue("2023-12-25");
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "createGoal",
      projectId: "p1",
      title: "New year",
      weekStart: "2024-01-01",
    });
    request.resolve(undefined);
    expect(await screen.findByText("Finish list")).toBeVisible();
    expect(week).toHaveValue("2024-01-01");
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("moves a direction between parents and excludes it and its descendants as targets", async () => {
    const work = { ...root, id: "d3", name: "Work", sort_order: 1 };
    const plumbing = { ...child, id: "d4", parent_id: "d2", name: "Plumbing" };
    const { user, mutateAsync } = show({ catalog: { directions: [root, child, work, plumbing] } });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "Actions for Repairs" }));
    await user.click(screen.getByRole("menuitem", { name: "Move…" }));
    const dialog = within(screen.getByRole("dialog"));
    const parentPicker = dialog.getByLabelText("Parent direction");
    expect(within(parentPicker).getByRole("option", { name: "Home" })).toBeInTheDocument();
    expect(within(parentPicker).getByRole("option", { name: "Work" })).toBeInTheDocument();
    expect(within(parentPicker).queryByRole("option", { name: "Repairs" })).not.toBeInTheDocument();
    expect(
      within(parentPicker).queryByRole("option", { name: "Plumbing" }),
    ).not.toBeInTheDocument();
    await user.selectOptions(parentPicker, "d3");
    await user.click(dialog.getByRole("button", { name: "Move…" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "moveDirection",
      id: "d2",
      revision: 1,
      projectId: "p1",
      parentId: "d3",
    });
  });

  it("shows a closed branch separately and reopens it without closing its child", async () => {
    const closedRoot = { ...root, closed_at: "2026-12-01T00:00:00Z" };
    const { user, mutateAsync } = show({ catalog: { directions: [closedRoot, child] } });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const closedGroup = screen.getByText("Closed directions");
    expect(screen.queryByText("Home")).not.toBeInTheDocument();
    await user.click(closedGroup);
    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.getByText("Repairs")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Actions for Home" }));
    await user.click(screen.getByRole("menuitem", { name: "Reopen" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "direction",
        id: "d1",
        patch: { closed: false },
      }),
    );
  });

  it.each([
    [29, undefined, "d3"],
    [30, "d3", undefined],
    [50, "d3", undefined],
    [70, "d3", undefined],
    [71, undefined, "d4"],
  ] as const)(
    "drops at %i percent before, inside or after a direction",
    async (offset, parentId, beforeId) => {
      const next = { ...root, id: "d4", name: "Next", sort_order: 2 };
      const work = { ...root, id: "d3", name: "Work", sort_order: 1 };
      const { user, mutateAsync } = show({ catalog: { directions: [root, child, work, next] } });
      await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
      const drop = dragTo("Home", "Work", offset);
      expect(drop()).toBe(false);
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        type: "moveDirection",
        id: "d1",
        revision: 1,
        projectId: "p1",
        parentId,
        beforeId,
      });
    },
  );

  it.each([
    [49, "g2"],
    [50, "g3"],
  ] as const)(
    "reorders a weekly goal at %i percent and consumes the drop once",
    (offset, beforeId) => {
      const second = { ...goal, id: "g2", title: "Review", sort_order: 1 };
      const third = { ...goal, id: "g3", title: "Publish", sort_order: 2 };
      const { mutateAsync } = show({ catalog: { goals: [goal, second, third] } });
      fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
      const drop = dragTo("Finish list", "Review", offset);
      expect(drop()).toBe(false);
      expect(drop()).toBe(true);
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        type: "reorder",
        kind: "goal",
        id: "g1",
        revision: 1,
        beforeId,
      });
    },
  );

  it("moves a nested direction after the last root and clears its former parent", () => {
    const { mutateAsync } = show();
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const drop = dragTo("Repairs", "Home", 80);
    expect(drop()).toBe(false);
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "d2",
      projectId: "p1",
      revision: 1,
      parentId: undefined,
      beforeId: undefined,
    });
  });

  it.each([
    ["Atlas", "Garden", "p1", undefined],
    ["Garden", "Atlas", "p4", "p2"],
    ["Studio", "Atlas", "p2", "p4"],
  ] as const)("places %s after %s among writable projects only", (source, target, id, beforeId) => {
    const { mutateAsync } = show({
      catalog: {
        projects: [
          project,
          { ...project, id: "p3", name: "Read only", number: 3, sort_order: 1 },
          { ...project, id: "p2", name: "Studio", number: 2, sort_order: 2 },
          { ...project, id: "p4", name: "Garden", number: 4, sort_order: 3 },
        ],
        teams: ["p1", "p2", "p4"].map((project_id) => ({ project_id, team_id: "t1" })),
      },
    });
    const drop = dragTo(source, target, 80);
    expect(drop()).toBe(false);
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "reorder",
      kind: "project",
      id,
      revision: 1,
      beforeId,
    });
  });

  it("rejects dragging onto itself, a descendant or a goal, and clears a cancelled drag", () => {
    const work = { ...root, id: "work", name: "Work" };
    const nested = { ...child, id: "roof", parent_id: child.id, name: "Roof" };
    const { mutateAsync } = show({ catalog: { directions: [root, child, nested, work] } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const handle = screen.getByText("Home").closest("li")!.querySelector('[draggable="true"]')!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "none", dropEffect: "none" };
    fireEvent.dragStart(handle, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledExactlyOnceWith("text/plain", "d1");
    expect(dataTransfer.effectAllowed).toBe("move");
    for (const name of ["Home", "Repairs", "Roof", "Finish list"]) {
      const target = screen.getByText(name);
      expect(fireEvent.dragOver(target, { dataTransfer })).toBe(true);
      fireEvent.drop(target, { dataTransfer });
    }
    expect(dataTransfer.dropEffect).toBe("none");
    const workRow = screen.getByText("Work");
    expect(fireEvent.dragOver(workRow, { dataTransfer })).toBe(false);
    fireEvent.dragEnd(handle, { dataTransfer });
    expect(fireEvent.dragOver(workRow, { dataTransfer })).toBe(true);
    fireEvent.drop(workRow, { dataTransfer });
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("ignores a project dropped on its own row", () => {
    const { mutateAsync } = show();
    const row = screen
      .getByRole("button", { name: /Atlas.*PRJ-1/ })
      .closest("li")!
      .querySelector(":scope > div")!;
    const handle = row.querySelector('[draggable="true"]')!;
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 100, 100));
    const dataTransfer = { setData: vi.fn(), effectAllowed: "none", dropEffect: "none" };

    fireEvent.dragStart(handle, { dataTransfer });
    expect(fireEvent.dragOver(row, { dataTransfer, clientY: 125 })).toBe(true);
    expect(fireEvent.drop(row, { dataTransfer, clientY: 125 })).toBe(true);
    expect(dataTransfer.dropEffect).toBe("none");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("refuses a non-Monday week before sending a create request", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "New weekly goal" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Goal title"), "Bad week");
    fireEvent.change(dialog.getByLabelText("Week starts on"), {
      target: { value: mondayFor(weekStart, 2) },
    });
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Choose a Monday");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("saves goal completion and offers project close/reopen as revisioned edits", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const goalCheckbox = screen.getByRole("checkbox", { name: goal.title });
    expect(goalCheckbox).not.toBeChecked();
    await user.click(goalCheckbox);
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "goal",
        id: "g1",
        revision: 1,
        patch: { completed: true },
      }),
    );
    expect(screen.getByText("Finish list")).toBeVisible();
    expect(screen.getByLabelText(messages.time.catalog.weekStart)).toHaveValue(weekStart);
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    expect(screen.queryByRole("menuitem", { name: "New task" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Close" }));
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "project",
        id: "p1",
        revision: 1,
        patch: { closed: true },
      }),
    );
    expect(screen.getByLabelText(messages.time.catalog.weekStart)).toHaveValue(weekStart);
    cleanup();
    const { user: reopenUser, mutateAsync: reopenMutation } = show({
      catalog: {
        projects: [{ ...project, status: "completed" }],
      },
    });
    await reopenUser.click(screen.getByRole("button", { name: "Closed projects" }));
    await reopenUser.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await reopenUser.click(screen.getByRole("menuitem", { name: "Reopen" }));
    expect(reopenMutation).toHaveBeenCalledWith(
      expect.objectContaining({ type: "edit", kind: "project", patch: { closed: false } }),
    );
  });

  it("switches weeks and edits a weekly goal title and week", async () => {
    const nextWeek = mondayFor(weekStart, 7);
    const nextGoal = { ...goal, id: "g2", title: "Next sprint", week_start: nextWeek };
    const { user, mutateAsync } = show({ catalog: { goals: [goal, nextGoal] } });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByText("Finish list")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByText("Next sprint")).toBeVisible();
    expect(screen.queryByText("Finish list")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for Next sprint" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Goal title"));
    await user.type(dialog.getByLabelText("Goal title"), "Ready to ship");
    fireEvent.change(dialog.getByLabelText("Week starts on"), { target: { value: weekStart } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Finish list")).toBeVisible();
    expect(screen.queryByText("Next sprint")).not.toBeInTheDocument();
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "goal",
        id: "g2",
        revision: 1,
        patch: { title: "Ready to ship", week_start: weekStart },
      }),
    );
  });

  it("edits project appearance and name together", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Project name"));
    await user.type(dialog.getByLabelText("Project name"), "Orion");
    await user.selectOptions(dialog.getByLabelText("Color"), "3");
    await user.selectOptions(dialog.getByLabelText("Icon"), "heart");
    expect(dialog.getByLabelText("Project name")).toHaveValue("Orion");
    expect(dialog.getByLabelText("Color")).toHaveValue("3");
    expect(dialog.getByLabelText("Icon")).toHaveValue("heart");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "project",
        id: "p1",
        patch: { name: "Orion", color_index: 3, icon: "heart" },
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("moves a direction up in sibling order and asks before trashing a project", async () => {
    const second = { ...project, id: "p2", name: "Beacon", number: 2, sort_order: 1 };
    const { user, mutateAsync } = show({
      catalog: {
        projects: [project, second],
        directions: [],
        goals: [],
        teams: [
          { project_id: "p1", team_id: "t1" },
          { project_id: "p2", team_id: "t1" },
        ],
      },
    });
    await user.click(screen.getByRole("button", { name: "Actions for Beacon" }));
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "reorder",
      id: "p2",
      revision: 1,
      kind: "project",
      beforeId: "p1",
    });
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Move “Atlas” to the trash?");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Move to trash" }),
    );
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "trash", kind: "project", id: "p1", revision: 1 }),
    );
  });

  it("opens the shared trash from projects and the weekly goals section", async () => {
    const { user, onOpenTrash } = show();
    expect(screen.queryByRole("button", { name: "Deleted weekly goals" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Trash$/ }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(weekStart);
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByRole("heading", { name: "Weekly goals" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Trash$/ }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(weekStart);
    await user.click(screen.getByRole("button", { name: "Deleted weekly goals" }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(weekStart, "goal");
  });

  it("carries the selected goal week through Trash and back to the catalog", async () => {
    const selectedWeek = "2026-01-05";
    const catalog = {
      goals: [{ ...goal, week_start: selectedWeek, completed_at: "2026-01-06T12:00:00Z" }],
    };
    const { user, onOpenTrash, unmount } = show({ catalog });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    fireEvent.change(screen.getByLabelText("Week starts on"), { target: { value: selectedWeek } });
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Deleted weekly goals" }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(selectedWeek, "goal");
    unmount();

    const returned = show({ catalog, initialWeek: onOpenTrash.mock.lastCall?.[0] });
    await returned.user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByLabelText("Week starts on")).toHaveValue(selectedWeek);
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeChecked();
  });

  it("trashes a goal without leaving its week and restores the new revision", async () => {
    const { user, mutateAsync } = show({ catalog: { goals: [{ ...goal, revision: 7 }] } });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    openActions("Finish list");
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Move to trash" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Week starts on")).toHaveValue(weekStart);
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "trash",
      kind: "goal",
      id: "g1",
      revision: 7,
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "undoTrash",
      kind: "goal",
      id: "g1",
      revision: 8,
    });
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("previews the section consequences, keeps tasks by choice and offers Undo", async () => {
    hooks.useCatalogTrashPreview.mockReturnValue({
      data: { directions: 2, goals: 1, tasks: 3, openTasks: 2 },
    });
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("2 directions · 3 tasks (2 open) · 1 weekly goal")).toBeVisible();
    await user.click(dialog.getByRole("radio", { name: "Keep the tasks" }));
    expect(dialog.getByText("Move tasks to No project.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Move to trash" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "trash",
      kind: "project",
      id: "p1",
      revision: 1,
      keepTasks: true,
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "undoTrash",
      kind: "project",
      id: "p1",
      revision: 2,
    });
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it.each([
    new TimeCatalogError("PT403"),
    Object.assign(new Error("Request failed"), { code: "PT409" }),
  ])("keeps the unsaved goal and week on a non-conflict error ($message)", async (error) => {
    const { user, mutateAsync } = show();
    mutateAsync.mockRejectedValueOnce(error);
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const week = screen.getByLabelText("Week starts on");
    await user.click(screen.getByRole("button", { name: "Actions for Finish list" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    const next = mondayFor(weekStart, 7);
    fireEvent.change(dialog.getByLabelText("Goal title"), { target: { value: "Draft" } });
    fireEvent.change(dialog.getByLabelText("Week starts on"), { target: { value: next } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: "edit",
        kind: "goal",
        id: "g1",
        patch: { title: "Draft", week_start: next },
      }),
    );
    expect(week).toHaveValue(weekStart);
    expect(dialog.getByLabelText("Goal title")).toHaveValue("Draft");
    expect(dialog.getByLabelText("Week starts on")).toHaveValue(next);
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(week).toHaveValue(next);
  });

  it("surfaces save errors and closes stale edit dialogs after a conflict", async () => {
    const stale = new TimeCatalogError("PT409");
    const { user } = show({
      mutationState: { mutateAsync: vi.fn().mockRejectedValue(stale), error: stale, isError: true },
    });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "Actions for Home" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Direction name"));
    await user.type(dialog.getByLabelText("Direction name"), "Updated");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed this item");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    { ...member, kind: "agent" },
    { ...member, role: "guest" },
  ])("lets $kind/$role read the catalog without editing it", (me) => {
    show({ data: { me } });

    expect(screen.getByRole("button", { name: /Atlas.*PRJ-1/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Atlas" })).not.toBeInTheDocument();
  });

  it("does not grant edit access through archived teams or another member's membership", () => {
    const remoteProject = { ...project, id: "p2", number: 2, name: "Studio" };
    show({
      data: {
        teams: [
          { ...defaultData.teams[0], archived_at: "2026-12-01T10:00:00Z" },
          { ...defaultData.teams[0], id: "t2", key: "STU", name: "Studio" },
        ],
        links: [
          ...defaultData.links,
          { member_id: "other", team_id: "t2", team_role: "team_admin" },
        ],
      },
      catalog: {
        projects: [project, remoteProject],
        teams: [
          { project_id: "p1", team_id: "t1" },
          { project_id: "p2", team_id: "t2" },
        ],
      },
    });

    expect(screen.getByRole("button", { name: /Atlas.*PRJ-1/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Studio.*PRJ-2/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Atlas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Studio" })).not.toBeInTheDocument();
  });

  it("shows only the active project's current goals and directions", () => {
    const deletedAt = "2026-12-01T10:00:00Z";
    const remote = { ...project, id: "p2", number: 2, name: "Studio" };
    show({
      catalog: {
        projects: [
          project,
          remote,
          { ...project, id: "p3", name: "Deleted project", deleted_at: deletedAt },
        ],
        directions: [
          root,
          { ...root, id: "remote", name: "Remote direction", project_id: "p2" },
          { ...root, id: "deleted", name: "Deleted direction", deleted_at: deletedAt },
        ],
        goals: [
          { ...goal, completed_at: `${weekStart}T12:00:00Z` },
          { ...goal, id: "remote", title: "Remote goal", project_id: "p2" },
          { ...goal, id: "deleted", title: "Deleted goal", deleted_at: deletedAt },
        ],
      },
    });

    expect(screen.queryByText("Deleted project")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));

    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.queryByText("Remote direction")).not.toBeInTheDocument();
    expect(screen.queryByText("Deleted direction")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeChecked();
    expect(screen.queryByText("Remote goal")).not.toBeInTheDocument();
    expect(screen.queryByText("Deleted goal")).not.toBeInTheDocument();
  });

  it("opens project tasks separately from creating a task without a direction", () => {
    const onShowTasks = vi.fn();
    show({ onShowTasks });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    openActions("Atlas");
    fireEvent.click(screen.getByRole("menuitem", { name: "Project tasks" }));
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(screen.getByRole("dialog", { name: "Create task" })).toHaveTextContent("p1 / None");
    expect(onShowTasks).toHaveBeenCalledExactlyOnceWith("p1", false);
  });

  it("opens the catalog card's nested direction and focuses the newly created task", async () => {
    const saved = { ...root, id: "spare", name: "Spare" };
    const storageKey = "time:projects:w1:m1:p1:branches";
    localStorage.setItem(storageKey, JSON.stringify([saved.id]));
    show({ expandDirections: false, catalog: { directions: [root, child, saved] } });

    openActions("Atlas");
    fireEvent.click(screen.getByRole("menuitem", { name: "New task" }));
    const dialog = within(screen.getByRole("dialog", { name: "Create task" }));
    expect(dialog.getByText("p1 / None")).toBeVisible();
    hooks.useTimeTasks.mockReturnValue({ data: taskData, isError: false });
    fireEvent.click(dialog.getByRole("button", { name: "Create in Repairs" }));

    expect(screen.getByRole("button", { name: "Toggle Home" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Toggle Repairs" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Toggle Spare" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual([saved.id, child.id, root.id]);
    const created = screen.getByRole("button", { name: taskFixture.title });
    await waitFor(() => expect(created).toHaveFocus());
    expect(created).toBeVisible();
  });

  it("creates tasks through open directions and removes that action for descendants of closed directions", () => {
    const onShowTasks = vi.fn();
    const closed = {
      ...root,
      id: "closed",
      name: "Winter work",
      closed_at: "2026-12-01T10:00:00Z",
    };
    const descendant = { ...child, id: "frozen", parent_id: closed.id, name: "Frozen repairs" };
    show({ catalog: { directions: [root, child, closed, descendant] }, onShowTasks });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    openActions("Repairs");
    fireEvent.click(screen.getByRole("menuitem", { name: "New task" }));
    const dialog = within(screen.getByRole("dialog", { name: "Create task" }));
    expect(dialog.getByText("p1 / d2")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(onShowTasks).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Closed directions"));
    openActions("Frozen repairs");
    expect(screen.queryByRole("menuitem", { name: "New task" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Move down" })).not.toBeInTheDocument();
  });

  it.each([
    ["Repairs", "Move to bottom", "d2", undefined],
    ["Painting", "Move to top", "paint", "d2"],
    ["Lighting", "Move down", "light", undefined],
  ] as const)("moves %s within its parent using %s", (name, action, id, beforeId) => {
    const light = { ...child, id: "light", name: "Lighting", sort_order: 1 };
    const paint = { ...child, id: "paint", name: "Painting", sort_order: 2 };
    const { mutateAsync } = show({ catalog: { directions: [root, child, light, paint] } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    openActions(name);
    if (name === "Lighting") {
      expect(screen.queryByRole("menuitem", { name: "Move to top" })).not.toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Move to bottom" })).not.toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id,
      revision: 1,
      projectId: "p1",
      parentId: "d1",
      beforeId,
    });
  });

  it("moves a direction down relative to its following sibling and omits impossible moves", () => {
    const middle = { ...root, id: "middle", name: "Middle", sort_order: 1 };
    const last = { ...root, id: "last", name: "Last", sort_order: 2 };
    const { mutateAsync } = show({ catalog: { directions: [root, middle, last] } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    openActions("Home");
    expect(screen.queryByRole("menuitem", { name: "Move up" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "d1",
      revision: 1,
      projectId: "p1",
      parentId: undefined,
      beforeId: "last",
    });
    openActions("Last");
    expect(screen.queryByRole("menuitem", { name: "Move down" })).not.toBeInTheDocument();
  });
});

describe("catalog destinations and weekly progress", () => {
  it("moves only to writable open projects and excludes entire closed branches", async () => {
    const studio = { ...project, id: "p2", number: 2, name: "Studio" };
    const closed = {
      ...root,
      id: "closed",
      project_id: "p2",
      name: "Closed",
      closed_at: "2026-01-01T00:00:00Z",
    };
    const { user, mutateAsync } = show({
      catalog: {
        projects: [
          project,
          studio,
          { ...studio, id: "p3", name: "Private", number: 3 },
          { ...studio, id: "p4", name: "Finished", number: 4, status: "completed" },
          { ...studio, id: "p5", name: "Canceled", number: 5, status: "canceled" },
        ],
        teams: ["p1", "p2", "p4", "p5"].map((project_id) => ({ project_id, team_id: "t1" })),
        directions: [
          root,
          child,
          closed,
          { ...child, id: "hidden", project_id: "p2", parent_id: "closed", name: "Hidden" },
          { ...root, id: "open", project_id: "p2", name: "Design" },
          {
            ...root,
            id: "removed",
            project_id: "p2",
            name: "Removed",
            deleted_at: "2026-01-01T00:00:00Z",
          },
        ],
      },
    });
    await user.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    openActions("Repairs");
    await user.click(screen.getByRole("menuitem", { name: "Move…" }));
    const destination = screen.getByLabelText("Destination project");
    expect(
      within(destination)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Atlas", "Studio"]);
    const parent = screen.getByLabelText("Parent direction");
    expect(parent).toHaveValue("d1");
    await user.selectOptions(destination, "p2");
    expect(parent).toHaveValue("");
    expect(
      within(parent)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([messages.time.catalog.noParent, "Design"]);
    await user.selectOptions(parent, "open");
    await user.click(screen.getByRole("button", { name: "Move…" }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "d2",
      revision: 1,
      projectId: "p2",
      parentId: "open",
    });
  });

  it("replaces current progress with an empty week and returns to the current date", () => {
    const { container } = show();
    expect(screen.queryByText(messages.time.catalog.closedProjects)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(
      screen.queryByRole("button", { name: messages.time.goals.currentWeek }),
    ).not.toBeInTheDocument();
    expect(container.querySelector('[aria-current="date"]')).toHaveTextContent(/\d{4}/);
    expect(screen.getByRole("progressbar", { name: "0 of 1 goals achieved" })).toHaveValue(0);
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    expect(screen.getByLabelText("Week starts on")).toHaveValue(mondayFor(weekStart, -7));
    expect(screen.getByRole("button", { name: messages.time.goals.currentWeek })).toBeVisible();
    expect(container.querySelector('[aria-current="date"]')).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText(messages.time.catalog.goalPrompt)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByLabelText("Week starts on")).toHaveValue(weekStart);
    expect(screen.getByRole("checkbox", { name: goal.title })).toBeEnabled();
  });

  it.each(["closed", "read-only"] as const)(
    "keeps tasks browsable in a %s project without offering creation",
    (mode) => {
      const onShowTasks = vi.fn();
      const closed = mode === "closed";
      const { onOpenTrash } = show({
        onShowTasks,
        catalog: {
          projects: [closed ? { ...project, status: "completed" } : project],
          teams: closed ? [{ project_id: "p1", team_id: "t1" }] : [],
          directions: [],
        },
      });
      if (closed) {
        const closedProjects = screen.getByRole("button", { name: "Closed projects" });
        expect(closedProjects).toHaveAttribute("aria-expanded", "false");
        expect(screen.queryByRole("button", { name: /Atlas.*PRJ-1/ })).not.toBeInTheDocument();
        fireEvent.click(closedProjects);
      }
      fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
      expect(screen.getByRole("heading", { name: /No direction/ })).toHaveTextContent("0");
      expect(screen.queryByText(messages.time.catalog.closedDirections)).not.toBeInTheDocument();
      for (const name of ["New task", "New direction", "New weekly goal"]) {
        expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      }
      if (!closed) expect(screen.getByRole("checkbox", { name: goal.title })).toBeDisabled();
      openActions("Atlas");
      fireEvent.click(screen.getByRole("menuitem", { name: "Trash" }));
      expect(onOpenTrash).toHaveBeenCalledExactlyOnceWith(weekStart);
      openActions("Atlas");
      fireEvent.click(screen.getByRole("menuitem", { name: "Project tasks" }));
      expect(onShowTasks).toHaveBeenCalledExactlyOnceWith("p1", false);
    },
  );

  it("opens a goal for the selected date’s Monday and keeps the week on an empty date", () => {
    const onOpenGoal = vi.fn();
    show({
      onOpenGoal,
      initialWeek: "2023-12-25",
      catalog: { goals: [{ ...goal, week_start: "2024-01-01" }] },
    });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const date = screen.getByLabelText(messages.time.catalog.weekStart);
    expect(screen.queryByText(goal.title)).not.toBeInTheDocument();
    fireEvent.change(date, { target: { value: "2024-01-07" } });
    expect(date).toHaveValue("2024-01-01");
    const errors: ErrorEvent[] = [];
    const record = (event: ErrorEvent) => errors.push(event);
    window.addEventListener("error", record);
    try {
      fireEvent.change(date, { target: { value: "" } });
      expect(errors).toEqual([]);
    } finally {
      window.removeEventListener("error", record);
    }
    expect(date).toHaveValue("2024-01-01");
    fireEvent.click(screen.getByRole("button", { name: goal.title }));
    expect(onOpenGoal).toHaveBeenCalledExactlyOnceWith("g1", "2024-01-01", "p1");
  });

  it("counts completions in workspace time and locks only completed goals of a closed period", () => {
    const closed = { ...goal, week_start: "2024-01-01", period_closed_at: "2024-01-08T00:00:00Z" };
    show({
      initialWeek: "2024-01-01",
      data: { workspace: { ...defaultData.workspace, time_zone: "America/New_York" } },
      catalog: {
        goals: [
          { ...closed, completed_at: "2024-01-08T04:59:59Z" },
          { ...closed, id: "late", title: "Late", completed_at: "2024-01-08T05:00:00Z" },
          { ...closed, id: "pending", title: "Pending" },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const progress = screen.getByRole("progressbar");
    expect(progress).toHaveAccessibleName("1 of 3 goals achieved");
    expect(progress).toHaveAttribute("max", "3");
    expect(progress).toHaveAttribute("value", "1");
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Late" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Pending" })).toBeEnabled();
    openActions("Finish list");
    expect(screen.queryByRole("menuitem", { name: "" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Close" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: messages.time.catalog.move }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: messages.time.catalog.trashAction })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Edit" })).not.toBeInTheDocument();
  });
});

describe("project navigation and action boundaries", () => {
  it("returns to the project list with the selected week and project marks intact", () => {
    show({
      initialWeek: "2026-12-28",
      catalog: {
        projects: [
          { ...project, icon: "heart" },
          { ...project, id: "p2", number: 2, name: "Study" },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByText("Dec 28 – Jan 3")).toBeVisible();
    expect(
      screen.getByText("Atlas").closest("header")!.querySelector("svg.lucide-heart"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: messages.time.catalog.back }));
    expect(
      screen.getByText("Atlas").closest("li")!.querySelector("svg.lucide-heart"),
    ).toBeVisible();
    expect(
      screen.getByText("Study").closest("li")!.querySelector("svg.lucide-folder"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Study.*PRJ-2/ }));
    expect(screen.getByLabelText(messages.time.catalog.weekStart)).toHaveValue("2026-12-28");
  });

  it("falls back to a folder and opens a project with an unrecognized icon", () => {
    show({ catalog: { projects: [{ ...project, icon: "compass" }] } });
    const button = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    expect(button.closest("li")!.querySelector("svg.lucide-folder")).toBeVisible();
    fireEvent.click(button);
    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.getByText(goal.title)).toBeVisible();
  });

  it("offers a retry instead of stale actions after a failed refresh", () => {
    const refetch = vi.fn();
    show({ queryState: { isError: true, refetch } });
    expect(screen.queryByText("Atlas")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("keeps a failed change editable and reports the save error only in the dialog", async () => {
    const error = new TimeCatalogError("PT403");
    const save = vi.fn().mockRejectedValue(error);
    const { container } = show({ mutationState: { isError: true, error, mutateAsync: save } });
    openActions("Atlas");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Project name"), { target: { value: "New Atlas" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(messages.time.catalog.saveError);
    expect(dialog.getByLabelText("Project name")).toHaveValue("New Atlas");
    expect(within(container).queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
    expect(save).toHaveBeenCalledOnce();
  });

  it("skips a read-only project when moving down one editable position", () => {
    const projects = ["Atlas", "Shared", "Garden", "Archive"].map((name, index) => ({
      ...project,
      id: "p" + (index + 1),
      number: index + 1,
      name,
      sort_order: index,
    }));
    const teams = ["p1", "p3", "p4"].map((project_id) => ({ project_id, team_id: "t1" }));
    const { mutateAsync } = show({ catalog: { projects, teams } });
    expect(screen.getByText("Shared").closest("li")!.querySelector("[draggable=true]")).toBeNull();
    openActions("Atlas");
    expect(
      screen.queryByRole("menuitem", { name: messages.time.catalog.move }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "reorder",
      kind: "project",
      id: "p1",
      revision: 1,
      beforeId: "p4",
    });
  });

  it("disables dragging and action menus while a change is pending", () => {
    const { container, mutateAsync } = show({ mutationState: { isPending: true } });
    expect(container.querySelector("[draggable=true]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByRole("button", { name: "Actions for Home" })).toBeDisabled();
    expect(container.querySelector("[draggable=true]")).toBeNull();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("keeps directions and goals in a completed project out of drag ordering", () => {
    const { container } = show({ catalog: { projects: [{ ...project, status: "completed" }] } });
    fireEvent.click(screen.getByRole("button", { name: "Closed projects" }));
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.getByText("Finish list")).toBeVisible();
    expect(container.querySelector("[draggable=true]")).toBeNull();
  });

  it("shows a nested closed branch once, without task or reorder actions", () => {
    const closed_at = "2026-12-01T10:00:00Z";
    const closed = { ...child, closed_at };
    const nested = { ...closed, id: "d3", parent_id: "d2", name: "Walls" };
    const { mutateAsync } = show({
      catalog: { directions: [root, closed, nested] },
      onShowTasks: vi.fn(),
    });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(
      within(screen.getByText("Home").closest("li")!).queryByRole("list"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Closed directions"));
    const branch = screen.getByText("Home / Repairs").closest("li")!;
    expect(within(branch).getByText("Walls")).toBeVisible();
    expect(screen.getAllByText("Walls")).toHaveLength(1);
    expect(branch.querySelector("[draggable=true]")).toBeNull();
    const activeHandle = screen.getByText("Home").closest("li")!.querySelector("[draggable=true]")!;
    const closedRow = branch.querySelector(":scope > div")!;
    const transfer = { setData: vi.fn(), effectAllowed: "none", dropEffect: "none" };
    fireEvent.dragStart(activeHandle, { dataTransfer: transfer });
    expect(fireEvent.dragOver(closedRow, { dataTransfer: transfer })).toBe(true);
    fireEvent.drop(closedRow, { dataTransfer: transfer });
    expect(transfer.dropEffect).toBe("none");
    expect(mutateAsync).not.toHaveBeenCalled();
    openActions("Repairs");
    expect(screen.queryByRole("menuitem", { name: "New task" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Move up" })).not.toBeInTheDocument();
  });
});

it("reorders a weekly goal between its neighbors and offers no move past the end", () => {
  const { mutateAsync } = show({
    catalog: {
      goals: [
        goal,
        { ...goal, id: "next", title: "Send report", sort_order: 1 },
        { ...goal, id: "last", title: "Publish notes", sort_order: 2 },
      ],
    },
  });
  fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
  openActions("Publish notes");
  expect(screen.getByRole("menuitem", { name: "Move up" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Move down" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "Move to bottom" })).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  const drop = dragTo(goal.title, "Send report", 50);
  const nextRow = screen.getByText("Send report").closest("li")!.querySelector(":scope > div")!;
  expect(nextRow).not.toHaveClass("bg-teal-200/50");
  expect(drop()).toBe(false);
  expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
    type: "reorder",
    id: goal.id,
    revision: goal.revision,
    kind: "goal",
    beforeId: "last",
  });
});

describe("direction hierarchy", () => {
  it("shows a branch only for children and previews the destination until drag end", async () => {
    const work = { ...root, id: "work", name: "Work" };
    show({ catalog: { directions: [root, child, work] } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    const row = (name: string) =>
      screen.getByText(name).closest("li")!.querySelector(":scope > div")!;
    const target = row("Work");
    const handle = row("Home").querySelector('[draggable="true"]')!;
    const dataTransfer = {
      setData: vi.fn(),
      effectAllowed: "none",
      dropEffect: "none",
    };
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    fireEvent.dragStart(handle, { dataTransfer });
    function hover(clientY: number) {
      const event = createEvent.dragOver(target, { dataTransfer });
      Object.defineProperty(event, "clientY", { value: clientY });
      fireEvent(target, event);
    }

    // Compile the actual rendered utilities so an unresolved shadow color fails too.
    const classes = new Set(
      Array.from(row("Repairs").children, (el) => el.getAttribute("class") ?? ""),
    );
    for (const y of [10, 50, 90]) {
      hover(y);
      classes.add(target.className);
    }
    const { css } = await postcss([
      tailwindcss({ content: [{ raw: [...classes].join(" ") }] }),
    ]).process("@tailwind utilities;", { from: undefined });
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    try {
      const hasBranch = (name: string) =>
        Array.from(row(name).children).some((el) => {
          const { borderLeftWidth, borderBottomWidth } = getComputedStyle(el);
          return parseFloat(borderLeftWidth) > 0 && parseFloat(borderBottomWidth) > 0;
        });
      expect(hasBranch("Home")).toBe(false);
      expect(hasBranch("Repairs")).toBe(true);
      const shadow = (el: Element) => getComputedStyle(el).getPropertyValue("--tw-shadow");
      const plain = getComputedStyle(row("Home")).backgroundColor;
      hover(10);
      expect(shadow(target)).toMatch(/^inset 0 [1-9]\d*px #/);
      expect(shadow(row("Home"))).toBe("");
      hover(50);
      expect(shadow(target)).toBe("");
      expect(getComputedStyle(target).backgroundColor).not.toBe(plain);
      hover(90);
      expect(shadow(target)).toMatch(/^inset 0 -[1-9]\d*px #/);
      expect(getComputedStyle(target).backgroundColor).toBe(plain);
      fireEvent.dragEnd(handle, { dataTransfer });
      expect(shadow(target)).toBe("");
    } finally {
      style.remove();
    }
  });

  it("indents successive levels and aligns siblings, then moves a root beside a child", () => {
    const sibling = { ...child, id: "paint", name: "Paint", sort_order: 1 };
    const leaf = { ...child, id: "roof", parent_id: child.id, name: "Roof" };
    const work = { ...root, id: "work", name: "Work", sort_order: 1 };
    const { mutateAsync } = show({ catalog: { directions: [root, child, leaf, sibling, work] } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    function indent(name: string) {
      const row = screen.getByText(name).closest("li")!.querySelector(":scope > div")!;
      return Math.round(Number.parseFloat(getComputedStyle(row).marginInlineStart));
    }
    expect(indent("Home")).toBe(0);
    expect(indent("Repairs")).toBeGreaterThan(indent("Home"));
    expect(indent("Roof")).toBeGreaterThan(indent("Repairs"));
    expect(indent("Paint")).toBe(indent("Repairs"));
    const drop = dragTo("Work", "Repairs", 80);
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(drop()).toBe(false);
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "work",
      revision: 1,
      projectId: "p1",
      parentId: "d1",
      beforeId: "paint",
    });
  });
});
describe("catalog project and list states", () => {
  const copy = messages.time.catalog;
  const openAtlas = () => fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));

  it("keeps the virtual project actionable when there are no project records", () => {
    const onShowTasks = vi.fn();
    show({ catalog: { projects: [], directions: [] }, onShowTasks });
    expect(screen.getByRole("heading", { name: "Projects 0" })).toBeVisible();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: copy.closedProjects })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.newProject })).toBeEnabled();
    const card = screen.getByRole("button", { name: "No project 0 open tasks" });
    fireEvent.change(screen.getByRole("textbox", { name: copy.findProject }), {
      target: { value: "  NO PROJ " },
    });
    expect(card).toBeVisible();
    expect(screen.queryByText(copy.noResults)).not.toBeInTheDocument();
    fireEvent.click(card);
    expect(onShowTasks).toHaveBeenCalledExactlyOnceWith("", false);
  });

  it("restores manual closed-project expansion after searching by a case-folded name", () => {
    const studio = { ...project, id: "p2", number: 2, name: "Studio", status: "completed" };
    show({ catalog: { projects: [project, studio] } });
    const input = screen.getByRole("textbox", { name: copy.findProject });
    const button = screen.getByRole("button", { name: copy.closedProjects });
    const activeName = `Atlas PRJ-1 · ${copy.status.started} 2 open directions · 0 open tasks`;
    expect(screen.getByRole("button", { name: activeName })).toBeVisible();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button.querySelector("svg")).toHaveClass("-rotate-90");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button.querySelector("svg")).not.toHaveClass("-rotate-90");
    fireEvent.change(input, { target: { value: "  sTuD  " } });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button.querySelector("svg")).not.toHaveClass("-rotate-90");
    expect(
      screen.getByRole("button", {
        name: `Studio PRJ-2 · ${copy.status.completed} 0 open directions · 0 open tasks`,
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Atlas.*PRJ-1|No project/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(copy.noResults)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.clearSearch }));
    expect(input).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(button);
    expect(screen.queryByRole("button", { name: /Studio.*PRJ-2/ })).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "aTLaS" } });
    expect(screen.getByRole("button", { name: activeName })).toBeVisible();
    expect(screen.queryByText(copy.noResults)).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "not a project" } });
    const empty = screen.getByText(copy.noResults).parentElement!;
    fireEvent.click(within(empty).getByRole("button", { name: copy.clearSearch }));
    expect(input).toHaveValue("");
    expect(screen.getByRole("button", { name: /Atlas.*PRJ-1/ })).toBeVisible();
  });

  it.each([false, true])(
    "distinguishes unconfirmed counts and an unconfirmed task tree, failed = %s",
    (isError) => {
      const refetch = vi.fn();
      show({ taskQuery: { data: isError ? taskData : undefined, isError, refetch } });
      for (const card of [
        screen.getByRole("button", { name: /Atlas.*PRJ-1/ }),
        screen.getByRole("button", { name: /^No project/ }),
      ]) {
        expect(card).toHaveTextContent(isError ? copy.countError : copy.countLoading);
        expect(card).not.toHaveTextContent(/open (task|direction)/);
      }
      if (isError) {
        expect(screen.getByRole("alert")).toHaveTextContent(copy.countError);
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      } else {
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      }
      openAtlas();
      expect(screen.getByRole("button", { name: copy.expandAll })).toBeDisabled();
      if (isError) {
        expect(screen.getByRole("alert")).toHaveTextContent(copy.taskLoadError);
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      } else {
        expect(screen.getByRole("status")).toHaveTextContent(messages.common.loading);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      }
      expect(refetch).toHaveBeenCalledTimes(isError ? 2 : 0);
    },
  );

  it("includes closed branches in bulk expansion only after the closed section is open", () => {
    const closed = { ...root, id: "closed", name: "Closed work", closed_at: "2026-12-01" };
    const nested = { ...child, id: "closed-child", parent_id: closed.id, name: "Stored plans" };
    show({ expandDirections: false, catalog: { directions: [root, child, closed, nested] } });
    openAtlas();
    const expand = () => fireEvent.click(screen.getByRole("button", { name: copy.expandAll }));
    const branch = (name: string) => screen.getByRole("button", { name: `Toggle ${name}` });
    const closedSection = screen.getByRole("button", { name: /Closed directions/ });
    expect(branch("Home")).toHaveAttribute("aria-expanded", "false");
    expect(closedSection.querySelector("svg")).toHaveClass("-rotate-90");
    expand();
    expect(branch("Repairs")).toHaveAttribute("aria-expanded", "true");
    expect(closedSection).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(closedSection);
    expect(closedSection.querySelector("svg")).not.toHaveClass("-rotate-90");
    expect(branch("Closed work")).toHaveAttribute("aria-expanded", "false");
    expand();
    expect(branch("Stored plans")).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: copy.collapseAll }));
    expect(branch("Closed work")).toHaveAttribute("aria-expanded", "false");
    expect(branch("Home")).toHaveAttribute("aria-expanded", "false");
    expect(closedSection).toHaveAttribute("aria-expanded", "true");
  });

  it("caps task-row indentation independently of deeply nested direction headers", () => {
    const directions = Array.from({ length: 6 }, (_, index) => ({
      ...root,
      id: `nested-${index}`,
      parent_id: index ? `nested-${index - 1}` : null,
      name: `Level ${index}`,
    }));
    const tasks = directions.map(({ id }, index) => ({
      ...taskFixture,
      id: `task-${index}`,
      title: `Check level ${index}`,
      direction_id: id,
    }));
    show({ catalog: { directions }, taskQuery: { data: { ...taskData, tasks } } });
    openAtlas();
    expect(
      tasks.map(({ title }) => {
        const row = screen.getByRole("button", { name: title }).closest("ul")!.parentElement!;
        return Number.parseFloat(row.style.marginInlineStart);
      }),
    ).toEqual([10, 20, 30, 40, 40, 40]);
  });

  it.each(["open", "closed", "read-only"] as const)(
    "gates the empty-week action in an %s project",
    async (mode) => {
      const closed = mode === "closed";
      show({
        catalog: {
          projects: [closed ? { ...project, status: "completed" } : project],
          goals: [],
          teams: mode === "read-only" ? [] : [{ project_id: project.id, team_id: "t1" }],
        },
      });
      if (closed) fireEvent.click(screen.getByRole("button", { name: copy.closedProjects }));
      openAtlas();
      const heading = screen.getByRole("heading", { name: project.name });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getByText("0/0")).toHaveAttribute("aria-hidden", "false");
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      const add = screen.queryByRole("button", { name: copy.addGoal });
      if (mode === "open") {
        expect(screen.getByText(copy.goalPrompt)).toBeVisible();
        fireEvent.click(within(heading).getByRole("button", { name: project.name }));
        const rename = within(screen.getByRole("dialog"));
        expect(rename.getByLabelText(copy.projectName)).toHaveValue(project.name);
        fireEvent.click(rename.getByRole("button", { name: messages.common.cancel }));
        fireEvent.click(screen.getByRole("button", { name: copy.previousWeek }));
        expect(screen.getByLabelText(copy.weekStart)).toHaveValue(mondayFor(weekStart, -7));
        fireEvent.click(screen.getByRole("button", { name: messages.time.goals.currentWeek }));
        fireEvent.click(screen.getByRole("button", { name: copy.addGoal }));
        expect(within(screen.getByRole("dialog")).getByLabelText(copy.weekStart)).toHaveValue(
          weekStart,
        );
      } else {
        expect(screen.getByText(copy.emptyGoals)).toBeVisible();
        expect(add).not.toBeInTheDocument();
      }
    },
  );

  it.each(["direction", "unassigned", "filtered"] as const)(
    "offers a direct recovery action only when the created task is filtered out (%s)",
    (mode) => {
      const task = mode === "unassigned" ? { ...taskFixture, direction_id: null } : taskFixture;
      show({ taskQuery: { data: { ...taskData, tasks: [task] } } });
      openAtlas();
      const input = screen.getByRole("textbox", { name: copy.findTaskOrDirection });
      if (mode === "filtered") {
        fireEvent.change(input, { target: { value: "unrelated search" } });
        expect(screen.getByText(copy.noResults)).toBeVisible();
        expect(screen.queryByRole("heading", { name: /No direction/ })).not.toBeInTheDocument();
      }
      expect(screen.queryByText(copy.createdHidden)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: messages.time.task.newTask }));
      fireEvent.click(screen.getByRole("button", { name: "Create in Repairs" }));
      if (mode === "filtered") {
        expect(input).toHaveValue("unrelated search");
        expect(screen.getByRole("status")).toHaveTextContent(copy.createdHidden);
        fireEvent.click(screen.getByRole("button", { name: copy.openTask }));
        const details = screen.getByRole("dialog", { name: "Task details" });
        expect(details).toHaveTextContent(`${project.id} / None`);
        fireEvent.click(within(details).getByRole("button", { name: messages.common.cancel }));
        fireEvent.click(screen.getAllByRole("button", { name: copy.clearSearch })[0]);
        expect(input).toHaveFocus();
      }
      expect(screen.queryByText(copy.createdHidden)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: task.title })).toBeVisible();
    },
  );

  it("keeps card counts and order consistent with deleted projects and closed directions", () => {
    const deletedAt = "2026-01-01T10:00:00Z";
    const closed = { ...project, id: "p2", number: 2, name: "Studio", status: "canceled" };
    const deleted = { ...project, id: "p3", number: 3, name: "Workshop", deleted_at: deletedAt };
    show({
      catalog: {
        projects: [closed, deleted, project],
        directions: [{ ...root, closed_at: deletedAt }, child],
      },
      taskQuery: { data: { ...taskData, tasks: [...taskData.tasks, taskFixture] } },
    });

    expect(screen.getByRole("heading", { name: "Projects 2" })).toBeVisible();
    const card = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    expect(card).toHaveTextContent("0 open directions · 1 open task");
    const toggle = screen.getByRole("button", { name: copy.closedProjects });
    fireEvent.click(toggle);
    const studio = screen.getByRole("button", { name: /Studio.*PRJ-2/ });
    const noProject = screen.getByRole("button", { name: "No project 1 open task" });
    const summaries = /^Atlas PRJ|^Studio PRJ|^No project/;
    expect(screen.getAllByRole("button", { name: summaries })).toEqual([card, studio, noProject]);
    expect(screen.queryByRole("button", { name: /Workshop.*PRJ-3/ })).not.toBeInTheDocument();
  });

  it("refreshes direction counts and task counts independently as their data changes", () => {
    const { setActive } = show({ taskQuery: { data: taskData } });
    const card = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    expect(card).toHaveTextContent("2 open directions · 1 open task");

    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({
      ...query,
      data: { ...query.data, directions: [root] },
    });
    setActive(true);
    expect(card).toHaveTextContent("1 open direction · 1 open task");

    const taskQuery = hooks.useTimeTasks.mock.results.at(-1)!.value;
    const updatedTaskQuery = { ...taskQuery, data: { ...taskData, tasks: [] } };
    hooks.useTimeTasks.mockReturnValue(updatedTaskQuery);
    setActive(true);
    expect(card).toHaveTextContent("1 open direction · 0 open tasks");

    hooks.useTimeTasks.mockReturnValue({ ...updatedTaskQuery, isError: true });
    setActive(true);
    expect(card).toHaveTextContent(copy.countError);
  });

  it("keeps the open project selected while the catalog query temporarily has no data", () => {
    const { setActive } = show();
    openAtlas();
    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({ ...query, isPending: true, data: undefined });
    setActive(true);
    expect(screen.getByRole("status")).toHaveTextContent(messages.common.loading);

    hooks.useTimeCatalog.mockReturnValue(query);
    setActive(true);
    expect(screen.getByRole("heading", { name: project.name })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: copy.findProject })).not.toBeInTheDocument();
  });

  it("uses the nearest previous visible project if there is no next card", async () => {
    const studio = { ...project, id: "p2", number: 2, name: "Studio" };
    const lab = { ...project, id: "p3", number: 3, name: "Lab" };
    const { setActive } = show({ catalog: { projects: [studio, project, lab] } });
    fireEvent.change(screen.getByRole("textbox", { name: copy.findProject }), {
      target: { value: "PRJ-" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Lab.*PRJ-3/ }));
    expect(screen.getByRole("heading", { name: lab.name })).toBeVisible();

    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({
      ...query,
      data: { ...query.data, projects: [studio, project] },
    });
    setActive(true);
    const previousCard = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    await waitFor(() => expect(previousCard).toHaveFocus());
  });

  it.each(["catalog", "goals"] as const)(
    "restores scroll and focus to the %s trash entry point",
    async (origin) => {
      const original = Object.getOwnPropertyDescriptor(document, "scrollingElement");
      const viewport = { scrollTop: 0 };
      Object.defineProperty(document, "scrollingElement", { configurable: true, value: viewport });
      try {
        const guard = vi.fn<(resume: () => void) => void>();
        const inlineTaskGuard = { current: guard };
        const { onOpenTrash, setActive } = show({ onShowTasks: vi.fn(), inlineTaskGuard });
        if (origin === "goals") {
          openAtlas();
          await waitFor(() =>
            expect(screen.getByRole("heading", { name: project.name })).toHaveFocus(),
          );
        }
        const name = origin === "goals" ? messages.time.trash.deletedGoals : copy.trash;
        viewport.scrollTop = 482;
        fireEvent.click(screen.getByRole("button", { name }));
        expect(guard).toHaveBeenCalledOnce();
        expect(onOpenTrash).not.toHaveBeenCalled();
        act(() => guard.mock.calls[0][0]());
        if (origin === "goals")
          expect(onOpenTrash).toHaveBeenCalledExactlyOnceWith(weekStart, "goal");
        else expect(onOpenTrash).toHaveBeenCalledExactlyOnceWith(weekStart);

        setActive(false);
        viewport.scrollTop = 12;
        setActive(true);
        const button = screen.getByRole("button", { name });
        await waitFor(() => expect(button).toHaveFocus());
        expect(viewport.scrollTop).toBe(482);
      } finally {
        if (original) Object.defineProperty(document, "scrollingElement", original);
        else Reflect.deleteProperty(document, "scrollingElement");
      }
    },
  );

  it("returns focus to the new goal button after canceling the form", async () => {
    const { user } = show();
    openAtlas();
    const create = screen.getByRole("button", { name: copy.newGoal });
    await user.click(create);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(create).toHaveFocus());
  });

  it("keeps catalog focus after successful creation without a returned project ID", async () => {
    const { user } = show();
    const create = screen.getByRole("button", { name: copy.newProject });
    await user.click(create);
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText(copy.projectName), "Draft");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(create).toHaveFocus();
  });

  it("restores the original catalog scroll when creation finishes in another tab", async () => {
    const original = Object.getOwnPropertyDescriptor(document, "scrollingElement");
    const viewport = { scrollTop: 437 };
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: viewport });
    try {
      const { user, mutateAsync, setActive } = show();
      const request = Promise.withResolvers<string>();
      mutateAsync.mockReturnValueOnce(request.promise);
      await user.click(screen.getByRole("button", { name: copy.newProject }));
      const dialog = within(screen.getByRole("dialog"));
      await user.type(dialog.getByLabelText(copy.projectName), "Studio");
      await user.click(dialog.getByRole("button", { name: "Create" }));
      setActive(false);
      viewport.scrollTop = 42;

      const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
      hooks.useTimeCatalog.mockReturnValue({
        ...query,
        data: {
          ...query.data,
          projects: [project, { ...project, id: "p2", number: 2, name: "Studio" }],
        },
      });
      await act(async () => request.resolve("p2"));
      setActive(true);
      await waitFor(() => expect(screen.getByRole("heading", { name: "Studio" })).toHaveFocus());
      expect(viewport.scrollTop).toBe(0);
      await user.click(screen.getByRole("button", { name: copy.back }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: copy.newProject })).toHaveFocus(),
      );
      expect(viewport.scrollTop).toBe(437);
    } finally {
      if (original) Object.defineProperty(document, "scrollingElement", original);
      else Reflect.deleteProperty(document, "scrollingElement");
    }
  });

  it("does not navigate on a project edit even if the mutation returns an ID", async () => {
    const studio = { ...project, id: "p2", number: 2, name: "Studio" };
    const { mutateAsync, user } = show({ catalog: { projects: [project, studio] } });
    mutateAsync.mockResolvedValueOnce(studio.id);
    openActions("Atlas");
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Save" }));
    const card = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    await waitFor(() => expect(card).toHaveFocus());
    expect(screen.getByRole("heading", { name: "Projects 2" })).toBeVisible();
  });

  it("keeps No project actionable without a destination handler", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "No project 0 open tasks" }));
    expect(screen.getByRole("heading", { name: "Projects 1" })).toBeVisible();
  });

  it("returns to the next catalog card when the project disappears while open", async () => {
    const studio = { ...project, id: "p2", number: 2, name: "Studio" };
    const { setActive } = show({ catalog: { projects: [project, studio] } });
    fireEvent.click(screen.getByRole("button", { name: /Atlas.*PRJ-1/ }));
    expect(screen.getByRole("heading", { name: project.name })).toBeVisible();
    setActive(false);
    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({
      ...query,
      data: {
        ...query.data,
        projects: [{ ...project, deleted_at: "2026-01-01T10:00:00Z" }, studio],
      },
    });

    setActive(true);
    expect(screen.queryByRole("heading", { name: project.name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Atlas.*PRJ-1/ })).not.toBeInTheDocument();
    const nextCard = screen.getByRole("button", { name: /Studio.*PRJ-2/ });
    await waitFor(() => expect(nextCard).toHaveFocus());
  });

  it("disables ordering during catalog search without losing project actions", () => {
    const studio = { ...project, id: "p2", number: 2, name: "Studio" };
    const { mutateAsync } = show({
      catalog: {
        projects: [studio, project],
        teams: [
          { project_id: studio.id, team_id: "t1" },
          { project_id: project.id, team_id: "t1" },
        ],
      },
    });
    const input = screen.getByRole("textbox", { name: copy.findProject });
    expect(
      screen.getAllByRole("listitem").map((row) => row.querySelector("button")?.textContent),
    ).toEqual([expect.stringContaining(studio.name), expect.stringContaining(project.name)]);
    fireEvent.change(input, { target: { value: " PRJ- " } });
    expect(
      screen
        .getByRole("button", { name: /Atlas.*PRJ-1/ })
        .closest("li")
        ?.querySelector("[draggable]"),
    ).toBeNull();
    openActions("Atlas");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Move up" })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: copy.clearSearch }));
    openActions("Atlas");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move up" }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "reorder",
      kind: "project",
      id: project.id,
      beforeId: studio.id,
      revision: project.revision,
    });
  });

  it("keeps search and restores the creation button after canceling a new project", async () => {
    const { user, mutateAsync } = show();
    const input = screen.getByRole("textbox", { name: copy.findProject });
    const button = screen.getByRole("button", { name: copy.newProject });
    fireEvent.change(input, { target: { value: "ATLAS" } });
    await user.click(button);
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Project name"), "Canceled draft");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(input).toHaveValue("ATLAS");
    expect(mutateAsync).not.toHaveBeenCalled();
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("opens the project and focuses the created task from a catalog card menu", async () => {
    const onShowTasks = vi.fn();
    show({
      onShowTasks,
      expandDirections: false,
      taskQuery: { data: taskData },
    });
    fireEvent.change(screen.getByRole("textbox", { name: copy.findProject }), {
      target: { value: "ATLAS" },
    });
    openActions("Atlas");
    fireEvent.click(screen.getByRole("menuitem", { name: messages.time.task.newTask }));
    const create = within(screen.getByRole("dialog", { name: "Create task" }));
    expect(create.getByText("p1 / None")).toBeVisible();
    fireEvent.click(create.getByRole("button", { name: "Create in Repairs" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: project.name })).toBeVisible();
    expect(screen.getByRole("button", { name: "Toggle Home" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Toggle Repairs" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const task = screen.getByRole("button", { name: taskFixture.title });
    await waitFor(() => expect(task).toHaveFocus());
    expect(onShowTasks).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: copy.back }));
    expect(screen.getByRole("textbox", { name: copy.findProject })).toHaveValue("ATLAS");
    const card = screen.getByRole("button", { name: /Atlas.*PRJ-1/ });
    await waitFor(() => expect(card).toHaveFocus());
  });

  it("cancels a pending focus restoration when the catalog becomes inactive", () => {
    const { setActive } = show();
    const schedule = vi.spyOn(window, "requestAnimationFrame");
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    try {
      openAtlas();
      const scheduled = schedule.mock.results.at(-1)?.value;
      expect(scheduled).toEqual(expect.any(Number));
      setActive(false);
      expect(cancel).toHaveBeenCalledWith(scheduled);
    } finally {
      schedule.mockRestore();
      cancel.mockRestore();
    }
  });

  it("resumes focus restoration after a query error interrupts the return", async () => {
    const { setActive } = show({ onShowTasks: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "No project 0 open tasks" }));
    setActive(false);
    setActive(true);

    const query = hooks.useTimeCatalog.mock.results.at(-1)!.value;
    hooks.useTimeCatalog.mockReturnValue({ ...query, isError: true });
    setActive(true);
    expect(screen.getByRole("alert")).toHaveTextContent(copy.loadError);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    hooks.useTimeCatalog.mockReturnValue(query);
    setActive(true);
    const card = screen.getByRole("button", { name: "No project 0 open tasks" });
    await waitFor(() => expect(card).toHaveFocus());
  });

  it("returns to the No project card and its previous scroll position after leaving the catalog", async () => {
    const original = Object.getOwnPropertyDescriptor(document, "scrollingElement");
    const viewport = { scrollTop: 437 };
    Object.defineProperty(document, "scrollingElement", { configurable: true, value: viewport });
    try {
      const onShowTasks = vi.fn();
      const { setActive } = show({ onShowTasks });
      fireEvent.change(screen.getByRole("textbox", { name: copy.findProject }), {
        target: { value: "no pr" },
      });
      fireEvent.click(screen.getByRole("button", { name: "No project 0 open tasks" }));
      expect(onShowTasks).toHaveBeenCalledExactlyOnceWith("", false);
      setActive(false);
      expect(screen.queryByRole("heading", { name: "Projects 1" })).not.toBeInTheDocument();

      viewport.scrollTop = 0;
      setActive(true);
      expect(screen.getByRole("textbox", { name: copy.findProject })).toHaveValue("no pr");
      const card = screen.getByRole("button", { name: "No project 0 open tasks" });
      const focus = vi.spyOn(card, "focus");
      await waitFor(() => expect(card).toHaveFocus());
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(viewport.scrollTop).toBe(437);
    } finally {
      if (original) Object.defineProperty(document, "scrollingElement", original);
      else Reflect.deleteProperty(document, "scrollingElement");
    }
  });
});
