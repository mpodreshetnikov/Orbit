import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeTaskError, type TimeTask, type TimeTaskDetail } from "@/hooks/use-time-tasks";
import { TimeTasks } from "./tasks";
import type { useTimeTaskBatch } from "@/hooks/use-time-task-batch";

const hooks = vi.hoisted(() => ({
  useTimeTasks: vi.fn(),
  useTimeTaskDetail: vi.fn(),
  useTimeTaskReference: vi.fn(),
  useTimeTaskMutation: vi.fn(),
  useTimeCatalog: vi.fn(),
}));
vi.mock("@/hooks/use-time-tasks", async (load) => {
  const actual = await load<typeof import("@/hooks/use-time-tasks")>();
  return {
    ...actual,
    useTimeTasks: hooks.useTimeTasks,
    useTimeTaskDetail: hooks.useTimeTaskDetail,
    useTimeTaskReference: hooks.useTimeTaskReference,
    useTimeTaskMutation: hooks.useTimeTaskMutation,
  };
});
vi.mock("@/hooks/use-time-catalog", async (load) => {
  const actual = await load<typeof import("@/hooks/use-time-catalog")>();
  return { ...actual, useTimeCatalog: hooks.useTimeCatalog };
});

const member = {
  id: "m1",
  display_name: "Ana",
  handle: "ana",
  kind: "human",
  status: "active",
  role: "owner",
};
const task: TimeTask = {
  id: "task-1",
  team_id: "team-1",
  number: 1,
  title: "Plan garden",
  state_id: "todo",
  project_id: "project-1",
  direction_id: "direction-1",
  parent_task_id: null,
  assignee_member_id: null,
  creator_member_id: "m1",
  delegate_member_id: null,
  priority: 2,
  estimate: 3,
  due_date: null,
  revision: 1,
  sort_order: 0,
  archived_at: null,
  completed_at: null,
  canceled_at: null,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
};
const todo = {
  id: "todo",
  team_id: "team-1",
  name: "Todo",
  type: "unstarted",
  color: "slate",
  position: 0,
  is_type_default: true,
};
const done = {
  id: "done",
  team_id: "team-1",
  name: "Done",
  type: "completed",
  color: "green",
  position: 1,
  is_type_default: true,
};
const detail: TimeTaskDetail = {
  id: task.id,
  title: task.title,
  description: "Prepare the beds",
  revision: task.revision,
  state_id: task.state_id,
  priority: task.priority,
  estimate: task.estimate,
  due_date: task.due_date,
  assignee_member_id: null,
};
const workspace = {
  workspace: { id: "workspace-1", name: "Family", time_zone: "UTC", mode: "family" },
  me: member,
  members: [member],
  teams: [{ id: "team-1", key: "HOME", name: "Home", color_index: 0, archived_at: null }],
  links: [{ member_id: "m1", team_id: "team-1", team_role: "team_admin" }],
  settings: {
    time_zone: "UTC",
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: "team-1",
  },
};

function show(batch?: ReturnType<typeof useTimeTaskBatch>, tasks = [task]) {
  const mutateAsync = vi.fn(
    async (action: { type: string; id?: string }) => action.id ?? "task-new",
  );
  hooks.useTimeTasks.mockReturnValue({
    data: {
      tasks,
      identifiers: [{ task_id: task.id, identifier: "HOME-1", is_current: true }],
      states: [todo, done],
      teams: [{ id: "team-1", estimate_unit: "points_linear", triage_enabled: false }],
    },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  });
  hooks.useTimeTaskDetail.mockReturnValue({
    data: detail,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  });
  hooks.useTimeTaskReference.mockReturnValue({ data: null, isFetching: false });
  hooks.useTimeTaskMutation.mockReturnValue({
    mutateAsync,
    reset: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  });
  hooks.useTimeCatalog.mockReturnValue({
    data: {
      projects: [
        { id: "project-1", name: "Orchard", number: 1, status: "started", deleted_at: null },
      ],
      directions: [
        {
          id: "direction-1",
          project_id: "project-1",
          parent_id: null,
          name: "Garden",
          closed_at: null,
          deleted_at: null,
        },
      ],
      goals: [],
      teams: [{ project_id: "project-1", team_id: "team-1" }],
    },
    isError: false,
    refetch: vi.fn(),
  });
  const tree = (data = workspace) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeTasks data={data as never} batch={batch} />
    </NextIntlClientProvider>
  );
  const { rerender } = render(tree());
  return {
    user: userEvent.setup(),
    mutateAsync,
    refresh: (data = workspace) => rerender(tree(data)),
  };
}

