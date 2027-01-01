import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeCatalogError } from "@/hooks/use-time-catalog";
import { TimeTaskError, type TimeTask, type TimeTaskDetail } from "@/hooks/use-time-tasks";
import { TimeTasks } from "./tasks";
import * as dialogs from "./task-dialog";
import * as relations from "./task-relations";
import type { useTimeTaskBatch } from "@/hooks/use-time-task-batch";
import type { TaskFeatureData, TaskFeatures } from "@/hooks/use-time-task-features";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import type { TimeGoalPeriod } from "@/hooks/use-time-goals";

const hooks = vi.hoisted(() => ({
  useTimeTasks: vi.fn(),
  useTimeTaskDetail: vi.fn(),
  useTimeTaskReference: vi.fn(),
  useTimeTaskMutation: vi.fn(),
  useTimeCatalog: vi.fn(),
  useTimeGoalPeriods: vi.fn(),
  useTimeGoalActions: vi.fn(),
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
vi.mock("@/hooks/use-time-plans", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-plans")>()),
  useTimePlans: () => ({ data: [] }),
  useTimePlannerPreferences: () => ({ data: undefined }),
  useTimePlanMutation: () => ({}),
}));
vi.mock("@/hooks/use-time-recurrences", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-recurrences")>()),
  useTimeRecurringPlanTask: () => ({}),
  useTimeRecurrenceSeries: () => ({ data: [] }),
  useTimeRecurrenceMutation: () => ({ isPending: false }),
}));
vi.mock("@/hooks/use-time-goals", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-goals")>()),
  useTimeGoalPeriods: hooks.useTimeGoalPeriods,
  useTimeGoalActions: hooks.useTimeGoalActions,
}));

const taskText = messages.time.task;
const member: TimeWorkspace["me"] = {
  id: "m1",
  email: null,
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
const workspace: TimeWorkspace = {
  workspace: {
    id: "workspace-1",
    name: "Family",
    time_zone: "UTC",
    mode: "family",
    team_creation_policy: "admins",
  },
  me: member,
  members: [member],
  teams: [{ id: "team-1", key: "HOME", name: "Home", color_index: 0, archived_at: null }],
  links: [{ member_id: "m1", team_id: "team-1", team_role: "team_admin" }],
  settings: {
    member_id: "m1",
    time_zone: "UTC",
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: "team-1",
  },
  candidates: [],
};

function show(
  batch?: ReturnType<typeof useTimeTaskBatch>,
  tasks = [task],
  {
    initialWorkspace = workspace,
    ...props
  }: Omit<Partial<React.ComponentProps<typeof TimeTasks>>, "data" | "batch"> & {
    initialWorkspace?: typeof workspace;
  } = {},
) {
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
  const tree = (data = initialWorkspace) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeTasks data={data} batch={batch} {...props} />
    </NextIntlClientProvider>
  );
  const { rerender, unmount } = render(tree());
  return {
    user: userEvent.setup(),
    mutateAsync,
    unmount,
    refresh: (data = initialWorkspace) => rerender(tree(data)),
  };
}

function filterTrigger(label: string) {
  if (label === messages.time.task.view) {
    const views = screen.getByRole("group", { name: label });
    return (
      within(views).queryByRole("button", { pressed: true }) ??
      within(views).getByRole("combobox", { name: messages.time.task.moreViews })
    );
  }
  if (
    [messages.time.task.sort, messages.time.task.teamFilter].includes(label) &&
    !screen.queryByRole("combobox", { name: label })
  ) {
    fireEvent.click(screen.getByRole("button", { name: /^Filters(?: · \d+)?$/ }));
  }
  return screen.getByLabelText(label, { selector: "button" });
}

function openFilter(label: string) {
  const fieldLabel = label === messages.time.task.view ? messages.time.task.moreViews : label;
  let trigger = screen.queryByRole("combobox", { name: fieldLabel });
  if (!trigger) {
    fireEvent.click(screen.getByRole("button", { name: /^Filters(?: · \d+)?$/ }));
    trigger = screen.getByRole("combobox", { name: fieldLabel });
  }
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getByRole("listbox");
}

function selectFilter(label: string, option: string) {
  if (label === messages.time.task.view) {
    const button = within(screen.getByRole("group", { name: label })).queryByRole("button", {
      name: option,
    });
    if (button) {
      fireEvent.click(button);
      return;
    }
  }
  const listbox = openFilter(label);
  fireEvent.keyDown(within(listbox).getByRole("option", { name: option }), {
    key: "Enter",
  });
}

function filterOptions(label: string) {
  const listbox = openFilter(label);
  const options = within(listbox)
    .getAllByRole("option")
    .map((option) => option.textContent);
  fireEvent.keyDown(listbox, { key: "Escape" });
  return options;
}

function featureQuery(data: TaskFeatureData, isError = false): TaskFeatures["query"] {
  const result = { data, isError } satisfies Pick<TaskFeatures["query"], "data" | "isError">;
  return result as unknown as TaskFeatures["query"];
}

function featureMutation(
  mutateAsync = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>(),
): TaskFeatures["mutation"] {
  const result = {
    mutateAsync,
    reset: vi.fn<() => void>(),
    isPending: false,
    isError: false,
  } satisfies Pick<TaskFeatures["mutation"], "mutateAsync" | "reset" | "isPending" | "isError">;
  return result as unknown as TaskFeatures["mutation"];
}

beforeEach(() => {
  localStorage.removeItem("time.task-group:workspace-1:m1");
  hooks.useTimeTasks.mockReset();
  hooks.useTimeTaskDetail.mockReset();
  hooks.useTimeTaskReference.mockReset();
  hooks.useTimeTaskMutation.mockReset();
  hooks.useTimeCatalog.mockReset();
  hooks.useTimeGoalPeriods.mockReset().mockReturnValue({ data: [] });
  hooks.useTimeGoalActions.mockReset().mockReturnValue({ applyGoalAction: { isPending: false } });
});

afterEach(() => vi.useRealTimers());

describe("Time tasks screen", () => {
  it("opens the created task from the saved notice even while its detail is loading", async () => {
    const { refresh, mutateAsync } = show();
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Task title"), { target: { value: "Inspect orchard" } });
    fireEvent.change(dialog.getByLabelText("Project"), { target: { value: "project-1" } });
    fireEvent.change(dialog.getByLabelText("Direction"), { target: { value: "direction-1" } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Create" })));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "create",
        teamId: "team-1",
        title: "Inspect orchard",
        fields: { project_id: "project-1", direction_id: "direction-1" },
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("Task created.");

    const created = { ...task, id: "task-new", title: "Inspect orchard", number: 2 };
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      isPending: id === created.id,
    }));
    fireEvent.click(within(notice).getByRole("button", { name: "Open task" }));
    expect(
      within(screen.getByRole("dialog")).getByRole("heading", { name: "Loading..." }),
    ).toBeVisible();

    taskSnapshot([task, created]);
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data: id === created.id ? { ...detail, id, title: created.title } : undefined,
    }));
    refresh();
    const card = screen.getByRole("dialog", { name: created.title });
    expect(within(card).getByText("HOME-2", { exact: true })).toBeVisible();
    fireEvent.click(within(card).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Task created.")).not.toBeInTheDocument();
  });

  it("filters by title and shows the all-task view after a completed transition", async () => {
    const { user } = show();
    expect(screen.getByText("Plan garden")).toBeVisible();
    await user.type(screen.getByLabelText("Search tasks and projects"), "unknown");
    expect(screen.getByRole("status")).toHaveTextContent("No tasks match");
    await user.clear(screen.getByLabelText("Search tasks and projects"));
    selectFilter("View", "All tasks");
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
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Plan garden");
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

  function showTaskFilters() {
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
    return { user, work, archived, mutateAsync };
  }

  it("combines team, grouping and sorting filters and clears the team", () => {
    const { work } = showTaskFilters();
    selectFilter("Filter by team", "Work");
    selectFilter("Group by", "Direction");
    selectFilter("Sort by", "Due date");
    expect(screen.getByRole("heading", { name: /^No direction/ })).toBeVisible();
    expect(screen.getByText(work.title)).toBeVisible();
    expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
    selectFilter("Filter by team", "All teams");

    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  });

  it("combines task filters across projects, directions, statuses, assignees and priorities", () => {
    const { work } = showTaskFilters();
    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    selectFilter("Filter by project", "Orchard");
    selectFilter("Filter by direction", "Garden");
    selectFilter("Filter by status", "Todo · HOME");
    selectFilter("Filter by assignee", "Ana");
    selectFilter("Filter by priority", "High");
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
    expect(screen.queryByText(work.title)).not.toBeInTheDocument();
    selectFilter("Filter by status", "Any");
    selectFilter("Filter by assignee", "Any");
    expect(filterTrigger("Filter by status")).toHaveTextContent("Any");
    expect(filterTrigger("Filter by assignee")).toHaveTextContent("Any");
  });

  it("keeps an archived task readable without edit actions", async () => {
    const { user, archived, mutateAsync } = showTaskFilters();
    selectFilter("View", "Archive");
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
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    selectFilter("Filter by status", "Todo");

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
    const notice = within(screen.getByText(messages.time.task.closedNotice, { exact: true }));
    await user.click(notice.getByRole("button", { name: "All tasks" }));
    expect(filterTrigger("Filter by status")).toHaveTextContent("Any");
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

async function pointerDrop(
  source: string,
  destination: string,
  height: number,
  preview?: () => void,
) {
  const grip = screen.getByRole("button", { name: `Drag to move ${source}` });
  const destinationRow = screen.getByText(destination, { exact: true }).closest("li")!;
  const bounds = vi
    .spyOn(destinationRow, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 100, 400, 40));
  const hitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => destinationRow,
  });
  const pointer = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24 };
  try {
    fireEvent.pointerDown(grip, { ...pointer, clientY: 200 });
    fireEvent.pointerMove(grip, { ...pointer, clientY: 100 + height });
    preview?.();
    await act(async () => fireEvent.pointerUp(grip, { ...pointer, clientY: 100 + height }));
  } finally {
    if (hitTest) Object.defineProperty(document, "elementFromPoint", hitTest);
    else Reflect.deleteProperty(document, "elementFromPoint");
    bounds.mockRestore();
  }
}

it("confirms a pointer move to an ungrouped project before saving", async () => {
  const target = {
    ...task,
    id: "destination",
    number: 2,
    title: "Prepare berries",
    project_id: "berries",
    direction_id: null,
  };
  const batch = vi.fn().mockResolvedValue({
    group_id: "drop-move",
    results: [{ index: 0, status: "applied" }],
  });
  const { refresh, mutateAsync } = show({ mutateAsync: batch, isPending: false } as never, [
    task,
    target,
  ]);
  const catalog = hooks.useTimeCatalog();
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    data: {
      ...catalog.data,
      projects: [
        ...catalog.data.projects,
        { ...catalog.data.projects[0], id: "berries", number: 2, name: "Berries" },
      ],
      teams: [...catalog.data.teams, { project_id: "berries", team_id: task.team_id }],
    },
  });
  refresh();

  await pointerDrop(task.title, target.title, 36);

  const dialog = within(screen.getByRole("dialog", { name: "Move to Berries" }));
  expect(dialog.getByText(task.title, { exact: true })).toBeVisible();
  expect(mutateAsync).not.toHaveBeenCalled();
  expect(batch).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Apply" })));
  expect(batch).toHaveBeenCalledExactlyOnceWith({
    items: [{ task_id: task.id, revision: task.revision }],
    action: { type: "move", project_id: "berries", direction_id: null },
  });
  expect(await screen.findByText("1 changed · 0 unchanged · 0 failed")).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it.each([
  { zone: "before", height: 4, offset: "2px", order: ["source", "task-1", "middle"] },
  { zone: "after", height: 36, offset: "-2px", order: ["source", "middle"] },
])(
  "shows the insertion line $zone the whole task family",
  async ({ zone, height, offset, order }) => {
    const child = {
      ...task,
      id: "child",
      number: 2,
      title: "Choose seedlings",
      parent_task_id: task.id,
    };
    const grandchild = {
      ...task,
      id: "grandchild",
      number: 3,
      title: "Check the seed packet",
      parent_task_id: child.id,
    };
    const sibling = { ...task, id: "middle", number: 4, title: "Water trees", sort_order: 10 };
    const source = {
      ...task,
      id: "source",
      number: 5,
      title: "Refill pond",
      sort_order: 20,
      revision: 6,
    };
    const rows = [task, child, grandchild, sibling, source];
    const batch = vi.fn().mockResolvedValue({
      group_id: "sort-family",
      results: order.map((_, index) => ({ index, status: "applied" })),
    });
    show({ mutateAsync: batch, isPending: false } as never, rows, {
      features: {
        query: featureQuery({ labels: [], assignments: [], relations: [] }),
        mutation: featureMutation(),
      },
    });
    const marked = (zone === "before" ? task : grandchild).id;
    const rowElements = rows.map(
      (row) => [row.id, screen.getByText(row.title, { exact: true }).closest("li")!] as const,
    );

    await pointerDrop(source.title, task.title, height, () => {
      for (const [id, row] of rowElements) {
        expect(row.style.boxShadow).toBe(
          id === marked ? `inset 0 ${offset} hsl(var(--primary))` : "",
        );
      }
    });

    expect(batch).toHaveBeenCalledExactlyOnceWith({
      items: order.map((id) => ({ task_id: id, revision: id === source.id ? 6 : 1 })),
      action: {
        type: "reorder",
        team_id: task.team_id,
        project_id: task.project_id,
        direction_id: task.direction_id,
        parent_task_id: null,
      },
    });
    expect(rowElements.map(([, row]) => row.style.boxShadow)).toEqual(["", "", "", "", ""]);
  },
);

it("rejects drops onto a closed direction and onto the source itself", async () => {
  const closed = {
    ...task,
    id: "closed-direction-task",
    number: 2,
    title: "Closed orchard",
    direction_id: "closed-direction",
  };
  const batch = vi.fn();
  const { refresh, mutateAsync } = show(
    { mutateAsync: batch, isPending: false } as never,
    [task, closed],
    {
      features: {
        query: featureQuery({ labels: [], assignments: [], relations: [] }),
        mutation: featureMutation(),
      },
    },
  );
  const catalog = hooks.useTimeCatalog();
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    data: {
      ...catalog.data,
      directions: [
        ...catalog.data.directions,
        {
          ...catalog.data.directions[0],
          id: closed.direction_id,
          name: "Closed",
          closed_at: "2027-01-03",
        },
      ],
    },
  });
  refresh();

  expect(screen.getByText(closed.title, { exact: true })).toBeVisible();
  expect(screen.queryByRole("button", { name: `Drag to move ${closed.title}` })).toBeNull();
  await pointerDrop(task.title, closed.title, 20);
  await pointerDrop(task.title, task.title, 20);

  expect(mutateAsync).not.toHaveBeenCalled();
  expect(batch).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps manual order within each visible group until the tasks share a group", async () => {
  const started = { ...todo, id: "started", name: "Under way", type: "started", position: 1 };
  const source = {
    ...task,
    id: "started-task",
    number: 2,
    title: "Plant a row of pears",
    sort_order: 2,
    state_id: started.id,
    revision: 6,
  };
  const batch = vi.fn().mockResolvedValue({
    group_id: "grouped-sort",
    results: [
      { index: 0, status: "applied" },
      { index: 1, status: "applied" },
    ],
  });
  const { refresh, mutateAsync } = show({ mutateAsync: batch, isPending: false } as never, [
    task,
    source,
  ]);
  taskSnapshot([task, source], { states: [todo, done, started] });
  refresh();
  selectFilter("Group by", "Status");
  expect(screen.getByRole("heading", { name: /Under way/ })).toHaveTextContent("1");
  await pointerDrop(source.title, task.title, 4);
  expect(batch).not.toHaveBeenCalled();
  expect(mutateAsync).not.toHaveBeenCalled();

  selectFilter("Group by", "None");
  await pointerDrop(source.title, task.title, 4);
  expect(batch).toHaveBeenCalledExactlyOnceWith({
    items: [
      { task_id: source.id, revision: 6 },
      { task_id: task.id, revision: 1 },
    ],
    action: {
      type: "reorder",
      team_id: task.team_id,
      project_id: task.project_id,
      direction_id: task.direction_id,
      parent_task_id: null,
    },
  });
  expect(screen.getByRole("status")).toHaveTextContent("2 changed · 0 unchanged · 0 failed");
});

it("limits archived selections to restoration or trash and clears the selection when changing views", () => {
  const archived = {
    ...task,
    id: "archived",
    number: 2,
    title: "Collect apples",
    state_id: done.id,
    archived_at: "2027-01-03T00:00:00Z",
  };
  show({ mutateAsync: vi.fn(), isPending: false } as never, [task, archived]);
  selectFilter("View", "Archive");
  const selection = () => screen.getByRole("checkbox", { name: `Select ${archived.title}` });
  fireEvent.click(selection());
  fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
  const bulkDialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
  const action = bulkDialog.getByLabelText("Action");
  expect(
    within(action)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Choose an action", "Restore from archive", "Move to Trash"]);
  fireEvent.click(bulkDialog.getByRole("button", { name: "Cancel" }));
  expect(selection()).toBeChecked();
  selectFilter("View", "Active");
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  selectFilter("View", "Archive");
  expect(selection()).not.toBeChecked();
});

it.each([
  ["Move…", "Change project", "Apply", { type: "move", project_id: null, direction_id: null }],
  ["Move to Trash", "Move to Trash", "Move to Trash", { type: "trash", keep_children: true }],
] as const)("opens the root task's %s form", async (item, title, apply, action) => {
  const child = {
    ...task,
    id: "child",
    number: 2,
    title: "Order trees",
    parent_task_id: task.id,
  };
  const batch = vi.fn().mockResolvedValue({
    group_id: "row-batch",
    results: [{ index: 0, status: "applied" }],
  });
  show({ mutateAsync: batch, isPending: false } as never, [task, child], {
    features: {
      query: featureQuery({ labels: [], assignments: [], relations: [] }),
      mutation: featureMutation(),
    },
  });
  fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${task.title}` }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
  const dialog = within(screen.getByRole("dialog", { name: title }));
  expect(dialog.getByText(task.title, { exact: true })).toBeVisible();
  if (action.type === "move") {
    fireEvent.change(dialog.getByLabelText("Project"), { target: { value: "none" } });
  } else {
    const family = dialog.getByLabelText("Subtasks");
    expect(family).toHaveDisplayValue("Move subtasks to Trash with their parent");
    fireEvent.change(family, { target: { value: "keep" } });
  }
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: apply })));
  expect(batch).toHaveBeenCalledExactlyOnceWith({
    items: [{ task_id: task.id, revision: task.revision }],
    action,
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

describe("Task screen boundaries", () => {
  it("renames in place with F2 and opens the next task draft on Enter", async () => {
    const { mutateAsync } = show();
    const title = screen.getByRole("button", { name: `HOME-1 ${task.title}` });
    fireEvent.keyDown(title, { key: "F2" });
    const draft = screen.getByRole("textbox", { name: taskText.title });
    fireEvent.change(draft, { target: { value: "Prepare the orchard" } });
    await act(async () => fireEvent.keyDown(draft, { key: "Enter" }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: { title: "Prepare the orchard" },
    });
    const next = screen.getByRole("textbox", { name: taskText.newTask });
    expect(next).toHaveValue("");
    fireEvent.keyDown(next, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: taskText.newTask })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks before discarding a changed row and opens the project path independently", () => {
    const onOpenProjectPath = vi.fn();
    const { mutateAsync } = show(undefined, [task], { onOpenProjectPath });
    fireEvent.keyDown(screen.getByRole("button", { name: `HOME-1 ${task.title}` }), { key: "F2" });
    fireEvent.change(screen.getByRole("textbox", { name: taskText.title }), {
      target: { value: "Unsaved title" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Orchard / Garden" }));
    const prompt = screen.getByRole("dialog", { name: taskText.inlineUnsaved });
    expect(onOpenProjectPath).not.toHaveBeenCalled();
    fireEvent.click(within(prompt).getByRole("button", { name: taskText.discardInline }));
    expect(onOpenProjectPath).toHaveBeenCalledExactlyOnceWith(task.project_id, task.direction_id);
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("switches to Done, filters due dates, and remembers grouping across mounts", () => {
    const finished = {
      ...task,
      id: "finished",
      title: "Finished project task",
      state_id: done.id,
      due_date: "2027-01-03",
    };
    const undated = {
      ...finished,
      id: "undated",
      title: "Finished task without a date",
      due_date: null,
    };
    const { unmount } = show(undefined, [task, finished, undated]);
    expect(screen.getByLabelText("1 matching task")).toBeVisible();
    expect(filterTrigger("Group by")).toHaveTextContent("Project");
    selectFilter("View", "Done");
    expect(screen.getByLabelText("2 matching tasks")).toBeVisible();
    expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
    selectFilter("Group by", "Direction");
    selectFilter("Due date", "No due date");
    expect(screen.getByText(undated.title, { exact: true })).toBeVisible();
    expect(screen.queryByText(finished.title, { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filters · 1" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText(finished.title, { exact: true })).toBeVisible();
    expect(filterTrigger("View")).toHaveTextContent("Done");
    unmount();
    show(undefined, [task, finished, undated]);
    expect(filterTrigger("Group by")).toHaveTextContent("Direction");
  });

  it("finds a legacy task reference outside the active view and opens that exact record", () => {
    const archived = {
      ...task,
      id: "archive-reference",
      title: "Previous yard plan",
      state_id: done.id,
      archived_at: "2027-01-03T00:00:00Z",
    };
    const { refresh } = show(undefined, [task, archived]);
    hooks.useTimeTaskReference.mockReturnValue({ data: null, isFetching: true });
    const search = screen.getByRole("searchbox", { name: "Search tasks and projects" });
    fireEvent.change(search, { target: { value: "former-team-42" } });
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();

    hooks.useTimeTaskReference.mockReturnValue({ data: archived.id, isFetching: false });
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data:
        id === archived.id
          ? {
              ...detail,
              id,
              title: archived.title,
              state_id: done.id,
              description: "Notes from the archived task",
            }
          : undefined,
    }));
    refresh();
    expect(filterTrigger("View")).toHaveTextContent("Active");
    expect(screen.getByLabelText("0 matching tasks")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open by ID" }));
    const card = within(screen.getByRole("dialog"));
    expect(card.getByRole("heading", { name: archived.title })).toBeVisible();
    expect(card.getByText("Notes from the archived task")).toBeVisible();
    expect(card.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(hooks.useTimeTaskDetail).toHaveBeenLastCalledWith("workspace-1", archived.id);
  });

  it("hides denied cached task details and retries them without clearing the selected task", () => {
    const { refresh } = show();
    const refetch = vi.fn();
    hooks.useTimeTaskDetail.mockReturnValue({
      data: detail,
      isError: true,
      error: new TimeTaskError("42501"),
      refetch,
    });
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const denied = within(screen.getByRole("dialog"));
    expect(denied.getByRole("heading", { name: "This task is unavailable." })).toBeVisible();
    expect(denied.queryByText("Prepare the beds")).not.toBeInTheDocument();
    fireEvent.click(denied.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
    hooks.useTimeTaskDetail.mockReturnValue({ data: detail, isError: false });
    refresh();
    expect(
      within(screen.getByRole("dialog")).getByRole("heading", { name: task.title }),
    ).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText("Prepare the beds")).toBeVisible();
  });

  it("keeps cached tasks during a transient read failure and retries tasks and catalog together", () => {
    const { refresh } = show();
    const refetchTasks = vi.fn();
    const refetchCatalog = vi.fn();
    const loadedTasks = hooks.useTimeTasks();
    const loadedCatalog = hooks.useTimeCatalog();
    hooks.useTimeTasks.mockReturnValue({
      ...loadedTasks,
      isError: true,
      error: new TimeTaskError("503"),
      refetch: refetchTasks,
    });
    hooks.useTimeCatalog.mockReturnValue({ ...loadedCatalog, refetch: refetchCatalog });
    refresh();
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
    const problem = within(screen.getByRole("alert"));
    fireEvent.click(problem.getByRole("button", { name: "Retry" }));
    expect(refetchTasks).toHaveBeenCalledOnce();
    expect(refetchCatalog).toHaveBeenCalledOnce();
    hooks.useTimeTasks.mockReturnValue(loadedTasks);
    refresh();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  });

  it("opens a project deep link with both project and direction prefilled", () => {
    const second = {
      ...task,
      id: "outside",
      title: "Other reminder",
      project_id: null,
      direction_id: null,
    };
    show(undefined, [task, second], {
      projectContext: { id: "project-1", directionId: "direction-1", create: true },
    });
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    expect(form.getByLabelText("Project")).toHaveDisplayValue("Orchard");
    expect(form.getByLabelText("Direction")).toHaveDisplayValue("Garden");
    fireEvent.click(form.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
    expect(screen.queryByText(second.title, { exact: true })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Orchard.*Clear project filter/ }));
    expect(screen.getByText(second.title, { exact: true })).toBeVisible();
  });

  it("applies bulk actions only to visible selected tasks and clears selection on search and save", async () => {
    const batch = vi.fn().mockResolvedValue({
      group_id: "batch",
      results: [{ index: 0, status: "applied" }],
    });
    const other = { ...task, id: "unseen", title: "Buy seedlings", revision: 4, number: 2 };
    show({ mutateAsync: batch, isPending: false } as never, [task, other]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Plan garden" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Buy seedlings" }));
    expect(screen.getByText("2 tasks selected")).toBeVisible();
    const search = screen.getByRole("searchbox", { name: "Search tasks and projects" });
    fireEvent.change(search, { target: { value: "Plan garden" } });
    expect(
      screen.queryByRole("checkbox", { name: "Select Buy seedlings" }),
    ).not.toBeInTheDocument();
    const selectVisible = screen.getByRole("checkbox", { name: "Select Plan garden" });
    expect(selectVisible).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Bulk edit" })).not.toBeInTheDocument();
    fireEvent.click(selectVisible);
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "priority" } });
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    });
    expect(batch).toHaveBeenCalledExactlyOnceWith({
      items: [{ task_id: task.id, revision: task.revision }],
      action: { type: "priority", priority: 1 },
    });
    expect(screen.getByText("1 changed · 0 unchanged · 0 failed")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Select Plan garden" })).not.toBeChecked();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("checkbox", { name: "Select Buy seedlings" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Plan garden" })).not.toBeChecked();
  });

  it("keeps visible tasks read-only for guests, agents, and archived teams", () => {
    const guest = { ...workspace, me: { ...workspace.me, role: "guest" } };
    const { refresh, mutateAsync } = show(undefined, [task], {
      initialWorkspace: guest,
      planning: true,
    });
    const assertReadOnly = () => {
      expect(screen.queryByRole("button", { name: "New task" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Complete Plan garden" })).toBeDisabled();
      fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan garden" }), {
        key: "Enter",
      });
      const menu = within(screen.getByRole("menu"));
      expect(menu.getAllByRole("menuitem").map(({ textContent }) => textContent)).toEqual([
        "Open task",
      ]);
      fireEvent.click(menu.getByRole("menuitem", { name: "Open task" }));
      const card = within(screen.getByRole("dialog", { name: task.title }));
      expect(card.getByText("Prepare the beds")).toBeVisible();
      expect(card.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      fireEvent.click(card.getByRole("button", { name: "Close" }));
    };
    assertReadOnly();
    refresh({ ...workspace, me: { ...workspace.me, kind: "agent" } });
    assertReadOnly();
    refresh({
      ...workspace,
      teams: workspace.teams.map((team) => ({ ...team, archived_at: "2027-01-03T00:00:00Z" })),
    });
    assertReadOnly();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("opens the real planner with the task, local date, and minute estimate already selected", () => {
    vi.setSystemTime(new Date("2027-01-02T18:00:00Z"));
    const planned = { ...task, estimate: 90 };
    const completed = {
      ...task,
      id: "done-task",
      title: "Closed task",
      state_id: done.id,
      completed_at: "2027-01-01",
    };
    const { refresh } = show(undefined, [planned, completed], {
      planning: true,
      initialWorkspace: {
        ...workspace,
        settings: { ...workspace.settings, time_zone: "Asia/Tokyo" },
      },
    });
    const plannedSnapshot = taskSnapshot([planned, completed], { unit: "minutes" });
    hooks.useTimeTasks.mockReturnValue({
      ...plannedSnapshot,
      data: {
        ...plannedSnapshot.data,
        identifiers: [{ task_id: planned.id, identifier: "HOME-1", is_current: true }],
      },
    });
    refresh();
    selectFilter("View", "All tasks");
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Closed task" }), {
      key: "Enter",
    });
    const closedMenu = screen.getByRole("menu");
    expect(
      within(closedMenu)
        .getAllByRole("menuitem")
        .map(({ textContent }) => textContent),
    ).toEqual(["Open task", "Edit"]);
    fireEvent.keyDown(closedMenu, { key: "Escape" });
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan garden" }), {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Schedule" }));
    const editor = within(screen.getByRole("dialog", { name: "Add slot" }));
    expect(editor.getByLabelText("Date", { exact: true })).toHaveValue("2027-01-03");
    expect(editor.getByLabelText("Estimate in minutes")).toHaveValue(90);
    expect(editor.getByText("HOME-1 · Plan garden")).toBeVisible();
  });
});

describe("Current task permissions and transitions", () => {
  it("uses a newer detail's placement to make a task read-only when its team changed", () => {
    const { refresh, mutateAsync } = show();
    const archivedTeam = {
      ...workspace.teams[0],
      id: "archive",
      name: "Archive",
      archived_at: "2027-01-03",
    };
    hooks.useTimeTaskDetail.mockReturnValue({
      data: {
        ...detail,
        revision: 3,
        title: "Moved garden plan",
        team_id: archivedTeam.id,
        project_id: null,
        direction_id: null,
      },
      isError: false,
    });
    refresh({
      ...workspace,
      teams: [...workspace.teams, archivedTeam],
      links: [...workspace.links, { ...workspace.links[0], team_id: archivedTeam.id }],
    });
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    expect(card.getByRole("heading", { name: "Moved garden plan" })).toBeVisible();
    expect(card.getByText("Archive · No project")).toBeVisible();
    expect(card.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(card.getByLabelText("Status")).toBeDisabled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("requires confirmation only for active blockers and offers undo after the completed transition", async () => {
    const activeBlocker = { ...task, id: "active-blocker", number: 2, title: "Await approval" };
    const closedBlocker = {
      ...task,
      id: "closed-blocker",
      number: 3,
      title: "Approval received",
      state_id: done.id,
      completed_at: "2027-01-02",
    };
    const featuresMutation = vi
      .fn<TaskFeatures["mutation"]["mutateAsync"]>()
      .mockResolvedValueOnce("completion")
      .mockRejectedValueOnce(new TimeTaskError("PT409"))
      .mockResolvedValueOnce(null);
    const features: TaskFeatures = {
      query: featureQuery({
        labels: [],
        assignments: [],
        relations: [
          { id: "one", task_id: activeBlocker.id, related_task_id: task.id, type: "blocks" },
          { id: "two", task_id: closedBlocker.id, related_task_id: task.id, type: "blocks" },
        ],
      }),
      mutation: featureMutation(featuresMutation),
    };
    show(undefined, [task, activeBlocker, closedBlocker], { features });
    expect(screen.getByText("Task is blocked")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Complete Plan garden" }));
    const warning = within(screen.getByRole("dialog", { name: "Task is blocked" }));
    expect(warning.getByText(/Await approval/)).toBeVisible();
    expect(warning.queryByText(/Approval received/)).not.toBeInTheDocument();
    expect(featuresMutation).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(warning.getByRole("button", { name: "Continue" }));
    });
    expect(featuresMutation).toHaveBeenLastCalledWith({
      type: "complete",
      taskId: task.id,
      revision: task.revision,
      stateId: done.id,
      mode: undefined,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Task status saved.")).toBeVisible();
    const closedNotice = "Task closed. It remains in All tasks.";
    expect(screen.getByText(closedNotice)).toBeVisible();
    const undo = screen.getByRole("button", { name: "Undo" });
    const network = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => window.dispatchEvent(new Event("offline")));
      expect(undo).toBeDisabled();
      fireEvent.click(undo);
      expect(featuresMutation).toHaveBeenCalledTimes(1);
    } finally {
      network.mockRestore();
      act(() => window.dispatchEvent(new Event("online")));
    }
    await act(async () => fireEvent.click(undo));
    expect(undo).toBeEnabled();
    expect(screen.getByText(closedNotice)).toBeVisible();
    expect(featuresMutation).toHaveBeenNthCalledWith(2, {
      type: "undoCompletion",
      completionId: "completion",
    });
    await act(async () => fireEvent.click(undo));
    expect(featuresMutation).toHaveBeenNthCalledWith(3, {
      type: "undoCompletion",
      completionId: "completion",
    });
    expect(screen.queryByText("Task status saved.")).not.toBeInTheDocument();
    expect(screen.queryByText(closedNotice)).not.toBeInTheDocument();
  });
});

it("filters by active labels and stops offering workflow changes when related data cannot load", () => {
  const other = { ...task, id: "unlabeled", title: "Sort tools", number: 2 };
  const label = {
    id: "weekend",
    name: "Weekend work",
    team_id: null,
    archived_at: null,
    is_group: false,
    parent_label_id: null,
    color: "blue",
    revision: 1,
  };
  const featureData: TaskFeatureData = {
    labels: [
      label,
      {
        ...label,
        id: "old-group",
        name: "Former group",
        is_group: true,
        archived_at: "2027-01-03",
      },
      { ...label, id: "child", name: "Hidden label", parent_label_id: "old-group" },
    ],
    assignments: [
      { task_id: task.id, label_id: "weekend" },
      { task_id: other.id, label_id: "child" },
    ],
    relations: [],
  };
  const features: TaskFeatures = {
    query: featureQuery(featureData),
    mutation: featureMutation(),
  };
  const { refresh } = show(undefined, [task, other], { features });
  expect(screen.queryByText("Hidden label")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  expect(filterOptions("Filter by label")).toEqual(["Any", "Weekend work · Workspace"]);
  selectFilter("Filter by label", "Weekend work · Workspace");
  expect(screen.getByRole("button", { name: "Filters · 1" })).toBeVisible();
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  expect(screen.queryByText(other.title, { exact: true })).not.toBeInTheDocument();

  features.query = featureQuery(featureData, true);
  refresh();
  expect(screen.getByText(other.title, { exact: true })).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Filter by label" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Filters" })).toBeVisible();
  expect(screen.getByLabelText("Complete Plan garden")).toBeDisabled();
  expect(screen.getByText("Could not load labels and task relations.")).toBeVisible();
});

describe("closing a task family", () => {
  const child = {
    ...task,
    id: "child",
    number: 2,
    title: "Plant apple tree",
    parent_task_id: task.id,
  };
  const closed = {
    ...child,
    id: "closed-child",
    number: 3,
    title: "Order stakes",
    state_id: done.id,
    completed_at: "2027-01-02",
  };
  const archived = {
    ...child,
    id: "archived-child",
    number: 4,
    title: "Buy spare pots",
    archived_at: "2027-01-02",
  };
  const canceled = { ...done, id: "canceled", name: "Canceled", type: "canceled" };
  const alternateDone = { ...done, id: "verified", name: "Verified", is_type_default: false };
  const blocker = { ...task, id: "blocker", number: 5, title: "Get planning permission" };

  function showFamily(policy?: "ask" | "cascade" | "none", blocked = false) {
    const mutate = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
    const features: TaskFeatures = {
      query: featureQuery({
        labels: [],
        assignments: [],
        relations: blocked
          ? [task, child].map((item) => ({
              id: `blocks-${item.id}`,
              task_id: blocker.id,
              related_task_id: item.id,
              type: "blocks" as const,
            }))
          : [],
      }),
      mutation: featureMutation(mutate),
    };
    const screenView = show(undefined, [task, child, closed, archived, blocker], { features });
    const query = hooks.useTimeTasks.mock.results.at(-1)?.value;
    hooks.useTimeTasks.mockReturnValue({
      ...query,
      data: {
        ...query.data,
        states: [todo, done, canceled, alternateDone],
        teams: [{ ...query.data.teams[0], subtask_close_policy: policy }],
      },
    });
    screenView.refresh();
    return { ...screenView, features, mutate };
  }

  it.each([
    ["Only the parent", "parent"],
    ["Complete all", "all"],
  ])("completes using the family choice %s", async (label, mode) => {
    const { features, mutate, mutateAsync } = showFamily(undefined, true);
    expect(screen.getByText("1/2 subtasks closed")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Complete Plan garden" }));
    const dialog = within(screen.getByRole("dialog", { name: "Complete parent task" }));
    expect(dialog.getByText("This task has 1 open subtask.")).toBeVisible();
    expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "HOME-5 · Get planning permission",
    ]);
    expect(features.mutation.reset).toHaveBeenCalledOnce();
    expect(mutate).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: label })));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: 1,
      stateId: done.id,
      mode,
    });
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Task closed. It remains in All tasks.")).toBeVisible();
    expect(screen.queryByText("Task status saved.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("warns about a blocker on a descendant under cascade policy", async () => {
    const { features, mutate, refresh } = showFamily("cascade", true);
    features.query = featureQuery({
      ...features.query.data!,
      relations: features.query.data!.relations.filter(
        (relation) => relation.related_task_id === child.id,
      ),
    });
    refresh();
    fireEvent.click(screen.getByRole("button", { name: "Complete Plan garden" }));
    const dialog = within(screen.getByRole("dialog", { name: "Task is blocked" }));
    expect(dialog.getByRole("listitem")).toHaveTextContent("Get planning permission");
    expect(dialog.queryByText("This task has 1 open subtask.")).not.toBeInTheDocument();
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Continue" })));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: 1,
      stateId: done.id,
      mode: undefined,
    });
  });

  it("cancels the family using the latest detail revision", async () => {
    const { mutate, mutateAsync, refresh } = showFamily("ask", true);
    hooks.useTimeTaskDetail.mockReturnValue({ data: { ...detail, revision: 9 } });
    refresh();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Status"), {
      target: { value: canceled.id },
    });
    const dialog = within(screen.getByRole("dialog", { name: "Cancel parent task" }));
    expect(dialog.getByText("This task has 1 open subtask.")).toBeVisible();
    expect(dialog.queryByText(/Get planning permission/)).not.toBeInTheDocument();
    await act(async () =>
      fireEvent.click(dialog.getByRole("button", { name: "Cancel all tasks" })),
    );
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: 9,
      stateId: canceled.id,
      mode: "all",
    });
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("saves a move between completed statuses as a normal task update", async () => {
    const { mutate, mutateAsync, refresh } = showFamily("ask", true);
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, revision: 9, state_id: done.id },
    });
    refresh();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const status = within(screen.getByRole("dialog")).getByLabelText("Status");
    expect(status).toHaveValue(done.id);
    await act(async () => fireEvent.change(status, { target: { value: alternateDone.id } }));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: 9,
      patch: { state_id: alternateDone.id },
    });
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Complete parent task" })).not.toBeInTheDocument();
  });

  it("asks the user after the server requires a family decision", async () => {
    const { mutate } = showFamily("none");
    mutate.mockRejectedValueOnce(new TimeTaskError("PT422"));
    fireEvent.click(screen.getByRole("button", { name: "Complete Plan garden" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Complete parent task" }));
    expect(dialog.getByText("This task has 1 open subtask.")).toBeVisible();
    expect(mutate).toHaveBeenNthCalledWith(1, {
      type: "complete",
      taskId: task.id,
      revision: 1,
      stateId: done.id,
      mode: undefined,
    });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Only the parent" })));
    expect(mutate).toHaveBeenNthCalledWith(2, {
      type: "complete",
      taskId: task.id,
      revision: 1,
      stateId: done.id,
      mode: "parent",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

it("offers only eligible parents and sends the selected parent with the row revision", async () => {
  const parent = { ...task, id: "parent", number: 2, title: "Current parent" };
  const source = { ...task, parent_task_id: parent.id, revision: 6 };
  const descendant = {
    ...task,
    id: "descendant",
    number: 3,
    title: "Existing child",
    parent_task_id: source.id,
  };
  const target = { ...task, id: "target", number: 4, title: "Eligible parent" };
  const tooDeep = {
    ...task,
    id: "too-deep",
    number: 5,
    title: "Too deep",
    parent_task_id: target.id,
  };
  const obsolete = {
    ...task,
    id: "obsolete",
    number: 6,
    title: "Archived candidate",
    archived_at: "2027-01-03",
  };
  const closedPlacement = {
    ...task,
    id: "closed-placement",
    number: 7,
    title: "Closed direction",
    direction_id: "closed-direction",
  };
  const rows = [parent, source, descendant, target, tooDeep, obsolete, closedPlacement];
  const { refresh, mutateAsync } = show(undefined, rows, {
    features: {
      query: featureQuery({ labels: [], assignments: [], relations: [] }),
      mutation: featureMutation(),
    },
  });
  const query = taskSnapshot(rows);
  hooks.useTimeTasks.mockReturnValue({
    ...query,
    data: {
      ...query.data,
      teams: [{ ...query.data.teams[0], subtask_max_depth: 2 }],
    },
  });
  const catalog = hooks.useTimeCatalog.mock.results.at(-1)?.value;
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    data: {
      ...catalog.data,
      directions: [
        ...catalog.data.directions,
        {
          ...catalog.data.directions[0],
          id: closedPlacement.direction_id,
          closed_at: "2027-01-02",
        },
      ],
    },
  });
  refresh();
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan garden" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Make a subtask…" }));
  const picker = within(screen.getByRole("dialog", { name: "Make a subtask…" }));
  expect(picker.getAllByRole("listitem").map((option) => option.textContent)).toEqual([
    "HOME-4Eligible parentHome · Orchard · Garden",
  ]);
  const confirm = picker.getByRole("button", { name: "Set parent" });
  expect(confirm).toBeDisabled();
  fireEvent.click(picker.getByRole("button", { name: /HOME-4.*Eligible parent/ }));
  await act(async () => fireEvent.click(confirm));
  expect(mutateAsync).toHaveBeenNthCalledWith(1, {
    type: "update",
    id: source.id,
    revision: 6,
    patch: { parent_task_id: target.id },
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan garden" }), {
    key: "Enter",
  });
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make top-level" })));
  expect(mutateAsync).toHaveBeenNthCalledWith(2, {
    type: "update",
    id: source.id,
    revision: 6,
    patch: { parent_task_id: null },
  });
});

it("assigns labels and links tasks with detail revisions, then makes both read-only offline", async () => {
  const other = { ...task, id: "other", number: 2, title: "Check seed stock", revision: 3 };
  const existing = {
    id: "existing",
    name: "Spring work",
    team_id: null,
    archived_at: null,
    is_group: false,
    parent_label_id: null,
    color: "blue",
    revision: 1,
  };
  const available = { ...existing, id: "available", name: "Team work", team_id: task.team_id };
  const mutate = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
  const { refresh, mutateAsync } = show(undefined, [task, other], {
    features: {
      query: featureQuery({
        labels: [existing, available],
        assignments: [
          { task_id: task.id, label_id: existing.id },
          { task_id: task.id, label_id: existing.id },
          { task_id: task.id, label_id: "missing" },
        ],
        relations: [],
      }),
      mutation: featureMutation(mutate),
    },
  });
  const latestDetail = { ...detail, revision: 8 };
  hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
    data: id === other.id ? { ...latestDetail, id: other.id, title: other.title } : latestDetail,
  }));
  refresh();
  fireEvent.click(screen.getByText(task.title, { exact: true }));
  const card = within(screen.getByRole("dialog"));
  expect(card.getAllByRole("button", { name: "Remove label Spring work" })).toHaveLength(1);
  const assign = card.getByLabelText("Assign label");
  expect(within(assign).getByRole("option", { name: "Team work · Home" })).toBeVisible();
  await act(async () => fireEvent.change(assign, { target: { value: available.id } }));
  await act(async () =>
    fireEvent.click(card.getByRole("button", { name: "Remove label Spring work" })),
  );
  expect(mutate).toHaveBeenNthCalledWith(1, {
    type: "setLabel",
    taskId: task.id,
    revision: 8,
    labelId: available.id,
    assigned: true,
  });
  expect(mutate).toHaveBeenNthCalledWith(2, {
    type: "setLabel",
    taskId: task.id,
    revision: 8,
    labelId: existing.id,
    assigned: false,
  });

  fireEvent.click(card.getByRole("button", { name: "Add relation" }));
  const link = within(screen.getByRole("dialog", { name: "Add relation" }));
  expect(link.queryByRole("button", { name: /Plan garden/ })).not.toBeInTheDocument();
  fireEvent.click(
    link.getByRole("button", { name: /HOME-2.*Check seed stock.*Home · Orchard · Garden/ }),
  );
  await act(async () => fireEvent.click(link.getByRole("button", { name: "Link" })));
  expect(mutate).toHaveBeenNthCalledWith(3, {
    type: "addRelation",
    taskId: task.id,
    revision: 8,
    relatedId: other.id,
    relation: "related",
  });
  expect(screen.queryByRole("dialog", { name: "Add relation" })).not.toBeInTheDocument();
  const network = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  try {
    act(() => window.dispatchEvent(new Event("offline")));
    expect(card.queryByLabelText("Assign label")).not.toBeInTheDocument();
    expect(
      card.queryByRole("button", { name: "Remove label Spring work" }),
    ).not.toBeInTheDocument();
    expect(card.getByRole("button", { name: "Add relation" })).toBeDisabled();
    expect(mutate).toHaveBeenCalledTimes(3);
    expect(mutateAsync).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
    act(() => window.dispatchEvent(new Event("online")));
  }
});

it.each([
  ["owner", "team_admin", ["Workspace", "Home", "Work"]],
  ["member", "team_admin", ["Home"]],
  ["member", "member", []],
] as const)("limits label management scopes for %s / %s", (role, teamRole, expected) => {
  const agent = { ...member, id: "agent", kind: "agent" as const };
  const features: TaskFeatures = {
    query: featureQuery({ labels: [], assignments: [], relations: [] }),
    mutation: featureMutation(),
  };
  show(undefined, [task], {
    features,
    initialWorkspace: {
      ...workspace,
      me: { ...member, role },
      members: [...workspace.members, agent],
      teams: [
        ...workspace.teams,
        { ...workspace.teams[0], id: "work", name: "Work" },
        { ...workspace.teams[0], id: "archived", name: "Former team", archived_at: "2027-01-03" },
        { ...workspace.teams[0], id: "external", name: "Another team" },
      ],
      links: [
        { ...workspace.links[0], team_role: teamRole },
        { ...workspace.links[0], team_id: "work", team_role: "member" },
        { ...workspace.links[0], team_id: "work", member_id: agent.id },
        { ...workspace.links[0], team_id: "archived" },
      ],
    },
  });
  const button = screen.queryByRole("button", { name: "Manage labels" });
  if (!expected.length) {
    expect(button).not.toBeInTheDocument();
    return;
  }
  expect(button).toBeEnabled();
  fireEvent.click(button!);
  expect(features.mutation.reset).toHaveBeenCalledOnce();
  const dialog = within(screen.getByRole("dialog", { name: "Labels" }));
  expect(
    within(dialog.getByLabelText("Label scope"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(expected);
});

it("resets dependent filters and hands off deleted tasks without changing the current view", () => {
  const otherState = { ...todo, id: "work-todo", name: "Work queue", team_id: "work" };
  const other = {
    ...task,
    id: "other",
    title: "Send report",
    team_id: "work",
    state_id: otherState.id,
    project_id: null,
    direction_id: null,
  };
  const rows = [task, other];
  const onOpenTrash = vi.fn();
  const { refresh } = show(undefined, rows, {
    onOpenTrash,
    initialWorkspace: {
      ...workspace,
      teams: [...workspace.teams, { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" }],
      links: [...workspace.links, { ...workspace.links[0], team_id: "work" }],
    },
  });
  taskSnapshot(rows, { states: [todo, done, otherState] });
  refresh();
  expect(filterOptions("View")).not.toContain("Blocked");
  selectFilter("View", "All tasks");
  selectFilter("View", "Deleted");
  expect(onOpenTrash).toHaveBeenCalledOnce();
  expect(filterTrigger("View")).toHaveTextContent("All tasks");

  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  selectFilter("Filter by status", "Work queue · WORK");
  expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
  selectFilter("Filter by team", "Home");
  expect(filterTrigger("Filter by status")).toHaveTextContent("Any");
  expect(filterOptions("Filter by status")).toEqual(["Any", "Todo", "Done"]);
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();

  const project = filterTrigger("Filter by project");
  const direction = filterTrigger("Filter by direction");
  expect(direction).toBeDisabled();
  selectFilter("Filter by project", "Orchard");
  expect(direction).toBeEnabled();
  selectFilter("Filter by direction", "Garden");
  expect(direction).toHaveTextContent("Garden");
  fireEvent.click(screen.getByRole("button", { name: /Orchard.*Clear project filter/ }));
  expect(project).toHaveTextContent("Any");
  expect(direction).toHaveTextContent("Any");
  expect(direction).toBeDisabled();
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();
});

it("keeps workspace labels across teams and resets a team-specific label when it is unavailable", () => {
  const otherTeam = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
  const otherState = { ...todo, id: "work-todo", name: "Work queue", team_id: otherTeam.id };
  const other = {
    ...task,
    id: "other",
    title: "Send report",
    team_id: otherTeam.id,
    state_id: otherState.id,
  };
  const shared = {
    id: "shared-label",
    name: "Urgent review",
    team_id: null,
    color: "#0284c7",
    archived_at: null,
    is_group: false,
    parent_label_id: null,
    revision: 1,
  };
  const home = { ...shared, id: "home-label", name: "Yard work", team_id: task.team_id };
  const { refresh } = show(undefined, [task, other], {
    features: {
      query: featureQuery({
        labels: [shared, home],
        assignments: [
          { task_id: other.id, label_id: shared.id },
          { task_id: task.id, label_id: home.id },
        ],
        relations: [],
      }),
      mutation: featureMutation(),
    },
    initialWorkspace: {
      ...workspace,
      teams: [...workspace.teams, otherTeam],
      links: [...workspace.links, { ...workspace.links[0], team_id: otherTeam.id }],
    },
  });
  taskSnapshot([task, other], { states: [todo, done, otherState] });
  refresh();

  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  const label = filterTrigger("Filter by label");
  selectFilter("Filter by label", "Urgent review · Workspace");
  selectFilter("Filter by team", "Work");
  expect(label).toHaveTextContent("Urgent review · Workspace");
  expect(screen.getByText(other.title, { exact: true })).toBeVisible();

  selectFilter("Filter by team", "Home");
  expect(label).toHaveTextContent("Urgent review · Workspace");
  expect(screen.getByRole("status")).toHaveTextContent("No tasks match these filters.");
  selectFilter("Filter by label", "Yard work · Home");
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();

  selectFilter("Filter by team", "Work");
  expect(label).toHaveTextContent("Any");
  expect(filterOptions("Filter by label")).not.toContain("Yard work · Home");
  expect(screen.getByText(other.title, { exact: true })).toBeVisible();

  selectFilter("Filter by team", "All teams");
  expect(label).toHaveTextContent("Any");
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  expect(screen.getByText(other.title, { exact: true })).toBeVisible();
});

it.each([
  ["todo", false, ["todo", "done"]],
  ["triage", false, ["todo", "done", "triage"]],
  ["todo", true, ["todo", "done", "triage"]],
  ["duplicate", true, ["todo", "done", "triage", "duplicate"]],
] as const)(
  "limits the status editor options for status %s and triage enabled %s",
  (status, triageEnabled, expected) => {
    const row = { ...task, state_id: status };
    const { refresh } = show(undefined, [row]);
    const query = taskSnapshot([row], {
      states: [
        todo,
        done,
        { ...todo, id: "triage", name: "Triage", type: "triage" },
        { ...done, id: "duplicate", name: "Duplicate", is_duplicate_state: true } as typeof done,
        { ...todo, id: "work-todo", name: "Work queue", team_id: "work" },
      ],
    });
    hooks.useTimeTasks.mockReturnValue({
      ...query,
      data: { ...query.data, teams: [{ ...query.data.teams[0], triage_enabled: triageEnabled }] },
    });
    hooks.useTimeTaskDetail.mockReturnValue({ data: { ...detail, state_id: status } });
    refresh();
    if (status === "triage") {
      fireEvent.change(screen.getByLabelText("Search tasks and projects"), {
        target: { value: "HOME-1" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Open by ID" }));
    } else {
      if (status === "duplicate") {
        selectFilter("View", "All tasks");
        expect(screen.getByRole("button", { name: "Reopen Plan garden" })).toBeDisabled();
      }
      fireEvent.click(screen.getByText(task.title, { exact: true }));
    }
    const control = within(screen.getByRole("dialog")).getByLabelText("Status");
    expect(control).toHaveValue(status);
    expect(
      within(control)
        .getAllByRole<HTMLOptionElement>("option")
        .map(({ value }) => value),
    ).toEqual(expected);
    if (status === "duplicate") expect(control).toBeDisabled();
    else expect(control).toBeEnabled();
  },
);

it.each([
  ["nest", 120, { parent_task_id: "target" }],
  ["promote", 103, { parent_task_id: null }],
  ["move", 103, null],
  ["cross-team", 120, null],
] as const)("resolves a pointer drop that should %s", async (scenario, y, patch) => {
  const parent = { ...task, id: "parent", number: 2, title: "Current parent" };
  const source = {
    ...task,
    revision: 7,
    parent_task_id: scenario === "promote" ? parent.id : null,
  };
  const target = {
    ...task,
    id: "target",
    number: 3,
    title: "Draft irrigation plan",
    direction_id: scenario === "move" ? "direction-2" : task.direction_id,
    team_id: scenario === "cross-team" ? "team-2" : task.team_id,
    state_id: scenario === "cross-team" ? "work-todo" : task.state_id,
  };
  const rows = [source, parent, target];
  const applyBatch = vi.fn().mockResolvedValue({
    group_id: "move-1",
    results: [{ index: 0, status: "applied" }],
  });
  const { refresh, mutateAsync } = show(
    { mutateAsync: applyBatch, isPending: false } as never,
    rows,
    {
      features: {
        query: featureQuery({ labels: [], assignments: [], relations: [] }),
        mutation: featureMutation(),
      },
      initialWorkspace: {
        ...workspace,
        teams: [...workspace.teams, { ...workspace.teams[0], id: "team-2", name: "Work" }],
        links: [...workspace.links, { ...workspace.links[0], team_id: "team-2" }],
      },
    },
  );
  taskSnapshot(rows, { states: [todo, done, { ...todo, id: "work-todo", team_id: "team-2" }] });
  const catalog = hooks.useTimeCatalog.mock.results.at(-1)?.value;
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    data: {
      ...catalog.data,
      directions: [
        ...catalog.data.directions,
        { ...catalog.data.directions[0], id: "direction-2", name: "Irrigation" },
      ],
    },
  });
  refresh();
  fireEvent.click(screen.getByRole("button", { name: "Reorder tasks" }));
  const grip = screen.getByRole("button", { name: "Drag to move Plan garden" });
  const targetRow = screen.getByText(target.title, { exact: true }).closest("li")!;
  vi.spyOn(targetRow, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 400, 40));
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => targetRow,
  });
  try {
    const pointer = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24 };
    fireEvent.pointerDown(grip, { ...pointer, clientY: 40 });
    fireEvent.pointerMove(grip, { ...pointer, clientY: y });
    if (scenario === "cross-team") expect(targetRow).not.toHaveClass("ring-primary");
    else expect(targetRow).toHaveClass("ring-primary");
    await act(async () => fireEvent.pointerUp(grip, { ...pointer, clientY: y }));
    expect(targetRow).not.toHaveClass("ring-primary");
    expect(applyBatch).not.toHaveBeenCalled();
    if (patch) {
      expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: source.id,
        revision: 7,
        patch,
      });
    } else {
      expect(mutateAsync).not.toHaveBeenCalled();
      if (scenario === "move") {
        const dialog = within(screen.getByRole("dialog", { name: "Move to Irrigation" }));
        await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Apply" })));
        expect(applyBatch).toHaveBeenCalledExactlyOnceWith({
          items: [{ task_id: source.id, revision: 7 }],
          action: { type: "move", project_id: target.project_id, direction_id: "direction-2" },
        });
      } else {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      }
    }
  } finally {
    Reflect.deleteProperty(document, "elementFromPoint");
  }
});

it("waits for the catalog, retries an initial catalog error and clears tasks on revoked access", () => {
  const { refresh } = show();
  const catalog = hooks.useTimeCatalog();
  const taskQuery = hooks.useTimeTasks();
  hooks.useTimeCatalog.mockReturnValue({ ...catalog, data: undefined });
  refresh();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();

  hooks.useTimeCatalog.mockReturnValue({ ...catalog, data: undefined, isError: true });
  refresh();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load tasks.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(catalog.refetch).toHaveBeenCalledOnce();
  expect(taskQuery.refetch).toHaveBeenCalledOnce();

  hooks.useTimeCatalog.mockReturnValue(catalog);
  refresh();
  expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    isError: true,
    error: new TimeCatalogError("42501"),
  });
  refresh();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load tasks.");
  expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();

  const network = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  try {
    act(() => window.dispatchEvent(new Event("offline")));
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
    hooks.useTimeCatalog.mockReturnValue({ ...catalog, data: undefined });
    refresh();
    expect(screen.getByRole("status")).toHaveTextContent(
      "You are offline. Changes require a connection.",
    );
  } finally {
    network.mockRestore();
    act(() => window.dispatchEvent(new Event("online")));
  }
});

it("uses the available project team for creation and remembers the team after a successful save", async () => {
  const secondTeam = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
  const { refresh, mutateAsync } = show(undefined, [task], {
    initialWorkspace: {
      ...workspace,
      teams: [...workspace.teams, secondTeam],
      links: [...workspace.links, { ...workspace.links[0], team_id: secondTeam.id }],
    },
  });
  const catalog = hooks.useTimeCatalog();
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    data: {
      ...catalog.data,
      projects: [
        ...catalog.data.projects,
        ...[
          { id: "closed", status: "completed", name: "Complete project" },
          { id: "unlinked", status: "started", name: "Unlinked project" },
          { id: "deleted", status: "started", name: "Deleted project", deleted_at: "2027-01-03" },
        ].map((project) => ({ ...catalog.data.projects[0], ...project })),
      ],
      teams: [
        { project_id: task.project_id, team_id: secondTeam.id },
        { project_id: "closed", team_id: secondTeam.id },
        { project_id: "deleted", team_id: secondTeam.id },
      ],
    },
  });
  refresh();
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  selectFilter("Filter by project", "Orchard");
  selectFilter("Filter by direction", "Garden");
  fireEvent.click(screen.getByRole("button", { name: "New task" }));
  const dialog = within(screen.getByRole("dialog", { name: "New task" }));
  expect(dialog.getByLabelText("Team")).toHaveValue(secondTeam.id);
  const projectControl = dialog.getByLabelText("Project");
  expect(projectControl).toHaveValue(task.project_id);
  expect(
    within(projectControl)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["No project", "Orchard"]);
  expect(dialog.getByLabelText("Direction")).toHaveValue(task.direction_id);
  fireEvent.change(dialog.getByLabelText("Task title"), { target: { value: "Prepare seedlings" } });
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Create" })));
  expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
    type: "create",
    teamId: secondTeam.id,
    title: "Prepare seedlings",
    requestId: expect.any(String),
    fields: { project_id: task.project_id, direction_id: task.direction_id },
    requireLinkedProjectTeam: true,
  });
  expect(screen.getByRole("status")).toHaveTextContent("Task created.");
  fireEvent.click(screen.getByRole("button", { name: /Orchard.*Clear project filter/ }));
  fireEvent.click(screen.getByRole("button", { name: "New task" }));
  const next = within(screen.getByRole("dialog", { name: "New task" }));
  expect(next.getByLabelText("Team")).toHaveValue(secondTeam.id);
  expect(next.getByLabelText("Project")).toHaveValue("");
  expect(next.getByLabelText("Direction")).toHaveValue("");
});

it("prefers the selected team over the last used team when both belong to the project", async () => {
  const secondTeam = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
  const { refresh, mutateAsync } = show(undefined, [task], {
    initialWorkspace: {
      ...workspace,
      teams: [...workspace.teams, secondTeam],
      links: [...workspace.links, { ...workspace.links[0], team_id: secondTeam.id }],
    },
  });
  const catalog = hooks.useTimeCatalog();
  hooks.useTimeCatalog.mockReturnValue({
    ...catalog,
    data: {
      ...catalog.data,
      teams: [...catalog.data.teams, { project_id: task.project_id, team_id: secondTeam.id }],
    },
  });
  refresh();
  fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
  selectFilter("Filter by project", "Orchard");
  selectFilter("Filter by team", "Work");
  const start = () => fireEvent.click(screen.getByRole("button", { name: "New task" }));
  const dialog = () => within(screen.getByRole("dialog", { name: "New task" }));
  start();
  expect(dialog().getByLabelText("Team")).toHaveDisplayValue("Work");
  fireEvent.change(dialog().getByLabelText("Task title"), {
    target: { value: "Plan shared orchard" },
  });
  await act(async () => fireEvent.click(dialog().getByRole("button", { name: "Create" })));
  expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
    type: "create",
    teamId: secondTeam.id,
    title: "Plan shared orchard",
    requestId: expect.any(String),
    fields: { project_id: task.project_id, direction_id: null },
    requireLinkedProjectTeam: true,
  });
  expect(screen.getByText("Task created.", { exact: true })).toBeVisible();

  selectFilter("Filter by team", "All teams");
  start();
  expect(dialog().getByLabelText("Team")).toHaveDisplayValue("Work");
  expect(dialog().getByLabelText("Project")).toHaveDisplayValue("Orchard");
});

it("keeps bulk completion open after a failed save and requires an explicit family choice", async () => {
  const child = {
    ...task,
    id: "child",
    title: "Check drainage",
    number: 2,
    parent_task_id: task.id,
  };
  const blocker = { ...task, id: "blocker", title: "Wait for dry weather", number: 3 };
  const closed = {
    ...task,
    id: "closed",
    title: "Stored tools",
    number: 4,
    completed_at: "2027-01-03",
    state_id: done.id,
  };
  const applyBatch = vi
    .fn()
    .mockRejectedValueOnce(new TimeTaskError("PT409"))
    .mockResolvedValueOnce({ group_id: "family", results: [{ index: 0, status: "applied" }] });
  show({ mutateAsync: applyBatch, isPending: false } as never, [task, child, blocker, closed], {
    features: {
      query: featureQuery({
        labels: [],
        assignments: [],
        relations: [task, child].map(({ id }) => ({
          id,
          task_id: blocker.id,
          related_task_id: id,
          type: "blocks" as const,
        })),
      }),
      mutation: featureMutation(),
    },
  });
  const selected = screen.getByRole("checkbox", { name: "Select Plan garden" });
  fireEvent.click(selected);
  fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
  const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
  const action = dialog.getByLabelText("Action");
  expect(within(action).queryByRole("option", { name: "Archive" })).not.toBeInTheDocument();
  expect(within(action).queryByRole("option", { name: "Add label" })).not.toBeInTheDocument();
  fireEvent.change(action, { target: { value: "trash" } });
  expect(dialog.getByLabelText("Subtasks")).toHaveDisplayValue(
    "Move subtasks to Trash with their parent",
  );
  fireEvent.change(action, { target: { value: "complete" } });
  const apply = dialog.getByRole("button", { name: "Apply" });
  expect(apply).toBeDisabled();
  expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "HOME-3 · Wait for dry weather",
  ]);
  fireEvent.change(dialog.getByLabelText("Subtasks"), { target: { value: "all" } });
  expect(apply).toBeEnabled();
  await act(async () => fireEvent.click(apply));
  expect(dialog.getByRole("alert")).toHaveTextContent(
    "This task changed. Refresh your selection and try again.",
  );
  expect(apply).toBeEnabled();
  await act(async () => fireEvent.click(apply));
  const outgoing = {
    items: [{ task_id: task.id, revision: 1 }],
    action: { type: "complete", mode: "all" },
  };
  expect(applyBatch.mock.calls).toEqual([[outgoing], [outgoing]]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(selected).not.toBeChecked();
  expect(screen.getByRole("status")).toHaveTextContent("1 changed · 0 unchanged · 0 failed");
});

it("retries a feature query failure inside the standalone task card", () => {
  const blank = { labels: [], assignments: [], relations: [] };
  const refetch = vi.fn<TaskFeatures["query"]["refetch"]>();
  const features: TaskFeatures = {
    query: { ...featureQuery(blank, true), refetch },
    mutation: featureMutation(),
  };
  const { refresh } = show(undefined, [task], {
    features,
    taskOverlay: { taskId: task.id, onClose: vi.fn() },
  });
  const dialog = within(screen.getByRole("dialog", { name: task.title }));
  expect(dialog.getByLabelText("Status")).toBeDisabled();
  const alert = within(dialog.getByRole("alert"));
  expect(alert.getByText(messages.time.task.featureLoadError)).toBeVisible();
  fireEvent.click(alert.getByRole("button", { name: messages.common.retry }));
  expect(refetch).toHaveBeenCalledOnce();

  features.query = featureQuery(blank);
  refresh();
  expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  expect(dialog.getByLabelText("Status")).toBeEnabled();
});

it("retries related data and reports a stale feature write in the open task", async () => {
  const other = { ...task, id: "target", title: "Prune apple tree", number: 2 };
  const mutate = vi
    .fn<TaskFeatures["mutation"]["mutateAsync"]>()
    .mockRejectedValue(new TimeTaskError("PT409"));
  const blank = { labels: [], assignments: [], relations: [] };
  const refetch = vi.fn();
  const features: TaskFeatures = {
    query: { ...featureQuery(blank, true), refetch: refetch as TaskFeatures["query"]["refetch"] },
    mutation: featureMutation(mutate),
  };
  const { refresh } = show(undefined, [task, other], { features });
  const alert = within(screen.getByRole("alert"));
  expect(alert.getByText("Could not load labels and task relations.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Complete Plan garden" })).toBeDisabled();
  fireEvent.click(alert.getByRole("button", { name: "Retry" }));
  expect(refetch).toHaveBeenCalledOnce();
  features.query = featureQuery(blank);
  refresh();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Complete Plan garden" })).toBeEnabled();

  fireEvent.click(screen.getByText(task.title, { exact: true }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add relation" }));
  const link = within(screen.getByRole("dialog", { name: "Add relation" }));
  fireEvent.click(link.getByRole("button", { name: /Prune apple tree/ }));
  await act(async () => fireEvent.click(link.getByRole("button", { name: "Link" })));
  expect(mutate).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog", { name: "Add relation" })).toBeVisible();
  features.mutation = {
    ...features.mutation,
    isError: true,
    error: new TimeTaskError("PT409"),
  } as TaskFeatures["mutation"];
  refresh();
  expect(link.getByRole("alert")).toHaveTextContent(
    "This task or label changed. Review the current version and try again.",
  );
});

it("renders task row metadata and finds closures at the seven-day boundary", () => {
  vi.setSystemTime(new Date("2027-01-08T12:00:00Z"));
  const buyer = { ...member, id: "buyer", display_name: "Mira" };
  const open = { ...task, due_date: "2027-01-07", assignee_member_id: buyer.id };
  const unknown = {
    ...task,
    id: "unknown",
    number: 2,
    title: "Check gallery",
    project_id: "missing",
    assignee_member_id: "missing",
    priority: 0,
  };
  const exact = {
    ...task,
    id: "exact",
    number: 3,
    title: "Closed on boundary",
    state_id: done.id,
    completed_at: "2027-01-01T12:00:00Z",
    due_date: open.due_date,
  };
  const old = {
    ...exact,
    id: "old",
    number: 4,
    title: "Older closure",
    completed_at: "2027-01-01T11:59:59Z",
  };
  show(undefined, [open, unknown, exact, old], {
    initialWorkspace: { ...workspace, members: [...workspace.members, buyer] },
  });
  const gardenRow = within(screen.getByText(task.title, { exact: true }).closest("li")!);
  expect(gardenRow.getByRole("button", { name: "Complete Plan garden" })).toHaveAttribute(
    "title",
    "Todo",
  );
  expect(gardenRow.getByText("Orchard / Garden")).toBeVisible();
  expect(gardenRow.getByText("High")).toBeVisible();
  expect(gardenRow.getByText("Mira")).toBeVisible();
  expect(gardenRow.getByText("Jan 7, 2027")).toHaveAttribute("datetime", open.due_date);
  expect(gardenRow.getByText("Jan 7, 2027")).toHaveClass("text-destructive");
  const unknownRow = within(screen.getByText(unknown.title, { exact: true }).closest("li")!);
  expect(unknownRow.getByText("Unavailable project / Garden")).toBeVisible();
  expect(unknownRow.getByText("Unavailable member")).toBeVisible();
  expect(unknownRow.queryByText("None", { exact: true })).not.toBeInTheDocument();

  selectFilter("View", "Recently closed");
  expect(screen.queryByText(task.title, { exact: true })).not.toBeInTheDocument();
  expect(screen.queryByText(old.title, { exact: true })).not.toBeInTheDocument();
  const closedRow = within(screen.getByText(exact.title, { exact: true }).closest("li")!);
  expect(closedRow.getByText("Jan 7, 2027")).not.toHaveClass("text-destructive");
  expect(closedRow.getByRole("button", { name: "Reopen Closed on boundary" })).toHaveAttribute(
    "title",
    "Done",
  );
});

it("opens and adds the detail task to a goal for the workspace week", async () => {
  vi.setSystemTime(new Date("2027-01-04T02:00:00Z"));
  const openGoal = vi.fn();
  const applyGoal = vi.fn().mockResolvedValue(undefined);
  const goal: TimeGoalPeriod = {
    id: "goal",
    project_id: "project-1",
    title: "Prepare orchard",
    week_start: "2027-01-04",
    success_criterion: null,
    outcome_note: null,
    completed_at: null,
    period_closed_at: null,
    continued_from_goal_id: null,
    revision: 6,
    sort_order: 0,
    status: "in_progress",
    taskIds: [task.id],
    completedTaskIds: [],
    workSeconds: 0,
    taskBindings: [],
    directionBindings: [],
  };
  hooks.useTimeGoalPeriods.mockReturnValue({
    data: [
      goal,
      { ...goal, id: "past", week_start: "2026-12-28", title: "Last week's plan", taskIds: [] },
      {
        ...goal,
        id: "another-project",
        project_id: "different",
        title: "Another team's plan",
        taskIds: [],
      },
    ],
  });
  hooks.useTimeGoalActions.mockReturnValue({ applyGoalAction: { mutateAsync: applyGoal } });
  show(undefined, [task], {
    planning: true,
    onOpenGoal: openGoal,
    initialWorkspace: {
      ...workspace,
      settings: { ...workspace.settings, time_zone: "America/Los_Angeles" },
    },
  });
  fireEvent.click(screen.getByText(task.title, { exact: true }));
  const planning = within(screen.getByRole("region", { name: "Planning" }));
  fireEvent.click(planning.getByRole("button", { name: goal.title }));
  expect(openGoal).toHaveBeenCalledExactlyOnceWith(goal.id, "2027-01-04", "project-1");
  fireEvent.click(planning.getByRole("button", { name: "Add to goal" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add to goal" }));
  const choices = dialog.getByLabelText("Weekly goal");
  expect(
    within(choices)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Choose a weekly goal", goal.title]);
  fireEvent.change(choices, { target: { value: goal.id } });
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Add to goal" })));
  expect(applyGoal).toHaveBeenCalledExactlyOnceWith({
    goalId: goal.id,
    revision: goal.revision,
    action: "include",
    taskIds: [task.id],
  });
  expect(screen.queryByRole("dialog", { name: "Add to goal" })).not.toBeInTheDocument();
  fireEvent.click(planning.getByRole("button", { name: "Schedule" }));
  const schedule = within(screen.getByRole("dialog", { name: "Add slot" }));
  expect(schedule.getByLabelText("Date", { exact: true })).toHaveValue("2027-01-03");
  expect(schedule.getByText("HOME-1 · Plan garden")).toBeVisible();
});

it("adds only visible selected tasks from the toolbar to the chosen weekly goal", async () => {
  vi.setSystemTime(new Date("2027-01-04T02:00:00Z"));
  const second = { ...task, id: "second", title: "Prune fruit trees", number: 2 };
  const third = { ...task, id: "third", title: "Water fruit trees", number: 3 };
  const save = vi.fn().mockResolvedValue(undefined);
  hooks.useTimeGoalPeriods.mockReturnValue({
    data: [
      {
        id: "orchard-goal",
        revision: 7,
        project_id: task.project_id,
        week_start: "2027-01-04",
        title: "Prepare the orchard",
        period_closed_at: null,
      },
    ],
  });
  hooks.useTimeGoalActions.mockReturnValue({ applyGoalAction: { mutateAsync: save } });
  show({ mutateAsync: vi.fn(), isPending: false } as never, [task, second, third], {
    planning: true,
  });
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${task.title}` }));
  fireEvent.click(screen.getByRole("checkbox", { name: `Select ${second.title}` }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search tasks and projects" }), {
    target: { value: "fruit trees" },
  });
  const selectVisible = screen.getByRole("checkbox", { name: `Select ${second.title}` });
  expect(selectVisible).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: `Select ${third.title}` })).not.toBeChecked();
  expect(screen.queryByRole("checkbox", { name: `Select ${task.title}` })).not.toBeInTheDocument();
  fireEvent.click(selectVisible);

  fireEvent.click(screen.getByRole("button", { name: "Add to goal" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add to goal" }));
  fireEvent.change(dialog.getByLabelText("Weekly goal"), { target: { value: "orchard-goal" } });
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Add to goal" })));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    goalId: "orchard-goal",
    revision: 7,
    action: "include",
    taskIds: [second.id],
  });
  expect(screen.queryByRole("dialog", { name: "Add to goal" })).not.toBeInTheDocument();
});