beforeEach(() => {
  hooks.useTimeTasks.mockReset();
  hooks.useTimeTaskDetail.mockReset();
  hooks.useTimeTaskReference.mockReset();
  hooks.useTimeTaskMutation.mockReset();
  hooks.useTimeCatalog.mockReset();
});

describe("Time tasks screen", () => {
  it("creates a task in the selected team and project, then shows the saved task notice", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: "New task" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Task title"), "Inspect orchard");
    await user.selectOptions(dialog.getByLabelText("Project"), "project-1");
    await user.selectOptions(dialog.getByLabelText("Direction"), "direction-1");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "create",
        teamId: "team-1",
        title: "Inspect orchard",
        fields: { project_id: "project-1", direction_id: "direction-1" },
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Task created.");
  });

  it("filters by title and shows the all-task view after a completed transition", async () => {
    const { user } = show();
    expect(screen.getByText("Plan garden")).toBeVisible();
    await user.type(screen.getByLabelText("Search by title or identifier"), "unknown");
    expect(screen.getByRole("status")).toHaveTextContent("No tasks match");
    await user.clear(screen.getByLabelText("Search by title or identifier"));
    await user.selectOptions(screen.getByLabelText("View"), "all");
    expect(screen.getByText("Plan garden")).toBeVisible();
  });

  it("edits task fields, changes status, and opens a subtask form with inherited context", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByText("Plan garden", { exact: true }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Edit" }));
    const title = dialog.getByLabelText("Task title");
    await user.clear(title);
    await user.type(title, "Plant the orchard");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "update",
      id: "task-1",
      revision: 1,
      patch: { title: "Plant the orchard" },
    });
    await user.selectOptions(dialog.getByLabelText("Status"), "done");
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "update",
      id: "task-1",
      revision: 1,
      patch: { state_id: "done" },
    });
    expect(dialog.getByRole("button", { name: "New subtask" })).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "New subtask" }));
    const subtask = within(screen.getByRole("dialog"));
    expect(subtask.getByText("Plan garden")).toBeVisible();
    expect(subtask.getByLabelText("Team")).toBeDisabled();
    expect(subtask.queryByLabelText("Project")).not.toBeInTheDocument();
    await user.type(subtask.getByLabelText("Task title"), "Buy seeds");
    await user.click(subtask.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "create",
        teamId: "team-1",
        title: "Buy seeds",
        fields: { parent_task_id: "task-1" },
      }),
    );
  });
});

function taskSnapshot(
  tasks: TimeTask[],
  options: { states?: (typeof todo)[]; teamId?: string; unit?: string } = {},
) {
  const query = {
    data: {
      tasks,
      identifiers: [],
      states: options.states ?? [todo, done],
      teams: [
        {
          id: options.teamId ?? "team-1",
          estimate_unit: options.unit ?? "points_linear",
          triage_enabled: false,
        },
      ],
    },
    isError: false,
    refetch: vi.fn(),
  };
  hooks.useTimeTasks.mockReturnValue(query);
  return query;
}