it.each(["row", "detail"] as const)(
  "opens a recurrence from the task %s with its displayed placement and local date",
  (entry) => {
    vi.setSystemTime(new Date("2027-01-04T02:00:00Z"));
    show(undefined, [task], {
      planning: true,
      initialWorkspace: {
        ...workspace,
        settings: { ...workspace.settings, time_zone: "America/Los_Angeles" },
      },
    });
    const updated = { title: "Revised garden layout", project_id: null, direction_id: null };
    hooks.useTimeTaskDetail.mockReturnValue({ data: { ...detail, ...updated, revision: 3 } });

    if (entry === "row") {
      fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${task.title}` }), {
        key: "Enter",
      });
      fireEvent.click(screen.getByRole("menuitem", { name: messages.time.repeat.repeat }));
    } else {
      fireEvent.click(screen.getByText(task.title, { exact: true }));
      fireEvent.click(
        within(screen.getByRole("region", { name: "Planning" })).getByRole("button", {
          name: messages.time.repeat.repeat,
        }),
      );
    }

    const modal = screen.getByRole("dialog", { name: messages.time.repeat.create });
    const form = within(modal);
    expect(form.getByLabelText(messages.time.repeat.startsOn)).toHaveValue("2027-01-03");
    expect(form.getByLabelText(messages.time.planner.slotTitle)).toHaveValue(
      entry === "row" ? task.title : updated.title,
    );
    expect(form.getByLabelText("Project")).toHaveValue(entry === "row" ? task.project_id : "");
    expect(form.getByLabelText("Direction")).toHaveValue(entry === "row" ? task.direction_id : "");
    fireEvent.click(form.getByRole("button", { name: messages.common.cancel }));
    expect(modal).not.toBeInTheDocument();
  },
);

it("builds bulk-edit choices from the selected team's workflow and available entities", () => {
  const agent = { ...member, id: "agent", display_name: "Robot", kind: "agent" as const };
  const inactive = {
    ...member,
    id: "inactive",
    display_name: "Former colleague",
    status: "deactivated" as const,
  };
  const active = { ...member, id: "active", display_name: "Active colleague" };
  const label = {
    id: "field",
    name: "Field work",
    team_id: null,
    archived_at: null,
    is_group: false,
    parent_label_id: null,
    color: "blue",
    revision: 1,
  };
  const group = { ...label, id: "group", name: "Work type", is_group: true };
  const { refresh } = show({ mutateAsync: vi.fn(), isPending: false } as never, [task], {
    initialWorkspace: {
      ...workspace,
      members: [...workspace.members, active, inactive, agent],
      teams: [
        ...workspace.teams,
        { ...workspace.teams[0], id: "archived", name: "Closed team", archived_at: "2027-01-03" },
      ],
      links: [...workspace.links, { ...workspace.links[0], team_id: "archived" }],
    },
    features: {
      query: featureQuery({
        labels: [
          label,
          group,
          { ...label, id: "archived-label", name: "Old label", archived_at: "2027-01-03" },
          { ...label, id: "in-group", name: "Planting", parent_label_id: group.id },
        ],
        assignments: [],
        relations: [],
      }),
      mutation: featureMutation(),
    },
  });
  const query = hooks.useTimeTasks();
  hooks.useTimeTasks.mockReturnValue({
    ...query,
    data: {
      ...query.data,
      states: [
        todo,
        done,
        { ...todo, id: "triage", name: "Triage", type: "triage" },
        { ...done, id: "duplicate", name: "Duplicate", is_duplicate_state: true },
        { ...todo, id: "archived-todo", name: "Another queue", team_id: "archived" },
      ],
    },
  });
  refresh();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Plan garden" }));
  fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
  const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
  const action = dialog.getByLabelText("Action");
  const choices = [
    { type: "state", name: "Status", options: ["Choose a value", "HOME · Todo", "HOME · Done"] },
    {
      type: "assignee",
      name: "Assignee",
      options: ["Choose a value", "Unassigned", "Ana", "Active colleague"],
    },
    { type: "team", name: "Team", options: ["Choose a value", "Home"] },
    { type: "project", name: "Project", options: ["Choose a value", "No project", "Orchard"] },
    {
      type: "direction",
      name: "Direction",
      options: ["Choose a value", "No direction", "Orchard · Garden"],
    },
    {
      type: "addLabel",
      name: "Label",
      options: ["Choose a value", "Field work · Workspace", "Planting · Workspace"],
    },
  ];
  for (const { type, name, options } of choices) {
    fireEvent.change(action, { target: { value: type } });
    expect(
      within(dialog.getByLabelText(name))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(options);
  }
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Select Plan garden" })).toBeChecked();
});

it("keeps schedule actions disabled when a task has already been closed by the server", () => {
  const completed = {
    ...task,
    id: "complete",
    title: "Cut stakes",
    number: 2,
    completed_at: "2027-01-03",
  };
  const canceled = {
    ...task,
    id: "canceled",
    title: "Collect old pots",
    number: 3,
    canceled_at: "2027-01-03",
  };
  show(undefined, [completed, canceled], { planning: true });
  for (const closed of [completed, canceled]) {
    fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${closed.title}` }), {
      key: "Enter",
    });
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map(({ textContent }) => textContent),
    ).toEqual(["Open task", "Edit"]);
    fireEvent.keyDown(menu, { key: "Escape" });
  }
});