describe("Time task regressions", () => {
  it("keeps edited fields on a stale save and uses the latest revision on explicit retry", async () => {
    const { mutateAsync, refresh } = show();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    fireEvent.click(card.getByRole("button", { name: "Edit" }));
    fireEvent.change(card.getByLabelText("Description"), {
      target: { value: "My draft for the garden" },
    });
    fireEvent.change(card.getByLabelText("Priority"), { target: { value: "1" } });
    fireEvent.change(card.getByLabelText("Estimate"), { target: { value: "5" } });
    fireEvent.change(card.getByLabelText("Assignee"), { target: { value: member.id } });
    fireEvent.change(card.getByLabelText("Due date"), { target: { value: "2027-02-01" } });
    const localChanges = {
      description: "My draft for the garden",
      priority: 1,
      estimate: 5,
      assignee_member_id: member.id,
      due_date: "2027-02-01",
    };

    const conflict = new TimeTaskError("PT409");
    mutateAsync.mockRejectedValueOnce(conflict);
    await act(async () => fireEvent.click(card.getByRole("button", { name: "Save" })));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: localChanges,
    });
    hooks.useTimeTaskDetail.mockReturnValue({
      data: {
        ...detail,
        revision: 2,
        title: "Garden plan from another session",
        description: "Server notes",
      },
      isError: false,
    });
    const reset = vi.fn();
    hooks.useTimeTaskMutation.mockReturnValue({
      mutateAsync,
      reset,
      isError: true,
      error: conflict,
    });
    refresh();
    expect(card.getByRole("alert")).toHaveTextContent("Server notes");
    expect(card.getByLabelText("Description")).toHaveValue(localChanges.description);
    expect(card.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.click(card.getByRole("button", { name: "Keep my draft and use the latest version" }));
    expect(reset).toHaveBeenCalled();
    expect(card.getByLabelText("Task title")).toHaveValue("Garden plan from another session");
    expect(card.getByLabelText("Description")).toHaveValue(localChanges.description);
    await act(async () => fireEvent.click(card.getByRole("button", { name: "Save" })));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 2,
      patch: localChanges,
    });
    await waitFor(() => expect(card.getByRole("button", { name: "Edit" })).toBeVisible());
  });

  it("returns to the parent after saving a subtask and lets the child link back", async () => {
    const { user, mutateAsync, refresh } = show();
    await user.click(screen.getByText(task.title, { exact: true }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "New subtask" }),
    );
    const create = within(screen.getByRole("dialog"));
    await user.type(create.getByLabelText("Task title"), "Water the seedlings");
    await user.click(create.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ fields: { parent_task_id: task.id } }),
    );

    const child = {
      ...task,
      id: "task-new",
      number: 2,
      title: "Water the seedlings",
      parent_task_id: task.id,
    };
    taskSnapshot([task, child]);
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data:
        id === child.id
          ? { ...detail, id: child.id, title: child.title, description: null }
          : detail,
      isError: false,
    }));
    refresh();
    let card = within(screen.getByRole("dialog"));
    expect(card.getByRole("heading", { name: task.title })).toBeVisible();
    await user.click(card.getByRole("button", { name: /HOME-2.*Water the seedlings/ }));
    card = within(screen.getByRole("dialog"));
    expect(card.getByRole("heading", { name: child.title })).toBeVisible();
    expect(card.queryByRole("button", { name: "New subtask" })).not.toBeInTheDocument();
    await user.click(card.getByRole("button", { name: /Parent HOME-1.*Plan garden/ }));
    expect(
      within(screen.getByRole("dialog")).getByRole("heading", { name: task.title }),
    ).toBeVisible();
  });

  it("combines task filters and keeps an archived task readable without edit actions", async () => {
    const { user, refresh, mutateAsync } = show();
    const assigned = { ...task, assignee_member_id: member.id };
    const work = {
      ...task,
      id: "work-task",
      title: "Send report",
      team_id: "team-2",
      project_id: null,
      direction_id: null,
      state_id: "work-todo",
      due_date: "2000-01-01",
    };
    const archived = {
      ...task,
      id: "archived-task",
      number: 8,
      title: "Archived notes",
      state_id: done.id,
      archived_at: "2027-01-03T00:00:00Z",
    };
    taskSnapshot([assigned, work, archived], {
      states: [todo, done, { ...todo, id: "work-todo", team_id: "team-2" }],
    });
    refresh({
      ...workspace,
      teams: [
        ...workspace.teams,
        { ...workspace.teams[0], id: "team-2", key: "WORK", name: "Work" },
      ],
      links: [...workspace.links, { ...workspace.links[0], team_id: "team-2" }],
    });
    await user.selectOptions(screen.getByLabelText("Filter by team"), "team-2");
    await user.selectOptions(screen.getByLabelText("Group by"), "direction");
    await user.selectOptions(screen.getByLabelText("Sort by"), "due");
    expect(screen.getByRole("heading", { name: /^No direction/ })).toBeVisible();
    expect(screen.getByText(work.title)).toBeVisible();
    expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Filter by team"), "");

    await user.click(screen.getByRole("button", { name: /More filters/ }));
    await user.selectOptions(screen.getByLabelText("Filter by project"), "project-1");
    await user.selectOptions(screen.getByLabelText("Filter by direction"), "direction-1");
    await user.selectOptions(screen.getByLabelText("Filter by status"), todo.id);
    await user.selectOptions(screen.getByLabelText("Filter by assignee"), member.id);
    await user.selectOptions(screen.getByLabelText("Filter by priority"), "2");
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
    expect(screen.queryByText(work.title)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Filter by status"), "");
    await user.selectOptions(screen.getByLabelText("Filter by assignee"), "");
    await user.selectOptions(screen.getByLabelText("View"), "archive");
    expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Reopen ${archived.title}` })).toBeDisabled();
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, id: archived.id, title: archived.title, state_id: done.id },
      isError: false,
    });
    await user.click(screen.getByText(archived.title));
    const card = within(screen.getByRole("dialog"));
    expect(card.getByLabelText("Status")).toBeDisabled();
    expect(card.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(card.queryByRole("button", { name: "New subtask" })).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("keeps drafts read-only offline and hides cached tasks when access is revoked", async () => {
    const online = vi.spyOn(window.navigator, "onLine", "get");
    try {
      const { user, mutateAsync, refresh } = show();
      await user.click(screen.getByRole("button", { name: "New task" }));
      const form = within(screen.getByRole("dialog"));
      await user.type(form.getByLabelText("Task title"), "Offline draft");
      online.mockReturnValue(false);
      act(() => window.dispatchEvent(new Event("offline")));
      expect(form.getByRole("alert")).toHaveTextContent("You are offline");
      expect(form.getByRole("button", { name: "Create" })).toBeDisabled();
      expect(form.getByLabelText("Task title")).toHaveValue("Offline draft");
      await user.click(form.getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: "New task" })).toBeDisabled();
      await user.click(screen.getByText(task.title, { exact: true }));
      const card = within(screen.getByRole("dialog"));
      expect(card.getByLabelText("Status")).toBeDisabled();
      expect(card.getByRole("button", { name: "Edit" })).toBeDisabled();
      expect(mutateAsync).not.toHaveBeenCalled();

      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
      expect(card.getByRole("button", { name: "Edit" })).toBeEnabled();
      const cached = taskSnapshot([task]);
      hooks.useTimeTasks.mockReturnValue({
        ...cached,
        isError: true,
        error: new TimeTaskError("42501"),
      });
      refresh();
      expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Could not load tasks");
      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(cached.refetch).toHaveBeenCalledOnce();
    } finally {
      online.mockRestore();
    }
  });

  it("discards canceled or unchanged edits, rejects a bad estimate, and can reopen a completed task", async () => {
    const { user, mutateAsync, refresh } = show();
    taskSnapshot([task], { unit: "minutes" });
    refresh();
    await user.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    await user.click(card.getByRole("button", { name: "Edit" }));
    const estimate = card.getByLabelText("Estimate");
    await user.clear(estimate);
    await user.type(estimate, "0");
    expect(estimate).toBeInvalid();
    await user.click(card.getByRole("button", { name: "Save" }));
    expect(mutateAsync).not.toHaveBeenCalled();
    await user.click(card.getByRole("button", { name: "Cancel" }));
    expect(card.getByText("3 min")).toBeVisible();
    await user.click(card.getByRole("button", { name: "Edit" }));
    await user.click(card.getByRole("button", { name: "Save" }));
    expect(mutateAsync).not.toHaveBeenCalled();
    await user.click(card.getByRole("button", { name: "Close" }));

    const completed = {
      ...task,
      state_id: done.id,
      revision: 2,
      completed_at: "2027-01-03T00:00:00Z",
    };
    mutateAsync.mockImplementationOnce(async () => {
      taskSnapshot([completed], { unit: "minutes" });
      return task.id;
    });
    await user.click(screen.getByRole("button", { name: `Complete ${task.title}` }));
    expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All tasks" }));
    await user.click(screen.getByRole("button", { name: `Reopen ${task.title}` }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 2,
      patch: { state_id: todo.id },
    });
  });
});

it("applies one batch to a Shift-click range and offers one undo for partial success", async () => {
  const mutateAsync = vi
    .fn()
    .mockResolvedValueOnce({
      group_id: "batch-1",
      results: [
        { index: 0, status: "applied" },
        { index: 1, status: "failed", code: "stale_revision" },
        { index: 2, status: "applied" },
      ],
    })
    .mockResolvedValueOnce(undefined);
  const { refresh } = show({ mutateAsync, isPending: false } as never, [
    task,
    { ...task, id: "task-2", title: "Buy seedlings", revision: 7, number: 2, sort_order: 2 },
    { ...task, id: "task-3", title: "Water seedlings", number: 3, sort_order: 3 },
  ]);
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Plan garden" }));
  const previous = hooks.useTimeTasks();
  hooks.useTimeTasks.mockReturnValue({
    ...previous,
    data: {
      ...previous.data,
      tasks: previous.data.tasks.map((item: TimeTask) =>
        item.id === task.id ? { ...item, revision: 12 } : item,
      ),
    },
  });
  refresh();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Water seedlings" }), {
    shiftKey: true,
  });
  expect(screen.getByRole("checkbox", { name: "Select Buy seedlings" })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
  fireEvent.change(screen.getByLabelText("Action"), { target: { value: "priority" } });
  fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "1" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));

  expect(mutateAsync).toHaveBeenLastCalledWith({
    items: [
      { task_id: "task-1", revision: 1 },
      { task_id: "task-2", revision: 7 },
      { task_id: "task-3", revision: 1 },
    ],
    action: { type: "priority", priority: 1 },
  });
  expect(await screen.findByText("HOME-2 · Buy seedlings")).toBeVisible();
  expect(screen.getByText("2 changed · 0 unchanged · 1 failed")).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Undo" })));
  expect(mutateAsync).toHaveBeenLastCalledWith({ undo: "batch-1" });
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("uses the row menu to reorder siblings through the same atomic batch", async () => {
  const mutateAsync = vi.fn().mockResolvedValue({
    group_id: "sort-1",
    results: [
      { index: 0, status: "applied" },
      { index: 1, status: "applied" },
    ],
  });
  const { user } = show({ mutateAsync, isPending: false } as never, [
    task,
    { ...task, id: "task-2", title: "Buy seedlings", revision: 7, number: 2, sort_order: 2 },
    { ...task, id: "child", title: "Choose seeds", number: 3, parent_task_id: task.id },
  ]);

  await user.click(screen.getByRole("button", { name: "Actions for Buy seedlings" }));
  await user.click(screen.getByRole("menuitem", { name: "Move up" }));
  expect(await screen.findByText("2 changed · 0 unchanged · 0 failed")).toBeVisible();
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  expect(mutateAsync).toHaveBeenLastCalledWith({
    items: [
      { task_id: "task-2", revision: 7 },
      { task_id: "task-1", revision: 1 },
    ],
    action: {
      type: "reorder",
      team_id: "team-1",
      parent_task_id: null,
      project_id: "project-1",
      direction_id: "direction-1",
    },
  });
});

it("starts a phone reorder only after holding the grip", async () => {
  const mutateAsync = vi.fn().mockResolvedValue({
    group_id: "sort-touch",
    results: [
      { index: 0, status: "applied" },
      { index: 1, status: "applied" },
    ],
  });
  const { user } = show({ mutateAsync, isPending: false } as never, [
    task,
    { ...task, id: "task-2", title: "Buy seedlings", revision: 7, number: 2, sort_order: 2 },
  ]);
  await user.click(screen.getByRole("button", { name: "Reorder tasks" }));
  const grip = screen.getByRole("button", { name: "Drag to move Buy seedlings" });
  const target = screen.getByText("Plan garden").closest("li")!;
  vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 400, 40));
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
  const pointer = { pointerId: 7, pointerType: "touch", button: 0, clientX: 24, clientY: 110 };

  vi.useFakeTimers();
  try {
    fireEvent.pointerDown(grip, pointer);
    fireEvent.pointerUp(grip, pointer);
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getAllByText("Buy seedlings")).toHaveLength(1);

    fireEvent.pointerDown(grip, pointer);
    await act(async () => vi.advanceTimersByTime(350));
    expect(screen.getAllByText("Buy seedlings")).toHaveLength(2);
    await act(async () => fireEvent.pointerUp(grip, pointer));
    expect(screen.getAllByText("Buy seedlings")).toHaveLength(1);

    expect(mutateAsync).toHaveBeenLastCalledWith({
      items: [
        { task_id: "task-2", revision: 7 },
        { task_id: "task-1", revision: 1 },
      ],
      action: {
        type: "reorder",
        team_id: "team-1",
        project_id: "project-1",
        direction_id: "direction-1",
        parent_task_id: null,
      },
    });
  } finally {
    vi.useRealTimers();
    Reflect.deleteProperty(document, "elementFromPoint");
  }
});