it.each([
  [task.project_id, task.direction_id, ["Schedule", "Repeat…", "Add to goal"]],
  [null, null, ["Schedule", "Repeat…"]],
] as const)(
  "shows the applicable plan actions for project %s",
  async (project_id, direction_id, expected) => {
    const { mutateAsync } = show(undefined, [{ ...task, project_id, direction_id }], {
      initialWorkspace: {
        ...workspace,
        me: { ...workspace.me, role: "member" },
        links: [{ ...workspace.links[0], team_role: "member" }],
      },
      planning: true,
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan garden" }), {
      key: "Enter",
    });
    const menu = within(screen.getByRole("menu"));
    expect(menu.getAllByRole("menuitem").map(({ textContent }) => textContent)).toEqual([
      "Open task",
      "Edit",
      ...expected,
    ]);
    fireEvent.click(menu.getByRole("menuitem", { name: "Edit" }));
    const title = screen.getByRole("textbox", { name: "Task title" });
    expect(title).toHaveValue(task.title);
    fireEvent.change(title, { target: { value: "Plan the garden beds" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: { title: "Plan the garden beds" },
    });
  },
);

it.each(["task", "feature", "batch"] as const)(
  "disables editing and reordering while the %s request is pending",
  (pending) => {
    const features: TaskFeatures = {
      query: featureQuery({ labels: [], assignments: [], relations: [] }),
      mutation: {
        ...featureMutation(),
        isPending: pending === "feature",
      } as TaskFeatures["mutation"],
    };
    const { refresh, mutateAsync } = show(
      { mutateAsync: vi.fn(), isPending: pending === "batch" } as never,
      [task],
      { features },
    );
    const taskMutation = hooks.useTimeTaskMutation();
    hooks.useTimeTaskMutation.mockReturnValue({ ...taskMutation, isPending: pending === "task" });
    refresh();
    expect(screen.getByRole("button", { name: "New task" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Manage labels" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Complete Plan garden" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Select Plan garden" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Drag to move Plan garden", hidden: true }),
    ).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  },
);

it("warns before starting a blocked task, ignoring archived, unrelated and missing tasks", async () => {
  const started = { ...todo, id: "started", name: "Working", type: "started" };
  const blocker = { ...task, id: "blocker", number: 2, title: "Check soil pH" };
  const archived = {
    ...task,
    id: "archived",
    number: 3,
    title: "Inspect old bags",
    archived_at: "2027-01-03",
  };
  const related = { ...task, id: "related", number: 4, title: "Measure garden beds" };
  const rows = [task, blocker, archived, related];
  const features: TaskFeatures = {
    query: featureQuery({
      labels: [],
      assignments: [],
      relations: [
        { id: "valid-blocker", task_id: blocker.id, related_task_id: task.id, type: "blocks" },
        { id: "archived-blocker", task_id: archived.id, related_task_id: task.id, type: "blocks" },
        { id: "related-relation", task_id: related.id, related_task_id: task.id, type: "related" },
        { id: "missing-blocker", task_id: "missing", related_task_id: task.id, type: "blocks" },
      ],
    }),
    mutation: featureMutation(),
  };
  const { refresh, mutateAsync } = show(undefined, rows, { features });
  taskSnapshot(rows, { states: [todo, done, started] });
  refresh();
  selectFilter("View", "Blocked");
  expect(screen.queryByText(blocker.title, { exact: true })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText(task.title, { exact: true }));
  const detailDialog = within(screen.getByRole("dialog"));
  const status = detailDialog.getByLabelText("Status");
  fireEvent.change(status, { target: { value: started.id } });
  const blocked = within(screen.getByRole("dialog", { name: "Task is blocked" }));
  expect(blocked.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "HOME-2 · Check soil pH",
  ]);
  expect(mutateAsync).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(blocked.getByRole("button", { name: "Continue" })));
  expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: task.revision,
    patch: { state_id: started.id },
  });
  expect(features.mutation.mutateAsync).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "Task is blocked" })).not.toBeInTheDocument();
});

it("switches between phone selection and reordering without leaving an invisible sort active", () => {
  const second = { ...task, id: "second", number: 2, title: "Check rainfall", sort_order: 2 };
  show({ mutateAsync: vi.fn(), isPending: false } as never, [task, second]);
  const sortBy = filterTrigger("Sort by");
  const reorder = screen.getByRole("button", { name: "Reorder tasks" });
  selectFilter("Sort by", "Due date");
  expect(
    screen.queryByRole("button", { name: "Drag to move Plan garden", hidden: true }),
  ).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Select tasks" }));
  expect(screen.getByRole("button", { name: "Done selecting" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(reorder);
  expect(sortBy).toHaveTextContent("Manual order");
  expect(screen.getByRole("button", { name: "Done reordering" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByRole("button", { name: "Drag to move Plan garden" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Select tasks" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  fireEvent.click(screen.getByRole("button", { name: "Select tasks" }));
  expect(screen.getByRole("button", { name: "Reorder tasks" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect(screen.getByRole("button", { name: "Done selecting" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByRole("checkbox", { name: "Select Plan garden" })).toBeEnabled();
});

it.each([
  ["all", "Archive", "Apply", { type: "archive" }],
  ["archive", "Restore from archive", "Apply", { type: "unarchive" }],
  ["active", "Move to Trash", "Move to Trash", { type: "trash", keep_children: false }],
] as const)(
  "offers the correct row action in the %s view",
  async (view, action, confirm, outgoing) => {
    const row = {
      ...task,
      revision: 5,
      state_id: view !== "active" ? done.id : todo.id,
      completed_at: view !== "active" ? "2027-01-03" : null,
      archived_at: view === "archive" ? "2027-01-04" : null,
    };
    const mutate = vi.fn().mockResolvedValue({ results: [{ index: 0, status: "applied" }] });
    show({ mutateAsync: mutate, isPending: false } as never, [row]);
    selectFilter("View", messages.time.task.views[view]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Plan garden" }), {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    const dialog = within(screen.getByRole("dialog", { name: action }));
    expect(dialog.getByText(task.title, { exact: true })).toBeVisible();
    expect(dialog.queryByLabelText("Action")).not.toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: confirm })));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      items: [{ task_id: task.id, revision: 5 }],
      action: outgoing,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  },
);

it("offers active team members and agents in their respective task editor fields", async () => {
  const agent = { ...member, id: "agent", display_name: "Allow-listed agent", kind: "agent" };
  const away = { ...member, id: "away", display_name: "Another team member" };
  const inactive = {
    ...member,
    id: "inactive",
    display_name: "Former team member",
    status: "deactivated",
  };
  const { refresh, mutateAsync } = show(undefined, [task], {
    initialWorkspace: {
      ...workspace,
      members: [...workspace.members, agent, away, inactive],
      teams: [...workspace.teams, { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" }],
      links: [
        ...workspace.links,
        { ...workspace.links[0], member_id: agent.id },
        { ...workspace.links[0], member_id: inactive.id },
        { ...workspace.links[0], team_id: "work" },
        { ...workspace.links[0], team_id: "work", member_id: away.id },
      ],
    },
  });
  const state = hooks.useTimeTasks();
  hooks.useTimeTasks.mockReturnValue({
    ...state,
    data: {
      ...state.data,
      teams: [...state.data.teams, { id: "work", estimate_unit: "minutes", triage_enabled: false }],
    },
  });
  refresh();
  fireEvent.click(screen.getByText(task.title, { exact: true }));
  const card = within(screen.getByRole("dialog"));
  fireEvent.click(card.getByRole("button", { name: "Edit" }));
  const assignee = card.getByLabelText("Assignee");
  const delegate = card.getByLabelText("Agent delegate");
  expect(
    within(assignee)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Unassigned", "Ana"]);
  expect(
    within(delegate)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["None", agent.display_name]);
  fireEvent.change(assignee, { target: { value: member.id } });
  fireEvent.change(delegate, { target: { value: agent.id } });
  await act(async () => fireEvent.click(card.getByRole("button", { name: "Save" })));
  expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: task.revision,
    patch: { assignee_member_id: member.id, delegate_member_id: agent.id },
  });
});

describe("Task action boundaries", () => {
  const noFeatures = { labels: [], assignments: [], relations: [] };
  const connectedFeatures = () => ({
    query: featureQuery(noFeatures),
    mutation: featureMutation(),
  });

  it("stops checking connectivity when the task screen is unmounted", async () => {
    const { cleanup } = await import("@testing-library/react");
    const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    try {
      show();
      expect(screen.getByRole("button", { name: "New task" })).toBeEnabled();
      online.mockReturnValue(false);
      act(() => window.dispatchEvent(new Event("offline")));
      expect(screen.getByRole("button", { name: "New task" })).toBeDisabled();
      cleanup();
      online.mockClear();
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("offline"));
      expect(online).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it("uses the current alias for a task whose team is no longer available", () => {
    const inaccessible = {
      ...task,
      id: "external-task",
      title: "Check tree permits",
      team_id: "external",
    };
    const external = { ...workspace.teams[0], id: inaccessible.team_id, name: "Neighbours" };
    const { refresh } = show(undefined, [task, inaccessible], {
      initialWorkspace: {
        ...workspace,
        teams: [...workspace.teams, external],
        links: [
          ...workspace.links,
          { ...workspace.links[0], team_id: external.id, member_id: "other" },
        ],
      },
    });
    const query = taskSnapshot([task, inaccessible]);
    hooks.useTimeTasks.mockReturnValue({
      ...query,
      data: {
        ...query.data,
        identifiers: [
          { task_id: inaccessible.id, identifier: "OLD-8", is_current: false },
          { task_id: inaccessible.id, identifier: "NEXT-17", is_current: true },
        ],
      },
    });
    refresh();
    const row = within(screen.getByText(inaccessible.title, { exact: true }).closest("li")!);
    expect(row.getByText("NEXT-17", { exact: true })).toBeVisible();
    expect(row.queryByText("OLD-8", { exact: true })).not.toBeInTheDocument();
    expect(
      row.queryByRole("button", { name: `Actions for ${inaccessible.title}` }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    expect(screen.queryByRole("combobox", { name: "Filter by team" })).not.toBeInTheDocument();
  });

  it("keeps historical identifiers searchable in the relation picker", () => {
    const other = { ...task, id: "other", number: 2, title: "Check the greenhouse" };
    const { refresh } = show(undefined, [task, other], { features: connectedFeatures() });
    const query = taskSnapshot([task, other]);
    hooks.useTimeTasks.mockReturnValue({
      ...query,
      data: {
        ...query.data,
        identifiers: [{ task_id: other.id, identifier: "OLD-8", is_current: false }],
      },
    });
    refresh();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Add relation" }),
    );
    const picker = within(screen.getByRole("dialog", { name: "Add relation" }));
    fireEvent.change(picker.getByPlaceholderText("Find a task"), { target: { value: "OLD-8" } });
    expect(picker.getByRole("button", { name: /HOME-2.*Check the greenhouse/ })).toBeVisible();
  });

  it("locks a new subtask to its parent's team even with a different default team", async () => {
    const work = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
    const { mutateAsync } = show(undefined, [task], {
      features: connectedFeatures(),
      initialWorkspace: {
        ...workspace,
        settings: { ...workspace.settings, default_team_id: work.id },
        teams: [...workspace.teams, work],
        links: [...workspace.links, { ...workspace.links[0], team_id: work.id }],
      },
    });
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "New subtask" }),
    );
    const form = within(screen.getByRole("dialog", { name: "New subtask" }));
    expect(form.getByLabelText("Team")).toHaveDisplayValue("Home");
    expect(form.getByLabelText("Team")).toBeDisabled();
    fireEvent.change(form.getByLabelText("Task title"), {
      target: { value: "Prepare seed trays" },
    });
    await act(async () => fireEvent.click(form.getByRole("button", { name: "Create" })));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      teamId: task.team_id,
      title: "Prepare seed trays",
      requestId: expect.any(String),
      fields: { parent_task_id: task.id },
      requireLinkedProjectTeam: true,
    });
    expect(screen.getByRole("dialog", { name: task.title })).toBeVisible();
  });

  it("keeps a removed direction visible as unavailable and omits it from creation choices", () => {
    const { refresh } = show();
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        directions: [{ ...catalog.data.directions[0], deleted_at: "2027-01-03T00:00:00Z" }],
      },
    });
    refresh();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    expect(card.getByText("Home · Orchard · Unavailable direction", { exact: true })).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    fireEvent.change(form.getByLabelText("Project"), { target: { value: task.project_id } });
    expect(
      within(form.getByLabelText("Direction"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["No direction"]);
  });

  it("retains the list placement while the task detail is catching up", () => {
    const source = { ...task, revision: 6, parent_task_id: "actual-parent" };
    const parent = { ...task, id: source.parent_task_id, number: 2, title: "Spring work" };
    const { refresh } = show(undefined, [source, parent], { features: connectedFeatures() });
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, revision: 4, project_id: null, direction_id: null, parent_task_id: null },
    });
    refresh();
    fireEvent.click(screen.getByText(source.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    expect(card.getByText("Home · Orchard · Garden", { exact: true })).toBeVisible();
    expect(card.getByRole("button", { name: "Parent HOME-2 · Spring work" })).toBeVisible();
    expect(card.getByLabelText("Status")).toBeDisabled();
  });

  it("shows a newer placement with cleared project, direction, and parent fields", () => {
    const source = { ...task, revision: 6, parent_task_id: "old-parent" };
    const parent = { ...task, id: source.parent_task_id, number: 2, title: "Earlier grouping" };
    const { refresh } = show(undefined, [source, parent], { features: connectedFeatures() });
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, revision: 6, project_id: null, direction_id: null, parent_task_id: null },
    });
    refresh();
    fireEvent.click(screen.getByText(source.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    expect(card.getByText("Home · No project", { exact: true })).toBeVisible();
    expect(
      card.queryByRole("button", { name: "Parent HOME-2 · Earlier grouping" }),
    ).not.toBeInTheDocument();
    expect(card.getByLabelText("Status")).toBeEnabled();
  });

  it("preserves the form and explains a failed create without producing a saved notice", async () => {
    const { mutateAsync, refresh } = show();
    const mutation = hooks.useTimeTaskMutation();
    mutateAsync.mockImplementationOnce(async (action) => {
      hooks.useTimeTaskMutation.mockReturnValue({
        ...mutation,
        variables: action,
        isError: true,
        error: new TimeTaskError("22023"),
      });
      throw new TimeTaskError("22023");
    });
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    fireEvent.change(form.getByLabelText("Task title"), { target: { value: "Mulch the paths" } });
    await act(async () => fireEvent.click(form.getByRole("button", { name: "Create" })));
    refresh();
    expect(form.getByLabelText("Task title")).toHaveValue("Mulch the paths");
    expect(form.getByRole("alert")).toHaveTextContent(messages.time.task.saveError);
    expect(
      screen.queryByText(messages.time.task.createdNotice, { exact: true }),
    ).not.toBeInTheDocument();
    await act(async () => fireEvent.click(form.getByRole("button", { name: "Create" })));
    expect(screen.getByText(messages.time.task.createdNotice, { exact: true })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "New task" })).not.toBeInTheDocument();
  });

  it("keeps a blocked transition open after a generic rejection so it can be retried", async () => {
    const blocker = { ...task, id: "other", number: 2, title: "Finish irrigation" };
    const mutate = vi
      .fn<TaskFeatures["mutation"]["mutateAsync"]>()
      .mockRejectedValueOnce(new TimeTaskError("22023"))
      .mockResolvedValueOnce("completion-1");
    const features: TaskFeatures = {
      query: featureQuery({
        ...noFeatures,
        relations: [
          { id: "blocks", task_id: blocker.id, related_task_id: task.id, type: "blocks" },
        ],
      }),
      mutation: featureMutation(mutate),
    };
    const { refresh } = show(undefined, [task, blocker], { features });
    fireEvent.click(screen.getByRole("button", { name: `Complete ${task.title}` }));
    const warning = within(screen.getByRole("dialog", { name: "Task is blocked" }));
    await act(async () => fireEvent.click(warning.getByRole("button", { name: "Continue" })));
    features.mutation = {
      ...features.mutation,
      variables: mutate.mock.calls[0][0],
      data: undefined,
      status: "error",
      isIdle: false,
      isPending: false,
      isSuccess: false,
      isError: true,
      error: new TimeTaskError("22023"),
    };
    refresh();
    expect(warning.getByRole("alert")).toHaveTextContent(messages.time.task.featureSaveError);
    expect(warning.getByRole("listitem")).toHaveTextContent("HOME-2 · Finish irrigation");
    expect(screen.queryByRole("dialog", { name: "Complete parent task" })).not.toBeInTheDocument();
    await act(async () => fireEvent.click(warning.getByRole("button", { name: "Continue" })));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("closes only the parent without warning about a child's blocker under the none policy", async () => {
    const child = {
      ...task,
      id: "child",
      number: 2,
      title: "Buy seedlings",
      parent_task_id: task.id,
    };
    const blocker = { ...task, id: "other", number: 3, title: "Finish irrigation" };
    const mutate = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
    const features = {
      query: featureQuery({
        ...noFeatures,
        relations: [
          { id: "blocks", task_id: blocker.id, related_task_id: child.id, type: "blocks" },
        ],
      }),
      mutation: featureMutation(mutate),
    };
    const { refresh } = show(undefined, [task, child, blocker], { features });
    const query = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({
      ...query,
      data: { ...query.data, teams: [{ ...query.data.teams[0], subtask_close_policy: "none" }] },
    });
    refresh();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: `Complete ${task.title}` })),
    );
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: task.revision,
      stateId: done.id,
      mode: undefined,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(messages.time.task.closedNotice, { exact: true })).toBeVisible();
  });

  it("does not reorder when a drag preserves the current sibling order", async () => {
    const sibling = { ...task, id: "sibling", title: "Measure paths", sort_order: 2 };
    const reorder = vi.fn().mockResolvedValue({
      group_id: "new-order",
      results: [
        { index: 0, status: "applied" },
        { index: 1, status: "applied" },
      ],
    });
    show({ mutateAsync: reorder, isPending: false } as never, [task, sibling]);
    await pointerDrop(task.title, sibling.title, 4);
    expect(reorder).not.toHaveBeenCalled();
    expect(screen.queryByText("2 changed · 0 unchanged · 0 failed")).not.toBeInTheDocument();

    await pointerDrop(task.title, sibling.title, 36);
    expect(reorder).toHaveBeenCalledExactlyOnceWith({
      items: [sibling, task].map(({ id, revision }) => ({ task_id: id, revision })),
      action: {
        type: "reorder",
        team_id: task.team_id,
        project_id: task.project_id,
        direction_id: task.direction_id,
        parent_task_id: null,
      },
    });
    expect(screen.getByText("2 changed · 0 unchanged · 0 failed")).toBeVisible();
  });

  it.each(["other parent", "other project", "other direction"] as const)(
    "keeps a subtask in its family on an edge drop into %s",
    async (destination) => {
      const source = { ...task, parent_task_id: "parent", revision: 6 };
      const parent = { ...task, id: "parent", number: 2, title: "Current family" };
      const otherParent = { ...task, id: "other-parent", number: 3, title: "Other family" };
      const target = {
        ...task,
        id: "target",
        number: 4,
        title: "Prepare seeds",
        parent_task_id: destination === "other parent" ? otherParent.id : null,
        project_id: destination === "other project" ? "berries" : task.project_id,
        direction_id:
          destination === "other project"
            ? null
            : destination === "other direction"
              ? "irrigation"
              : task.direction_id,
      };
      const apply = vi.fn();
      const { refresh, mutateAsync } = show(
        { mutateAsync: apply, isPending: false } as never,
        [source, parent, otherParent, target],
        { features: connectedFeatures() },
      );
      const catalog = hooks.useTimeCatalog();
      hooks.useTimeCatalog.mockReturnValue({
        ...catalog,
        data: {
          ...catalog.data,
          projects: [
            ...catalog.data.projects,
            { ...catalog.data.projects[0], id: "berries", name: "Berries" },
          ],
          directions: [
            ...catalog.data.directions,
            { ...catalog.data.directions[0], id: "irrigation", name: "Irrigation" },
          ],
          teams: [...catalog.data.teams, { project_id: "berries", team_id: task.team_id }],
        },
      });
      refresh();
      const targetRow = screen.getByText(target.title, { exact: true }).closest("li")!;
      expect(
        within(targetRow).getByRole("button", { name: `Drag to move ${target.title}` }),
      ).toBeEnabled();
      await pointerDrop(source.title, target.title, 4, () => {
        expect(targetRow).not.toHaveClass("ring-primary");
        expect(targetRow.style.boxShadow).toBe("");
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(apply).not.toHaveBeenCalled();
      expect(mutateAsync).not.toHaveBeenCalled();
    },
  );
});

describe("Task row boundaries", () => {
  const taskRow = (title: string) => screen.getByText(title, { exact: true }).closest("li")!;
  const taskActions = (title: string) =>
    screen.getByRole("button", { name: `Actions for ${title}` });
  const openActions = (title: string) => fireEvent.keyDown(taskActions(title), { key: "Enter" });
  const menuLabels = () => screen.getAllByRole("menuitem").map(({ textContent }) => textContent);
  const closeActions = () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

  it("caps hierarchy indentation and shows status, blockers and labels in the applicable rows", () => {
    vi.setSystemTime(new Date("2027-01-08T12:00:00Z"));
    const root = { ...task, due_date: "2027-01-08" };
    const first = { ...task, id: "child", number: 2, title: "Child", parent_task_id: root.id };
    const second = {
      ...first,
      id: "grandchild",
      number: 3,
      title: "Grandchild",
      parent_task_id: first.id,
    };
    const third = {
      ...first,
      id: "third",
      number: 4,
      title: "Third level",
      parent_task_id: second.id,
    };
    const last = {
      ...first,
      id: "last",
      number: 5,
      title: "Fourth level",
      parent_task_id: third.id,
      state_id: done.id,
      completed_at: "2027-01-08",
      due_date: "2027-01-07",
    };
    const blocker = {
      ...task,
      id: "blocker",
      number: 6,
      title: "Check the soil",
      due_date: "2027-01-07",
    };
    const label = {
      id: "urgent",
      team_id: root.team_id,
      name: "Outdoor work",
      color: "blue",
      revision: 1,
      parent_label_id: null,
      is_group: false,
      archived_at: null,
    };
    const rows = [root, first, second, third, last, blocker];
    show(undefined, rows, {
      features: {
        query: featureQuery({
          labels: [label],
          assignments: [{ task_id: root.id, label_id: label.id }],
          relations: [
            { id: "open-block", task_id: blocker.id, related_task_id: root.id, type: "blocks" },
            { id: "closed-block", task_id: blocker.id, related_task_id: last.id, type: "blocks" },
          ],
        }),
        mutation: featureMutation(),
      },
    });
    selectFilter("View", "All tasks");
    selectFilter("Group by", "Status");
    expect(rows.map(({ title }) => taskRow(title).style.marginInlineStart)).toEqual([
      "",
      "20px",
      "40px",
      "60px",
      "60px",
      "",
    ]);
    const rootDetails = within(taskRow(root.title));
    const childDetails = within(taskRow(first.title));
    const finishedDetails = within(taskRow(last.title));
    expect(rootDetails.queryByText("Todo", { exact: true })).not.toBeInTheDocument();
    expect(rootDetails.getByText("1/4 subtasks closed")).toBeVisible();
    expect(rootDetails.getByText("Task is blocked")).toBeVisible();
    expect(rootDetails.getByTitle("Outdoor work · Home")).toBeVisible();
    expect(rootDetails.getByText("Jan 8, 2027")).not.toHaveClass("text-destructive");
    expect(
      rootDetails.getByRole("button", { name: `Complete ${root.title}` }).querySelector("svg"),
    ).not.toHaveClass("text-teal-700");
    expect(childDetails.getByText("Todo", { exact: true })).toBeVisible();
    expect(childDetails.getByText("Subtask", { exact: true })).toBeVisible();
    expect(childDetails.queryByText(label.name)).not.toBeInTheDocument();
    expect(within(taskRow(blocker.title)).getByText("Jan 7, 2027")).toHaveClass("text-destructive");
    expect(within(taskRow(blocker.title)).queryByText(/subtasks closed/)).not.toBeInTheDocument();
    expect(finishedDetails.getByText("Done", { exact: true })).toBeVisible();
    expect(finishedDetails.queryByText("Task is blocked")).not.toBeInTheDocument();
    expect(finishedDetails.getByText("Jan 7, 2027")).not.toHaveClass("text-destructive");
    expect(
      finishedDetails.getByRole("button", { name: `Reopen ${last.title}` }).querySelector("svg"),
    ).toHaveClass("text-teal-700");
    selectFilter("Group by", "None");
    expect(within(taskRow(root.title)).getByText("Todo", { exact: true })).toBeVisible();
  });

  it("moves a row down to its next visible sibling and hides impossible manual moves", async () => {
    const middle = {
      ...task,
      id: "middle",
      number: 2,
      title: "Middle sibling",
      sort_order: 2,
      revision: 3,
    };
    const end = {
      ...task,
      id: "end",
      number: 3,
      title: "Last sibling",
      sort_order: 3,
      revision: 4,
    };
    const isolated = {
      ...task,
      id: "isolated",
      number: 4,
      title: "Separate lane",
      project_id: null,
      direction_id: null,
    };
    const batch = vi.fn().mockResolvedValue({
      group_id: "moved-down",
      results: [0, 1].map((index) => ({ index, status: "applied" })),
    });
    show({ mutateAsync: batch, isPending: false } as never, [task, middle, end, isolated]);
    for (const [title, options] of [
      [task.title, ["Move down"]],
      [middle.title, ["Move up", "Move down"]],
      [end.title, ["Move up"]],
      [isolated.title, []],
    ] as const) {
      openActions(title);
      expect(menuLabels().filter((label) => label === "Move down" || label === "Move up")).toEqual(
        options,
      );
      closeActions();
    }
    openActions(task.title);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Move down" })));
    expect(batch).toHaveBeenCalledExactlyOnceWith({
      items: [
        { task_id: middle.id, revision: middle.revision },
        { task_id: task.id, revision: task.revision },
      ],
      action: {
        type: "reorder",
        team_id: task.team_id,
        parent_task_id: null,
        project_id: task.project_id,
        direction_id: task.direction_id,
      },
    });
    expect(await screen.findByText("2 changed · 0 unchanged · 0 failed")).toBeVisible();
    selectFilter("Sort by", "Due date");
    openActions(middle.title);
    expect(menuLabels()).not.toContain("Move up");
    expect(menuLabels()).not.toContain("Move down");
  });

  it("shows mobile selection only in that mode and blocks actions on read-only and offline rows", () => {
    const readOnly = {
      ...task,
      id: "other-team-task",
      number: 2,
      title: "Other team task",
      team_id: "other-team",
      state_id: "other-todo",
    };
    const workspaceWithOtherTeam = {
      ...workspace,
      teams: [
        ...workspace.teams,
        { ...workspace.teams[0], id: "other-team", name: "Other team", key: "OTHER" },
      ],
    };
    const batch = vi.fn();
    const { refresh, mutateAsync } = show(
      { mutateAsync: batch, isPending: false } as never,
      [task, readOnly],
      {
        initialWorkspace: workspaceWithOtherTeam,
      },
    );
    taskSnapshot([task, readOnly], {
      states: [todo, done, { ...todo, id: "other-todo", team_id: "other-team" }],
    });
    refresh();
    const selection = screen.getByRole("checkbox", { name: `Select ${task.title}` });
    const label = selection.closest("label");
    expect(label).toHaveClass("hidden");
    expect(
      screen.queryByRole("checkbox", { name: `Select ${readOnly.title}` }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: `Actions for ${readOnly.title}` }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select tasks" }));
    expect(label).toHaveClass("grid");
    expect(label).not.toHaveClass("hidden");
    fireEvent.click(selection);
    expect(selection).toBeChecked();
    expect(taskRow(task.title)).toHaveClass("bg-muted/50");
    expect(taskRow(readOnly.title)).not.toHaveClass("bg-muted/50");
    fireEvent.click(screen.getByRole("button", { name: "Reorder tasks" }));
    expect(label).toHaveClass("hidden");
    expect(screen.getByRole("button", { name: `Drag to move ${task.title}` })).toBeVisible();

    const state = Object.getOwnPropertyDescriptor(navigator, "onLine");
    try {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      act(() => window.dispatchEvent(new Event("offline")));
      expect(selection).toBeDisabled();
      expect(taskActions(task.title)).toBeDisabled();
      expect(screen.getByRole("button", { name: `Complete ${task.title}` })).toBeDisabled();
      expect(batch).not.toHaveBeenCalled();
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      if (state) Object.defineProperty(navigator, "onLine", state);
      else Reflect.deleteProperty(navigator, "onLine");
      act(() => window.dispatchEvent(new Event("online")));
    }
    expect(taskActions(task.title)).toBeEnabled();
    hooks.useTimeTaskMutation.mockReturnValue({ ...hooks.useTimeTaskMutation(), isPending: true });
    refresh();
    expect(taskActions(task.title)).toBeDisabled();
    expect(selection).toBeDisabled();
  });

  it("handles an unknown workflow state and suppresses transitions on duplicate or unconfigured rows", async () => {
    const unknown = { ...task, state_id: "unrecognized", title: "Unknown state task" };
    const duplicateState = {
      ...done,
      id: "duplicate",
      name: "Duplicate",
      type: "canceled",
      is_duplicate_state: true,
    };
    const duplicate = {
      ...task,
      id: "duplicate-task",
      number: 2,
      state_id: duplicateState.id,
      title: "Duplicate task",
    };
    const { refresh, mutateAsync } = show(undefined, [unknown, duplicate]);
    taskSnapshot([unknown, duplicate], { states: [todo, done, duplicateState] });
    refresh();
    selectFilter("View", "All tasks");
    selectFilter("Group by", "None");
    const complete = screen.getByRole("button", { name: `Complete ${unknown.title}` });
    expect(complete).toHaveAttribute("title", "Unknown status");
    expect(screen.getByRole("button", { name: `Reopen ${duplicate.title}` })).toBeDisabled();
    await act(async () => fireEvent.click(complete));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: unknown.id,
      revision: unknown.revision,
      patch: { state_id: done.id },
    });
    taskSnapshot([unknown, duplicate], {
      states: [todo, { ...done, is_type_default: false }, duplicateState],
    });
    refresh();
    expect(complete).toBeDisabled();
    fireEvent.click(complete);
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("keeps subtask and archive actions within their applicable rows", async () => {
    const child = {
      ...task,
      id: "child",
      number: 2,
      title: "Garden child",
      revision: 7,
      parent_task_id: task.id,
    };
    const { refresh, mutateAsync } = show(
      { mutateAsync: vi.fn(), isPending: false } as never,
      [task, child],
      {
        features: {
          query: featureQuery({ labels: [], assignments: [], relations: [] }),
          mutation: featureMutation(),
        },
      },
    );
    openActions(task.title);
    expect(menuLabels()).toContain("New subtask");
    expect(menuLabels()).not.toContain("Make top-level");
    expect(menuLabels()).not.toContain("Archive");
    expect(screen.getByRole("menuitem", { name: "Move to Trash" })).toHaveClass("text-destructive");
    fireEvent.click(screen.getByRole("menuitem", { name: "New subtask" }));
    const create = within(screen.getByRole("dialog"));
    expect(create.getByText(task.title)).toBeVisible();
    expect(create.getByLabelText("Team")).toBeDisabled();
    expect(create.queryByLabelText("Project")).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(create.getByRole("button", { name: "Cancel" }));
    openActions(child.title);
    expect(menuLabels()).not.toContain("New subtask");
    expect(menuLabels()).not.toContain("Move…");
    await act(async () =>
      fireEvent.click(screen.getByRole("menuitem", { name: "Make top-level" })),
    );
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: child.id,
      revision: child.revision,
      patch: { parent_task_id: null },
    });
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        directions: [{ ...catalog.data.directions[0], closed_at: "2027-01-03T00:00:00Z" }],
      },
    });
    refresh();
    openActions(child.title);
    expect(menuLabels()).toEqual(["Move to Trash"]);
  });

  it.each([
    { destination: "subtask", height: 20, parent: task.id },
    { destination: "top level", height: 4, parent: null },
    { destination: "another project", height: 36, parent: null },
  ] as const)(
    "highlights only the receiving row while dragging to $destination",
    async ({ destination, height, parent }) => {
      const target =
        destination === "another project"
          ? { ...task, project_id: "berries", direction_id: null }
          : task;
      const source = {
        ...task,
        id: "drag-source",
        number: 2,
        title: "Drag source",
        revision: 6,
        sort_order: 2,
        parent_task_id: destination === "top level" ? target.id : null,
      };
      const batch = vi.fn().mockResolvedValue({ results: [{ index: 0, status: "applied" }] });
      const { refresh, mutateAsync } = show(
        { mutateAsync: batch, isPending: false } as never,
        [target, source],
        {
          features: {
            query: featureQuery({ labels: [], assignments: [], relations: [] }),
            mutation: featureMutation(),
          },
        },
      );
      if (destination === "another project") {
        const catalog = hooks.useTimeCatalog();
        hooks.useTimeCatalog.mockReturnValue({
          ...catalog,
          data: {
            ...catalog.data,
            projects: [
              ...catalog.data.projects,
              { ...catalog.data.projects[0], id: "berries", number: 2, name: "Berries" },
            ],
            teams: [...catalog.data.teams, { project_id: "berries", team_id: task.team_id }],
          },
        });
        refresh();
      }
      const targetRow = taskRow(target.title);
      const sourceRow = taskRow(source.title);
      expect(targetRow).not.toHaveClass("ring-primary");
      await pointerDrop(source.title, target.title, height, () => {
        expect(targetRow).toHaveClass("bg-primary/10", "ring-primary");
        expect(sourceRow).not.toHaveClass("ring-primary");
      });
      expect(targetRow).not.toHaveClass("ring-primary");
      if (destination === "another project") {
        const dialog = within(screen.getByRole("dialog", { name: "Move to Berries" }));
        expect(dialog.getByText(source.title)).toBeVisible();
        expect(batch).not.toHaveBeenCalled();
        await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Apply" })));
        expect(batch).toHaveBeenCalledExactlyOnceWith({
          items: [{ task_id: source.id, revision: source.revision }],
          action: { type: "move", project_id: "berries", direction_id: null },
        });
      } else {
        expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
          type: "update",
          id: source.id,
          revision: source.revision,
          patch: { parent_task_id: parent },
        });
        expect(batch).not.toHaveBeenCalled();
      }
    },
  );
});

describe("Task panel boundaries", () => {
  const secondTeam = { ...workspace.teams[0], id: "office", key: "OFF", name: "Office" };
  const bothTeams = {
    ...workspace,
    teams: [...workspace.teams, secondTeam],
    links: [...workspace.links, { ...workspace.links[0], team_id: secondTeam.id }],
  };
  const blankFeatures = (): TaskFeatures => ({
    query: featureQuery({ labels: [], assignments: [], relations: [] }),
    mutation: featureMutation(),
  });
  const options = (label: HTMLElement) =>
    within(label)
      .getAllByRole("option")
      .map((option) => option.textContent);
  const openTask = (title = task.title) =>
    fireEvent.click(screen.getByText(title, { exact: true }));
  const closeDialog = (name: string) =>
    fireEvent.click(
      within(screen.getByRole("dialog", { name })).getByRole("button", { name: "Cancel" }),
    );
  const menu = (name: string, item: string) => {
    fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: item }));
  };

  it("keeps creation and label management tied to their independent permissions", () => {
    const features = blankFeatures();
    const plainMember = { ...workspace, me: { ...member, role: "member" } };
    const teamMember = { ...plainMember, links: [{ ...workspace.links[0], team_role: "member" }] };
    const noActiveTeam = {
      ...teamMember,
      teams: [{ ...workspace.teams[0], archived_at: "2027-01-03" }],
    };
    const { refresh, mutateAsync } = show(undefined, [task], {
      features,
      initialWorkspace: teamMember,
    });
    expect(screen.getByRole("button", { name: "New task" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Manage labels" })).not.toBeInTheDocument();
    refresh({ ...teamMember, me: { ...member, role: "guest" } });
    expect(screen.queryByRole("button", { name: "New task" })).not.toBeInTheDocument();
    refresh(noActiveTeam);
    expect(screen.queryByRole("button", { name: "New task" })).not.toBeInTheDocument();
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();

    refresh(workspace);
    fireEvent.click(screen.getByRole("button", { name: "Manage labels" }));
    expect(screen.getByRole("dialog", { name: "Labels" })).toBeVisible();
    expect(features.mutation.reset).toHaveBeenCalledOnce();
    refresh({ ...workspace, me: { ...member, role: "guest" } });
    expect(screen.queryByRole("dialog", { name: "Labels" })).not.toBeInTheDocument();
    expect(features.mutation.mutateAsync).not.toHaveBeenCalled();

    refresh(workspace);
    expect(screen.getByRole("dialog", { name: "Labels" })).toBeVisible();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Labels" }), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(screen.getByRole("dialog", { name: "New task" })).toBeVisible();
    refresh({ ...workspace, me: { ...member, role: "guest" } });
    expect(screen.queryByRole("dialog", { name: "New task" })).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("shows cached tasks offline without offering online retries or bulk edits", () => {
    const features = blankFeatures();
    const batch = { mutateAsync: vi.fn(), isPending: false } as never;
    const { refresh } = show(batch, [task], { features });
    const cached = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({ ...cached, isError: true });
    features.query = featureQuery({ labels: [], assignments: [], relations: [] }, true);
    refresh();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Select tasks" })).toBeDisabled();
    expect(screen.queryByText(messages.time.task.offline)).not.toBeInTheDocument();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => window.dispatchEvent(new Event("offline")));
      expect(screen.getByRole("status")).toHaveTextContent(messages.time.task.offline);
      expect(screen.getByText(task.title, { exact: true })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      features.query = blankFeatures().query;
      refresh();
      expect(screen.getByRole("button", { name: "Select tasks" })).toBeDisabled();
      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
      expect(screen.getByRole("button", { name: "Select tasks" })).toBeEnabled();
      expect(screen.getByRole("alert")).toHaveTextContent(messages.time.task.loadError);
    } finally {
      online.mockRestore();
    }
  });

  it("counts active filters and scopes options to the selected project and team", () => {
    const agent = { ...member, id: "agent", display_name: "Scheduler", kind: "agent" };
    const visitor = { ...member, id: "visitor", display_name: "Ada" };
    const label = {
      id: "home-label",
      name: "Water",
      team_id: task.team_id,
      color: "blue",
      archived_at: null,
      is_group: false,
      parent_label_id: null,
      revision: 1,
    };
    const taskWithOwner = { ...task, assignee_member_id: visitor.id };
    const { refresh } = show(undefined, [taskWithOwner], {
      initialWorkspace: {
        ...bothTeams,
        members: [member, agent, visitor],
        links: [...bothTeams.links, { ...bothTeams.links[0], member_id: visitor.id }],
      },
      features: {
        query: featureQuery({
          labels: [
            label,
            { ...label, id: "other-label", team_id: secondTeam.id, name: "Office work" },
          ],
          assignments: [{ task_id: task.id, label_id: label.id }],
          relations: [],
        }),
        mutation: featureMutation(),
      },
    });
    const otherStatus = { ...todo, id: "office-todo", team_id: secondTeam.id, name: "Intake" };
    const formerStatus = { ...todo, id: "legacy-todo", team_id: "removed-team", name: "Imported" };
    taskSnapshot([taskWithOwner], { states: [todo, done, otherStatus, formerStatus] });
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        projects: [
          ...catalog.data.projects,
          { ...catalog.data.projects[0], id: "other-project", name: "Greenhouse" },
        ],
        directions: [
          ...catalog.data.directions,
          {
            ...catalog.data.directions[0],
            id: "other-direction",
            project_id: "other-project",
            name: "Roof",
          },
        ],
      },
    });
    refresh();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(filterOptions("Filter by status")).toEqual([
      "Any",
      "Todo · HOME",
      "Done · HOME",
      "Intake · OFF",
      "Imported",
    ]);
    expect(filterOptions("Filter by assignee")).toEqual(["Any", "Unassigned", "Ana", "Ada"]);
    selectFilter("View", "All tasks");
    expect(screen.getByRole("button", { name: "Filters" })).toBeVisible();
    selectFilter("Group by", "None");
    expect(screen.getByRole("button", { name: "Filters" })).toBeVisible();
    selectFilter("Sort by", "Due date");
    expect(screen.getByRole("button", { name: "Filters · 1" })).toBeVisible();
    selectFilter("Filter by team", "Home");
    expect(filterOptions("Filter by status")).toEqual(["Any", "Todo", "Done"]);
    expect(filterOptions("Filter by label")).toEqual(["Any", "Water · Home"]);
    selectFilter("Filter by project", "Orchard");
    expect(filterOptions("Filter by direction")).toEqual(["Any", "Garden"]);
    selectFilter("Filter by direction", "Garden");
    selectFilter("Filter by status", "Todo");
    selectFilter("Filter by assignee", "Ada");
    selectFilter("Filter by priority", "High");
    selectFilter("Filter by label", "Water · Home");
    expect(screen.getByRole("button", { name: "Filters · 8" })).toBeVisible();
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
    selectFilter("Filter by priority", "Low");
    expect(screen.getByRole("status")).toHaveTextContent(messages.time.task.empty);
    selectFilter("Filter by priority", "Any");
    selectFilter("Filter by assignee", "Unassigned");
    expect(screen.getByRole("status")).toHaveTextContent(messages.time.task.empty);

    selectFilter("Filter by label", "Water · Home");
    selectFilter("Filter by team", "All teams");
    expect(filterTrigger("Filter by label")).toHaveTextContent("Water · Home");
    expect(filterTrigger("Filter by status")).toHaveTextContent("Any");
    selectFilter("Filter by team", "Home");
    expect(filterTrigger("Filter by label")).toHaveTextContent("Water · Home");
    selectFilter("Filter by team", "Office");
    expect(filterTrigger("Filter by label")).toHaveTextContent("Any");
  });

  it("confines save errors to the matching panel and restores list feedback on close", () => {
    const features = blankFeatures();
    const { refresh } = show(undefined, [task], { features });
    const mutation = hooks.useTimeTaskMutation();
    const taskFailure = {
      ...mutation,
      isError: true,
      error: new TimeTaskError("PT409"),
      variables: { type: "update", id: task.id },
    };
    hooks.useTimeTaskMutation.mockReturnValue(taskFailure);
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent(messages.time.task.stale);
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const create = within(screen.getByRole("dialog", { name: "New task" }));
    expect(create.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("alert", { hidden: true })).toHaveLength(0);
    hooks.useTimeTaskMutation.mockReturnValue({ ...taskFailure, variables: { type: "create" } });
    refresh();
    expect(create.getByRole("alert")).toHaveTextContent(messages.time.task.stale);
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
    closeDialog("New task");
    expect(screen.getByRole("alert")).toHaveTextContent(messages.time.task.stale);

    hooks.useTimeTaskMutation.mockReturnValue(mutation);
    features.mutation = {
      ...features.mutation,
      isError: true,
      error: new TimeTaskError("PT409"),
    } as TaskFeatures["mutation"];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent(messages.time.task.featureStale);
    fireEvent.click(screen.getByRole("button", { name: "Manage labels" }));
    expect(
      within(screen.getByRole("dialog", { name: "Labels" })).getByRole("alert"),
    ).toHaveTextContent(messages.time.task.featureStale);
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Labels" }), { key: "Escape" });
    openTask();
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(
      messages.time.task.featureStale,
    );
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
  });

  it("keeps the active view's closure notice until the All tasks action clears it", async () => {
    const { mutateAsync } = show();
    selectFilter("View", "All tasks");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: `Complete ${task.title}` })),
    );
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: { state_id: done.id },
    });
    expect(screen.queryByText(messages.time.task.closedNotice)).not.toBeInTheDocument();
    selectFilter("View", "Active");
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(messages.time.task.closedNotice);
    fireEvent.click(within(notice).getByRole("button", { name: "All tasks" }));
    expect(filterTrigger("View")).toHaveTextContent("All tasks");
    selectFilter("View", "Active");
    expect(screen.queryByText(messages.time.task.closedNotice)).not.toBeInTheDocument();
  });

  it("keeps a pending or denied detail selectable without exposing the cached record", () => {
    const { refresh } = show();
    const refetch = vi.fn();
    hooks.useTimeTaskDetail.mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false,
      refetch,
    });
    refresh();
    openTask();
    expect(screen.getByRole("dialog", { name: messages.common.loading })).toBeVisible();
    hooks.useTimeTaskDetail.mockReturnValue({
      data: detail,
      isPending: false,
      isError: true,
      error: new TimeTaskError("42501"),
      refetch,
    });
    refresh();
    const denied = within(screen.getByRole("dialog", { name: messages.time.task.unavailableTask }));
    expect(denied.queryByText(detail.description!)).not.toBeInTheDocument();
    fireEvent.click(denied.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
    hooks.useTimeTaskDetail.mockReturnValue({ data: detail, isPending: false, isError: false });
    refresh();
    expect(within(screen.getByRole("dialog")).getByText(detail.description!)).toBeVisible();
  });

  it("keeps bulk selection and reordering exclusive when either mode is turned off", () => {
    const { refresh } = show({ mutateAsync: vi.fn(), isPending: false } as never);
    fireEvent.click(screen.getByRole("button", { name: "Reorder tasks" }));
    selectFilter("Sort by", "Due date");
    fireEvent.click(screen.getByRole("button", { name: "Done reordering" }));
    expect(filterTrigger("Sort by")).toHaveTextContent("Due date");
    expect(screen.getByRole("button", { name: "Reorder tasks" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Select tasks" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Select tasks" }));
    fireEvent.click(screen.getByRole("button", { name: "Reorder tasks" }));
    expect(screen.getByRole("button", { name: "Done reordering" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Select tasks" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Select tasks" }));
    expect(screen.getByRole("button", { name: "Reorder tasks" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Done selecting" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    refresh({ ...workspace, me: { ...member, role: "guest" } });
    expect(screen.queryByRole("button", { name: "Done selecting" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reorder tasks" })).not.toBeInTheDocument();
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
  });

  it("keeps bulk state choices scoped to cached targets, including when a stale target disappears", () => {
    const archived = {
      ...task,
      id: "archived",
      title: "Archived beds",
      archived_at: "2027-01-03",
      state_id: done.id,
    };
    const office = {
      ...task,
      id: "office-task",
      title: "Review invoices",
      team_id: secondTeam.id,
      state_id: "office-todo",
    };
    const apply = vi.fn();
    const { refresh } = show(
      { mutateAsync: apply, isPending: false } as never,
      [task, archived, office],
      { initialWorkspace: bothTeams },
    );
    const officeTodo = { ...todo, id: "office-todo", name: "Review", team_id: secondTeam.id };
    const homeTriage = { ...todo, id: "home-triage", name: "Triage", type: "triage" };
    const officeTriage = { ...homeTriage, id: "office-triage", team_id: secondTeam.id };
    const cached = taskSnapshot([task, archived, office], {
      states: [todo, done, homeTriage, officeTodo, officeTriage],
    });
    const full = {
      ...cached.data,
      teams: [
        cached.data.teams[0],
        { id: secondTeam.id, estimate_unit: "minutes", triage_enabled: true },
      ],
    };
    hooks.useTimeTasks.mockReturnValue({ ...cached, data: full });
    refresh();

    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${task.title}` }));
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${office.title}` }));
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
    fireEvent.change(dialog.getByLabelText("Action"), { target: { value: "state" } });
    expect(options(dialog.getByLabelText("Status"))).toEqual([
      "Choose a value",
      "HOME · Todo",
      "HOME · Done",
      "OFF · Review",
      "OFF · Triage",
    ]);
    hooks.useTimeTasks.mockReturnValue({ ...cached, data: { ...full, tasks: [task, archived] } });
    refresh();
    expect(options(dialog.getByLabelText("Status"))).toEqual([
      "Choose a value",
      "HOME · Todo",
      "HOME · Done",
    ]);
    expect(dialog.getByRole("button", { name: "Apply" })).toBeDisabled();
    closeDialog("Bulk edit");
    expect(apply).not.toHaveBeenCalled();

    selectFilter("View", "Archive");
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${archived.title}` }));
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    const archivedDialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
    expect(options(archivedDialog.getByLabelText("Action"))).toEqual([
      "Choose an action",
      "Restore from archive",
      "Move to Trash",
    ]);
    hooks.useTimeTasks.mockReturnValue({ ...cached, data: { ...full, tasks: [task] } });
    refresh();
    expect(
      within(archivedDialog.getByLabelText("Action")).queryByRole("option", {
        name: "Restore from archive",
      }),
    ).not.toBeInTheDocument();
  });

  it("uses the open descendant blockers and explicit closure policy for a mixed bulk selection", () => {
    const child = {
      ...task,
      id: "child",
      number: 2,
      title: "Check irrigation",
      parent_task_id: task.id,
    };
    const closedChild = {
      ...child,
      id: "done-child",
      number: 3,
      title: "Clean tools",
      state_id: done.id,
      completed_at: "2027-01-03",
    };
    const other = {
      ...task,
      id: "other",
      number: 4,
      title: "Reconcile garden spending",
      state_id: done.id,
    };
    const blocker = { ...task, id: "blocker", number: 5, title: "Buy replacement hose" };
    const irrelevant = {
      ...task,
      id: "irrelevant",
      number: 6,
      title: "Old blocker on closed child",
    };
    const rows = [task, child, closedChild, other, blocker, irrelevant];
    const { refresh } = show({ mutateAsync: vi.fn(), isPending: false } as never, rows, {
      features: {
        query: featureQuery({
          labels: [],
          assignments: [],
          relations: [
            { id: "open", task_id: blocker.id, related_task_id: child.id, type: "blocks" },
            {
              id: "closed",
              task_id: irrelevant.id,
              related_task_id: closedChild.id,
              type: "blocks",
            },
          ],
        }),
        mutation: featureMutation(),
      },
    });
    const cached = taskSnapshot(rows);
    const simulatePolicy = (policy: "ask" | "cascade") => {
      hooks.useTimeTasks.mockReturnValue({
        ...cached,
        data: {
          ...cached.data,
          teams: [{ ...cached.data.teams[0], subtask_close_policy: policy }],
        },
      });
      refresh();
    };
    simulatePolicy("ask");
    selectFilter("View", "All tasks");
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${other.title}` }));
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${task.title}` }));
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
    const action = dialog.getByLabelText("Action");
    hooks.useTimeTasks.mockReturnValue({
      ...cached,
      data: {
        ...cached.data,
        tasks: rows.map((row) =>
          row.id === other.id ? { ...row, archived_at: "2027-01-03" } : row,
        ),
      },
    });
    refresh();
    expect(within(action).getByRole("option", { name: "Archive" })).toBeEnabled();
    expect(
      within(action).queryByRole("option", { name: "Restore from archive" }),
    ).not.toBeInTheDocument();
    fireEvent.change(action, { target: { value: "trash" } });
    expect(dialog.getByLabelText("Subtasks")).toHaveDisplayValue(
      "Move subtasks to Trash with their parent",
    );
    fireEvent.change(action, { target: { value: "complete" } });
    expect(dialog.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      `HOME-5 · ${blocker.title}`,
    ]);
    expect(dialog.getByRole("button", { name: "Apply" })).toBeDisabled();
    simulatePolicy("cascade");
    expect(dialog.queryByLabelText("Subtasks")).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Apply" })).toBeEnabled();
    hooks.useTimeTasks.mockReturnValue({ ...cached, data: { ...cached.data, teams: [] } });
    refresh();
    expect(dialog.getByLabelText("Subtasks")).toBeEnabled();
    expect(dialog.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("offers task planning actions only when the current panel permits the operation", () => {
    const goal: TimeGoalPeriod = {
      id: "goal",
      project_id: "project-1",
      title: "Prepare orchard",
      week_start: "2027-01-04",
      success_criterion: null,
      outcome_note: null,
      completed_at: null,
      period_closed_at: null,
      continued_from_goal_id: null,
      revision: 6,
      sort_order: 0,
      status: "in_progress",
      taskIds: [task.id],
      completedTaskIds: [],
      workSeconds: 0,
      taskBindings: [],
      directionBindings: [],
    };
    hooks.useTimeGoalPeriods.mockReturnValue({ data: [goal] });
    const noProject = {
      ...task,
      id: "no-project",
      title: "Water the plants",
      project_id: null,
      direction_id: null,
    };
    const { refresh } = show(undefined, [task, noProject], { planning: true });
    openTask();
    const planning = within(screen.getByRole("region", { name: "Planning" }));
    const planningButtons = () =>
      planning.queryAllByRole("button").map((button) => button.textContent);
    expect(planningButtons()).toEqual(["Schedule", "Repeat…", "Add to goal", "Remove from goal"]);
    fireEvent.click(planning.getByRole("button", { name: "Schedule" }));
    expect(
      within(screen.getByRole("dialog", { name: "Add slot" })).getByText("HOME-1 · Plan garden"),
    ).toBeVisible();
    closeDialog("Add slot");
    fireEvent.click(planning.getByRole("button", { name: "Repeat…" }));
    expect(screen.getByRole("dialog", { name: messages.time.repeat.create })).toBeVisible();
    closeDialog(messages.time.repeat.create);

    const mutation = hooks.useTimeTaskMutation();
    hooks.useTimeTaskMutation.mockReturnValue({ ...mutation, isPending: true });
    refresh();
    expect(planningButtons()).toEqual([]);
    hooks.useTimeTaskMutation.mockReturnValue(mutation);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => window.dispatchEvent(new Event("offline")));
      expect(planningButtons()).toEqual([]);
      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
      expect(planningButtons()).toContain("Schedule");
    } finally {
      online.mockRestore();
    }
    hooks.useTimeTaskDetail.mockReturnValue({
      data: detail,
      isPending: false,
      isError: true,
      error: new TimeTaskError("503"),
    });
    refresh();
    expect(planningButtons()).toEqual([]);
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, revision: 8, state_id: done.id, id: task.id },
      isError: false,
    });
    refresh();
    expect(planning.queryByRole("button", { name: "Schedule" })).not.toBeInTheDocument();
    expect(planning.getByRole("button", { name: "Remove from goal" })).toBeEnabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, id: noProject.id, title: noProject.title },
      isError: false,
    });
    refresh();
    openTask(noProject.title);
    const withoutProject = within(screen.getByRole("region", { name: "Planning" }));
    expect(withoutProject.getByRole("button", { name: "Schedule" })).toBeEnabled();
    expect(withoutProject.getByRole("button", { name: "Repeat…" })).toBeEnabled();
    expect(withoutProject.queryByRole("button", { name: "Add to goal" })).not.toBeInTheDocument();
  });

  it("keeps labels under archived groups out of the editor and drops edits when the detail fails", async () => {
    const rootLabel = {
      id: "live-label",
      name: "Keep visible",
      team_id: null,
      archived_at: null,
      color: "blue",
      parent_label_id: null,
      is_group: false,
      revision: 1,
    };
    const hiddenGroup = {
      ...rootLabel,
      id: "hidden-group",
      name: "Old labels",
      is_group: true,
      archived_at: "2027-01-03",
    };
    const hiddenChild = {
      ...rootLabel,
      id: "hidden-child",
      name: "Dug up",
      parent_label_id: hiddenGroup.id,
    };
    const assigned = { ...rootLabel, id: "assigned", name: "Already assigned" };
    const other = { ...task, id: "other", title: "The related task", number: 2 };
    const mutate = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
    const features: TaskFeatures = {
      query: featureQuery({
        labels: [rootLabel, hiddenGroup, hiddenChild, assigned],
        assignments: [{ task_id: task.id, label_id: assigned.id }],
        relations: [
          { id: "relation", task_id: task.id, related_task_id: other.id, type: "related" },
        ],
      }),
      mutation: featureMutation(mutate),
    };
    const { refresh } = show(undefined, [task, other], { features });
    hooks.useTimeTaskDetail.mockReturnValue({ data: { ...detail, revision: 5 }, isError: false });
    refresh();
    openTask();
    const card = within(screen.getByRole("dialog"));
    expect(options(card.getByLabelText("Assign label"))).toEqual([
      "Choose a label",
      "Keep visible · Workspace",
    ]);
    await act(async () =>
      fireEvent.change(card.getByLabelText("Assign label"), { target: { value: rootLabel.id } }),
    );
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      type: "setLabel",
      taskId: task.id,
      revision: 5,
      labelId: rootLabel.id,
      assigned: true,
    });
    features.mutation = { ...features.mutation, isPending: true } as TaskFeatures["mutation"];
    refresh();
    expect(card.queryByLabelText("Assign label")).not.toBeInTheDocument();
    expect(card.getByRole("button", { name: "Add relation" })).toBeDisabled();
    features.mutation = featureMutation(mutate);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => window.dispatchEvent(new Event("offline")));
      expect(card.queryByLabelText("Assign label")).not.toBeInTheDocument();
      expect(card.getByRole("button", { name: "Add relation" })).toBeDisabled();
      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
      expect(card.getByLabelText("Assign label")).toBeEnabled();
    } finally {
      online.mockRestore();
    }
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, revision: 5 },
      isError: true,
      error: new TimeTaskError("503"),
    });
    refresh();
    expect(card.getByRole("alert")).toHaveTextContent(messages.time.task.loadError);
    expect(card.queryByLabelText("Assign label")).not.toBeInTheDocument();
    expect(card.queryByRole("button", { name: "Add relation" })).not.toBeInTheDocument();
    expect(card.getByText(other.title, { exact: false })).toBeVisible();
  });

  it("leaves a failed family decision open and puts its error in that dialog only", async () => {
    const child = {
      ...task,
      id: "child",
      number: 2,
      title: "Check irrigation",
      parent_task_id: task.id,
    };
    const mutate = vi
      .fn<TaskFeatures["mutation"]["mutateAsync"]>()
      .mockRejectedValueOnce(new TimeTaskError("PT409"))
      .mockResolvedValueOnce("completed");
    const features = { ...blankFeatures(), mutation: featureMutation(mutate) };
    const { refresh } = show(undefined, [task, child], { features });
    openTask();
    const card = within(screen.getByRole("dialog"));
    fireEvent.change(card.getByLabelText("Status"), { target: { value: done.id } });
    const confirm = within(screen.getByRole("dialog", { name: "Complete parent task" }));
    const onlyParent = confirm.getByRole("button", { name: "Only the parent" });
    await act(async () => fireEvent.click(onlyParent));
    features.mutation = {
      ...features.mutation,
      isError: true,
      error: new TimeTaskError("PT409"),
    } as TaskFeatures["mutation"];
    refresh();
    expect(confirm.getByRole("alert")).toHaveTextContent(messages.time.task.featureStale);
    expect(card.queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
    await act(async () => fireEvent.click(onlyParent));
    expect(screen.queryByRole("dialog", { name: "Complete parent task" })).not.toBeInTheDocument();
    expect(mutate.mock.calls).toEqual(
      Array(2).fill([
        {
          type: "complete",
          taskId: task.id,
          stateId: done.id,
          revision: task.revision,
          mode: "parent",
        },
      ]),
    );
  });

  it("keeps a failed bulk mutation inside the active dialog until it is dismissed", async () => {
    const apply = vi.fn().mockRejectedValue(new TimeTaskError("PT409"));
    show({ mutateAsync: apply, isPending: false } as never);
    const selected = screen.getByRole("checkbox", { name: `Select ${task.title}` });
    fireEvent.click(selected);
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
    fireEvent.change(dialog.getByLabelText("Action"), { target: { value: "complete" } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Apply" })));
    expect(dialog.getByRole("alert")).toHaveTextContent(
      "This task changed. Refresh your selection and try again.",
    );
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
    closeDialog("Bulk edit");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(selected).toBeChecked();
    expect(apply).toHaveBeenCalledExactlyOnceWith({
      items: [{ task_id: task.id, revision: task.revision }],
      action: { type: "complete" },
    });
  });

  it("reports a failed ordinary status update in its blocker confirmation", async () => {
    const started = { ...todo, id: "started", name: "Working", type: "started" };
    const blocker = { ...task, id: "blocker", title: "Fix the irrigation first", number: 2 };
    const { refresh, mutateAsync } = show(undefined, [task, blocker], {
      features: {
        query: featureQuery({
          labels: [],
          assignments: [],
          relations: [
            { id: "blocks", task_id: blocker.id, related_task_id: task.id, type: "blocks" },
          ],
        }),
        mutation: featureMutation(),
      },
    });
    taskSnapshot([task, blocker], { states: [todo, done, started] });
    mutateAsync.mockRejectedValueOnce(new TimeTaskError("PT409"));
    refresh();
    openTask();
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Status"), {
      target: { value: started.id },
    });
    const confirm = within(screen.getByRole("dialog", { name: "Task is blocked" }));
    await act(async () => fireEvent.click(confirm.getByRole("button", { name: "Continue" })));
    hooks.useTimeTaskMutation.mockReturnValue({
      ...hooks.useTimeTaskMutation(),
      isError: true,
      error: new TimeTaskError("PT409"),
      variables: { type: "update", id: task.id, patch: { state_id: started.id } },
    });
    refresh();
    expect(confirm.getByRole("alert")).toHaveTextContent(messages.time.task.stale);
    expect(screen.getByRole("dialog", { name: "Task is blocked" })).toBeVisible();
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: { state_id: started.id },
    });
  });

  it("keeps a parent-picker choice during an offline interruption and cancels without writing", () => {
    const other = { ...task, id: "parent", number: 2, title: "Garden improvements" };
    const { mutateAsync } = show(undefined, [task, other], { features: blankFeatures() });
    menu(`Actions for ${task.title}`, messages.time.task.makeSubtask);
    const picker = within(screen.getByRole("dialog", { name: messages.time.task.makeSubtask }));
    const choice = picker.getByRole("button", { name: /Garden improvements/ });
    fireEvent.click(choice);
    expect(picker.getByRole("button", { name: "Set parent" })).toBeEnabled();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      act(() => window.dispatchEvent(new Event("offline")));
      expect(picker.getByRole("button", { name: "Set parent" })).toBeDisabled();
      expect(picker.getByRole("button", { name: "Cancel" })).toBeDisabled();
      expect(choice).toHaveAttribute("aria-pressed", "true");
      online.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("online")));
      expect(picker.getByRole("button", { name: "Set parent" })).toBeEnabled();
    } finally {
      online.mockRestore();
    }
    closeDialog(messages.time.task.makeSubtask);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("opens a real sibling editor from a title save only when the parent is visible", async () => {
    const parent = { ...task, id: "parent", title: "Garden improvements", number: 2 };
    const child = { ...task, parent_task_id: parent.id };
    const { refresh, mutateAsync } = show(undefined, [child, parent]);
    const submitTitle = async (value: string) => {
      const card = within(screen.getByRole("dialog"));
      fireEvent.click(card.getByRole("button", { name: "Edit" }));
      const title = card.getByLabelText("Task title");
      fireEvent.change(title, { target: { value } });
      await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
    };
    openTask();
    await submitTitle("Revised garden layout");
    const create = within(screen.getByRole("dialog", { name: "New subtask" }));
    expect(create.getByLabelText("Task title")).toHaveValue("");
    expect(screen.queryByText(detail.description!)).not.toBeInTheDocument();
    closeDialog("New subtask");
    taskSnapshot([child]);
    refresh();
    await submitTitle("Keep the existing placement");
    expect(screen.queryByRole("dialog", { name: "New subtask" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Edit" })).toBeVisible();
    expect(mutateAsync.mock.calls).toEqual([
      [
        {
          type: "update",
          id: child.id,
          revision: child.revision,
          patch: { title: "Revised garden layout" },
        },
      ],
      [
        {
          type: "update",
          id: child.id,
          revision: child.revision,
          patch: { title: "Keep the existing placement" },
        },
      ],
    ]);
  });

  it("links the readable blocker from an open task and hides that warning after closure", () => {
    const blocker = { ...task, id: "blocker", title: "Buy replacement hose", number: 2 };
    const { refresh } = show(undefined, [task, blocker], {
      features: {
        query: featureQuery({
          labels: [],
          assignments: [],
          relations: [
            { id: "blocks", task_id: blocker.id, related_task_id: task.id, type: "blocks" },
          ],
        }),
        mutation: featureMutation(),
      },
    });
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data: id === blocker.id ? { ...detail, id, title: blocker.title } : detail,
      isError: false,
    }));
    refresh();
    openTask();
    const card = within(screen.getByRole("dialog"));
    fireEvent.click(card.getByRole("button", { name: `HOME-2 · ${blocker.title}` }));
    expect(
      within(screen.getByRole("dialog")).getByRole("heading", { name: blocker.title }),
    ).toBeVisible();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    hooks.useTimeTaskDetail.mockReturnValue({
      data: { ...detail, revision: 6, state_id: done.id },
      isError: false,
    });
    refresh();
    openTask();
    const closed = within(screen.getByRole("dialog"));
    expect(closed.getByLabelText("Status")).toHaveValue(done.id);
    expect(
      closed.queryByRole("button", { name: `HOME-2 · ${blocker.title}` }),
    ).not.toBeInTheDocument();
  });

  it("follows the tracking preference when showing the timer controls and the record panel", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { TrackingTimerProvider } = await import("./tracking-timer");
    const cache = new QueryClient();
    taskSnapshot([task], { unit: "minutes" });
    hooks.useTimeTaskDetail.mockReturnValue({ data: detail, isError: false });
    hooks.useTimeTaskReference.mockReturnValue({ data: null, isFetching: false });
    hooks.useTimeTaskMutation.mockReturnValue({ reset: vi.fn(), isPending: false });
    hooks.useTimeCatalog.mockReturnValue({
      data: { projects: [], directions: [], teams: [], goals: [] },
    });
    const frame = (data: TimeWorkspace) => (
      <QueryClientProvider client={cache}>
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TrackingTimerProvider data={data}>
            <TimeTasks data={data} />
          </TrackingTimerProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
    try {
      const { rerender, unmount } = render(frame(workspace));
      expect(screen.getByRole("button", { name: "Add time" })).toBeEnabled();
      openTask();
      const card = within(screen.getByRole("dialog"));
      expect(card.getByRole("heading", { name: messages.time.tracking.actual })).toBeVisible();
      expect(card.getByRole("button", { name: "Add time" })).toBeEnabled();
      rerender(
        frame({ ...workspace, settings: { ...workspace.settings, show_time_tracking: false } }),
      );
      expect(
        card.queryByRole("heading", { name: messages.time.tracking.actual }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Add time", hidden: true }),
      ).not.toBeInTheDocument();
      expect(card.getByText("3 min", { exact: true })).toBeVisible();
      unmount();
    } finally {
      vi.unstubAllEnvs();
      cache.clear();
    }
  });
});

describe("Task source boundaries", () => {
  const emptyFeatureData = { labels: [], assignments: [], relations: [] };
  const unplaced = {
    ...task,
    id: "unplaced",
    number: 2,
    title: "Check on the seedlings",
    project_id: null,
    direction_id: null,
  };
  const label = {
    id: "spring",
    name: "Spring work",
    team_id: null,
    parent_label_id: null,
    color: "#224466",
    is_group: false,
    archived_at: null,
    revision: 1,
  };

  it("renders task creation enabled before a browser connectivity snapshot is available", async () => {
    const { renderToString } = await import("react-dom/server");
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    taskSnapshot([task]);
    hooks.useTimeCatalog.mockReturnValue({
      data: { projects: [], directions: [], teams: [], goals: [] },
    });
    hooks.useTimeTaskMutation.mockReturnValue({ isPending: false });
    hooks.useTimeTaskDetail.mockReturnValue({ data: undefined });
    hooks.useTimeTaskReference.mockReturnValue({ data: null, isFetching: false });
    try {
      const markup = document.createElement("div");
      markup.innerHTML = renderToString(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TimeTasks data={workspace} />
        </NextIntlClientProvider>,
      );
      expect(within(markup).getByRole("button", { name: taskText.newTask })).toBeEnabled();
      expect(within(markup).queryByText(taskText.offline)).not.toBeInTheDocument();
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it("applies the linked direction independently from its project filter", () => {
    const otherDirection = {
      ...task,
      id: "other",
      number: 2,
      title: "Refill pond",
      direction_id: null,
    };
    show(undefined, [task, otherDirection], {
      projectContext: { id: task.project_id!, directionId: task.direction_id!, create: false },
    });
    expect(screen.getByText(task.title, { exact: true })).toBeVisible();
    expect(screen.queryByText(otherDirection.title, { exact: true })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    expect(filterTrigger(taskText.directionFilter)).toHaveTextContent("Garden");
    selectFilter(taskText.directionFilter, "Any");
    expect(screen.getByText(otherDirection.title, { exact: true })).toBeVisible();
    expect(filterTrigger(taskText.projectFilter)).toHaveTextContent("Orchard");
  });

  it("opens all tasks from the chosen project and keeps exact references within that project", () => {
    const closed = { ...task, id: "closed", title: "Finished project task", state_id: done.id };
    const outside = { ...task, id: "outside", title: "Unrelated task", project_id: null };
    const { refresh } = show(undefined, [closed, outside], {
      projectContext: { id: task.project_id!, create: false },
    });

    expect(filterTrigger(taskText.view)).toHaveTextContent(taskText.views.all);
    expect(screen.getByText(closed.title, { exact: true })).toBeVisible();
    hooks.useTimeTaskReference.mockReturnValue({ data: outside.id, isFetching: false });
    refresh();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "OLD-7" } });
    expect(screen.queryByText(outside.title, { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText(taskText.empty)).toBeVisible();
  });

  it("shows open unassigned tasks including backlog and lets the member filter them by team", () => {
    const work = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
    const unassigned = { ...task, project_id: null, direction_id: null };
    const backlog = {
      ...unassigned,
      id: "queued",
      title: "Unassigned backlog",
      state_id: "queued",
    };
    const active = { ...unassigned, id: "work-active", title: "Work task", team_id: work.id };
    const closed = { ...unassigned, id: "closed", title: "Finished task", state_id: done.id };
    const archived = {
      ...unassigned,
      id: "archived",
      title: "Archived task",
      archived_at: "2027-01-03",
    };
    const { refresh } = show(undefined, [task, backlog, active, closed, archived], {
      projectContext: { id: "", create: false },
      initialWorkspace: {
        ...workspace,
        teams: [...workspace.teams, work],
        links: [...workspace.links, { ...workspace.links[0], team_id: work.id }],
      },
    });
    const query = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({
      ...query,
      data: {
        ...query.data,
        states: [...query.data.states, { ...todo, id: "queued", type: "backlog" }],
      },
    });
    refresh();

    expect(screen.getByRole("group", { name: taskText.view })).toHaveTextContent(
      taskText.views.noProject,
    );
    expect(screen.getByText(taskText.assignProjectHint)).toBeVisible();
    expect(screen.getByText(backlog.title, { exact: true })).toBeVisible();
    expect(screen.getByText(active.title, { exact: true })).toBeVisible();
    for (const excluded of [task, closed, archived]) {
      expect(screen.queryByText(excluded.title, { exact: true })).not.toBeInTheDocument();
    }
    selectFilter(taskText.teamFilter, work.name);
    expect(screen.queryByText(backlog.title, { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText(active.title, { exact: true })).toBeVisible();
  });

  it("uses the saved team for a new unplaced task when the team is active", () => {
    const work = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
    show(undefined, [task], {
      initialWorkspace: {
        ...workspace,
        teams: [...workspace.teams, work],
        links: [...workspace.links, { ...workspace.links[0], team_id: work.id }],
        settings: { ...workspace.settings, default_team_id: work.id },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    expect(form.getByLabelText("Team")).toHaveDisplayValue("Work");
    expect(form.getByLabelText("Project")).toHaveDisplayValue("No project");
  });

  it("keeps a task readable when its project is linked only to an archived team", () => {
    const archived = {
      ...workspace.teams[0],
      id: "retired",
      key: "OLD",
      name: "Retired team",
      archived_at: "2027-01-03",
    };
    const old = {
      ...task,
      id: "old",
      number: 3,
      title: "Old greenhouse plans",
      project_id: "legacy",
      direction_id: null,
    };
    const features = { query: featureQuery(emptyFeatureData), mutation: featureMutation() };
    const { refresh } = show(undefined, [unplaced, old], {
      initialWorkspace: {
        ...workspace,
        teams: [...workspace.teams, archived],
        links: [...workspace.links, { ...workspace.links[0], team_id: archived.id }],
      },
      features,
    });
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        projects: [
          ...catalog.data.projects,
          { ...catalog.data.projects[0], id: old.project_id, name: "Legacy greenhouse" },
        ],
        teams: [...catalog.data.teams, { project_id: old.project_id, team_id: archived.id }],
      },
    });
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data:
        id === old.id
          ? { ...detail, id: old.id, title: old.title }
          : { ...detail, id: unplaced.id, title: unplaced.title },
    }));
    refresh();
    fireEvent.click(screen.getByText(old.title, { exact: true }));
    const oldCard = within(screen.getByRole("dialog", { name: old.title }));
    expect(oldCard.getByText("Home · Legacy greenhouse", { exact: true })).toBeVisible();
    expect(oldCard.queryByRole("button", { name: "New subtask" })).not.toBeInTheDocument();
    fireEvent.click(oldCard.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByText(unplaced.title, { exact: true }));
    const unplacedCard = within(screen.getByRole("dialog", { name: unplaced.title }));
    expect(unplacedCard.getByRole("button", { name: "New subtask" })).toBeEnabled();
    fireEvent.click(unplacedCard.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    expect(
      within(form.getByLabelText("Project"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["No project", "Orchard"]);
  });

  it("keeps undo available after labeling another task and blocks it when the connection drops", async () => {
    const mutate = vi
      .fn<TaskFeatures["mutation"]["mutateAsync"]>()
      .mockResolvedValueOnce("completion")
      .mockResolvedValue(null);
    const { refresh } = show(undefined, [task, unplaced], {
      features: {
        query: featureQuery({ ...emptyFeatureData, labels: [label] }),
        mutation: featureMutation(mutate),
      },
    });
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data: id === unplaced.id ? { ...detail, id, title: unplaced.title } : detail,
    }));
    refresh();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Complete Plan garden" })),
    );
    fireEvent.click(screen.getByText(unplaced.title, { exact: true }));
    const card = within(screen.getByRole("dialog", { name: unplaced.title }));
    await act(async () =>
      fireEvent.change(card.getByLabelText("Assign label"), {
        target: { value: label.id },
      }),
    );
    expect(mutate).toHaveBeenNthCalledWith(2, {
      type: "setLabel",
      taskId: unplaced.id,
      revision: unplaced.revision,
      labelId: label.id,
      assigned: true,
    });
    const undo = card.getByRole("button", { name: "Undo" });
    expect(undo).toBeEnabled();
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      // The offline event has not yet reached the mounted card.
      await act(async () => fireEvent.click(undo));
      expect(mutate).toHaveBeenCalledTimes(2);
      expect(undo).toBeVisible();
    } finally {
      network.mockRestore();
    }
    await act(async () => fireEvent.click(undo));
    expect(mutate).toHaveBeenNthCalledWith(3, {
      type: "undoCompletion",
      completionId: "completion",
    });
    expect(card.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("returns to the current card after creating an unparented sibling", async () => {
    const { mutateAsync } = show();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog", { name: task.title }));
    fireEvent.click(card.getByRole("button", { name: taskText.edit }));
    const currentTitle = card.getByLabelText(taskText.title);
    await act(async () => fireEvent.keyDown(currentTitle, { key: "Enter" }));
    const create = within(screen.getByRole("dialog", { name: "New task" }));
    fireEvent.change(create.getByLabelText(taskText.title), {
      target: { value: "Prepare seedlings" },
    });
    await act(async () => fireEvent.click(create.getByRole("button", { name: taskText.create })));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      teamId: task.team_id,
      title: "Prepare seedlings",
      requestId: expect.any(String),
      fields: { project_id: task.project_id, direction_id: task.direction_id },
      requireLinkedProjectTeam: true,
    });
    expect(screen.getByRole("dialog", { name: task.title })).toBeVisible();
  });

  it("keeps a closure notice after saving an unrelated title edit", async () => {
    const { refresh, mutateAsync } = show(undefined, [task, unplaced]);
    hooks.useTimeTaskDetail.mockImplementation((_workspace, id) => ({
      data: id === unplaced.id ? { ...detail, id, title: unplaced.title } : detail,
    }));
    refresh();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Complete Plan garden" })),
    );
    expect(screen.getByText(taskText.closedNotice, { exact: true })).toBeVisible();

    fireEvent.click(screen.getByText(unplaced.title, { exact: true }));
    const card = within(screen.getByRole("dialog", { name: unplaced.title }));
    fireEvent.click(card.getByRole("button", { name: taskText.edit }));
    fireEvent.change(card.getByLabelText(taskText.title), { target: { value: "Count seedlings" } });
    await act(async () =>
      fireEvent.click(card.getByRole("button", { name: messages.common.save })),
    );
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "update",
      id: unplaced.id,
      revision: unplaced.revision,
      patch: { title: "Count seedlings" },
    });
    fireEvent.click(card.getByRole("button", { name: "Close" }));
    expect(screen.getByText(taskText.closedNotice, { exact: true })).toBeVisible();
  });

  it("keeps other task and create failures out of the selected card", () => {
    const { refresh } = show();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog", { name: task.title }));
    const mutation = hooks.useTimeTaskMutation();
    const failed = { ...mutation, isError: true, error: new TimeTaskError("22023") };
    for (const variables of [
      { type: "update", id: unplaced.id, revision: 1, patch: { title: "Different task" } },
      { type: "create", teamId: task.team_id, title: "Unsaved task", requestId: "new-request" },
    ]) {
      hooks.useTimeTaskMutation.mockReturnValue({ ...failed, variables });
      refresh();
      expect(card.queryByRole("alert")).not.toBeInTheDocument();
      expect(card.getByRole("button", { name: taskText.edit })).toBeEnabled();
    }
    hooks.useTimeTaskMutation.mockReturnValue({
      ...failed,
      variables: { type: "update", id: task.id, revision: 1, patch: { title: "Edited task" } },
    });
    refresh();
    expect(card.getByRole("alert")).toHaveTextContent(taskText.saveError);
  });

  it("keeps a retained team label and uses plain placement context for an unplaced task", () => {
    const previousTeam = "previous-team";
    const old = {
      ...unplaced,
      id: "older-task",
      number: 3,
      team_id: previousTeam,
      title: "Old greenhouse review",
    };
    const { refresh } = show(undefined, [task, unplaced, old], {
      features: {
        query: featureQuery({
          ...emptyFeatureData,
          labels: [{ ...label, team_id: previousTeam }],
          assignments: [{ task_id: task.id, label_id: label.id }],
          relations: [
            { id: "old-link", task_id: task.id, related_task_id: old.id, type: "related" },
          ],
        }),
        mutation: featureMutation(),
      },
    });
    taskSnapshot([task, unplaced, old]);
    refresh();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog", { name: task.title }));
    expect(card.getByText(label.name, { exact: true })).toBeVisible();
    expect(card.getByText("· Team", { exact: true })).toBeVisible();
    expect(card.getByRole("button", { name: /Older-task.*Old greenhouse review/i })).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "Add relation" }));
    const picker = within(screen.getByRole("dialog", { name: "Add relation" }));
    fireEvent.change(picker.getByRole("searchbox", { name: "Find a task" }), {
      target: { value: "seedlings" },
    });
    expect(picker.getByRole("button", { name: /HOME-2.*Check on the seedlings/ })).toBeVisible();
    expect(picker.getByText("Home · No project", { exact: true })).toBeVisible();
  });

  it("omits unconfigured triage and can complete a task whose previous status is unavailable", async () => {
    const mutate = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue("completion");
    const row = { ...task, state_id: "removed-state" };
    const { refresh, mutateAsync } = show(undefined, [row], {
      features: { query: featureQuery(emptyFeatureData), mutation: featureMutation(mutate) },
    });
    const query = taskSnapshot([row], {
      states: [todo, done, { ...todo, id: "triage", name: "Triage", type: "triage" }],
    });
    hooks.useTimeTasks.mockReturnValue({ ...query, data: { ...query.data, teams: [] } });
    hooks.useTimeTaskDetail.mockReturnValue({ data: { ...detail, state_id: row.state_id } });
    refresh();
    selectFilter("View", "All tasks");
    selectFilter("Group by", "None");
    fireEvent.click(screen.getByText(row.title, { exact: true }));
    const card = within(screen.getByRole("dialog", { name: row.title }));
    const status = card.getByLabelText(taskText.status);
    expect(
      within(status)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Todo", "Done"]);
    await act(async () => fireEvent.change(status, { target: { value: done.id } }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: task.revision,
      stateId: done.id,
      mode: undefined,
    });
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
  });
});

describe("Task move and transition boundaries", () => {
  const noFeatures = { labels: [], assignments: [], relations: [] } satisfies TaskFeatureData;
  const openActions = (title: string) =>
    fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${title}` }), {
      key: "Enter",
    });
  const top = { ...task, id: "parent", title: "Parent project", number: 2 };
  const child = { ...task, id: "child", title: "Child task", number: 3, parent_task_id: task.id };
  const blocker = { ...task, id: "blocker", title: "Obtain permits", number: 4 };
  const work = { ...workspace.teams[0], id: "work", key: "WORK", name: "Work" };
  const bothTeams = {
    ...workspace,
    teams: [...workspace.teams, work],
    links: [...workspace.links, { ...workspace.links[0], team_id: work.id }],
  };

  it("rejects stale status selections when a state is gone, related data fails, or a write is pending", async () => {
    const complete = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
    const features = { query: featureQuery(noFeatures), mutation: featureMutation(complete) };
    const { refresh, mutateAsync } = show(undefined, [task], { features });
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    const status = card.getByLabelText("Status");
    expect(status).toBeEnabled();
    fireEvent.change(status, { target: { value: "removed" } });
    expect(complete).not.toHaveBeenCalled();

    features.query = featureQuery(noFeatures, true);
    refresh();
    expect(status).toBeDisabled();
    fireEvent.change(status, { target: { value: done.id } });
    expect(complete).not.toHaveBeenCalled();

    features.query = featureQuery(noFeatures);
    features.mutation = {
      ...featureMutation(complete),
      isPending: true,
    } as TaskFeatures["mutation"];
    refresh();
    expect(status).toBeDisabled();
    fireEvent.change(status, { target: { value: done.id } });
    expect(complete).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();

    features.mutation = featureMutation(complete);
    refresh();
    expect(status).toBeEnabled();
    await act(async () => fireEvent.change(status, { target: { value: done.id } }));
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: task.revision,
      stateId: done.id,
      mode: undefined,
    });
  });

  it("does not write a status selected just before the UI receives a disconnect event", async () => {
    const complete = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
    const { mutateAsync } = show(undefined, [task], {
      features: { query: featureQuery(noFeatures), mutation: featureMutation(complete) },
    });
    const status = screen.getByRole("button", { name: `Complete ${task.title}` });
    expect(status).toBeEnabled();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      await act(async () => fireEvent.click(status));
      expect(status).toBeEnabled();
      expect(complete).not.toHaveBeenCalled();
      expect(mutateAsync).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
    await act(async () => fireEvent.click(status));
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: task.revision,
      stateId: done.id,
      mode: undefined,
    });
  });

  it("asks about the family when both the previous state and team rule are missing", async () => {
    const unknown = { ...task, state_id: "old-workflow-id" };
    const complete = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>().mockResolvedValue(null);
    const { refresh } = show(undefined, [unknown, child, blocker], {
      features: {
        query: featureQuery({
          ...noFeatures,
          relations: [
            { id: "blocked-child", task_id: blocker.id, related_task_id: child.id, type: "blocks" },
          ],
        }),
        mutation: featureMutation(complete),
      },
    });
    const snapshot = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({ ...snapshot, data: { ...snapshot.data, teams: [] } });
    refresh();
    selectFilter("View", "All tasks");
    fireEvent.click(screen.getByRole("button", { name: `Complete ${unknown.title}` }));
    const dialog = within(screen.getByRole("dialog", { name: "Complete parent task" }));
    expect(dialog.getByText("This task has 1 open subtask.")).toBeVisible();
    expect(dialog.getByRole("listitem")).toHaveTextContent("HOME-4 · Obtain permits");
    expect(complete).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Complete all" })));
    expect(complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: task.id,
      revision: task.revision,
      stateId: done.id,
      mode: "all",
    });
  });

  it("starts a cascade-policy parent without treating a child's blocker as the parent's blocker", async () => {
    const started = { ...todo, id: "started", name: "Working", type: "started" };
    const complete = vi.fn<TaskFeatures["mutation"]["mutateAsync"]>();
    const { mutateAsync, refresh } = show(undefined, [task, child, blocker], {
      features: {
        query: featureQuery({
          ...noFeatures,
          relations: [
            { id: "blocked-child", task_id: blocker.id, related_task_id: child.id, type: "blocks" },
          ],
        }),
        mutation: featureMutation(complete),
      },
    });
    const snapshot = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({
      ...snapshot,
      data: {
        ...snapshot.data,
        states: [todo, done, started],
        teams: [{ ...snapshot.data.teams[0], subtask_close_policy: "cascade" }],
      },
    });
    refresh();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    await act(async () =>
      fireEvent.change(card.getByLabelText("Status"), { target: { value: started.id } }),
    );
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: { state_id: started.id },
    });
    expect(screen.queryByRole("dialog", { name: "Task is blocked" })).not.toBeInTheDocument();
    await act(async () =>
      fireEvent.change(card.getByLabelText("Status"), { target: { value: done.id } }),
    );
    const warning = within(screen.getByRole("dialog", { name: "Task is blocked" }));
    expect(warning.getByRole("listitem")).toHaveTextContent("HOME-4 · Obtain permits");
    expect(complete).not.toHaveBeenCalled();
  });

  it("keeps a row batch confirmation open if connectivity drops before the UI updates", async () => {
    const batch = vi.fn().mockResolvedValue({ results: [{ index: 0, status: "applied" }] });
    show({ mutateAsync: batch, isPending: false } as never);
    openActions(task.title);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to Trash" }));
    const dialog = within(screen.getByRole("dialog", { name: "Move to Trash" }));
    const submit = dialog.getByRole("button", { name: "Move to Trash" });
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      expect(submit).toBeEnabled();
      await act(async () => fireEvent.submit(submit.closest("form")!));
      expect(dialog.getByText(task.title)).toBeVisible();
      expect(batch).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
    await act(async () => fireEvent.click(submit));
    expect(batch).toHaveBeenCalledExactlyOnceWith({
      items: [{ task_id: task.id, revision: task.revision }],
      action: { type: "trash", keep_children: false },
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not offer descendants as parents even when the workflow depth permits it", () => {
    const descendant = {
      ...child,
      id: "grandchild",
      title: "Grandchild task",
      parent_task_id: child.id,
    };
    const { refresh } = show(undefined, [task, child, descendant, top], {
      features: { query: featureQuery(noFeatures), mutation: featureMutation() },
    });
    const snapshot = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({
      ...snapshot,
      data: { ...snapshot.data, teams: [{ ...snapshot.data.teams[0], subtask_max_depth: 8 }] },
    });
    refresh();
    openActions(task.title);
    fireEvent.click(screen.getByRole("menuitem", { name: "Make a subtask…" }));
    const picker = within(screen.getByRole("dialog", { name: "Make a subtask…" }));
    expect(picker.getAllByRole("listitem")).toHaveLength(1);
    expect(picker.getByRole("button", { name: /Parent project/ })).toBeVisible();
    expect(
      picker.queryByRole("button", { name: /Child task|Grandchild task/ }),
    ).not.toBeInTheDocument();
  });

  it("opens a saved top-level sibling with its project, direction and team intact", async () => {
    const { mutateAsync } = show();
    fireEvent.click(screen.getByText(task.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    fireEvent.click(card.getByRole("button", { name: "Edit" }));
    const title = card.getByLabelText("Task title");
    fireEvent.change(title, { target: { value: "Updated garden" } });
    await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    expect(form.getByLabelText("Project")).toHaveValue(task.project_id);
    expect(form.getByLabelText("Direction")).toHaveValue(task.direction_id);
    expect(form.getByLabelText("Team")).toHaveValue(task.team_id);
    fireEvent.change(form.getByLabelText("Task title"), {
      target: { value: "Follow-up garden task" },
    });
    await act(async () => fireEvent.click(form.getByRole("button", { name: "Create" })));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "create",
      teamId: task.team_id,
      title: "Follow-up garden task",
      requestId: expect.any(String),
      fields: { project_id: task.project_id, direction_id: task.direction_id },
      requireLinkedProjectTeam: true,
    });
  });

  it("uses only the selected project's teams and tolerates membership removal with the form open", () => {
    const { refresh, mutateAsync } = show(undefined, [task], {
      initialWorkspace: bothTeams,
      projectContext: { id: task.project_id!, create: false },
    });
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        projects: [
          ...catalog.data.projects,
          { ...catalog.data.projects[0], id: "berries", name: "Berries" },
        ],
        teams: [
          { project_id: task.project_id, team_id: work.id },
          { project_id: "berries", team_id: task.team_id },
        ],
      },
    });
    refresh();
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    const form = within(screen.getByRole("dialog", { name: "New task" }));
    expect(form.getByLabelText("Team")).toHaveValue(work.id);
    expect(form.getByLabelText("Project")).toHaveValue(task.project_id);
    refresh({ ...bothTeams, links: [] });
    expect(
      within(form.getByLabelText("Team")).getByRole("option", { name: taskText.chooseTeam }),
    ).toBeDisabled();
    expect(form.getByRole("button", { name: "Create" })).toBeDisabled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("prefers the parent's team when multiple teams can create tasks in the project", async () => {
    const parent = { ...task, team_id: work.id, state_id: "work-todo" };
    const { refresh, mutateAsync } = show(undefined, [parent], {
      initialWorkspace: bothTeams,
      features: { query: featureQuery(noFeatures), mutation: featureMutation() },
    });
    taskSnapshot([parent], { states: [{ ...todo, id: "work-todo", team_id: work.id }] });
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        teams: [...catalog.data.teams, { project_id: task.project_id, team_id: work.id }],
      },
    });
    refresh();
    openActions(parent.title);
    fireEvent.click(screen.getByRole("menuitem", { name: "New subtask" }));
    const form = within(screen.getByRole("dialog", { name: "New subtask" }));
    expect(form.getByLabelText("Team")).toHaveValue(work.id);
    expect(form.getByLabelText("Team")).toBeDisabled();
    fireEvent.change(form.getByLabelText("Task title"), { target: { value: "Work follow-up" } });
    await act(async () => fireEvent.click(form.getByRole("button", { name: "Create" })));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      teamId: work.id,
      title: "Work follow-up",
      requestId: expect.any(String),
      fields: { parent_task_id: parent.id },
      requireLinkedProjectTeam: true,
    });
  });

  it("rejects drops across writable teams and inside the source's own descendant", async () => {
    const remote = {
      ...task,
      id: "work-task",
      title: "Work destination",
      team_id: work.id,
      state_id: "work-todo",
      project_id: null,
      direction_id: null,
    };
    const batch = vi.fn();
    const rows = [task, child, top, remote];
    const { refresh, mutateAsync } = show({ mutateAsync: batch, isPending: false } as never, rows, {
      initialWorkspace: bothTeams,
      features: { query: featureQuery(noFeatures), mutation: featureMutation() },
    });
    const snapshot = taskSnapshot(rows, {
      states: [todo, done, { ...todo, id: "work-todo", team_id: work.id }],
    });
    hooks.useTimeTasks.mockReturnValue({
      ...snapshot,
      data: {
        ...snapshot.data,
        teams: [{ ...snapshot.data.teams[0], subtask_max_depth: 3 }],
      },
    });
    refresh();
    for (const destination of [remote, child]) {
      expect(
        screen.getByRole("button", { name: `Drag to move ${destination.title}` }),
      ).toBeVisible();
      const row = screen.getByText(destination.title, { exact: true }).closest("li")!;
      await pointerDrop(task.title, destination.title, 20, () => {
        expect(row).not.toHaveClass("ring-primary");
        expect(row.style.boxShadow).toBe("");
      });
    }
    expect(batch).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(["source placement", "destination placement", "manual ordering"] as const)(
    "clears a drag preview when %s becomes unavailable mid-drag",
    async (permission) => {
      const target = { ...top, direction_id: "paths" };
      const batch = vi.fn();
      const { refresh, mutateAsync } = show(
        { mutateAsync: batch, isPending: false } as never,
        [task, target],
        {
          features: { query: featureQuery(noFeatures), mutation: featureMutation() },
        },
      );
      const catalog = hooks.useTimeCatalog();
      const originalDirection = catalog.data.directions[0];
      const paths = { ...originalDirection, id: target.direction_id, name: "Paths" };
      const directions = [originalDirection, paths];
      const setDirections = (entries: typeof directions) => {
        hooks.useTimeCatalog.mockReturnValue({
          ...catalog,
          data: { ...catalog.data, directions: entries },
        });
        refresh();
      };
      setDirections(directions);
      const row = screen.getByText(target.title, { exact: true }).closest("li")!;
      let nextFrame: FrameRequestCallback | undefined;
      const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
        nextFrame = callback;
        return 1;
      });
      try {
        await pointerDrop(task.title, target.title, 36, () => {
          expect(row).toHaveClass("ring-primary");
          if (permission === "manual ordering") {
            selectFilter("Sort by", "Due date");
          } else {
            const closedId =
              permission === "source placement" ? task.direction_id : target.direction_id;
            setDirections(
              directions.map((direction) =>
                direction.id === closedId
                  ? { ...direction, closed_at: "2027-01-03T00:00:00Z" }
                  : direction,
              ),
            );
          }
          expect(nextFrame).toBeDefined();
          act(() => nextFrame?.(0));
          expect(row).not.toHaveClass("ring-primary");
          expect(row.style.boxShadow).toBe("");
        });
        expect(batch).not.toHaveBeenCalled();
        expect(mutateAsync).not.toHaveBeenCalled();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      } finally {
        fireEvent.keyDown(window, { key: "Escape" });
        frame.mockRestore();
      }
    },
  );

  it("drops no write when connectivity is lost after the reorder preview", async () => {
    const sibling = { ...top, sort_order: 2 };
    const batch = vi.fn();
    show({ mutateAsync: batch, isPending: false } as never, [task, sibling]);
    const row = screen.getByText(sibling.title, { exact: true }).closest("li")!;
    const online = vi.spyOn(navigator, "onLine", "get");
    try {
      await pointerDrop(task.title, sibling.title, 36, () => {
        expect(row.style.boxShadow).toBe("inset 0 -2px hsl(var(--primary))");
        online.mockReturnValue(false);
      });
      expect(batch).not.toHaveBeenCalled();
      expect(row.style.boxShadow).toBe("");
    } finally {
      online.mockRestore();
    }
  });
});

describe("Task display boundaries", () => {
  const office = { ...workspace.teams[0], id: "office", name: "Office", key: "OFF" };
  const bothTeams = {
    ...workspace,
    teams: [...workspace.teams, office],
    links: [...workspace.links, { ...workspace.links[0], team_id: office.id }],
  };
  const options = (field: HTMLElement) =>
    within(field)
      .getAllByRole("option")
      .map((option) => option.textContent);
  const openTask = (title = task.title) =>
    fireEvent.click(screen.getByText(title, { exact: true }));
  const rowAction = (title: string, action: string) => {
    fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${title}` }), {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
  };
  const blankFeatures = (): TaskFeatures => ({
    query: featureQuery({ labels: [], assignments: [], relations: [] }),
    mutation: featureMutation(),
  });

  it("adds exactly the task from the row menu to a matching weekly goal", async () => {
    vi.setSystemTime(new Date("2027-01-04T12:00:00Z"));
    const goal: TimeGoalPeriod = {
      id: "goal",
      project_id: "project-1",
      title: "Ready the garden",
      week_start: "2027-01-04",
      success_criterion: null,
      outcome_note: null,
      completed_at: null,
      period_closed_at: null,
      continued_from_goal_id: null,
      revision: 6,
      sort_order: 0,
      status: "in_progress",
      taskIds: [],
      completedTaskIds: [],
      workSeconds: 0,
      taskBindings: [],
      directionBindings: [],
    };
    const apply = vi.fn().mockResolvedValue(undefined);
    hooks.useTimeGoalPeriods.mockReturnValue({ data: [goal] });
    hooks.useTimeGoalActions.mockReturnValue({ applyGoalAction: { mutateAsync: apply } });
    show(undefined, [task, { ...task, id: "other", title: "Prepare spare tools" }], {
      planning: true,
    });
    rowAction(task.title, "Add to goal");
    const dialog = within(screen.getByRole("dialog", { name: "Add to goal" }));
    const picker = dialog.getByLabelText("Weekly goal");
    expect(options(picker)).toEqual(["Choose a weekly goal", goal.title]);
    fireEvent.change(picker, { target: { value: goal.id } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Add to goal" })));
    expect(apply).toHaveBeenCalledExactlyOnceWith({
      goalId: goal.id,
      revision: goal.revision,
      action: "include",
      taskIds: [task.id],
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reports a failed row reorder on the list and keeps both records in the original order", async () => {
    const neighbor = {
      ...task,
      id: "neighbor",
      title: "Plant the seedlings",
      revision: 4,
      sort_order: 2,
    };
    const batch = vi.fn().mockRejectedValue(new TimeTaskError("PT409"));
    show({ mutateAsync: batch, isPending: false } as never, [task, neighbor]);
    fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${task.title}` }), {
      key: "Enter",
    });
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Move down" })));
    expect(screen.getByRole("alert")).toHaveTextContent(messages.time.batch.errors.stale);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole("listitem")
        .map((item) => within(item).getByText(/^(Plan garden|Plant the seedlings)$/).textContent),
    ).toEqual([task.title, neighbor.title]);
    expect(batch).toHaveBeenCalledExactlyOnceWith({
      items: [
        { task_id: neighbor.id, revision: neighbor.revision },
        { task_id: task.id, revision: task.revision },
      ],
      action: {
        type: "reorder",
        team_id: task.team_id,
        parent_task_id: null,
        project_id: task.project_id,
        direction_id: task.direction_id,
      },
    });
  });

  it("keeps bulk selection for an unavailable placement without reordering or family options", () => {
    const detached = { ...task, direction_id: "removed-direction" };
    show({ mutateAsync: vi.fn(), isPending: false } as never, [detached]);
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(filterOptions("Filter by status")).toEqual(["Any", "Todo", "Done"]);
    expect(screen.getByRole("button", { name: "Select tasks" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Reorder tasks" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${task.title}` }));
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
    fireEvent.change(dialog.getByLabelText("Action"), { target: { value: "trash" } });
    expect(dialog.queryByLabelText("Subtasks")).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Move to Trash" })).toBeEnabled();
  });

  it("keeps triage out of bulk choices without settings and tolerates a stale team roster", () => {
    const officeTask = {
      ...task,
      id: "office-task",
      title: "Send invoice",
      team_id: office.id,
      state_id: "office-todo",
    };
    const officeOpen = { ...todo, id: "office-todo", name: "Review", team_id: office.id };
    const homeTriage = { ...todo, id: "home-queue", name: "Home intake", type: "triage" };
    const officeTriage = {
      ...homeTriage,
      id: "office-queue",
      name: "Office intake",
      team_id: office.id,
    };
    const { refresh } = show(
      { mutateAsync: vi.fn(), isPending: false } as never,
      [task, officeTask],
      { initialWorkspace: bothTeams },
    );
    const cached = taskSnapshot([task, officeTask], {
      states: [todo, done, homeTriage, officeOpen, officeTriage],
    });
    hooks.useTimeTasks.mockReturnValue({
      ...cached,
      data: {
        ...cached.data,
        teams: [{ id: office.id, estimate_unit: "minutes", triage_enabled: true }],
      },
    });
    refresh();
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${task.title}` }));
    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${officeTask.title}` }));
    fireEvent.click(screen.getByRole("button", { name: "Bulk edit" }));
    const dialog = within(screen.getByRole("dialog", { name: "Bulk edit" }));
    fireEvent.change(dialog.getByLabelText("Action"), { target: { value: "state" } });
    const state = dialog.getByLabelText("Status");
    expect(options(state)).toEqual([
      "Choose a value",
      "HOME · Todo",
      "HOME · Done",
      "OFF · Review",
      "OFF · Office intake",
    ]);
    refresh(workspace);
    expect(options(state)).toEqual([
      "Choose a value",
      "HOME · Todo",
      "HOME · Done",
      "Review",
      "Office intake",
    ]);
    expect(dialog.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("uses the destination team's members, agents, and estimate unit when moving a task", async () => {
    const colleague = { ...member, id: "colleague", display_name: "Avery" };
    const agent = { ...member, id: "assistant", display_name: "Office assistant", kind: "agent" };
    const { refresh, mutateAsync } = show(undefined, [task], {
      initialWorkspace: {
        ...bothTeams,
        members: [...bothTeams.members, colleague, agent],
        links: [
          ...bothTeams.links,
          { ...workspace.links[0], team_id: office.id, member_id: colleague.id },
          { ...workspace.links[0], team_id: office.id, member_id: agent.id },
        ],
      },
    });
    const saved = hooks.useTimeTasks();
    hooks.useTimeTasks.mockReturnValue({
      ...saved,
      data: {
        ...saved.data,
        teams: [
          ...saved.data.teams,
          { id: office.id, estimate_unit: "minutes", triage_enabled: false },
        ],
      },
    });
    refresh();
    openTask();
    const card = within(screen.getByRole("dialog"));
    fireEvent.click(card.getByRole("button", { name: "Edit" }));
    expect(card.getByRole("combobox", { name: "Estimate" })).toHaveValue("3");
    expect(options(card.getByLabelText("Assignee"))).toEqual(["Unassigned", "Ana"]);
    fireEvent.change(card.getByLabelText("Team"), { target: { value: office.id } });
    const estimate = card.getByRole("spinbutton", { name: "Estimate" });
    expect(estimate).toHaveValue(null);
    const assignee = card.getByLabelText("Assignee");
    const delegate = card.getByLabelText("Agent delegate");
    expect(options(assignee)).toEqual(["Unassigned", "Ana", colleague.display_name]);
    expect(options(delegate)).toEqual(["None", agent.display_name]);
    fireEvent.change(assignee, { target: { value: colleague.id } });
    fireEvent.change(delegate, { target: { value: agent.id } });
    fireEvent.change(estimate, { target: { value: "75" } });
    await act(async () => fireEvent.click(card.getByRole("button", { name: "Save" })));
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: {
        team_id: office.id,
        assignee_member_id: colleague.id,
        delegate_member_id: agent.id,
        estimate: 75,
      },
    });
  });

  it("keeps an unconfigured team's task readable with minutes and a tracking panel", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { TrackingTimerProvider } = await import("./tracking-timer");
    const cache = new QueryClient();
    const imported = { ...task, team_id: "unknown-team", project_id: null, direction_id: null };
    const query = taskSnapshot([imported]);
    hooks.useTimeTasks.mockReturnValue({ ...query, data: { ...query.data, teams: [] } });
    hooks.useTimeTaskDetail.mockReturnValue({ data: detail, isError: false });
    hooks.useTimeTaskReference.mockReturnValue({ data: null, isFetching: false });
    hooks.useTimeTaskMutation.mockReturnValue({ reset: vi.fn(), isPending: false });
    hooks.useTimeCatalog.mockReturnValue({
      data: { projects: [], directions: [], teams: [], goals: [] },
    });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
    try {
      const { unmount } = render(
        <QueryClientProvider client={cache}>
          <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
            <TrackingTimerProvider data={workspace}>
              <TimeTasks data={workspace} />
            </TrackingTimerProvider>
          </NextIntlClientProvider>
        </QueryClientProvider>,
      );
      openTask();
      const card = within(screen.getByRole("dialog"));
      expect(card.getByText("No project", { exact: true })).toBeVisible();
      expect(card.getByText("3 min", { exact: true })).toBeVisible();
      expect(card.getByRole("heading", { name: messages.time.tracking.actual })).toBeVisible();
      expect(card.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      unmount();
    } finally {
      vi.unstubAllEnvs();
      cache.clear();
    }
  });

  it("cancels a family transition without mutating it and allows opening a fresh confirmation", async () => {
    const features = blankFeatures();
    const { user, mutateAsync } = show(
      undefined,
      [task, { ...task, id: "child", title: "Make row markers", parent_task_id: task.id }],
      { features },
    );
    const complete = screen.getByRole("button", { name: `Complete ${task.title}` });
    fireEvent.click(complete);
    const first = screen.getByRole("dialog", { name: "Complete parent task" });
    expect(within(first).getByText("This task has 1 open subtask.")).toBeVisible();
    fireEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    expect(first).not.toBeInTheDocument();
    fireEvent.click(complete);
    expect(screen.getByRole("dialog", { name: "Complete parent task" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(features.mutation.mutateAsync).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

describe("Task dialog save contracts", () => {
  it("reports failed and successful minimal creates without requiring optional fields", async () => {
    const dialog = vi.spyOn(dialogs, "TaskCreateDialog");
    try {
      const { mutateAsync } = show();
      fireEvent.click(screen.getByRole("button", { name: "New task" }));
      const { save } = dialog.mock.calls.at(-1)![0];
      const create = {
        type: "create",
        teamId: task.team_id,
        title: "Check soil",
        requestId: "soil",
        fields: {},
      } as const;
      mutateAsync.mockRejectedValueOnce(new TimeTaskError("PT409"));
      await act(async () => {
        await expect(save(create)).resolves.toBe(false);
      });
      expect(screen.queryByText("Task created.")).not.toBeInTheDocument();
      await act(async () => {
        await expect(save(create)).resolves.toBe(true);
      });
      expect(mutateAsync).toHaveBeenLastCalledWith(create);
    } finally {
      dialog.mockRestore();
    }
  });

  it("supplies only real aliases and reports a rejected relation without closing the task", async () => {
    const panel = vi.spyOn(relations, "TaskRelations");
    try {
      const other = { ...task, id: "other", title: "Collect seeds", number: 2, direction_id: null };
      const mutation = featureMutation();
      show(undefined, [task, other], {
        features: { query: featureQuery({ assignments: [], labels: [], relations: [] }), mutation },
      });
      fireEvent.click(screen.getByText(task.title, { exact: true }));
      const { choices, save } = panel.mock.calls.at(-1)![0];
      expect(choices.find((choice) => choice.task.id === other.id)).toMatchObject({
        aliases: [],
        identifier: "HOME-2",
        context: "Home · Orchard",
      });
      vi.mocked(mutation.mutateAsync).mockRejectedValueOnce(new TimeTaskError("PT409"));
      await act(async () => {
        await expect(
          save({
            type: "addRelation",
            taskId: task.id,
            revision: task.revision,
            relatedId: other.id,
            relation: "related",
          }),
        ).resolves.toBe(false);
      });
      expect(screen.getByRole("dialog")).toBeVisible();
    } finally {
      panel.mockRestore();
    }
  });
});

describe("Task drag targets", () => {
  it("keeps the source unmarked when the pointer returns to its own lower edge", async () => {
    const apply = vi.fn();
    const { mutateAsync } = show({ mutateAsync: apply, isPending: false } as never);
    const row = screen.getByText(task.title, { exact: true }).closest("li")!;

    await pointerDrop(task.title, task.title, 36, () => {
      expect(screen.getAllByText(task.title, { exact: true })).toHaveLength(2);
      expect(row.style.boxShadow).toBe("");
      expect(row).not.toHaveClass("ring-primary");
    });

    expect(apply).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("reparents a subtask onto the center of another top-level task", async () => {
    const target = { ...task, id: "other-family", number: 2, title: "Other family" };
    const source = {
      ...task,
      id: "subtask",
      number: 3,
      title: "Gather seeds",
      parent_task_id: task.id,
      revision: 6,
    };
    const apply = vi.fn();
    const { mutateAsync } = show(
      { mutateAsync: apply, isPending: false } as never,
      [task, target, source],
      {
        features: {
          query: featureQuery({ labels: [], assignments: [], relations: [] }),
          mutation: featureMutation(),
        },
      },
    );
    const targetRow = screen.getByText(target.title, { exact: true }).closest("li")!;

    await pointerDrop(source.title, target.title, 20, () => {
      expect(targetRow).toHaveClass("ring-primary");
      expect(targetRow.style.boxShadow).toBe("");
    });

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: source.id,
      revision: source.revision,
      patch: { parent_task_id: target.id },
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("confirms a move between projects even when neither task has a direction", async () => {
    const source = { ...task, direction_id: null };
    const target = {
      ...source,
      id: "berries-task",
      number: 2,
      title: "Check berries",
      project_id: "berries",
    };
    const apply = vi.fn().mockResolvedValue({
      group_id: "move-project",
      results: [{ index: 0, status: "applied" }],
    });
    const { refresh, mutateAsync } = show({ mutateAsync: apply, isPending: false } as never, [
      source,
      target,
    ]);
    const catalog = hooks.useTimeCatalog();
    hooks.useTimeCatalog.mockReturnValue({
      ...catalog,
      data: {
        ...catalog.data,
        projects: [
          ...catalog.data.projects,
          { ...catalog.data.projects[0], id: target.project_id, number: 2, name: "Berries" },
        ],
        teams: [...catalog.data.teams, { project_id: target.project_id, team_id: task.team_id }],
      },
    });
    refresh();

    await pointerDrop(source.title, target.title, 36);
    const confirmation = within(screen.getByRole("dialog", { name: "Move to Berries" }));
    expect(confirmation.getByText(source.title)).toBeVisible();
    expect(apply).not.toHaveBeenCalled();
    expect(mutateAsync).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(confirmation.getByRole("button", { name: "Apply" })));
    expect(apply).toHaveBeenCalledExactlyOnceWith({
      items: [{ task_id: source.id, revision: source.revision }],
      action: { type: "move", project_id: target.project_id, direction_id: null },
    });
  });
});

describe("Task dialog offline feature edits", () => {
  it("reports an offline label save as unsuccessful and passes no labels for an unassigned task", async () => {
    const labels = await import("./task-labels");
    const assignment = vi.spyOn(labels, "TaskLabels");
    const manager = vi.spyOn(labels, "TaskLabelManager");
    const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    try {
      const mutation = featureMutation();
      show(undefined, [task], {
        features: { query: featureQuery({ assignments: [], labels: [], relations: [] }), mutation },
      });
      fireEvent.click(screen.getByText(task.title, { exact: true }));
      expect(assignment.mock.calls.at(-1)![0].assigned).toEqual([]);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
      fireEvent.click(screen.getByRole("button", { name: "Manage labels" }));
      const { save } = manager.mock.calls.at(-1)![0];
      network.mockReturnValue(false);
      await expect(
        save({
          type: "createLabel",
          name: "Planning",
          color: "#238475",
          group: false,
        }),
      ).resolves.toBe(false);
      expect(mutation.mutateAsync).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog", { name: "Labels" })).toBeVisible();
    } finally {
      network.mockRestore();
      manager.mockRestore();
      assignment.mockRestore();
    }
  });
});

it("retains a save error without mutation metadata on the open card", () => {
  const { refresh } = show();
  fireEvent.click(screen.getByText(task.title, { exact: true }));
  hooks.useTimeTaskMutation.mockReturnValue({
    ...hooks.useTimeTaskMutation(),
    isError: true,
    error: new TimeTaskError("PT409"),
  });
  refresh();
  const card = within(screen.getByRole("dialog", { name: task.title }));
  expect(card.getByRole("alert")).toHaveTextContent(messages.time.task.stale);
  expect(card.getByRole("button", { name: messages.time.task.edit })).toBeEnabled();
});
